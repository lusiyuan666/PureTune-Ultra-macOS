// Exercise real AppKit window translations without moving the user's pointer.
// Measure renderer callback gaps, not input frequency or physical scanout.
const assert = require('node:assert/strict')
const playbackFixture = require('./playback-fixture.cjs')
const minimum = Number(process.env.REQUIRE_HZ || 0)

playbackFixture(async ({ app, w, win, rpc, click, wait }) => {
  const bounds = await win.evaluate((win) => win.getBounds())
  const area = await app.evaluate(({ screen }, b) => screen.getDisplayMatching(b).workArea, bounds)
  const width = Math.min(bounds.width, Math.max(910, area.width - 180))
  const height = Math.min(bounds.height, Math.max(600, area.height - 100))
  const initial = { width, height, x: area.x + 20, y: area.y + 12 }
  await win.evaluate((win, b) => win.setBounds(b), initial)
  const hz = Number((await rpc('metrics')).hz || 60)
  assert(hz >= minimum, 'Display cannot meet requested refresh rate')
  const readings = []
  const span = Math.max(24, Math.min(150, area.width - width - 40))
  const sample = async (surface) => {
    await wait(750)
    const before = (await rpc('state')).state
    await w.evaluate(() => {
      const times = new Float64Array(4096)
      let n = 0,
        request
      const take = (now) => {
        if (n < times.length && (!n || now > times[n - 1])) times[n++] = now
        request = requestAnimationFrame(take)
      }
      request = requestAnimationFrame(take)
      window.stopSample = () => {
        cancelAnimationFrame(request)
        delete window.stopSample
        return Array.from(times.subarray(0, n))
      }
    })
    const moves = await win.evaluate(
      async (win, { hz, span, x, y }) => {
        const start = performance.now()
        let last = x,
          count = 0
        while (performance.now() - start < 2300) {
          const phase = ((performance.now() - start) * Math.PI) / 575
          const to = x + Math.round(((1 - Math.cos(phase)) * span) / 2)
          if (last !== to) {
            win.setPosition(to, y, false)
            last = to
            count++
          }
          await new Promise((r) => setTimeout(r, Math.max(4, 1000 / hz)))
        }
        win.setPosition(x, y, false)
        return count
      },
      { hz, span, ...initial },
    )
    const ticks = await w.evaluate(() => window.stopSample())
    const after = (await rpc('state')).state
    const gaps = ticks
      .slice(1)
      .map((t, i) => t - ticks[i])
      .sort((a, b) => a - b)
    const p95 = gaps[Math.floor(gaps.length * 0.95)]
    const elapsed = ticks.at(-1) - ticks[0]
    const callbackHz = (gaps.length * 1000) / elapsed
    console.log(
      'move',
      JSON.stringify({
        surface,
        hz,
        moves,
        elapsed: +elapsed.toFixed(2),
        callbackHz: +callbackHz.toFixed(2),
        frames: gaps.length,
        late: gaps.filter((g) => g * hz > 1500).length,
        p95: Math.round(p95),
        worst: Math.round(gaps.at(-1)),
        overTwoPeriods: gaps.filter((g) => g * hz > 2000).length,
      }),
    )
    assert(moves >= 30 && gaps.length >= 30)
    assert(p95 < 50 && callbackHz > 0)
    readings.push({ surface, callbackHz, p95 })
    assert(after.playing && after.volume === 0 && after.track.key === before.track.key)
    assert(after.position - before.position > 1)
  }
  try {
    await sample('library')
    await click('lyrics')
    await w.locator('.line.active').waitFor()
    await sample('lyrics')
    await w.locator('.line.active').waitFor()
    if (minimum) {
      for (const r of readings) {
        assert(r.p95 < 1500 / minimum, r.surface + ' repeated stalls during movement')
        assert(Math.round(r.callbackHz) >= minimum, r.surface + ' movement below target')
      }
    }
    console.log('PASS native window movement, lyric focus, frame gaps and playback continuity')
  } finally {
    await win.evaluate((win, b) => win.setBounds(b), bounds)
  }
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
