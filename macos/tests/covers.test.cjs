const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os')
const { cache, idFor } = require('../app/cover-cache.cjs')
const { fetchCover } = require('../app/cover-network.cjs')
const { anonymous, variants, renditions } = require('../app/cover-source.mjs')
const signal = () => new AbortController().signal
const url = (i) => 'https://p1.music.126.net/Abc_qw/' + i + '.jpg'
const qq = 'https://y.gtimg.cn/music/photo_new/T002R300x300M000AbCd1.jpg'
const image = fs.readFileSync(path.join(__dirname, '../app/generated/brand.png'))
const temp = (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-cache-'))
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }))
  return folder
}

test('only anonymous album addresses are resized and offered read retry', () => {
  for (const unsafe of [
    'http://p1.music.126.net/X/23.jpg',
    url(1) + '?token=secret',
    url(1) + '#x',
    'https://user@p1.music.126.net/X/23.jpg',
    'https://p1.music.126.net.invalid/X/23.jpg',
    'https://p1.music.126.net:8080/X/23.jpg',
    'https://y.qq.com/api/account',
    'file:///tmp/1.jpg',
  ]) {
    assert.equal(anonymous(unsafe), undefined)
    assert.deepEqual(variants(unsafe, 800), [])
    assert.equal(renditions(unsafe, 'tiny'), undefined)
  }
  assert.deepEqual(
    variants(qq, 1200),
    [1200, 800, 300].map((n) => qq.replace('300x300', n + 'x' + n)),
  )
  assert.equal(variants(url(3) + '?param=300y300', 1200)[0], url(3) + '?param=1200y1200')
  assert.match(renditions(url(2), 'tiny').srcset, /size=150 2x/)
  assert.match(renditions('pure-art://cover/2-56?v=7', 'cover').srcset, /\?v=7&size=1200 2x/)
})
test('cache trims by count and size, preserves recent images and never deletes hand-assigned covers', async (t) => {
  const folder = temp(t)
  fs.writeFileSync(path.join(folder, 'manual.png'), image)
  const alias = path.join(folder, idFor('other'))
  fs.symlinkSync(path.join(folder, 'manual.png'), alias)
  let requests = 0
  const load = async () => {
    requests++
    return image
  }
  const disk = cache(folder, load, { highCount: 3, lowCount: 2 })
  const get = (i) => disk.get(url(i), 150, signal())
  for (const id of [1, 2, 3, 1, 4, 1]) assert.deepEqual(await get(id), image)
  assert.equal(requests, 4)
  assert.equal(disk.stats().count, 2)
  assert.equal(disk.stats().bytes, 2 * image.length)
  const cold = cache(folder, load, { highBytes: image.length, lowBytes: image.length })
  await cold.ready()
  assert.equal(cold.stats().count, 1)
  await cold.clear()
  assert.equal(cold.stats().bytes, 0)
  assert.deepEqual(fs.readFileSync(alias), image)
  assert(fs.lstatSync(alias).isSymbolicLink())
  const symlink = path.join(folder, 'link')
  fs.symlinkSync(folder, symlink)
  const skip = cache(symlink, load)
  assert.deepEqual(await skip.get(qq, 300, signal()), image)
  assert.equal(skip.stats().count, 0)
})
test('recycling a row keeps a shared request alive and clearing blocks stale completions', async (t) => {
  const folder = temp(t)
  let received,
    resolve,
    requests = 0
  const ready = () =>
    new Promise((done) => {
      received = done
    })
  const disk = cache(folder, async () => {
    requests++
    received()
    return new Promise((done) => {
      resolve = done
    })
  })
  let start = ready()
  const abort = new AbortController()
  const a = disk.get(qq, 500, abort.signal),
    b = disk.get(qq, 500, signal())
  await start
  abort.abort()
  await assert.rejects(a)
  resolve(image)
  assert.deepEqual(await b, image)
  assert.equal(requests, 1)
  assert.equal(disk.stats().count, 1)
  start = ready()
  const c = disk.get(url(8), 500, signal())
  await start
  await disk.clear()
  resolve(image)
  await assert.rejects(c)
  assert.equal(disk.stats().count, 0)
  assert.deepEqual(fs.readdirSync(folder), [])
})
test('transparent artwork fallback is opt in and never replays authentication, TLS or status errors', async () => {
  let retries = 0
  const direct = async () => {
    retries++
    return new Response(image)
  }
  const blocked = async () => {
    throw Error('net::ERR_TUNNEL_CONNECTION_FAILED')
  }
  for (const [address, fetch, enabled] of [
    [url(4), blocked, false],
    [url(4) + '?p=1', blocked, true],
    [
      qq,
      async () => {
        throw Error('net::ERR_CERT_DATE_INVALID')
      },
      true,
    ],
    [qq, async () => new Response('no', { status: 403 }), true],
    [qq, async () => new Response('not an image'), true],
  ])
    await assert.rejects(fetchCover(address, signal(), fetch, () => enabled, direct))
  assert.equal(retries, 0)
  for (const failure of [blocked, async () => new Response('login', { status: 407 })])
    assert.deepEqual(await fetchCover(qq, signal(), failure, () => true, direct), image)
  assert.equal(retries, 2)
})

