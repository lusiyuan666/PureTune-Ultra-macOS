const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { channel } = require('node:diagnostics_channel')
const { once } = require('node:events')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { manager } = require('../app/update-manager.cjs')
const { download } = require('../app/update-feed.cjs')

const data = Buffer.from('0123456789abcd')
const release = {
  version: '1.3.2',
  sha256: crypto.createHash('sha256').update(data).digest('hex'),
  size: data.length,
}
function profile(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-cancel-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

// Use the actual runtime's fetch, but send all requests to a local server.
// Re-enter the caller while undici still has its request constructor on the stack.
async function transport(t, onCreate, onRequest = () => {}) {
  const server = http.createServer(onRequest)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  const created = channel('undici:request:create')
  const original = global.fetch
  let inside = false
  const listener = () => {
    if (inside) onCreate()
  }
  created.subscribe(listener)
  global.fetch = (_, init) => {
    inside = true
    try {
      return original(url, init)
    } finally {
      inside = false
    }
  }
  t.after(() => {
    global.fetch = original
    created.unsubscribe(listener)
    server.close()
    server.closeAllConnections()
  })
}

test(
  'quit during construction of the automatic update request cancels without an uncaught error',
  { timeout: 6000 },
  async (t) => {
    const updates = manager({ home: profile(t), current: '1.3.2', notify() {} })
    const requests = []
    await transport(t, () => requests.push(updates.closing()))
    await updates.check(true)
    assert.equal(updates.view().phase, 'idle')
    assert.deepEqual(requests, [true])
  },
)

test(
  'pause during construction of an installer request keeps the original partial file',
  { timeout: 6000 },
  async (t) => {
    const folder = profile(t)
    const part = path.join(folder, release.sha256 + '.dmg.part')
    const initial = data.subarray(0, 4)
    fs.writeFileSync(part, initial)
    const controller = new AbortController()
    await transport(t, () => controller.abort())
    await assert.rejects(download({ folder, release, signal: controller.signal, onProgress() {} }), {
      name: 'AbortError',
    })
    assert.deepEqual(fs.readFileSync(part), initial)
  },
)

test(
  'cancelling a pending read keeps the written prefix and resumes at that byte',
  { timeout: 6000 },
  async (t) => {
    const folder = profile(t)
    const transfer = new AbortController()
    const ranges = []
    await transport(
      t,
      () => {},
      (req, res) => {
        ranges.push(req.headers.range)
        if (!req.headers.range) {
          res.writeHead(200, { 'Content-Length': data.length })
          res.write(data.subarray(0, 4))
        } else {
          res.writeHead(206, { 'Content-Range': 'bytes 4-13/14' })
          res.end(data.subarray(4))
        }
      },
    )
    const onProgress = ({ bytes }) => {
      if (bytes === 4) transfer.abort()
    }
    await assert.rejects(download({ folder, release, signal: transfer.signal, onProgress }), {
      name: 'AbortError',
    })
    const file = await download({ folder, release, signal: new AbortController().signal, onProgress() {} })
    assert.deepEqual(ranges, [undefined, 'bytes=4-'])
    assert.deepEqual(fs.readFileSync(file), data)
  },
)

test('a pending automatic update timer cannot start a new request during quit', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let calls = 0
  const updates = manager({
    home: profile(t),
    current: '1.3.2',
    notify() {},
    lookup: async () => {
      calls++
      return release
    },
  })
  updates.start()
  assert(updates.closing())
  t.mock.timers.tick(3100)
  await Promise.resolve()
  assert.equal(calls, 0)
  assert.equal(updates.view().phase, 'idle')
})
