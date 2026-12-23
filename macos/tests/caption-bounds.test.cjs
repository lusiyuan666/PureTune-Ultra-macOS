const { test } = require('node:test')
const assert = require('node:assert/strict')
const { restoreCaption, sizeFor, resizeCaption, place } = require('../app/caption-bounds.cjs')

const area = { x: -1440, y: 26, width: 1440, height: 800 }
const start = { x: -1030, y: 300, width: 600, height: 300 }

test('caption layout migrates the old origin and validates independent dimensions', () => {
  const old = restoreCaption({ x: -460, y: 80, width: 820, height: 148 })
  assert.equal(old.x, -460)
  assert.equal(old.y, 80)
  assert.deepEqual(old.sizes.immersive, { width: 490, height: 240 })
  assert.deepEqual(old.sizes.classic, { width: 820, height: 148 })
  const invalid = restoreCaption({ x: Infinity, y: 0, sizes: { classic: { width: '99', height: 920 } } })
  assert(!('x' in invalid))
  assert.deepEqual(invalid.sizes.classic, { width: 820, height: 420 })
  assert.deepEqual(sizeFor('immersive', { width: 299, height: 1.1 }), { width: 300, height: 180 })
  assert.deepEqual(sizeFor('classic', { width: 1800, height: 55 }), { width: 1600, height: 104 })
})

test('caption changes style about its center and fits a disconnected display', () => {
  const classic = sizeFor('classic')
  const next = place(start, classic, area, true)
  assert.equal(next.x + next.width / 2, start.x + start.width / 2)
  assert.equal(next.y + next.height / 2, start.y + start.height / 2)
  const primary = { ...area, x: 0, width: 680 }
  assert.deepEqual(place(next, classic, primary, false), { x: 0, y: next.y, width: 680, height: 148 })
})

test('all eight caption grips hold the opposite edge and respect the work area', () => {
  for (const edge of ['n', 's', 'w', 'e', 'nw', 'ne', 'sw', 'se']) {
    const gesture = { edge, start, area, style: 'immersive' }
    for (const d of [-20000, -0.7, 0, 8.2, 10000]) {
      const box = resizeCaption(gesture, d, d)
      assert(box.x >= area.x && box.y >= area.y)
      assert(box.x + box.width <= area.x + area.width && box.y + box.height <= area.y + area.height)
      assert(box.width >= 300 && box.height >= 180)
      if (edge.includes('w')) assert.equal(box.x + box.width, start.x + start.width)
      else assert.equal(box.x, start.x)
      if (edge.includes('n')) assert.equal(box.y + box.height, start.y + start.height)
      else assert.equal(box.y, start.y)
      if (!/[ew]/.test(edge)) assert.equal(box.width, start.width)
      if (!/[ns]/.test(edge)) assert.equal(box.height, start.height)
    }
  }
  for (const [edge, dx] of [
    ['ns', 30],
    ['e', Infinity],
    ['s', NaN],
    ['n', null],
    ['', 0],
  ])
    assert.equal(resizeCaption({ edge, start, area, style: 'classic' }, dx, 0), undefined)
})
