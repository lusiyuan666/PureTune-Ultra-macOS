const test = require('node:test')
const assert = require('node:assert/strict')
const {
  FramePacer,
  frameBudget,
  frameRates,
  PlaybackClock,
  clockRunning,
} = require('../app/frame-cadence.mjs')

function run(screen, cap) {
  const pacer = new FramePacer()
  let n = 0
  for (let i = 0; i < screen * 12; ++i) {
    // Simulate timestamp jitter without changing the underlying screen rate.
    const stamp = (1000 * i) / screen + ((i % 3) - 1) * 0.11
    if (pacer.due(stamp, cap, screen)) n++
  }
  return n
}

test('native mode follows every display refresh, including rates above the presets', () => {
  for (const hz of [...frameRates.slice(1), 72, 100, 160, 175, 240, 500, 600]) {
    assert.equal(run(hz, 0), hz * 12)
    assert.equal(run(hz, hz), hz * 12)
  }
})

test('manual caps keep their phase on faster displays and reset after sleep or changes', () => {
  for (const hz of [60, 90, 120, 144, 165, 180, 240, 360, 540])
    for (const target of frameRates.slice(1))
      assert(Math.abs(run(hz, target) - Math.min(hz, target) * 12) <= 1, hz + ' Hz @ ' + target)
  const pacer = new FramePacer()
  assert(pacer.due(0, 60, 120))
  assert(!pacer.due(8, 60, 120))
  assert(pacer.due(9999, 60, 120))
  assert(!pacer.due(10007, 60, 120))
  assert(pacer.due(10009, 0, 120))
  assert(pacer.due(10012, 30, 120))
  assert(!pacer.due(10020, 30, 120))
})

test('respect manual, game, balanced and battery policies without a hidden 120 Hz ceiling', () => {
  for (const hz of frameRates) {
    assert.equal(frameBudget(hz, { fast: true }, false), hz)
    assert.equal(frameBudget(hz, { fast: false }, false), Math.min(hz || 60, 60))
    assert.equal(frameBudget(hz, { game: true }, false), 30)
    assert.equal(frameBudget(hz, { fast: true }, true), 30)
  }
  for (const input of [undefined, -1, NaN, '240', Infinity, 123]) assert.equal(frameBudget(input), 0)
})

test('interpolated progress tolerates PCM clock jitter, seeks, pause and missing updates', () => {
  const clock = new PlaybackClock()
  clock.sync(3, true, 0)
  let last = clock.read(0)
  for (let i = 1; i <= 540; i++) {
    const t = (1000 * i) / 540
    if (i % 108 === 0) clock.sync(3 + t / 1000 - 0.013, true, t)
    const value = clock.read(t)
    assert(value > last)
    last = value
  }
  assert(Math.abs(last - 4) < 0.02)
  assert(clock.read(20000) <= 5)
  clock.sync(1, true, 20500)
  assert.equal(clock.read(20500), 1)
  clock.sync(1.05, true, 20500, true)
  assert.equal(clock.read(20500), 1.05)
  clock.sync(1.5, false, 21000)
  assert.equal(clock.read(31000), 1.5)
})

test('edge dragging travels the same distance on 60–540 Hz displays, including integer scroll surfaces', () => {
  const { DragScrollClock } = require('../app/frame-cadence.mjs')
  for (const hz of [60, 90, 120, 144, 165, 240, 360, 540]) {
    const clock = new DragScrollClock()
    let y = 0
    for (let n = 0; n <= hz * 2; n++) y += clock.distance((n * 1000) / hz, 1)
    assert(Math.abs(y - 1080) <= 1)
    assert(Math.abs(clock.distance(5000, -1)) <= 22)
    assert.equal(clock.distance(5017, 0), 0)
    assert.equal(clock.distance(7000, 1), 0)
  }
})

test('identical audio samples do not keep re-starting a stalled progress bar', () => {
  const clock = new PlaybackClock()
  clock.sync(9, true, 0)
  clock.sync(9, true, 10)
  assert.equal(clock.read(15), 9.015)
  for (let t = 100; t <= 1000; t += 100) {
    clock.sync(9, true, t)
    assert.equal(clock.read(t + 85), 9)
  }
  clock.sync(9.05, true, 1100)
  assert(Math.abs(clock.read(1130) - 9.08) < 1e-8)
})

test('buffered targets stay fixed and resume at the same timestamp even at 600 Hz', () => {
  const clock = new PlaybackClock()
  const state = { playing: true, resolving: true, seekPending: false }
  assert(clockRunning(state), 'quality lookup keeps the previous audio running')
  state.seekPending = true
  for (const position of [3, 12.52, 4.67]) {
    clock.sync(position, clockRunning(state), 0, true)
    for (let i = 0; i <= 600; i++) {
      const now = (i * 1000) / 600
      if (i % 60 === 0) clock.sync(position, clockRunning(state), now)
      assert.equal(clock.read(now), position)
    }
  }
  state.seekPending = false
  state.resolving = false
  clock.sync(4.67, clockRunning(state), 1010)
  assert(clock.read(1010 + 1000 / 600) > 4.67)
  assert(!clockRunning({ ...state, playing: false }))
})

test('floating windows keep their cadence on fractional displays with jitter', () => {
  // The floating player can move to another display. Cover both an available
  // window frequency and the interval before AppKit identifies the new screen.
  for (const hz of [
    59.94, 60, 75, 89.91, 90, 119.88, 120, 120.05, 143.9, 144, 159.9, 164.9, 165, 175, 180, 199.9, 200,
    239.76, 240, 280, 299.85, 300, 360, 480, 539.46, 540, 600,
  ]) {
    let seed = 100
    const patterns = [[], [], []]
    const amplitude = Math.min(0.7, 210 / hz)
    for (let i = 0; i < hz * 30; i++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      const t = (1000 * i) / hz
      patterns[0].push(t + amplitude * Math.sin(i * 1.568))
      patterns[1].push(t + amplitude * (seed / 2147483648 - 1))
      patterns[2].push(t + amplitude * Math.sin(i / 146))
    }
    for (const stamps of patterns) {
      for (const target of frameRates.slice(1)) {
        const ticks = 1 + (target * (stamps.at(-1) - stamps[0])) / 1000
        const expected = Math.min(stamps.length, Math.round(ticks))
        for (const screen of [hz, 0]) {
          const pacer = new FramePacer()
          let actual = 0
          for (const stamp of stamps) if (pacer.due(stamp, target, screen)) actual++
          assert(
            Math.abs(actual - expected) <= 1,
            `${hz} Hz @ ${target} (${screen}): ${actual} vs ${expected}`,
          )
          if (screen > 0 && target >= screen) assert.equal(actual, stamps.length)
        }
      }
    }
  }
})

test('no duplicate paint, accumulated credit after a stall, or debt across a clock reset', () => {
  const pacer = new FramePacer()
  for (let i = 0; i < 500; i++) assert(pacer.due(i * 12, 120))
  assert(!pacer.due(499 * 12, 120))
  assert(pacer.due(8000, 120))
  assert(!pacer.due(8002, 120))
  assert(pacer.due(8008.4, 120))
  assert(pacer.due(0, 120))
  assert(!pacer.due(4, 120))
  pacer.reset()
  assert(pacer.due(4, 120))
})
