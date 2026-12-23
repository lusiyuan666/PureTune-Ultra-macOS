// Run an isolated renderer and exercise the same routes as a real library.
// No personal data or cloud writes. The sample cover and RPCs are local fixtures.
const { _electron } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-header-'))
async function run() {
  const exe = process.env.PURETUNE_EXE
  const app = await _electron.launch({
    executablePath:
      exe ||
      process.env.ELECTRON ||
      path.resolve('.build/vendor/electron/Electron.app/Contents/MacOS/Electron'),
    args: [...(exe ? [] : [path.resolve('.')]), '--user-data-dir=' + profile],
  })
  try {
    const w = await app.firstWindow(),
      win = await app.browserWindow(w)
    w.setDefaultTimeout(9500)
    const errors = []
    w.on('pageerror', (e) => errors.push(e.message))
    await w.locator('nav button').first().waitFor()
    const click = (key) =>
      w
        .locator('[data-act="' + key + '"]:visible')
        .first()
        .click()
    const ready = () => w.locator('#record-title').waitFor()
    const text = (q) => w.locator(q).innerText()
    await w.route('https://p1.music.126.net/pt-cover.png', (route) =>
      route.fulfill({ path: path.resolve('app/generated/brand.png') }),
    )
    await app.evaluate(({ ipcMain }) => {
      const cover = 'https://p1.music.126.net/pt-cover.png'
      const tracks = Array.from({ length: 18 }, (_, i) => ({
        key: (i % 3 ? '1--' : '0-') + (80 + i),
        source: i % 3 ? 1 : 0,
        name: '海风' + i,
        album: '晚间电台',
        artists: '岛上乐队',
        artistList: [],
        durationMs: 187000,
        cover,
      }))
      const local = { ...tracks[0], key: '2-99', source: 2 }
      const album = {
        key: 'album/0/12/',
        source: 0,
        album: true,
        cover,
        name: '海岸放映室',
        artistName: '岛上乐队',
        yearText: '2025',
      }
      const selection = []
      ipcMain.removeHandler('invoke')
      ipcMain.handle('invoke', async (e, op, a = {}) => {
        const n = a.source
        switch (op) {
          case 'profile':
            return { logged: true }
          case 'mine':
          case 'destinations': {
            const lists = [0, 1].map((i) => ({
              source: n,
              key: n + '/' + i,
              name: i ? '长标题 <测试> & '.repeat(18) : '海边公路',
              creatorName: i ? '长作者'.repeat(36) : '小岛',
              isMine: true,
              edit: true,
              bound: true,
              cover: i ? '' : cover,
              playCountText: '12 万次播放',
              totalTrackCount: 18,
              importedCount: 6,
            }))
            return op === 'mine' ? lists : { logged: true, lists }
          }
          case 'openList':
            return { songs: tracks, localOrder: true }
          case 'album':
            return tracks
          case 'collection':
            return [album]
          case 'albumSaved':
            return true
          case 'collect':
            return true
          case 'select':
            selection.push(a)
            return true
          case 'selection':
            return selection
          case 'local':
            return {
              songs: [local],
              groups:
                a.value === 1
                  ? [{ name: local.album, subtitle: local.artists, detail: '2025 · 1 首', keys: [local.key] }]
                  : undefined,
            }
          default:
            return []
        }
      })
    })
    const measure = async (width, height, expected, testScale) => {
      if (!testScale) await win.evaluate((win, size) => win.setSize(...size), [width, height])
      await w.waitForFunction((width) => innerWidth === width, width)
      await ready()
      await w.waitForTimeout(340)
      const t = await w.evaluate(() => {
        const box = (q) => document.querySelector(q).getBoundingClientRect()
        const cover = box('.listHead'),
          filter = box('#filter'),
          heading = box('#record-title')
        const titleStyle = getComputedStyle(document.querySelector('#record-title'))
        const main = document.querySelector('main')
        return {
          size: Math.round(cover.width),
          square: cover.width === cover.height,
          aligned: Math.abs(cover.bottom - filter.bottom) < 1,
          gap: heading.left - cover.right,
          controlGap: filter.left - box('.actions [data-act=locate]').right,
          overflow: main.scrollWidth - main.clientWidth,
          top: Math.round(box('#rows .row').top),
          rowHeight: box('#rows .row').height,
          scale: devicePixelRatio,
          bottomGap: box('#rows .row').top - cover.bottom,
          titleOverflow: heading.right - main.getBoundingClientRect().right,
          titleHeight:
            heading.height - parseFloat(titleStyle.paddingTop) - parseFloat(titleStyle.paddingBottom),
          oneLine: parseFloat(titleStyle.lineHeight),
          clipped:
            titleStyle.textOverflow === 'ellipsis' &&
            titleStyle.whiteSpace === 'nowrap' &&
            titleStyle.overflowX === 'hidden',
        }
      })
      assert(
        t.square && t.aligned && t.gap >= 16 && t.controlGap >= 0 && t.overflow === 0 && t.rowHeight === 56,
        JSON.stringify(t),
      )
      assert.equal(t.size, expected)
      if (testScale) {
        assert.equal(t.scale, testScale)
        assert(t.titleOverflow < 1 && t.bottomGap >= 0, JSON.stringify(t))
        assert(t.clipped && Math.abs(t.titleHeight - t.oneLine) < 1, JSON.stringify(t))
      }
      assert.equal(await w.locator('main h1').count(), 1)
      assert.equal(await w.locator('main #filter').count(), 1)
      assert.equal(await w.locator('main [data-act=all]').count(), 1)
      return t.top
    }
    await click('source:1')
    await click('card:1/0')
    await ready()
    await w.waitForFunction(() => document.querySelector('.listHead img')?.naturalWidth > 0)
    assert.match(await text('.record .list-details small'), /歌单 · QQ 音乐/)
    for (const [width, height, size, limit] of [
      [1190, 765, 172, 284],
      [1512, 930, 188, 304],
      [1031, 780, 149, 280],
      [991, 760, 143, 275],
      [900, 590, 140, 243],
    ]) {
      const top = await measure(width, height, size)
      console.log(width, height, size, top)
      assert(top <= limit)
    }
    if (process.env.TEST_SCALE_MATRIX === '1') {
      // Change only the test renderer. No display settings or window placement changes.
      const session = await w.context().newCDPSession(w)
      const initial = await w.evaluate(() => [devicePixelRatio, innerWidth, innerHeight])
      const title = await text('#record-title')
      const longTitle = '第一乐章 · 海边公路与晚风 / 夏季歌单 '.repeat(18)
      await w.locator('#record-title').evaluate((el, s) => {
        el.textContent = s
      }, longTitle)
      try {
        const desktop = [
          [1920, 1080, 1],
          [2048, 1152, 1.25],
          [2560, 1440, 1.5],
          [1920, 1080, 2],
        ]
        const windows = [1, 1.25, 1.5, 2].flatMap((scale) => [
          [900, 590, scale],
          [1190, 765, scale],
        ])
        for (const [width, height, scale] of [...desktop, ...windows]) {
          await session.send('Emulation.setDeviceMetricsOverride', {
            width,
            height,
            deviceScaleFactor: scale,
            mobile: false,
          })
          const cover = Math.round(Math.max(140, Math.min(188, width * 0.1445, height * 0.225)))
          const top = await measure(width, height, cover, scale)
          assert(top + 56 < height, 'First row is outside viewport')
          assert.equal(await text('#record-title'), longTitle.trim())
          console.log('scale layout', JSON.stringify({ width, height, scale, cover, top }))
        }
      } finally {
        await session.send('Emulation.clearDeviceMetricsOverride')
        await session.detach()
        await w.locator('#record-title').evaluate((el, s) => {
          el.textContent = s
        }, title)
        await w.waitForFunction(
          ([d, x, y]) => devicePixelRatio === d && innerWidth === x && innerHeight === y,
          initial,
        )
      }
      console.log('PASS emulated display scales, long title and cover proportions')
    }
    assert.match(await text('.record-byline'), /56 分钟/)
    await w.evaluate(() => (document.querySelector('main').scrollTop = 400))
    await w.locator('#folded.show header').waitFor({ timeout: 3000 })
    await w.waitForFunction(() => getComputedStyle(document.querySelector('#folded')).opacity === '1')
    await w.screenshot({ path: '.build/screens/folded.png', scale: 'css' })
    await click('topRecord')
    await click('rowMenu')
    await click('rowStyle:46')
    assert.equal(
      await w
        .locator('#rows .row')
        .first()
        .evaluate((el) => el.offsetHeight),
      46,
    )
    await click('rowMenu')
    await click('rowStyle:hideAlbum')
    assert(!(await w.locator('#rows .row').first().locator(':scope>:nth-child(4)').isVisible()))
    await click('rowMenu')
    await click('rowStyle:hideAlbum')
    await click('rowMenu')
    await click('rowStyle:56')
    await click('collapse')
    await measure(900, 590, 140)
    await click('collapse')
    await click('importFilter')
    assert.equal(await w.locator('#rows .row').count(), 6)
    await w.locator('#filter').fill('海风15')
    await click('all')
    const selection = await w.evaluate(() => window.pure.invoke('selection'))
    assert.deepEqual(selection[0].keys, ['0-95'])
    await w.locator('#filter').fill('')
    await click('importFilter')
    assert.equal(await w.locator('[data-act=importFilter] svg').count(), 1)
    await click('album:0-80')
    await ready()
    assert.match(await text('.list-details small'), /专辑 · 网易云音乐/)
    await click('back')
    await click('card:1/1')
    await measure(900, 590, 140)
    for (const q of ['#record-title', '.record-byline strong']) {
      assert(
        await w
          .locator(q)
          .evaluate(
            (el) =>
              el.title === el.textContent &&
              el.scrollWidth > el.clientWidth &&
              getComputedStyle(el).textOverflow === 'ellipsis',
          ),
      )
    }
    assert.equal(await w.locator('.listHead img').count(), 0)
    console.log(
      'PASS geometry, missing cover, long labels, source, filtering, play, history, collapsed sidebar',
    )
    await click('source:0')
    await click('nav:collection')
    await click('card:album/0/12/')
    await measure(900, 590, 140)
    assert.match(await text('.record-byline'), /2025/)
    assert.equal(await text('[data-act=collect]'), '已收藏')
    await click('collect')
    await w.getByText('收藏专辑', { exact: true }).waitFor()
    await click('nav:local')
    await click('section:1')
    await click('card:g0')
    await measure(900, 590, 140)
    assert.match(await text('.list-details small'), /专辑 · 本地音乐/)
    assert.equal(await w.locator('[data-act=collect]').count(), 0)
    await w.locator('#rows .row').first().hover()
    await click('to:2-99')
    await w.locator('#destPanel').waitFor()
    assert.equal(await w.locator('#destPanel [data-act="destSource:0"][aria-pressed=true]').count(), 1)
    await w.keyboard.press('Escape')
    await click('nav:local')
    await click('section:0')
    await click('album:2-99')
    await ready()
    assert.equal(await text('#record-title'), '晚间电台')
    assert.deepEqual(errors, [])
    console.log(
      'PASS collected album controls, local album grid, local track shortcut, add-to-playlist source',
    )
  } finally {
    await app.close()
  }
}
run()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => fs.rmSync(profile, { force: true, recursive: true }))
