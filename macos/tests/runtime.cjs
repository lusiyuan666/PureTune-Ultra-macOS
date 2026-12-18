const assert = require('node:assert/strict')
const playbackFixture = require('./playback-fixture.cjs')
playbackFixture(async ({ app, w, win, rpc, keys, click, wait }) => {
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
  await app.evaluate(({ app }) => app.emit('activate'))
  await click('desktop')
  await w.evaluate(async () => (await import('./player.js')).setActivity({ visible: true, low: true }))
  assert(await w.evaluate(() => document.querySelector('#spectrum').hidden))
  await w.evaluate(async () => (await import('./player.js')).setActivity({ visible: true, low: false }))
  assert(!(await w.evaluate(() => document.querySelector('#spectrum').hidden)))
  assert(home < active && active > 12 && shown > 12 && hidden === 0 && paused === 0)
  console.log('PASS suspended, restored, pause, captions and low power')
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
