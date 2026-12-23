const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  crypto = require('node:crypto')
const { manager } = require('../app/update-manager.cjs')
const { verifyEnvelope, product, download, compare, address } = require('../app/update-feed.cjs')
const data = Buffer.from('abcd0123456789')
const release = {
  product,
  version: '1.2.13',
  channel: 'stable',
  arch: 'arm64',
  size: data.length,
  sha256: crypto.createHash('sha256').update(data).digest('hex'),
  notes: '更新',
  publishedAt: '2026-12-14T12:00:00Z',
}
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519')
function sign(fields = {}) {
  const payload = JSON.stringify({ ...release, ...fields })
  return JSON.stringify({
    payload,
    signature: crypto.sign(null, Buffer.from(payload), privateKey).toString('base64'),
  })
}
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'PT-update-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}
test('version order, stable promotion and channel separation', () => {
  assert(compare('1.2.13', '1.2.13-beta.9') > 0)
  assert(compare('1.2.13-beta.11', '1.2.13-beta.2') > 0)
  assert(compare('1.10.0', '1.9.27') > 0)
  assert.equal(compare('1.2.13', '1.2.13'), 0)
  assert.throws(() => address('../evil'))
  assert.throws(() => verifyEnvelope(sign({ version: '1.2.14-beta.1' }), 'stable', publicKey))
  assert.throws(() => verifyEnvelope(sign(), 'beta', publicKey))
})
test('manifest authentication, integrity, size, product and architecture', () => {
  assert.equal(verifyEnvelope(sign(), 'stable', publicKey).version, '1.2.13')
  assert.throws(() => verifyEnvelope(sign(), 'stable'))
  assert.throws(() => verifyEnvelope(sign().replace('1.2.13', '1.2.99'), 'stable', publicKey))
  for (const f of [{ size: 0 }, { size: 2 ** 32 }, { arch: 'x64' }, { product: 'other' }, { sha256: 'abc' }])
    assert.throws(() => verifyEnvelope(sign(f), 'stable', publicKey))
})
test('resumes validated ranges; 200 response restarts; corrupt download removed', async (t) => {
  const folder = temp(t),
    file = path.join(folder, release.sha256 + '.dmg.part')
  const opts = { folder, release, signal: new AbortController().signal, onProgress: () => {} }
  fs.writeFileSync(file, data.subarray(0, 4))
  await download({
    ...opts,
    get: async (url, init) => {
      assert.equal(url, address(release.version))
      assert.equal(init.headers.Range, 'bytes=4-')
      return new Response(data.subarray(4), { status: 206, headers: { 'Content-Range': 'bytes 4-13/14' } })
    },
  })
  assert.deepEqual(fs.readFileSync(file), data)
  fs.writeFileSync(file, 'junk')
  await assert.rejects(
    download({
      ...opts,
      get: async () => new Response(data, { status: 206, headers: { 'Content-Range': 'bytes 0-13/14' } }),
    }),
  )
  await download({ ...opts, get: async () => new Response(data) })
  assert.deepEqual(fs.readFileSync(file), data)
  fs.writeFileSync(file, Buffer.alloc(data.length))
  await assert.rejects(download({ ...opts, get: async () => assert.fail() }), /SHA-256/)
  assert(!fs.existsSync(file))
})
test('short read can be resumed and oversized files cannot be installed', async (t) => {
  const opts = { folder: temp(t), release, signal: new AbortController().signal, onProgress: () => {} }
  await assert.rejects(download({ ...opts, get: async () => new Response(data.subarray(0, 3)) }), /中断/)
  await assert.rejects(download({ ...opts, get: async () => new Response(Buffer.alloc(18)) }), /大小/)
})
test('per-channel check time, manual override, skip, later, no downgrade, preferences', async (t) => {
  let calls = 0,
    time = Date.now(),
    version = '1.2.13'
  const args = {
    home: temp(t),
    current: '1.2.12',
    notify: () => {},
    now: () => time,
    lookup: async () => {
      calls++
      return { ...release, version }
    },
  }
  const m = manager(args)
  await Promise.all([m.check(true), m.check(true)])
  assert.equal(calls, 1)
  m.act('skip')
  await manager(args).check(true)
  assert.equal(calls, 1)
  time += 86400001
  const later = manager(args)
  await later.check(true)
  assert.equal(later.view().phase, 'skipped')
  await later.check()
  assert.equal(later.view().phase, 'available')
  later.act('later')
  later.act('channel', 'beta')
  assert.equal(later.view().checked, 0)
  later.act('auto', false)
  const b = manager(args)
  assert.equal(b.view().channel, 'beta')
  assert(!b.view().automatic)
  version = '1.2.10'
  await b.check(true)
  assert.equal(calls, 3)
  await b.check()
  assert.equal(b.view().phase, 'current')
  assert.equal(b.view().release, null)
})
test('cancellation keeps the old version; installation is single-flight and only after verification', async (t) => {
  let installs = 0,
    quits = 0,
    fetches = 0
  const opts = {
    home: temp(t),
    current: '1.2.11',
    target: 'app',
    lookup: async () => release,
    notify: () => {},
    install: {
      preflight: async () => {},
      stageImage: async () => {
        installs++
      },
      handoff: async () => {},
    },
    download: async ({ signal }) => {
      fetches++
      signal.throwIfAborted()
      return path.join(opts.home, 'test')
    },
    quit: () => quits++,
  }
  const m = manager(opts)
  await m.check()
  const p = m.upgrade()
  m.act('pause')
  await p
  assert.equal(m.view().phase, 'paused')
  assert.equal(installs, 0)
  await Promise.all([m.upgrade(), m.upgrade()])
  assert.equal(fetches, 2)
  assert.equal(installs, 1)
  assert.equal(quits, 1)
  const bad = manager({
    ...opts,
    download: async () => {
      throw Error()
    },
  })
  await bad.check()
  await bad.upgrade()
  assert.equal(bad.view().phase, 'error')
  assert.equal(installs, 1)
  assert.equal(quits, 1)
})
test('an offline launch cannot start a check loop and manual retry remains available', async (t) => {
  let count = 0
  const options = {
    home: temp(t),
    current: '1.2.13',
    notify: () => {},
    lookup: async () => {
      count++
      throw Error('offline')
    },
  }
  const first = manager(options)
  await first.check(true)
  assert.equal(first.view().phase, 'error')
  assert.equal(first.view().checked, 0)
  const afterRestart = manager(options)
  await afterRestart.check(true)
  assert.equal(count, 1)
  await afterRestart.check()
  assert.equal(count, 2)
})
test('a blocked cache path cannot prevent startup or silently lose user choices', async (t) => {
  const home = temp(t)
  fs.writeFileSync(path.join(home, 'Updates'), 'unrelated data')
  const m = manager({ home, current: '1.2.13', notify: () => {}, lookup: async () => release })
  await m.check(true)
  assert.match(m.view().error, /目录权限/)
  assert.throws(() => m.act('channel', 'beta'), /目录权限/)
  assert.equal(m.view().channel, 'stable')
  assert.equal(fs.readFileSync(path.join(home, 'Updates'), 'utf8'), 'unrelated data')
})