const { qqArtworkTransport } = require('../app/cover-network.cjs')
const portrait = 'https://y.gtimg.cn/music/photo_new/T001R150x150M000AbCd1_11.jpg'
const mirror = (src) => src.replace('https://y.gtimg.cn/', 'https://y.qq.com/')
test('QQ artist photos preserve the version, size and host restrictions', () => {
  assert.equal(anonymous(portrait), 'qq')
  assert.equal(anonymous(mirror(portrait)), 'qq')
  assert.deepEqual(
    variants(portrait, 500),
    [500, 300, 150].map((n) => portrait.replace('150x150', n + 'x' + n)),
  )
  assert.match(renditions(portrait, 'portrait').srcset, /size=500 2x/)
  assert.equal(renditions(portrait, 'avatar'), undefined)
  for (const address of [
    portrait + '?token=test',
    portrait.replace('_11', '_private'),
    portrait.replace('T001', 'T004'),
    portrait.replace('y.gtimg.cn', 'i.gtimg.cn'),
    qq.replace('1.jpg', '1_11.jpg'),
  ]) {
    assert.equal(anonymous(address), undefined)
    assert.deepEqual(variants(address, 300), [])
  }
})
test('QQ images can survive one stalled host using the same system network policy', async () => {
  const requests = []
  let now = 0
  const network = qqArtworkTransport(
    async (address, opts) => {
      requests.push(address)
      assert.equal(opts.credentials, 'omit')
      assert.equal(opts.redirect, 'error')
      assert.equal(opts.cache, 'no-store')
      if (requests.length === 1)
        await new Promise((resolve, reject) => {
          opts.signal.addEventListener('abort', () => reject(opts.signal.reason), { once: true })
        })
      return new Response(image, { headers: { 'Content-Type': 'image/png' } })
    },
    { timeout: 18, now: () => now },
  )
  const noDirect = () => assert.fail('unexpected request for direct transport')
  assert.deepEqual(await fetchCover(qq, signal(), network, noDirect), image)
  now += 50
  assert.deepEqual(await fetchCover(portrait, signal(), network, noDirect), image)
  now += 301000
  assert.deepEqual(await fetchCover(qq, signal(), network, noDirect), image)
  assert.deepEqual(requests, [qq, mirror(qq), mirror(portrait), qq])
})
test('QQ mirror honours cancellation, HTTP results, non-public URLs and TLS errors', async () => {
  for (const [address, kind] of [
    [qq, 'abort'],
    [qq, 'http'],
    [qq, 'tls'],
    [qq + '?key=test', 'offline'],
    [url(3), 'offline'],
  ]) {
    const ctl = new AbortController()
    const calls = []
    const blocked = qqArtworkTransport(async (address) => {
      calls.push(address)
      if (kind === 'abort') ctl.abort()
      if (kind === 'http') return new Response('', { status: 403 })
      if (kind === 'tls') throw Error('net::ERR_CERT_AUTHORITY_INVALID')
      throw Error('net::ERR_CONNECTION_FAILED')
    })
    await assert.rejects(fetchCover(address, ctl.signal, blocked, () => false))
    assert.deepEqual(calls, [address])
  }
  const targets = []
  const network = qqArtworkTransport(async (address) => {
    targets.push(address)
    if (targets.length !== 2 && targets.length !== 4) throw Error('net::ERR_CONNECTION_TIMED_OUT')
    return new Response(image, { headers: { 'Content-Type': 'image/png' } })
  })
  for (let i = 0; i < 2; i++) assert.deepEqual(await fetchCover(qq, signal(), network, () => false), image)
  assert.deepEqual(targets, [qq, mirror(qq), mirror(qq), qq])
})
