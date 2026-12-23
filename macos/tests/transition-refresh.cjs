// Real controls and an isolated, silent WAV. Include the first open in every run.
const assert = require('node:assert/strict')
const fixture = require('./playback-fixture.cjs')
const traceWindow = require('./window-trace.cjs')

const minimum = Number(process.env.REQUIRE_HZ || 0)

async function toggle({ mode, cadence, count, screen }) {
  const spacing = [],
    actions = [],
    states = []
  const body = document.body.classList
  const flag = { 'lyrics-entry': 'immersive', 'cover-focus': 'focus-cover', queue: 'queued' }[mode]
  const control = () => {
    if (mode === 'cover-focus') return '#large'
    if (mode === 'queue') return '#transport [data-act="queue"]'
    return body.contains('immersive') ? '#lyricTools [data-act="lyrics"]' : '#player .mini'
  }
  const round = (value) => +value.toFixed(2)
  let start, previous, deadline
  await new Promise((resolve, reject) => {
    const tick = (t) => {
      try {
        if (previous != null) spacing.push(t - previous)
        else {
          performance.mark('PT-start-' + mode)
          start = deadline = t
        }
        previous = t
        if (t >= deadline && actions.length < count) {
          const button = document.querySelector(control())
          if (
            !button ||
            button.closest('[inert]') ||
            !button.checkVisibility({ opacityProperty: true, visibilityProperty: true })
          )
            throw new Error('Inactive control ' + control())
          const before = performance.now()
          button.click()
          actions.push(round(performance.now() - before))
          states.push(body.contains(flag))
          deadline = t + cadence
        }
        if (t < deadline || actions.length < count) requestAnimationFrame(tick)
        else {
          performance.mark('PT-end-' + mode)
          resolve()
        }
      } catch (error) {
        reject(error)
      }
    }
    requestAnimationFrame(tick)
  })
  const elapsed = previous - start
  spacing.sort((a, b) => a - b)
  return {
    mode,
    actions,
    states,
    frames: spacing.length,
    elapsed: round(elapsed),
    rate: round((1000 * spacing.length) / elapsed),
    p95: round(spacing[Math.floor(spacing.length * 0.95)]),
    max: round(spacing.at(-1)),
    late: spacing.filter((t) => t > 1500 / screen).length,
  }
}

fixture(async ({ w, rpc, wait }) => {
  const screen = (await rpc('metrics')).hz
  assert(screen > 0 && screen >= minimum, 'Display cannot meet requested refresh rate')
  await w.evaluate(async () => {
    const p = await import('./player.js')
    p.cfg.lyricMotion = 'immersive'
    p.cfg.autoHide = false
    await p.updateBeat()
  })
  await wait(950)
  const stop = await traceWindow(w)
  const samples = []
  try {
    for (const [mode, cadence, count] of [
      ['lyrics-entry', 535, 5],
      ['cover-focus', 695, 4],
      ['queue', 475, 6],
    ]) {
      samples.push(await w.evaluate(toggle, { mode, cadence, count, screen }))
      await wait(280)
    }
  } finally {
    await stop(samples)
  }
  for (const sample of samples) console.log('transition', JSON.stringify(sample))
  for (const s of samples) {
    assert.deepEqual(
      s.states,
      s.states.map((_, i) => i % 2 === 0),
    )
    assert(s.elapsed > 2600 && s.compositor && s.coreAnimation)
    assert(s.p95 < 1500 / (minimum || Math.min(screen, 60)), 'Repeated stalls on ' + s.mode)
    if (minimum) {
      assert(Math.round(s.rate) >= minimum, s.mode + ' window below target')
      assert(s.coreAnimation.rate >= minimum * 0.98, s.mode + ' compositor below target')
    }
  }
  assert((await rpc('state')).state.playing, 'Playback interrupted by a transition')
  console.log('PASS transitions')
}).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
