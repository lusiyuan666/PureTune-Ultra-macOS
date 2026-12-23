const test = require('node:test')
const assert = require('node:assert/strict')
const { applyProgress, sameRoute } = require('../app/playback-recovery.cjs')

test('ignore stale clock/checkpoint messages for other songs and invalid timestamps', () => {
  const state = { track: { key: 'A' }, position: 6.1 }
  for (const value of [
    { key: 'B', position: 0 },
    { position: 0 },
    null,
    { key: 'A', position: -1 },
    { key: 'A', position: NaN },
  ]) {
    assert.equal(applyProgress(state, value), false)
    assert.equal(state.position, 6.1)
  }
  assert(applyProgress(state, { key: 'A', position: 0 }))
  assert.equal(state.position, 0)
})

const saved = { track: { key: 'a' }, playing: true, device: '', route: 41 }
const init = { state: { ...saved, playing: false, route: 0 }, outputRoute: 41 }
const valid = () => true
const skipDelay = () => {}
test('restart waits for a temporarily missing output but refuses any actual route change', async () => {
  const run = async (ids, initial = 41) => {
    let index = 0
    const rpc = async () => ({ ...init, outputRoute: ids[index++] })
    return [await sameRoute(saved, { ...init, outputRoute: initial }, valid, rpc, skipDelay), index]
  }
  assert.deepEqual(await run([0, 0, 41], 0), [true, 3])
  assert.deepEqual(await run([0, 42, 41]), [false, 2])
  assert.deepEqual(await run([41], 42), [false, 0])
  assert.deepEqual(await run([0, 0, 0, 41]), [false, 3])
  assert.deepEqual(await run([41]), [true, 1])
})

test('pause intent, new controls, exclusive output and track changes all prevent replay', async () => {
  for (const value of [
    { playing: false },
    { resolving: true },
    { route: 0 },
    { exclusive: true },
    { device: 'changed' },
    { track: { key: 'b' } },
  ])
    assert.equal(await sameRoute({ ...saved, ...value }, init, valid, () => init, skipDelay), false)
  for (const value of [
    { playing: true },
    { resolving: true },
    { exclusive: true },
    { device: 'new' },
    { track: { key: 'b' } },
  ])
    assert.equal(
      await sameRoute(saved, init, valid, () => ({ ...init, state: { ...init.state, ...value } }), skipDelay),
      false,
    )
  let current = true
  const rpc = async () => ({ ...init, outputRoute: 0 })
  assert.equal(
    await sameRoute(
      saved,
      init,
      () => current,
      rpc,
      () => {
        current = false
      },
    ),
    false,
  )
  const device = 'usb'
  const check = (selected, devices) =>
    sameRoute(
      { ...saved, device },
      { ...init, state: { ...init.state, device } },
      valid,
      () => ({ selected, devices }),
      skipDelay,
    )
  assert.equal(await check(device, [{ id: device }]), true)
  assert.equal(await check(device, [{ id: 'other' }]), false)
  assert.equal(await check('', [{ id: device }]), false)
})
