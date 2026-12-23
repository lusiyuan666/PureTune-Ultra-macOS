const assert = require('node:assert/strict')
const playback = require('./playback-fixture.cjs')
playback(async ({ app, w, rpc, click, wait }) => {
  w.setDefaultTimeout(8000)
  await rpc('toggle')
  const seed = {
    key: '0-142',
    source: 0,
    name: '天海之间',
    artists: '合唱组',
    artistList: [],
    album: '云端',
    durationMs: 120000,
    cover: '',
  }
  const cloud = { ...seed, cloud: true, heartKey: seed.key, key: '0-142-cloud-319-cafeface0123' }
  const device = {
    key: 'device/fixture',
    name: '沿途',
    bound: true,
    edit: true,
    source: 2,
    device: true,
    trackCount: 0,
  }
  await app.evaluate(
    ({ ipcMain }, { seed, cloud, device }) => {
      const log = [],
        sleep = (n) => new Promise((r) => setTimeout(r, n))
      let delayed = false,
        failed = false
      const list = (n) => ({
        source: n,
        edit: true,
        bound: true,
        key: n + '/21',
        name: '橙色唱片',
        isMine: true,
        trackCount: 4,
        totalTrackCount: 4,
      })
      const special = () => [
        seed,
        { ...seed, key: '0-143', name: '星际' },
        cloud,
        { ...seed, source: 1, key: '1--22', name: '回响' },
      ]
      ipcMain.removeHandler('invoke')
      ipcMain.handle('invoke', async (_, op, a = {}) => {
        if (op === 'events') return log
        log.push({ op, a })
        switch (op) {
          case 'profile':
            return { logged: true }
          case 'mine':
            return [list(a.source)]
          case 'likes':
            return [seed]
          case 'otherLikes':
            return []
          case 'discover':
          case 'new':
          case 'searchArtists':
            return []
          case 'daily':
            return special()
          case 'heart':
            await sleep(180)
            if (failed) throw Error('模拟网络中断')
            failed = true
            return a.flag
          case 'deviceLists':
            return [device]
          case 'deviceEdit':
            return { added: a.keys.length, duplicates: 0 }
          case 'destinations':
            return { logged: true, lists: [list(a.source)] }
          case 'edit':
            return {
              count: a.keys[0] === '0-143' ? 0 : 1,
              confirmed: a.keys[0] !== '0-143',
              skipped: a.keys[0] === '0-143' ? 1 : 0,
              message: '已处理',
            }
          case 'cloudPage': {
            if (a.key && a.key !== 'account/one') throw Error('云盘请求令牌已变化')
            const start = a.key ? 200 : 0,
              count = a.key ? 57 : 200
            await sleep(delayed ? 420 : 25)
            return {
              token: 'account/one',
              songs: Array.from({ length: count }, (_, i) =>
                i === 0 && !start
                  ? cloud
                  : {
                      ...cloud,
                      key: '0-' + (500 + i + start) + '-cloud-' + (1300 + i + start) + '-cafeface0123',
                      name: '云海 ' + (start + i + 1),
                      heartKey: '0-' + (500 + i + start),
                    },
              ),
              used: 2354000000,
              max: 10000000000,
              total: 257,
              more: !start,
            }
          }
          case 'delay':
            delayed = true
            return
          case 'cancelCloud':
          case 'spectrum':
          case 'reporting':
            return true
          case 'comments':
          case 'lyrics':
          case 'artwork':
            return null
          case 'cloudRecent':
            return { logged: true, fallback: true, synced: 1234567890000, songs: [seed] }
          case 'queue':
            return [seed]
          case 'search':
            return special()
          default:
            return []
        }
      })
    },
    { seed, cloud, device },
  )
  const calls = async (op) => (await rpc('events')).filter((c) => c.op === op)
  const action = (act) => w.locator('[data-act="' + act + '"]:visible').first()
  const row = (key) => w.locator('#rows [data-track="' + key + '"]')
  const heart = (key) => row(key).locator('[data-act^="heart:"]')
  await click('source:1')
  await action('card:1/21').waitFor()
  await click('source:0')
  await action('card:0/21').waitFor()
  await click('nav:cloud')
  await row(cloud.key).waitFor()
  await w.waitForFunction(() => document.querySelector('#cloudTools')?.textContent.includes('200 / 257'))
  assert(await heart(cloud.key).evaluate((b) => b.classList.contains('loved')))
  await click('to:' + cloud.key)
  await action('target:' + device.key).waitFor()
  assert.equal(await action('destSource:2').getAttribute('aria-pressed'), 'true')
  await click('destSource:0')
  assert.equal(await w.locator('#destOptions [data-act^="target:"]').count(), 0)
  assert.match(await w.locator('.dest-note').innerText(), /云盘原件/)
  await click('destSource:2')
  await action('target:' + device.key).click()
  assert.deepEqual((await calls('deviceEdit')).at(-1).a.keys, [cloud.key])
  await w.evaluate(() => {
    const box = document.querySelector('main')
    box.scrollTop = box.scrollHeight
  })
  await w.waitForFunction(() => document.querySelector('#cloudTools')?.textContent.includes('257 / 257'))
  assert(await w.evaluate(() => document.querySelector('main').scrollTop > 9000))
  await w.evaluate(() => {
    const box = document.querySelector('main')
    box.scrollTop = box.scrollHeight
  })
  await row('0-756-cloud-1556-cafeface0123').waitFor()
  assert.equal(await w.locator('#cloudMore').count(), 0)
  assert.equal(await w.locator('.headline small').first().textContent(), '257 首')
  assert.equal((await calls('cloudPage')).length, 2)
  await w.evaluate(() => (document.querySelector('main').scrollTop = 0))
  await wait(350)
  await w.screenshot({ path: '.build/screens/sync-cloud.png', scale: 'css' })
  await click('nav:daily')
  await row(seed.key).waitFor()
  await w.evaluate(async (seed) => {
    const { ctx, setState } = await import('./player.js')
    ctx.queue = [seed]
    setState({ ...ctx.state, track: seed, playing: false, position: 0, resolving: false })
  }, seed)
  await w.evaluate((key) => {
    const h = document.querySelector('#rows [data-act="heart:' + key + '"]')
    h.click()
    h.click()
  }, cloud.key)
  await w.waitForFunction(() =>
    [...document.querySelectorAll('#rows [data-act^="heart:0-142"]')].every(
      (b) => b.title === '我喜欢' && !b.classList.contains('loved'),
    ),
  )
  assert.equal((await calls('heart')).length, 1)
  assert.equal(await w.locator('#transport [data-act^="heart:"]').first().getAttribute('title'), '我喜欢')
  await click('heart:' + seed.key)
  await wait(320)
  assert.equal(await heart(cloud.key).getAttribute('title'), '我喜欢')
  assert.equal(await heart(seed.key).getAttribute('title'), '我喜欢')
  await click('batch')
  await click('checkAll')
  await action('to').click()
  await action('target:0/21').waitFor()
  assert.match(await w.locator('.dest-note').innerText(), /跳过云盘原件 1/)
  await click('target:0/21')
  await w.waitForFunction(() =>
    document.querySelector('#toast')?.textContent.includes('已同步 1 首 · 仅本机 1 首 · 跳过 2 首'),
  )
  assert.deepEqual(
    (await calls('edit')).map((r) => r.a.keys),
    [['1--22'], ['0-142'], ['0-143']],
  )
  await click('batch')
  await click('nav:recent')
  await action('recentTab:1').click()
  await w.waitForFunction(() => document.querySelector('main')?.textContent.includes('上次同步于'))
  await rpc('delay')
  await click('nav:cloud')
  await click('source:1')
  await action('card:1/21').waitFor()
  await wait(600)
  assert.equal(await w.locator('#cloudTools').count(), 0)
  assert((await calls('cancelCloud')).length >= 2)
  console.log(
    'PASS 257 records, virtual cloud paging, account switch, linked hearts, rejected write, mixed cloud/device/skip counts, recent fallback',
  )
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
