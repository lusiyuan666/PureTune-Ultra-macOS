const assert = require('node:assert/strict')
const fixture = require('./playback-fixture.cjs')
fixture(async ({ app, w, win, rpc, wait, keys }) => {
  const newWindow = app.waitForEvent('window')
  await rpc('miniPlayer')
  const panel = await newWindow
  panel.setDefaultTimeout(5000)
  const control = (k) =>
    panel
      .locator('[data-op="' + k + '"]')
      .first()
      .click()
  const errors = []
  panel.on('pageerror', (e) => errors.push(e.message))
  await panel.waitForFunction(() => document.querySelector('strong').innerText.includes('暮色'), null, {
    timeout: 5500,
  })
  const availability = await app.evaluate(({ screen }) => ({
    native: +process.getSystemVersion().split('.')[0] >= 14,
    single: screen.getAllDisplays().length === 1,
  }))
  const shared = await rpc('metrics')
  if (availability.single && shared.linkTarget)
    assert.equal(shared.miniTarget, 0, 'duplicate same-screen request')
  await win.evaluate((main) => main.close())
  await wait(1250)
  const alone = await rpc('metrics')
  assert.equal(alone.linkTarget, 0)
  if (availability.single && availability.native && shared.linkTarget) {
    assert.equal(alone.miniTarget, shared.linkTarget, 'mini should take over the display clock')
    assert(alone.miniLinkHz > 0, 'mini link must issue native callbacks')
  }
  console.log(
    'mini clocks',
    JSON.stringify({ shared: shared.linkTarget, target: alone.miniTarget, observed: alone.miniLinkHz }),
  )
  assert(await panel.evaluate(() => !!document.querySelector('#line').textContent))
  await panel.screenshot({ path: '.build/screens/mini-panel.png', scale: 'css' })
  await control('toggle')
  await wait(400)
  assert(!(await rpc('state')).state.playing)
  assert.equal((await rpc('metrics')).miniTarget, 0)
  await control('next')
  await wait(400)
  assert.equal((await rpc('state')).state.track.key, keys[1])
  await control('like')
  await panel.waitForSelector('[data-op=like].on')
  await control('queue')
  await panel.locator('[data-op=select]').first().click()
  await wait(300)
  assert.equal((await rpc('state')).state.track.key, keys[0])
  await control('device')
  await panel.locator('[data-op=setOutput]').nth(1).waitFor()
  assert((await panel.locator('[data-op=setOutput]').count()) > 1)
  await control('device')
  for (const mode of ['cover', 'verse', 'bar', 'panel']) {
    await panel.mouse.move(90, 43)
    await control('layout')
    await panel.locator('[data-key="' + mode + '"]').click()
    await panel.waitForSelector('body[data-layout="' + mode + '"]')
    await wait(320)
    const bounds = await panel.evaluate(() => [
      innerWidth,
      innerHeight,
      document.body.scrollWidth,
      document.body.scrollHeight,
    ])
    console.log(mode, bounds)
    assert(bounds[2] <= bounds[0] && bounds[3] <= bounds[1])
    await panel.screenshot({ path: '.build/screens/mini-' + mode + '.png', scale: 'css' })
  }
  await control('close')
  await w.waitForFunction(() => document.documentElement.dataset.render === 'idle')
  assert.equal((await rpc('metrics')).miniTarget, 0)
  assert.deepEqual(errors, [])
  console.log('PASS floating transport, live lyric, local favourite, queue, devices, layout and suspension')
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
