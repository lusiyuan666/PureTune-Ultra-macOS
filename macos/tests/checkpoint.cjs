// Standalone reliability check using only a private core and generated silence.
// The simulated crash deliberately skips Dispose/Save. Never touch a live app.
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')
const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pt-checkpoint-'))
const dir = path.join(base, 'profile')
const fixture = require('./support.cjs').fixture(base)
let seq = 0,
  checkpoints = 0,
  ticks = 0
function start() {
  const proc = spawn(process.env.CORE || '.build/core/PureTuneCore', ['--data-dir', dir], {
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const pending = new Map()
  require('node:readline')
    .createInterface({ input: proc.stdout })
    .on('line', (line) => {
      const msg = JSON.parse(line)
      if (msg.kind === 'time') ticks++
      if (msg.kind === 'checkpoint') checkpoints++
      if (msg.id) pending.get(msg.id)?.(msg)
    })
  const rpc = (op, args = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq
      const timeout = setTimeout(() => reject(Error('timeout ' + op)), 5000)
      pending.set(id, (msg) => {
        pending.delete(id)
        clearTimeout(timeout)
        if (msg.error) reject(Error(msg.error))
        else resolve(msg.data)
      })
      proc.stdin.write(JSON.stringify({ id, op, args }) + '\n')
    })
  async function stop(crash = false) {
    if (proc.exitCode !== null || proc.signalCode) return
    const closed = once(proc, 'exit')
    if (crash) proc.kill('SIGKILL')
    else proc.stdin.end('quit\n')
    await closed
  }
  return { rpc, stop }
}
async function run() {
  const file = path.join(dir, 'progress.json')
  let test = start()
  try {
    const call = test.rpc
    await call('volume', { value: 0 })
    await call('import', { keys: [fixture] })
    const keys = (await call('local')).songs.map((t) => t.key)
    await call('spectrum', { value: -1, flag: false, saver: true })
    await call('select', { key: keys[0], keys })
    await wait(1500)
    const previous = checkpoints
    const startTicks = ticks
    for (let i = 1; i <= 6; i++) {
      await wait(5000)
      const state = (await call('state')).state
      assert(state.playing && state.volume === 0)
      if (i >= 5) assert.equal(state.track.key, keys[1])
    }
    assert.ok(checkpoints - previous >= 5)
    assert.equal(ticks, startTicks)
    const snapshot = JSON.parse(fs.readFileSync(file, 'utf8'))
    assert.equal(snapshot.Key, keys[1])
    assert.ok(snapshot.Seconds > 4 && snapshot.Seconds < 11)
    assert.ok((await call('backgroundTrim')) > 0)
    await call('spectrum', { value: -1, flag: false, saver: false })
    assert.equal(await call('backgroundTrim'), 0)
    await test.stop(true)
    test = start()
    const restored = (await test.rpc('state')).state
    assert.equal(restored.track.key, snapshot.Key)
    assert.equal(restored.playing, false)
    assert.ok(Math.abs(restored.position - snapshot.Seconds) < 0.1)
    console.log(
      'PASS gapless in background, no render ticks, trim toggle, crash checkpoint',
      restored.position.toFixed(2),
    )
  } finally {
    await test.stop()
  }
}
run()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => fs.rmSync(base, { recursive: true, force: true }))
