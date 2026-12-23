// Exercise a dropped NSWindow occlusion-change notification on wake. Only the
// sensor in this temporary Playwright process is controlled. No system events
// are sent to other applications or the user's session.
const assert = require('node:assert/strict')
const fixture = require('./playback-fixture.cjs')
const waitForResult = require('./wait-for-result.cjs')

fixture(async ({ app, w, win, rpc, wait, click }) => {
  await app.evaluate(({ app }) => {
    const path = process.getBuiltinModule('path')
    const fs = process.getBuiltinModule('fs')
    const temp = fs.realpathSync(process.getBuiltinModule('os').tmpdir()) + path.sep
    if (!fs.realpathSync(app.getPath('userData')).startsWith(temp)) throw Error('isolated profile required')
    const requireApp = process
      .getBuiltinModule('module')
      .createRequire(path.join(app.getAppPath(), 'package.json'))
    const dir = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), '.build')
    const sensor = requireApp(path.join(dir, 'NowPlaying.node'))
    globalThis.covered = true
    sensor.obscured = () => globalThis.covered
  })
  const checkMode = async (mode) => {
    try {
      await waitForResult(w, (m) => document.documentElement.dataset.render === m, mode, { timeout: 3300 })
    } catch (error) {
      console.error(
        'Expected',
        mode,
        'observed',
        await w.evaluate(() => document.documentElement.dataset.render),
      )
      throw error
    }
  }
  const cover = async () => {
    await app.evaluate(() => (globalThis.covered = true))
    await win.evaluate((window) => window.emit('show'))
    await checkMode('idle')
  }
  const signal = (event, covered) =>
    app.evaluate(
      ({ powerMonitor }, [name, hidden]) => {
        globalThis.covered = hidden
        powerMonitor.emit(name)
      },
      [event, covered],
    )
  await cover()
  await click('lyrics')
  await checkMode('idle')
  // The asynchronous LRC can have arrived without any lines being painted.
  await waitForResult(w, async () => (await import('./player.js')).currentLyrics().available)
  const initial = (await rpc('state')).state
  await signal('lock-screen', true)
  console.log('checking unlock with the window exposed')
  await signal('unlock-screen', false)
  await checkMode('lyrics')
  await w.locator('.line.active').waitFor({ timeout: 2400 })
  await cover()
  await signal('suspend', true)
  console.log('checking wake with the window exposed')
  await signal('resume', false)
  await checkMode('lyrics')
  await cover()
  await signal('lock-screen', true)
  await signal('unlock-screen', true)
  await win.evaluate((window) => window.emit('focus'))
  console.log('checking the lock overlay still fading after focus')
  await wait(230)
  await app.evaluate(() => (globalThis.covered = false))
  await checkMode('lyrics')
  await cover()
  await signal('lock-screen', true)
  await signal('unlock-screen', true)
  await wait(1490)
  assert.equal(await w.evaluate(() => document.documentElement.dataset.render), 'idle')
  await app.evaluate(() => (globalThis.covered = false))
  console.log('checking focus after covered unlock')
  await win.evaluate((window) => window.emit('focus'))
  await checkMode('lyrics')
  await w.locator('.line.active').waitFor({ timeout: 2400 })
  const current = (await rpc('state')).state
  assert(
    current.playing && current.track.key === initial.track.key && current.position > initial.position + 2,
  )
  console.log(
    'PASS simulated missed occlusion notification, unlock, resume, covered focus and active lyrics',
  )
}).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
