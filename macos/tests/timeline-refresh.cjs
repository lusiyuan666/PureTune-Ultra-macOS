// Run in a focused player with system sharing enabled. Use a silent song
// with no artwork so the only difference is the native playback duration.
// During pause a separate test marker keeps the window drawing. It must
// never move the actual playback slider.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const fixture = require('./playback-fixture.cjs')
const loadAppKit = require('./appkit-fixture.cjs')
const traceWindow = require('./window-trace.cjs')
const immediate = process.argv.includes('--immediate')
const minimum = Number(process.env.REQUIRE_HZ || 0)
let stop

function begin(mode) {
  return new Promise((resolve) => {
    const stamps = []
    const paused = mode === 'paused'
    let marker,
      keep,
      raf,
      previous,
      moving,
      eligible = 0,
      changed = 0
    if (paused) {
      marker = document.createElement('div')
      marker.style.cssText =
        'position:fixed;top:42px;left:12%;width:8px;height:3px;border-radius:2px;' +
        'background:currentColor;pointer-events:none;z-index:9999'
      document.body.append(marker)
      const request = () => window.pure.invoke('motion')
      request()
      keep = setInterval(request, 400)
    }
    const tick = (t) => {
      if (!stamps.length) {
        performance.mark('PT-start-' + mode)
        resolve()
      }
      const active = document.body.classList.contains('playing')
      const position = document.querySelector('#player .progress')?.valueAsNumber
      if (active !== paused && moving === active && Number.isFinite(position) && Number.isFinite(previous)) {
        eligible++
        if (position !== previous) changed++
      }
      stamps.push(t)
      if (marker) marker.style.transform = 'translateX(' + ((t - stamps[0]) % 2000) / 4 + 'px)'
      previous = position
      moving = active
      raf = requestAnimationFrame(tick)
    }
    window.finishTimeline = () => {
      cancelAnimationFrame(raf)
      clearInterval(keep)
      marker?.remove()
      delete window.finishTimeline
      performance.mark('PT-end-' + mode)
      const gaps = stamps
        .slice(1)
        .map((t, i) => t - stamps[i])
        .sort((a, b) => a - b)
      const elapsed = stamps.at(-1) - stamps[0]
      const round = (value) => +value.toFixed(2)
      return {
        mode,
        frames: gaps.length,
        elapsed: round(elapsed),
        hz: round((1000 * gaps.length) / elapsed),
        late: gaps.filter((x) => x > 12.5).length,
        p95: round(gaps[Math.floor(gaps.length * 0.95)]),
        max: round(gaps.at(-1)),
        eligible,
        changed,
      }
    }
    raf = requestAnimationFrame(tick)
  })
}

fixture(
  async ({ app, win, w, rpc, wait }) => {
    const system = () => app.evaluate(() => JSON.parse(globalThis.testMenu.mediaInfo()))
    const end = () => w.evaluate(() => window.finishTimeline())
    await wait(3150)
    const live = await end()
    const first = await system()
    const { state } = await rpc('state')
    await rpc('toggle')
    await w.waitForFunction(() => !document.body.classList.contains('playing'))
    await wait(80)
    await w.evaluate(begin, 'paused')
    await wait(7100)
    const paused = await end()
    const last = await system()
    await stop([live, paused])
    const { hz } = await rpc('metrics')
    assert(hz >= 119.5 && hz >= minimum && (await win.evaluate((win) => win.isFocused())))
    for (const info of [first, last]) {
      assert.equal(info.title, state.track.name)
      assert.equal(info.album, state.track.album)
      assert.equal(info.artists, state.track.artists)
      assert(info.elapsed >= 0 && !info.art)
      assert.equal(info.duration, immediate ? 23 : -1)
    }
    assert(state.playing && first.playing && first.rate === 1)
    assert(!last.playing && last.rate === 0 && !(await rpc('state')).state.playing)
    assert(live.eligible > 100 && live.changed >= live.eligible * 0.95)
    assert(paused.eligible > 250 && !paused.changed)
    assert(live.compositor && live.coreAnimation && paused.compositor && paused.coreAnimation)
    console.log('timeline motion', JSON.stringify({ immediate, live, paused }))
    if (minimum) {
      for (const part of [live, paused]) {
        assert(Math.round(part.hz) >= minimum)
        assert(part.coreAnimation.rate >= minimum * 0.98 && part.p95 < 1500 / minimum)
      }
    }
  },
  (folder) => {
    fs.unlinkSync(path.join(folder, 'cover.png'))
  },
  async ({ app, w, rpc }) => {
    const opts = await rpc('runtimeOption', { key: 'deferSystemCover', flag: !immediate })
    assert(opts.shareSystemPlayback && opts.deferSystemCover === !immediate)
    await rpc('fade', { value: 0 })
    await loadAppKit(app)
    stop = await traceWindow(w)
    await w.evaluate(begin, 'start')
  },
).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
