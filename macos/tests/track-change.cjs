// Each track has its own folder. The fourth reuses the first album image.
// Measure a fresh session separately from each replacement, starting before
// selection, including decoder setup, background changes and Now Playing.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const playbackFixture = require('./playback-fixture.cjs')
const loadAppKit = require('./appkit-fixture.cjs')
const traceWindow = require('./window-trace.cjs')
const minimum = Number(process.env.REQUIRE_HZ || 0)
const localOnly = process.env.TEST_LOCAL_PLAYBACK === '1'
let stopTrace
function albums(folder) {
  const art = ['brand', 'qq', 'netease', 'brand']
  const waves = fs
    .readdirSync(folder)
    .filter((f) => f.endsWith('.wav'))
    .sort()
  assert.equal(waves.length, art.length)
  waves.forEach((wav, i) => {
    const dir = path.join(folder, 'album-' + i)
    fs.mkdirSync(dir)
    for (const name of [wav, wav.replace(/\.wav$/, '.lrc')])
      fs.renameSync(path.join(folder, name), path.join(dir, name))
    fs.copyFileSync(path.resolve('app/generated', art[i] + '.png'), path.join(dir, 'cover.png'))
  })
}
const start = (w, mode) =>
  w.evaluate(
    (mode) =>
      new Promise((resolve) => {
        const times = []
        let raf,
          changes = 0,
          running = 0,
          last,
          wasPlaying = false
        function sample(t) {
          if (!times.length) {
            performance.mark('PT-start-' + mode)
            resolve()
          }
          const playing = document.body.classList.contains('playing')
          const slider = document.querySelector('#player .progress')
          const value = slider?.valueAsNumber
          if (wasPlaying && playing && last != null && Number.isFinite(value)) {
            running++
            if (value !== last) changes++
          }
          last = value
          wasPlaying = playing
          times.push(t)
          raf = requestAnimationFrame(sample)
        }
        window.finishTrack = () => {
          cancelAnimationFrame(raf)
          delete window.finishTrack
          performance.mark('PT-end-' + mode)
          const elapsed = times.at(-1) - times[0]
          const gaps = times
            .slice(1)
            .map((t, i) => t - times[i])
            .sort((a, b) => a - b)
          const round = (x) => +x.toFixed(2)
          return {
            mode,
            elapsed: round(elapsed),
            frames: gaps.length,
            rate: round((1000 * gaps.length) / elapsed),
            p95: round(gaps[Math.floor(gaps.length * 0.95)]),
            max: round(gaps.at(-1)),
            late: gaps.filter((d) => d > 12.5).length,
            running,
            changes,
          }
        }
        raf = requestAnimationFrame(sample)
      }),
    mode,
  )

async function paletteSnapshot(w) {
  return w.evaluate(() => {
    const read = (selector, pseudo) => {
      const styles = getComputedStyle(document.querySelector(selector), pseudo)
      return ['--art-primary', '--art-secondary', '--art-accent', '--art-deepBase']
        .map((name) => styles.getPropertyValue(name).trim())
        .join('/')
    }
    const primary = read(':root')
    for (const [selector, pseudo] of [
      ['body'],
      ['#ambient'],
      ['#ambient', '::before'],
      ['#backdrop', '::after'],
      ['#large .art'],
      ['#aurora'],
      ['#queuePanel'],
    ]) {
      if (read(selector, pseudo) !== primary)
        throw Error('outdated album colors on ' + selector + (pseudo || ''))
    }
    const actual = document.querySelector('#large img')
    const url = actual.currentSrc || actual.src
    const background = getComputedStyle(document.querySelector('#backdrop'), '::after')
      .getPropertyValue('--art')
      .trim()
    if (!url || !background.includes(url) || !CSS.supports('background-image', background))
      throw Error('outdated background cover')
    const sources = actual.srcset.split(', ').map((s) => s.split(' ')[0])
    if (sources.length !== 2 || !sources.every((src) => src && background.includes(src)))
      throw Error('background did not receive both resolutions at the same time')
    const scene = document.querySelector('#ambient .surface:last-child')?.style.backgroundImage
    if (window.albumURLs.size !== 1 || !scene?.includes([...window.albumURLs][0]))
      throw Error('old background leaked or current PNG was revoked')
    return primary
  })
}

