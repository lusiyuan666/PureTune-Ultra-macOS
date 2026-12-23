// Pause first, then sample the actual CSS transforms and the compositor separately.
// This catches animations which still receive callbacks but stay visually static.
const minimum = Number(process.env.REQUIRE_HZ || 0)
const assert = require('node:assert/strict')
const fixture = require('./playback-fixture.cjs')
const traceWindow = require('./window-trace.cjs')
const measure = async ({ mode, control, selector, prop, duration, settle = 140 }) => {
  const frame = () => new Promise((r) => requestAnimationFrame(r))
  await frame()
  const t0 = await frame()
  const node = document.querySelector(selector)
  const read = () => getComputedStyle(node)[prop]
  let old = read(),
    t = t0
  const steps = [],
    samples = [],
    times = [t0],
    actual = [performance.now()]
  performance.mark('PT-start-' + mode)
  if (control.startsWith('wheel')) {
    window.dispatchEvent(
      new WheelEvent('wheel', { deltaY: control === 'wheelBack' ? -90 : 90, cancelable: true }),
    )
  } else {
    const el = document.querySelector(control)
    if (!el?.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || el.closest('[inert]'))
      throw Error('hidden control ' + control)
    el.click()
  }
  let marked = false
  while (t - t0 < duration + settle) {
    t = await frame()
    const v = read()
    samples.push(t)
    if (v !== old) steps.push(t)
    old = v
    if (t - t0 < duration) {
      times.push(t)
      actual.push(performance.now())
    } else if (!marked) {
      performance.mark('PT-end-' + mode)
      marked = true
    }
  }
  if (steps.length < 3) throw Error('Missing changes on ' + mode)
  const r = (x) => +x.toFixed(2)
  const stats = (a) => {
    if (a.length < 3) return null
    const d = a
      .slice(1)
      .map((v, i) => v - a[i])
      .sort((a, b) => a - b)
    return {
      rate: r((1000 * d.length) / (a.at(-1) - a[0])),
      p95: r(d[Math.floor(d.length * 0.95)]),
      max: r(d.at(-1)),
      over: d.filter((g) => g > 12.5).length,
    }
  }
  return {
    mode,
    duration,
    prop,
    changes: steps.length,
    start: r(steps[0] - t0),
    end: r(steps.at(-1) - t0),
    unchanged: samples.filter((t) => t > steps[0] && t < steps.at(-1) && !steps.includes(t)).length,
    span: r(steps.at(-1) - steps[0]),
    changed: stats(steps),
    raf: stats(times),
    clock: stats(actual),
  }
}
fixture(async ({ w, rpc, app, wait, click }) => {
  const hz = (await rpc('metrics')).hz
  assert(hz > 0 && hz >= minimum, 'Screen frequency is below the requested rate')
  // Exercise the system media session separately from a quick play/pause.
  // Stopping after sustained playback can trigger later system UI changes.
  if (process.argv.includes('--after-playback')) {
    await wait(1850)
    const { state } = await rpc('state')
    assert(state.playing && state.position > 1, 'Expected sustained playback before pausing')
    console.log('Pause after real playback', state.position.toFixed(2))
  }
  await rpc('toggle')
  await rpc('seek', { value: 0 })
  await w.evaluate(async () => {
    const p = await import('./player.js')
    p.cfg.autoHide = false
    p.cfg.lyricMotion = 'immersive'
    await p.updateBeat()
  })
  await wait(700)
  assert(!(await rpc('state')).state.playing)
  assert.equal((await rpc('metrics')).linkHz, 0)
  const log = []
  const sample = async (page, defs) => {
    const stop = await traceWindow(page)
    const got = []
    try {
      for (const [mode, control, selector, prop, duration] of defs)
        got.push(await page.evaluate(measure, { mode, control, selector, prop, duration }))
    } finally {
      await stop(got)
    }
    for (const row of got) console.log('steps', JSON.stringify(row))
    log.push(...got)
  }
  await sample(w, [
    ['drawer', '#player [data-act="queue"]', '#drawer', 'transform', 370],
    ['drawerBack', '#drawer header [data-act="queue"]', '#drawer', 'transform', 370],
    ['lyrics', '#player .mini', '#immersive', 'transform', 360],
    ['cover', '#large', '#left', 'translate', 420],
    ['coverBack', '#large', '#left', 'translate', 400],
    ['queueCover', '#transport [data-act="queue"]', '#coverSlot', 'transform', 360],
    ['queueBack', '#transport [data-act="queue"]', '#coverSlot', 'transform', 290],
    ['lyricsBack', '#lyricTools [data-act="lyrics"]', '#immersive', 'transform', 220],
    ['lyricsRepeat', '#player .mini', '#immersive', 'transform', 360],
  ])
  const opened = app.waitForEvent('window', { timeout: 8500 })
  await click('desktop')
  const caption = await opened
  await caption.waitForURL('**/caption.html')
  await caption.waitForFunction(
    () => document.getElementById('text')?.textContent.includes('晚风'),
    undefined,
    { timeout: 4900 },
  )
  await wait(450)
  await sample(caption, [
    ['caption', 'wheel', 'main', 'transform', 130],
    ['captionBack', 'wheelBack', 'main', 'transform', 130],
    ['captionRepeat', 'wheel', 'main', 'transform', 130],
    ['captionBack2', 'wheelBack', 'main', 'transform', 130],
  ])
  await click('desktop')
  assert(!(await rpc('state')).state.playing)
  for (const row of log) {
    assert(
      row.changed && row.raf && row.changes > row.duration * Math.min(hz, 60) * 0.00055,
      row.mode + ' missing steps',
    )
    assert(row.compositor && row.coreAnimation, row.mode + ' missing swaps')
    if (minimum) {
      assert(row.changed.p95 < 1500 / minimum, row.mode + ' repeated animation stalls')
      assert(Math.round(row.changed.rate) >= minimum, row.mode + ' position changes below target')
    }
  }
  console.log('PASS visual timing', hz, log.length)
}).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
