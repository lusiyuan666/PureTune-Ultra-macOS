// A full minute with 18,000 cues. Store only numeric timing and row counts.
// Run on an unlocked screen without moving or occluding the test window.
const assert = require('node:assert/strict')
const { denseLyrics } = require('./support.cjs')
const fixture = require('./playback-fixture.cjs')
const minimum = Number(process.env.REQUIRE_HZ || 0)

fixture(async ({ w, click, rpc, wait }) => {
  w.setDefaultTimeout(8500)
  await w.evaluate(async () => {
    const p = await import('./player.js')
    p.cfg.autoHide = false
    p.cfg.lyricMotion = 'immersive'
    p.cfg.fps = 0
    await p.updateBeat()
  })
  await click('lyrics')
  await w.locator('.line.active b span').first().waitFor()
  await wait(1050)
  const { hz } = await rpc('metrics')
  assert(hz >= minimum)
  const initial = (await rpc('state')).state
  assert(initial.playing && initial.duration >= 89)
  const sample = await w.evaluate(async () => {
    const slider = document.querySelector('#transport .progress')
    const rows = document.querySelector('#lines')
    const buckets = []
    const gaps = []
    let frames = 0,
      changes = 0,
      cues = 0,
      reversals = 0,
      paints = 0
    let previous,
      start,
      lastValue,
      active,
      ink,
      previousWall,
      previousFrame = 0,
      wallMax = 0
    let lastStart,
      maxRows = 0,
      hidden = false
    await new Promise((done) =>
      requestAnimationFrame(function observe(t) {
        const clock = performance.now()
        const line = rows.querySelector('.line.active')
        const current = slider.valueAsNumber
        const stripe = Array.from(
          line?.querySelectorAll('b span') || [],
          (s) => s.style.backgroundImage,
        ).join('|')
        if (previous !== undefined) {
          gaps.push(t - previous)
          wallMax = Math.max(wallMax, clock - previousWall)
          frames++
          if (current !== lastValue) changes++
          if (current < lastValue) reversals++
          if (line && line !== active) cues++
          if (stripe && stripe !== ink) paints++
        } else lastStart = start = t
        previous = t
        previousWall = clock
        lastValue = current
        active = line
        ink = stripe
        maxRows = Math.max(maxRows, rows.childElementCount)
        if (document.hidden) hidden = true
        if (t - start >= 5000 * (buckets.length + 1)) {
          buckets.push(+(((frames - previousFrame) * 1000) / (t - lastStart)).toFixed(2))
          lastStart = t
          previousFrame = frames
        }
        if (t - start < 60000) requestAnimationFrame(observe)
        else done()
      }),
    )
    const elapsed = previous - start
    gaps.sort((a, b) => a - b)
    const p = (percent) => +gaps[Math.floor(percent * gaps.length)].toFixed(2)
    const rate = (n) => +((1000 * n) / elapsed).toFixed(3)
    return {
      frames,
      elapsed: +elapsed.toFixed(2),
      hz: rate(frames),
      progress: rate(changes),
      ink: rate(paints),
      cues,
      maxRows,
      reversals,
      hidden,
      p95: p(0.95),
      p99: p(0.99),
      max: +gaps.at(-1).toFixed(2),
      actualMax: +wallMax.toFixed(2),
      over12: gaps.filter((g) => g > 12.5).length,
      over50: gaps.filter((g) => g > 50).length,
      buckets,
    }
  })
  const end = (await rpc('state')).state
  const finish = await rpc('metrics')
  console.log(
    'minute',
    JSON.stringify({
      ...sample,
      screen: hz,
      system: finish.linkHz,
      audio: +(end.position - initial.position).toFixed(3),
    }),
  )
  assert.equal(initial.track.key, end.track.key)
  assert(end.playing && Math.abs(end.position - initial.position - 60) < 1)
  assert(!sample.hidden && sample.cues >= 234 && sample.cues <= 246)
  assert(sample.maxRows < 60 && sample.reversals === 0)
  assert(sample.buckets.length === 12)
  assert(Math.abs(sample.progress - sample.hz) < 1)
  assert(sample.ink >= sample.hz * 0.85)
  assert(sample.over50 === 0)
  if (minimum) {
    assert(Math.round(sample.hz) >= minimum, 'animation callbacks below target')
    assert(Math.round(sample.progress) >= minimum, 'progress below target')
    assert(Math.round(sample.ink) >= minimum, 'word sweep below target')
    assert(sample.p95 < (1.5 * 1000) / minimum)
  }
  console.log('PASS minute of dense cues, progress, visible rows and uninterrupted audio')
}, denseLyrics).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