async function before({ app, w, win }) {
  await loadAppKit(app)
  await win.evaluate((win) => {
    win.show()
    win.focus()
  })
  // Count only the PNG object URLs owned by the album background. Record
  // neither image bytes nor paths. The temporary profile starts with no song.
  await w.evaluate(() => {
    const create = URL.createObjectURL
    const revoke = URL.revokeObjectURL
    const images = (window.albumURLs = new Set())
    URL.createObjectURL = function (image) {
      const url = create.call(this, image)
      if (image.type === 'image/png') images.add(url)
      return url
    }
    URL.revokeObjectURL = function (url) {
      images.delete(url)
      revoke.call(this, url)
    }
  })
  stopTrace = await traceWindow(w)
  await start(w, 'initial')
}

playbackFixture(
  async ({ app, w, win, keys, wait, rpc }) => {
    const samples = []
    const system = () => app.evaluate(() => JSON.parse(globalThis.testMenu.mediaInfo()))
    const readArt = () => app.evaluate(({ app }) => !!app.dock.getMenu()?.items[0]?.icon)
    const expectInfo = async (track, art, playing = true, seek, snapshot, timed = art) => {
      const name = track.name
      // Artwork and duration can arrive independently. The clock and state
      // must stay in sync throughout the handoff.
      const expectedDuration = timed ? 23 : -1
      let info
      for (let i = 0; i < 50; i++) {
        if (snapshot) {
          info = snapshot
          break
        }
        info = await system()
        if (
          info.title === name &&
          info.artists === track.artists &&
          info.album === track.album &&
          info.duration === expectedDuration &&
          info.elapsed >= 0 &&
          (seek == null || Math.abs(info.elapsed - seek) < 0.3) &&
          info.playing === playing &&
          info.rate === +playing &&
          (art == null || info.art === art)
        )
          return
        await wait(40)
      }
      assert.equal(info.title, name, 'system title')
      assert.equal(info.artists, track.artists, 'system artist')
      assert.equal(info.album, track.album, 'system album')
      assert.equal(info.duration, expectedDuration, 'duration in the system timeline')
      assert(info.elapsed >= 0)
      if (seek != null)
        assert(
          Math.abs(info.elapsed - seek) < 0.3,
          'system elapsed after seek to ' + seek + 's was ' + info.elapsed + 's',
        )
      assert.equal(info.playing, playing, 'native playback state')
      assert.equal(info.rate, +playing, 'native playback rate')
      if (art != null) assert.equal(info.art, art, 'system artwork')
    }
    const colors = []
    let deferred
    let current
    for (let i = 0; i < keys.length; i++) {
      if (i) {
        await start(w, 'replacement-' + i)
        assert(await rpc('select', { keys, key: keys[i] }))
      }
      await wait(2300)
      const row = await w.evaluate(() => window.finishTrack())
      const { linkTarget, hz, budget } = await rpc('metrics')
      assert(hz >= minimum, 'Display cannot meet requested refresh rate')
      const focused = await win.evaluate((win) => win.isFocused())
      const reduced = await app.evaluate(({ nativeTheme }) => nativeTheme.shouldUseReducedMotion)
      const saving = await w.evaluate(() => document.documentElement.classList.contains('energySaver'))
      deferred = focused && hz >= 119.5 && budget.fast && !reduced && !saving
      if (minimum)
        assert(deferred, 'Use a focused foreground window and full speed on a high-refresh display')
      const { state } = await rpc('state')
      current = state.track
      assert.equal(current.key, keys[i])
      assert(state.playing && state.volume === 0 && state.position > 1)
      assert.equal(await w.evaluate(() => document.getElementById('backdrop').dataset.track), keys[i])
      assert(await readArt(), 'Dock cover missing')
      if (localOnly) {
        const info = await system()
        assert(!info.title && !info.playing && !info.art && !info.rate)
      } else await expectInfo(current, !deferred)
      colors.push(await paletteSnapshot(w))
      samples.push({ ...row, linkTarget, hz, focused, deferred: !localOnly && deferred, localOnly })
    }
    await stopTrace(samples)
    assert.equal(new Set(colors).size, 3)
    assert.equal(colors[0], colors.at(-1))
    for (const row of samples) console.log('track timing', JSON.stringify(row))
    assert(
      samples.every(
        (s) =>
          s.frames > 30 && s.running > 30 && s.changes > s.running * 0.85 && s.p95 < 50 && s.coreAnimation,
      ),
    )
    if (localOnly) {
      await rpc('runtimeOption', { key: 'shareSystemPlayback', flag: true })
      await expectInfo(current, !deferred)
    }
    // Lose key-window status without hiding the player or activating an
    // unrelated process. The main window must remain visible while this
    // happens. Switching back preserves the published duration and image.
    if (deferred) {
      await app.evaluate(async ({ BrowserWindow }) => {
        const other = new BrowserWindow({
          width: 140,
          height: 80,
          show: false,
          webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
        })
        globalThis.testFocusWindow = other
        await other.loadURL('about:blank')
        other.showInactive()
        await other.webContents.executeJavaScript(
          'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))',
        )
      })
      try {
        assert(await win.evaluate((win) => win.isFocused()))
        // Window creation and separate inspector calls can each take longer than
        // the 360 ms grace period. Start on the actual blur and read & return
        // in one main-process callback. Keep the original time limit explicit.
        const brief = await win.evaluate(
          (main) =>
            new Promise((resolve, reject) => {
              const other = globalThis.testFocusWindow
              const timeout = setTimeout(() => reject(Error('missing player blur')), 5000)
              main.once('blur', () => {
                const start = performance.now()
                setTimeout(() => {
                  clearTimeout(timeout)
                  try {
                    const info = JSON.parse(globalThis.testMenu.mediaInfo())
                    const away = !main.isFocused() && main.isVisible()
                    const elapsed = performance.now() - start
                    main.focus()
                    resolve({ info, away, elapsed })
                  } catch (error) {
                    reject(error)
                  }
                }, 130)
              })
              other.focus()
            }),
        )
        console.log('brief focus ms', brief.elapsed.toFixed(1))
        assert(brief.away)
        assert(brief.elapsed < 360, 'test window remained in front beyond the brief focus interval')
        await expectInfo(current, false, true, undefined, brief.info)
        await wait(410)
        assert(await win.evaluate((win) => win.isFocused()))
        await expectInfo(current, false)
        await rpc('seek', { value: 3 })
        await expectInfo(current, false, true, 3)
        console.log('PASS brief focus change keeps the deferred timeline and publishes the seek')
        await app.evaluate(() => {
          globalThis.testFocusWindow.show()
          globalThis.testFocusWindow.focus()
        })
        await expectInfo(current, true, true, undefined, undefined, false)
        assert(await win.evaluate((win) => !win.isFocused() && win.isVisible()))
        // Ask for the full timeline now, and confirm refocusing and seeking
        // cannot retract a duration that the system has already received.
        await rpc('runtimeOption', { key: 'deferSystemCover', flag: false })
        await expectInfo(current, true)
        await rpc('runtimeOption', { key: 'deferSystemCover', flag: true })
        await expectInfo(current, true)
      } finally {
        await app.evaluate(() => {
          globalThis.testFocusWindow.destroy()
          delete globalThis.testFocusWindow
        })
        await win.evaluate((win) => win.focus())
      }
      await rpc('seek', { value: 2 })
      await expectInfo(current, true, true, 2)
      // The reported native time is a base from which macOS extrapolates.
      // A nearby seek must replace that base even if the rate did not change.
      await wait(540)
      const beforeSeek = (await rpc('state')).state
      const nearby = beforeSeek.position + 0.025
      assert(await rpc('seek', { key: current.key, value: nearby }))
      await expectInfo(current, true, true, nearby)
      assert.equal((await rpc('state')).state.seekRevision, beforeSeek.seekRevision + 1)
      console.log('PASS near-playhead seek republishes the native clock after refocus')
      assert(await rpc('select', { keys, key: keys[2] }))
      await wait(500)
      current = (await rpc('state')).state.track
      await expectInfo(current, false)
    }
    // Check hide / restore independently, after measuring the short transfer
    // of focus. A hide also starts the macOS system media animation.
    await win.evaluate((win) => win.hide())
    await expectInfo(current, true)
    await win.evaluate((win) => {
      win.show()
      win.focus()
    })
    await rpc('seek', { value: 8 })
    await expectInfo(current, true, true, 8)
    assert(await rpc('select', { keys, key: keys[0] }))
    await wait(500)
    current = (await rpc('state')).state.track
    await expectInfo(current, !deferred)
    await rpc('runtimeOption', { key: 'deferSystemCover', flag: false })
    await expectInfo(current, true)
    assert(await rpc('select', { keys, key: keys[1] }))
    current = (await rpc('state')).state.track
    await expectInfo(current, true)
    await rpc('fade', { value: 0 })
    await rpc('toggle')
    await expectInfo(current, true, false)
    for (const value of [4, 8, 1, 9, 2, 12, 7]) {
      await rpc('seek', { value })
      await expectInfo(current, true, false, value)
      assert.equal((await rpc('state')).state.position, value)
    }
    // Replacing a fade may leave trailing layers until the winning fade
    // finishes. Check the live image pool, the cap and the still-image path.
    await rpc('runtimeOption', { key: 'deferSystemCover', flag: true })
    let peak = 0
    for (const i of [2, 0, 1, 2, 0, 1, 0, 2, 1, 2, 0, 1]) {
      assert(await rpc('select', { keys, key: keys[i] }))
      await w.waitForFunction((key) => document.getElementById('backdrop').dataset.track === key, keys[i])
      const [urls, layers] = await w.evaluate(() => [
        window.albumURLs.size,
        document.querySelectorAll('#ambient .surface').length,
      ])
      assert(urls >= 1 && urls <= 4 && urls === layers, 'one live image per layer during rapid fades')
      peak = Math.max(peak, urls)
    }
    await w.waitForFunction(() => window.albumURLs.size === 1)
    assert.equal(await paletteSnapshot(w), colors[1])
    await w.emulateMedia({ reducedMotion: 'reduce' })
    assert(await rpc('select', { keys, key: keys[0] }))
    await w.waitForFunction((key) => document.getElementById('backdrop').dataset.track === key, keys[0])
    assert.equal(await paletteSnapshot(w), colors[0])
    await rpc('clear')
    await w.waitForFunction(() => window.albumURLs.size === 0 && !document.querySelector('#ambient .surface'))
    const empty = await system()
    assert(!empty.art && !empty.playing && empty.title === '')
    console.log('PASS switched 12 times, reduced motion and freed all PNG URLs, peak', peak)
    console.log(
      'PASS native title, clock, foreground cover policy, Dock, blur, hide, restore, seek and immediate mode',
    )
    if (minimum) {
      for (const s of samples) {
        assert(s.p95 < 1500 / minimum, s.mode + ' repeatedly stalled')
        assert(Math.round(s.rate) >= minimum, s.mode + ' below refresh target')
      }
    }
  },
  albums,
  before,
).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
