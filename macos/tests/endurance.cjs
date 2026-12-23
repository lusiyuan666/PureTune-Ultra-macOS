const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const playbackFixture = require('./playback-fixture.cjs')
const { execFileSync } = require('node:child_process')
const hours = Number(process.env.SOAK_HOURS || 0)
const changes = Number(process.env.SWITCHES ?? 500)
const reversals = Number(process.env.REVERSALS ?? 200)
assert(hours >= 0 && hours <= 24)
assert([changes, reversals].every((v) => Number.isInteger(v) && v >= 0 && v <= 10000))
playbackFixture(async ({ app, w, win, rpc, keys, click, wait, started, folder }) => {
  const pid = app.process().pid
  // On mobile Macs the default can move to a headset (and back) while a
  // long test runs. Exercise the application's explicit output selector in
  // the disposable profile, without changing Core Audio's default device.
  const pinBuiltin = hours > 0 && process.env.SOAK_PIN_BUILTIN === '1'
  let pinnedId
  if (pinBuiltin) {
    const info = await rpc('audioDetails')
    assert(info.transport === '内置' && !info.exclusive, 'start on the built-in shared output')
    const choices = (await rpc('outputDevices')).devices.filter((d) => d.name === info.device)
    assert(choices.length === 1 && choices[0].id, 'built-in output unavailable or ambiguous')
    pinnedId = choices[0].id
    assert((await rpc('setOutput', { key: pinnedId })) === pinnedId)
    assert((await rpc('audioDetails')).transport === '内置')
  }
  const tick = hours >= 0.52 && process.env.TEST_CACHE_INTERVAL === '1'
  let checkCache
  let previousAudio
  const report = async (phase) => {
    const s = (await rpc('state')).state
    // All four generated WAVs have equal durations. Compare the clock across
    // automatic track boundaries, without recording any path, title or track ID.
    const sampled = Math.round(performance.now() - started)
    const playback = {}
    if (hours && (phase === 'settled' || phase === 'background')) {
      const index = keys.indexOf(s.track?.key)
      assert(index >= 0 && Number.isFinite(s.position))
      const length = Math.round(s.duration * 1000)
      assert.equal(length, 23000, 'unexpected test WAV duration')
      const position = Math.round(s.position * 1000)
      const cycle = keys.length * length
      const at = index * length + position
      Object.assign(playback, {
        index,
        positionMs: position,
        playing: !!s.playing,
        silent: s.volume === 0,
      })
      if (pinBuiltin)
        playback.builtin =
          s.device === pinnedId &&
          !s.exclusive &&
          !s.active &&
          (await rpc('audioDetails')).transport === '内置'
      if (previousAudio) {
        const elapsed = sampled - previousAudio.sampled
        const offset = at - previousAudio.at - elapsed
        // A queue wrap near a sample boundary is still continuous.
        playback.timelineErrorMs = offset - Math.round(offset / cycle) * cycle
      }
      previousAudio = { sampled, at }
    }
    if (phase === 'background') {
      const view = await rpc('metrics')
      playback.requestedHz = [view.linkTarget, view.miniTarget, view.captionTarget]
      assert.deepEqual(playback.requestedHz, [0, 0, 0], 'display request survived window hide')
    }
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
        elapsedMs: sampled,
        ...playback,
        ...metrics,
        coreMiB: core ? Math.round(+core[1] / 1024) : null,
        ...ui,
      }),
    )
    assert(ui.rows <= 53 && ui.layers <= 8)
    if (pinBuiltin && phase !== 'fixture-ready') {
      assert(s.device === pinnedId && !s.exclusive && !s.active, 'selected output lost')
      if ('builtin' in playback) assert(playback.builtin, 'built-in route no longer selected')
    }
    assert(s.playing && s.volume === 0)
    if ('timelineErrorMs' in playback)
      assert(Math.abs(playback.timelineErrorMs) < 2000, 'playback drift reached two seconds')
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
    if (tick) {
      // Seed disposable files after startup cleanup. Poll with fs only because
      // requesting the in-app cache status would itself trigger a cleanup.
      const home = await app.evaluate(({ app }) => app.getPath('userData'))
      assert.equal(home, path.resolve(folder, '../profile'))
      const dir = path.join(home, 'Library', 'Lyrics')
      fs.mkdirSync(dir, { recursive: true })
      const status = await rpc('maintenance', { action: 'limits', values: { lyrics: 16 } })
      assert.equal(status.limits.lyrics, 16)
      const files = Array.from({ length: 7 }, (_, i) => path.join(dir, 'AB1000000000000' + i + '.json'))
      for (const [i, f] of files.entries()) {
        const content = JSON.stringify({ Manual: i === 0, Lines: [] })
        fs.writeFileSync(f, content.padEnd(i ? 3 * 1024 * 1024 : 1024), { flag: 'wx' })
        fs.utimesSync(f, 1600000000 + i, 1600000000 + i)
      }
      checkCache = () => files.map((f) => fs.existsSync(f))
      assert(checkCache().every(Boolean))
      console.log('Cache seeded, 18 MiB automatic and one manual file, 16 MiB limit')
    }
    const begin = Date.now(),
      until = begin + hours * 3600000
    let last,
      previous = begin,
      cacheChecked = false
    const expected = [true, false, true, true, true, true, true]
    while (Date.now() < until) {
      await wait(Math.min(60000, until - Date.now()))
      const current = Date.now()
      assert(current >= previous && current - previous < 90000, 'background sample gap, possible sleep')
      previous = current
      assert.equal(await w.evaluate(() => document.documentElement.dataset.render), 'idle')
      const s = await report('background')
      const point = s.track.key + '@' + s.position
      assert.notEqual(last, point, 'clock stalled')
      last = point
      if (checkCache && current - begin >= 31 * 60000) {
        assert.deepEqual(checkCache(), expected)
        if (!cacheChecked)
          console.log('PASS scheduled cleanup removed the oldest automatic entry and retained manual lyrics')
        cacheChecked = true
      }
    }
    if (checkCache) assert(cacheChecked, 'no sample after scheduled maintenance')
  }
  console.log('PASS', { changes, reversals, hours })
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
