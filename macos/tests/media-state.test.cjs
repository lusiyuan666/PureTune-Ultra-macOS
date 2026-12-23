const test = require('node:test')
const assert = require('node:assert/strict')
const { mediaState } = require('../app/media-state.cjs')

test('system playback suppresses transient starts, never postpones pause or clear', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const updates = []
  const state = { track: 'a', playing: true }
  const system = mediaState(() => updates.push({ ...state }))
  system.update(state)
  t.mock.timers.tick(25)
  state.playing = false
  system.update(state)
  assert.deepEqual(updates, [{ track: 'a', playing: false }])
  state.playing = true
  system.update(state)
  t.mock.timers.tick(70)
  state.track = null
  state.playing = false
  system.update(state)
  t.mock.timers.tick(500)
  assert.deepEqual(updates, [
    { track: 'a', playing: false },
    { track: null, playing: false },
  ])
})

test('bounded system start takes current track, clock and cover, releases pending work on quit', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const updates = []
  const state = { track: 'a', playing: true, position: 0 }
  const system = mediaState(() => updates.push({ ...state }))
  system.update(state)
  t.mock.timers.tick(40)
  Object.assign(state, { track: 'b', art: 'cover' })
  system.update(state)
  state.position = 0.04
  t.mock.timers.tick(39)
  assert.deepEqual(updates, [])
  t.mock.timers.tick(1)
  assert.deepEqual(updates, [{ track: 'b', playing: true, art: 'cover', position: 0.04 }])
  state.position = 50
  system.update(state)
  assert.equal(updates[1].position, 50)
  state.playing = false
  system.update(state)
  assert.equal(updates[2].playing, false)
  state.playing = true
  system.update(state)
  system.cancel()
  t.mock.timers.tick(160)
  assert.equal(updates.length, 3)
})

test('system artwork and timeline follow active display, foreground preference and power policy', () => {
  const { deferSystemDetails } = require('../app/media-state.cjs')
  const defaults = { enabled: true, visible: true, focused: true, fast: true, cap: 0, hz: 120 }
  for (const hz of [119.88, 120, 144, 165, 240, 540, 600]) assert(deferSystemDetails({ ...defaults, hz }))
  for (const opt of [
    { visible: false },
    { enabled: false },
    { focused: false },
    { fast: false },
    { low: true },
    { reduced: true },
    { hz: 60 },
    { hz: 90 },
    { cap: 60 },
    { cap: 90 },
  ])
    assert(!deferSystemDetails({ ...defaults, ...opt }))
  assert(deferSystemDetails({ ...defaults, cap: 120 }))
  for (const cap of [0, 30, 60, 90, 120]) {
    const pending = { ...defaults, cap, pending: true }
    assert(deferSystemDetails(pending))
    for (const key of ['enabled', 'visible', 'focused'])
      assert(!deferSystemDetails({ ...pending, [key]: false }))
  }
})

test('short focus changes do not start the timeline while a player is still visible', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let focused = true,
    visible = true
  const received = []
  const system = mediaState(
    (art, pending) => received.push([art, pending]),
    (_, switching) => visible && (focused || switching),
  )
  const song = (key, position) => ({ track: { key }, playing: true, position })
  system.update(song('a', 0), 'A')
  t.mock.timers.tick(80)
  focused = false
  system.blur()
  t.mock.timers.tick(130)
  system.update(song('a', 3), 'A')
  system.flushDeferred()
  focused = true
  t.mock.timers.tick(300)
  assert.deepEqual(received, [
    [null, true],
    [null, true],
  ])
  focused = false
  system.blur()
  t.mock.timers.tick(250)
  system.update(song('b', 0), 'B')
  assert.deepEqual(received.at(-1), [null, true])
  t.mock.timers.tick(110)
  assert.deepEqual(received.at(-1), ['B', false])
  assert.equal(received.length, 4)
  focused = true
  system.update(song('c', 0), 'C')
  system.blur()
  focused = false
  visible = false
  system.flushDeferred()
  assert.deepEqual(received.at(-1), ['C', false])
  visible = focused = true
  system.update(song('d', 0), 'D')
  system.blur()
  system.cancel()
  focused = false
  t.mock.timers.tick(1000)
  assert.deepEqual(received.at(-1), [null, true])
  assert.equal(received.length, 7)
})

