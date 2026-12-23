// Real IPC and playback core, isolated local WAVs. Replace only confirmation
// sheets, to exercise both cancellation and explicit queue-only removal.
const run = require('./playback-fixture.cjs')
const assert = require('node:assert/strict')
run(async ({ w, win, rpc, app, keys, wait }) => {
  w.setDefaultTimeout(4600)
  await win.evaluate((win) => win.setSize(900, 590))
  const btn = (act, host = '') => w.locator(host + ' [data-act="' + act + '"]:visible').first()
  const click = (act, host) => btn(act, host).click()
  const group = async () => (await rpc('state')).queue.map((t) => t.key)
  const rows = w.locator('#rows .row')
  const expectQueue = async (expected) => {
    const until = performance.now() + 4600
    // Resolve the asynchronous RPC before testing each queue snapshot.
    while (performance.now() < until) {
      const actual = await group()
      if (actual.length === expected.length && actual.every((key, i) => key === expected[i])) return
      await wait(40)
    }
    assert.deepEqual(await group(), expected)
  }
  const confirm = async (yes) =>
    app.evaluate(({ dialog }, yes) => {
      dialog.showMessageBox = async (_, args) => {
        if (args.defaultId !== 0 || !args.detail.includes('原歌单') || !args.detail.includes('磁盘文件'))
          throw Error('missing safe default or scope')
        return { response: yes ? 1 : 0 }
      }
    }, yes)
  const fits = async (host) =>
    assert.deepEqual(
      await w
        .locator(host)
        .evaluate((el) =>
          [...el.querySelectorAll('header,.batch-tools')]
            .filter((h) => h.scrollWidth > h.clientWidth + 1)
            .map((h) => [h.className, h.scrollWidth, h.clientWidth]),
        ),
      [],
    )
  const selectAll = () => w.keyboard.press('Meta+a')
  await click('batch')
  assert(await btn('batchPlay').isDisabled())
  await rows.nth(3).click()
  await rows.nth(1).click({ modifiers: ['Shift'] })
  assert.equal(await w.locator('#rows .checked').count(), 3)
  await w.locator('#filter').fill('02')
  assert.equal(await w.locator('#rows .checked').count(), 1)
  await w.locator('#filter').fill('')
  assert.equal(await w.locator('#rows .checked').count(), 1)
  await rows.nth(0).click()
  await fits('#batch')
  const bar = await w.locator('#batch').boundingBox()
  const side = await w.locator('aside').first().boundingBox()
  assert(bar.x >= side.x + side.width && bar.x + bar.width < 900, 'batch must not cover account switches')
  await click('batchPlay')
  await expectQueue(keys.slice(0, 2))
  assert(await w.locator('#batch').isHidden())
  // Queue selection may not invoke play, like or drag while changing rows.
  await click('queue', '#player')
  await fits('#drawer')
  await click('queueBatch', '#drawer')
  await fits('#drawer')
  await selectAll()
  assert.equal(await w.locator('#drawer .checked').count(), 2)
  assert.equal(await w.locator('#drawer [draggable=true],#drawer .qheart').count(), 0)
  await w.keyboard.press('Escape')
  assert(await btn('clear', '#drawer').isVisible())
  assert.deepEqual(await group(), keys.slice(0, 2))
  await w.locator('#drawer .qrow').first().click({ button: 'right' })
  await click('insert:' + keys[0], '#popup')
  const search = w.locator('#insertFilter')
  assert(await search.evaluate((el) => document.activeElement === el))
  await search.fill('晨曦')
  assert.equal(await w.locator('#batchPicker .qrow').count(), 1)
  await click('pickMany')
  await selectAll()
  assert.equal(await w.locator('#batchPicker .checked').count(), 1)
  await search.fill('查无此曲')
  assert(await btn('pickAppend').isDisabled())
  assert.equal(await w.locator('#batchPicker .qrow').count(), 0)
  await search.fill('未知艺术家')
  await click('pickAll')
  await fits('#batchPicker')
  assert.equal(await w.locator('#batchPicker .checked').count(), 2)
  await click('pickAppend')
  await expectQueue([keys[0], keys[2], keys[3], keys[1]])
  await click('queueBatch', '#drawer')
  await click('queueCheck:' + keys[2])
  await confirm(false)
  await click('queueDrop')
  await wait(100)
  assert.equal(await w.locator('#drawer .checked').count(), 1)
  assert.equal((await group()).length, 4)
  await confirm(true)
  await click('queueDrop')
  await expectQueue([keys[0], keys[3], keys[1]])
  await click('insert', '#drawer')
  await click('insertSong:' + keys[2])
  await expectQueue([keys[0], keys[3], keys[1], keys[2]])
  await click('queue', '#drawer')
  await w.locator('#player .mini').click()
  await click('queue', '#transport')
  await wait(420)
  await fits('#lyricQueue')
  await click('queueBatch', '#lyricQueue')
  await fits('#lyricQueue')
  await click('queueCheck:' + keys[2], '#lyricQueue')
  await click('queueCheck:' + keys[3], '#lyricQueue')
  await click('queuePlay', '#lyricQueue')
  await expectQueue([keys[3], keys[2]])
  await w.waitForFunction(
    (key) => document.querySelector('#lyricQueue [data-track].current')?.dataset.track === key,
    keys[3],
  )
  assert.equal((await rpc('state')).state.track.key, keys[3])
  await click('queue', '#lyricQueue')
  await click('lyrics', '#lyricTools')
  await click('nav:queue')
  await click('batch')
  await rows.first().click()
  await click('batchDrop')
  await expectQueue([keys[2]])
  assert.equal((await rpc('local')).songs.length, 4)
  assert.equal((await rpc('state')).state.track.key, keys[2])
  console.log(
    'PASS range and filter, two drawers, queue-only removal, confirmation, play in order, insert one and many',
  )
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
