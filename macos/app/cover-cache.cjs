const fs = require('node:fs'),
  fsp = fs.promises,
  path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { anonymous, variants } = require('./cover-source.mjs')
const mb = 1048576,
  limit = 12 * mb
function imageType(b) {
  if (b.length < 12) return
  if (b[0] === 255 && b[1] === 216 && b[2] === 255) return 'image/jpeg'
  if (b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a) return 'image/png'
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
}
const idFor = (address) => createHash('sha256').update(address).digest('hex') + '.img'
const validName = /^[a-f0-9]{64}\.img$/
function cache(
  dir,
  fetchBytes,
  { highCount = 260, lowCount = 180, highBytes = 128 * mb, lowBytes = 96 * mb } = {},
) {
  const index = new Map(),
    pending = new Map()
  let bytes = 0,
    epoch = 0,
    hits = 0,
    misses = 0
  const local = (name) => path.join(dir, name)
  async function safeRoot() {
    const s = await fsp.lstat(dir)
    return s.isDirectory() && !s.isSymbolicLink()
  }
  async function discard(name) {
    const entry = index.get(name)
    if (!entry) return
    index.delete(name)
    bytes -= entry.size
    await fsp.unlink(local(name)).catch(() => {})
  }
  async function prune(clear = false) {
    if (!clear && index.size <= highCount && bytes <= highBytes) return
    if (!(await safeRoot())) return
    for (const name of index.keys()) {
      if (!clear && index.size <= lowCount && bytes <= lowBytes) break
      await discard(name)
    }
  }
  async function initialize() {
    await fsp.mkdir(dir, { recursive: true, mode: 0o700 })
    if (!(await safeRoot())) return
    const entries = []
    for (const f of await fsp.readdir(dir, { withFileTypes: true })) {
      if (!f.isFile()) continue
      if (/^[a-f0-9-]{36}\.tmp$/.test(f.name)) {
        await fsp.unlink(local(f.name)).catch(() => {})
        continue
      }
      if (!validName.test(f.name)) continue
      const s = await fsp.lstat(local(f.name)).catch(() => null)
      if (!s?.isFile() || s.nlink !== 1) continue
      if (!s.size || s.size > limit) {
        await fsp.unlink(local(f.name)).catch(() => {})
        continue
      }
      entries.push({ name: f.name, size: s.size, time: s.mtimeMs })
    }
    for (const e of entries.sort((a, b) => a.time - b.time)) {
      index.set(e.name, e)
      bytes += e.size
    }
    await prune()
  }
  let queue = initialize().catch(() => {})
  const serial = (task) => (queue = queue.then(task).catch(() => {}))
  async function read(name) {
    const entry = index.get(name)
    if (!entry || !(await safeRoot())) return
    const fd = await fsp.open(
      local(name),
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
    )
    try {
      const s = await fd.stat()
      if (s.size !== entry.size || !s.isFile() || s.nlink !== 1) return
      const b = await fd.readFile()
      if (!imageType(b)) return
      if (index.get(name) === entry) {
        index.delete(name)
        index.set(name, entry)
        if (Date.now() - entry.time > 60000) {
          entry.time = Date.now()
          await fd.utimes(new Date(), new Date()).catch(() => {})
        }
      }
      return b
    } finally {
      await fd.close()
    }
  }
  async function write(name, b, token, signal) {
    if (token !== epoch || signal.aborted || !(await safeRoot())) return
    const tmp = local(randomUUID() + '.tmp')
    try {
      await fsp.writeFile(tmp, b, { flag: 'wx', mode: 0o600, signal })
      if (token !== epoch || signal.aborted) return
      await fsp.rename(tmp, local(name))
      bytes += b.length - (index.get(name)?.size || 0)
      index.delete(name)
      index.set(name, { size: b.length, time: Date.now() })
      await prune()
    } finally {
      await fsp.unlink(tmp).catch(() => {})
    }
  }
  async function load(address, signal) {
    const name = idFor(address),
      token = epoch
    await queue
    signal.throwIfAborted()
    const saved = await read(name).catch(() => null)
    if (saved) {
      hits++
      return saved
    }
    misses++
    const data = await fetchBytes(address, signal)
    signal.throwIfAborted()
    if (!Buffer.isBuffer(data) || data.length > limit || !imageType(data)) throw Error('无效的图片')
    await serial(() => write(name, data, token, signal))
    return data
  }
  // The same rendition can be needed in the sidebar and queue. One recycled
  // row must not cancel requests that are still visible elsewhere.
  async function one(address, signal) {
    signal.throwIfAborted()
    let job = pending.get(address)
    if (!job || job.controller.signal.aborted) {
      const controller = new AbortController()
      job = { controller, users: 0 }
      pending.set(address, job)
      job.result = load(address, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])).finally(
        () => {
          if (pending.get(address) === job) pending.delete(address)
        },
      )
    }
    job.users++
    let abort
    const canceled = new Promise((_, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
    })
    try {
      return await Promise.race([job.result, canceled])
    } finally {
      signal.removeEventListener('abort', abort)
      if (--job.users === 0) job.controller.abort()
    }
  }
  async function get(raw, size, signal) {
    if (!anonymous(raw)) return
    for (const address of variants(raw, size)) {
      signal.throwIfAborted()
      try {
        return await one(address, signal)
      } catch (e) {
        if (signal.aborted || !e.trySmaller) throw e
      }
    }
  }
  function clear() {
    ++epoch
    for (const j of pending.values()) j.controller.abort()
    pending.clear()
    return serial(() => prune(true))
  }
  function stats() {
    return {
      count: index.size,
      bytes,
      hits,
      misses,
      hitRate: Math.round((100 * hits) / Math.max(1, hits + misses)),
    }
  }
  return { get, clear, stats, ready: () => queue }
}
module.exports = { cache, imageType, idFor, limit }
