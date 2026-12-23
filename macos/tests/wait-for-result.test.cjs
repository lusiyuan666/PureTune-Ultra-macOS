const test = require('node:test')
const assert = require('node:assert/strict')
const waitForResult = require('./wait-for-result.cjs')

test('the poller awaits an actual passing value and propagates a failed predicate', async () => {
  let calls = 0
  const page = { evaluate: (fn, arg) => fn(arg), waitForTimeout: async () => {} }
  await waitForResult(page, async (limit) => ++calls === limit, 3)
  assert.equal(calls, 3)
  await assert.rejects(
    waitForResult(page, async () => {
      throw Error('failure')
    }),
    /failure/,
  )
})

test('the poller times out when IPC never resolves', async () => {
  const page = { evaluate: () => new Promise(() => {}) }
  await assert.rejects(
    waitForResult(page, () => false, null, { timeout: 30 }),
    /Timed out/,
  )
})
