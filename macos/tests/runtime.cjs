const assert = require('node:assert/strict')
const playbackFixture = require('./playback-fixture.cjs')
async function observePreparation({ w }) {
  await w.evaluate(async () => {
    const p = await import('./player.js')
    p.cfg.lyricMotion = 'immersive'
    await p.updateBeat()
    const layer = document.querySelector('#immersive')
    window.preparation = []
    new MutationObserver(() => {
      if (!layer.classList.contains('preparing')) return
      const style = getComputedStyle(layer)
      const hit = document.elementFromPoint(innerWidth / 2, innerHeight / 2)
      const paints = Array.from(layer.querySelectorAll('#ambient, #aurora'), (el) => [
        getComputedStyle(el).animationName,
        getComputedStyle(el).animationPlayState,
      ])
      window.preparation.push([layer.inert, style.pointerEvents, style.filter, layer.contains(hit), paints])
    }).observe(layer, { attributes: true, attributeFilter: ['class'] })
  })
}
async function checkRuntime({ app, w, win, rpc, keys, click, wait }) {
  await w.evaluate(() => {
    window.ticks = 0
    window.pure.on((k) => {
      if (k === 'time') window.ticks++
    })
  })
  const sample = async (name) => {
    await wait(350)
    await w.evaluate(() => (window.ticks = 0))
    await wait(1200)
    const data = await w.evaluate(() => [
      window.ticks,
      document.visibilityState,
      document.documentElement.dataset.render,
    ])
    const s = (await rpc('state')).state
    console.log(name, ...data, s.playing, s.position.toFixed(2))
    return data[0]
  }
  const home = await sample('home')
  const prep = await w.evaluate(async () => {
    const { cfg, ctx } = await import('./player.js')
    const root = document.documentElement
    return {
      eligible:
        ctx.hz >= 90 &&
        !cfg.fps &&
        root.dataset.performance === 'fast' &&
        !root.classList.contains('energySaver') &&
        matchMedia('(prefers-reduced-motion: no-preference)').matches,
      samples: window.preparation,
      remaining: ['#ambient', '#aurora'].flatMap((id) =>
        document
          .querySelector(id)
          .getAnimations()
          .filter((a) => a.animationName),
      ).length,
      visibility: getComputedStyle(document.querySelector('#immersive')).visibility,
    }
  })
  assert.equal(prep.visibility, 'hidden')
  if (prep.eligible) assert.equal(prep.samples.length, 1)
  assert.equal(prep.remaining, 0)
  for (const phase of prep.samples) {
    const paints = phase.pop()
    assert.deepEqual(phase, [true, 'none', 'opacity(0)', false])
    assert.deepEqual(paints, [
      ['albumDrift', 'paused'],
      ['drift', 'paused'],
    ])
  }
  await click('lyrics')
  await w.locator('.line.active').waitFor()
  const active = await sample('lyrics')
  await win.evaluate((win) => win.close())
  const hidden = await sample('hidden')
  assert((await rpc('state')).state.playing)
  await app.evaluate(({ app }) => app.emit('activate'))
  const shown = await sample('restore')
  await rpc('toggle')
  const paused = await sample('paused')
  const stopped = await rpc('metrics')
  assert.equal(stopped.linkTarget, 0)
  await click('queue')
  await wait(100)
  const opening = await rpc('metrics')
  const installed = await app.evaluate(({ nativeTheme }) => ({
    os: +process.getSystemVersion().split('.')[0],
    reduced: nativeTheme.shouldUseReducedMotion,
  }))
  if (
    installed.os >= 14 &&
    !installed.reduced &&
    opening.hz > 60 &&
    opening.budget.fast &&
    !opening.budget.game &&
    !(await w.evaluate(() => document.documentElement.classList.contains('energySaver')))
  )
    assert.equal(opening.linkTarget, opening.hz)
  await click('queue')
  await wait(880)
  assert.equal((await rpc('metrics')).linkTarget, 0)
  assert(!(await rpc('state')).state.playing)
  console.log('PASS paused interaction display request and release', opening.linkTarget)
  await rpc('toggle')
  await click('desktop')
  await win.evaluate((win) => win.close())
  const caption = await sample('caption')
  assert(caption > 0 && caption < active)
  await app.evaluate(({ powerMonitor: p }) => {
    p.emit('lock-screen')
    p.emit('suspend')
    p.emit('resume')
  })
  assert.equal(await sample('locked'), 0)
  await app.evaluate(({ powerMonitor: p }) => p.emit('unlock-screen'))
  assert((await sample('unlocked')) > 0)
  // The close and wake notifications both publish fresh activity. Simulate
  // the power sensor in this fixture's main process so that both paths use
  // the same input, even if they arrive between two renderer evaluations.
  const setPower = (low) =>
    app.evaluate(({ app }, low) => {
      const path = process.getBuiltinModule('path')
      const fs = process.getBuiltinModule('fs')
      const temp = fs.realpathSync(process.getBuiltinModule('os').tmpdir())
      const profile = fs.realpathSync(app.getPath('userData'))
      if (!profile.startsWith(path.join(temp, 'pt-runtime-'))) throw Error('isolated profile required')
      const load = process
        .getBuiltinModule('module')
        .createRequire(path.join(app.getAppPath(), 'package.json'))
      const dir = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), '.build')
      const sensor = load(path.join(dir, 'NowPlaying.node'))
      if (low === null) {
        sensor.lowPower = globalThis.originalPower
        delete globalThis.originalPower
      } else {
        globalThis.originalPower ??= sensor.lowPower
        sensor.lowPower = () => low
      }
    }, low)
  const checkPower = async (low) => {
    await w.waitForFunction(
      (low) =>
        document.documentElement.dataset.render === 'lyrics' &&
        document.documentElement.classList.contains('energySaver') === low &&
        document.querySelector('#spectrum').hidden === low,
      low,
      { timeout: 3300 },
    )
    const current = await rpc('metrics')
    if (low) assert.equal(current.linkTarget, 0)
    else if (opening.linkTarget > 0) assert.equal(current.linkTarget, opening.linkTarget)
    assert.equal(await w.evaluate(() => document.querySelector('#spectrum').hidden), low)
  }
  const overlay = app.windows().find((page) => page.url().endsWith('/caption.html'))
  assert(overlay)
  await setPower(true)
  try {
    await app.evaluate(({ app }) => app.emit('activate'))
    const closed = overlay.waitForEvent('close', { timeout: 5000 })
    await click('desktop')
    await closed
    await checkPower(true)
    for (const low of [false, true, false]) {
      await setPower(low)
      await win.evaluate((window) => window.emit('show'))
      await checkPower(low)
    }
    console.log('PASS main-process low-power input, overlay close, spectrum and display link restore')
  } finally {
    await setPower(null)
  }
  assert(home < active && active > 12 && shown > 12 && hidden === 0 && paused === 0)
  console.log('PASS suspended, restored, pause, captions and low power')
}

playbackFixture(checkRuntime, undefined, observePreparation).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
