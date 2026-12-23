const waitForResult = require('./wait-for-result.cjs')
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path')
const fixture = require('./playback-fixture.cjs')
fixture(async ({ app, rpc, wait, folder, w }) => {
  const cue = path.join(folder, '整轨.cue')
  const content =
    'PERFORMER "测试"\nTITLE "整轨"\nFILE "01 暮色.wav" WAVE\nTRACK 01 AUDIO\nTITLE "第一轨"\n INDEX 01 00:00:00\n TRACK 02 AUDIO\n TITLE "第二轨"\n INDEX 01 00:05:00\n TRACK 03 AUDIO\n TITLE "第三轨"\n INDEX 01 00:11:15'
  fs.writeFileSync(cue, content)
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
  }, cue)
  await w.locator('[data-act=cue]').click()
  await waitForResult(w, async () => (await window.pure.invoke('local')).songs.length === 7, null, {
    timeout: 4000,
  })
  const songs = (await rpc('local')).songs.filter((t) => t.cue)
  const keys = songs.map((t) => t.key)
  assert.equal(new Set(keys).size, 3)
  assert.deepEqual(
    songs.map((t) => t.durationMs),
    [5000, 6200, 11800],
  )
  assert.equal((await rpc('cue')).duplicateCount, 3)
  await rpc('select', { key: keys[0], keys })
  const now = async () => (await rpc('state')).state
  await wait(420)
  const first = await now()
  console.log(first.duration, first.position, first.playing)
  assert(first.playing && first.position > 0 && first.duration === 5)
  await rpc('seek', { value: 4.55 })
  await wait(960)
  const second = await now()
  console.log(second.duration, second.position, second.playing, second.track.name)
  assert.equal(second.track.key, keys[1])
  assert(second.position < 1.1 && second.position > 0 && Math.abs(second.duration - 6.2) < 0.01)
  await rpc('seek', { value: 2.4 })
  await wait(300)
  assert(Math.abs((await now()).position - 2.7) < 0.2)
  const lyric = await rpc('lyrics', { key: keys[1] })
  assert.deepEqual(
    lyric.lines.map((l) => Math.round(l.ms)),
    [1000, 4000],
  )
  await rpc('forget', { keys: [keys[0]] })
  assert.equal((await rpc('local')).songs.length, 6)
  fs.writeFileSync(cue, content.replace('01 暮色', '../其他'))
  await assert.rejects(rpc('cue'), /同一文件夹/)
  fs.writeFileSync(cue, content.replace('00:05:00', '00:19:00'))
  await assert.rejects(rpc('cue'), /顺序/)
  console.log('PASS CUE timing, seek, advance, order, duplicate, isolated removal and paths')
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
