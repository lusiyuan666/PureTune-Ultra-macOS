const waitForResult = require('./wait-for-result.cjs')
// Drive the frameless desktop window, without changing the installed profile.
const assert = require('node:assert/strict')
const run = require('./playback-fixture.cjs')
const fs = require('node:fs')
const loadAppKit = require('./appkit-fixture.cjs')
run(async ({ app, w, win, click, rpc, wait }) => {
  w.setDefaultTimeout(7000)
  await rpc('toggle')
  await rpc('seek', { value: 0 })
  await click('lyrics')
  await w.locator('.line.active').waitFor()
  await loadAppKit(app)
  const opening = app.waitForEvent('window', { timeout: 8500 })
  await click('desktop')
  const other = await opening
  await other.waitForURL('**/caption.html')
  other.setDefaultTimeout(6500)
  const errors = []
  other.on('pageerror', (e) => errors.push(e.message))
  const overlay = await app.browserWindow(other)
  const text = () => other.locator('#text').innerText()
  const status = async (id, value) =>
    other.waitForFunction(
      ([id, value]) => document.getElementById(id)?.getAttribute('aria-pressed') === String(value),
      [id, value],
    )
  const press = async (id) => {
    const control = other.locator('#' + id)
    await control.hover()
    await control.click()
  }
  const wheel = (metaKey = false) =>
    other.evaluate(
      (metaKey) => window.dispatchEvent(new WheelEvent('wheel', { deltaY: 90, metaKey, cancelable: true })),
      metaKey,
    )
  const font = (size) => other.waitForFunction((px) => parseFloat(document.body.style.fontSize) === px, size)
  const saved = () => w.evaluate(() => JSON.parse(localStorage.getItem('preferences')))
  await other.waitForFunction(() => document.getElementById('text')?.textContent.includes('晚风'))
  const original = await text()
  const bounds = () => overlay.evaluate((x) => x.getBounds())
  const drag = async (edge, x, y) => {
    const grip = await other.locator('[data-edge="' + edge + '"]').boundingBox()
    const a = grip.x + grip.width / 2,
      b = grip.y + grip.height / 2
    await other.mouse.move(a, b)
    await other.mouse.down()
    // Playwright moves relative to the window. Recompute its origin when a
    // north/west resize moves that window under a fixed desktop coordinate.
    const origin = await bounds()
    for (let i = 1; i <= 4; i++) {
      const at = await bounds()
      await other.mouse.move(a + (x * i) / 4 + origin.x - at.x, b + (y * i) / 4 + origin.y - at.y)
      await wait(65)
    }
    const last = await bounds()
    await other.mouse.move(a + x + origin.x - last.x, b + y + origin.y - last.y)
    await other.mouse.up()
    await wait(160)
  }
  const start = await bounds()
  await drag('nw', -64, -56)
  const expanded = await bounds()
  assert.equal(expanded.width, start.width + 64)
  assert.equal(expanded.height, start.height + 56)
  assert.equal(expanded.x + expanded.width, start.x + start.width)
  assert.equal(expanded.y + expanded.height, start.y + start.height)
  assert.equal(await other.locator('.edge').count(), 8)
  assert.equal(await other.locator('#after .neighbor').count(), 5)
  assert.deepEqual(
    await other
      .locator('#after .neighbor')
      .evaluateAll((rows) => rows.map((e) => Number(getComputedStyle(e).opacity))),
    [0.5, 0.34, 0.22, 0.14, 0.14],
  )
  console.log('PASS native caption resize from corner, bounded neighbors and depth')

  assert(await overlay.evaluate((x) => x.isAlwaysOnTop()))
  await press('pin')
  await status('pin', false)
  assert(!(await overlay.evaluate((x) => x.isAlwaysOnTop())))
  await press('pin')
  await status('pin', true)
  assert(await overlay.evaluate((x) => x.isAlwaysOnTop()))
  await press('larger')
  await font(26)
  await wheel(true)
  await font(24)
  await press('translate')
  await status('translate', false)
  assert.equal((await saved()).translate, false)
  await press('style')
  await status('style', false)
  const classic = await bounds()
  assert.equal(classic.width, 820)
  assert.equal(classic.height, 148)
  assert(Math.abs(classic.x + classic.width / 2 - expanded.x - expanded.width / 2) < 2)
  assert(Math.abs(classic.y + classic.height / 2 - expanded.y - expanded.height / 2) < 2)
  await drag('e', -40, 0)
  const compact = await bounds()
  assert.deepEqual(compact, { ...classic, width: classic.width - 40 })
  await other.evaluate(() => {
    const text = document.getElementById('text')
    const observer = new MutationObserver(() => {
      const animation = text.getAnimations().find((a) => a.id === 'classic-line')
      if (!animation) return
      requestAnimationFrame((frame) => {
        window.lastClassic = {
          frames: animation.effect.getKeyframes(),
          ms: animation.effect.getTiming().duration,
          pending: animation.pending,
          started: animation.startTime !== null && animation.startTime <= frame + 1,
        }
      })
      observer.disconnect()
    })
    observer.observe(text, { childList: true })
  })
  await rpc('seek', { value: 4 })
  await other.waitForFunction(() => document.getElementById('text').textContent.includes('海面'))
  await other.waitForFunction(() => !!window.lastClassic)
  const intro = await other.evaluate(() => window.lastClassic)
  assert.equal(intro.pending, false, 'classic caption must start on its first frame')
  assert(intro.started)
  assert.equal(intro.ms, 200)
  assert.equal(Number(intro.frames[0].opacity), 0.35)
  assert.equal(intro.frames[0].transform, 'translateY(8px)')
  await rpc('seek', { value: 0 })
  await other.waitForFunction((s) => document.getElementById('text').textContent === s, original)
  await press('smaller')
  await font(22)
  await other.locator('#opacity').evaluate((el) => {
    el.value = '73'
    el.dispatchEvent(new Event('input'))
    el.dispatchEvent(new Event('change'))
  })
  await w.waitForFunction(() => JSON.parse(localStorage.getItem('preferences')).captionOpacity === 73)
  await press('style')
  await status('style', true)
  await font(24)
  await wait(340)
  assert.deepEqual(await bounds(), {
    ...expanded,
    x: Math.round(compact.x + (compact.width - expanded.width) / 2),
    y: Math.round(compact.y + (compact.height - expanded.height) / 2),
  })
  console.log('PASS independent desktop dimensions, center retention and classic 200 ms easing')
  assert(
    await other.evaluate(() => {
      const b = document.querySelector('nav').getBoundingClientRect()
      return (
        b.left >= 0 &&
        b.right <= innerWidth &&
        getComputedStyle(document.querySelector('main')).opacity === '0.73'
      )
    }),
  )
  fs.mkdirSync('.build/screens', { recursive: true })
  await other.screenshot({ path: '.build/screens/caption-tools.png', scale: 'css' })
  await drag('e', 300 - expanded.width, 0)
  assert.equal((await bounds()).width, 300)
  const controls = other.locator('nav')
  await controls.hover()
  await wait(280)
  const fits = await controls.evaluate((nav) => {
    const r = nav.getBoundingClientRect()
    return [...nav.querySelectorAll('button,input')].every((el) => {
      const b = el.getBoundingClientRect()
      return b.left >= r.left && b.right <= r.right && b.width >= 18
    })
  })
  assert(fits, 'caption controls clipped at minimum width')
  await other.screenshot({ path: '.build/screens/caption-narrow.png', scale: 'css' })
  await drag('e', expanded.width - 300, 0)
  assert.equal((await bounds()).width, expanded.width)
  const watchScroll = () =>
    other.evaluate(() => {
      window.lastScroll = null
      const observer = new MutationObserver(() => {
        const animation = document
          .querySelector('main')
          .getAnimations()
          .find((a) => a.id === 'caption-scroll')
        if (!animation) return
        const timing = animation.effect.getTiming()
        requestAnimationFrame((frame) => {
          const pending = animation.pending
          const started = animation.startTime !== null && animation.startTime <= frame + 1
          const first = animation.currentTime
          requestAnimationFrame(() => {
            window.lastScroll = {
              pending,
              started,
              advanced: first !== null && animation.currentTime > first,
              duration: timing.duration,
              easing: timing.easing,
            }
          })
        })
        observer.disconnect()
      })
      observer.observe(document.getElementById('text'), { childList: true })
    })
  await watchScroll()
  await rpc('seek', { value: 4 })
  await other.waitForFunction(() => !!window.lastScroll)
  const scroll = await other.evaluate(() => window.lastScroll)
  assert.equal(scroll.pending, false, 'caption scroll must start on its first frame')
  assert(scroll.started && scroll.advanced, 'second frame must advance the caption animation')
  console.log('PASS classic and immersive caption start time on the first visible frame')
  assert(scroll.duration > 130 && scroll.duration < 420 && scroll.easing.startsWith('linear('))
  await wait(400)
  assert(
    await other.evaluate(() => {
      const rect = document.getElementById('text').getBoundingClientRect()
      const view = document.getElementById('viewport').getBoundingClientRect()
      return Math.abs(rect.top + rect.height / 2 - view.top - view.height / 2) < 1
    }),
  )
  await other.emulateMedia({ reducedMotion: 'reduce' })
  await rpc('seek', { value: 0 })
  await other.waitForFunction((s) => document.getElementById('text').textContent === s, original)
  assert.equal(await other.locator('main').evaluate((el) => el.getAnimations().length), 0)
  await other.emulateMedia({ reducedMotion: 'no-preference' })
  console.log('PASS 300 px controls, centered scrolling and reduced motion')
  // A hidden main window must not prevent a visible overlay on its own
  // screen from requesting a clock for wheel movement. Keep audio paused.
  await win.evaluate((m) => m.close())
  await wait(840)
  const canRequest = await app.evaluate(
    ({ screen, nativeTheme }) =>
      screen.getAllDisplays().length === 1 &&
      +process.getSystemVersion().split('.')[0] >= 14 &&
      !nativeTheme.shouldUseReducedMotion,
  )
  await watchScroll()
  await wheel()
  await other.waitForFunction(() => document.getElementById('text').textContent.includes('海面'))
  const scrolling = await rpc('metrics')
  assert.equal(scrolling.linkTarget, 0)
  if (
    canRequest &&
    scrolling.budget.fast &&
    scrolling.hz > 60 &&
    !(await w.evaluate(() => document.documentElement.classList.contains('energySaver')))
  )
    assert.equal(scrolling.captionTarget, scrolling.hz)
  await other.waitForFunction(() => !!window.lastScroll)
  const browsing = await other.evaluate(() => window.lastScroll)
  assert.equal(browsing.duration, 130)
  assert(!browsing.pending && browsing.started && browsing.advanced, 'wheel scroll repeated its start')
  console.log('PASS caption wheel advances on the second frame with the main window hidden')
  assert((await rpc('state')).state.position < 1)
  await wait(650)
  assert.equal((await rpc('metrics')).captionTarget, 0)
  console.log('PASS standalone caption request and release', scrolling.captionTarget)
  await app.evaluate(({ app }) => app.emit('activate'))
  await other.waitForFunction((s) => document.getElementById('text').textContent === s, original)
  const track = (await rpc('state')).state.track.key
  await press('toggle')
  await status('toggle', true)
  await press('next')
  await waitForResult(w, async (k) => (await window.pure.invoke('state')).state.track.key !== k, track)
  await press('previous')
  await waitForResult(w, async (k) => (await window.pure.invoke('state')).state.track.key === k, track)
  await win.evaluate((m) => m.close())
  await wait(450)
  assert.equal(await win.evaluate((m) => m.isVisible()), false)
  assert(await overlay.evaluate((m) => globalThis.testMenu.doubleClick(m.getNativeWindowHandle())))
  await wait(600)
  assert(await win.evaluate((m) => m.isVisible()), 'AppKit double-click did not restore the main window')
  await win.evaluate((m) => m.close())
  await wait(450)
  assert.equal(await win.evaluate((m) => m.isVisible()), false)
  await press('restore')
  await wait(500)
  assert(await win.evaluate((m) => m.isVisible()))
  await press('lock')
  await other.locator('body.locked').waitFor()
  assert((await saved()).clickThrough)
  assert.equal(
    await overlay.evaluate((m) => globalThis.testMenu.doubleClick(m.getNativeWindowHandle())),
    false,
  )
  assert.equal(
    await other.locator('[data-edge=se]').evaluate((e) => getComputedStyle(e).pointerEvents),
    'none',
  )
  console.log('PASS AppKit double-click restore and locked edges')
  await click('lock')
  await other.locator('body:not(.locked)').waitFor()
  await click('lyrics')
  await wait(690)
  await click('settings')
  const pin = w.locator('[data-runtime=pinCaptions]')
  await pin.waitFor()
  assert(await pin.isChecked())
  await pin.uncheck()
  await status('pin', false)
  await press('pin')
  await w.waitForFunction(() => document.querySelector('[data-runtime=pinCaptions]').checked)
  assert.equal(await w.locator('[data-opt=captionOpacity]').inputValue(), '73')
  await press('dismiss')
  await wait(430)
  assert(other.isClosed())
  const stored = await app.evaluate(({ app }) => {
    const file = process.getBuiltinModule('path').join(app.getPath('userData'), 'Library', 'caption.json')
    return JSON.parse(process.getBuiltinModule('fs').readFileSync(file, 'utf8')).sizes
  })
  assert.deepEqual(stored.immersive, { width: expanded.width, height: expanded.height })
  assert.deepEqual(stored.classic, { width: compact.width, height: compact.height })
  assert.deepEqual(errors, [])
  console.log(
    'PASS desktop controls, both pin paths, hover geometry, mode sizes, opacity, non-seeking browse, automatic return, media controls, restore and click through',
  )
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
