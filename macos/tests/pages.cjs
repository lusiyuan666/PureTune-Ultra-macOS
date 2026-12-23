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
    await click('nav:daily')
    await expect('main [data-act=login]')
    await click('nav:radio')
    await expect('main [data-act=login]')
    await click('nav:collection')
    await expect('main [data-act=login]')
    await click('nav:local')
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
    }, folder)
    await click('folder')
    await expect('#rows .song')
    await click('batch')
    await w.locator('#rows .row').first().click()
    await w
      .locator('#rows .row')
      .nth(2)
      .click({ modifiers: ['Shift'] })
    assert.match(await w.locator('#batch').innerText(), /3 首/)
    await click('batch')
    await click('shuffleAll')
    await w.waitForFunction(() => document.body.classList.contains('playing'))
    assert.equal((await rpc('state')).state.mode, 2)
    await w.locator('#filter').fill('no-songs')
    await click('locate')
    assert.equal(await w.locator('#filter').inputValue(), '')
    await click('nav:recent')
    await expect('.row.current')
    await click('nav:queue')
    await expect('#rows .song')
    assert.equal(await w.locator('#rows .song').count(), 4)
    await w.keyboard.press('Meta+[')
    await expect('[data-act="nav:recent"].chosen')
    await w.keyboard.press('Meta+]')
    await expect('[data-act="nav:queue"].chosen')
    await click('collapse')
    await w.locator('body.collapsed').waitFor()
    await click('collapse')
    console.log('PASS login gates, range selection, shuffle, locate, recent, playlist')
    if (process.env.STRICT_HOG) {
      await click('exclusive')
      await w.waitForFunction(
        () => document.querySelector('#player [data-act=exclusive]').textContent === '独占 · 开',
      )
      await wait(1750)
      assert((await rpc('state')).state.active)
      await click('queue')
      const toggleDrawer = w.locator('#drawer [data-act=exclusive]')
      await toggleDrawer.click()
      await w.waitForFunction(
        () => document.querySelector('#drawer [data-act=exclusive]').textContent === '独占 · 关',
      )
      await wait(500)
      await toggleDrawer.click()
      await w.waitForFunction(
        () => document.querySelector('#drawer [data-act=exclusive]').textContent === '独占 · 开',
      )
      await w.locator('#drawer [data-act=queue]').click()
      await click('toggle')
      await wait(700)
      const paused = (await rpc('state')).state
      assert(paused.exclusive && !paused.active)
      await click('toggle')
      await wait(950)
      assert((await rpc('state')).state.active)
    }
    await click('lyrics')
    await expect('.line.active')
    if (process.env.STRICT_HOG) {
      await click('exclusive')
      await wait(350)
      const shared = (await rpc('state')).state
      assert(shared.playing && !shared.active && !shared.exclusive)
      console.log('PASS player exclusive, idle release, resumed ownership, immersive toggle')
    }
    await click('coverFocus')
    await wait(610)
    assert(await w.locator('#rolling').evaluate((el) => el.inert))
    await shot('cover-focus')
    await wait(4300)
    assert(await w.locator('body').evaluate((el) => el.classList.contains('idle')))
    await w.mouse.move(240, 90)
    await click('coverFocus')
    await click('desktop')
    await wait(560)
    const overlay = app.windows().find((x) => x !== w)
    assert(overlay)
    await overlay.waitForFunction(() => document.querySelector('#text').textContent.length > 0)
    await click('lock')
    await click('lock')
    await click('desktop')
    await click('lyrics')
    await click('settings')
    await expect('#metrics')
    if (process.env.STRICT_HOG) {
      await w.locator('[data-opt=exclusive]').check()
      await wait(1800)
      assert((await rpc('state')).state.active)
      await w.locator('[data-opt=exclusive]').uncheck()
      await wait(450)
      const settingsShared = (await rpc('state')).state
      assert(settingsShared.playing && !settingsShared.active && !settingsShared.exclusive)
      console.log('PASS settings exclusive')
    }
    for (const [k, v] of Object.entries({
      palette: 'Dynamic',
      glass: 2,
      captionStyle: 'classic',
      fade: 400,
      fps: 60,
      backdrop: 'color',
    })) {
      await w.locator(`[data-opt="${k}"]`).selectOption(String(v))
      await wait(90)
    }
    await click('changes')
    await expect('dialog[open]')
    await click('closeDialog')
    const timing = async (button, label, clockShift) => {
      await click('timing:' + button)
      // Displayed delay and the offset applied to the running lyric clock have opposite signs.
      assert.equal((await w.locator('[data-act="timing:0"]').textContent()).trim(), label)
      assert.equal(await w.evaluate(() => JSON.parse(localStorage.preferences).delay), clockShift)
    }
    await timing(1, '0.1 秒', -1)
    await timing(0, '0.0 秒', 0)
    await timing(-1, '-0.1 秒', 1)
    await timing(0, '0.0 秒', 0)
    await w.evaluate(() => (document.querySelector('main').scrollTop = 0))
    await w.waitForFunction(() => !document.querySelector('#toast').classList.contains('show'))
    await shot('preferences')
    await w.locator('[data-opt=palette]').selectOption('adaptive')
    await w.locator('[data-opt=fade]').selectOption('160')
    await w.keyboard.press('Escape')
    await expect('[data-act="nav:queue"].chosen')
    await click('nav:home')
    console.log('PASS cover focus, idle controls, caption, click through, settings')
    if (process.env.LIVE) {
      for (const source of [0, 1]) {
        if (source) await click('source:1')
        await expect('#releases .release')
        await expect('#hero h1')
        await w.locator('#hero').click({ position: { x: 21, y: 38 } })
        await expect('#rows .song')
        await click('back')
        await w.locator('#query').fill('周杰伦')
        await expect('#suggestions button')
        await w.locator('#query').press('Enter')
        await expect('#rows .song')
        await expect('#artists button')
        await shot('search-' + source)
        await w.locator('#artists button').first().click()
        await expect('.artistBanner')
        await click('bio')
        await expect('#bio')
        await click('closeDialog')
        await shot('artist-' + source)
        await w.locator('#rows .row [data-act^="album:"]').first().click()
        await expect('#rows .song')
        await shot('album-' + source)
        const list = await rpc('search', { text: '古典音乐', source })
        const track = list.find((t) => t.fee !== 1 && t.cover)
        assert(track)
        const ok = await rpc('select', { key: track.key, keys: [track.key] })
        assert(ok)
        await w.waitForFunction((key) => document.querySelector('#backdrop').dataset.track === key, track.key)
        await click('nav:home')
        await expect('#releases .release')
        await expect('#recommend .tile')
        await wait(700)
        await shot('live-' + source)
        await click('lyrics')
        await wait(1300)
        await shot('immersive-' + source)
        await click('lyrics')
        await w.locator('#recommend .tile').first().click()
        await expect(source ? 'main [data-act=login]' : '#rows .song')
        await click('nav:home')
        console.log('PASS online ' + source + ' suggestions, artist, album, cover palette, song, list')
      }
    }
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
