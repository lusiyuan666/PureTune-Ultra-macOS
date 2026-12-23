const test = require('node:test')
const assert = require('node:assert/strict')
const { prefix } = require('../app/text-limits.mjs')

test('skin and font names and desktop lyrics keep complete graphemes at storage boundaries', () => {
  for (const limit of [30, 80, 500]) {
    for (const cluster of ['🎵', '🇨🇳', '🤝🏽', '👨‍👩‍👦', 'a\u0301']) {
      for (let left = 0; left < cluster.length; left++) {
        const base = '乐'.repeat(limit - left)
        assert.equal(prefix(base + cluster + '曲', limit), base)
      }
      const name = '乐'.repeat(limit - cluster.length) + cluster
      assert.equal(prefix(name, limit), name)
      assert.equal(prefix(name + '曲', limit), name)
    }
  }
})
