const assert = require('node:assert/strict')
const playbackFixture = require('./playback-fixture.cjs')
playbackFixture(async ({ app, win, w, rpc, keys, click, wait }) => {
  const mode = () => w.evaluate(() => document.documentElement.dataset.render)
  const phase = () =>
    w.evaluate(
      () =>
        document
          .querySelector('#ambient')
          .getAnimations()
          .find((a) => a.animationName === 'albumDrift')?.currentTime,
    )
  const dock = () =>
    app.evaluate(({ app }) => {
      const first = app.dock.getMenu().items[0]
      return { title: first.label, icon: !!first.icon }
    })
  await click('lyrics')
  await w.waitForFunction(() => document.querySelector('#ambient .surface'))
  await wait(500)
  assert.ok((await phase()) > 0)
  await rpc('toggle')
  await wait(260)
  const paused = await phase()
  await wait(280)
  assert.equal(await phase(), paused)
  await rpc('toggle')
  await wait(220)
  assert.ok((await phase()) > paused)
  const before = await rpc('state')
  const savedPhase = await phase()
  const curtain = await app.evaluateHandle(({ BrowserWindow }) => {
    const main = BrowserWindow.getAllWindows()[0]
    main.setSize(940, 600)
    main.center()
    const b = main.getBounds()
    const cover = new BrowserWindow({
      x: b.x - 50,
      y: b.y - 40,
      width: b.width + 100,
      height: b.height + 80,
      frame: false,
      title: 'PureTune test occluder',
      hasShadow: false,
      backgroundColor: '#334455',
      show: false,
      roundedCorners: false,
      alwaysOnTop: true,
    })
    cover.show()
    return cover
  })
  const fixture = process.env.TEST_OCCLUSION_FIXTURE === '1'
  if (fixture) await win.evaluate((w) => w.emit('show'))
  try {
    await wait(2600)
    console.log(
      'cover',
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((win) => win.getBounds())),
      await mode(),
    )
    assert.equal(await mode(), 'idle')
    assert.equal(await phase(), undefined)
    assert.ok((await rpc('state')).state.position > before.state.position + 1)
    await rpc('select', { key: keys[1], keys })
    await wait(3850)
    assert.equal(await mode(), 'idle')
    const now = (await rpc('state')).state
    assert.equal(now.track.key, keys[1])
    assert.equal((await dock()).title, now.track.name)
    assert.ok((await dock()).icon)
    assert.notEqual(await w.locator('#backdrop').getAttribute('data-track'), keys[1])
  } finally {
    await curtain.evaluate((cover) => cover.destroy())
    if (fixture) await win.evaluate((w) => w.emit('show'))
  }
  await w.waitForFunction((k) => document.querySelector('#backdrop').dataset.track === k, keys[1], {
    timeout: 6000,
  })
  assert.equal(await mode(), 'lyrics')
  assert.ok((await phase()) >= savedPhase, 'resumed phase after occlusion')
  await win.evaluate((win) => win.minimize())
  await wait(1000)
  assert.equal(await mode(), 'idle')
  await rpc('select', { key: keys[2], keys })
  await wait(900)
  assert.equal((await dock()).title, (await rpc('state')).state.track.name)
  await win.evaluate((win) => win.restore())
  await wait(1250)
  assert.equal(await mode(), 'lyrics')
  await rpc('clear')
  await wait(350)
  assert.deepEqual(await dock(), { title: 'PureTune Ultra', icon: false })
  console.log(
    'PASS occlusion, frozen phase, deferred artwork, audio, Dock on hidden switch, minimize, restoration and clear',
  )
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
