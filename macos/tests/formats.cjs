// FFMPEG is a fixture generator only. Play the synthetic files with the app's shipping codecs.
const { spawn, execFileSync } = require('node:child_process')
const { once } = require('node:events')
const { createInterface } = require('node:readline')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  assert = require('node:assert/strict')
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function run() {
  const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pt-formats-'))
  const music = path.join(base, '音频'),
    profile = path.join(base, 'data')
  fs.mkdirSync(music)
  let core
  try {
    const encoders = { aac: 'aac', opus: 'libopus', wma: 'wmav2' }
    for (const [ext, codec] of Object.entries(encoders)) {
      execFileSync(process.env.FFMPEG || 'ffmpeg', [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'anullsrc=r=48000:cl=stereo',
        '-t',
        '5.5',
        '-metadata',
        'title=Quiet ' + ext,
        '-c:a',
        codec,
        path.join(music, '测试 ' + ext + '.' + ext),
      ])
    }
    fs.writeFileSync(path.join(music, '无效.wma'), Buffer.alloc(128))
    core = spawn(process.env.CORE || '.build/core/PureTuneCore', ['--data-dir', profile], {
      stdio: ['pipe', 'pipe', 'inherit'],
    })
    const pending = new Map()
    let n = 0
    createInterface({ input: core.stdout }).on('line', (line) => {
      const { id, data, error } = JSON.parse(line)
      if (!id) return
      pending.get(id)?.(data, error)
      pending.delete(id)
    })
    const call = (op, args = {}) =>
      new Promise((resolve, reject) => {
        const id = ++n
        const timeout = setTimeout(() => reject(Error('timeout ' + op)), 10000)
        pending.set(id, (data, error) => {
          clearTimeout(timeout)
          error ? reject(Error(error)) : resolve(data)
        })
        core.stdin.write(JSON.stringify({ id, op, args }) + '\n')
      })
    await call('volume', { value: 0 })
    console.log('import', await call('import', { keys: [music] }))
    const songs = (await call('local')).songs
    const failures = []
    for (const ext of Object.keys(encoders)) {
      const song = songs.find((s) => s.format === ext.toUpperCase() && s.name !== '无效')
      if (!song) {
        failures.push(ext + ' missing')
        continue
      }
      const key = song.key
      try {
        const played = await call('select', { key, keys: [key] })
        await wait(300)
        const { state } = await call('state')
        await call('seek', { key, value: 3 })
        await wait(220)
        const after = (await call('state')).state
        console.log(
          ext,
          JSON.stringify({
            tag: song.name,
            duration: song.durationMs,
            played,
            decoded: state.duration,
            position: state.position,
            seek: after.position,
          }),
        )
        if (!played || !state.playing || state.position <= 0 || Math.abs(after.position - 3.2) > 0.6)
          failures.push(ext)
      } catch (error) {
        failures.push(ext + ' ' + String(error))
      }
    }
    assert.deepEqual(failures, [])
    const wma = songs.find((s) => s.format === 'WMA'),
      opus = songs.find((s) => s.format === 'OPUS')
    const keys = [wma.key, opus.key]
    const previous = call('select', { key: wma.key, keys })
    const latest = call('select', { key: opus.key, keys })
    await Promise.all([previous.catch(() => false), latest])
    await wait(360)
    const current = (await call('state')).state
    assert(current.playing && current.track.key === opus.key)
    const temp = path.join(profile, 'Temp')
    assert(!fs.readdirSync(temp).some((n) => n.startsWith('ptwma-')))
    assert.equal(fs.readdirSync(music).length, 4)
    console.log('PASS interrupted WMA decoder, latest selection, no temporary audio left behind')
    console.log('PASS local AAC, Opus and WMA decode, early seek and advancing clock')
  } finally {
    if (core?.stdin.writable) {
      core.stdin.end('quit\n')
      await once(core, 'exit')
    }
    fs.rmSync(base, { recursive: true, force: true })
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
