const assert = require('node:assert/strict')
const fixture = require('./playback-fixture.cjs')
fixture(async ({ app, w, rpc, wait, win }) => {
  w.setDefaultTimeout(6800)
  await rpc('toggle')
  await wait(420)
  await win.evaluate((win) => win.setSize(900, 590))
  const base = (await rpc('state')).state
  await app.evaluate(({ ipcMain }) => {
    const history = []
    ipcMain.removeHandler('invoke')
    ipcMain.handle('invoke', async (_, op, args = {}) => {
      if (op === 'events') return history
      if (op === 'lyrics') return { lines: [] }
      if (op === 'qualityDetails') return { key: args.key, vip: false }
      if (op === 'checkListening') {
        history.push(args.key)
        return true
      }
      if (op !== 'listenDetails') return null
      history.push(args.text)
      if (args.text === 'open') await new Promise((r) => setTimeout(r, 120))
      if (args.text === 'code')
        return 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/uoYAAAAASUVORK5CYII='
      if (['close', 'copy', 'leave', 'play'].includes(args.text)) return true
      const checked = history.includes('again') || history.includes('return')
      return {
        first: '仅可试听 · 00:30',
        last: checked ? '原曲可读 · 03:18' : null,
        note: '本曲原始录音，按当前账号核对。',
        canPlay: checked,
        canSchedule: !checked,
        armed: ['focus', 'later'].includes(args.text) ? args.text : '',
        seconds: 60,
      }
    })
  })
  const set = async (scope, source = 0, props = {}) => {
    const track = {
      ...base.track,
      key: source + '-72',
      source,
      name: '窗边的风',
      artists: '清晨合辑',
      durationMs: 198000,
      fee: 0,
      format: '',
      ...props,
    }
    await w.evaluate(
      async (state) => {
        const { cfg, setState } = await import('./player.js')
        cfg.source = 0
        setState(state)
      },
      {
        ...base,
        track,
        playing: false,
        listenScope: scope,
        preferences: [0, 0],
        qualityInfo: { source, quality: 0 },
      },
    )
  }
  const open = async () => {
    await w.locator('#player .quality').click()
    await w.locator('#qualityMenu:not([inert])').waitFor()
    await wait(260)
  }
  const menu = w.locator('#qualityMenu .listen-check')
  const panel = w.locator('#recordingCheck')
  const click = (name) => panel.locator('[data-probe="' + name + '"]').click()
  await set(0)
  await open()
  assert.equal(await menu.count(), 0)
  await w.keyboard.press('Escape')
  await set(2, 1)
  await open()
  assert.equal(await menu.count(), 0)
  await w.keyboard.press('Escape')
  await set(1)
  await w.locator('#player [data-act=addCurrent]').click()
  await w.locator('#popup .listen-check').click()
  assert.deepEqual(await rpc('events'), ['0-72'])
  await open()
  await menu.click({ modifiers: ['Shift'] })
  await panel.locator('#initialCheck').filter({ hasText: '试听' }).waitFor()
  assert(await panel.locator('[data-probe=play]').isHidden())
  const start = await panel.locator('header strong').boundingBox()
  const before = await panel.boundingBox()
  await w.mouse.move(start.x + 22, start.y + 8)
  await w.mouse.down()
  await w.mouse.move(start.x - 118, start.y + 43, { steps: 8 })
  await w.mouse.up()
  const moved = await panel.boundingBox()
  assert(moved.x < before.x - 115 && moved.y > before.y + 20)
  await click('later')
  await panel.locator('#checkStatus').filter({ hasText: '秒后复查' }).waitFor()
  await click('later')
  await click('focus')
  await w.evaluate(() => {
    window.dispatchEvent(new Event('blur'))
    window.dispatchEvent(new Event('focus'))
  })
  await panel.locator('#nextCheck').filter({ hasText: '原曲可读' }).waitFor()
  assert(await panel.locator('[data-probe=play]').isVisible())
  assert(await panel.locator('[data-probe=later]').isHidden())
  await click('copy')
  await panel.locator('#checkStatus').filter({ hasText: '已复制' }).waitFor()
  await click('code')
  await panel.locator('figure').waitFor()
  assert(
    await panel.evaluate(
      (p) => p.scrollWidth <= p.clientWidth + 1 && p.getBoundingClientRect().bottom <= innerHeight - 90,
    ),
  )
  await click('code')
  await click('again')
  await w.screenshot({ path: '.build/screens/recording-panel.png', scale: 'css' })
  await w.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  await open()
  await menu.click({ modifiers: ['Shift'] })
  await click('close')
  await wait(250)
  assert.equal(await panel.count(), 0)
  assert.deepEqual(await rpc('events'), [
    '0-72',
    'open',
    'later',
    'cancel',
    'focus',
    'leave',
    'return',
    'copy',
    'code',
    'again',
    'close',
    'open',
    'close',
  ])
  assert.equal(
    await w.evaluate(async () => {
      const { listenButton } = await import('./listen-details.js')
      const t = { source: 0, key: '0-7' }
      return [
        listenButton(t, 1, 1),
        listenButton({ ...t, offlineOnly: true }, 2, 0),
        listenButton({ ...t, cloud: true }, 2, 0),
      ].join('')
    }),
    '',
  )
  console.log(
    'PASS recording details, ordinary song, shift, timer cancel, focus, report, QR, stale reply, scope, QQ and offline exclusions',
  )
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
