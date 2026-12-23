// Only main-process code chooses the update source. No URL, filename or
// public key is supplied by the renderer.
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const repo = 'lusiyuan666/PureTune-Ultra-macOS'
const releases = 'https://github.com/' + repo + '/releases'
const product = 'com.lusiyuan666.puretune.ultra'
const publicKey = crypto.createPublicKey({
  format: 'der',
  type: 'spki',
  key: Buffer.concat([
    Buffer.from('302a300506032b6570032100', 'hex'),
    Buffer.from('T6JB28o7ysQbPMu6EZQIfwhJOYwYzqDJEw2+Eo5nrcU=', 'base64'),
  ]),
})
class UpdateError extends Error {}
const invalid = () => {
  throw new UpdateError('更新清单验证失败，已停止更新。')
}
function version(s) {
  const match =
    typeof s === 'string' &&
    /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(?:-beta\.([1-9]\d{0,5}))?$/.exec(s)
  if (!match) invalid()
  return [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4] || Infinity)]
}
function compare(a, b) {
  const m = version(a),
    n = version(b)
  for (let i = 0; i < 4; i++) if (m[i] !== n[i]) return m[i] > n[i] ? 1 : -1
  return 0
}
function filename(v) {
  version(v)
  return 'PureTune-Ultra-' + v + '-macOS-arm64.dmg'
}
function deltaName(from, to) {
  version(from)
  version(to)
  return 'PureTune-Ultra-' + from + '-to-' + to + '-macOS-arm64.ptdelta'
}
function address(v) {
  return releases + '/download/v' + v + '/' + filename(v)
}
function verifyEnvelope(text, channel, key = publicKey) {
  try {
    const { payload, signature } = JSON.parse(text)
    if (
      typeof payload !== 'string' ||
      Buffer.byteLength(payload) > 32768 ||
      typeof signature !== 'string' ||
      !crypto.verify(null, Buffer.from(payload), key, Buffer.from(signature, 'base64'))
    )
      invalid()
    const m = JSON.parse(payload)
    if (
      !['stable', 'beta'].includes(channel) ||
      m.product !== product ||
      m.arch !== 'arm64' ||
      m.channel !== channel ||
      (channel === 'stable' && version(m.version)[3] !== Infinity) ||
      !Number.isSafeInteger(m.size) ||
      m.size < 1 ||
      m.size > 1024 ** 3 ||
      typeof m.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(m.sha256) ||
      typeof m.notes !== 'string' ||
      m.notes.length > 6000 ||
      !Number.isFinite(Date.parse(m.publishedAt))
    )
      invalid()
    version(m.version)
    let delta = null
    if (m.delta) {
      const { from, sha256, size } = m.delta
      if (
        compare(from, m.version) >= 0 ||
        typeof sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(sha256) ||
        !Number.isSafeInteger(size) ||
        size <= 0 ||
        size >= m.size ||
        size > 32 * 1024 * 1024
      )
        invalid()
      delta = { from, sha256, size }
    }
    return {
      ...(delta ? { delta } : {}),
      version: m.version,
      size: m.size,
      sha256: m.sha256,
      notes: m.notes,
      publishedAt: m.publishedAt,
      channel,
    }
  } catch {
    invalid()
  }
}
const hosts = new Set([
  'github.com',
  'release-assets.githubusercontent.com',
  'objects.githubusercontent.com',
  'raw.githubusercontent.com',
])
// AppKit can re-enter our quit handler while fetch is still constructing its
// request. Undici registers its abort listener before its controller exists.
// Cancel the job immediately, but let fetch finish that stack before aborting
// the transport. Keep the link through the body and discard it on completion.
function networkSignal(source) {
  source.throwIfAborted()
  const controller = new AbortController()
  let pending
  const cancel = () => {
    pending = setImmediate(() => controller.abort(source.reason))
  }
  source.addEventListener('abort', cancel, { once: true })
  return {
    signal: controller.signal,
    dispose() {
      clearImmediate(pending)
      source.removeEventListener('abort', cancel)
    },
  }
}

