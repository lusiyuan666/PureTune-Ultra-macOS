const { test } = require('node:test'),
  assert = require('node:assert/strict')
test('smart rules preserve live, different album, duration and unknown artists', async () => {
  const { selectSongs } = await import('../app/smart-rules.mjs')
  const a = { name: '岁月', artists: '歌手', album: '黄金年代', key: '1', source: 0, durationMs: 201000 }
  const b = { ...a, source: 2, key: '2', format: 'FLAC', plays: 3, lastPlayed: Date.now(), liked: true }
  const all = [
    a,
    b,
    { ...a, key: '3', name: '岁月 Live' },
    { ...a, key: '4', album: '其他' },
    { ...a, key: '5', durationMs: 224000 },
    { ...a, key: '6', artists: '未知艺术家' },
  ]
  assert.deepEqual(selectSongs(all, { mode: 'duplicates' }), [b, a])
  assert.deepEqual(selectSongs(all, { mode: 'best' }), [b, ...all.slice(2)])
  assert.deepEqual(
    selectSongs(all, {
      days: 1,
      plays: 2,
      artist: '歌',
      album: '黄金',
      lossless: true,
      source: '2',
      format: 'FLAC',
      min: 2,
      max: 4,
      liked: true,
    }),
    [b],
  )
  assert.equal(selectSongs(all, { plays: 4 }).length, 0)
  assert.equal(all.length, 6)
})