test('deferred system covers never replace a newer track or erase an already published cover', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const updates = []
  let focused = true
  const system = mediaState(
    (art) => updates.push(art),
    () => focused,
  )
  const track = (key) => ({ track: { key }, playing: true })
  system.update(track('a'), 'A')
  t.mock.timers.tick(80)
  system.flushDeferred()
  system.update(track('b'), 'B')
  focused = false
  system.flushDeferred()
  system.flushDeferred()
  focused = true
  system.update(track('b'), 'B')
  assert.deepEqual(updates, [null, null, 'B', 'B'])
  system.update(track('c'), 'C')
  system.update({ track: null, playing: false })
  focused = false
  system.flushDeferred()
  assert.deepEqual(updates, [null, null, 'B', 'B', null, null])
  focused = true
  system.update(track('d'), 'D')
  t.mock.timers.tick(80)
  system.cancel()
  focused = false
  system.flushDeferred()
  assert.equal(updates.length, 7)
})

test('decoder hand-off is bounded and an explicit pause or cancellation is immediate', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const updates = []
  const system = mediaState((art) => updates.push(art))
  const pending = { track: { key: 'b' }, playing: false, playWhenReady: true, resolving: true }
  system.update({ track: { key: 'a' }, playing: true }, 'A')
  t.mock.timers.tick(80)
  system.update(pending, null)
  t.mock.timers.tick(30)
  system.update({ ...pending, playing: true }, 'B')
  t.mock.timers.tick(140)
  assert.deepEqual(updates, ['A', 'B'])
  system.update(pending, 'slow')
  t.mock.timers.tick(100)
  system.update(pending, 'latest')
  t.mock.timers.tick(19)
  assert.equal(updates.length, 2)
  t.mock.timers.tick(1)
  assert.equal(updates.at(-1), 'latest')
  system.update({ ...pending, playWhenReady: false }, 'paused')
  assert.equal(updates.at(-1), 'paused')
  system.update(pending, null)
  t.mock.timers.tick(5)
  system.update({ ...pending, playWhenReady: false }, 'paused again')
  assert.equal(updates.at(-1), 'paused again')
  system.update(pending, 'discarded')
  system.update({ track: null, playing: false })
  t.mock.timers.tick(250)
  assert.deepEqual(updates, ['A', 'B', 'latest', 'paused', 'paused again', null])
})

test('native metadata omits unrelated playback details and coalesces duplicate clock messages', () => {
  const { nativePublisher } = require('../app/media-state.cjs')
  const sent = []
  let clock = 0
  const send = nativePublisher(
    (value) => sent.push(JSON.parse(value)),
    () => clock,
  )
  const song = { key: 'a', name: 'one', artists: 'singer', album: 'test', cover: 'local' }
  const state = {
    track: song,
    playing: true,
    position: 0,
    seekPending: false,
    duration: 12,
    preferences: {},
    route: 3,
  }
  send(state, null)
  send({ ...state, resolving: false }, null)
  send({ ...state, position: 0.056 }, null)
  assert.deepEqual(sent, [
    {
      track: { key: 'a', name: 'one', artists: 'singer', album: 'test' },
      playing: true,
      position: 0,
      duration: 12,
      seekPending: false,
      art: null,
    },
  ])
  clock = 4000
  send({ ...state, position: 4 }, null)
  assert.equal(sent.length, 1)
  send({ ...state, position: 0 }, null)
  assert.equal(sent.length, 2, 'a seek back to the initial timestamp is not a duplicate')
  send({ ...state, position: 0.12 }, null)
  send({ ...state, position: 0.09 }, null)
  assert.equal(sent.length, 3)
  send({ ...state, position: 0.09 }, 'image')
  send({ ...state, position: 0.09, seekPending: true }, 'image')
  send({ ...state, position: 0.1, seekPending: true }, 'image')
  send({ ...state, position: 0.1 }, 'image')
  send({ ...state, position: 0.1, track: { ...song, key: 'b' } }, 'image')
  send({ ...state, position: 0.1, track: { ...song, key: 'b', name: 'two' } }, 'image')
  send({ ...state, position: 0.1, track: { ...song, key: 'b', name: 'two' }, playing: false }, 'image')
  assert.equal(sent.length, 10)
  assert.equal(sent.at(-1).track.name, 'two')
  assert.equal(sent.at(-1).playing, false)
  send({ track: null }, null)
  assert.deepEqual(sent.at(-1), { track: null })
  send(state, null)
  assert.deepEqual(sent.at(-1), sent[0])
  // Ordinary clock drift may be coalesced, but an acknowledged jump must
  // publish a new anchor even if the user selected the predicted playhead.
  const start = sent.length
  const same = { ...state, seekRevision: 4, position: 1.056 }
  send(same, 'cover')
  clock += 944
  send({ ...same, position: 2 }, 'cover')
  assert.equal(sent.length, start + 1)
  const sought = { ...same, seekRevision: 5, position: 2 }
  send(sought, 'cover')
  send(sought, 'cover')
  assert.equal(sent.length, start + 2, 'publish a seek to the projected clock just once')
  assert.equal(sent.at(-1).position, 2)
  assert(!Object.hasOwn(sent.at(-1), 'seekRevision'), 'internal bookkeeping stays outside media metadata')
  send({ ...sought, seekRevision: 6, position: 1.97 }, 'cover')
  assert.equal(sent.at(-1).position, 1.97)
})

