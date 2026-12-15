const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os')
const { spawn, execFileSync } = require('node:child_process')
const { createInterface } = require('node:readline')
const { once } = require('node:events')
const { setTimeout: sleep } = require('node:timers/promises')
const { fixture } = require('./support.cjs')
const bin = process.env.CORE || '.build/core/PureTuneCore'
async function useCore(t) {
  const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pt-tests-'))
  const folder = fixture(base)
  const profile = path.join(base, 'state')
  const p = spawn(bin, ['--data-dir', profile], { stdio: ['pipe', 'pipe', 'inherit'] })
  const pending = new Map(),
    events = []
  let id = 0
  const read = createInterface({ input: p.stdout })
  read.on('line', (line) => {
    const r = JSON.parse(line)
    if (!r.id) {
      if (r.kind !== 'time') events.push(r)
      return
    }
    const task = pending.get(r.id)
    pending.delete(r.id)
    clearTimeout(task.timeout)
    if (r.error) task.reject(Error(r.error))
    else task.resolve(r.data)
  })
  p.on('exit', (code) => {
    for (const task of pending.values()) task.reject(Error('Core exited with ' + code))
  })
  function call(op, args = {}) {
    return new Promise((resolve, reject) => {
      const n = ++id
      pending.set(n, { resolve, reject, timeout: setTimeout(() => reject(Error('Timeout ' + op)), 25000) })
      p.stdin.write(JSON.stringify({ id: n, op, args }) + '\n')
    })
  }
  t.after(async () => {
    if (p.exitCode === null && !p.signalCode) {
      const complete = once(p, 'exit')
      p.stdin.end('quit\n')
      const bail = setTimeout(() => p.kill(), 4000)
      const [code] = await complete
      clearTimeout(bail)
      assert.equal(code, 0)
    }
    fs.rmSync(base, { recursive: true, force: true })
  })
  const state = async () => (await call('state')).state
  await call('volume', { value: 0 })
  const imp = await call('import', { keys: [folder] })
  assert.equal(imp.addedCount, 4)
  const keys = (await call('local')).songs.map((s) => s.key)
  return { call, folder, keys, state, events, profile, pid: p.pid, base }
}
test('index, deduplication, artwork, QRC/YRC, local likes and non-destructive removal', async (t) => {
  const { call, folder, keys } = await useCore(t)
  assert.equal((await call('import', { keys: [folder] })).duplicateCount, 4)
  assert.equal((await call('local', { value: 1 })).groups.length, 1)
  assert.equal((await call('local', { value: 2 })).groups.length, 1)
  assert.equal((await call('lyrics', { key: keys[0] })).lines.length, 6)
  assert.equal(Buffer.from(await call('art', { key: keys[0] }), 'base64')[0], 137)
  for (const [i, raw] of [
    '[100,600]你(100,200) 好(300,400)',
    '[2000,1300](2000,400,0)夜 (2400,900,0)空',
  ].entries()) {
    fs.writeFileSync(path.join(folder, ['01 暮色', '02 云端'][i] + '.lrc'), raw)
    const res = await call('lyrics', { key: keys[i] })
    assert.equal(res.lines[0].words[1].startMs, [300, 2400][i])
  }
  await call('heart', { key: keys[0], flag: true })
  assert.equal((await call('likes', { source: 2 })).length, 1)
  await call('forget', { keys: [keys[0]] })
  assert.equal((await call('local')).songs.length, 3)
  await call('forget', { flag: true })
  assert.equal((await call('local')).songs.length, 0)
  assert.equal(fs.readdirSync(folder).length, 9)
})
test('real Core Audio output, WAV, FLAC, AAC, ALAC and AIFF at zero volume', async (t) => {
  const { call, folder, state } = await useCore(t)
  const wav = path.join(folder, '01 暮色.wav')
  for (const [format, codec, name] of [
    ['flac', 'flac', '5.flac'],
    ['m4af', 'aac', '6.m4a'],
    ['m4af', 'alac', '7.m4a'],
    ['AIFF', 'BEI16', '8.aiff'],
  ])
    execFileSync('/usr/bin/afconvert', ['-f', format, '-d', codec, wav, path.join(folder, name)])
  assert.equal((await call('import', { keys: [folder] })).addedCount, 4)
  const { songs } = await call('local')
  for (const s of songs.slice(3)) {
    assert(await call('select', { key: s.key, keys: [s.key] }), s.name)
    await sleep(380)
    const res = await state()
    assert.equal(res.playing, true, s.name)
    assert(res.duration > 22 && res.position > 0.15, s.name)
    assert.match(res.output, /Core Audio/)
    await call('seek', { value: 8 })
    await sleep(210)
    assert((await state()).position >= 7.8)
  }
})
test('Core Audio routing, persisted preference, invalid selection and fallback to default', async (t) => {
  const { call, keys, state, profile } = await useCore(t)
  const { devices, selected } = await call('outputDevices')
  assert.equal(selected, '')
  assert(devices.length && devices.every((d) => d.name && /^[A-F0-9]{64}$/.test(d.id)))
  const device = devices[0].id
  await call('select', { key: keys[0], keys })
  await sleep(360)
  const before = await state()
  assert.equal(await call('setOutput', { key: device }), device)
  await sleep(280)
  const now = await state()
  assert(now.playing && now.track.key === before.track.key && now.position > before.position)
  assert.equal(JSON.parse(fs.readFileSync(path.join(profile, 'queue.json'))).device, device)
  await assert.rejects(call('setOutput', { key: 'F'.repeat(64) }), /断开/)
  assert.equal((await state()).device, device)
  assert((await state()).playing)
  if (process.env.CHECK_HOG && process.env.STRICT_HOG && devices.length === 1) {
    await call('exclusive', { flag: true })
    assert.equal((await state()).active, true)
    await call('exclusive', { flag: false })
  }
  await call('setOutput', { key: '' })
  assert((await state()).playing)
  assert.equal((await state()).device, '')
  console.log('PASS Core Audio device count', devices.length)
})
test('rapid replacement, shuffle, history, reorder, insert, removal and clear', async (t) => {
  const { call, keys, state, events } = await useCore(t)
  await call('select', { keys, key: keys[0] })
  const jobs = Array.from({ length: 32 }, (_, i) => call('select', { key: keys[i % 4] }))
  await Promise.all(jobs)
  await sleep(300)
  assert.equal((await state()).track.key, keys[3])
  assert((await state()).playing)
  await call('mode')
  await call('mode')
  const history = [keys[3]]
  for (let i = 0; i < 3; i++) {
    await call('next')
    history.push((await state()).track.key)
  }
  assert.equal(new Set(history).size, 4)
  await call('previous')
  assert.equal((await state()).track.key, history[2])
  await call('soon', { key: keys[3] })
  await call('next')
  assert.equal((await state()).track.key, keys[3])
  await call('move', { key: keys[3], value: 0 })
  assert.equal((await call('state')).queue[0].key, keys[3])
  await call('remove', { keys: [keys[3]] })
  assert.notEqual((await state()).track.key, keys[3])
  assert((await state()).playing)
  assert.equal(await call('append', { key: keys[0], keys: [keys[3], keys[3], keys[2]] }), 1)
  const pending = call('select', { key: keys[3] })
  await call('clear')
  await pending
  await sleep(300)
  assert.equal((await state()).track, null)
  assert(!(await state()).playing)
})
test('preload a different next track, then splice automatically at EOF', async (t) => {
  const { call, keys, state, profile } = await useCore(t)
  await call('select', { key: keys[0], keys })
  await call('seek', { value: 20 })
  await sleep(350)
  await call('soon', { key: keys[2] })
  await sleep(3080)
  assert.equal((await state()).track.key, keys[2])
  assert.match(fs.readFileSync(path.join(profile, 'logs/app.log'), 'utf8'), /Gapless mixtime spliced/)
})
test('pause, fade cancellation, jump, resume, missing-file failure and recovery', async (t) => {
  const { call, folder, keys, state } = await useCore(t)
  await call('select', { keys, key: keys[0] })
  await call('toggle')
  await sleep(340)
  const before = (await state()).position
  await sleep(180)
  assert(Math.abs((await state()).position - before) < 0.06)
  await call('seek', { value: 9 })
  await call('toggle')
  await sleep(460)
  assert((await state()).position > 9)
  for (let i = 0; i < 10; i++) await call('toggle')
  await sleep(400)
  assert((await state()).playing)
  fs.renameSync(path.join(folder, '02 云端.wav'), path.join(folder, 'offline.wav'))
  assert.equal(await call('select', { key: keys[1] }), false)
  assert(!(await state()).playing)
  assert(await call('select', { key: keys[2] }))
})
test(
  'exclusive request is confirmed by HAL or falls back without interrupting playback',
  { skip: !process.env.CHECK_HOG },
  async (t) => {
    const { call, keys, state, events } = await useCore(t)
    await call('exclusive', { flag: true })
    await call('select', { keys, key: keys[0] })
    await sleep(420)
    const result = await state()
    assert(result.playing)
    console.log(
      'Output notices',
      events.filter((e) => e.kind === 'notice'),
    )
    console.log('HAL confirmed exclusive:', result.active, result.output)
    await call('toggle')
    await sleep(550)
    assert(!(await state()).active)
    await call('toggle')
    await sleep(300)
    let resumed = await state()
    for (let i = 0; i < 24 && !resumed.playing; i++) {
      await sleep(250)
      resumed = await state()
    }
    console.log(
      'Resume result',
      resumed.output,
      events.filter((e) => e.kind === 'notice'),
    )
    assert(resumed.playing)
    console.log('HAL after resume:', resumed.active)
    await call('exclusive', { flag: false })
    assert(!(await state()).active)
    await sleep(200)
    assert((await state()).playing)
  },
)

