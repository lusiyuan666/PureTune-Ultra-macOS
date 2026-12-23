// Exercise the rendered settings <select> repeatedly on real display frames.
// Keep the native picker closed so its tracking loop does not skew the timing.
const assert = require('node:assert/strict')
const fixture = require('./playback-fixture.cjs')
const traceWindow = require('./window-trace.cjs')
const minimum = Number(process.env.REQUIRE_HZ || 0)

async function sweep() {
  const { cfg } = await import('./player.js')
  const choice = () => document.querySelector('[data-opt=fps]')
  const marker = document.querySelector('#renderStatus')
  const outputs = document.querySelector('#outputDevices')
  const main = document.querySelector('main')
  const top = main.scrollTop
  const values = [...choice().options].map((el) => +el.value)
  const rates = [...values.filter(Boolean), 0]
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
  const costs = []
  const stamps = []
  let detached = 0,
    focusLost = 0,
    drift = 0
  const start = await frame()
  performance.mark('PT-start-rates')
  let t = start
  do {
    stamps.push(t)
    if (costs.length < rates.length && t - start >= costs.length * 110) {
      const el = choice()
      const rate = rates[costs.length]
      const now = performance.now()
      el.value = String(rate)
      el.dispatchEvent(new Event('change', { bubbles: true }))
      costs.push(performance.now() - now)
      if (!el.isConnected || !marker.isConnected || !outputs.isConnected) detached++
      if (document.activeElement !== choice()) focusLost++
      drift = Math.max(drift, Math.abs(top - main.scrollTop))
      const saved = JSON.parse(localStorage.getItem('preferences'))
      if (+choice().value !== rate || cfg.fps !== rate || saved.fps !== rate)
        throw Error('unsaved cap ' + rate)
    }
    t = await frame()
  } while (t - start < rates.length * 110 + 500 || costs.length < rates.length)
  stamps.push(t)
  performance.mark('PT-end-rates')
  const gaps = stamps
    .slice(1)
    .map((v, i) => v - stamps[i])
    .sort((a, b) => a - b)
  const round = (x) => +x.toFixed(2)
  return {
    mode: 'rates',
    rates,
    detached,
    focusLost,
    drift,
    frames: gaps.length,
    elapsed: round(t - start),
    hz: round((1000 * gaps.length) / (t - start)),
    p95: round(gaps[Math.floor(gaps.length * 0.95)]),
    max: round(gaps.at(-1)),
    cost: round(costs.reduce((a, b) => a + b, 0)),
    slowest: round(Math.max(...costs)),
  }
}

fixture(async ({ app, w, rpc, click, wait }) => {
  w.setDefaultTimeout(7000)
  await click('settings')
  const option = w.locator('[data-opt=fps]')
  await option.waitFor()
  await option.evaluate((el) => {
    el.scrollIntoView({ block: 'center' })
    el.focus({ preventScroll: true })
  })
  await w.waitForFunction(() => document.querySelector('#outputDevices')?.options.length > 0)
  await wait(1150)
  await app.evaluate(({ ipcMain }) => {
    const handler = ipcMain._invokeHandlers.get('invoke')
    if (!handler) throw Error('No application message handler')
    globalThis.deviceRequests = 0
    ipcMain.removeHandler('invoke')
    ipcMain.handle('invoke', (...args) => {
      if (args[1] === 'outputDevices') globalThis.deviceRequests++
      return handler(...args)
    })
  })
  const stop = await traceWindow(w)
  const result = await w.evaluate(sweep)
  await stop([result])
  result.deviceRequests = await app.evaluate(() => globalThis.deviceRequests)
  console.log('rate controls', JSON.stringify(result))
  assert(result.rates.length >= 15 && result.rates.at(-1) === 0)
  assert((await rpc('state')).state.playing)
  if (process.env.BASELINE === '1') return
  assert.equal(result.detached, 0, 'refresh changes replaced the panel')
  assert.equal(result.focusLost, 0, 'the control lost keyboard focus')
  assert(result.drift <= 1, 'scroll offset changed')
  assert.equal(result.deviceRequests, 0, 'switching FPS unnecessarily enumerated audio devices')
  const { hz, budget } = await rpc('metrics')
  const reduced = await w.evaluate(() => document.documentElement.classList.contains('energySaver'))
  const full = reduced || budget.game ? 30 : budget.fast === false ? 60 : hz
  for (const cap of [30, 0]) {
    await option.selectOption(String(cap))
    await w.locator('#performanceStatus').evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await w.waitForFunction(
      (target) =>
        document.querySelector('#budgetStatus')?.textContent.includes('播放动画目标 ' + target + ' Hz'),
      Math.round(Math.min(cap || full, hz)),
    )
  }
  assert.equal(await app.evaluate(() => globalThis.deviceRequests), 0)
  if (minimum) {
    assert(Math.round(result.hz) >= minimum && result.p95 < 1500 / minimum)
    assert(result.coreAnimation?.rate >= minimum * 0.98)
  }
  console.log('PASS switching every refresh preset in place without rescanning devices')
}).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
