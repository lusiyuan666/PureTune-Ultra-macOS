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
    if (task.stream && Object.hasOwn(r, 'lyricPage')) {
      task.stream.push({ index: r.index, page: r.lyricPage })
      return
    }
    pending.delete(r.id)
    clearTimeout(task.timeout)
    if (r.error) task.reject(Error(r.error))
    else task.resolve(task.stream ? { summary: r.data, stream: task.stream } : r.data)
  })
  p.on('exit', (code) => {
    for (const task of pending.values()) task.reject(Error('Core exited with ' + code))
  })
  function call(op, args = {}) {
    return new Promise((resolve, reject) => {
      const n = ++id
      const stream = op === 'lyrics' && args.streamPages ? [] : null
      pending.set(n, { resolve, reject, stream, timeout: setTimeout(() => reject(Error('Timeout ' + op)), 25000) })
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
test('core sends lossless lyric backgrounds at their native sizes without transferring raw pixels', async (t) => {
  const { call } = await useCore(t)
  const color = (width, height) =>
    Buffer.alloc(width * height * 4, Buffer.from([24, 90, 190, 255])).toString('base64')
  const render = (source, keys) =>
    call('ambient', {
      key: color(112, 112),
      from: color(24, 24),
      text: color(240, 135),
      keys,
      source,
      to: 'Standard',
    })
  for (const [source, size, side] of [
    [0, 256, 576],
    [1, 256, 576],
    [2, 160, 512],
  ]) {
    const reply = await render(source, [color(size, size)])
    assert.equal(reply.image, undefined)
    assert.equal(Buffer.from(reply.surface, 'base64').length, 480 * 270 * 4)
    const png = Buffer.from(reply.scenePng, 'base64')
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    assert.equal(png.toString('ascii', 12, 16), 'IHDR')
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [side, side])
    assert.equal(png.subarray(-8, -4).toString(), 'IEND')
  }
  assert.equal((await render(0, [])).scenePng, null)
  assert.equal((await render(2, [color(16, 16)])).scenePng, null)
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
test('selecting a track never publishes the previous stream or a transient user pause under its key', async (t) => {
  const { call, keys, events } = await useCore(t)
  await call('fade', { value: 0 })
  assert(await call('select', { keys, key: keys[0] }))
  for (const [op, key, args] of [
    ['select', keys[1], { keys, key: keys[1] }],
    ['select', keys[2], { key: keys[2] }],
    ['next', keys[3], {}],
    ['previous', keys[2], {}],
  ]) {
    await call('seek', { value: 9 })
    events.length = 0
    assert(await call(op, args))
    const states = events.filter((e) => e.kind === 'state').map((e) => e.data)
    assert(states.length >= 2)
    assert.equal(states[0].track.key, key)
    assert.equal(states[0].playing, false, 'previous audio reported under a new song')
    assert(states[0].resolving && states[0].playWhenReady, 'decoder transition reported as a pause')
    assert(states.every((s) => s.track.key === key && s.position < 2 && s.playWhenReady))
    assert(states.at(-1).playing && !states.at(-1).resolving)
    assert.equal(events.filter((e) => e.kind === 'queue').length, args.keys ? 1 : 0)
  }
  events.length = 0
  await call('toggle')
  assert(events.some((e) => e.kind === 'state' && !e.data.playing && !e.data.playWhenReady))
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
  const afterDrop = (await call('state')).queue.map((t) => t.key)
  assert.equal(await call('append', { key: keys[3], keys: [keys[3]] }), -1)
  assert.deepEqual((await call('state')).queue.map((t) => t.key), afterDrop)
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
test('each local seek emits its target before a single confirmed state, even at the same position', async (t) => {
  const { call, keys, state, events, profile } = await useCore(t)
  await call('select', { keys, key: keys[0] })
  await call('fade', { value: 0 })
  const notices = () => events.filter(({ kind }) => kind === 'seekTarget' || kind === 'state')
  let revision = (await state()).seekRevision
  for (const playing of [true, false]) {
    if (!playing) await call('toggle')
    for (const value of [2, 2, 2.031, 1]) {
      events.length = 0
      assert.equal(await call('seek', { key: keys[1], value }), false)
      assert.deepEqual(notices(), [])
      assert.equal(await call('seek', { key: keys[0], value }), true)
      const result = notices()
      assert.deepEqual(
        result.map((e) => e.kind),
        ['seekTarget', 'state'],
      )
      assert.equal(result[0].data.value, value)
      const audio = result[1].data
      assert.equal(audio.seekRevision, ++revision)
      assert.equal(audio.playing, playing)
      assert(!audio.seekPending)
      assert(Math.abs(audio.position - value) < 0.15)
      const saved = JSON.parse(fs.readFileSync(path.join(profile, 'queue.json'), 'utf8'))
      assert(Math.abs(saved.position - value) < 0.15)
    }
  }
})

test('pause, fade cancellation, jump, resume, missing-file failure and recovery', async (t) => {
  const { call, folder, keys, state } = await useCore(t)
  await call('select', { keys, key: keys[0] })
  await call('toggle')
  await sleep(340)
  const before = (await state()).position
  await sleep(180)
  assert(Math.abs((await state()).position - before) < 0.06)
  const revision = (await state()).seekRevision
  assert(Number.isSafeInteger(revision))
  assert.equal(await call('seek', { key: keys[1], value: 9 }), false)
  assert.equal((await state()).seekRevision, revision)
  await call('seek', { value: 9 })
  assert.equal((await state()).seekRevision, revision + 1)
  await call('seek', { value: 9 })
  assert.equal((await state()).seekRevision, revision + 2)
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
    // Vary the phase relative to the 550 ms route monitor. A timer tick
    // during the HAL ownership transition must not pause shared playback.
    for (const hold of [15, 90, 220, 340, 480, 570, 780, 1700]) {
      await call('exclusive', { flag: true })
      await sleep(hold)
      await verify(true, 'acquire-' + hold)
      await call('exclusive', { flag: false })
      await sleep(560)
      await verify(false, 'release-' + hold)
      const after = await state()
      assert(after.playing && !after.exclusive, 'hog release must not look like unplugging headphones')
    }
  },
)

test('device playlists round-trip without mac-only fields and reject stale edits, previews and external writes',async t=>{
  const {call,profile,keys,base,folder}=await useCore(t)
  const name='乐'.repeat(38)+'👍🏾'+' tail'
  const create=await call('deviceEdit',{from:'create',text:name,keys:[keys[1],keys[2],keys[1]]})
  const key=create.key
  const edit=(from,a={})=>call('deviceEdit',{from,key,...a})
  assert.equal(create.added,2)
  const list=async()=>call('deviceOpen',{key})
  assert(!/[\uD800-\uDFFF]/u.test((await list()).list.name))
  await edit('rename',{text:'不上传的歌单'})
  const missingFile=path.join(folder,'02 云端.wav')
  fs.renameSync(missingFile,missingFile+'.missing')
  const stale=await list()
  assert.equal(stale.absent,1)
  assert.deepEqual(stale.missingKeys,[keys[1]])
  assert.equal(stale.songs.length,2)
  fs.renameSync(missingFile+'.missing',missingFile)
  assert.equal((await list()).absent,0)
  await edit('move',{keys:keys.slice(1,3),text:keys[1],value:1})
  assert.deepEqual((await list()).songs.map(t=>t.key),[keys[2],keys[1]])
  await assert.rejects(edit('move',{keys:keys.slice(1,3),text:keys[1],value:1}))
  const text=path.join(base,'copy.json')
  await call('deviceExport',{text})
  const raw=fs.readFileSync(text,'utf8')
  assert(!raw.includes(folder)&&!/CueFrame|CueEnd|ArtistList|pure-art/.test(raw))
  const preview=await call('devicePreview',{text})
  assert.equal(preview.duplicates,2)
  await edit('remove',{keys:[keys[1]]})
  await assert.rejects(call('deviceRestore',{key:preview.token,flag:true}))
  const second=await call('devicePreview',{text})
  assert.equal(second.added,1)
  const restored=await call('deviceRestore',{key:second.token,flag:true})
  assert.equal(restored.songs,2)
  const store=path.join(profile,'device-playlists.json')
  assert(fs.existsSync(store))
  const prior=fs.readFileSync(store)
  fs.writeFileSync(store,'{"Format":1,')
  await assert.rejects(edit('delete'))
  await assert.rejects(call('deviceLists'))
  assert.equal(fs.readFileSync(store,'utf8'),'{"Format":1,')
  fs.writeFileSync(store,prior)
  await call('deviceLists')
  fs.unlinkSync(store)
  await assert.rejects(edit('add',{keys:[keys[3]]}))
  assert(!fs.existsSync(store))
})
test('relink root previews are revocable and preserve playable IDs and original files',async t=>{
  const {call,folder,keys,base,state}=await useCore(t)
  const moved=path.join(base,'new-music')
  const list=(text='')=>call('libraryDetails',{text})
  fs.renameSync(folder,moved)
  assert.equal((await list('路径失效')).songs.length,4)
  const song=(await call('local')).songs.find(t=>t.key===keys[0])
  const file=path.join(moved,song.name+'.wav')
  assert(fs.existsSync(file))
  const preview=await call('planLocation',{key:keys[0],text:file})
  assert.equal(await call('applyLocation',{key:preview.token,flag:false}),0)
  await assert.rejects(call('applyLocation',{key:preview.token,flag:true}))
  const single=await call('planLocation',{key:keys[0],text:file})
  assert.equal(await call('applyLocation',{key:single.token,flag:true}),1)
  const missing=await list()
  assert.equal(missing.missing,3)
  const root=missing.roots.find(r=>r.name===path.basename(folder))
  const plan=await call('planLocation',{key:root.key,flag:true,text:moved})
  assert.equal(plan.count,3)
  assert.equal(await call('applyLocation',{key:plan.token,flag:true}),3)
  assert.equal((await list()).missing,0)
  assert.deepEqual((await list('.wav')).songs.map(t=>t.key),keys)
  assert(await call('select',{key:keys[1],keys}))
  assert((await state()).playing)
  assert.equal(fs.readdirSync(moved).filter(v=>v.endsWith('.wav')).length,4)
})
test('unverified accounts cannot initiate listening probes, snapshot transfer or original replay',async t=>{
  const {call,keys}=await useCore(t)
  const options=await call('mediaStatus')
  assert.equal(options.freeAccount,false)
  assert.equal(options.directReadRetry,false)
  assert.equal(options.songCacheLimitMb,2048)
  assert.equal(options.freeSnapshotLimitMb,10240)
  for(const op of ['listenCode','checkListening','originalReplay'])await assert.rejects(call(op,{key:keys[0]}))
  assert.equal((await call('state')).state.listenScope, 0)
  await assert.rejects(call('listenDetails',{ text:'open',key:keys[0],from:require('node:crypto').randomUUID() }))
  await assert.rejects(call('songFiles',{text:'snapshots'}))
  await assert.rejects(call('mediaOption',{key:'limit',value:128}))
  assert.equal((await call('mediaOption',{key:'limit',value:512})).songCacheLimitMb,512)
  assert.deepEqual(await call('offlineList'),[])
  await call('quality',{source:1,value:4})
  assert.equal((await call('state')).state.preferences[1],6)
  await call('quality',{source:1,value:9})
  assert.equal((await call('state')).state.preferences[1],9)
  assert.equal(await call('quality',{source:0,value:9}),false)
  assert.equal(await call('seek',{key:keys[1],value:12}),false)
})

test('one-run read retry survives other settings but never enters persistent options', async (t) => {
  const { call, profile } = await useCore(t)
  assert.equal((await call('mediaStatus')).retryForSession, false)
  assert.equal(await call('artRetryAllowed'), false)
  await call('mediaOption', { key: 'retryForSession', flag: true })
  assert.equal((await call('mediaStatus')).retryForSession, true)
  assert.equal(await call('artRetryAllowed'), true)
  await call('mediaOption', { key: 'limit', value: 512 })
  const stored = JSON.parse(fs.readFileSync(path.join(profile, 'media-options.json')))
  assert.equal(stored.DirectReadRetry, false)
  assert(!('RetryForSession' in stored))
  assert.equal(await call('artRetryAllowed'), true)
  await call('mediaOption', { key: 'retryForSession', flag: false })
  assert.equal(await call('artRetryAllowed'), false)
  await call('mediaOption', { key: 'retry', flag: true })
  assert.equal((await call('mediaOption', { key: 'retryForSession', flag: true })).retryForSession, false)
  assert.equal(await call('artRetryAllowed'), true)
  await call('mediaOption', { key: 'retry', flag: false })
  assert.equal(await call('artRetryAllowed'), false)
  assert.deepEqual(await call('daily', { source: 0 }), [])
  assert.deepEqual(await call('daily', { source: 1 }), [])
  assert.equal(await call('pagePreview', { source: 1 }), null)
})

test('macOS lyric pages round-trip the legacy sheet across page boundaries, LRC, QRC and YRC', async (t) => {
  const { call, folder, keys } = await useCore(t)
  const { decodeLyrics } = await import('../app/lyric-pages.mjs')
  const { cueTimes } = await import('../app/lyric-motion.js')
  const samples = [
    Array.from({ length: 533 }, (_, i) => {
      const ms = i * 250
      return `[${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}]序 ${i} 词🌙 'a b'`
    }).join('\n'),
    '[100,600]你(100,200) 好(300,400)',
    '[2000,1300](2000,400,0)夜 (2400,900,0)空',
  ]
  for (const [i, raw] of samples.entries()) {
    fs.writeFileSync(path.join(folder, ['01 暮色', '02 云端', '03 晨曦'][i] + '.lrc'), raw)
    for (const value of [1, 0]) {
      const q = { key: keys[i], value }
      const plain = await call('lyrics', q)
      const packed = await call('lyrics', { ...q, compact: true })
      assert.deepEqual(
        [packed.source, packed.timed, packed.originalTiming],
        [plain.source, plain.timed, plain.originalTiming],
      )
      assert.equal(packed.lines, undefined)
      if (!i) assert(packed.pages.length >= 3)
      const { summary, stream } = await call('lyrics', { ...q, compact: true, streamPages: true })
      assert.equal(summary.pageCount, packed.pages.length)
      assert(!Object.hasOwn(summary, 'pages'))
      const reply = require('../app/lyric-reply.cjs').lyricReply()
      for (const { index, page } of stream) {
        const group = JSON.parse(page)
        assert(group.length > 0 && group.length <= 256)
        reply.append(index, page)
      }
      assert.deepEqual(reply.finish(summary), packed)
      const decoded = await decodeLyrics(packed)
      assert.deepEqual(cueTimes(decoded), cueTimes(plain.lines))
      assert.deepEqual(
        decoded.map(({ ms, text, translation, romanization, isCredit, words }) => ({
          ms,
          text,
          translation,
          romanization,
          isCredit,
          words,
        })),
        plain.lines,
      )
    }
  }
})
