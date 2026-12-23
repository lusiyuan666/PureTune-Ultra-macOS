// Optional live run with an isolated anonymous profile and zero volume.
// Record aggregate timings only. Do not export titles, service replies or lyrics.
const assert = require('node:assert/strict')
const fixture = require('./playback-fixture.cjs')
const traceWindow = require('./window-trace.cjs')
const minimum = Number(process.env.REQUIRE_HZ || 0)
const duration = 12000

// Pick a passage with original word timings. Reject untimed and estimated sheets.
function passage(lines, length) {
  const words = lines
    .flatMap((l) => l.words || [])
    .filter((w) => w.durationMs > 0 && Number.isFinite(w.startMs))
    .sort((a, b) => a.startMs - b.startMs)
  let best = 0,
    at
  for (const [index, { startMs }] of words.entries()) {
    if (startMs < 1800 || startMs + duration + 3200 >= length) continue
    let score = 0,
      end = startMs
    for (let i = index; i < words.length; i++) {
      const word = words[i]
      if (word.startMs >= startMs + duration) break
      const to = Math.min(word.startMs + word.durationMs, startMs + duration)
      score += Math.max(0, to - Math.max(word.startMs, end))
      end = Math.max(end, to)
    }
    if (score > best) {
      best = score
      at = startMs
    }
  }
  return best > duration * 0.63 ? at : undefined
}
async function choose(rpc, source) {
  const tried = new Set()
  for (const text of ['晴天', '夜空中最亮的星', '光年之外', '平凡之路']) {
    const result = await rpc('search', { source, text })
    const picks = result.filter(
      (s) => s.source === source && s.durationMs > 90000 && s.fee !== 1 && !tried.has(s.key),
    )
    for (const item of picks.slice(0, 3)) {
      const key = item.key
      tried.add(key)
      const sheet = await rpc('lyrics', { source, key, value: 0 }).catch(() => null)
      if (!sheet?.originalTiming) continue
      const at = passage(sheet.lines, item.durationMs)
      if (at == null) continue
      const ok = await rpc('select', { key, keys: [key] }).catch(() => false)
      if (!ok) continue
      const s = (await rpc('state')).state
      if (
        s.track?.key === key &&
        s.qualityInfo?.source === source &&
        s.playing &&
        s.duration * 1000 > at + duration + 1700
      )
        return { key, at, count: tried.size }
    }
  }
  assert.fail('No publicly playable track with original word times for service ' + source)
}

async function sample({ mode, duration }) {
  const slider = document.querySelector('#transport .progress')
  const view = document.querySelector('#lines')
  let node, previous, lastTime, range, started, priorInk
  let changes = 0,
    reversals = 0,
    active = 0,
    draws = 0,
    span = 0,
    swaps = 0,
    boundaries = 0,
    backsteps = 0,
    hidden = false
  const gaps = []
  await new Promise((done) =>
    requestAnimationFrame(function frame(t) {
      const row = view.querySelector('.line.active')
      const current = slider.valueAsNumber
      const now = row?.lastTime
      if (document.hidden) hidden = true
      const ink = (row?.parts || []).map((p) => p.el.style.backgroundImage)
      if (started == null) {
        started = t
        performance.mark('PT-start-' + mode)
      } else {
        const gap = t - previous
        gaps.push(gap)
        if (current !== range) changes++
        if (current < range) reversals++
        if (row !== node) swaps++
        // Do not require color changes during rests, before the first word,
        // or across a line boundary. Include stalled callbacks within a word.
        if (row && row === node && Number.isFinite(lastTime) && Number.isFinite(now)) {
          if (now < lastTime) backsteps++
          let inside = false,
            crosses = false,
            changed = false
          for (let i = 0; i < row.parts.length; i++) {
            const part = row.parts[i]
            crosses ||= now >= part.start && lastTime < part.start + part.duration
            if (
              now < part.start ||
              part.start > lastTime ||
              now >= part.start + part.duration ||
              lastTime >= part.start + part.duration
            )
              continue
            inside = true
            changed ||= ink[i] !== priorInk[i]
          }
          if (inside) {
            active++
            span += gap
            if (changed) draws++
          } else if (crosses) boundaries++
        }
      }
      previous = t
      lastTime = now
      range = current
      node = row
      priorInk = ink
      if (t - started < duration) requestAnimationFrame(frame)
      else {
        performance.mark('PT-end-' + mode)
        done()
      }
    }),
  )
  gaps.sort((a, b) => a - b)
  const r = (x) => +x.toFixed(2)
  const elapsed = previous - started
  return {
    mode,
    hidden,
    swaps,
    boundaries,
    rests: gaps.length - active - swaps - boundaries,
    backsteps,
    frames: gaps.length,
    elapsed: r(elapsed),
    active,
    span: r(span),
    draws,
    callbacks: r((gaps.length * 1000) / elapsed),
    progress: r((changes * 1000) / elapsed),
    ink: span ? r((draws * 1000) / span) : 0,
    reversals,
    p95: r(gaps[Math.floor(gaps.length * 0.95)]),
    max: r(gaps.at(-1)),
    over: gaps.filter((d) => d > 12.5).length,
  }
}

