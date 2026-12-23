const waitForResult = require('./wait-for-result.cjs')
// Exercises only anonymous reads and local generated media.
const { _electron } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path')
const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pt-pages-'))
const folder = require('./support.cjs').fixture(tmp)
async function run() {
  const exe = process.env.PURETUNE_EXE
  const app = await _electron.launch({
    executablePath:
      exe ||
      process.env.ELECTRON ||
      path.resolve('.build/vendor/electron/Electron.app/Contents/MacOS/Electron'),
    args: [...(exe ? [] : [path.resolve('.')]), '--user-data-dir=' + path.join(tmp, 'client')],
    timeout: 28000,
  })
  try {
    const w = await app.firstWindow()
    const errors = []
    w.on('pageerror', (e) => errors.push(e.message))
    w.setDefaultTimeout(12000)
    const rpc = (op, args) => w.evaluate(([op, args]) => window.pure.invoke(op, args), [op, args])
    const wait = (ms) => w.waitForTimeout(ms)
    const click = (a) => w.locator(`[data-act="${a}"]:not([inert] *):visible`).first().click()
    const expect = (selector) => w.locator(selector).first().waitFor()
    const shot = async (n) => {
      fs.mkdirSync('.build/screens', { recursive: true })
      await w.mouse.move(10, 100)
      await wait(520)
      await w.screenshot({ path: '.build/screens/' + n + '.png', scale: 'css' })
    }
    await expect('nav button')
    await rpc('volume', { value: 0 })
    const skin = (k) => w.locator('[data-skin="' + k + '"]').click()
    const field = (k) => w.locator('[data-field="' + k + '"]')
    const choose = async (file) =>
      app.evaluate(({ dialog }, name) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [name] })
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: name })
      }, file)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 590))
    await click('nav:local')
    await choose(folder)
    await click('folder')
    await expect('#rows .song')
    await click('all')
    await w.waitForFunction(
      () => document.querySelector('#backdrop').dataset.track && document.querySelector('#ambient .surface'),
    )
    const sceneSize = (side) =>
      waitForResult(w, async (size) => {
        const img = new Image()
        img.src = document.querySelector('#ambient .surface:last-child')?.style.backgroundImage.slice(5, -2) || ''
        try {
          await img.decode()
          return img.naturalWidth === size && img.naturalHeight === size && img.src.startsWith('blob:')
        } catch {
          return false
        }
      }, side)
    await sceneSize(576)
    await click('toggle')
    await click('volumeCard')
    await expect('#levelCard input')
    await shot('v25-controls')
    assert(
      await w.evaluate(() => {
        const b = (selector) => document.querySelector(selector).getBoundingClientRect()
        return (
          b('aside').left >= 0 &&
          b('.gear').top >= 0 &&
          b('#player').right < innerWidth &&
          b('#player .info').width >= 108 &&
          b('#player .progress').right < b('#player .quality').left
        )
      }),
      'narrow player and window must remain inside viewport',
    )
    await w.keyboard.press('Escape')
    await click('addCurrent')
    await expect('#popup [data-act^="heart:"]')
    await w.locator('#player .info small').click({ button: 'right' })
    await expect('#popup [data-act^="artist:"]')
    await w.locator('#player .now').click()
    await expect('.immersive .line.active')
    await click('lyrics')
    await click('skins')
    await expect('#skin')
    // The preview is mounted after the track has painted. Its photo still
    // needs to match both live backdrops without another album change.
    const photos = await w.evaluate(() =>
      [['#backdrop', '::after'], ['#ambient', '::before'], ['.sampleSurface', '::after']].map(
        ([selector, pseudo]) => getComputedStyle(document.querySelector(selector), pseudo)
          .getPropertyValue('--art').trim(),
      ),
    )
    assert.match(photos[0], /url\(/)
    assert.deepEqual(photos, Array(3).fill(photos[0]))
    await shot('v25-home')
    await field('Mode').selectOption('Dark')
    await field('Background').selectOption('Image')
    await choose(path.resolve('app/generated/brand.png'))
    await skin('wall')
    await w.waitForFunction(() => document.documentElement.classList.contains('has-wall'))
    await skin('tab:4')
    await field('Tint').selectOption('Cover')
    await field('Glass').selectOption('High')
    await skin('tab:1')
    for (const effect of ['Artwork', 'DominantBlur', 'Solid', 'CinematicCover']) {
      await field('LyricsBackdrop').selectOption(effect)
      await w.waitForFunction((e) => document.documentElement.dataset.lyrics === e, effect)
    }
    await field('LyricsMode').selectOption('Light')
    await field('LyricsBackdrop').selectOption('Classic')
    assert.equal(await field('LyricsMode').inputValue(), 'Dark')
    assert.equal(await w.locator('#inkCode').innerText(), '#FFFFFF')
    await waitForResult(w, async () => {
      const img = new Image()
      img.src = document.querySelector('#skinScene').style.backgroundImage.slice(5, -2)
      try {
        await img.decode()
        return img.width === 512
      } catch {
        return false
      }
    })
    await sceneSize(512)
    await shot('v31-classic')
    await field('LyricsMode').selectOption('Light')
    assert.equal(await field('LyricsBackdrop').inputValue(), 'CinematicCover')
    await sceneSize(576)
    await skin('choose:LyricsHighlight:Cover')
    await shot('v25-lyric')
    await skin('compare')
    assert.equal(await w.locator('html').getAttribute('data-lyric-mode'), 'Dark')
    await skin('compare')
    await skin('classic')
    assert.equal(await w.locator('#inkCode').innerText(), '#FFFFFF')
    await skin('undo')
    assert.equal(await w.locator('html').getAttribute('data-lyric-mode'), 'Light')
    await skin('choose:LyricsHighlight:Black')
    await skin('tab:2')
    await w.waitForFunction(() => document.querySelector('[data-field=uiFont]').options.length > 30)
    await field('uiFont').selectOption('source')
    await field('lyricFont').selectOption('follow')
    if (fs.existsSync('/System/Library/Fonts/Menlo.ttc')) {
      await choose('/System/Library/Fonts/Menlo.ttc')
      await skin('importFont')
      await w.waitForFunction(() =>
        document.querySelector('[data-field=lyricFont]').value.includes('.ttc?face='),
      )
      await field('lyricFont').selectOption({ index: 4 })
    }
    await choose(path.resolve('app/fonts/SourceHanSansCN-Regular.otf'))
    await skin('importFont')
    await w.waitForFunction(() =>
      document.querySelector('[data-field=lyricFont]').value.includes('.otf?face='),
    )
    await shot('v25-fonts')
    await skin('tab:3')
    await w.locator('#skinName').fill('海面')
    await skin('save')
    await expect('[data-skin="load:0"]')
    await choose(path.join(tmp, 'theme.json'))
    await skin('export')
    await expect('#skin footer [role=status]:text("已导出")')
    const documentText = fs.readFileSync(path.join(tmp, 'theme.json'), 'utf8')
    const { Theme } = JSON.parse(documentText)
    assert.equal(Theme.Profile.LyricsHighlight, 'Black')
    assert(!/face=|wallpaper|\.png|user|\.otf|pure-art/i.test(documentText))
    await assert.rejects(rpc('skinCodec', { text: documentText.replace('"Name":', '"Path":"bad", "Name":') }))
    await skin('open')
    await expect('#skin footer [role=status]:text("本机壁纸")')
    await choose(path.resolve('app/generated/brand.png'))
    await skin('wall')
    await w.waitForFunction(() => document.documentElement.classList.contains('has-wall'))
    await skin('apply')
    await w.waitForFunction(() => !document.querySelector('#skin'))
    await click('skins')
    await field('Mode').selectOption('Light')
    await skin('cancel')
    await w.waitForFunction(
      () => !document.querySelector('#skin') && document.documentElement.dataset.theme === 'dark',
    )
    await click('skins')
    const cancel = w.locator('[data-skin="cancel"]')
    await cancel.waitFor()
    await w.evaluate(() => {
      window.pure.on((kind, action) => {
        if (kind === 'command' && action === 'quickSearch') window.sawQuickShortcut = true
      })
    })
    await app.evaluate(({ Menu }) => {
      const command = Menu.getApplicationMenu()
        .items.flatMap((item) => item.submenu?.items || [])
        .find((item) => item.label === '快速搜索')
      command.click()
    })
    await w.waitForFunction(() => window.sawQuickShortcut)
    assert.equal(await w.locator('#quick').count(), 0, 'native shortcut cannot stack dialogs')
    const reopen = await cancel.evaluate((button) => {
      const key = () =>
        button.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'k',
            code: 'KeyK',
            metaKey: true,
            cancelable: true,
            bubbles: true,
          }),
        )
      key()
      const blocked = !document.querySelector('#quick')
      button.click()
      key()
      return { blocked, opened: !!document.querySelector('dialog[open] #quick input') }
    })
    assert.deepEqual(reopen, { blocked: true, opened: true })
    await w.waitForFunction(() => !document.querySelector('#skin'))
    await w.keyboard.press('Escape')
    await w.locator('#quick').waitFor({ state: 'detached' })
    console.log('PASS skin dialog owns shortcuts only while visible')
    await click('nav:recent')
    for (const tab of [2, 1]) {
      await click('recentTab:' + tab)
      await expect('[data-act="recentLogin:' + (tab - 1) + '"]')
    }
    await click('recentTab:0')
    await expect('.row.current')
    await click('settings')
    for (const k of ['report0', 'report1']) {
      const check = w.locator('[data-opt=' + k + ']')
      assert(!(await check.isChecked()))
      await check.check()
      await w.waitForFunction((k) => JSON.parse(localStorage.preferences)[k], k)
      await check.uncheck()
      await w.waitForFunction((k) => !JSON.parse(localStorage.preferences)[k], k)
    }
    await click('lyrics')
    await shot('v25-light')
    await click('desktop')
    await wait(720)
    const overlay = app.windows().find((x) => x !== w)
    assert(overlay)
    await overlay.waitForFunction(() => document.body.style.fontFamily.includes('PTCaption'))
    await click('desktop')
    console.log(
      'PASS skin, undo, comparison, fonts, wallpaper, file compatibility, controls, recent sources, independent reporting and overlay',
    )
    assert.deepEqual(errors, [])
  } finally {
    await app.close()
  }
}
run()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => fs.rmSync(tmp, { recursive: true, force: true }))
