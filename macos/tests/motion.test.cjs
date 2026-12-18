const test = require('node:test')
const assert = require('node:assert/strict')
const motion = import('../app/lyric-motion.js')
test('Windows timing: adjacent motion, lag cap, tall rows, seek cap and short cues', async () => {
  const { step, focus, bands } = await motion
  assert.equal(focus, 0.43)
  assert.equal(bands.length, 8)
  const s = step(75, 800, true, 1000)
  assert.deepEqual([s.duration, s.delay(-1), s.delay(0), s.delay(1), s.delay(6)], [470, 0, 0, 21, 105])
  assert.equal(step(400, 720, true, 3000).duration, 620)
  assert.equal(step(400, 720, true, 3000).shift(40), 440)
  assert.equal(step(-280, 600, false, 1000).shift(-100), -210)
  assert.equal(step(-100, 600, true, 250).delay(-2), 16)
  assert.equal(step(88, 600, true, 250).duration, 185)
  assert.equal(step(88, 600, true, 110).duration, 150)
})
test('word sweep leads motion, crest lands on the end and a held word settles above baseline', async () => {
  const { syllable } = await motion
  for (const d of [25, 160, 425, 800, 3100]) {
    assert.equal(syllable(-1, d).ink, 0)
    assert.equal(syllable(Math.min(0.14 * d, 55), d).y, 0)
    assert.equal(syllable(d / 2, d).ink, 0.5)
    assert.equal(syllable(d, d).scale, 1.006)
    assert.equal(syllable(d, d).y, 1)
    assert(syllable(d + 110, d).y < 1 && syllable(d + 110, d).y > 0.44)
    assert.equal(syllable(d + 880, d).y, 0.44)
    assert.equal(syllable(d + 880, d).scale, 1)
  }
})
test('clock handles mixer jitter, stale samples, seek, pause and reverse position', async () => {
  const { WordClock } = await motion
  const c = new WordClock()
  c.sync(1000, true, 0)
  c.sync(1000, true, 8)
  assert.equal(c.read(25), 1025)
  c.sync(1054, true, 50)
  assert.equal(c.read(50), 1051)
  assert.equal(c.read(220), 1136)
  c.sync(1054, true, 225)
  assert.equal(c.read(355), 1054)
  c.sync(18000, true, 400)
  assert.equal(c.read(420), 18020)
  c.sync(700, false, 430)
  assert.equal(c.read(480), 700)
})
test('immersive spring, release, role cues and interludes', async () => {
  const { spring, heldNote, voice, restWindow } = await motion
  for (const speed of [-100, 0, 3, 100]) {
    const curve = spring(speed)
    assert.equal(curve[0], 0)
    assert.equal(curve.at(-1), 1)
    assert(curve.every((t) => t >= -0.05 && t < 1.06))
  }
  assert(heldNote(700, 1700).glow > heldNote(200, 200).glow)
  assert.equal(heldNote(3000, 1700).glow, 0)
  assert.equal(heldNote(3000, 1700).y, 0)
  assert.equal(voice('女：星河'), 'right')
  assert.equal(voice('【和声】晚风'), 'backing')
  assert.equal(voice('男孩的夏天'), '')
  assert.equal(restWindow({ ms: 0, words: [] }, { ms: 9500 }), null)
  assert.equal(restWindow({ ms: 0, words: [{ startMs: 0, durationMs: 7200 }] }, { ms: 8800 }), null)
  assert.deepEqual(restWindow(null, { ms: 5000 }), { start: 0, end: 5000 })
})
