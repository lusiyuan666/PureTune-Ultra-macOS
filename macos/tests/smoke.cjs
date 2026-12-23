// Playwright operates a separate profile with generated silent media.
// No cloud writes, personal files, or signed-in music accounts are used.
const { _electron } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path')
const temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'PureTune-'))
const { fixture } = require('./support.cjs')
const folder = fixture(temp)
const exe = process.env.PURETUNE_EXE
const capture = path.resolve('.build/screens')
fs.mkdirSync(capture, { recursive: true })
async function launch() {
  return _electron.launch({
    executablePath:
      exe ||
      process.env.ELECTRON ||
      path.resolve('.build/vendor/electron/Electron.app/Contents/MacOS/Electron'),
    args: [...(exe ? [] : [path.resolve('.')]), '--user-data-dir=' + path.join(temp, 'profile')],
    timeout: 25000,
  })
}
async function run() {
  const app = await launch(),
    errors = []
  try {
    const w = await app.firstWindow()
    w.setDefaultTimeout(6500)
    w.on('pageerror', (e) => errors.push(e.message))
    w.on('console', (m) => {
      if (m.type() === 'error') console.log('console', m.text().slice(0, 170))
    })
    const rpc = (op, args) => w.evaluate(([op, args]) => window.pure.invoke(op, args), [op, args])
    const click = (act) => w.locator(`[data-act="${act}"]:not([inert] *):visible`).first().click()
    const wait = (ms) => w.waitForTimeout(ms)
    const shot = async (name) => {
      await w.mouse.move(4, 140)
      await wait(510)
      await w.screenshot({ path: path.join(capture, name + '.png'), scale: 'css' })
    }
    const state = async () => (await rpc('state')).state
    await w.locator('nav button').first().waitFor()
    await rpc('volume', { value: 0 })
    await wait(1800)
    await shot('home')
    await click('nav:local')
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
    }, folder)
    await click('folder')
    await w.locator('#rows .song').first().waitFor()
    const songs = (await rpc('local')).songs
    assert.equal(songs.length, 4)
    await click('section:1')
    await w.locator('.grid .tile').first().waitFor()
    await click('section:2')
    await w.locator('.grid .tile').first().waitFor()
    await click('section:0')
    await w.locator('#rows .song').first().waitFor()
    await w.locator('#filter').fill('02')
    assert.equal(await w.locator('#rows .song').count(), 1)
    await w.locator('#filter').fill('')
    await click('batch')
    await click('checkAll')
    await click('append')
    await w.locator('#batch').waitFor({state:'hidden'})
    assert.equal((await rpc('state')).queue.length, 4)
    await click('all')
    await w.waitForFunction(() => document.body.classList.contains('playing'))
    await wait(490)
    assert((await state()).position > 0.18)
    await shot('library')
    await click('lyrics')
    await w.locator('.line.active').waitFor()
    await shot('lyrics')
    assert((await w.locator('.line.active').innerText()).length > 1)
    const transitions = await w.evaluate(async () => {
      const panel = document.querySelector('#immersive')
      const shell = document.querySelector('#shell')
      const line = document.querySelector('#lines .line')
      const opacity = () => Number(getComputedStyle(panel).opacity)
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
      const pause = () => new Promise((resolve) => setTimeout(resolve, 65))
      let valid = true
      for (let cycle = 0; cycle < 4; cycle++) {
        document.querySelector('#lyricTools [data-act=lyrics]').click()
        await pause()
        valid &&= !shell.inert && panel.inert && getComputedStyle(shell).visibility === 'visible'
        const before = opacity()
        document.querySelector('#player [data-act=lyrics]').click()
        const after = opacity()
        valid &&= shell.inert && !panel.inert && getComputedStyle(shell).visibility === 'visible'
        valid &&= reduced || Math.abs(before - after) < 0.05
        await pause()
      }
      await Promise.allSettled(panel.getAnimations().map((a) => a.finished))
      return valid && opacity() === 1 && line.isConnected
    })
    assert(transitions, 'Rapid lyric reversals must preserve opacity, page and lyric nodes')
    await click('bigger')
    await click('smaller')
    await click('sync')
    await click('offset:track/1')
    await w.keyboard.press('Escape')
    await click('queue')
    await shot('lyricQueue')
    assert(await w.locator('#lyricTools').evaluate((el) => el.getBoundingClientRect().top >= 0))
    await click('queue')
    await click('desktop')
    await wait(600)
    assert.equal(app.windows().length, 2)
    await click('desktop')
    // Native transitions can outlast a fixed animation delay, especially during
    // desktop lyric panel teardown. Always inspect the actual main window.
    const native = await app.browserWindow(w)
    const allowInactive = process.env.TEST_INACTIVE_SPACE === '1'
    const initialBounds = await native.evaluate((win) => win.getBounds())
    async function fullscreen(expected) {
      for (let poll = 0; poll < 60; poll++) {
        const [regular, simple] = await native.evaluate((win) => [
          win.isFullScreen(),
          win.isSimpleFullScreen(),
        ])
        if (expected && (regular || (allowInactive && simple))) {
          console.log('entered', regular ? 'native Space' : 'simple fullscreen on inactive Space')
          return
        }
        if (!expected && !regular && !simple) return
        await wait(140)
      }
      assert.fail('native full screen did not reach ' + expected)
    }
    await click('full')
    await fullscreen(true)
    await w.keyboard.press('Escape')
    await fullscreen(false)
    assert(
      await w.evaluate(
        () => document.querySelector('#shell').inert && !document.querySelector('#immersive').inert,
      ),
      'First Escape should leave fullscreen without closing the lyrics page',
    )
    await click('full')
    await fullscreen(true)
    await click('lyrics')
    await fullscreen(false)
    await w.waitForFunction(() => {
      const p = getComputedStyle(document.querySelector('#immersive'))
      return p.opacity === '0' && p.visibility === 'hidden' && !document.querySelector('#shell').inert
    })
    if (allowInactive) assert.deepEqual(await native.evaluate((win) => win.getBounds()), initialBounds)
    console.log('PASS rapid lyric reversals and fullscreen return')
    await click('queue')
    await w.locator('#drawer .qrow').first().waitFor()
    await shot('queue')
    const k = songs[2].key
    await click('soon:' + k)
    assert.equal((await rpc('state')).queue[1].key, k)
    await click('remove:' + k)
    assert.equal((await rpc('state')).queue.length, 3)
    await w.locator('#drawer [data-act=queue]').click()
    await click('next')
    await wait(400)
    assert.equal((await state()).track.key, songs[1].key)
    await click('previous')
    await wait(400)
    await w.keyboard.press('Space')
    await wait(500)
    assert.equal((await state()).playing, false)
    await click('settings')
    await shot('settings')
    await w.locator('[data-opt="theme"]').selectOption('dark')
    await click('nav:home')
    await wait(1200)
    await shot('dark')
    assert.equal(
      await w.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--sky').trim()),
      '#244556',
    )
    await click('collapse')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 590))
    await wait(600)
    await shot('compact')
    await click('collapse')
    await click('source:1')
    await wait(1200)
    await w.locator('#query').fill('古典音乐')
    await w.locator('#query').press('Enter')
    if (process.env.LIVE) {
      await w.locator('#rows .song').first().waitFor({ timeout: 20000 })
      await shot('search')
    }
    await rpc('seek', { value: 7 })
    assert.deepEqual(errors, [])
    console.log(
      'PASS window, navigation, local import, filters, groups, batch, playback, lyrics, overlay, full screen, queue, theme, compact layout',
    )
  } finally {
    await app.close()
  }
  const second = await launch()
  try {
    const w = await second.firstWindow()
    await w.locator('nav button').first().waitFor()
    const res = await w.evaluate(() => window.pure.invoke('state'))
    assert.equal(res.queue.length, 3)
    assert(!res.state.playing)
    assert(Math.abs(res.state.position - 7) < 0.5)
    assert.equal(await w.evaluate(() => JSON.parse(localStorage.preferences).source), 1)
    console.log('PASS cold restart, restored queue, source and playhead without autoplay')
  } finally {
    await second.close()
  }
}
run()
  .then(() => fs.rmSync(temp, { recursive: true, force: true }))
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
