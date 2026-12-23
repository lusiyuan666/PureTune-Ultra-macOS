const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { setTimeout: wait, setImmediate: turn } = require('node:timers/promises')
const { transitions, fit } = require('../app/window-state.cjs')
function fixture() {
  const win = new EventEmitter(),
    commands = [],
    events = []
  let full = false
  win.isDestroyed = () => false
  win.isFullScreen = () => full
  win.setFullScreen = (b) => commands.push(b)
  function finish(b) {
    full = b
    win.emit(b ? 'enter-full-screen' : 'leave-full-screen')
  }
  const api = transitions(
    win,
    (k, v) => events.push([k, v]),
    () => events.push(['hide']),
    35,
  )
  return { api, finish, events, commands }
}
test('a second click reverses an outstanding enter and close waits for native leave', async () => {
  const { api, finish, events, commands } = fixture()
  api.request()
  api.request()
  assert.deepEqual(commands, [true])
  finish(true)
  await turn()
  assert.deepEqual(commands, [true, false])
  api.close()
  assert.equal(events.length, 1)
  finish(false)
  assert.deepEqual(events, [['fullscreen', true], ['fullscreen', false], ['hide']])
})
test('Escape during a native enter or leave consumes one layer until the Space settles', async () => {
  const { api, finish, commands } = fixture()
  assert.equal(api.exitIfPresented(), false)
  api.request(true)
  assert.equal(api.exitIfPresented(), true)
  assert.deepEqual(commands, [true])
  finish(true)
  await turn()
  assert.deepEqual(commands, [true, false])
  assert.equal(api.exitIfPresented(), true)
  finish(false)
  assert.equal(api.exitIfPresented(), false)
  finish(true)
  assert.equal(api.exitIfPresented(), true)
  finish(false)
  assert.deepEqual(commands, [true, false, false])
})
test('external green button events are respected, reopening cancels pending hide', () => {
  const { api, finish, events, commands } = fixture()
  finish(true)
  api.close()
  api.reopen()
  finish(false)
  assert.deepEqual(commands, [false])
  assert.equal(events.length, 2)
})
test('lost Spaces acknowledgement reports failure, permits retry and never claims success', async () => {
  const { api, finish, events, commands } = fixture()
  api.request(true)
  await wait(65)
  assert.equal(events[0][0], 'notice')
  assert.deepEqual(events.at(-1), ['fullscreen', false])
  api.request(true)
  finish(true)
  assert.deepEqual(commands, [true, true])
})
test('placement uses work-area origin, negative coordinates and display bounds', () => {
  assert.deepEqual(
    fit({ x: 4120, y: 740, width: 820, height: 148 }, { x: -1540, y: 30, width: 1540, height: 730 }),
    { x: -820, y: 612, width: 820, height: 148 },
  )
  assert.deepEqual(
    fit({ x: -2100, y: -60, width: 820, height: 148 }, { x: 30, y: 24, width: 700, height: 700 }),
    { x: 30, y: 24, width: 700, height: 148 },
  )
})
