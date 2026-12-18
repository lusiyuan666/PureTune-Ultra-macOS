const assert = require('node:assert/strict')
const fixture = require('./playback-fixture.cjs')
fixture(async ({ app, w, rpc, click, wait }) => {
  await rpc('toggle')
  await wait(350)
  await w.evaluate(() => document.querySelector('.gear').click())
  const settings = w.locator('select[data-opt="lyricMotion"]')
  await settings.waitFor({ timeout: 6500 })
  assert.equal(await settings.inputValue(), 'classic')
  await settings.selectOption('immersive')
  await w.waitForFunction(() => JSON.parse(localStorage.preferences).lyricMotion === 'immersive')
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
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
