// The system timeline must also be restored for songs which never decode
// artwork. Query only this test application's MPNowPlayingInfoCenter.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const fixture = require('./playback-fixture.cjs')
const loadAppKit = require('./appkit-fixture.cjs')
const waitForResult = require('./wait-for-result.cjs')

fixture(
  async ({ app, win, w, keys, rpc, wait }) => {
    await loadAppKit(app)
    const system = () => app.evaluate(() => JSON.parse(globalThis.testMenu.mediaInfo()))
    const state = async () => (await rpc('state')).state
    const { hz, budget } = await rpc('metrics')
    const reduced = await app.evaluate(({ nativeTheme }) => nativeTheme.shouldUseReducedMotion)
    const saving = await w.evaluate(() => document.documentElement.classList.contains('energySaver'))
    const focused = await win.evaluate((win) => win.isFocused())
    const deferred = focused && hz >= 119.5 && budget.fast && !reduced && !saving
    const pending = deferred ? -1 : 23
    const check = async (duration, playing, position) => {
      const track = (await state()).track
      // Local files always have a cover lookup URL, even when there is no
      // embedded image or folder artwork. Check the native image below.
      assert.equal(track.source, 2)
      let info
      for (let attempt = 0; attempt < 80; attempt++) {
        info = await system()
        if (
          info.title === track.name &&
          info.artists === track.artists &&
          info.album === track.album &&
          info.playing === playing &&
          info.rate === Number(playing) &&
          !info.art &&
          info.duration === duration &&
          info.elapsed >= 0 &&
          (position == null || Math.abs(info.elapsed - position) < 0.15)
        )
          return
        await wait(35)
      }
      assert.fail('Unexpected system timeline ' + JSON.stringify(info))
    }
    await check(pending, true)
    await rpc('fade', { value: 0 })
    await rpc('toggle')
    await rpc('seek', { value: 7 })
    await check(pending, false, 7)
    await win.evaluate((win) => win.hide())
    await check(23, false, 7)
    await win.evaluate((win) => {
      win.show()
      win.focus()
    })
    await rpc('seek', { value: 9 })
    await check(23, false, 9)
    await rpc('select', { keys, key: keys[1] })
    await check(pending, true)
    // Changing the budget of an active song must not wake the media UI.
    const setCap = (cap) =>
      w.evaluate(async (cap) => {
        const player = await import('./player.js')
        player.cfg.fps = cap
        await player.updateBeat()
      }, cap)
    for (const cap of [90, 30, 120, 0]) {
      await setCap(cap)
      await wait(100)
      await check(pending, true)
    }
    // AppKit may already report a visible, focused window while Electron's
    // show / focus notifications are still queued. Hold only this test
    // window's notifications through selection and the native clock check.
    if (deferred) {
      for (const [key, events] of [
        [keys[2], ['show']],
        [keys[3], ['show', 'focus']],
      ]) {
        await win.evaluate((main) => main.hide())
        await check(23, true)
        await waitForResult(w, async () => (await import('./player.js')).ctx.visible === false)
        try {
          await win.evaluate((main, hold) => {
            const emit = main.emit
            const queued = []
            globalThis.releasePlayerEvents = async () => {
              // The checks may finish before the real show event even arrives.
              for (let i = 0; i < 100 && hold.some((e) => !queued.some(([k]) => k === e)); i++)
                await new Promise((resolve) => setTimeout(resolve, 30))
              main.emit = emit
              for (const args of queued) emit.apply(main, args)
              delete globalThis.releasePlayerEvents
              return queued.map(([name]) => name)
            }
            main.emit = function (...args) {
              if (!hold.includes(args[0])) return emit.apply(this, args)
              queued.push(args)
              return true
            }
            main.show()
            main.focus()
          }, events)
          assert(await win.evaluate((main) => main.isFocused() && main.isVisible() && !main.isMinimized()))
          await rpc('select', { keys, key })
          await check(-1, true)
          assert.equal((await rpc('metrics')).linkTarget, hz)
          await waitForResult(w, async () => (await import('./player.js')).ctx.visible === true)
        } finally {
          const held = await app.evaluate(() => globalThis.releasePlayerEvents())
          for (const event of events) assert(held.includes(event), 'missing held event ' + event)
        }
      }
      console.log('PASS reselect before delayed show and focus keeps the high-refresh native clock')
    }
    const opened = app.waitForEvent('window')
    await rpc('miniPlayer')
    const mini = await opened
    await mini.locator('#seek').waitFor()
    const floating = await app.browserWindow(mini)
    await floating.evaluate((panel) => panel.focus())
    await win.evaluate((win) => win.hide())
    await wait(220)
    assert(await floating.evaluate((panel) => panel.isFocused()))
    await check(pending, true)
    await floating.evaluate((panel) => panel.hide())
    await check(23, true)
    await rpc('clear')
    const empty = await system()
    assert(!empty.title && !empty.playing && !empty.art && empty.duration === -1)
    console.log('PASS artwork-free timeline, seek, hide, refocus and refresh cap', { deferred })
  },
  (folder) => fs.unlinkSync(path.join(folder, 'cover.png')),
).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
