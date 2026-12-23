const assert = require('node:assert/strict'),
  fs = require('node:fs')
const playbackFixture = require('./playback-fixture.cjs')
playbackFixture(async ({ app, w, rpc }) => {
  w.setDefaultTimeout(8000)
  const track = (await rpc('state')).state.track
  const result = await w.evaluate(async (key) => {
    const widths = []
    for (const side of [68, 150, 300, 1200]) {
      const img = new Image()
      img.src = 'pure-art://cover/' + key + '?size=' + side
      await img.decode()
      widths.push(img.naturalWidth)
    }
    return widths
  }, track.key)
  assert.deepEqual(result, [68, 128, 128, 128])
  await app.evaluate(
    ({ net, nativeImage }, png) => {
      const image = nativeImage.createFromBuffer(Buffer.from(png, 'base64'))
      globalThis.coverReads = []
      globalThis.mirrorReads = []
      const original = net.fetch.bind(net)
      net.fetch = async (address, opts) => {
        if (address.includes('M000Stall42')) {
          const u = new URL(address)
          globalThis.mirrorReads.push([u.hostname, u.pathname, opts.credentials, opts.redirect])
          if (globalThis.mirrorReads.length === 1)
            return new Promise((resolve, reject) => {
              opts.signal.addEventListener('abort', () => reject(opts.signal.reason), { once: true })
            })
          return new Response(image.toPNG(), { headers: { 'Content-Type': 'image/png' } })
        }
        if (!address.includes('/T002R') && !address.includes('/anon/')) return original(address, opts)
        globalThis.coverReads.push(address)
        if (address.includes('R1200x')) return new Response('not found', { status: 404 })
        if (opts.credentials !== 'omit' || opts.redirect !== 'error') throw Error('Unexpected cover options')
        const side = Number(address.match(/(?:R|param=)(\d+)/)?.[1] || 128)
        return new Response(image.resize({ width: side, height: side }).toPNG())
      }
    },
    fs.readFileSync('app/generated/brand.png', 'base64'),
  )
  const values = await w.evaluate(async () => {
    const { art } = await import('./ui-kit.js')
    async function img(address, cls) {
      const host = document.createElement('span')
      host.innerHTML = art(address, cls, 'Cover', false)
      document.body.append(host)
      const element = host.querySelector('img')
      await element.decode()
      const value = [element.currentSrc, element.naturalWidth]
      host.remove()
      return value
    }
    const top = await img('https://y.gtimg.cn/music/photo_new/T002R300x300M000AbCde1.jpg', 'cover')
    const tiny = await img('https://p1.music.126.net/anon/178.jpg', 'tiny')
    const repeat = new Image()
    repeat.src = tiny[0] + '&again=1'
    await repeat.decode()
    const invalid = new Image()
    invalid.src = 'pure-art://album/' + encodeURIComponent('https://invalid.example/other.jpg') + '?size=800'
    await invalid.decode().catch(() => {})
    return { top, tiny, ok: !!repeat.naturalWidth, invalid: invalid.naturalWidth, ratio: devicePixelRatio }
  })
  assert(values.ok)
  assert.equal(values.invalid, 0)
  const log = await app.evaluate(() => globalThis.coverReads)
  assert.match(log.join(' '), /T002R800x800/)
  assert.equal(log.length, values.ratio > 1 ? 3 : 2)
  assert.match(values.tiny[0], /size=(68|150)$/)
  const stats = await rpc('metrics')
  assert(stats.pictures.hits >= 1)
  assert.equal(stats.pictures.count, 2)
  await w.evaluate(async () => {
    const { art } = await import('./ui-kit.js')
    for (const [code, cls] of [
      ['T002', 'tiny'],
      ['T001', 'portrait'],
    ]) {
      const u =
        'https://y.gtimg.cn/music/photo_new/' +
        code +
        'R300x300M000Stall42' +
        (code === 'T001' ? '_5' : '') +
        '.jpg'
      const wrap = document.createElement('span')
      wrap.innerHTML = art(u, cls, '', false)
      document.body.append(wrap)
      await wrap.querySelector('img').decode()
      wrap.remove()
    }
  })
  const retries = await app.evaluate(() => globalThis.mirrorReads)
  assert.equal(retries.length, 3, 'the second public image should reuse the responsive host')
  assert.notEqual(retries[0][0], retries[1][0])
  assert.equal(retries[0][1], retries[1][1])
  assert.equal(retries[1][0], retries[2][0])
  assert.match(retries[2][1], /T001R\d+x\d+M000Stall42_5\.jpg$/)
  assert(retries.every(([, , credentials, redirect]) => credentials === 'omit' && redirect === 'error'))
  console.log('PASS stalled QQ image host, artist version and same-proxy fallback')
  // Two requests for the final song can arrive together after A → B → A.
  // Warm the real cache, then release only the active reader as a track
  // change does. Both callers must see the same valid palette.
  const shared = await app.evaluate(
    async ({ app }, png) => {
      const path = process.getBuiltinModule('path')
      const load = process
        .getBuiltinModule('module')
        .createRequire(path.join(app.getAppPath(), 'package.json'))
      const art = load('./app/artwork.cjs')
      const local = { key: 'cover-reader', source: 2, cover: 'local' }
      const opts = { key: local.key, effect: 'Solid', light: true, lyricLight: true }
      let reads = 0,
        mixes = 0
      const invoke = async (op) => {
        if (op === 'art') {
          reads++
          return png
        }
        if (op !== 'ambient') throw Error('Unexpected artwork operation')
        mixes++
        return {
          surface: Buffer.alloc(480 * 270 * 4, 255).toString('base64'),
          palette: { primary: { r: 39, g: 122, b: 201 } },
        }
      }
      const read = () => art.artwork(local, opts, invoke)
      art.releaseArtwork(true)
      const [warm, parallel] = await Promise.all([read(), read()])
      art.releaseArtwork()
      const hot = await Promise.all([read(), read(), read()])
      const count = { reads, mixes }
      art.releaseArtwork()
      const stale = read()
      art.releaseArtwork()
      const rejected = (await stale) === null
      const empty = await art.artwork(local, opts, async () => '')
      const retried = await read()
      const dark = () => art.artwork(local, { ...opts, light: false }, invoke)
      const [lightResult, darkResult, darkAgain] = await Promise.all([read(), dark(), dark()])
      const separate = warm === lightResult && warm !== darkResult && darkResult === darkAgain && mixes === 2
      const high = { ...opts, high: true }
      const unavailable = async (op) => {
        if (op === 'ambient') throw Error('Temporary mix failure')
        return invoke(op)
      }
      const failed = await Promise.allSettled([
        art.artwork(local, high, unavailable),
        art.artwork(local, high, unavailable),
      ])
      const recovered =
        failed.every((r) => r.status === 'rejected') && !!(await art.artwork(local, high, invoke))?.palette
      return {
        separate,
        recovered,
        ...count,
        retry: empty === null && retried === warm,
        same: warm === parallel && hot.every((value) => value === warm && value?.palette?.primary?.b === 201),
        stale: rejected,
      }
    },
    fs.readFileSync('app/generated/brand.png', 'base64'),
  )
  assert.deepEqual(shared, {
    reads: 2,
    mixes: 1,
    same: true,
    stale: true,
    retry: true,
    separate: true,
    recovered: true,
  })
  console.log('PASS concurrent cover hits keep the final palette and reject stale replies')
  const clear = await rpc('maintenance', { action: 'trim', kind: 'covers' })
  assert.equal(clear.coverDisk, 0)
  assert.equal(clear.covers, 0)
  console.log(
    'PASS ImageIO dimensions, high DPI, QQ 1200 to 800 fallback, hit, reject and clear',
    result,
    values.ratio,
    stats.pictures,
  )
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
