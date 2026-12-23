// Read only this test app's MPNowPlayingInfoCenter. Exercise a second
// visible window without hiding or minimizing the high refresh player.
const assert = require('node:assert/strict')
const fixture = require('./playback-fixture.cjs')
const appkit = require('./appkit-fixture.cjs')
const fs = require('node:fs')
const path = require('node:path')

fixture(
  async ({ app, w, win, keys, wait, rpc, click }) => {
    await appkit(app)
    const { hz, budget } = await rpc('metrics')
    const reduced = await app.evaluate(({ nativeTheme }) => nativeTheme.shouldUseReducedMotion)
    const saving = await w.evaluate(() => document.documentElement.classList.contains('energySaver'))
    assert(budget.fast && !budget.saver)
    const fast = hz >= 119.5 && !reduced && !saving
    if (process.env.REQUIRE_HZ) assert(fast && hz >= Number(process.env.REQUIRE_HZ))
    const expected = fast ? -1 : 23
    const check = async (art, duration, position, playing = true) => {
      const s = (await rpc('state')).state
      assert(s.playing === playing && s.volume === 0)
      let info
      for (let i = 0; i < 90; i++) {
        info = await app.evaluate(() => JSON.parse(testMenu.mediaInfo()))
        if (
          info.title === s.track.name &&
          info.art === art &&
          info.duration === duration &&
          info.playing === playing &&
          info.rate === +playing &&
          info.elapsed >= 0 &&
          (position === undefined || Math.abs(info.elapsed - position) < 0.3)
        )
          return
        await wait(30)
      }
      assert.fail(JSON.stringify({ art, duration, position, info }))
    }
    const select = async (i) => {
      assert(await rpc('select', { keys, key: keys[i] }))
      assert.equal((await rpc('state')).state.track.key, keys[i])
    }
    const change = (key, flag) => rpc('runtimeOption', { key, flag })
    const focusOther = async () => {
      await app.evaluate(() => other.focus())
      await wait(550)
      assert(await app.evaluate(() => other.isFocused()))
    }
    await click('lyrics')
    await w.locator('.line.active').first().waitFor()
    await check(!fast, expected)
    await app.evaluate(async ({ BrowserWindow }) => {
      globalThis.other = new BrowserWindow({
        width: 180,
        height: 100,
        show: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
      })
      await other.loadURL('about:blank')
      other.showInactive()
    })
    try {
      await focusOther()
      assert(await win.evaluate((main) => main.isVisible() && !main.isFocused()))
      await check(true, expected)
      await rpc('seek', { value: 5 })
      await check(true, expected, 5)
      await select(1)
      await check(true, expected)
      await change('deferSystemCover', false)
      await check(true, 23)
      await change('deferSystemCover', true)
      await check(true, 23)
      await select(2)
      await check(true, expected)
      await rpc('runtimeOption', { key: 'profile', text: 'Adaptive' })
      await check(true, expected)
      await rpc('toggle')
      await check(true, 23, undefined, false)
      await rpc('toggle')
      await check(true, 23)
      await select(0)
      await check(true, expected)
      await rpc('runtimeOption', { key: 'profile', text: 'Balanced' })
      await check(true, 23)
      await rpc('runtimeOption', { key: 'profile', text: 'Extreme' })
      await check(true, 23)
      await win.evaluate((main) => main.focus())
      await select(3)
      await check(!fast, expected)

      // When the main player goes away an unfocused mini player can still
      // animate. Keep the local clock and restore the duration on final hide.
      const opened = app.waitForEvent('window')
      await rpc('miniPlayer')
      const mini = await opened
      await mini.locator('#seek').waitFor()
      const panel = await app.browserWindow(mini)
      await panel.evaluate((p) => p.focus())
      await win.evaluate((main) => main.hide())
      await focusOther()
      assert(await panel.evaluate((p) => p.isVisible() && !p.isFocused()))
      const miniHz = await panel.evaluate((p) => {
        const load = process
          .getBuiltinModule('module')
          .createRequire(process.getBuiltinModule('path').join(process.resourcesPath, 'test.cjs'))
        const { app } = load('electron')
        const base = app.isPackaged
          ? process.resourcesPath
          : process.getBuiltinModule('path').join(app.getAppPath(), '.build')
        return load(process.getBuiltinModule('path').join(base, 'NowPlaying.node')).displayHz(
          p.getNativeWindowHandle(),
        )
      })
      const miniFast = miniHz >= 119.5 && !reduced && !saving
      await check(true, fast && miniFast ? -1 : 23)
      await select(0)
      await check(true, miniFast ? -1 : 23)
      await panel.evaluate((p) => p.hide())
      await check(true, 23)
      assert.equal((await rpc('metrics')).miniTarget, 0)
      await select(2)
      await check(true, 23)
      const changed = (await rpc('state')).state.track.name
      await panel.evaluate((p) => p.showInactive())
      await mini.waitForFunction((name) => document.querySelector('strong').textContent === name, changed)
      if (miniFast && (await app.evaluate(() => Number(process.getSystemVersion().split('.')[0]) >= 14)))
        assert((await rpc('metrics')).miniTarget >= 120)
      await rpc('runtimeOption', { key: 'profile', text: 'Adaptive' })
      await select(1)
      await check(true, miniFast ? -1 : 23)
      await panel.evaluate((p) => p.hide())
      await check(true, 23)
      await rpc('clear')
      const empty = await app.evaluate(() => JSON.parse(testMenu.mediaInfo()))
      assert(!empty.art && empty.duration === -1 && !empty.playing)
      console.log(
        'PASS visible Extreme timeline, artwork, seek, live profile, unfocused mini and final hide',
        { fast, miniFast },
      )
    } finally {
      await app.evaluate(() => other.destroy())
    }
  },
  (folder) => {
    const library = path.resolve(folder, '../profile/Library')
    fs.mkdirSync(library, { recursive: true })
    fs.writeFileSync(path.join(library, 'runtime-options.json'), JSON.stringify({ profile: 'Extreme' }))
  },
).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
