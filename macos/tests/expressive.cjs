const assert = require('node:assert/strict')
const fixture = require('./playback-fixture.cjs')
async function observeLayers({ w }) {
  await w.evaluate(() => {
    const panel = document.getElementById('immersive')
    window.warmed = []
    new MutationObserver(() => {
      if (!panel.classList.contains('preparing')) return
      const style = getComputedStyle(panel)
      const aurora = getComputedStyle(document.getElementById('aurora'))
      window.warmed.push([
        document.documentElement.dataset.lyricMotion,
        panel.inert,
        style.pointerEvents,
        style.filter,
        aurora.animationName,
        aurora.animationPlayState,
      ])
    }).observe(panel, { attributes: true, attributeFilter: ['class'] })
  })
}
async function verifyExpressive({ app, w, rpc, wait }) {
  await rpc('toggle')
  await wait(350)
  await w.evaluate(() => document.querySelector('.gear').click())
  const settings = w.locator('select[data-opt="lyricMotion"]')
  await settings.waitFor({ timeout: 6500 })
  assert.equal(await settings.inputValue(), 'classic')
  const select = async (mode) => {
    await settings.selectOption(mode)
    await w.waitForFunction((mode) => JSON.parse(localStorage.preferences).lyricMotion === mode, mode)
  }
  const high = await w.evaluate(async () => {
    const { ctx, cfg } = await import('./player.js')
    const root = document.documentElement
    return (
      ctx.hz >= 90 &&
      !cfg.fps &&
      root.dataset.performance === 'fast' &&
      !root.classList.contains('energySaver') &&
      matchMedia('(prefers-reduced-motion: no-preference)').matches
    )
  })
  if (high) {
    const done = (n) =>
      w.waitForFunction(
        (n) => window.warmed.length >= n && !document.querySelector('#immersive.preparing'),
        n,
        { timeout: 4000 },
      )
    await done(1)
    await w.emulateMedia({ reducedMotion: 'reduce' })
    await select('immersive')
    await select('classic')
    await w.emulateMedia({ reducedMotion: 'no-preference' })
    assert.deepEqual(await w.evaluate(() => window.warmed.map((row) => row[0])), ['classic'])
    await select('immersive')
    await done(2)
    await select('classic')
    await select('immersive')
    await wait(250)
    const prepared = await w.evaluate(() => ({
      events: window.warmed,
      hidden: getComputedStyle(document.getElementById('immersive')).visibility,
      active: document.getElementById('aurora').getAnimations().length,
    }))
    assert.equal(prepared.events.length, 2)
    assert.deepEqual(prepared.events[1], ['immersive', true, 'none', 'opacity(0)', 'drift', 'paused'])
    assert.equal(prepared.hidden, 'hidden')
    assert.equal(prepared.active, 0)
    console.log('PASS classic to immersive prepares the additional background once and releases it')
    const closing = await w.evaluate(async () => {
      const p = await import('./player.js')
      const panel = document.getElementById('immersive')
      const layer = document.getElementById('aurora')
      const home = document.getElementById('backdrop')
      const root = document.documentElement
      const previous = root.dataset.effect
      root.dataset.effect = 'Flow'
      const motion = () => home.getAnimations().find((item) => item.animationName === 'albumDrift')
      const homeFrame = () => {
        const animation = motion()
        return [getComputedStyle(home).transform, animation.currentTime - animation.effect.getTiming().delay]
      }
      // Include the return leg of the alternating home drift.
      motion().currentTime = motion().effect.getTiming().duration + 1200
      const phase = homeFrame()
      const finished = () => Promise.allSettled(panel.getAnimations().map((a) => a.finished))
      const read = () => {
        const a = layer.getAnimations().find((item) => item.animationName === 'drift')
        const style = getComputedStyle(layer)
        return [a?.currentTime, style.transform, style.display, style.animationPlayState]
      }
      p.immersive(true)
      await finished()
      const drift = layer.getAnimations().find((a) => a.animationName === 'drift')
      drift.currentTime = 2789
      const before = read()
      p.immersive(false)
      for (const a of panel.getAnimations()) if (a.id.startsWith('panel-')) a.currentTime = 65
      const during = read()
      const firstReturn = homeFrame()
      const opacity = Number(getComputedStyle(panel).opacity)
      p.immersive(true)
      const reversed = read()
      await finished()
      p.immersive(false)
      await finished()
      const hidden = read()
      p.immersive(true)
      const restored = read()
      await finished()
      p.immersive(false)
      await finished()
      const secondReturn = homeFrame()
      root.dataset.effect = previous
      return { before, during, opacity, reversed, hidden, restored, phase, firstReturn, secondReturn }
    })
    assert(closing.opacity > 0.7 && closing.opacity < 0.8)
    assert.equal(closing.before[0], 2789)
    assert.equal(closing.before[2], 'block')
    assert.equal(closing.before[3], 'paused')
    assert.deepEqual(closing.firstReturn, closing.phase)
    assert.deepEqual(closing.secondReturn, closing.phase)
    assert.deepEqual(closing.during, closing.before)
    assert.deepEqual(closing.reversed, closing.before)
    assert.equal(closing.hidden[2], 'none')
    assert.equal(closing.hidden[0], undefined)
    assert.deepEqual(closing.restored, closing.before)
    console.log('PASS colour phase on close, reversal, hidden release and restore')
  } else await select('immersive')
  await app.evaluate(({ ipcMain }) => {
    const lines = [
      ['男：海面映出星光', 5000, 3800],
      ['女：抬头看远方', 6800, 1500],
      ['【和声】晚风', 7300, 970],
      ['合：我们再次启程', 14600, 2800],
    ].map(([text, ms, durationMs]) => ({
      text,
      ms,
      words: [{ offset: 0, length: text.length, startMs: ms, durationMs }],
    }))
    ipcMain.removeHandler('invoke')
    ipcMain.handle('invoke', (e, op) => (op === 'lyrics' ? { timed: true, source: '测试', lines } : true))
  })
  const cue = async (position) => {
    await w.evaluate(
      async (position) => (await import('./player.js')).progress({ position, duration: 23, peak: 0 }),
      position,
    )
    await w.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
  }
  await w.evaluate(async () => {
    const p = await import('./player.js')
    p.cfg.autoHide = false
    await p.loadLyrics()
    p.immersive(true)
  })
  await cue(2)
  assert.equal(await w.locator('.restDots i').count(), 3)
  await cue(5.9)
  assert.equal(await w.locator('.restDots').count(), 0)
  assert(
    await w
      .locator('.line.active b span')
      .first()
      .evaluate((el) => getComputedStyle(el).textShadow !== 'none'),
  )
  await cue(7.5)
  assert.equal(await w.locator('.overlap').count(), 2)
  assert.equal(
    await w.locator('.line[data-voice="right"]').evaluate((el) => getComputedStyle(el).textAlign),
    'right',
  )
  assert(
    await w
      .locator('.line.active')
      .evaluate((el) => el.glide.effect.getTiming().easing.startsWith('linear(')),
  )
  await w.screenshot({ path: '.build/screens/v27-duet.png', scale: 'css' })
  await cue(10)
  assert.equal(await w.locator('.restDots i').count(), 3)
  await w.evaluate(() => {
    const slider = document.querySelector('#transport .progress')
    slider.value = 15
    slider.dispatchEvent(new Event('input', { bubbles: true }))
  })
  assert.equal(await w.locator('.line.active').getAttribute('data-act'), 'jump:3')
  await w.evaluate(() =>
    document.querySelector('#transport .progress').dispatchEvent(new Event('change', { bubbles: true })),
  )
  await cue(6)
  assert.equal(await w.locator('.line.active').getAttribute('data-act'), 'jump:0')
  await w.emulateMedia({ reducedMotion: 'reduce' })
  await cue(10)
  assert.equal(await w.locator('.restDots').count(), 0)
  await w.evaluate(async () => {
    const p = await import('./player.js')
    p.cfg.lyricMotion = 'light'
    p.updateBeat()
    p.resizeLyrics(true)
  })
  await cue(7.7)
  assert.equal(
    await w.locator('.line.active').evaluate((el) => getComputedStyle(el.querySelector('.verse')).filter),
    'none',
  )
  assert(await w.locator('#spectrum').evaluate((el) => el.hidden))
  console.log(
    'PASS opt-in, intro, duet, backing, sustained note, rest, seek, rewind, reduced motion and light mode',
  )
}

fixture(verifyExpressive, undefined, observeLayers).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
