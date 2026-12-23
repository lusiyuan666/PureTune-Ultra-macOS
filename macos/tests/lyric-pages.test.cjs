const { test } = require('node:test')
const assert = require('node:assert/strict')
const pages = import('../app/lyric-pages.mjs')
const motion = import('../app/lyric-motion.js')

test('lazy words keep original offsets, absolute timing, credits, translations and cue boundaries', async () => {
  const { decodeLyrics, hasWords, untimed } = await pages
  const { cueTimes, lineAt, restWindow } = await motion
  const data = [
    [0, '词：甲', '', '', true],
    [0, 'A🌙夜', 'Evening', 'ye', false, 0, 1, 0, 350, 1, 2, 350, 450, 3, 1, 800, 190],
    [1000, '"<&> / 風', 'a\\b', '', false, 0, 1, 1000, 300],
    [8500, '月色', '', '', false],
  ]
  const rows = await decodeLyrics({
    pages: [JSON.stringify(data.slice(0, 2)), JSON.stringify(data.slice(2))],
  })
  assert.equal(rows[1].translation, 'Evening')
  assert.equal(rows[1].romanization, 'ye')
  assert.equal(rows[1].isCredit, false)
  assert.equal(rows[0].isCredit, true)
  assert.equal(rows[2].text, data[2][1])
  assert.equal(rows[2].translation, data[2][2])
  assert.deepEqual(rows[1].words[1], { offset: 1, length: 2, startMs: 350, durationMs: 450 })
  assert.deepEqual(restWindow(rows[2], rows[3]), { start: 1750, end: 8500 })
  for (const row of rows)
    Object.defineProperty(row, 'words', {
      get() {
        throw Error('eager word read')
      },
    })
  assert.deepEqual(rows.map(hasWords), [false, true, true, false])
  const cues = cueTimes(rows)
  assert.deepEqual([...cues], [-120, -120, 990, 8380])
  assert.equal(lineAt(rows, 100, cues), 1)
  assert.equal(lineAt(rows, 989, cues), 1)
  assert.equal(lineAt(rows, 990, cues), 2)
  const plain = rows.map(untimed)
  assert.equal(plain[1].translation, 'Evening')
  assert.equal(plain[1].words.length, 0)
  assert.equal(plain[1].isCredit, false)
  assert.equal(cueTimes(plain)[2], 880)
  assert.equal(cueTimes(rows)[2], 990)
})

test('stale pages never replace a later selection; empty and legacy responses are accepted', async () => {
  const { decodeLyrics } = await pages
  assert.equal(await decodeLyrics({ pages: ['bad'] }, () => false), null)
  await assert.rejects(decodeLyrics({ pages: ['[[0,"short"]]'] }), /歌词行/)
  assert.deepEqual(await decodeLyrics({ pages: [] }), [])
  const lines = [{ ms: 1, text: '原词', words: [] }]
  assert.equal(await decodeLyrics({ lines }), lines)
  const serialized = JSON.stringify(
    Array.from({ length: 256 }, (_, i) => [i * 500, '月亮', '', '', false, 0, 2, i * 500, 250]),
  )
  let calls = 0
  const replaced = await decodeLyrics({ pages: Array(1000).fill(serialized) }, () => ++calls === 1)
  assert.equal(replaced, null)
})

const { lyricReply } = require('../app/lyric-reply.cjs')
const packets = ['甲', '乙'].map((name, i) =>
  JSON.stringify([[200 * i, name, '译文', '', false, 0, 1, 200 * i, 170]]),
)

test('compact replies forward each page before the summary and preserve old clients', async () => {
  const forwarded = []
  const live = lyricReply((...pair) => forwarded.push(pair))
  const collected = lyricReply()
  packets.forEach((page, i) => {
    collected.append(i, page)
    live.append(i, page)
    assert.deepEqual(forwarded[i], [i, page])
  })
  const info = { source: 'local', timed: true, pageCount: 2 }
  const sheet = collected.finish(info)
  assert.deepEqual(sheet, { source: 'local', timed: true, pages: packets })
  assert.equal(live.finish(info), info)
  assert.throws(() => collected.append(2, packets[0]))
  assert.throws(() => live.finish(info))
  for (const old of [sheet, { lines: [] }]) assert.equal(lyricReply().finish(old), old)
  assert.deepEqual(lyricReply().finish({ pageCount: 0 }), { pages: [] })
  for (const [index, page] of [
    [1, packets[0]],
    [0, null],
    ['0', packets[0]],
  ]) {
    assert.throws(() => lyricReply().append(index, page), /顺序/)
  }
  const partial = lyricReply()
  partial.append(0, packets[0])
  assert.throws(() => partial.append(0, packets[0]), /顺序/)
  assert.throws(() => partial.finish({ pageCount: 2 }), /不完整/)
  assert.throws(() => lyricReply().finish({}), /不完整/)
})

test('the summary and final frame event may race, without changing published rows', async () => {
  const { lyricStream } = await pages
  for (const first of [0, 1, 2]) {
    const stream = lyricStream()
    for (let i = 0; i < first; i++) stream.append(i, packets[i])
    let done = false
    const pending = stream.finish(2).then((rows) => {
      done = true
      return rows
    })
    for (let i = first; i < 2; i++) {
      await Promise.resolve()
      assert.equal(done, false)
      stream.append(i, packets[i])
    }
    const rows = await pending
    stream.append(2, packets[0])
    stream.cancel()
    assert.deepEqual(
      rows.map((r) => r.text),
      ['甲', '乙'],
    )
    assert.equal(rows[1].wordEnd, 370)
    await assert.rejects(stream.finish(2))
  }
  assert.deepEqual(await lyricStream().finish(0), [])
})

test('an interrupted sheet releases its wait and ignores late words from the old song', async () => {
  const { lyricStream } = await pages
  const old = lyricStream(),
    next = lyricStream()
  old.append(0, packets[0])
  const pending = old.finish(2)
  old.cancel()
  next.append(0, packets[1])
  old.append(1, packets[1])
  assert.equal(await pending, null)
  const words = await next.finish(1)
  assert.deepEqual(
    words.map((r) => r.text),
    ['乙'],
  )
  const aborted = lyricStream()
  aborted.cancel()
  assert.equal(await aborted.finish(20), null)
})

test('lost, malformed, duplicate and out-of-order pages cannot publish partial lyrics', async (t) => {
  const { lyricStream } = await pages
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const missing = lyricStream()
  missing.append(0, packets[0])
  const timed = assert.rejects(missing.finish(2), /不完整/)
  t.mock.timers.tick(3001)
  await timed
  for (const size of [-1, 1.1, NaN, '1', null]) await assert.rejects(lyricStream().finish(size), /数量/)
  for (const [index, page] of [
    [0, packets[1]],
    [2, packets[1]],
    [1, '[]'],
    [1, 'null'],
    [1, '[[false]]'],
    [1, '{'],
    [1, JSON.stringify(Array(257).fill([0, '字', '', '', false]))],
  ]) {
    const stream = lyricStream()
    stream.append(0, packets[0])
    const result = stream.finish(2)
    stream.append(index, page)
    await assert.rejects(result)
  }
  const extra = lyricStream()
  extra.append(0, packets[0])
  await assert.rejects(extra.finish(0), /不完整/)
})
