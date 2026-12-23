const assert = require('node:assert/strict')
const fixture = require('./playback-fixture.cjs')
fixture(async ({ app, w, rpc, click, wait, win }) => {
  w.setDefaultTimeout(6000)
  await rpc('toggle')
  await win.evaluate((win) => win.setSize(900, 590))
  const sample = {
    key: '0-100',
    text: '网易云音乐 · 已核实本曲可完整播放',
    confirmed: true,
    global: false,
    seconds: 3,
  }
  await app.evaluate(({ ipcMain }) => {
    const history = []
    ipcMain.removeHandler('invoke')
    ipcMain.handle('invoke', (_, op, args) => {
      if (op === 'events') return history
      history.push({ op, args })
      return op === 'heart' ? args.flag : true
    })
  })
  const grant = (data) => w.evaluate(async (data) => (await import('./media-ui.js')).showFree(data), data)
  const toggle = (source) =>
    w.evaluate(async (source) => {
      const { cfg } = await import('./player.js')
      cfg.source = source
      ;(await import('./media-ui.js')).refreshGrant()
    }, source)
  const notice = w.locator('#freeNotice')
  await grant(sample)
  assert.equal(await w.locator('#freeNotice time').textContent(), '00:03')
  await toggle(1)
  assert(await notice.isHidden())
  await wait(1150)
  await toggle(0)
  assert.equal(await w.locator('#freeNotice time').textContent(), '00:02')
  await wait(2100)
  assert(await notice.isHidden())
  await toggle(1)
  await grant({ ...sample, global: true, seconds: null })
  assert(await notice.isVisible())
  await click('originalReplay')
  await click('dismissFree')
  assert(await notice.isHidden())
  await toggle(0)
  assert(await notice.isHidden())
  await grant(null)
  await grant({ ...sample, prompt: true, confirmed: false, seconds: null, text: '检测到试听片段' })
  assert(await notice.locator('[data-act=listenQr]').isVisible())
  assert.equal(await notice.locator('[data-act=originalReplay]').count(), 0)
  await grant(null)
  await w.evaluate(async () => {
    const { ctx, remember, queue } = await import('./player.js')
    const credits = '超长歌手名和合唱成员'.repeat(140)
    ctx.profile = { logged: true }
    ctx.queue = remember([
      {
        key: '0-100',
        source: 0,
        fee: 1,
        name: '未央',
        artists: credits,
        artistList: [],
        album: '云际',
        durationMs: 150000,
        cover: '',
      },
    ])
    queue(true)
  })
  const q = w.locator('.qrow[data-track="0-100"]')
  await q.waitFor()
  assert.equal(await q.evaluate((r) => r.offsetHeight), 54)
  await q.locator('.qheart').click()
  await q.locator('.qheart.loved').waitFor()
  assert.equal(await q.locator('.qheart').getAttribute('title'), '取消喜欢')
  await w.locator('#drawer [data-act=cacheQueue]').click()
  const calls = await rpc('events')
  assert.equal(calls.filter((x) => x.op === 'originalReplay').length, 1)
  assert.deepEqual(calls.find((x) => x.op === 'songFiles').args, { text: 'all', key: '', keys: [] })
  assert(
    await w.evaluate(() =>
      [...document.querySelectorAll('#drawer header, .qrow')].every(
        (r) => r.scrollWidth <= r.clientWidth + 1,
      ),
    ),
  )
  console.log(
    'PASS account scope, verified countdown, source change, expiry, dismissal, original replay, queue heart, bulk cache and long credits',
  )
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
