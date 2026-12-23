const waitForResult = require('./wait-for-result.cjs')
// Real window geometry, including the auto-hide timer and compositor transitions.
const { _electron } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pt-immersive-'))
async function run() {
  const bin = process.env.PURETUNE_EXE
  const app = await _electron.launch({
    executablePath:
      bin ||
      process.env.ELECTRON ||
      path.resolve('.build/vendor/electron/Electron.app/Contents/MacOS/Electron'),
    args: [...(bin ? [] : [path.resolve('.')]), '--user-data-dir=' + root],
    timeout: 28000,
  })
  try {
    const w = await app.firstWindow()
    w.setDefaultTimeout(9500)
    const errors = []
    w.on('pageerror', (e) => errors.push(e.message))
    const win = await app.browserWindow(w)
    const click = (key) =>
      w
        .locator('[data-act="' + key + '"]:not([inert] *):visible')
        .first()
        .click()
    const wait = (ms) => w.waitForTimeout(ms)
    const metrics = () =>
      w.evaluate(() => {
        const box = (sel) => document.querySelector(sel).getBoundingClientRect()
        const opacity = (sel) => +getComputedStyle(document.querySelector(sel)).opacity
        const cover = box('#large')
        return {
          w: innerWidth,
          h: innerHeight,
          x: cover.x + cover.width / 2,
          y: cover.top,
          bottom: cover.bottom,
          title: box('#meta h2').top,
          artist: box('#meta button').top,
          end: box('#meta button').bottom,
          transport: box('#transport').top,
          edge: box('#transport').bottom,
          bar: opacity('#transport'),
          album: opacity('#meta button:last-child'),
          tools: opacity('#lyricTools'),
          lyrics: box('#rolling').top,
          hidden: document.body.classList.contains('idle'),
        }
      })
    const near = (a, b, label) => assert(Math.abs(a - b) < 1, label + ' ' + a + ' vs ' + b)
    await w.locator('nav button').first().waitFor()
    await w.evaluate(() => window.pure.invoke('volume', { value: 0 }))
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
    }, require('./support.cjs').fixture(root))
    await click('nav:local')
    await click('folder')
    await w.locator('#rows .song').first().waitFor()
    await click('all')
    await click('lyrics')
    await w.locator('.line.active').waitFor()
    await w.evaluate(() => {
      document.addEventListener('pointermove', (e) => {
        window.lastTestPoint = [e.clientX, e.clientY]
      })
    })
    const measure = async (label) => {
      await w.mouse.move(17, 140)
      await wait(680)
      const active = await metrics()
      assert(!active.hidden && active.bar === 1 && active.tools === 1)
      await w.locator('body.idle').waitFor()
      await wait(690)
      const idle = await metrics()
      console.log(label, JSON.stringify({ active, idle }))
      assert.equal(active.w, idle.w)
      assert.equal(active.h, idle.h)
      for (const k of ['y', 'title', 'artist']) near(idle[k] - active[k], 44, k)
      near(idle.lyrics, active.lyrics, 'lyrics')
      near(idle.transport, active.transport, 'transport')
      assert(idle.bar === 0 && idle.tools === 0 && idle.album === 0)
      assert(
        active.edge < active.h && active.y >= active.lyrics && idle.title > idle.bottom && idle.end < idle.h,
      )
      assert(Math.abs((idle.y + idle.end - idle.h) / 2) < idle.h * 0.1, 'idle group away from center')
      if (label.endsWith('focus')) near(idle.x, idle.w / 2, 'focus center')
      const [mx, my] = await w.evaluate(() => window.lastTestPoint)
      await w.mouse.move(mx + 1, my + 1)
      assert((await metrics()).hidden, 'one-pixel jitter woke up controls')
      await w.mouse.move(35, 190)
      await wait(450)
      const back = await metrics()
      assert(!back.hidden && back.tools === 1 && back.bar === 1)
      for (const k of ['y', 'title', 'artist']) near(back[k], active[k], 'restored ' + k)
    }
    await win.evaluate((win) => win.setSize(1300, 820))
    await measure('lyrics')
    await click('coverFocus')
    await measure('focus')
    await click('coverFocus')
    await win.evaluate((win) => win.setSize(900, 590))
    await measure('compact')
    await win.evaluate((win) => win.setSize(1660, 590))
    await click('coverFocus')
    await measure('wide-focus')
    await click('coverFocus')
    // The renderer updates its button optimistically. Do not compare windowed
    // coordinates against a later, fullscreen idle frame.
    const ready = async (want) => {
      for (let i = 0; i < 60; i++) {
        const [native, simple] = await win.evaluate((win) => [win.isFullScreen(), win.isSimpleFullScreen()])
        if (!want && !native && !simple) return
        if (want && (native || (simple && process.env.TEST_INACTIVE_SPACE === '1'))) {
          console.log('immersive window', simple ? 'simple fullscreen' : 'native fullscreen')
          return
        }
        await wait(140)
      }
      assert.fail('The window failed to reach the requested fullscreen state')
    }
    await click('full')
    await ready(true)
    await waitForResult(w, async () => (await import('./player.js')).ctx.full)
    await wait(800)
    await measure('fullscreen')
    await click('full')
    await ready(false)
    await waitForResult(w, async () => !(await import('./player.js')).ctx.full)
    await wait(650)
    await click('queue')
    await w.locator('#lyricQueue button.qheart').first().waitFor()
    const marker = await w.locator('#lyricQueue .current b').first().evaluate((title) => {
      const style = getComputedStyle(title, '::before')
      return { content: style.content, width: parseFloat(style.borderLeftWidth) }
    })
    assert(marker.content === '""' && marker.width > 0, 'play marker must be visible without a symbol font')
    const colors = await w.evaluate(async () => {
      const root = document.querySelector('#immersive')
      const heart = document.querySelector('#lyricQueue button.qheart:not(.loved)')
      const before = root.style.getPropertyValue('--lyric-text')
      const samples = []
      try {
        for (const color of ['#ffffff', '#161618']) {
          root.style.setProperty('--lyric-text', color)
          // The theme and the button can transition independently.
          const until = performance.now() + 2200
          do {
            await new Promise(requestAnimationFrame)
            if (getComputedStyle(root).color === getComputedStyle(heart).color) break
          } while (performance.now() < until)
          samples.push([getComputedStyle(root).color, getComputedStyle(heart).color])
        }
      } finally {
        if (before) root.style.setProperty('--lyric-text', before)
        else root.style.removeProperty('--lyric-text')
      }
      return samples
    })
    assert.notEqual(colors[0][0], colors[1][0])
    for (const [label, heart] of colors) assert.equal(heart, label, 'queue hearts follow the lyrics theme')
    console.log('PASS queue heart contrast in light and dark lyrics')
    await wait(3800)
    assert(!(await metrics()).hidden)
    await click('queue')
    await w.locator('body.idle').waitFor()
    await wait(110)
    await w.mouse.move(110, 222)
    await wait(500)
    const reversed = await metrics()
    assert(!reversed.hidden && reversed.bar === 1)
    assert.deepEqual(errors, [])
    console.log('PASS idle slide, focus, compact, fullscreen, queue and mid-slide reversal')
  } finally {
    await app.close()
  }
}
run()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => fs.rmSync(root, { recursive: true, force: true }))
