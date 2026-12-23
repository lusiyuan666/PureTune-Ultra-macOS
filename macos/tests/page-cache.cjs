// All account data is synthetic. The installed copy and personal playlists stay untouched.
const assert = require('node:assert/strict')
const playback = require('./playback-fixture.cjs')

playback(async ({ app, w, rpc, click, wait }) => {
  w.setDefaultTimeout(7500)
  await rpc('toggle')
  await app.evaluate(({ ipcMain }) => {
    let mode = 'qq'
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    const item = (source, number) => ({
      source,
      key: source ? '1--' + number : '0-' + number,
      name: '曲目 ' + number,
      artists: '甲乙',
      artistList: [],
      album: '晚风',
      durationMs: 100000,
      fee: 0,
    })
    const calls = []
    ipcMain.removeHandler('invoke')
    ipcMain.handle('invoke', async (_, op, a = {}) => {
      const source = a.source
      if (op === 'events') return calls
      if (op === 'scenario') return (mode = a.text)
      calls.push({ op, source })
      switch (op) {
        case 'profile':
          return { logged: mode !== 'anon' && (mode !== 'qq' || source === 1) }
        case 'mine':
          return [
            {
              source,
              bound: true,
              edit: true,
              name: '远方',
              key: source + '/19',
              isMine: true,
              trackCount: 2,
            },
          ]
        case 'daily':
          return [item(source, 40)]
        case 'dailyChart':
          return [item(source, 18)]
        case 'pagePreview': {
          if (!a.key) return null
          if (mode === 'slow') await pause(650)
          return { blocked: true, updated: Date.now() - 60000, songs: [item(source, 20)] }
        }
        case 'openList':
          await pause(800)
          if (mode === 'offline') throw Error('网络离线')
          return { songs: [item(source, 20), item(source, 21)] }
        case 'state':
          return { state: {} }
        case 'new':
          return [item(source, 7)]
        default:
          return []
      }
    })
  })
  const mode = (text) => rpc('scenario', { text })
  const row = (key) => w.locator('#rows [data-track="' + key + '"]')
  const mine = () => w.locator('[data-act="card:0/19"]').first()
  await click('source:1')
  await w.locator('[data-act="card:1/19"]').first().waitFor()
  await click('nav:daily')
  await row('1--40').waitFor()
  await click('source:0')
  await w.locator('#hero h1').waitFor()
  await click('nav:daily')
  await w.locator('main [data-act=login]').waitFor()
  assert(!(await rpc('events')).some((r) => r.op === 'daily' && r.source === 0))
  await mode('anon')
  await click('source:1')
  await w.waitForFunction(() => document.querySelector('#hero h1')?.textContent === 'QQ 音乐热歌榜')
  await click('nav:daily')
  await row('1--18').waitFor()
  assert.match(await w.locator('main').innerText(), /热歌榜/)
  console.log('PASS QQ-only daily, separate NetEase login gate, labelled guest QQ hot chart')

  await mode('offline')
  await click('source:0')
  await mine().click()
  await row('0-20').waitFor()
  await w.locator('#previewStatus [data-act=reload]').waitFor()
  assert.equal(await row('0-20').getAttribute('draggable'), 'false')
  assert.equal(await w.locator('main [data-act=syncOrder]').count(), 0)
  await mode('online')
  await click('reload')
  await w.locator('#previewStatus').waitFor()
  await w.locator('#filter').fill('曲目 2')
  await row('0-21').waitFor()
  assert.equal(await w.locator('#filter').inputValue(), '曲目 2')
  assert.equal(await w.locator('#previewStatus').count(), 0)
  assert.equal(await w.locator('[data-act=syncOrder]:visible').count(), 1)
  await w.locator('#filter').fill('')
  assert.equal(await row('0-20').getAttribute('draggable'), 'true')

  await mode('slow')
  await click('nav:local')
  const count = async () => (await rpc('events')).filter((e) => e.op === 'openList').length
  const baseline = await count()
  await mine().click()
  await click('source:1')
  await w.locator('[data-act="card:1/19"]').first().waitFor()
  await wait(950)
  assert.equal(await count(), baseline)
  assert.equal(await row('0-20').count(), 0)
  assert.equal(await w.locator('#previewStatus').count(), 0)
  console.log(
    'PASS read-only preview, failed refresh, preserved filter, edit gate, account change during lookup',
  )
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
