const assert = require('node:assert/strict')
const fixture = require('./playback-fixture.cjs')
async function checkSwitches(w) {
  const switches = await w.locator('.performance input[role="switch"]').evaluateAll((items) =>
    items
      .filter((el) => el.getClientRects().length)
      .map((el) => {
        const track = el.getBoundingClientRect()
        const label = el.closest('label')
        const knob = getComputedStyle(el, '::before')
        const knobX =
          parseFloat(getComputedStyle(el).paddingLeft) +
          (knob.transform === 'none' ? 0 : new DOMMatrixReadOnly(knob.transform).e)
        const note = label.querySelector('small')
        let stacked = true
        if (note?.textContent) {
          const range = document.createRange()
          range.selectNodeContents(label.firstChild)
          const title = range.getBoundingClientRect()
          const detail = note.getBoundingClientRect()
          stacked =
            title.bottom <= detail.top + 1 &&
            Math.abs(title.left - detail.left) < 1 &&
            title.right < track.left &&
            detail.right < track.left
        }
        return {
          key: el.dataset.runtime || el.dataset.opt,
          width: track.width,
          height: track.height,
          right: track.right,
          contained: knobX >= 1.99 && knobX + parseFloat(knob.width) <= track.width - 1.99,
          stacked,
        }
      }),
  )
  assert(switches.some((s) => s.key === 'shareSystemPlayback'))
  assert(switches.some((s) => s.key === 'deferSystemCover'))
  for (const s of switches) {
    assert(s.width === 33 && s.height === 20 && s.contained, 'switch geometry ' + JSON.stringify(s))
    assert(s.stacked, 'switch description ' + s.key)
    assert(Math.abs(s.right - switches[0].right) <= 1, 'switch alignment ' + s.key)
  }
}
fixture(async ({ app, w, win, rpc, click, wait }) => {
  w.setDefaultTimeout(7000)
  const press = async (sel) => w.locator(sel).first().click()
  const shot = (n) => w.screenshot({ path: '.build/screens/' + n + '.png', scale: 'css' })
  await app.evaluate(({ dialog, ipcMain }) => {
    dialog.showOpenDialog = async () => ({
      filePaths: ['/Applications/Mock Game.app', '/Applications/mock game.app'],
    })
    globalThis.samples = 0
    globalThis.reads = { outputDevices: 0, mediaStatus: 0 }
    const listeners = [...ipcMain._invokeHandlers.entries()].filter(([k]) => k === 'invoke')
    for (const [k, fn] of listeners) {
      ipcMain.removeHandler(k)
      ipcMain.handle(k, (...args) => {
        if (args[1] === 'metrics') globalThis.samples++
        if (Object.hasOwn(globalThis.reads, args[1])) globalThis.reads[args[1]]++
        if (args[1] === 'runtimeOption' && globalThis.holdOption === args[2].key) {
          delete globalThis.holdOption
          return new Promise((resolve) => {
            globalThis.finishOption = () => {
              delete globalThis.finishOption
              resolve(fn(...args))
            }
          })
        }
        if (args[1] === 'runtimeOption' && globalThis.rejectOption === args[2].key) {
          delete globalThis.rejectOption
          throw Error('test rejected option')
        }
        return fn(...args)
      })
    }
  })
  const samples = () => app.evaluate(() => globalThis.samples)
  await click('settings')
  await w.locator('[data-profile=Adaptive][aria-pressed=true]').waitFor()
  const get = (sel) => w.locator(sel).first()
  await get('[data-cap=limit]').waitFor()
  await w.waitForFunction(() => !document.querySelector('#outputDevices').disabled)
  await w.evaluate(() => {
    const cap = document.querySelector('[data-cap=limit]')
    cap.value = '3.27' // An unfinished edit must survive unrelated setting changes.
    window.controls = [
      cap,
      ...document.querySelectorAll('#outputDevices, #settingSearch, .performance, #renderStatus'),
    ]
  })
  const reads = () => app.evaluate(() => ({ ...globalThis.reads }))
  const initialReads = await reads()
  for (const name of [
    'deferSystemCover',
    'loginHidden',
    'resumeAtLogin',
    'hideFullCaptions',
    'hideGameCaptions',
    'pinCaptions',
  ]) {
    const sw = get('[data-runtime=' + name + ']')
    assert(await sw.isChecked())
    await sw.click()
    await w.waitForFunction(
      (name) =>
        !document.querySelector('[data-runtime=' + name + ']')?.checked &&
        document.activeElement.dataset.runtime === name,
      name,
    )
  }
  const share = get('[data-runtime=shareSystemPlayback]')
  assert(await share.isChecked())
  await share.click()
  await w.locator('[data-runtime=deferSystemCover]').waitFor({ state: 'detached' })
  assert(!(await share.isChecked()))
  await share.click()
  await get('[data-runtime=deferSystemCover]').waitFor()
  assert(await share.isChecked())
  assert(!(await get('[data-runtime=deferSystemCover]').isChecked()))
  await press('[data-program=add]')
  await get('[data-program=remove]').waitFor()
  assert.equal(await w.locator('[data-program=remove]').count(), 1)
  assert.equal(await get('.profile-program span').innerText(), 'Mock Game.app')
  await press('[data-program=remove]')
  await w.locator('[data-program=remove]').waitFor({ state: 'detached' })
  for (const [name, variant] of Object.entries({
    Extreme: 'fast',
    Game: 'game',
    Balanced: 'balanced',
    Adaptive: 'fast',
  })) {
    await press('[data-profile=' + name + ']')
    await w.waitForFunction(
      ([n, v]) =>
        document.querySelector('[data-profile=' + n + ']')?.ariaPressed === 'true' &&
        document.documentElement.dataset.performance === v,
      [name, variant],
    )
    assert.equal((await rpc('metrics')).budget.game, name === 'Game')
  }
  const graphics = await app.evaluate(({ app, nativeTheme }) => ({
    enabled: app.getGPUFeatureStatus().gpu_compositing?.startsWith('enabled'),
    reduced: nativeTheme.prefersReducedTransparency,
  }))
  const status = async () => (await rpc('metrics')).displayMode.reason
  if (graphics.enabled) assert.notEqual(await status(), '图形加速受限')
  try {
    await app.evaluate(({ app }) => {
      globalThis.originalGpu = app.getGPUFeatureStatus
      app.getGPUFeatureStatus = () => ({ gpu_compositing: 'disabled_software' })
      app.emit('gpu-info-update')
    })
    if (!graphics.reduced) assert.equal(await status(), '图形加速受限')
    await app.evaluate(({ app }) => {
      app.getGPUFeatureStatus = () => ({ gpu_compositing: 'enabled' })
      app.emit('gpu-info-update')
    })
    assert.notEqual(await status(), '图形加速受限')
  } finally {
    await app.evaluate(({ app }) => {
      app.getGPUFeatureStatus = globalThis.originalGpu
      delete globalThis.originalGpu
      app.emit('gpu-info-update')
    })
  }
  console.log('PASS startup GPU status, temporary fallback and recovery without moving the window')
  await get('[data-runtime=presentation]').selectOption('standard')
  await w.waitForFunction(() => document.activeElement.dataset.runtime === 'presentation')
  assert.equal((await rpc('metrics')).displayMode.native, false)
  assert.equal(await get('[data-cap=limit]').inputValue(), '3.27', 'cache edit was discarded')
  assert.deepEqual(await reads(), initialReads, 'runtime controls must not rescan devices or media')
  assert(
    await w.evaluate(() => window.controls.length === 5 && window.controls.every((el) => el.isConnected)),
  )
  console.log('PASS runtime changes preserve unfinished cache edits, mounted controls and device lists')
  for (const rate of [90, 144, 165, 240, 360, 540, 0]) {
    await get('[data-opt=fps]').selectOption(String(rate))
    await w.waitForFunction((rate) => Number(document.querySelector('[data-opt=fps]').value) === rate, rate)
    assert.equal(await w.evaluate(async () => (await import('./player.js')).cfg.fps), rate)
  }
  await get('#metrics').scrollIntoViewIfNeeded()
  await w.waitForFunction(() => document.querySelector('#metrics')?.textContent.includes('CPU'))
  await w.waitForFunction(() => document.querySelector('#renderStatus')?.textContent.includes('窗口回调'))
  console.log('stats', await get('#performanceStatus').innerText())
  const sampled = await samples()
  assert(sampled > 0)
  await w.evaluate(() => {
    const el = document.querySelector('#renderStatus')
    window.rateLost = 0
    window.rateCheck = new MutationObserver(() => {
      if (!el.textContent.includes('窗口回调')) window.rateLost++
    })
    window.rateCheck.observe(el, { childList: true, characterData: true, subtree: true })
  })
  await wait(2550)
  assert((await samples()) > sampled, 'a second telemetry sample should be available')
  assert.equal(
    await w.evaluate(() => {
      window.rateCheck.disconnect()
      return window.rateLost
    }),
    0,
    'do not clear the completed callback measurement between samples',
  )
  await click('changes')
  await w.locator('dialog[open]').waitFor()
  await wait(450)
  const covered = await samples()
  await wait(2400)
  assert.equal(await samples(), covered, 'a dialog covering settings must suspend automatic samples')
  await click('closeDialog')
  await get('#metrics').scrollIntoViewIfNeeded()
  const live = get('[data-runtime=showResourceUsage]')
  assert(await live.isChecked())
  await live.click()
  await w.locator('#performanceStatus').waitFor({ state: 'hidden' })
  await wait(500)
  const stopped = await samples()
  await wait(2500)
  assert.equal(await samples(), stopped, 'the switch must stop sampling while the panel is visible')
  await get('#samplePerformance').click()
  await w.waitForFunction(() => document.querySelector('#sampleResult')?.textContent.includes('预缓冲'))
  const summary = await get('#sampleResult').innerText()
  assert.match(summary, /CPU.*内存/)
  assert.match(summary, /托管堆.*已提交/)
  assert.match(summary, /封面.*命中/)
  assert.match(summary, /预缓冲.*可用.*GB/)
  assert.match(summary, /稳定通道/)
  assert.doesNotMatch(summary, /(?:NaN|undefined|\/Users\/|https?:)/)
  await wait(800)
  assert.equal(await samples(), stopped + 2)
  await shot('sync-diagnostics')
  await live.click()
  await w.waitForFunction(() => document.querySelector('#metrics')?.textContent.includes('CPU'))
  await get('#settingSearch').fill('性能与缓存')
  await w.evaluate(() => {
    document.activeElement.blur()
    document.querySelector('.performance').scrollIntoView({ block: 'center' })
  })
  await wait(2600)
  await shot('sync-performance')
  await win.evaluate((b) => b.setSize(900, 590))
  await w.evaluate(() => document.querySelector('#performanceStatus').scrollIntoView({ block: 'end' }))
  await wait(400)
  assert(
    await w.evaluate(
      () => document.querySelector('main').scrollWidth <= document.querySelector('main').clientWidth + 1,
    ),
  )
  await w.waitForFunction(() => document.querySelector('#renderStatus')?.textContent.includes('窗口回调'))
  await shot('sync-performance-small')
  for (const [width, height] of [
    [900, 590],
    [1190, 765],
  ]) {
    await win.evaluate((b, size) => b.setSize(...size), [width, height])
    await w.waitForFunction(
      ([width, height]) => innerWidth === width && innerHeight === height,
      [width, height],
    )
    await checkSwitches(w)
    const bounds = await w.evaluate(() => {
      const rect = (selector) => document.querySelector(selector).getBoundingClientRect()
      return {
        top: rect('main').top - Math.max(rect('.shirt').bottom, rect('.gear').bottom),
        bottom: rect('#player').top - rect('main').bottom,
      }
    })
    assert(bounds.top >= 2 && bounds.bottom >= 2, JSON.stringify(bounds))
    await get('[data-runtime=showResourceUsage]').focus()
    await w.keyboard.press('Shift+Tab')
    await w.waitForFunction(() => document.activeElement.dataset.runtime === 'presentation')
    await w.keyboard.press('Shift+Tab')
    await w.waitForFunction(() => document.activeElement.dataset.runtime === 'deferSystemCover')
    await w.keyboard.press('Shift+Tab')
    await w.waitForFunction(() => document.activeElement.dataset.runtime === 'shareSystemPlayback')
    await w.keyboard.press('Shift+Tab')
    await w.waitForFunction(() => document.activeElement.dataset.opt === 'fps')
    const reachable = await get('[data-opt=fps]').evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return el === document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
    })
    assert(reachable, 'tabbed refresh selector must be visible and clickable')
  }
  console.log('PASS switch geometry, stacked descriptions and alignment at 900 and 1190')
  console.log('PASS settings toolbar clearance, keyboard access and stable refresh readings')
  const games = get('[data-runtime=switchForGames]')
  assert(await games.isChecked())
  await games.click()
  await w.locator('[data-runtime=restoreAfterGame]').waitFor({ state: 'detached' })
  assert.equal(await get('#settingSearch').inputValue(), '性能与缓存')
  assert(await games.evaluate((e) => !e.disabled && e === document.activeElement))
  await games.click()
  await get('[data-runtime=restoreAfterGame]').waitFor()
  await app.evaluate(() => {
    globalThis.rejectOption = 'switchForGames'
  })
  await games.click()
  await w.waitForFunction(() => document.getElementById('toast').textContent.includes('test rejected option'))
  assert(await games.isChecked())
  assert(await games.isEnabled())
  assert(await get('[data-runtime=restoreAfterGame]').isVisible())
  assert.equal(await get('[data-cap=limit]').inputValue(), '3.27')
  console.log('PASS search, dependent gaming switch, rollback and retained focus after a rejected write')
  await get('#settingSearch').fill('')
  const move = await w.evaluate(async () => {
    const box = document.querySelector('main')
    box.scrollTop = 80
    const start = box.scrollTop
    box.dispatchEvent(new WheelEvent('wheel', { deltaMode: 1, deltaY: 3, bubbles: true, cancelable: true }))
    const frames = []
    await new Promise((done) => {
      const t = performance.now()
      function record() {
        frames.push(box.scrollTop)
        if (performance.now() - t < 330) requestAnimationFrame(record)
        else done()
      }
      requestAnimationFrame(record)
    })
    return { distance: box.scrollTop - start, changes: new Set(frames).size }
  })
  assert(Math.abs(move.distance - 110.4) <= 1 && move.changes >= 5, JSON.stringify(move))
  await click('nav:local')
  await w.locator('.row[data-track]').first().waitFor()
  const last = await samples()
  await wait(2400)
  assert.equal(await samples(), last)
  await click('settings')
  await games.waitFor()
  const delayToggle = async () => {
    await app.evaluate(() => {
      globalThis.holdOption = 'switchForGames'
    })
    await games.click()
    await w.waitForFunction(() => document.querySelector('[data-runtime=switchForGames]').disabled)
  }
  await delayToggle()
  await click('nav:local')
  await w.locator('.row[data-track]').first().waitFor()
  await click('settings')
  await games.waitFor()
  assert(await games.isChecked())
  await get('#settingSearch').focus()
  await app.evaluate(() => globalThis.finishOption())
  await w.waitForFunction(async () => !(await import('./player.js')).ctx.runtime.switchForGames)
  assert(!(await games.isChecked()), 'confirmed preference did not reach the reopened settings page')
  assert.equal(await w.locator('[data-runtime=restoreAfterGame]').count(), 0)
  assert(await get('#settingSearch').evaluate((e) => e === document.activeElement))
  await delayToggle()
  await get('#settingSearch').focus()
  await app.evaluate(() => globalThis.finishOption())
  await get('[data-runtime=restoreAfterGame]').waitFor()
  assert(await games.isChecked())
  assert(await get('#settingSearch').evaluate((e) => e === document.activeElement))
  console.log('PASS delayed settings responses update the current panel without stealing focus')
  await click('nav:local')
  await w.locator('.row[data-track]').first().waitFor()
  await win.evaluate((b) => b.setSize(1140, 765))
  await click('skins')
  await get('.themeTemplates').waitFor()
  assert.equal(await w.locator('.themeTemplates button').count(), 6)
  await shot('sync-presets')
  for (const [i, mode] of [
    'Classic',
    'Solid',
    'Solid',
    'DominantBlur',
    'DominantBlur',
    'CinematicCover',
  ].entries()) {
    await press('[data-skin="template:' + i + '"]')
    await w.waitForFunction(
      ([i, mode]) =>
        document.documentElement.dataset.lyrics === mode &&
        document.querySelector('[data-skin="template:' + i + '"]').ariaPressed === 'true',
      [i, mode],
    )
  }
  await press('[data-skin=undo]')
  assert.equal(await w.locator('[data-skin="template:4"][aria-pressed=true]').count(), 1)
  await w.keyboard.press('Escape')
  console.log(
    'PASS live policies, login and desktop caption preferences, telemetry stop, app names, window material, six skin templates, wheel',
    move,
  )
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
