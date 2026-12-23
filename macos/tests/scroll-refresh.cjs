// Measure live row coverage in a moving playlist and drawer. No account data.
// Keep the audio clock running while an isolated renderer holds a large queue.
const assert = require('node:assert/strict')
const fixture = require('./playback-fixture.cjs')
const traceWindow = require('./window-trace.cjs')
const minimum = Number(process.env.REQUIRE_HZ || 0)

async function measure({ mode, duration, travel }) {
  const drawer = mode === 'drawer'
  const viewport = document.querySelector(drawer ? '#drawer .qrows' : 'main')
  const content = viewport.querySelector(drawer ? '.tracks-window' : '#rows.tracks-window')
  const rows = content.children
  const height = drawer ? 54 : 56
  const origin =
    content.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop
  const view = viewport.clientHeight
  const distance = Math.min(travel, content.offsetHeight - view - 80)
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
  const round = (n) => +n.toFixed(2)
  const stamps = []
  const actual = []
  let gaps = 0,
    peak = 0,
    huge = 0,
    highest = 0,
    touched = 0
  viewport.scrollTop = origin
  await frame()
  await frame()
  const start = await frame()
  performance.mark('PT-start-' + mode)
  let t = start
  do {
    const ratio = Math.min(1, (t - start) / duration)
    viewport.scrollTop = origin + ((1 - Math.cos(2 * Math.PI * ratio)) * distance) / 2
    stamps.push(t)
    actual.push(performance.now())
    const top = viewport.scrollTop - origin
    const mounted = rows.length
    const lo = Number(rows[0]?.getAttribute('aria-posinset')) - 1
    const hi = Number(rows[mounted - 1]?.getAttribute('aria-posinset'))
    if (!mounted || hi - lo !== mounted || lo * height > top + 1 || hi * height < top + view - 1) gaps++
    const index = Math.max(0, Math.min(mounted - 1, Math.floor((top + view / 2) / height) - lo))
    const row = rows[index]
    if (row && row.offsetHeight !== height) huge++
    if (row && row.textContent.includes('联合演唱')) touched++
    highest = Math.max(highest, Math.floor(top / height))
    peak = Math.max(peak, mounted)
    if (ratio === 1) break
    t = await frame()
  } while (true)
  performance.mark('PT-end-' + mode)
  const delta = stamps
    .slice(1)
    .map((x, i) => x - stamps[i])
    .sort((a, b) => a - b)
  return {
    mode,
    frames: delta.length,
    elapsed: round(t - start),
    rate: round((1000 * delta.length) / (t - start)),
    peak,
    highest,
    touched,
    gaps,
    huge,
    p95: round(delta[Math.floor(delta.length * 0.95)]),
    max: round(delta.at(-1)),
    actualMax: round(Math.max(...actual.slice(1).map((x, i) => x - actual[i]))),
  }
}

fixture(async ({ w, wait, click, rpc }) => {
  const screen = (await rpc('metrics')).hz
  assert(screen >= minimum)
  await w.evaluate(async () => {
    const { ctx, remember } = await import('./player.js')
    const artists = Array.from({ length: 32 }, (_, i) => ({ name: '联合演唱者' + (i + 1) }))
    const label = artists.map((a) => a.name).join(' / ')
    const songs = Array.from({ length: 5000 }, (_, i) => ({
      key: '0-' + (100000 + i),
      source: 0,
      name: '曲目 ' + i,
      durationMs: 123000,
      album: '专辑 ' + i,
      artists: i % 5 === 0 ? label : i % 5 === 1 ? '主唱'.repeat(300) : '歌手 ' + i,
      artistList: i % 5 === 0 ? artists : [],
      cover: '',
    }))
    songs[4993] = ctx.state.track
    ctx.queue = remember(songs)
  })
  await click('nav:queue')
  await w.locator('#rows.tracks-window .row').first().waitFor({ timeout: 4500 })
  await wait(680)
  const samples = []
  const stop = await traceWindow(w)
  try {
    for (const mode of ['list', 'drawer']) {
      if (mode === 'drawer') {
        await w.evaluate(async () => {
          ;(await import('./player.js')).queue(true)
        })
        await w.locator('#drawer .qrows .current').waitFor({ timeout: 4200 })
        await wait(600)
      }
      samples.push(await w.evaluate(measure, { mode, duration: 4350, travel: 14300 }))
    }
  } finally {
    await stop(samples)
  }
  for (const s of samples) console.log('scroll', JSON.stringify(s))
  for (const s of samples) {
    assert(s.highest > 230 && s.peak < 90 && s.touched > 20)
    assert.equal(s.gaps, 0, 'missing rows on ' + s.mode)
    assert.equal(s.huge, 0, 'wrong row height on ' + s.mode)
    assert(s.coreAnimation && s.compositor && s.p95 < 1500 / (minimum || Math.min(screen, 60)))
    if (minimum) {
      assert(Math.round(s.rate) >= minimum, s.mode + ' missed the target')
      assert(s.coreAnimation.rate >= minimum * 0.98, s.mode + ' missing submissions')
    }
  }
  assert((await rpc('state')).state.playing)
  console.log('PASS scrolling and long artist coverage')
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