test('pending seeks freeze the native clock even if the decoder is waiting for bytes', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const updates = []
  const system = mediaState((art) => updates.push(art))
  system.update({ track: { key: 'a' }, playing: true }, 'A')
  t.mock.timers.tick(80)
  system.update(
    { track: { key: 'a' }, playing: false, resolving: true, playWhenReady: true, seekPending: true },
    'waiting',
  )
  assert.deepEqual(updates, ['A', 'waiting'])
  t.mock.timers.tick(200)
  assert.equal(updates.length, 2)
})

test('foreground timeline keeps the clock, seeks and pause even without a cover, then restores the latest duration', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { nativePublisher } = require('../app/media-state.cjs')
  const sent = []
  const send = nativePublisher(
    (value) => sent.push(JSON.parse(value)),
    () => 0,
  )
  const state = {
    track: { key: '1', name: 'one', artists: 'a', album: 'b' },
    playing: true,
    seekPending: false,
    duration: 23,
    position: 0.3,
  }
  let focused = true
  const system = mediaState(
    (art, pending) => send(state, art, pending),
    () => focused,
  )
  system.update(state, null)
  t.mock.timers.tick(80)
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0].track, state.track)
  assert.equal(sent[0].playing, true)
  assert.equal(sent[0].position, 0.3)
  assert(!('duration' in sent[0]))
  state.position = 8
  system.update(state, null)
  assert.equal(sent.at(-1).position, 8)
  assert(!('duration' in sent.at(-1)))
  state.playing = false
  system.update(state, null)
  assert.equal(sent.at(-1).playing, false)
  state.duration = 24
  system.update(state, null)
  system.flushDeferred()
  assert.equal(sent.length, 3, 'a hidden duration change must not disturb the clock')
  focused = false
  system.flushDeferred()
  system.flushDeferred()
  assert.equal(sent.length, 4)
  assert.deepEqual(sent[3], { ...state, art: null })
  focused = true
  state.position = 3
  system.update(state, 'late cover')
  assert.equal(sent.at(-1).duration, 24, 'keep an already published time on refocus')
  assert.equal(sent.at(-1).art, null)
  focused = false
  system.flushDeferred()
  assert.deepEqual(sent.at(-1), { ...state, art: 'late cover' })
})

test('superseded or cleared songs cannot publish a pending timeline', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const updates = []
  let focused = true
  const system = mediaState(
    (image, pending) => updates.push([image, pending]),
    () => focused,
  )
  const track = (key) => ({ track: { key }, playing: true })
  system.update(track('a'), 'a')
  t.mock.timers.tick(80)
  system.update(track('b'), null)
  focused = false
  system.flushDeferred()
  assert.deepEqual(updates, [
    [null, true],
    [null, true],
    [null, false],
  ])
  focused = true
  system.update(track('c'), 'c')
  system.update({ track: null, playing: false })
  focused = false
  system.flushDeferred()
  assert.deepEqual(updates.slice(3), [
    [null, true],
    [null, false],
  ])
  focused = true
  system.update(track('d'), null)
  t.mock.timers.tick(80)
  system.cancel()
  focused = false
  system.flushDeferred()
  assert.equal(updates.length, 6)
})

