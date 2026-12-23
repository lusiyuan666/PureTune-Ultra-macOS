// Accelerated lyric changes and visible cover tests in an isolated profile.
const { _electron } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path')
const temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pt-long-'))
const { fixture } = require('./support.cjs')
const art = path.join(temp, 'Albums')
const source = fixture(temp)
const count = Number(process.env.LINES || 5000)
const lrc = Array.from({ length: count }, (_, i) => {
  const ms = i * 250
  const stamp =
    [Math.trunc(ms / 60000), Math.trunc((ms % 60000) / 1000)].map((x) => ('0' + x).slice(-2)).join(':') +
    '.' +
    String(ms % 1000).padStart(3, '0')
  return `[${stamp}]${i + 1}　${i % 7 === 4 ? '风从夜色里的山海之间经过，经过了漫长的街道与旧日的车站' : '天空慢慢亮起来'}`
}).join('\n')
async function run() {
  const exe = process.env.PURETUNE_EXE
  const app = await _electron.launch({
    executablePath:
      exe ||
      process.env.ELECTRON ||
      path.resolve('.build/vendor/electron/Electron.app/Contents/MacOS/Electron'),
    args: [...(exe ? [] : [path.resolve('.')]), '--user-data-dir=' + path.join(temp, 'user')],
    timeout: 30000,
  })
  try {
    const w = await app.firstWindow(),
      errors = []
    w.setDefaultTimeout(12000)
    w.on('pageerror', (e) => errors.push(e.message))
    const call = (op, args) => w.evaluate(([op, args]) => window.pure.invoke(op, args), [op, args])
    const click = (key) => w.locator(`[data-act="${key}"]:not([inert] *):visible`).first().click()
    await w.locator('nav button').first().waitFor()
    await call('volume', { value: 0 })
    const pngs = await app.evaluate(({ nativeImage, dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
      return [
        [25, 48, 225, 255],
        [230, 125, 20, 255],
      ].map((color) => {
        const p = Buffer.alloc(256 * 256 * 4)
        p.fill(Buffer.from(color))
        return nativeImage.createFromBitmap(p, { width: 256, height: 256 }).toPNG().toString('base64')
      })
    }, art)
    for (let i = 0; i < 3; i++) {
      const dir = path.join(art, String(i))
      fs.mkdirSync(dir, { recursive: true })
      fs.copyFileSync(path.join(source, '01 暮色.wav'), path.join(dir, `${i} 声音.wav`))
      fs.writeFileSync(path.join(dir, `${i} 声音.lrc`), lrc)
      if (i < 2) fs.writeFileSync(path.join(dir, 'cover.png'), Buffer.from(pngs[i], 'base64'))
    }
    await click('nav:local')
    await click('folder')
    await w.locator('.row[data-track]').first().waitFor()
    const keys = (await call('local')).songs.sort((a, b) => a.name.localeCompare(b.name)).map((t) => t.key)
    assert.equal(keys.length, 3)
    const select = (n) => call('select', { key: keys[n], keys })
    const finishTrace = process.env.TRACE_LYRICS === '1' ? await require('./lyric-transfer.cjs')(w) : null
    await select(0)
    if (process.env.LYRIC_MOTION)
      await w.evaluate(async (motion) => {
        const p = await import('./player.js')
        p.cfg.lyricMotion = motion
        p.resizeLyrics(true)
      }, process.env.LYRIC_MOTION)
    await click('lyrics')
    await w.locator('.line.active').waitFor()
    await w.waitForTimeout(520)
    if (finishTrace) await finishTrace()
    const stats = await w.evaluate(async () => {
      const times = [],
        seen = new Set()
      const stalls = [],
        longFrames = []
      const observer = new PerformanceObserver((list) => {
        for (const f of list.getEntries())
          longFrames.push({
            duration: Math.round(f.duration),
            blocked: Math.round(f.blockingDuration),
            scripts: f.scripts
              .slice(0, 4)
              .map((s) => [
                s.sourceFunctionName,
                Math.round(s.duration),
                Math.round(s.forcedStyleAndLayoutDuration),
              ]),
          })
      })
      observer.observe({ type: 'long-animation-frame' })
      let first, prev
      await new Promise((resolve) =>
        requestAnimationFrame(function sample(t) {
          if (!first) first = t
          if (prev && t - prev > 50) stalls.push([Math.round(t - first), Math.round(t - prev)])
          if (prev) times.push(t - prev)
          prev = t
          const current = document.querySelector('.line.active')
          if (current) seen.add(current.dataset.act)
          if (t - first < 4800) requestAnimationFrame(sample)
          else resolve()
        }),
      )
      observer.disconnect()
      times.sort((a, b) => a - b)
      return {
        stalls,
        longFrames,
        rows: document.querySelectorAll('.line').length,
        changes: seen.size,
        frames: times.length,
        p95: Math.round(times[Math.floor(0.95 * times.length)]),
        worst: Math.round(times.at(-1)),
        over50: times.filter((x) => x > 50).length,
      }
    })
    console.log('lyric frames', JSON.stringify(stats))
    if (process.env.BASELINE) return
    assert(stats.changes >= 12)
    assert(stats.rows < 60)
    assert(stats.p95 < 50, 'long lyric playback exceeded the frame budget')
    await w.locator('#rolling').hover()
    await w.mouse.wheel(0, 1250)
    await w.waitForTimeout(420)
    assert(await w.locator('#rolling').evaluate((n) => n.classList.contains('browse')))
    await w.waitForTimeout(3100)
    await w.waitForFunction(() => !document.querySelector('#rolling').classList.contains('browse'))
    await call('seek', { value: 18 })
    await w.waitForFunction(() => +document.querySelector('.line.active')?.dataset.act.split(':')[1] >= 70)
    await w.waitForTimeout(650)
    assert(
      await w
        .locator('.line.active')
        .evaluate((n) => Math.abs(n.getBoundingClientRect().top - innerHeight * 0.45) < innerHeight * 0.35),
    )
    // Auto-hide intentionally disables input on invisible transport buttons.
    // Move the pointer as a user would and wait for the controls to return.
    await w.mouse.move(240, 90, { steps: 4 })
    await w.waitForFunction(() => !document.body.classList.contains('idle'))
    await click('lyrics')
    await click('nav:home')
    const color = async (i) => {
      await w.waitForFunction((k) => document.querySelector('#backdrop').dataset.track === k, keys[i])
      await w.waitForTimeout(620)
      return w.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--art-primary').trim(),
      )
    }
    const shot = async (n) => {
      fs.mkdirSync('.build/screens', { recursive: true })
      await w.mouse.move(4, 115)
      await w.screenshot({ path: '.build/screens/' + n + '.png', scale: 'css' })
    }
    const red = await color(0)
    await w.waitForTimeout(1000)
    await shot('warm')
    await select(1)
    const blue = await color(1)
    await shot('cool')
    console.log('album colors', red, blue)
    assert.notEqual(red, blue)
    await select(2)
    await w.waitForFunction(() => !document.documentElement.classList.contains('painted'))
    await Promise.all([select(1), select(0), select(1)])
    assert.equal(await color(1), blue)
    assert.deepEqual(errors, [])
    console.log('PASS long lyrics, browse, seek, theme, missing artwork and rapid switches')
  } finally {
    await app.close()
  }
}
run()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => fs.rmSync(temp, { recursive: true, force: true }))