fixture(async ({ w, wait, rpc }) => {
  const hz = (await rpc('metrics')).hz
  assert(hz > 0 && hz >= minimum)
  const status = await rpc('networkCheck')
  assert.deepEqual([status.netease, status.qq], ['未登录', '未登录'])
  await w.evaluate(async () => {
    const p = await import('./player.js')
    p.cfg.autoHide = false
    p.cfg.fps = 0
    p.cfg.sweep = 1
    p.cfg.lyricMotion = 'immersive'
    await p.updateBeat()
  })
  assert.equal(await rpc('smartSource', { flag: false }), false)
  const until = async (predicate, msg, timeout) => {
    const deadline = performance.now() + timeout
    while (performance.now() < deadline) {
      if (await predicate()) return
      await wait(85)
    }
    assert.fail(msg)
  }
  const rows = []
  for (const source of [0, 1]) {
    const { key, at, count } = await choose(rpc, source)
    if (source === 0) await w.locator('#player .mini').click()
    await until(
      () =>
        w.evaluate(async (key) => {
          const p = await import('./player.js')
          return p.ctx.state.track?.key === key && p.currentLyrics().timing === '逐字高亮 · 原始时间'
        }, key),
      'Missing original word timing in active renderer',
      14500,
    )
    const checkSeek = await w.evaluateHandle(
      async ({ key, target }) => {
        const p = await import('./player.js')
        const meter = { frames: 0, drift: 0, word: 0, back: 0 }
        let handle, prior
        function track() {
          const s = p.ctx.state
          if (s.track?.key === key && s.playing && s.resolving && Math.abs(s.position * 1000 - target) < 2) {
            const value = document.querySelector('#transport .progress').valueAsNumber * 1000
            meter.frames++
            meter.drift = Math.max(meter.drift, Math.round(Math.abs(value - target)))
            if (prior > value + 1) meter.back++
            prior = value
            const line = document.querySelector('#lines .line.active')
            if (Number.isFinite(line?.lastTime))
              meter.word = Math.max(meter.word, Math.round(Math.abs(line.lastTime - target)))
          }
          handle = requestAnimationFrame(track)
        }
        handle = requestAnimationFrame(track)
        return () => {
          cancelAnimationFrame(handle)
          return meter
        }
      },
      { key, target: at - 1350 },
    )
    const startSeek = performance.now()
    assert.equal(await rpc('seek', { key, value: (at - 1350) / 1000 }), true)
    // A streaming seek is acknowledged before the requested bytes arrive.
    // The reported position can be the held target while resolving is true.
    await until(
      async () => {
        const s = (await rpc('state')).state
        return s.track?.key === key && !s.resolving && s.playing && s.position * 1000 >= at - 180
      },
      'Playback did not reach the requested passage after buffering',
      36000,
    )
    const seekMs = Math.round(performance.now() - startSeek)
    const buffered = await checkSeek.evaluate((read) => read())
    await checkSeek.dispose()
    console.log('buffered', JSON.stringify(buffered))
    // Stop the audio clock sample before Chromium serializes its trace. Trace
    // export can take seconds while playback continues in the other process.
    const stop = await traceWindow(w)
    const observed = []
    let before, after, wallMs
    try {
      before = (await rpc('state')).state
      const wall = performance.now()
      assert(before.playing && before.volume === 0 && before.track?.key === key)
      assert.equal(before.qualityInfo?.source, source)
      assert(!before.resolving)
      assert(Math.abs(before.position * 1000 - at) < 700, 'stream did not reach timed lyrics')
      observed.push(await w.evaluate(sample, { mode: 'public-' + source, duration }))
      after = (await rpc('state')).state
      wallMs = Math.round(performance.now() - wall)
    } finally {
      await stop(observed)
    }
    const row = observed[0]
    const audioMs = Math.round((after.position - before.position) * 1000)
    console.log(
      'original timing',
      JSON.stringify({ ...row, source, count, hz, audioMs, wallMs, seekMs, buffered }),
    )
    assert(after.playing && after.volume === 0 && after.track?.key === key)
    assert.equal(after.qualityInfo?.source, source)
    assert(Math.abs(audioMs - row.elapsed) < 300)
    assert(Math.abs(audioMs - wallMs) < 300)
    assert(!row.hidden && row.frames > 0 && row.active > 0 && row.span > duration * 0.45)
    assert.equal(buffered.back, 0, 'playhead jumped back while buffering')
    assert(buffered.drift <= 1 && buffered.word <= 1, 'held seek target drifted')
    assert.equal(row.reversals, 0)
    assert.equal(row.backsteps, 0)
    assert(row.compositor && row.coreAnimation)
    assert(row.draws >= row.active * 0.99)
    rows.push(row)
  }
  for (const row of rows) {
    if (minimum) {
      for (const field of ['callbacks', 'progress', 'ink'])
        assert(Math.round(row[field]) >= minimum, row.mode + ' ' + field + ' below target')
      assert(row.p95 < 1500 / minimum)
    }
  }
  console.log('PASS two anonymous services, original word timing, progress and visible gradient changes')
})