test('beta transport errors only allow a verified, strictly newer stable release', async (t) => {
  const feed = require('../app/update-feed.cjs')
  const stable = fs.readFileSync(path.resolve('../updates/stable.json'), 'utf8')
  const version = feed.verifyEnvelope(stable, 'stable').version
  let badSignature = false
  const original = global.fetch
  t.after(() => {
    global.fetch = original
  })
  global.fetch = async (url) => {
    if (url.hostname === 'github.com') throw new TypeError('offline')
    if (url.pathname.endsWith('beta.json')) {
      if (badSignature) return new Response(stable)
      throw new TypeError('offline')
    }
    return new Response(stable)
  }
  const check = (v) => feed.lookup('beta', new AbortController().signal, v)
  assert.equal((await check('1.0.0')).version, version)
  await assert.rejects(check(version), /offline/)
  badSignature = true
  await assert.rejects(check('1.0.0'), /验证失败/)
})
test('signed deltas bind both versions and cannot replace full package metadata', () => {
  const delta = { from: '1.2.12', size: 5, sha256: release.sha256 }
  assert.deepEqual(verifyEnvelope(sign({ delta }), 'stable', publicKey).delta, delta)
  for (const changes of [
    { from: '../invalid' },
    { from: release.version },
    { size: release.size },
    { size: 0 },
    { sha256: 'bad' },
  ])
    assert.throws(() => verifyEnvelope(sign({ delta: { ...delta, ...changes } }), 'stable', publicKey))
})
test('delta failure falls back to the full image once, mismatched base never tries a patch', async (t) => {
  for (const mode of ['success', 'bad', 'other']) {
    const ops = []
    const home = temp(t)
    const candidate = { ...release, delta: { from: '1.2.12', size: 5, sha256: release.sha256 } }
    const m = manager({
      home,
      current: mode === 'other' ? '1.2.11' : '1.2.12',
      target: 'app',
      lookup: async () => candidate,
      notify: () => {},
      quit: () => ops.push('quit'),
      download: async ({ release }) => {
        ops.push(release.from ? 'patch' : 'full')
        return path.join(home, 'dummy')
      },
      install: {
        preflight: async () => {},
        stageDelta: async () => {
          if (mode === 'bad') throw Error()
          return 'delta'
        },
        stageImage: async () => 'dmg',
        handoff: async (app, kind) => ops.push(kind),
      },
    })
    await m.check()
    await m.upgrade()
    assert.deepEqual(
      ops,
      mode === 'success'
        ? ['patch', 'delta', 'quit']
        : mode === 'bad'
          ? ['patch', 'full', 'dmg', 'quit']
          : ['full', 'dmg', 'quit'],
    )
  }
})
test('rate limited stable source uses a signed fallback until Retry-After expires', async (t) => {
  const feed = require('../app/update-feed.cjs')
  const signed = fs.readFileSync(path.resolve('../updates/stable.json'), 'utf8')
  const original = global.fetch,
    clock = Date.now
  let time = clock(),
    primary = 0,
    fallback = 0
  t.after(() => {
    global.fetch = original
    Date.now = clock
  })
  Date.now = () => time
  global.fetch = async (url) => {
    if (url.hostname === 'github.com') {
      if (++primary === 1) return new Response('', { status: 429, headers: { 'Retry-After': '20' } })
    } else fallback++
    return new Response(signed)
  }
  const steps = []
  const read = () => feed.lookup('stable', new AbortController().signal, '1.0.0', (name) => steps.push(name))
  await read()
  assert.deepEqual(steps.splice(0), [
    'releases',
    'limited',
    'stable-mirror',
    'verify-stable',
    'signed-stable',
  ])
  await read()
  assert.deepEqual(steps.splice(0), [
    'releases',
    'cooldown',
    'stable-mirror',
    'verify-stable',
    'signed-stable',
  ])
  assert.deepEqual([primary, fallback], [1, 2])
  time += 21000
  await read()
  assert.deepEqual([primary, fallback], [2, 2])
})

test('update diagnostics are local to the channel and exclude server strings and stale callbacks', async (t) => {
  let stale
  const m = manager({
    home: temp(t),
    current: '1.2.13',
    notify: () => {},
    lookup: async (channel, signal, current, step) => {
      stale = step
      step('releases')
      step('https://example.test/private')
      step('signed-stable')
      return release
    },
  })
  await m.check()
  stale('limited')
  assert.deepEqual(m.view().steps, ['releases', 'signed-stable'])
  m.view().steps.length = 0
  assert.equal(m.view().steps.length, 2)
  m.act('channel', 'beta')
  assert.deepEqual(m.view().steps, [])
  m.act('channel', 'stable')
  assert.deepEqual(m.view().steps, ['releases', 'signed-stable'])
})
