// Keep actual layout metrics separate from composited bounds. Sampling only
// visible dimensions would miss an expensive width transition on every frame.
const run = require('./playback-fixture.cjs')
const assert = require('node:assert/strict')
run(async ({ w, win, rpc, wait }) => {
  await rpc('toggle')
  await w.evaluate(async () => {
    const p = (window.player = await import('./player.js'))
    p.cfg.autoHide = false
    p.immersive(true)
  })
  await wait(580)
  for (const [width, height] of [
    [900, 590],
    [1190, 785],
    [1660, 590],
  ]) {
    await win.evaluate((win, args) => win.setSize(...args), [width, height])
    await wait(290)
    const result = await w.evaluate(async () => {
      const $ = (s) => document.querySelector(s)
      const box = (s) => $(s).getBoundingClientRect()
      const slot = $('#coverSlot'),
        sheet = $('#queuePanel'),
        meta = $('#meta')
      const get = (el, id) => el.getAnimations().find((a) => a.id === id)
      const widths = new Set(),
        y = new Set(),
        durations = []
      const read = () => {
        widths.add(slot.offsetWidth)
        y.add(box('#transport').top)
        return box('#coverSlot').width
      }
      const normal = read()
      const move = (open) => {
        player.queue(open)
        const animations = [get(slot, 'queue-cover'), get(sheet, 'queue-reveal'), get(meta, 'queue-credits')]
        durations.push(animations.map((a) => a.effect.getTiming().duration))
        return animations
      }
      const advance = async (animations) => {
        for (let i = 0; i < 90 && animations.some((a) => a.playState === 'running'); i++) {
          await new Promise((r) => requestAnimationFrame(r))
          read()
        }
        await new Promise((r) => requestAnimationFrame(r))
      }
      const to = move(true)
      await advance(to)
      const cover = box('#coverSlot'),
        panel = box('#queuePanel'),
        track = box('#queueTrack'),
        rows = box('#lyricQueue .qrows')
      const open = {
        scale: read() / normal,
        dx: cover.x - panel.x,
        dy: cover.y - panel.y,
        noOverlap:
          cover.right <= track.left &&
          panel.right <= box('#lingo').left &&
          rows.bottom <= box('#transport').top,
        rows: rows.height,
        inert: [sheet.inert, meta.inert],
        name: $('#queueTrack b').textContent === $('#meta h2').textContent,
      }
      const back = move(false)
      for (const a of back) {
        a.pause()
        a.currentTime = 115
      }
      const mid = read(),
        before = +getComputedStyle(sheet).opacity
      const reverse = move(true)
      const delta = Math.abs(mid - read()),
        opacity = Math.abs(before - +getComputedStyle(sheet).opacity)
      await advance(reverse)
      await advance(move(false))
      const end = read()
      return {
        normal,
        mid,
        end,
        open,
        delta,
        opacity,
        durations,
        widths: widths.size,
        positions: y.size,
        hidden: getComputedStyle(sheet).visibility,
        retained: sheet.querySelectorAll('.qrow').length,
        inert: [sheet.inert, meta.inert],
      }
    })
    console.log('queue-transform', width, JSON.stringify(result))
    const { open } = result
    assert.equal(result.widths, 1)
    assert.equal(result.positions, 1)
    assert(
      Math.abs(open.scale - 0.19) < 0.001 && Math.abs(open.dx - 13) < 0.1 && Math.abs(open.dy - 12) < 0.1,
    )
    assert(open.noOverlap && open.rows >= 100 && open.name)
    assert.deepEqual(open.inert, [false, true])
    assert(result.mid > result.normal * 0.19 && result.mid < result.normal)
    assert(result.delta < 0.1 && result.opacity < 0.002)
    assert.equal(result.end, result.normal)
    assert.equal(result.hidden, 'hidden')
    assert.equal(result.retained, 0)
    assert.deepEqual(result.inert, [true, false])
    assert.deepEqual(
      result.durations,
      [360, 290, 360, 290].map((ms) => [ms, ms, ms]),
    )
  }
  // Closing the whole player owns the transition. Its 220 ms slide must
  // never leave a slower queue or focus animation running behind the library.
  const exits = await w.evaluate(async () => {
    const $ = (s) => document.querySelector(s)
    const panel = $('#immersive')
    const results = []
    for (const mode of ['queue', 'focus', 'closing-queue', 'closing-focus']) {
      const queue = mode.endsWith('queue')
      const show = (flag) => queue ? player.queue(flag) : player.focusCover(flag)
      show(true)
      await new Promise((r) => setTimeout(r, mode.startsWith('closing') ? 480 : 102))
      if (mode.startsWith('closing')) {
        show(false)
        await new Promise((r) => setTimeout(r, 70))
      }
      player.immersive(false)
      const during = panel.getAnimations({ subtree: true }).filter((a) =>
        a.id.startsWith('queue-') ||
        (a instanceof CSSTransition && a.effect.target.matches('#left, #large, #rolling, #meta, #transport, #lingo') &&
          ['translate', 'scale', 'transform'].includes(a.transitionProperty)),
      )
      results.push({
        mode, nested: during.map((a) => a.id || a.transitionProperty),
        focus: panel.classList.contains('focusing'), sliding: $('#queuePanel').classList.contains('sliding'),
        states: [player.ctx.focus, player.ctx.drawer, $('#queuePanel').inert, $('#rolling').inert],
        sheet: getComputedStyle($('#queuePanel')).visibility,
      })
      player.immersive(true)
      await new Promise((r) => setTimeout(r, 475))
    }
    return results
  })
  console.log('Nested exit', JSON.stringify(exits))
  for (const s of exits) {
    assert.deepEqual(s.nested, [], s.mode)
    assert(!s.focus && !s.sliding)
    assert.deepEqual(s.states, [false, false, true, false])
    assert.equal(s.sheet, 'hidden')
  }
  console.log('PASS panel exit cancels open and reversing queue and cover motions')
  await w.emulateMedia({ reducedMotion: 'reduce' })
  await wait(100)
  const instant = await w.evaluate(() => {
    player.queue(true)
    const sheet = document.querySelector('#queuePanel')
    const animating = sheet.getAnimations().length
    const alpha = getComputedStyle(sheet).opacity
    player.queue(false)
    return [alpha, animating, getComputedStyle(sheet).visibility]
  })
  assert.deepEqual(instant, ['1', 0, 'hidden'])
  console.log(
    'PASS queue cover scale, slide, fade, reversal, invariant layout, three window sizes and Reduce Motion',
  )
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
