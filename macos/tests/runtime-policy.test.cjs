const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const {
  Scenario,
  clean,
  programs,
  presentation,
  alignPresentation,
  storage,
  launchPolicy,
} = require('../app/runtime-policy.cjs')

test('align macOS presentation before launch, preserving explicit switches and field trials', () => {
  const feature = 'VSyncAlignedPresentation'
  function check(major, switches = {}) {
    const calls = []
    const commandLine = {
      hasSwitch: (key) => key in switches,
      getSwitchValue: (key) => switches[key] || '',
      appendSwitch(key, value) {
        calls.push([key, value])
        switches[key] = value
      },
    }
    alignPresentation(commandLine, major)
    alignPresentation(commandLine, major)
    return calls
  }
  assert.deepEqual(check(14), [['enable-features', feature]])
  const older = 'Example<Study,Other:k/v,' + feature + 'ForScrolling'
  assert.deepEqual(check(27, { 'enable-features': older }), [['enable-features', older + ',' + feature]])
  for (const key of ['enable-features', 'disable-features']) {
    for (const entry of [feature, feature + '<Trial', feature + ':key/value', '*' + feature]) {
      assert.deepEqual(check(14, { [key]: 'Example, ' + entry + ',Other' }), [])
    }
  }
  for (const key of ['disable-gpu', 'disable-gpu-vsync']) assert.deepEqual(check(14, { [key]: '' }), [])
  for (const major of [13, NaN]) assert.deepEqual(check(major), [])
})
test('automatic performance policy debounces foreground apps and respects the visible display', () => {
  const s = new Scenario(),
    prefs = clean({ programs: ['Game.app'] }),
    front = { pid: 142, program: 'gAme.app', fullscreen: true }
  const act = (now, options = {}, visible = false, other = front) =>
    s.evaluate({ ...prefs, ...options }, { visible }, other, now)
  assert.equal(act(0).game, false)
  assert.equal(act(1800).game, false)
  assert.equal(act(2700).game, true)
  assert.equal(act(3500, {}, true).game, false)
  assert.equal(act(3600, {}, true).hideCaption, true)
  assert.equal(act(3700, { hideGameCaptions: false, hideFullCaptions: false }, true).hideCaption, false)
  assert.equal(act(3710).game, false)
  assert.equal(act(6400, { restoreAfterGame: false }).held, true)
  assert.equal(act(6700, { restoreAfterGame: false }, true, null).game, true)
  assert.equal(act(6900, {}, true, null).game, false)
  assert.equal(act(7100, { profile: 'Extreme' }).saver, false)
  assert.equal(act(7700, { profile: 'Balanced' }).fast, false)
  assert.equal(act(8000, { profile: 'Game' }, true, null).game, true)
  assert.equal(act(8100, { detectFullscreen: false, programs: [] }).game, false)
  assert.equal(act(14700, { detectFullscreen: false, programs: [] }).detected, false)
  assert.equal(act(14800, { switchForGames: false }).game, false)
  assert.equal(act(17600, { switchForGames: false }).detected, true)
  assert.equal(act(17700, { switchForGames: false }).game, false)
  assert.equal(act(17800, {}, false, { ...front, pid: 62 }).game, false)
})
test('login options apply only to packaged login launches and never interfere with file activation or rollback', () => {
  const prefs = clean({}),
    ctx = { packaged: true, login: true }
  assert.deepEqual(launchPolicy(ctx, prefs), { hidden: true, resume: true })
  assert.deepEqual(launchPolicy(ctx, clean({ loginHidden: false })), { hidden: false, resume: true })
  for (const override of [
    { packaged: false },
    { login: false },
    { explicit: true },
    { openingFiles: true },
    { upgrade: true },
  ])
    assert.deepEqual(launchPolicy({ ...ctx, ...override }, prefs), { hidden: false, resume: false })
  assert.equal(presentation('auto', { scale: 2 }).native, false)
  assert.equal(presentation('auto', { scale: 1 }).native, true)
  assert.equal(presentation('vibrant', { scale: 2 }).native, true)
  assert.equal(presentation('standard', { scale: 1 }).native, false)
  for (const fallback of [{ displays: false }, { reduced: true }, { graphics: false }])
    assert.equal(presentation('vibrant', fallback).native, false)
})
test('performance preferences migrate once and store application names without paths', async (t) => {
  assert.deepEqual(programs([null, 'One.app', 'one.app', '/A/One.app', 'two.txt', 'test\napp.app']), [
    'One.app',
  ])
  assert.equal(programs(Array.from({ length: 70 }, (_, i) => i + '.app')).length, 64)
  const dir = mkdtempSync(join(tmpdir(), 'pt-options-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const s = storage(dir)
  assert.equal(s.migrate({ backgroundSaver: false }).profile, 'Extreme')
  await s.change(null, null, { key: 'profile', text: 'Balanced' })
  await s.change(
    null,
    { showOpenDialog: async () => ({ filePaths: ['/Applications/A.app', '/Secondary/a.app'] }) },
    { key: 'addProgram' },
  )
  assert.deepEqual(storage(dir).value.programs, ['A.app'])
  assert.equal(storage(dir).migrate({ deepSaver: true }).profile, 'Balanced')
  assert.deepEqual((await s.change(null, null, { key: 'removeProgram', text: 'A.app' })).programs, [])
  await assert.rejects(s.change(null, null, { key: 'profile', text: 'bad' }))
})
test('settings wheel keeps the same endpoint at all scales and resorbs a missed frame', async () => {
  const { PanelWheel, detents } = await import('../app/wheel-motion.js')
  assert.equal(detents({ deltaMode: 1, deltaY: -3 }), -1)
  assert.equal(detents({ deltaMode: 0, deltaY: 100, wheelDeltaY: -120 }), 1)
  assert.equal(detents({ deltaMode: 0, deltaY: 10.5, wheelDeltaY: -31 }), 0)
  assert.equal(detents({ deltaMode: 0, deltaY: 100, wheelDeltaY: -120, ctrlKey: true }), 0)
  for (const scale of [1, 1.25, 1.5, 2])
    for (const hz of [60, 90, 120, 144]) {
      const wheel = new PanelWheel(0, scale),
        step = 1000 / hz
      wheel.add(1, 0, 500, 0)
      let y = 0
      for (let frame = 0; frame * step < 310; frame++) {
        if (frame === 10) continue
        const old = y,
          oldClock = wheel.clock
        y = wheel.at(step * frame, step * frame, hz)
        assert.ok(y >= old && y <= 111)
        if (hz >= 90 && frame === 11) assert.ok(wheel.clock - oldClock <= 1.251 * step)
      }
      assert.equal(wheel.steps.length, 0)
      assert.equal(y, Math.round(110.4 * scale) / scale)
      wheel.add(4, y, 500, 400)
      const mid = wheel.at(509, 509, hz)
      wheel.add(-1, mid, 500, 509)
      assert.ok(wheel.at(530, 530, hz) < mid + 1)
      assert.equal(wheel.at(900, 900, hz), Math.round((mid - 110.4) * scale) / scale)
    }
})