test('a visible high-refresh player in Extreme can release only the artwork after blur', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const sent = []
  let focused = true
  let protectDuration = true
  const clock = mediaState(
    (picture, pending) => sent.push([picture, pending]),
    (_, switching) => focused || switching,
    () => protectDuration,
  )
  const play = (key, picture) => clock.update({ track: { key }, playing: true }, picture)
  play('a', 'cover A')
  t.mock.timers.tick(80)
  assert.deepEqual(sent, [[null, true]])
  focused = false
  clock.blur()
  t.mock.timers.tick(350)
  assert.equal(sent.length, 1)
  t.mock.timers.tick(10)
  assert.deepEqual(sent.at(-1), ['cover A', true])
  clock.flushDeferred()
  assert.equal(sent.length, 2)
  focused = true
  play('a', 'cover A2')
  assert.deepEqual(sent.at(-1), ['cover A2', true])
  focused = false
  play('b', null)
  assert.deepEqual(sent.at(-1), [null, true])
  play('b', 'cover B')
  assert.deepEqual(sent.at(-1), ['cover B', true])
  protectDuration = false
  clock.flushDeferred()
  clock.flushDeferred()
  assert.equal(sent.length, 6)
  assert.deepEqual(sent.at(-1), ['cover B', false])
  protectDuration = true
  play('b', 'cover B')
  assert.deepEqual(sent.at(-1), ['cover B', false], 'do not remove an already published duration')
  play('c', null)
  clock.update({ track: null, playing: false }, null)
  protectDuration = false
  clock.flushDeferred()
  assert.deepEqual(sent.slice(-2), [
    [null, true],
    [null, false],
  ])
})

test('only fast profiles can hold the duration for a visible screen after focus leaves', () => {
  const { keepVisibleDuration } = require('../app/media-state.cjs')
  const opts = { enabled: true, profile: 'Extreme', fast: true, cap: 0, mainHz: 120, miniHz: 0 }
  assert(keepVisibleDuration(opts))
  const adaptive = { ...opts, profile: 'Adaptive', playing: true }
  assert(keepVisibleDuration(adaptive))
  assert(keepVisibleDuration({ ...adaptive, mainHz: 0, miniHz: 119.88 }))
  assert(!keepVisibleDuration({ ...adaptive, playing: false }))
  assert(keepVisibleDuration({ ...opts, mainHz: 0, miniHz: 119.88 }))
  assert(keepVisibleDuration({ ...opts, mainHz: 60, miniHz: 165, cap: 144 }))
  assert(keepVisibleDuration({ ...opts, mainHz: 240, miniHz: 60, cap: 120 }))
  for (const patch of [
    { mainHz: 0 },
    { mainHz: 60, miniHz: 90 },
    { cap: 90 },
    { cap: 30 },
    { fast: false },
    { profile: 'Adaptive' },
    { profile: 'Balanced' },
    { profile: 'Game' },
    { enabled: false },
    { reduced: true },
    { low: true },
  ])
    assert(!keepVisibleDuration({ ...opts, ...patch }))
  for (const patch of [
    { mainHz: 60 },
    { enabled: false },
    { fast: false },
    { low: true },
    { reduced: true },
    { cap: 90 },
    { profile: 'Game' },
    { profile: 'Balanced' },
  ])
    assert(!keepVisibleDuration({ ...adaptive, ...patch }))
})

test('Adaptive keeps visible playback smooth after blur and publishes time on pause without a cover', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { keepVisibleDuration, nativePublisher } = require('../app/media-state.cjs')
  const outputs = []
  let focused = true
  const snapshot = { track: { key: 'a' }, playing: true, duration: 23, position: 0 }
  const send = nativePublisher(
    (text) => outputs.push(JSON.parse(text)),
    () => 1,
  )
  const clock = mediaState(
    (art, pending) => send(snapshot, art, pending),
    (_, switching) => focused || switching,
    () =>
      keepVisibleDuration({
        enabled: true,
        profile: 'Adaptive',
        fast: true,
        mainHz: 120,
        playing: snapshot.playing,
      }),
  )
  clock.update(snapshot, null)
  t.mock.timers.tick(80)
  focused = false
  clock.blur()
  t.mock.timers.tick(400)
  assert.equal(outputs.length, 1)
  assert.equal(outputs[0].duration, undefined)
  snapshot.position = 3
  clock.update(snapshot, null)
  assert.equal(outputs.at(-1).position, 3)
  assert.equal(outputs.at(-1).duration, undefined)
  snapshot.playing = false
  clock.update(snapshot, null)
  assert.equal(outputs.at(-1).playing, false)
  assert.equal(outputs.at(-1).duration, 23)
  focused = true
  snapshot.playing = true
  clock.update(snapshot, 'cover A')
  t.mock.timers.tick(80)
  assert.equal(outputs.at(-1).playing, true)
  assert.equal(outputs.at(-1).duration, 23)
  assert.equal(outputs.at(-1).art, null)
  clock.cancel()
})
