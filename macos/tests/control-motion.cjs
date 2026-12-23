// Test real CSS transitions from rest. A stopped song should never keep
// either window's display link active after the interaction has finished.
const fixture = require('./playback-fixture.cjs')
const assert = require('node:assert/strict')
fixture(async ({ app, w, win, rpc, wait }) => {
  const native = await app.evaluate(({ nativeTheme, screen }) => ({
    available: +process.getSystemVersion().split('.')[0] >= 14,
    reduced: nativeTheme.shouldUseReducedMotion,
    single: screen.getAllDisplays().length === 1,
  }))
  const minimum = Number(process.env.REQUIRE_HZ || 0)
  await rpc('toggle')
  await w.mouse.move(750, 345)
  await wait(1250)
  const { hz, budget } = await rpc('metrics')
  const canBoost =
    native.available &&
    hz > 60 &&
    budget.fast &&
    !budget.game &&
    !native.reduced &&
    !(await w.evaluate(() => document.documentElement.classList.contains('energySaver')))
  if (minimum) assert(canBoost && hz >= minimum)
  const results = []
  async function sample(page, tag, selector, property, action, span = 550) {
    const before = await rpc('metrics')
    await page.evaluate(
      ({ selector, property }) => {
        const target = document.querySelector(selector)
        if (!target) throw Error(selector)
        const changed = [],
          all = [],
          events = []
        let id, last
        const listener = (e) => {
          if (e.target === target) events.push([e.type, e.propertyName])
        }
        document.addEventListener('transitionrun', listener)
        document.addEventListener('transitionend', listener)
        function tick(t) {
          const value = getComputedStyle(target)[property]
          if (last !== undefined && value !== last) changed.push(t)
          last = value
          all.push(t)
          id = requestAnimationFrame(tick)
        }
        id = requestAnimationFrame(tick)
        window.collect = () => {
          cancelAnimationFrame(id)
          document.removeEventListener('transitionrun', listener)
          document.removeEventListener('transitionend', listener)
          return { changed, all, events }
        }
      },
      { selector, property },
    )
    await page.waitForTimeout(62)
    await action()
    await wait(55)
    const middle = await rpc('metrics')
    await wait(span - 55)
    const { changed, all, events } = await page.evaluate(() => collect())
    await wait(680)
    const after = await rpc('metrics')
    const stats = (l) =>
      l.length > 1
        ? [
            l.length,
            +(((l.length - 1) * 1000) / (l.at(-1) - l[0])).toFixed(2),
            +Math.max(...l.slice(1).map((t, i) => t - l[i])).toFixed(2),
          ]
        : [l.length]
    const result = {
      tag,
      links: [before, middle, after].map((x) => [x.linkTarget, x.miniTarget]),
      changed: stats(changed),
      all: stats(all),
      events: events.slice(0, 5),
    }
    console.log('hover', JSON.stringify(result))
    assert.deepEqual(result.links[0], [0, 0])
    assert.deepEqual(result.links[2], [0, 0])
    if (canBoost && (page === w || native.single)) {
      assert.deepEqual(result.links[1], page === w ? [hz, 0] : [0, hz])
      assert(events.some(([e]) => e === 'transitionend'))
      assert(changed.length > 4)
    }
    assert(!(await rpc('state')).state.playing)
    results.push(result)
  }
  const nav = 'nav button:not(.chosen)'
  const button = w.locator(nav).first()
  await sample(w, 'hover', nav, 'backgroundColor', () => button.hover())
  await sample(w, 'out', nav, 'backgroundColor', () => w.mouse.move(730, 250))
  const toggle = w.locator('button[data-act="collapse"]').first()
  await toggle.focus()
  assert(await w.locator('#tools button[data-act="collapse"]:focus').count())
  await sample(w, 'keyboard', '#shell', 'gridTemplateColumns', () => w.keyboard.press('Enter'))
  assert(await w.locator('.brand:focus').count())
  await sample(w, 'keyboard-back', '#shell', 'gridTemplateColumns', () => w.keyboard.press('Space'))
  assert(await w.locator('#tools button[data-act="collapse"]:focus').count())
  assert(!(await w.evaluate(() => document.body.classList.contains('collapsed'))))
  await w.emulateMedia({ reducedMotion: 'reduce' })
  await button.hover()
  await wait(90)
  assert.equal((await rpc('metrics')).linkTarget, 0)
  await w.mouse.move(730, 250)
  await w.emulateMedia({ reducedMotion: 'no-preference' })
  const opened = app.waitForEvent('window')
  await rpc('miniPlayer')
  const panel = await opened
  await panel.locator('header').first().waitFor()
  await win.evaluate((w) => w.close())
  await panel.evaluate(() => document.activeElement?.blur())
  await panel.mouse.move(-20, -20)
  await wait(1100)
  await sample(panel, 'enter-mini', 'header', 'opacity', () => panel.mouse.move(120, 46))
  await sample(panel, 'exit-mini', 'header', 'opacity', () => panel.mouse.move(-20, -20))
  await panel.evaluate(() => window.compact.call('close'))
  assert.equal((await rpc('metrics')).miniTarget, 0)
  console.log(
    'PASS paused hover, keyboard collapse and restore, focus, reduced motion, mini fade and release',
  )
  if (minimum)
    for (const sample of results) {
      assert(Math.round(sample.changed[1]) >= minimum, sample.tag + ' visual changes below target')
    }
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
