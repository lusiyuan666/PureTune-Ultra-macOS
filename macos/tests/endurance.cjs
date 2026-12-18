const assert = require('node:assert/strict')
const playbackFixture = require('./playback-fixture.cjs')
const { execFileSync } = require('node:child_process')
const hours = Number(process.env.SOAK_HOURS || 0)
const changes = Number(process.env.SWITCHES ?? 500)
const reversals = Number(process.env.REVERSALS ?? 200)
assert(hours >= 0 && hours <= 24)
assert([changes, reversals].every((v) => Number.isInteger(v) && v >= 0 && v <= 10000))
playbackFixture(async ({ app, w, win, rpc, keys, click, wait, started }) => {
  const pid = app.process().pid
  const report = async (phase) => {
    const s = (await rpc('state')).state
    const metrics = await app.evaluate(({ app }) =>
      app.getAppMetrics().reduce(
        (tot, p) => {
          tot.electronMiB += Math.round(p.memory.workingSetSize / 1024)
          tot.cpu += p.cpu.percentCPUUsage
          return tot
        },
        { electronMiB: 0, cpu: 0 },
      ),
    )
    const children = execFileSync('/bin/ps', ['-ax', '-o', 'ppid=,rss=,comm='], { encoding: 'utf8' })
      .trim()
      .split('\n')
    const core = children
      .map((s) => s.trim().split(/\s+/))
      .find((a) => +a[0] === pid && a.at(-1).endsWith('PureTuneCore'))
    const ui = await w.evaluate(() => ({
      rows: document.querySelectorAll('.line').length,
      layers: document.querySelectorAll('#backdrop .surface,#ambient .surface').length,
      heapMiB: Math.round(performance.memory.usedJSHeapSize / 1048576),
    }))
    console.log(
      JSON.stringify({
        phase,
        elapsedMs: Math.round(performance.now() - started),
        ...metrics,
        coreMiB: core ? Math.round(+core[1] / 1024) : null,
        ...ui,
      }),
    )
    assert(ui.rows <= 53 && ui.layers <= 8)
    assert(s.playing && s.volume === 0)
    return s
  }
  await report('fixture-ready')
  await click('lyrics')
  if (changes || reversals || !hours) await w.locator('.line.active').waitFor()
  for (let i = 1; i <= changes; i++) {
    const key = keys[i % keys.length]
    assert.equal(await rpc('select', { key }), true)
    if (i % 50 === 0) assert.equal((await report('track-' + i)).track.key, key)
  }
  if (changes || reversals || !hours) await w.locator('.line.active').waitFor()
  for (let i = 1; i <= reversals; i++) {
    await w.evaluate(async () => {
      const p = await import('./player.js')
      const paint = () => new Promise((r) => requestAnimationFrame(r))
      p.immersive(false)
      await paint()
      p.immersive(true)
      await paint()
      if (!p.ctx.immersive || !document.querySelector('#shell').inert) throw Error('layer state')
    })
    if (i % 50 === 0) await report('reversal-' + i)
  }
  await wait(1600)
  await report('settled')
  if (hours) {
    await win.evaluate((win) => win.close())
    // A locked desktop may have suspended lyric drawing before the first
    // frame. Verify the actual visibility and render budget during the soak.
    await w.waitForFunction(() => document.documentElement.dataset.render === 'idle', null, {
      polling: 200,
      timeout: 5000,
    })
    assert.equal(await win.evaluate((win) => win.isVisible()), false)
    const until = Date.now() + hours * 3600000
    let last
    while (Date.now() < until) {
      await wait(Math.min(60000, until - Date.now()))
      assert.equal(await w.evaluate(() => document.documentElement.dataset.render), 'idle')
      const s = await report('background')
      const point = s.track.key + '@' + s.position
      assert.notEqual(last, point, 'clock stalled')
      last = point
    }
  }
  console.log('PASS', { changes, reversals, hours })
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
