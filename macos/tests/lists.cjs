// Isolated renderer fixture. The queue lives in the test window only.
const { _electron } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os')
const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pt-grid-'))
async function run() {
  const bin = process.env.PURETUNE_EXE
  const app = await _electron.launch({
    executablePath:
      bin ||
      process.env.ELECTRON ||
      path.resolve('.build/vendor/electron/Electron.app/Contents/MacOS/Electron'),
    args: [...(bin ? [] : [path.resolve('.')]), '--user-data-dir=' + tmp],
    timeout: 28000,
  })
  try {
    const w = await app.firstWindow(),
      errors = []
    w.on('pageerror', (e) => errors.push(e.message))
    await w.locator('[data-act="nav:queue"]').waitFor()
    const result = await w.evaluate(
      async (count) => {
        const p = await import('./player.js')
        const { ctx: c, remember } = p
        const click = (act) => document.querySelector(`[data-act="${act}"]`).click()
        const frame = () => new Promise((r) => requestAnimationFrame(r))
        const wait = async () => {
          await frame()
          await frame()
        }
        const main = document.querySelector('main')
        const artists = Array.from({ length: 32 }, (_, i) => ({ name: '联合演唱者' + (i + 1) }))
        c.queue = remember(
          Array.from({ length: count }, (_, i) => ({
            key: '0-' + (100000 + i),
            source: 0,
            name: '曲目 ' + i,
            durationMs: 123000,
            album: '专辑' + i,
            artists:
              i === 0 ? artists.map((a) => a.name).join(' / ') : i === 1 ? '歌手'.repeat(300) : '演唱者' + i,
            artistList: i === 0 ? artists : [],
            cover: '',
          })),
        )
        c.state.track = c.queue[count - 7]
        await wait()
        const start = performance.now()
        click('nav:queue')
        await wait()
        const open = Math.round(performance.now() - start)
        const rows = [...document.querySelectorAll('#rows .row')]
        const heights = rows.slice(0, 4).map((x) => x.offsetHeight)
        const nodes = document.getElementsByTagName('*').length
        const scroll = async (host, step) => {
          const times = []
          let prev = await frame()
          for (let i = 1; i <= 96; i++) {
            host.scrollTop = i * step
            const t = await frame()
            times.push(t - prev)
            prev = t
          }
          times.sort((a, b) => a - b)
          return {
            p95: Math.round(times[91]),
            worst: Math.round(times.at(-1)),
            over33: times.filter((d) => d > 33).length,
          }
        }
        const motion = await scroll(main, 80)
        const mounts = new MutationObserver(() => {})
        mounts.observe(document.querySelector('#drawer'), { childList: true, subtree: true })
        const begin = performance.now()
        p.queue(true)
        const firstPaint = mounts
          .takeRecords()
          .flatMap((record) => Array.from(record.addedNodes).filter((n) => n.matches?.('.qrow')))
        mounts.disconnect()
        await wait()
        const drawer = Math.round(performance.now() - begin)
        const q = document.querySelector('#drawer .qrows')
        const qCount = q.querySelectorAll('.qrow').length
        const found = !!q.querySelector('.current')
        const queueMotion = await scroll(q, 65)
        const before = q.scrollTop
        p.drawQueue()
        const restored = document.querySelector('#drawer .qrows').scrollTop
        p.queue(false)
        await wait()
        p.queue(true)
        const reopened = document.querySelector('#drawer .qrows').scrollTop
        p.queue(false)
        await new Promise((resolve) => setTimeout(resolve, 460))
        const freed = !document.querySelector('#drawer .qrows')
        p.queue(true)
        const afterRelease = document.querySelector('#drawer .qrows').scrollTop
        p.queue(false)
        return {
          freed,
          afterRelease,
          firstMounts: firstPaint.length,
          restored:
            before > 0 &&
            Math.abs(restored - before) < 1 &&
            Math.abs(reopened - before) < 1 &&
            Math.abs(afterRelease - before) < 1,
          count,
          open,
          heights,
          mounted: rows.length,
          nodes,
          motion,
          drawer,
          qCount,
          found,
          queueMotion,
        }
      },
      Number(process.env.COUNT || 3000),
    )
    console.log(JSON.stringify(result))
    if (process.env.BASELINE) return
    assert.deepEqual(result.heights, [56, 56, 56, 56])
    assert(result.mounted < 90 && result.qCount < 90 && result.found)
    assert.equal(result.firstMounts, result.qCount, 'queue must paint only its initial target range')
    assert(result.freed, 'closed drawer must release hidden rows')
    assert(result.restored, 'redrawing the queue must keep the chosen scroll offset')
    const click = (act) => w.locator(`[data-act="${act}"]:visible`).first().click()
    await click('locate')
    const current = w.locator('#rows .row.current')
    await current.waitFor({ timeout: 4000 })
    assert.equal(await current.getAttribute('data-track'), '0-' + (100000 + result.count - 7))
    await w.waitForFunction(() => {
      const r = document.querySelector('#rows .current')?.getBoundingClientRect()
      return r && r.top > 40 && r.bottom < innerHeight - 50
    })
    await w.locator('#filter').fill('联合演唱者32')
    await w.locator('#rows .performers').waitFor({ timeout: 4000 })
    assert.equal(await w.locator('#rows .row').count(), 1)
    await w.locator('.credits').click()
    assert.equal(await w.locator('#popup .credit').count(), 32)
    await w.keyboard.press('Escape')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 590))
    await w.waitForTimeout(350)
    assert.equal(await w.locator('#rows .row').evaluate((el) => el.offsetHeight), 56)
    await click('locate')
    await current.waitFor({ timeout: 4000 })
    assert.equal(await w.locator('#filter').inputValue(), '')
    await click('queue')
    await w.locator('#drawer [data-act="locateQ"]').click()
    await w.locator('#drawer .current').waitFor({ timeout: 4000 })
    // Check coverage BEFORE the renderer gets a chance to refill. Model a
    // delayed frame at trackpad speed, then change direction at the same speed.
    if (result.count >= 250) {
      const coverage = await w.evaluate(async () => {
        const p = await import('./player.js')
        const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
        const probe = async (selector, h) => {
          const host = document.querySelector(selector)
          const list = host.querySelector('.tracks-window')
          const origin = list.getBoundingClientRect().top - host.getBoundingClientRect().top + host.scrollTop
          const view = host.clientHeight
          let peak = 0
          const gaps = []
          host.scrollTop = origin + 100 * h
          await frame()
          await frame()
          for (const dir of [1, -1]) {
            for (const delta of [1, 1.5, 1, 1.5, 1, 14, 1, -15, 1, 1.5, 13]) {
              host.scrollTop += dir * delta * h
              const top = host.scrollTop - origin
              const rows = list.children
              const lo = Number(rows[0]?.getAttribute('aria-posinset')) - 1
              const hi = Number(rows[rows.length - 1]?.getAttribute('aria-posinset'))
              if (!rows.length || hi - lo !== rows.length || lo * h > top + 1 || hi * h < top + view - 1)
                gaps.push(dir * delta)
              peak = Math.max(rows.length, peak)
              await frame()
            }
          }
          return { peak, gaps }
        }
        const drawer = await probe('#drawer .qrows', 54)
        p.queue(false)
        const list = await probe('main', 56)
        p.immersive(true)
        p.queue(true)
        await new Promise((resolve) => setTimeout(resolve, 640))
        const lyrics = await probe('#lyricQueue .qrows', 54)
        p.immersive(false)
        return { list, drawer, lyrics }
      })
      console.log('Track coverage', JSON.stringify(coverage))
      for (const [key, view] of Object.entries(coverage)) {
        assert.deepEqual(view.gaps, [], 'uncovered rows during fling or reversal in ' + key)
        assert(view.peak > 0 && view.peak < 90, 'unbounded rows in ' + key)
      }
    }
    assert.deepEqual(errors, [])
    console.log('PASS long credits, large queue, scroll, filter, locate and compact layout')
  } finally {
    await app.close()
  }
}
run()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => fs.rmSync(tmp, { recursive: true, force: true }))
