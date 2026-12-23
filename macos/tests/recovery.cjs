// Terminate only the silent test player's own child. The profile is disposable.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fixture = require('./playback-fixture.cjs')
const waitForResult = require('./wait-for-result.cjs')
fixture(async ({ app, w, rpc, wait, keys }) => {
  await w.evaluate(() => {
    window.restored = []
    window.pure.on((k, d) => {
      if (k === 'recovered') window.restored.push(d)
    })
  })
  const interrupt = async (n) => {
    const pid = app.process().pid
    const children = execFileSync('/bin/ps', ['-ax', '-o', 'ppid=,pid=,comm='], { encoding: 'utf8' })
      .trim()
      .split('\n')
    const match = children
      .map((s) => s.trim().split(/\s+/))
      .filter((a) => +a[0] === pid && a.at(-1).endsWith('/PureTuneCore'))
    assert.equal(match.length, 1)
    process.kill(+match[0][1], 'SIGKILL')
    await w.waitForFunction((n) => window.restored.length === n, n, { timeout: 12000 })
    const { state: s, queue } = await rpc('state')
    assert.equal(s.track.key, keys[0])
    assert.deepEqual(
      queue.map((t) => t.key),
      keys,
    )
    assert.equal(s.volume, 0)
    return s
  }
  await rpc('seek', { value: 6 })
  await waitForResult(w, async () => {
    const { state } = await window.pure.invoke('state')
    return state.playing && !state.resolving && state.position >= 6.35 && state.route > 0
  })
  const playing = (await rpc('state')).state
  let s = await interrupt(1)
  const detail = { resume: s.playing, before: playing.position, after: s.position, sameRoute: s.route === playing.route }
  console.log('recovery', JSON.stringify(detail))
  assert(s.playing && s.position >= 6 && s.position < 9 && detail.sameRoute)
  assert(Math.abs(s.position - playing.position) < 0.55)
  await rpc('toggle')
  await wait(550)
  const previous = (await rpc('state')).state.position
  s = await interrupt(2)
  console.log('paused recovery', JSON.stringify({ resume: s.playing, before: previous, after: s.position }))
  assert(!s.playing && Math.abs(s.position - previous) < 0.3)
  console.log('PASS core restart, same track and queue, playback checkpoint, mute and paused state')
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