async function request(url, opts = {}) {
  for (let i = 0; i < 6; i++) {
    opts.signal?.throwIfAborted()
    const u = new URL(url)
    if (u.protocol !== 'https:' || u.username || u.password || u.port || !hosts.has(u.hostname)) invalid()
    const response = await fetch(u, { ...opts, redirect: 'manual', credentials: 'omit', cache: 'no-store' })
    if (![301, 302, 303, 307, 308].includes(response.status)) return response
    await response.body?.cancel()
    url = new URL(response.headers.get('location'), u).href
  }
  invalid()
}
// Stable and beta manifests have independent fallbacks. Back off the
// throttled endpoint only, leaving downloads and signature checks intact.
const retryAfter = new Map()
async function manifest(url, channel, signal, step) {
  if (Date.now() < retryAfter.get(url)) {
    step('cooldown')
    throw Error('manifest cooling down')
  }
  const source = AbortSignal.any([signal, AbortSignal.timeout(9500)])
  const network = networkSignal(source)
  try {
    const response = await request(url, { signal: network.signal })
    const result = await readManifest(url, response, channel, step)
    source.throwIfAborted()
    return result
  } finally {
    network.dispose()
  }
}
async function readManifest(url, response, channel, step) {
  if (!response.ok) {
    if (response.status === 429 || response.status === 403) {
      step('limited')
      const raw = response.headers.get('retry-after')
      const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000
      const now = Date.now()
      const end = raw && /^\d+$/.test(raw) ? now + Number(raw) * 1000 : Date.parse(raw || '')
      const until = end > now ? end : reset > now ? reset : response.status === 429 ? now + 60000 : now
      retryAfter.set(url, Math.min(until, now + 86400000))
    }
    await response.body?.cancel()
    throw Error('manifest unavailable')
  }
  let length = 0
  const chunks = []
  for await (const chunk of response.body) {
    length += chunk.length
    if (length > 65536) invalid()
    chunks.push(chunk)
  }
  step('verify-' + channel)
  const verified = verifyEnvelope(Buffer.concat(chunks).toString(), channel)
  step('signed-' + channel)
  return verified
}
async function lookup(channel, signal, current, step = () => {}) {
  if (!['stable', 'beta'].includes(channel)) invalid()
  const raw = 'https://raw.githubusercontent.com/' + repo + '/main/updates/'
  // Beta also receives the next stable release. Both feeds must independently
  // authenticate. A corrupt response is never treated as "up to date".
  const stable = async () => {
    try {
      step('releases')
      return await manifest(releases + '/latest/download/update-macos.json', 'stable', signal, step)
    } catch (e) {
      if (e instanceof UpdateError || signal.aborted) throw e
      step('stable-mirror')
      return manifest(raw + 'stable.json', 'stable', signal, step)
    }
  }
  if (channel === 'stable') return stable()
  const primary = stable()
  step('beta-feed')
  const [s, b] = await Promise.all([
    primary,
    manifest(raw + 'beta.json', 'beta', signal, step).catch((error) => {
      if (error instanceof UpdateError || signal.aborted) throw error
      return { error }
    }),
  ])
  if (b.error) {
    if (!signal.aborted && current && compare(s.version, current) > 0) return s
    throw b.error
  }
  return compare(b.version, s.version) > 0 ? b : s
}
async function digest(file, signal) {
  const hash = crypto.createHash('sha256')
  for await (const chunk of fs.createReadStream(file, {
    signal,
    flags: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW,
  }))
    hash.update(chunk)
  return hash.digest('hex')
}
async function download({ folder, release: r, signal, onProgress, get = request }) {
  const file = path.join(folder, r.sha256 + (r.from ? '.delta.part' : '.dmg.part'))
  const url = r.from
    ? releases + '/download/v' + r.version + '/' + deltaName(r.from, r.version)
    : address(r.version)
  const stat = await fs.promises.lstat(file).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
  if (stat && (!stat.isFile() || stat.nlink !== 1)) invalid()
  let offset = stat?.size || 0
  if (offset > r.size) {
    await fs.promises.unlink(file)
    offset = 0
  }
  if (offset < r.size) {
    const timeout = new AbortController()
    const combined = AbortSignal.any([signal, timeout.signal])
    const network = networkSignal(combined)
    let timer
    function renew() {
      clearTimeout(timer)
      timer = setTimeout(() => timeout.abort(), 35000)
    }
    renew()
    try {
      const response = await get(url, {
        headers: { ...(offset ? { Range: 'bytes=' + offset + '-' } : {}), 'Accept-Encoding': 'identity' },
        signal: network.signal,
      })
      if (combined.aborted) {
        await response.body?.cancel()
        combined.throwIfAborted()
      }
      if (response.status === 200) offset = 0
      else if (
        response.status !== 206 ||
        response.headers.get('content-range') !== 'bytes ' + offset + '-' + (r.size - 1) + '/' + r.size
      ) {
        await response.body?.cancel()
        if (response.status === 416) await fs.promises.rm(file, { force: true })
        throw new UpdateError('服务器未能继续下载，请重试。')
      }
      const length = response.headers.get('content-length')
      if (length !== null && Number(length) !== r.size - offset) {
        await response.body?.cancel()
        throw new UpdateError('安装包大小与清单不符。')
      }
      const flags =
        fs.constants.O_CREAT |
        fs.constants.O_WRONLY |
        fs.constants.O_NOFOLLOW |
        (offset ? fs.constants.O_APPEND : fs.constants.O_TRUNC)
      const out = await fs.promises.open(file, flags, 0o600)
      let bytes = offset,
        last = 0
      const start = Date.now()
      try {
        for await (const chunk of response.body) {
          combined.throwIfAborted()
          renew()
          if (bytes + chunk.length > r.size) throw new UpdateError('安装包超过清单声明的大小。')
          await out.writeFile(chunk)
          bytes += chunk.length
          const now = Date.now()
          if (now - last >= 180 || bytes === r.size) {
            onProgress({ bytes, speed: Math.round(((bytes - offset) * 1000) / Math.max(now - start, 250)) })
            last = now
          }
        }
      } finally {
        await out.close()
      }
      if (bytes !== r.size) throw new UpdateError('下载中断，可继续下载。')
    } finally {
      clearTimeout(timer)
      network.dispose()
    }
  }
  signal.throwIfAborted()
  onProgress({ bytes: r.size, verifying: true })
  if ((await digest(file, signal)) !== r.sha256) {
    await fs.promises.rm(file, { force: true })
    throw new UpdateError('安装包 SHA-256 校验失败，已删除该文件。请重新下载。')
  }
  return file
}
module.exports = {
  deltaName,
  verifyEnvelope,
  compare,
  filename,
  address,
  download,
  lookup,
  product,
  releases,
  UpdateError,
}
