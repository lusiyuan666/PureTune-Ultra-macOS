// Use the app's own Now Playing center, Dock menu and minimized window.
// In particular, do not query which other app owns the system media keys.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const playbackFixture = require('./playback-fixture.cjs')
const loadAppKit = require('./appkit-fixture.cjs')
let prefs
function prepare(folder) {
  prefs = path.join(path.dirname(folder), 'profile', 'Library', 'runtime-options.json')
  fs.mkdirSync(path.dirname(prefs), { recursive: true })
  fs.writeFileSync(prefs, JSON.stringify({ shareSystemPlayback: false, deferSystemCover: false }))
}
const empty = (info) =>
  !info.playing && !info.title && !info.album && !info.artists && !info.art && !info.rate && info.elapsed < 0

playbackFixture(async ({ app, win, keys, rpc, wait }) => {
  await loadAppKit(app)
  const system = () => app.evaluate(() => JSON.parse(globalThis.testMenu.mediaInfo()))
  const check = async (test, description) => {
    for (let n = 0; n < 120; n++) {
      if (await test()) return
      await wait(35)
    }
    assert.fail(description)
  }
  const share = async (flag) => {
    const options = await rpc('runtimeOption', { key: 'shareSystemPlayback', flag })
    assert.equal(options.shareSystemPlayback, flag)
    assert.equal(JSON.parse(fs.readFileSync(prefs, 'utf8')).shareSystemPlayback, flag)
  }
  const matchesDock = async (name) =>
    app.evaluate(({ app }, name) => {
      const item = app.dock.getMenu()?.items[0]
      return item?.label === name && !!item.icon
    }, name)
  const state = async () => (await rpc('state')).state
  const original = await state()
  assert(original.playing)
  await check(() => matchesDock(original.track.name), 'initial Dock title and image')
  await wait(200)
  assert(empty(await system()), 'startup honored the persisted preference')
  await win.evaluate((win) => win.minimize())
  await check(async () => (await system()).tile, 'minimized Dock image')
  assert(empty(await system()), 'minimizing must not publish an artwork update')
  assert(await rpc('select', { keys, key: keys[1] }))
  const current = (await state()).track
  assert.notEqual(current.name, original.track.name)
  await check(() => matchesDock(current.name), 'changed Dock title and image')
  await check(async () => (await system()).tile, 'minimized image follows the new track')
  assert(empty(await system()))
  await win.evaluate((win) => win.restore())
  await check(async () => !(await system()).tile, 'window restored')
  await rpc('fade', { value: 0 })
  await rpc('toggle')
  await rpc('seek', { value: 6 })
  assert(!(await state()).playing && empty(await system()))
  await share(true)
  await check(async () => {
    const s = await system()
    return !s.playing && s.title === current.name && s.art && Math.abs(s.elapsed - 6) < 0.1
  }, 'current paused metadata and seek on re-enable')
  // Cancel an outstanding start update and give it time to fire.
  await rpc('toggle')
  await share(false)
  await wait(280)
  assert((await state()).playing && empty(await system()))
  await share(true)
  await check(async () => {
    const s = await system()
    return s.playing && s.rate === 1 && s.title === current.name && s.art && s.elapsed >= 6
  }, 'current playing metadata on re-enable')
  await share(false)
  assert(empty(await system()), 'disabling clears the current session')
  await rpc('runtimeOption', { key: 'deferSystemCover', flag: true })
  await win.evaluate((win) => win.hide())
  await wait(200)
  assert(empty(await system()), 'no delayed publication on blur or hide')
  await rpc('clear')
  assert(empty(await system()))
  console.log('PASS optional Now Playing, Dock image, pending start cancellation and live restore')
}, prepare).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
