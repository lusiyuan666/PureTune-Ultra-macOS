const { _electron } = require('playwright')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const { once } = require('node:events')
const { randomUUID } = require('node:crypto')
const { setTimeout: sleep } = require('node:timers/promises')
const assert = require('node:assert/strict')
const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pt-restart-'))
const library = path.join(root, 'Library')
const music = require('./support.cjs').fixture(root)
const launch = async (nonce, play) => {
  const exe = process.env.PURETUNE_EXE
  const started = performance.now()
  const app = await _electron.launch({
    executablePath:
      exe ||
      process.env.ELECTRON ||
      path.resolve('.build/vendor/electron/Electron.app/Contents/MacOS/Electron'),
    args: [
      ...(exe ? [] : [path.resolve('.')]),
      '--user-data-dir=' + root,
      ...(nonce ? ['--pt-upgrade=' + nonce] : []),
    ],
  })
  const proc = app.process()
  let ready
  try {
    const w = await app.firstWindow()
    await w.locator('nav button').first().waitFor()
    ready = Math.round(performance.now() - started)
    await w.waitForTimeout(950)
    const state = await w.evaluate(async () => (await window.pure.invoke('state')).state)
    assert.equal(state.playing, play)
    assert.ok(state.position >= 4 && state.position < 10, 'position ' + state.position)
    assert.equal(state.volume, 0)
  } finally {
    const began = performance.now()
    await app.close()
    const quit = Math.round(performance.now() - began)
    console.log('upgrade timings', JSON.stringify({ ready, quit, code: proc.exitCode }))
    assert.equal(proc.exitCode, 0, 'clean shutdown after upgrade')
  }
}
async function prepare(mode) {
  const nonce = randomUUID()
  const child = spawn(process.env.CORE || '.build/core/PureTuneCore', ['--data-dir', library])
  const pending = new Map()
  let seq = 0
  createInterface({ input: child.stdout }).on('line', (line) => {
    const msg = JSON.parse(line)
    if (msg.id) pending.get(msg.id)(msg)
  })
  const rpc = (op, args = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq
      pending.set(id, (msg) => (msg.error ? reject(Error(msg.error)) : resolve(msg.data)))
      child.stdin.write(JSON.stringify({ op, id, args }) + '\n')
    })
  try {
    await rpc('volume', { value: 0 })
    await rpc('import', { keys: [music] })
    const keys = (await rpc('local')).songs.map((s) => s.key)
    await rpc('select', { key: keys[0], keys })
    await rpc('seek', { value: 4.5 })
    await sleep(220)
    if (mode === 'paused' || mode === 'fade') {
      await rpc('fade', { value: mode === 'fade' ? 1000 : 0 })
      await rpc('toggle')
    }
  } finally {
    const end = once(child, 'exit')
    child.stdin.end('upgrade ' + nonce + '\n')
    assert.equal((await end)[0], 0)
  }
  const saved = JSON.parse(fs.readFileSync(path.join(library, 'queue.json')))
  assert.equal(!!saved.upgrade, !['paused', 'fade'].includes(mode))
  return nonce
}
async function run() {
  fs.mkdirSync(path.join(root, 'Updates'), { recursive: true })
  const nonce = await prepare('playing')
  await launch(nonce, true)
  await launch(nonce, false)
  await launch(await prepare('paused'), false)
  await launch(await prepare('fade'), false)
  await prepare('playing')
  await launch('', false)
  await prepare('playing')
  await launch(randomUUID(), false)
  console.log(
    'PASS upgrade position, playback, single use, paused, fading, normal launch and mismatched receipt',
  )
}
run()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => fs.rmSync(root, { recursive: true, force: true }))