test(
  'exclusive during playback, after pause and after switching tracks',
  { skip: !process.env.STRICT_HOG },
  async (t) => {
    const { call, keys, state, pid, base } = await useCore(t)
    const probe = path.join(base, 'ownership')
    execFileSync('clang', ['-framework', 'CoreAudio', 'tests/ownership.c', '-o', probe])
    const id = execFileSync(probe, { encoding: 'utf8' }).split(' ')[2]
    const owner = () => {
      return Number(execFileSync(probe, [id], { encoding: 'utf8' }).split(' ')[0])
    }
    async function verify(expected, label) {
      const s = await state()
      const owns = owner() === pid
      console.log(label, { requested: s.exclusive, active: s.active, owns, playing: s.playing })
      assert.equal(owns, expected, label)
      assert.equal(s.active, expected, label)
    }
    await call('select', { key: keys[0], keys })
    await sleep(350)
    await verify(false, 'shared')
    for (let i = 0; i < 3; i++) {
      await call('exclusive', { flag: true })
      await sleep(250)
      await verify(true, 'on')
      const before = (await state()).position
      await sleep(360)
      assert((await state()).position > before + 0.14)
      await call('toggle')
      await sleep(680)
      await verify(false, 'paused')
      assert((await state()).exclusive)
      await call('toggle')
      await sleep(560)
      await verify(true, 'resumed')
      await call('next')
      await sleep(1600)
      await verify(true, 'next')
      await call('exclusive', { flag: false })
      await sleep(240)
      await verify(false, 'off')
      assert((await state()).playing)
    }
  },
)
