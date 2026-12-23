// Provider states are injected after the application starts. No real login or audio request.
const run = require('./playback-fixture.cjs')
const assert = require('node:assert/strict')
run(async ({ app, w, win, rpc, keys, wait }) => {
  w.setDefaultTimeout(5500)
  await rpc('toggle')
  await wait(450)
  await win.evaluate((win) => win.setSize(900, 590))
  const base = (await rpc('state')).state
  const call = async (action) =>
    w
      .locator('[data-act="' + action + '"]:visible')
      .first()
      .click()
  const shot = async (name) => {
    await w.mouse.move(180, 330)
    await wait(310)
    await w.screenshot({ path: '.build/screens/quality-' + name + '.png', scale: 'css' })
  }
  await app.evaluate(({ ipcMain }) => {
    const log = []
    ipcMain.removeHandler('invoke')
    ipcMain.handle('invoke', async (e, op, a = {}) => {
      if (op === 'log') return log
      if (op === 'qualityDetails') {
        await new Promise((r) => setTimeout(r, 60))
        return {
          key: a.key,
          vip: true,
          superVip: true,
          tiers: [true, true, true, true, a.key === '0-42', true, true, true, true, true],
          locked: false,
          format: 'FLAC 96 kHz',
          hiResSampleRate: 96000,
        }
      }
      if (op === 'sourceLock' || op === 'quality') {
        log.push([op, a])
        return a.flag ?? true
      }
      if (op === 'lyrics') return { lines: [{ ms: 0, text: '星河入梦', words: [] }] }
      if (op === 'state') return {}
      return null
    })
  })
  const set = async (source, id, tier, params = {}) => {
    const newState = {
      ...base,
      playing: false,
      playWhenReady: false,
      quality: '',
      preferences: [6, 6],
      track: {
        ...base.track,
        key: source + '-' + id,
        source,
        format: '',
        name: '听海的声音 · 远处的微光伴随着潮汐与浪花在寂静的夜里出现',
        artists: '岛屿工作室、北方的风、林间飞鸟、山谷音乐室、鸟鸣乐团、清晨的海边、雨后',
        album: '清晨合辑',
      },
      qualityInfo: tier == null ? null : { source, quality: tier, label: '录音室' },
      ...params,
    }
    await w.evaluate(async (s) => (await import('./player.js')).setState(s), newState)
  }
  const symbol = async (expected) => {
    for (const root of ['#player', '#transport']) {
      assert.equal(await w.locator(root + ' .quality svg').getAttribute('data-symbol'), expected)
    }
  }
  const open = async (root = '#player') => {
    await w.locator(root + ' .quality').click()
    await w.locator('#qualityMenu:not([inert])').waitFor()
    await wait(320)
    const menu = await w.locator('#qualityMenu').boundingBox(),
      anchor = await w.locator(root + ' .quality').boundingBox()
    assert(menu.y >= 0 && (menu.y + menu.height < anchor.y || menu.y > anchor.y + anchor.height))
  }
  await set(1, 38, null)
  await symbol(null)
  await set(1, 38, 6)
  await symbol('gold')
  await set(1, 39, null, { resolving: true, playWhenReady: true })
  await symbol('gold')
  assert.match(await w.locator('#player .quality').getAttribute('title'), /待音源确认/)
  assert.equal(await w.locator('.buffering').count(), 2)
  await set(1, 39, 9)
  await symbol('premium')
  await open()
  const list = () =>
    w.locator('#qualityMenu [role=menuitemradio]').evaluateAll((rows) => rows.map((el) => el.dataset.act))
  assert.deepEqual(
    await list(),
    [6, 9, 5, 3, 2, 0].map((n) => 'setQuality:' + n),
  )
  assert.match(await w.locator('#qualityMenu [aria-checked=true]').innerText(), /点击重试/)
  assert.match(await w.locator('#qualityMenu [data-act="setQuality:9"]').innerText(), /当前播放/)
  await shot('qq')
  await w.locator('#qualityMenu input').check()
  await call('setQuality:6')
  await w.locator('#qualityMenu').waitFor({ state: 'hidden' })
  assert.deepEqual(await rpc('log'), [
    ['sourceLock', { key: '1-39', flag: true }],
    ['quality', { key: '1-39', source: 1, value: 6 }],
  ])
  await set(0, 41, 6)
  await symbol('vinyl')
  await open()
  assert(!(await list()).includes('setQuality:4'))
  await set(0, 42, 3)
  await symbol('SQ')
  await open()
  assert((await list()).includes('setQuality:4'))
  await w.keyboard.press('Escape')
  await call('lyrics')
  await w.waitForSelector('body.immersive')
  await wait(600)
  await open('#transport')
  await shot('netease')
  await w.keyboard.press('Escape')
  assert(await w.locator('body').evaluate((node) => node.classList.contains('immersive')))
  await set(0, 43, 6, { qualityInfo: { source: 1, quality: 5 } })
  await symbol('spatial')
  await open('#transport')
  assert.match(await w.locator('#qualityMenu p').innerText(), /QQ 音乐.*全景声/)
  await w.keyboard.press('Escape')
  await w.locator('#lyricTools [data-act=lyrics]').click()
  await win.evaluate((win) => win.setSize(1440, 820))
  await wait(600)
  const ok = await w.locator('#player .info button').evaluate((el) => {
    const [title, artist] = [el.querySelector('b'), el.querySelector('small')]
    return (
      title.offsetTop === artist.offsetTop &&
      [title, artist].every(
        (e) =>
          e.title === e.textContent &&
          e.scrollWidth > e.offsetWidth &&
          getComputedStyle(e).fontWeight === '400',
      )
    )
  })
  assert(ok)
  await w.evaluate(async (s) => (await import('./player.js')).setState(s), base)
  await symbol('local')
  // A cached local track can prepare, start and confirm in one refresh.
  // Exercise the real player with the IPC fixture above and count DOM replacements.
  const transitions = await w.evaluate(async (s) => {
    const { ctx, setState } = await import('./player.js')
    const transport = document.querySelector('#transport')
    let draws = 0
    const observer = new MutationObserver((records) => { draws += records.length })
    observer.observe(transport, { childList: true })
    const nextFrame = () => new Promise(requestAnimationFrame)
    const loading = (key) => ({
      ...s, track: { ...s.track, source: 2, key, name: key, cover: '' },
      playing: false, playWhenReady: true, resolving: true, seekPending: false,
    })
    const snapshot = () => [
      ctx.state.track.key, document.querySelector('#player .info b').textContent,
      transport.querySelector('[data-act^="heart:"]').dataset.act,
      document.querySelectorAll('.buffering').length, document.body.classList.contains('playing'),
    ]
    try {
      const a = loading('2-900001')
      setState(a)
      const target = transport.querySelector('[data-act^="heart:"]').dataset.act
      setState({ ...a, playing: true })
      setState({ ...a, playing: true, resolving: false })
      await nextFrame()
      const fast = [target, draws, ...snapshot()]
      draws = 0
      const b = loading('2-900002')
      setState(b)
      await nextFrame()
      const slow = [draws, ...snapshot()]
      const c = loading('2-900003')
      setState(c)
      setState({ ...c, playWhenReady: false, resolving: false })
      const paused = snapshot()
      await nextFrame()
      const after = snapshot()
      setState(loading('2-900004'))
      setState({ ...a, seekPending: true })
      const seeking = snapshot()
      setState(s)
      await nextFrame()
      return { fast, slow, paused, after, seeking, restored: ctx.state.track.key }
    } finally {
      observer.disconnect()
      setState(s)
    }
  }, base)
  assert.deepEqual(transitions.fast, ['heart:2-900001', 1, '2-900001', '2-900001', 'heart:2-900001', 0, true])
  assert.deepEqual(transitions.slow, [1, '2-900002', '2-900002', 'heart:2-900002', 2, false])
  assert.deepEqual(transitions.paused, ['2-900003', '2-900003', 'heart:2-900003', 0, false])
  assert.deepEqual(transitions.after, transitions.paused)
  assert.deepEqual(transitions.seeking, ['2-900001', '2-900001', 'heart:2-900001', 2, false])
  assert.equal(transitions.restored, base.track.key)
  console.log(
    'PASS confirmed quality marks, separate QQ choices, lock and retry, HR metadata, immersive menu, long credits and transport',
  )
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
