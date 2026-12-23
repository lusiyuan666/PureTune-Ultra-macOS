// Replay the playback service's network-seek states with a real window and
// original local test data. The paused audio engine sends no competing ticks.
const fixture = require('./playback-fixture.cjs')
const assert = require('node:assert/strict')
fixture(async ({ w, app, rpc, wait }) => {
  await rpc('toggle')
  await wait(600)
  assert.equal((await rpc('state')).state.playing, false)
  await w.locator('#player .mini').click()
  await w.locator('.line.active b span').first().waitFor({ timeout: 8000 })
  await wait(850)
  const slots = await w.evaluate(async () => {
    const p = await import('./player.js')
    const state = p.ctx.state
    const key = state.track.key
    const frame = () => new Promise(requestAnimationFrame)
    const run = async (position, pending, resolving) => {
      const entry = {
        ...state,
        position,
        playing: true,
        playWhenReady: true,
        resolving,
        seekPending: pending,
      }
      if (pending) p.seekAcknowledged({ key, value: position, seekPending: pending })
      p.setState(entry)
      const slider = document.querySelector('#transport .progress')
      const at = performance.now()
      const values = [],
        words = [],
        inks = new Set()
      let tick = at
      while (performance.now() - at < 265) {
        await frame()
        const now = performance.now()
        if (now - tick >= 74) {
          tick = now
          p.progress({
            key,
            duration: entry.duration,
            position: pending ? position : position + (now - at) / 1000,
            peak: 0,
          })
        }
        const line = document.querySelector('.line.active')
        if (!Number.isFinite(line?.lastTime)) throw Error('Missing timed row')
        values.push(Math.round(1000 * (slider.valueAsNumber - position)))
        words.push(Math.round(line.lastTime - position * 1000))
        inks.add(line.parts.map((t) => t.el.style.backgroundImage).join('|'))
      }
      const peak = (a) => Math.max(...a.map(Math.abs))
      return { frames: values.length, progress: peak(values), word: peak(words), ink: inks.size }
    }
    const moving = await run(2, false, false)
    const first = await run(11.25, true, true)
    const second = await run(4.3, true, true)
    const ready = await run(4.3, false, false)
    const quality = await run(5, false, true)
    p.setState(state)
    return { moving, first, second, ready, quality }
  })
  console.log('buffered display', JSON.stringify(slots))
  const newWindow = app.waitForEvent('window')
  await rpc('miniPlayer')
  const mini = await newWindow
  await mini.waitForFunction(() => document.querySelector('#seek')?.max === '23', null, { timeout: 6500 })
  const panel = await app.browserWindow(mini)
  const observe = async (pending) => {
    await panel.evaluate((win, pending) => {
      win.webContents.send('mini-data', 'state', {
        key: 'test',
        name: 'Clock',
        playing: true,
        layout: 'panel',
        attached: true,
        position: 8.2,
        duration: 23,
        seekPending: pending,
        volume: 0,
      })
    }, pending)
    return mini.evaluate(async () => {
      const slider = document.querySelector('#seek')
      const at = performance.now(),
        values = []
      while (performance.now() - at < 230) {
        await new Promise(requestAnimationFrame)
        values.push(Math.round((slider.valueAsNumber - 8.2) * 1000))
      }
      return { frames: values.length, progress: Math.max(...values.map(Math.abs)) }
    })
  }
  const held = await observe(true),
    resumed = await observe(false)
  console.log('buffered mini', JSON.stringify({ held, resumed }))
  for (const s of [slots.first, slots.second]) {
    assert(s.frames > 4)
    assert(s.progress <= 1 && s.word <= 1 && s.ink === 1, 'No extrapolation while buffering a seek')
  }
  for (const s of [slots.moving, slots.ready, slots.quality]) {
    assert(
      s.progress >= 140 && s.word >= 140 && s.ink >= 4,
      'Progress must advance during quality lookup and after seek',
    )
  }
  assert(
    held.frames > 4 && held.progress <= 1 && resumed.progress >= 130,
    'Mini progress while waiting and playing',
  )
  console.log('PASS held clocks on two seek targets, resume, uninterrupted quality lookup and mini')
})
