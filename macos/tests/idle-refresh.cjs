// Verify live motion after the controls have gone idle. Real silent playback,
// with a deterministic varying spectrum on the original audio time messages.
const assert = require('node:assert/strict')
const fixture = require('./playback-fixture.cjs')
const traceWindow = require('./window-trace.cjs')
const minimum = Number(process.env.REQUIRE_HZ || 0)
fixture(async ({ w, win, click, rpc, wait }) => {
  w.setDefaultTimeout(9000)
  const hz = (await rpc('metrics')).hz
  assert(hz > 0 && hz >= minimum)
  await w.evaluate(async () => {
    const p = await import('./player.js')
    Object.assign(p.cfg, {
      autoHide: true,
      hideLyrics: true,
      lyricMotion: 'immersive',
      pulse: true,
      visualizer: true,
      motion: true,
    })
    await p.updateBeat()
  })
  await win.evaluate((win) => {
    const page = win.webContents
    const send = page.send
    win.testSamples = 0
    page.send = function (...args) {
      if (args[0] === 'event' && args[1] === 'time' && args[2]?.bands?.length === 24) {
        const t = ++win.testSamples * 0.33
        args[2] = {
          ...args[2],
          peak: 0.46 + 0.44 * Math.sin(t),
          bands: Array.from({ length: 24 }, (_, i) => 0.49 + 0.45 * Math.cos(i * 0.64 + t)),
        }
      }
      return send.apply(this, args)
    }
  })
  await click('lyrics')
  await w.locator('.line.active b span').first().waitFor()
  await w.locator('body.idle').waitFor()
  await wait(650)
  await rpc('seek', { value: 0.25 })
  await wait(420)
  const before = await win.evaluate((win) => win.testSamples)
  const stop = await traceWindow(w)
  let sample
  try {
    sample = await w.evaluate(async () => {
      const album = document.getElementById('large')
      const bars = [...document.querySelectorAll('#spectrum i')].filter((_, i) => i % 16 === 4)
      const controls = document.getElementById('transport')
      const slider = controls.querySelector('.progress')
      const format = (n) => +n.toFixed(2)
      // The serialized CSS matrix rounds scale factors to six significant digits.
      // Compare sampled numeric values too, especially at the crest of a pulse.
      const transform = (el) => el.computedStyleMap().get('transform').toMatrix()
      const mode = 'idle'
      const channel = { word: 0, cover: 0, roundedCover: 0, bands: 0, slider: 0 }
      const gaps = []
      let hidden = true,
        previous,
        t0,
        t
      if (
        bars.length !== 3 ||
        bars.some((b) => !b.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
      )
        throw Error('Hidden spectrum')
      await new Promise((done) =>
        requestAnimationFrame(function tick(now) {
          if (t0 == null) {
            t0 = now
            performance.mark('PT-start-' + mode)
          }
          if (t != null) gaps.push(now - t)
          t = now
          hidden &&= document.body.classList.contains('idle') && getComputedStyle(controls).opacity === '0'
          const reading = {
            word: [...document.querySelectorAll('.line.active b span')]
              .map((n) => n.style.backgroundImage)
              .join('|'),
            cover: transform(album).m11,
            roundedCover: getComputedStyle(album).transform,
            bands: bars.map((b) => transform(b).m22).join('|'),
            slider: slider.value,
          }
          if (previous)
            for (const key of Object.keys(channel)) if (reading[key] !== previous[key]) channel[key]++
          previous = reading
          if (t - t0 < 4250) requestAnimationFrame(tick)
          else {
            performance.mark('PT-end-' + mode)
            done()
          }
        }),
      )
      gaps.sort((a, b) => a - b)
      const rate = (n) => format((1000 * n) / (t - t0))
      return {
        mode,
        hidden,
        frames: gaps.length,
        elapsed: format(t - t0),
        rate: rate(gaps.length),
        ...Object.fromEntries(Object.entries(channel).map(([k, n]) => [k, rate(n)])),
        p95: format(gaps[Math.floor(gaps.length * 0.95)]),
        max: format(gaps.at(-1)),
      }
    })
  } finally {
    await stop(sample ? [sample] : [])
  }
  sample.messages = (await win.evaluate((win) => win.testSamples)) - before
  console.log('idle motion', JSON.stringify(sample))
  assert(sample.messages > 20 && sample.messages < 200)
  assert(sample.hidden && sample.slider === 0)
  assert(sample.coreAnimation && sample.compositor)
  for (const field of ['rate', 'word', 'cover', 'bands']) {
    assert(sample[field] >= Math.min(hz, 60) * 0.85, 'missing motion for ' + field)
    if (minimum) assert(Math.round(sample[field]) >= minimum, field + ' below target')
  }
  assert((await rpc('state')).state.playing)
  await w.mouse.move(112, 136)
  await w.locator('body:not(.idle)').waitFor()
  await w.waitForFunction(() => getComputedStyle(document.querySelector('#transport')).opacity === '1')
  console.log('PASS idle motion, hidden progress, cover, spectrum, word sweep and restore')
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
