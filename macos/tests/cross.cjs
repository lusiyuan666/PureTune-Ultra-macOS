const waitForResult = require('./wait-for-result.cjs')
// Playwright replaces only the isolated instance's IPC handler. No personal account or cloud write.
const { _electron } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os')
const profile = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pt-mixed-'))
async function run() {
  const exe = process.env.PURETUNE_EXE
  const app = await _electron.launch({
    executablePath:
      exe ||
      process.env.ELECTRON ||
      path.resolve('.build/vendor/electron/Electron.app/Contents/MacOS/Electron'),
    args: [...(exe ? [] : [path.resolve('.')]), '--user-data-dir=' + profile],
    timeout: 35000,
  })
  try {
    const w = await app.firstWindow()
    w.setDefaultTimeout(9500)
    const errors = []
    w.on('pageerror', (e) => errors.push(e.message))
    const click = (key) =>
      w
        .locator('[data-act="' + key + '"]:visible')
        .first()
        .click()
    const shot = async (key) => {
      fs.mkdirSync('.build/screens', { recursive: true })
      await w.mouse.move(7, 70)
      await w.waitForTimeout(320)
      await w.screenshot({ path: '.build/screens/cross-' + key + '.png', scale: 'css' })
    }
    const rows = w.locator('#rows .row')
    await w.locator('nav button').first().waitFor()
    await app.evaluate(({ ipcMain }) => {
      const seed = (n, i) => ({
        key: n ? '1--' + i : '0-' + i,
        source: n,
        name: [
          '暮色海岸',
          '橘子汽水',
          '晴天来信',
          '夜间慢车',
          '天台上的风',
          '四月森林',
          '岛屿之夏',
          '去看星空',
        ][i % 8],
        artists: ['岛上乐队', '山谷回音', '六月', '棱镜海岸'][i % 4],
        album: '深蓝日记',
        artistList: [],
        durationMs: 210000,
        cover: '',
      })
      const mine = (n) =>
        [0, 1, 2].map((i) => ({
          isMine: true,
          source: n,
          edit: i !== 2,
          bound: true,
          likes: i === 2,
          key: n + '/' + i,
          name: ['海边公路', '晚间电台', '我喜欢的音乐'][i],
          trackCount: 8,
          totalTrackCount: 10,
          importedCount: 2,
        }))
      let tracks = Array.from({ length: 18 }, (_, j) => seed(j % 3 ? 1 : 0, j + 1))
      const wait = (ms) => new Promise((r) => setTimeout(r, ms))
      const calls = []
      let deferred = false,
        finishEdit
      ipcMain.removeHandler('invoke')
      ipcMain.handle('invoke', async (e, op, a = {}) => {
        if (op === 'events') return calls
        calls.push({ op, a })
        const n = a.source
        switch (op) {
          case 'profile':
            return { logged: true }
          case 'mine':
            return mine(n)
          case 'destinations':
            await wait(540)
            return { logged: true, lists: mine(n) }
          case 'deferEdits':
            deferred = true
            return true
          case 'finishEdit':
            deferred = false
            finishEdit?.()
            return true
          case 'edit':
            if (deferred)
              await new Promise((resolve) => {
                finishEdit = resolve
              })
            return { count: a.keys.length, confirmed: true, message: '已添加 · 仅本机' }
          case 'openList':
            return { songs: tracks, localOrder: true }
          case 'syncOrder':
            return { songs: tracks, imported: 6 }
          case 'new':
          case 'daily':
            return tracks.slice(0, 4)
          case 'suggest':
            return { songs: [seed(n, 7), seed(n, 5), seed(n, 6)], artists: [], keywords: ['乐队'] }
          case 'append':
            return a.keys.length
          case 'search':
            await wait(n ? 10 : 275)
            return [seed(n, 12), seed(n, 3), seed(n, 2)]
          case 'searchArtists':
            return []
          case 'reorder': {
            const index = tracks.findIndex((t) => t.key === a.from)
            tracks.splice(a.value, 0, ...tracks.splice(index, 1))
            return { localOrder: true, cloud: false }
          }
          case 'confirm':
            return true
          case 'metrics':
            return { ram: 250, hz: 120, cache: 0 }
          case 'smartSource':
            return a.flag
          case 'exportLists':
            return { songs: 6, lists: 1, ordered: 1 }
          case 'previewLists':
            return {
              ticket: 'preview',
              songs: 3,
              orders: 1,
              duplicates: 2,
              conflicts: 1,
              skippedFiles: 1,
              unmatched: 0,
              lists: [
                { source: 0, name: '海边公路', added: 3, duplicates: 2, restoreOrder: true },
                { source: 1, name: '晚间电台', localFiles: 1, keepOrder: true },
              ],
            }
          case 'restoreLists':
            return { applied: a.flag, counts: {} }
          case 'outputDevices':
            return { devices: [{ id: 'speakers', name: '内建扬声器' }], selected: '' }
          case 'setOutput':
            return a.key
          case 'chorus':
            return a.key ? { start: 42, reason: '歌词估算' } : null
          case 'lyrics':
            return { lines: [], source: '测试' }
          case 'local':
            return { songs: [{ ...seed(0, 123), source: 2, key: '2-123', name: '海风', format: 'WAV' }] }
          default:
            return []
        }
      })
    })
    const calls = () => w.evaluate(() => window.pure.invoke('events'))
    await click('source:1')
    await click('card:1/0')
    await rows.first().waitFor()
    assert.equal(await w.locator('#rows .song-origin').count(), 6)
    assert(await rows.evaluateAll((nodes) => nodes.every((n) => n.offsetHeight === 56)))
    await shot('list')
    await click('importFilter')
    assert.equal(await rows.count(), 6)
    assert(
      await rows.evaluateAll((nodes) => nodes.every((n) => n.dataset.track.startsWith('0-') && !n.draggable)),
    )
    await w.locator('#filter').fill('不存在的内容')
    assert.equal(await rows.count(), 0)
    await w.locator('#filter').fill('')
    await click('importFilter')
    await click('more:1--2')
    await click('to:1--2')
    const bounds = await w.locator('#destPanel').boundingBox()
    const movement = await w.evaluate(async () => {
      const boxes = []
      for (let i = 0; i < 80; i++) {
        document.querySelector('[data-act="destSource:' + (i % 2) + '"]').click()
        await new Promise((r) => requestAnimationFrame(r))
        const rect = document.querySelector('#destPanel').getBoundingClientRect()
        boxes.push([rect.x, rect.y, rect.width, rect.height])
      }
      return new Set(boxes.map(JSON.stringify)).size
    })
    assert.equal(movement, 1)
    assert.equal((await calls()).filter((c) => c.op === 'destinations').length, 1)
    await w.locator('#destOptions [data-act="target:1/1"]').waitFor()
    await click('destSource:0')
    await w.locator('[data-act="target:0/2"]').waitFor()
    assert.deepEqual(await w.locator('#destPanel').boundingBox(), bounds)
    await shot('destination')
    await click('target:0/1')
    await w.waitForFunction(() => !document.querySelector('dialog').open)
    const edit = (await calls()).find((c) => c.op === 'edit')
    assert.deepEqual(edit.a, { keys: ['1--2'], from: '', to: '0/1' })
    console.log(
      'PASS 80 switches, no movement, single delayed request, cross-platform destination, filter and 56px cells',
    )
    await click('batch')
    await rows.first().click()
    await rows.nth(1).click()
    await click('to')
    await w.locator('#destOptions [data-act="target:1/1"]').waitFor()
    assert.match(await w.locator('.dest-note').innerText(), /仅保存在本机/)
    await click('closeDialog')
    await click('batch')
    await rows.nth(1).dragTo(rows.nth(5))
    await w.waitForFunction(() => document.querySelectorAll('#rows .row')[5]?.dataset.track === '1--2')
    assert((await calls()).find((c) => c.op === 'reorder'))
    await click('settings')
    assert(await w.locator('[data-act=syncOrder]').isEnabled())
    await click('syncOrder')
    await click('exportLists')
    await click('previewLists')
    await w.locator('#restoreReview').waitFor()
    await shot('preview')
    await click('closeDialog')
    await w.waitForFunction(() => !document.querySelector('dialog').open)
    await click('previewLists')
    await click('restoreLists')
    const choices = (await calls()).filter((e) => e.op === 'restoreLists')
    assert.deepEqual(
      choices.map((x) => x.a.flag),
      [false, true],
    )
    await w.locator('[data-opt=smartSource]').uncheck()
    await w.waitForFunction(() => JSON.parse(localStorage.preferences).smartSource === false)
    for (const palette of ['Dynamic', 'DynamicLight']) {
      await w.locator('[data-opt=palette]').selectOption(palette)
      await w.waitForFunction((p) => document.documentElement.dataset.palette === p, palette)
      assert.equal(
        await w.locator('html').getAttribute('data-theme'),
        palette === 'Dynamic' ? 'dark' : 'light',
      )
    }
    await w.locator('[data-act="syncOrder"]').scrollIntoViewIfNeeded()
    await w.waitForFunction(() => !document.querySelector('#toast').classList.contains('show'))
    await shot('settings')
    await click('back')
    await rows.first().waitFor()
    assert.equal(await rows.nth(5).getAttribute('data-track'), '1--2')
    await w.locator('#query').fill('星空')
    await w.locator('#query').press('Enter')
    await rows.first().waitFor()
    await click('searchSource:0')
    await click('searchSource:1')
    await w.waitForTimeout(420)
    assert.equal(await rows.first().getAttribute('data-track'), '1--12')
    await click('searchSource:0')
    assert.equal(await rows.first().getAttribute('data-track'), '0-12')
    assert.equal((await calls()).filter((c) => c.op === 'search').length, 2)
    assert.equal(await w.locator('#account [data-act="source:1"].selected').count(), 1)
    await click('settings')
    assert(await w.locator('[data-act=syncOrder]').isDisabled())
    assert(!(await w.locator('[data-opt=smartSource]').isChecked()))
    console.log(
      'PASS batch routing, drag, sync context, export action, light/dark, delayed search, source isolation and fallback preference',
    )
    await w.locator('#outputDevices').selectOption('speakers')
    await waitForResult(w, async () =>
      (await window.pure.invoke('events')).some((e) => e.op === 'setOutput' && e.a.key === 'speakers'),
    )
    await click('nav:local')
    await rows.first().waitFor()
    await click('more:2-123')
    await click('to:2-123')
    await w.locator('#destOptions [data-act="target:1/1"]').waitFor()
    assert.match(await w.locator('.dest-note').innerText(), /文件引用/)
    await shot('local')
    await click('target:1/1')
    await waitForResult(w, async () =>
      (await window.pure.invoke('events')).some(
        (e) => e.op === 'edit' && e.a.keys[0] === '2-123' && e.a.to === '1/1',
      ),
    )
    await click('batch')
    assert(await w.locator('#batch [data-act=to]').isVisible())
    await click('batch')
    console.log('PASS preview and choice, device menu, local file playlist and batch controls')
    await w.evaluate(async () => {
      const { setState, ctx } = await import('./player.js')
      setState({
        ...ctx.state,
        track: { source: 1, key: '1--12', name: '测试', artists: '乐队', durationMs: 210000 },
        duration: 210,
      })
    })
    const marker = w.locator('#player input.progress')
    await w.waitForFunction(() => document.querySelector('#player input.progress').title.includes('歌词估算'))
    const b = await marker.boundingBox()
    await w.mouse.click(b.x + b.width * 0.2, b.y + b.height / 2)
    assert.equal((await calls()).filter((c) => c.op === 'seek').at(-1).a.value, 42)
    await w.evaluate(async () => {
      const { setState, ctx } = await import('./player.js')
      setState({ ...ctx.state, track: null, duration: 0 })
    })
    assert.equal(await marker.getAttribute('data-chorus'), '')
    await click('nav:home')
    await click('pickDaily')
    const preview = w.locator('#batchPicker .qrow')
    assert.equal(await preview.count(), 3)
    const previewKeys = await preview.evaluateAll((rows) => rows.map((e) => e.dataset.batchKey))
    await preview.last().click()
    await preview.first().click()
    await click('pickPlay')
    assert.deepEqual((await calls()).filter((e) => e.op === 'select').at(-1).a.keys, [
      previewKeys[0],
      previewKeys[2],
    ])
    await click('pickNew')
    assert.equal(await preview.count(), 4)
    await click('pickAll')
    await click('pickAppend')
    assert.equal((await calls()).filter((e) => e.op === 'append').at(-1).a.keys.length, 4)
    await w.locator('#query').fill('海岸')
    await click('pickHints')
    assert.equal(await preview.count(), 3)
    await w.keyboard.press('Meta+a')
    assert.equal(await w.locator('#batchPicker .checked').count(), 3)
    const editCount = (await calls()).filter((e) => e.op === 'edit').length
    await w.evaluate(() => window.pure.invoke('deferEdits'))
    await click('pickTo')
    await click('target:1/1')
    await waitForResult(
      w,
      async () =>
        !!document.querySelector('#editProgress [role=status]') &&
        (await window.pure.invoke('events')).filter((e) => e.op === 'edit').at(-1).a.keys[0] === '1--7',
    )
    await click('stopEdit')
    await w.evaluate(() => window.pure.invoke('finishEdit'))
    await w.locator('#editProgress').waitFor({ state: 'detached' })
    assert.equal((await calls()).filter((e) => e.op === 'edit').length, editCount + 1)
    assert.match(await w.locator('#toast').textContent(), /已同步 1 首.*未确认或未处理 2 首.*已停止/)
    console.log(
      'PASS preview order, new releases, search suggestions, one in-flight write and stop remaining writes',
    )
    assert.deepEqual(errors, [])
    console.log('PASS exact seek, clear marker, no renderer exceptions')
  } finally {
    await app.close()
  }
}
run()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => fs.rmSync(profile, { recursive: true, force: true }))
