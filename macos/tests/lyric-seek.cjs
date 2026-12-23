// Simulate the audio clock while measuring real animation frames inside the packaged renderer.
const run = require('./playback-fixture.cjs')
const assert = require('node:assert/strict')
run(async ({ w, win, app, rpc, wait }) => {
  await rpc('toggle')
  await wait(400)
  await win.evaluate((win) => win.setSize(900, 590))
  w.setDefaultTimeout(5500)
  await app.evaluate(({ ipcMain }) => {
    let reads = 0
    const actions = []
    ipcMain.removeHandler('invoke')
    ipcMain.handle('invoke', async (e, op, args) => {
      if (op === 'inspect') return { reads, actions }
      if (op === 'seek') {
        actions.push(args)
        e.sender.send('event', 'seekTarget', args)
        e.sender.send('event', 'time', { position: args.value, duration: 7500, key: args.key, peak: 0 })
        return true
      }
      if (op === 'lyrics') {
        reads++
        const originalTiming = reads < 2
        const lines = Array.from({ length: 5200 }, (_, i) => {
          const ms = i * 1300
          const text = (i === 4781 ? '沿着海岸线去向山与云的另一边 '.repeat(6) : '晴空里的歌声 ') + i
          const translation = i % 3 ? '' : 'A calm morning at sea. '.repeat(5)
          return {
            ms,
            text,
            translation,
            romanization: i % 7 ? '' : 'qing kong li de ge sheng',
            words: [{ startMs: ms, durationMs: 1100, offset: 0, length: 7 }],
          }
        })
        return { lines, timed: originalTiming, originalTiming, source: '歌词时序回归测试' }
      }
      return null
    })
  })
  await w.evaluate(async () => {
    const p = (window.p = await import('./player.js'))
    p.cfg.roman = true
    p.cfg.autoHide = false
    p.setState({
      ...p.ctx.state,
      position: 130.15,
      playing: false,
      duration: 7500,
      track: {
        ...p.ctx.state.track,
        key: '0-10000',
        source: 0,
        durationMs: 7500000,
        name: '海边的黎明 · 远山间的云与晨光照进窗棂，铺满每一处角落',
        artists: '清晨电台合唱团 / 一起旅行的人 / 年轻的伙伴和朋友们 / 遥远的街巷',
      },
    })
  })
  await w.waitForFunction(() => window.p?.currentLyrics().available)
  await wait(220)
  const { enter, entryFrames, starts } = await w.evaluate(async () => {
    p.immersive(true)
    const active = document.querySelector('.line.active')
    const a = active.glide.effect.getTiming(),
      b = active.nextElementSibling.glide.effect.getTiming()
    const reveal = document
      .querySelector('#rolling')
      .getAnimations()
      .find((x) => x.id === 'lyrics-reveal')
    const enter = [active.dataset.act, a.duration, a.delay, b.delay, reveal?.effect.getTiming().delay]
    // Starting partway through a refresh must not give the controls, mask or
    // individual cues a second, later time origin than the panel itself.
    const animations = document.querySelector('#immersive').getAnimations({ subtree: true })
    const starts = animations
      .filter((item) =>
        ['panel-translate', 'panel-opacity', 'controls-reveal', 'lyrics-reveal'].includes(item.id),
      )
      .concat(active.glide, active.nextElementSibling.glide)
      .map((item) => item.startTime)
    // Observe the live transforms of the current line and its neighbour, independent
    // of the word clock. A progressing rAF alone does not prove that the line moved.
    const nodes = [active, active.nextElementSibling]
    const samples = nodes.map(() => [])
    const round = (t) => +t.toFixed(2)
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
    const first = await frame()
    let now = first
    do {
      for (let i = 0; i < nodes.length; i++) {
        const y = new DOMMatrixReadOnly(getComputedStyle(nodes[i]).transform).m42
        const series = samples[i]
        if (!series.length || y !== series.at(-1).y) series.push({ t: now - first, y })
      }
      now = await frame()
    } while (now - first < 665)
    const entryFrames = samples.map((series) => {
      if (series.length < 4) throw Error('Expected visible lyric motion')
      const steps = series.slice(1)
      const gaps = steps
        .slice(1)
        .map(({ t }, i) => t - steps[i].t)
        .sort((a, b) => a - b)
      const span = steps.at(-1)?.t - steps[0]?.t
      return {
        changes: steps.length,
        start: round(steps[0]?.t),
        end: round(steps.at(-1)?.t),
        rate: round((1000 * gaps.length) / span),
        p95: round(gaps[Math.floor(gaps.length * 0.95)]),
        max: round(gaps.at(-1)),
        travel: round(series[0].y - series.at(-1).y),
        offset: round(series.at(-1).y),
      }
    })
    return { enter, entryFrames, starts }
  })
  assert.deepEqual(enter, ['jump:100', 470, 42, 63, 42])
  assert.equal(starts.length, 9)
  assert(
    starts.every((value) => Number.isFinite(value) && value === starts[0]),
    'shared lyric entry timestamp',
  )
  console.log('PASS shared lyric entry timestamp for panel, controls, mask and cues')
  console.log('lyric row transforms', JSON.stringify(entryFrames))
  for (const sample of entryFrames) {
    assert(sample.changes > 8 && sample.travel > 50 && Math.abs(sample.offset) < 1)
    const minimum = Number(process.env.REQUIRE_HZ || 0)
    if (minimum) assert(Math.round(sample.rate) >= minimum && sample.p95 < 1500 / minimum)
  }
  assert(entryFrames[1].start >= entryFrames[0].start)
  const checks = await w.evaluate(() => {
    const box = (s) => document.querySelector(s).getBoundingClientRect()
    return {
      below: box('#large').top >= box('#lyricTools').bottom - 1,
      footer: box('#transport').bottom < innerHeight,
      width: box('#lyricTools [data-act=match]').right < innerWidth,
      display: getComputedStyle(document.querySelector('#meta h2')).webkitLineClamp,
    }
  })
  assert(checks.below && checks.footer && checks.width && checks.display === '2', JSON.stringify(checks))
  const route = async (index) =>
    w.evaluate(async (index) => {
      const r = document.querySelector('#transport .progress')
      r.value = index * 1.3 + 0.06
      r.dispatchEvent(new Event('input', { bubbles: true }))
      r.dispatchEvent(new Event('change', { bubbles: true }))
      const frames = []
      const initial = performance.now()
      let duration = 0,
        easing = '',
        trail = 0,
        worst = 0,
        prior
      await new Promise((resolve, reject) =>
        requestAnimationFrame(function sample(now) {
          const el = document.querySelector('.line.active')
          if (el?.dataset.act === 'jump:' + index) {
            const timing = document.querySelector('#lines').getAnimations()[0]?.effect.getTiming()
            if (timing) {
              duration = timing.duration
              easing = timing.easing
            }
            if (prior) worst = Math.max(worst, now - prior)
            prior = now
            const b = el.getBoundingClientRect(),
              v = el.closest('#rolling').getBoundingClientRect()
            frames.push(b.top + b.height / 2 - v.top - 0.43 * v.height)
            trail = Math.max(trail, document.querySelectorAll('.lyric-trail').length)
          }
          if (now - initial < 410) requestAnimationFrame(sample)
          else resolve()
        }),
      )
      return {
        duration,
        easing,
        frames,
        trail,
        worst,
        remaining: document.querySelectorAll('.lyric-trail').length,
        rows: document.querySelectorAll('.line').length,
      }
    }, index)
  for (const [index, dir] of [
    [4781, 1],
    [53, -1],
    [55, 1],
  ]) {
    const { frames, easing, duration, trail, remaining, rows, worst } = await route(index)
    assert(frames.length > 8)
    assert(frames[0] * dir > 30)
    assert.equal(remaining, 0)
    assert(rows < 55)
    assert(Math.abs(frames.at(-1)) < 1.2)
    assert(
      frames.slice(1).every((v, i) => dir * (v - frames[i]) <= 1.1),
      'wrong seek direction or overshoot',
    )
    assert(duration >= 190 && duration <= 290 && easing.includes('0.3333'))
    if (index !== 55) assert(trail >= 2)
    console.log(
      'jump',
      index,
      JSON.stringify({
        frames: frames.length,
        start: Math.round(frames[0]),
        error: +frames.at(-1).toFixed(2),
        duration,
        rows,
        trail,
        worst: Math.round(worst),
      }),
    )
  }
  await w.evaluate(() => {
    const seek = (index) => window.p.seekAcknowledged({ key: '0-10000', value: index * 1.3 })
    seek(400)
    setTimeout(() => seek(4111), 55)
    setTimeout(() => seek(22), 88)
    setTimeout(() => window.p.progress({ position: 28.62, duration: 7500, peak: 0 }), 90)
  })
  await wait(620)
  assert.equal(await w.locator('.line.active').getAttribute('data-act'), 'jump:22')
  assert.equal(await w.locator('.lyric-trail').count(), 0)
  // A large timing adjustment and its reset can cross several rows in both
  // directions before the first glide finishes. Use a fixed sub-frame so that
  // the result is independent of the display frequency and IPC latency.
  const reset = await w.evaluate(async () => {
    const current = document.querySelector('.line.active')
    const view = document.querySelector('#rolling')
    const old = view.scrollTop
    const limit = Math.min(220, view.clientHeight * 0.35)
    p.cfg.delay = -64
    await p.playerAction('offset', 'all/1')
    const travelled = old - view.scrollTop
    const a = current.glide
    a.pause()
    a.currentTime = current.lag + current.duration * 0.15
    const remaining = current.start * (1 - a.effect.getComputedTiming().progress)
    await p.playerAction('offset', 'all/0')
    document.querySelector('#popup').hidden = true
    return { limit, travelled, remaining, start: current.start, active: current.matches('.active') }
  })
  console.log('Reversed timing reset', JSON.stringify(reset))
  assert(reset.active && reset.travelled > reset.limit && reset.remaining < -1)
  assert(Math.abs(reset.start - (reset.limit + reset.remaining)) < 0.01)
  await wait(620)
  const select = async (m) => {
    await w.locator('#lyricTools [data-act=sweep]').click()
    await w.locator('[data-act="songSweep:' + m + '"]').click()
  }
  await select(2)
  assert.equal(await w.locator('#lines [data-ms]').count(), 0)
  await select(1)
  assert((await w.locator('#lines [data-ms]').count()) > 4)
  assert.equal((await rpc('inspect')).reads, 1)
  await w.evaluate(() => p.loadLyrics())
  assert.equal(await w.locator('#lines [data-ms]').count(), 0)
  await select(-1)
  assert((await w.locator('#lines [data-ms]').count()) > 4)
  assert.match(await w.locator('[data-act=sweep]').getAttribute('title'), /按行估算/)
  const item = w.locator('.line.active')
  const area = await item.boundingBox()
  const x = area.x + 25,
    y = area.y + area.height / 2
  const before = (await rpc('inspect')).actions.length
  await w.mouse.move(area.x - 2, y - 45)
  await w.mouse.down()
  await w.mouse.move(x, y, { steps: 5 })
  await w.mouse.up()
  assert.equal((await rpc('inspect')).actions.length, before)
  await w.mouse.wheel(0, 210)
  await wait(210)
  const target = await w.evaluate(() => {
    const v = document.querySelector('#rolling').getBoundingClientRect()
    const el = [...document.querySelectorAll('.line')].find(
      (el) => el.getBoundingClientRect().top > v.top + v.height * 0.51,
    )
    return el.dataset.act
  })
  await w.locator('[data-act="' + target + '"]').click()
  await wait(370)
  assert.equal(await item.getAttribute('data-act'), target)
  assert.equal((await rpc('inspect')).actions.length, before + 1)
  assert.equal(await w.locator('#rolling.browse').count(), 0)
  const repeats = await w.evaluate(async () => {
    p.immersive(false)
    await new Promise((r) => setTimeout(r, 95))
    p.immersive(true)
    return (
      document.querySelector('#lines .line.active').glide?.playState === 'running' ||
      document
        .querySelector('#rolling')
        .getAnimations()
        .some((a) => a.id === 'lyrics-reveal')
    )
  })
  assert(!repeats)
  await wait(460)

  // A close can overlap both the staggered row transition and a long seek.
  // Freeze the displayed offsets inside the moving panel. Reversing on the
  // same cue resumes the existing animation, a later seek supersedes it.
  const exits = await w.evaluate(async () => {
    const node = document.getElementById('immersive')
    const finish = () => Promise.allSettled(node.getAnimations().map((a) => a.finished))
    const key = '0-10000'
    const out = []
    for (const mode of ['row', 'jump', 'redirect', 'hide']) {
      if (mode === 'row') p.progress({ position: 501 * 1.3 + 0.04, duration: 7500, peak: 0 })
      else p.seekAcknowledged({ key, value: (mode === 'redirect' ? 350 : 1600) * 1.3 + 0.04 })
      await new Promise(requestAnimationFrame)
      const row = document.querySelector('.line.active')
      const a = mode === 'row' ? row.glide : document.getElementById('lines').getAnimations()[0]
      if (!a) throw Error('No motion for ' + mode)
      a.currentTime = 61
      const offset = () => new DOMMatrixReadOnly(getComputedStyle(a.effect.target).transform).m42
      const start = offset()
      p.immersive(false)
      const held = a.playState
      const at = a.currentTime
      await new Promise(requestAnimationFrame)
      const delta = Math.abs(a.currentTime - at)
      const travel = Math.abs(start - offset())
      if (mode === 'redirect') p.seekAcknowledged({ key, value: 700 * 1.3 + 0.04 })
      if (mode !== 'hide') p.immersive(true)
      const resume = a.playState
      const next = Math.abs(start - offset())
      const current = document.querySelector('.line.active')?.dataset.act
      await finish()
      await new Promise(requestAnimationFrame)
      out.push({ mode, held, delta, travel, resume, next, current, final: a.playState,
        trails: document.querySelectorAll('.lyric-trail').length })
    }
    return out
  })
  console.log('Exit during cue', JSON.stringify(exits))
  for (const s of exits) {
    assert.equal(s.held, 'paused')
    assert(s.delta < 0.1 && s.travel < 0.1)
    if (s.mode === 'row' || s.mode === 'jump') {
      assert.equal(s.resume, 'running')
      assert(s.next < 0.1)
    } else if (s.mode === 'redirect') {
      assert.equal(s.current, 'jump:700')
      assert.equal(s.resume, 'idle')
    } else assert.equal(s.final, 'idle')
    assert.equal(s.trails, 0)
  }
  console.log('PASS held lyric rows, reversible seek, superseding cue and hidden cleanup')
  await w.evaluate(() => p.immersive(false))
  await wait(480)
  // Sample one frame synchronously on each side of two reversals. Pausing
  // only these two animations makes the position check deterministic.
  const panel = await w.evaluate(() => {
    const node = document.querySelector('#immersive')
    const animations = () =>
      ['panel-opacity', 'panel-translate'].map((id) => node.getAnimations().find((a) => a.id === id))
    const durations = () => animations().map((a) => a.effect.getTiming().duration)
    const position = () => {
      const style = getComputedStyle(node)
      return [Number(style.opacity), new DOMMatrixReadOnly(style.transform).m42]
    }
    const reverse = (to, ms) => {
      for (const a of animations()) {
        a.pause()
        a.currentTime = ms
      }
      const before = position()
      p.immersive(to)
      return { before, after: position(), duration: durations() }
    }
    p.immersive(true)
    const entry = durations()
    const start = animations()[1].effect.getKeyframes()[0].transform
    const delay = document
      .querySelector('#transport')
      .getAnimations()
      .find((a) => a.id === 'controls-reveal')
      .effect.getTiming().delay
    const closing = reverse(false, 125)
    const end = animations()[1].effect.getKeyframes().at(-1).transform
    const opening = reverse(true, 77)
    return {
      entry,
      start,
      end,
      delay,
      closing,
      opening,
      inert: [node.inert, document.querySelector('#shell').inert],
    }
  })
  assert.deepEqual(panel.entry, [340, 360])
  assert.equal(panel.delay, 20)
  assert.deepEqual(panel.closing.duration, [190, 220])
  assert.deepEqual(panel.opening.duration, [240, 260])
  assert.match(panel.start, /36px/)
  assert.match(panel.end, /48px/)
  assert.deepEqual(panel.inert, [false, true])
  for (const { before, after } of [panel.closing, panel.opening]) {
    assert(before[0] > 0 && before[0] < 1 && before[1] > 0 && before[1] < 48)
    assert(Math.abs(before[0] - after[0]) < 0.002 && Math.abs(before[1] - after[1]) < 0.1)
  }
  await wait(320)
  await w.evaluate(() => p.immersive(false))
  await wait(310)
  const focus = await w.evaluate(() => {
    const view = document.querySelector('#rolling')
    const revealing = () => view.getAnimations().some((a) => a.id === 'lyrics-reveal')
    p.immersive(true)
    const started = revealing()
    p.focusCover(true)
    return [started, revealing(), view.inert]
  })
  assert.deepEqual(focus, [true, false, true], 'focus must take control during the lift')
  await wait(460)
  assert.equal(await w.locator('#rolling').evaluate((el) => getComputedStyle(el).opacity), '0')
  await w.evaluate(() => p.focusCover(false))
  await wait(460)
  await w.evaluate(() => p.immersive(false))
  await w.emulateMedia({ reducedMotion: 'reduce' })
  await w.waitForFunction(() => !document.querySelector('#immersive').classList.contains('moving'))
  assert.deepEqual(
    await w.evaluate(() => {
      const layer = document.querySelector('#immersive')
      return [
        layer.inert,
        document.querySelector('#shell').inert,
        getComputedStyle(layer).visibility,
        layer.getAnimations().length,
        document.querySelector('main').inert,
        document.querySelector('#playlists').inert,
      ]
    }),
    [true, false, 'hidden', 0, false, false],
  )
  await w.evaluate(() => p.immersive(true))
  await w.evaluate(() => p.seekAcknowledged({ key: '0-10000', value: 650 }))
  assert.equal(await w.locator('.line.active').getAttribute('data-act'), 'jump:500')
  assert.equal(await w.locator('#lines').evaluate((e) => e.getAnimations().length), 0)
  await w.evaluate(() => p.immersive(false))
  await wait(460)
  const reducedEntry = await w.evaluate(() => {
    p.immersive(true)
    return document
      .querySelector('#rolling')
      .getAnimations()
      .some((a) => a.id === 'lyrics-reveal')
  })
  assert(!reducedEntry, 'Reduce Motion disables the opening animation')
  console.log(
    'PASS panel timings and both reversals, delayed entry, 5200 lines, in-flight retarget, seek from browse, no accidental activation, raw timings and reduce motion',
  )
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
