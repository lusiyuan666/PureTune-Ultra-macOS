// Optional live test. Use an anonymous, disposable profile and real public
// images. Only the primary host stalls. Never log URLs, song keys or names.
const assert = require('node:assert/strict')
const fixture = require('./playback-fixture.cjs')
fixture(async ({ app, w, rpc }) => {
  w.setDefaultTimeout(8500)
  const songs = await rpc('search', { text: '古典音乐', source: 1 })
  const song = songs.find(
    (t) =>
      t.fee !== 1 &&
      /^https:\/\/y\.gtimg\.cn\/music\/photo_new\/T002R300x300M000[a-zA-Z0-9]+\.jpg$/.test(t.cover),
  )
  assert(song, 'public QQ sample missing')
  const artists = await rpc('searchArtists', { text: '周杰伦', source: 1 })
  const artist = artists.find((t) =>
    /^https:\/\/y\.gtimg\.cn\/music\/photo_new\/T001R\d+x\d+M000[a-zA-Z0-9]+(?:_\d+)?\.jpg$/.test(t.cover),
  )
  assert(artist, 'no public singer image')
  await app.evaluate(({ net }) => {
    const original = net.fetch
    const primary = original.bind(net)
    const summary = { blocked: 0, retrieved: 0, refused: 0, sizes: [], artist: 0 }
    globalThis[Symbol.for('pureTune.qqCoverTest')] = { original, summary }
    net.fetch = async function (address, options) {
      const u = new URL(address)
      if (!/^\/music\/photo_new\/T00[12]R\d+x\d+M000[a-zA-Z0-9]+(?:_\d+)?\.jpg$/.test(u.pathname))
        return primary(address, options)
      if (
        options?.credentials !== 'omit' ||
        options.redirect !== 'error' ||
        u.search ||
        u.username ||
        u.password ||
        u.protocol !== 'https:'
      ) {
        summary.refused++
        throw Error('invalid call')
      }
      if (u.hostname === 'y.gtimg.cn') {
        summary.blocked++
        return new Promise((_, reject) => {
          if (options.signal.aborted) reject(options.signal.reason)
          else options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
        })
      }
      if (u.hostname !== 'y.qq.com') throw Error('unexpected host')
      const result = await primary(address, options)
      if (result.status === 200) {
        summary.retrieved++
        if (u.pathname.includes('T001')) summary.artist++
        summary.sizes.push(+u.pathname.match(/R(\d+)x/)[1])
      }
      return result
    }
  })
  let portrait, selectMs, paintMs, result
  try {
    const begin = Date.now()
    assert(await rpc('select', { key: song.key, keys: [song.key] }))
    const selected = Date.now()
    await w.waitForFunction(
      (key) =>
        document.querySelector('#backdrop').dataset.track === key &&
        document.querySelector('#large img')?.naturalWidth > 0,
      song.key,
    )
    paintMs = Date.now() - selected
    selectMs = selected - begin
    const state = (await rpc('state')).state
    assert(state.track.key === song.key && state.playing && state.volume === 0)
    portrait = await w.evaluate(async (address) => {
      const { art } = await import('./ui-kit.js')
      const el = document.createElement('div')
      el.innerHTML = art(address, 'portrait', '', false)
      document.body.append(el)
      const img = el.querySelector('img')
      try {
        await img.decode()
        return img.naturalWidth
      } finally {
        el.remove()
      }
    }, artist.cover)
  } finally {
    result = await app.evaluate(({ net }) => {
      const key = Symbol.for('pureTune.qqCoverTest')
      const { original, summary } = globalThis[key]
      net.fetch = original
      delete globalThis[key]
      return summary
    })
  }
  assert(
    portrait > 0 && result.blocked >= 1 && result.artist > 0 && result.refused === 0 && result.retrieved >= 2,
  )
  assert(result.sizes.includes(1200) || result.sizes.includes(800))
  console.log('interop', JSON.stringify({ ...result, portrait, selectMs, paintMs }))
  console.log('PASS live mirror palette and artist, forced first host stall, no credentials')
}).catch((e) => {
  console.error('FAIL live QQ cover test', e.name, e.code || '')
  process.exitCode = 1
})
