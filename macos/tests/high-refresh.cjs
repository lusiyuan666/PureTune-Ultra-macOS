// Real window timing with an isolated, silent WAV. No video, screenshots or
// trace files. A compositor commit is still not a physical panel scanout.
const assert = require('node:assert/strict')
const traceWindow = require('./window-trace.cjs')
const fixture = require('./playback-fixture.cjs')
const waitForResult = require('./wait-for-result.cjs')
const minimum = Number(process.env.REQUIRE_HZ || 0)

async function measure(page, mode, duration, cap = 0) {
  return page.evaluate(
    async ({ mode, duration, cap }) => {
      const slider = document.querySelector(
        mode === 'mini' ? '#seek' : mode === 'home' ? '#player .progress' : '#transport .progress',
      )
      const lyric = mode !== 'home' && mode !== 'mini'
      if (!slider || !slider.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
        throw Error('Progress control not visible on ' + mode)
      const frames = []
      let previous,
        first,
        ink,
        range,
        changes = 0,
        paints = 0,
        reversals = 0
      const hz = (n) => +((1000 * n) / (previous - first)).toFixed(2)
      await new Promise((done) =>
        requestAnimationFrame(function tick(t) {
          if (first == null) {
            first = t
            performance.mark('PT-start-' + mode)
          } else frames.push(t - previous)
          previous = t
          const value = slider.valueAsNumber
          if (range !== undefined && value !== range) {
            changes++
            if (value < range) reversals++
          }
          range = value
          if (lyric) {
            const next = Array.from(
              document.querySelectorAll('.line.active b span'),
              (n) => n.style.backgroundImage,
            ).join('|')
            if (ink && next && ink !== next) paints++
            ink = next
          }
          if (t - first < duration) requestAnimationFrame(tick)
          else {
            performance.mark('PT-end-' + mode)
            done()
          }
        }),
      )
      frames.sort((a, b) => a - b)
      return {
        mode,
        cap,
        frames: frames.length,
        callbackHz: hz(frames.length),
        progressHz: hz(changes),
        reversals,
        inkHz: hz(paints),
        p95: +frames[Math.floor(frames.length * 0.95)].toFixed(2),
        max: +frames.at(-1).toFixed(2),
      }
    },
    { mode, duration, cap },
  )
}

async function openMini(app, win, rpc, wait) {
  const opened = app.waitForEvent('window')
  await rpc('miniPlayer')
  const mini = await opened
  await mini.locator('#seek').waitFor()
  await win.evaluate((main) => main.close())
  await wait(800)
  assert.equal((await rpc('metrics')).linkHz, 0)
  return mini
}

function setCap(w, cap) {
  return w.evaluate(async (cap) => {
    const p = await import('./player.js')
    p.cfg.fps = cap
    await p.updateBeat()
  }, cap)
}

fixture(async ({ app, w, win, rpc, click, wait }) => {
  w.setDefaultTimeout(7500)
  await click('nav:home')
  const screen = (await rpc('metrics')).hz
  assert(screen >= minimum, 'This run needs a ' + minimum + ' Hz or faster display')
  await w.evaluate(async () => {
    const p = await import('./player.js')
    p.cfg.lyricMotion = 'immersive'
    p.cfg.autoHide = false
    await p.updateBeat()
  })
  if (process.argv.includes('--mini-caps')) {
    await setCap(w, 120)
    const mini = await openMini(app, win, rpc, wait)
    const rows = []
    for (const cap of [120, 90, 144, 30, 120, 0]) {
      await setCap(w, cap)
      await wait(240)
      const sample = await measure(mini, 'mini', 1930, cap)
      const clocks = await rpc('metrics')
      assert.equal(clocks.linkTarget, 0)
      sample.target = clocks.miniTarget
      sample.observed = clocks.miniLinkHz
      if (cap && cap <= 60) assert.equal(sample.target, 0)
      if (minimum && (!cap || cap >= minimum)) {
        assert(sample.target >= minimum)
        assert(sample.observed >= minimum - 1)
      }
      console.log('mini limit', JSON.stringify(sample))
      rows.push(sample)
    }
    for (const s of rows) {
      const goal = Math.min(s.cap || Infinity, s.callbackHz)
      assert.equal(s.reversals, 0)
      assert(Math.abs(s.progressHz - goal) < 1.5, 'mini pacing at ' + s.cap)
      if (minimum) {
        assert(Math.round(s.callbackHz) >= minimum)
        assert(Math.round(s.progressHz) >= Math.min(minimum, s.cap || Infinity))
      }
    }
    assert((await rpc('state')).state.playing)
    console.log('PASS floating window and six successive cap changes with main window hidden')
    return
  }
  await wait(850)
  const stop = await traceWindow(w)
  const samples = []
  try {
    samples.push(await measure(w, 'home', 2350))
    await click('lyrics')
    await w.locator('.line.active b span').first().waitFor()
    await wait(600)
    await rpc('seek', { value: 0.25 })
    await wait(430)
    samples.push(await measure(w, 'lyrics', 4250))
    const system = await rpc('metrics')
    console.log('display clocks', JSON.stringify({ screen, link: system.linkHz, fast: system.budget.fast }))
    if (minimum) assert(system.linkHz >= minimum - 1, 'native display link does not match the requested rate')
    for (const cap of [90, 30, 0]) {
      await setCap(w, cap)
      await wait(180)
      if (cap) samples.push(await measure(w, 'cap' + cap, 1150, cap))
      if (cap === 30) assert.equal((await rpc('metrics')).linkHz, 0)
    }
  } finally {
    await stop(samples)
  }
  await rpc('toggle')
  await waitForResult(w, async () => !(await window.pure.invoke('state')).state.playing)
  await wait(400)
  const paused = await measure(w, 'paused', 450)
  assert.equal(paused.progressHz, 0)
  assert.equal(paused.inkHz, 0)
  assert.equal((await rpc('metrics')).linkHz, 0)
  assert.equal(
    await w.locator('.line.active .verse').evaluate((el) => getComputedStyle(el).willChange),
    'auto',
  )
  await rpc('toggle')
  const mini = await openMini(app, win, rpc, wait)
  samples.push(await measure(mini, 'mini', 1850))
  for (const sample of samples) console.log('refresh', JSON.stringify(sample))
  for (const s of samples) {
    const goal = Math.min(s.cap || Infinity, s.callbackHz)
    assert(s.reversals === 0, s.mode + ' ran backwards')
    assert(
      Math.abs(s.progressHz - goal) < Math.max(3, goal * 0.07),
      s.mode + ' progress is not following display pacing',
    )
    if (s.mode === 'lyrics') assert(s.inkHz >= goal * 0.9, 'word sweep is skipping updates')
    if (minimum && !s.cap) {
      assert(Math.round(s.callbackHz) >= minimum, s.mode + ' window below refresh target')
      assert(Math.round(s.progressHz) >= minimum, s.mode + ' progress below refresh target')
      if (s.mode === 'lyrics') assert(Math.round(s.inkHz) >= minimum, 'word sweep below refresh target')
      if (s.mode !== 'mini') assert(s.coreAnimation?.rate >= minimum * 0.98, 'unexpected compositor losses')
    }
  }
  console.log('PASS real playback clocks, home, lyric ink, manual limits, pause, hidden and mini')
}).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
