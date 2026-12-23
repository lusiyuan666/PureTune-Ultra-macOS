// Native choosers use scratch files. The real renderer, IPC, core, audio engine and stores are used.
const run = require('./playback-fixture.cjs')
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path')
run(async ({ app, w, win, rpc, keys, click, wait, folder }) => {
  w.setDefaultTimeout(7500)
  const ready = (s) => w.locator(s).first().waitFor()
  const act = async (key) =>
    w
      .locator('[data-act="' + key + '"]:visible')
      .first()
      .click()
  const until = (s, word) =>
    w.waitForFunction(([s, word]) => document.querySelector(s)?.textContent.includes(word), [s, word])
  const shot = async (name) => {
    await w.mouse.move(12, 104)
    await wait(350)
    await w.screenshot({ path: '.build/screens/sync-' + name + '.png', scale: 'css' })
  }
  const width = async (selector) =>
    assert.deepEqual(
      await w.evaluate(
        (s) =>
          [...document.querySelectorAll(s)]
            .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 3)
            .map((el) => el.className || el.id || el.tagName),
        selector,
      ),
      [],
    )
  const tmp = path.dirname(folder),
    backup = path.join(tmp, '歌单.json'),
    watch = path.join(tmp, '观察目录')
  fs.mkdirSync(watch)
  await app.evaluate(
    ({ dialog }, { backup, folder, watch }) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: backup })
      dialog.showOpenDialog = async (_win, { title }) => ({
        canceled: false,
        filePaths: [title.includes('备份') ? backup : title.includes('封面') ? folder + '/cover.png' : watch],
      })
      dialog.showMessageBox = async (_win, opts) => ({ response: opts.buttons.length - 1 })
    },
    { backup, folder, watch },
  )
  await win.evaluate((window) => window.setSize(900, 590))
  await click('nav:devices')
  await act('deviceNew')
  const name = '银河列车 💫'
  await w.fill('#deviceName', name)
  await w.keyboard.press('Enter')
  await until('#record-title', name)
  assert.equal(await w.locator('.record [data-act=all]').count(), 0)
  const id = (await rpc('deviceLists'))[0].key
  await act('deviceMenu')
  await act('deviceRename')
  await w.fill('#deviceName', name + ' Ⅱ')
  await act('deviceSave')
  await until('#record-title', 'Ⅱ')
  await act('nav:local')
  await ready('.row[data-track]')
  await width('main,.actions')
  await act('batch')
  await act('checkAll')
  await act('to')
  await act('destSource:2')
  await ready('[data-act^="target:device"]')
  await width('#destPanel,.dest-note,.source-tabs')
  await shot('picker')
  await act('target:' + id)
  await until('#toast', '已添加 4 首')
  await act('nav:devices')
  await act('card:' + id)
  await ready('#record-title')
  await width('main,.actions,.record-copy')
  assert.equal(await w.locator('.row[data-track]').count(), 4)
  await shot('device')
  await act('deviceMenu')
  await act('deviceExport')
  await until('#toast', '已导出')
  const raw = fs.readFileSync(backup, 'utf8')
  assert(!raw.includes(folder) && !/CueFrame|CueEnd|ArtistList|pure-art/.test(raw))
  assert.equal(JSON.parse(raw).Lists[0].Songs.length, 4)
  await click('more:' + keys[0])
  await act('deviceDrop:' + keys[0])
  await w.waitForFunction(() => document.querySelectorAll('.row[data-track]').length === 3)
  await act('nav:devices')
  await act('deviceImport')
  await until('dialog', '补充 1 首')
  await act('deviceApply')
  await until('#toast', '共 4 首')
  assert.equal((await rpc('deviceOpen', { key: id })).songs.length, 4)
  await act('nav:local')
  await act('manageLibrary')
  await w.selectOption('#libraryFilter', '.wav')
  await ready('.row[data-track]')
  await width('main,.actions')
  await act('watchFolder')
  await act('setWatch')
  await until('#toast', '开始监听')
  const original = (await rpc('local')).songs[0]
  await click('more:' + original.key)
  await act('chooseCover:' + original.key)
  await until('#toast', '已更新本机封面')
  await ready('.row[data-track]')
  await click('more:' + original.key)
  await act('clearCover:' + original.key)
  await until('#toast', '已恢复原封面')
  await act('batch')
  await click('check:' + original.key)
  fs.copyFileSync(path.join(folder, '01 暮色.wav'), path.join(watch, '新曲.wav'))
  await until('#toast', '多选结束')
  assert.equal((await rpc('local')).songs.length, 5)
  assert.equal(await w.locator('.row.checked').count(), 1)
  await act('batch')
  await act('rescan')
  await w.waitForFunction(() => document.querySelectorAll('.row[data-track]').length === 5)
  await act('watchFolder')
  await act('stopWatch')
  await until('#toast', '已停止监听')
  await act('settings')
  await act('navEdit')
  await w.locator('[data-nav=recent]').uncheck()
  assert.equal(await w.locator('nav [data-act="nav:recent"]').count(), 0)
  await act('navReset')
  await ready('nav [data-act="nav:recent"]')
  await act('closeDialog')
  await w.fill('#settingSearch', '下载与离线')
  await ready('#downloadOptions [data-cap=limit]')
  assert.equal(await w.locator('main .panel:visible').count(), 1)
  await w.fill('#settingSearch', '下载与离线')
  await width('main,#downloadOptions,#downloadOptions header')
  await shot('cache')
  await w.fill('[data-cap=limit]', '0.125')
  await act('applyCap:limit')
  await until('#toast', '0.25')
  assert.equal((await rpc('mediaStatus')).songCacheLimitMb, 2048)
  await w.fill('[data-cap=limit]', '1.5')
  await act('applyCap:limit')
  await until('#toast', '容量已更新')
  assert.equal((await rpc('mediaStatus')).songCacheLimitMb, 1536)
  await act('cacheSwitch')
  await until('#downloadOptions', '开启缓存')
  assert.equal((await rpc('mediaStatus')).songCacheLimitMb, 0)
  await act('nav:offline')
  await ready('main [data-act=manageOffline]')
  await act('manageOffline')
  await ready('#freeOptions select')
  assert(await w.locator('#freeOptions select').isDisabled())
  assert(!/QQ/.test(await w.locator('#freeOptions').innerText()))
  const once = w.locator('[data-media=retryForSession]')
  assert(!(await once.isChecked()))
  if (process.env.TEST_PUBLIC_METADATA === '1') {
    await w.locator('#checkSites').click()
    await until('#networkResult', 'QQ 音乐')
    assert.match(await w.locator('#networkResult').innerText(), /网易云音乐.*未登录\nQQ 音乐.*未登录/)
    await width('#mediaOptions,#networkResult')
    await shot('network')
  }
  assert.equal(await w.locator('svg:text-is("undefined")').count(), 0)
  assert.equal((await rpc('state')).queue.length, keys.length)
  console.log(
    'PASS native device playlists, portable restore, folder events, retained selection, covers, narrow layouts, sidebar and offline controls',
  )
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
