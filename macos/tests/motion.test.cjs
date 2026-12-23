const test = require('node:test')
const assert = require('node:assert/strict')
const motion = import('../app/lyric-motion.js')
test('Windows timing: adjacent motion, lag cap, tall rows, seek cap and short cues', async () => {
  const { step, focus, positionTolerance, bands } = await motion
  assert.equal(positionTolerance, 0.9)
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
  // Resetting a line timing adjustment can cross multiple cues while the
  // previous motion is still visible. Windows caps the new shift before
  // adding that motion, and caps the sum again.
  assert.equal(step(320, 600, false, 1000).shift(-90), 120)
  assert.equal(step(-320, 600, false, 1000).shift(90), -120)
  assert.equal(step(320, 600, true, 1000).shift(-90), 230)
  assert.equal(step(0, 600, false, 1000).delay(2), 42)
  // Math.Round(104.5) and Math.Round(70.5) in the WPF renderer.
  assert.equal(step(129, 600, true, 1000).duration, 574)
  assert.equal(step(-81, 440, true, 1000).duration, 540)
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
  assert.equal(c.read(50), 1050, 'new samples do not jump on the delivery frame')
  assert.equal(c.read(70), 1070.5)
  assert.equal(c.read(90), 1091, 'the same correction is complete after 40 ms')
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

test('lyric cue lead protects sustained final words and simultaneous credits favor vocals', async () => {
  const { cueTimes, lineAt, seekStep } = await motion
  const rows = [
    { ms: 0, words: [{ startMs: 0, durationMs: 1790 }] },
    { ms: 1800, words: [] },
    { ms: 1800, isCredit: true, words: [] },
    { ms: 3100, words: [] },
  ]
  const times = cueTimes(rows)
  assert.deepEqual([...times], [-120, 1790, 1790, 2980])
  assert.equal(lineAt(rows, 1789, times), 0)
  assert.equal(lineAt(rows, 1790, times), 1)
  assert.equal(lineAt(rows, 2980, times), 3)
  const old = [
    { top: -14, bottom: 50, index: 1 },
    { top: 50, bottom: 97, index: 2 },
  ]
  const next = [
    { top: -7, bottom: 37, index: 47 },
    { top: 37, bottom: 95, index: 48 },
  ]
  assert.deepEqual(seekStep(old, next, 48, 80, 700), { shift: 104, duration: 290, joined: true })
  assert.deepEqual(seekStep(next, old, 1, 80, 80), { shift: -104, duration: 150, joined: true })
  const small = seekStep(old, [{ top: 8, bottom: 55, index: 2 }], 2, 80, 700)
  assert.deepEqual(small, { shift: 42, duration: 242, joined: false })
})

test('late audio messages keep lyric and progress motion continuous at high refresh rates', async () => {
  const { WordClock } = await motion
  const { PlaybackClock } = await import('../app/frame-cadence.mjs')
  for (const hz of [120, 144, 165, 180, 240, 360, 480, 540, 600]) {
    for (const delay of [8, 16, 30]) {
      const word = new WordClock()
      const progress = new PlaybackClock()
      const step = 1000 / hz
      let sample = 0,
        lastWord = 0,
        lastPosition = 0
      // Replay a 24 Hz audio stream. Delay every ninth message; sample times
      // continue to move forward even when delivery is irregular.
      for (let frame = 0; frame <= 30 * hz; frame++) {
        const t = frame * step
        while (true) {
          const audio = (1000 * sample) / 24
          const delivery = audio + (sample % 9 === 5 ? delay : (sample % 3) * 1.4)
          if (delivery > t) break
          word.sync(10000 + audio, true, delivery)
          progress.sync(10 + audio / 1000, true, delivery)
          sample++
        }
        const lyric = word.read(t)
        const now = progress.read(t) * 1000
        if (frame > 0) {
          assert(lyric > lastWord && now > lastPosition, 'backward or frozen frame at ' + hz + ' Hz')
          assert(Math.abs(lyric - lastWord - step) < step / 4)
          assert(Math.abs(now - lastPosition - step) < step / 4)
        }
        assert(Math.abs(lyric - 10000 - t) < 12 && Math.abs(lyric - now) < 12)
        lastWord = lyric
        lastPosition = now
      }
      word.sync(39990, true, 30001, true)
      progress.sync(39.99, true, 30001, true)
      assert.equal(word.read(30001), 39990, 'short explicit reverse seeks bypass smoothing')
      assert.equal(progress.read(30001), 39.99)
    }
  }
})
