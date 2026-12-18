const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path')
const fixture = require('./playback-fixture.cjs')
fixture(
  async ({ rpc, wait, keys }) => {
    const { songs } = await rpc('local')
    assert.equal(songs[0].album, 'Test Album')
    await rpc('crossfade', { value: 12 })
    await rpc('seek', { value: 20.7 })
    await wait(750)
    assert(!(await rpc('audioDetails')).fade.active)
    assert.equal((await rpc('state')).state.track.key, keys[0])
    await wait(2100)
    assert.equal((await rpc('state')).state.track.key, keys[1])
    console.log('PASS album remains gapless')
  },
  (folder) => {
    for (const name of fs.readdirSync(folder).filter((n) => n.endsWith('.wav'))) {
      const file = path.join(folder, name)
      const bytes = Buffer.concat([
        fs.readFileSync(file),
        Buffer.from('LIST\x18\0\0\0INFOIPRD\x0c\0\0\0Test Album\0\0'),
      ])
      bytes.writeUInt32LE(bytes.length - 8, 4)
      fs.writeFileSync(file, bytes)
    }
  },
).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
