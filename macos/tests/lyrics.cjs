// Play the actual renderer against a deterministic, original bilingual lyric fixture.
const { _electron } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-lyric-'))
const shots = path.resolve('.build/screens')
fs.mkdirSync(shots, { recursive: true })
async function run() {
  const bin = process.env.PURETUNE_EXE
  const app = await _electron.launch({
    executablePath:
      bin ||
      process.env.ELECTRON ||
      path.resolve('.build/vendor/electron/Electron.app/Contents/MacOS/Electron'),
    args: [...(bin ? [] : [path.resolve('.')]), '--user-data-dir=' + dir],
  })
  try {
    const w = await app.firstWindow()
    w.setDefaultTimeout(14000)
    const errors = []
    w.on('pageerror', (e) => errors.push(e.message))
    await w.locator('nav button').first().waitFor()
    const click = (key) =>
      w
        .locator('[data-act="' + key + '"]:not([inert] *):visible')
        .first()
        .click()
    const shot = async (name) =>
      w.screenshot({ path: path.join(shots, 'motion-' + name + '.png'), scale: 'css' })
    await app.evaluate(({ ipcMain }) => {
      const words = [
        '向海面借一片光',
        '沿着旧路慢慢走',
        '夜车开过远处的桥',
        '等风吹散薄雾',
        '海岸亮起一排星星',
        '在灯塔熄灭之前',
        '听见潮汐轻轻呼吸',
        '把心事留给晚风',
        '明天就要抵达',
        '无名的小岛',
        '在第一缕晨光里',
        '我又听见夏天',
      ]
      const lines = Array.from({ length: 480 }, (_, i) => {
        const text = words[i % words.length],
          ms = i * 2100
        return {
          text,
          ms,
          translation: i === 4 ? 'The lamps along the coast come to life' : '',
          words: [...text].map((_, n) => ({
            offset: n,
            length: 1,
            startMs: ms + n * 235,
            durationMs: n === text.length - 1 ? 420 : 235,
          })),
        }
      })
      // One timed token spanning several visual lines, including joined emoji
      // and a combining mark. Fragmentation must not restart the highlight.
      const wrapped = lines[405]
      wrapped.text = '从山脚一直走到夜色尽头，海风带着船舷上的光，沿着灯塔的方向又飘回小小的码头🎙️e\u0301'
      wrapped.words = [{ offset: 0, length: wrapped.text.length, startMs: wrapped.ms, durationMs: 1800 }]
      const events = []
      ipcMain.removeHandler('invoke')
      ipcMain.handle('invoke', async (e, op, a = {}) => {
        events.push({ op, a })
        if (op === 'events') return events
        if (op === 'lyrics') return { lines, source: '时间轴测试', timed: true }
        if (op === 'matchSearch' && a.text === '迟到结果') await new Promise((r) => setTimeout(r, 310))
        if (op === 'matchSearch')
          return [
            { key: '1--75', source: 1, name: '远处的桥', artists: '小岛', album: '潮汐', durationMs: 210000 },
          ]
        if (op === 'chorus') return null
        return true
      })
    })
    await w.evaluate(async () => {
      const player = await import('./player.js')
      player.cfg.autoHide = false
      player.cfg.translate = true
      player.cfg.visualizer = false
      player.setState({
        ...player.ctx.state,
        volume: 0,
        playing: false,
        position: 6.5,
        duration: 1008,
        track: {
          key: '0-17',
          source: 0,
          name: '远处的桥',
          artists: '小岛',
          album: '潮汐',
          durationMs: 1008000,
        },
      })
      player.immersive(true)
    })
    const active = w.locator('#rolling .active')
    const cue = (i) =>
      w.waitForFunction((i) => document.querySelector('.line.active')?.dataset.act === 'jump:' + i, i)
    const progress = (position) =>
      w.evaluate(
        async (position) => (await import('./player.js')).progress({ position, duration: 1008, peak: 0 }),
        position,
      )
    const center = () =>
      active.evaluate((el) => {
        const view = el.closest('#rolling').getBoundingClientRect(),
          row = el.getBoundingClientRect()
        return Math.abs(row.top + row.height / 2 - view.top - 0.43 * view.height)
      })
    await cue(3)
    await w.waitForTimeout(730)
    assert((await center()) < 1.2, 'wrong anchor')
    const step = await w.evaluate(async () => {
      const p = await import('./player.js')
      const get = (i) => document.querySelector('[data-act="jump:' + i + '"]')
      const old = get(4).getBoundingClientRect().top
      p.progress({ position: 9.16, duration: 1008 })
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      return {
        difference: Math.abs(get(4).getBoundingClientRect().top - old),
        motion: [3, 4, 5, 6].map((i) => {
          const a = get(i).glide
          if (!a) return null
          const { duration, delay, easing } = a.effect.getTiming()
          return { duration, delay, easing }
        }),
      }
    })
    console.log('cue', JSON.stringify(step))
    assert(step.difference < 16)
    assert.deepEqual(
      step.motion.map((m) => m.delay),
      [0, 0, step.motion[2].delay, step.motion[2].delay * 2],
    )
    assert(step.motion[2].delay >= 21 && step.motion[2].delay <= 22)
    await cue(4)
    await w.waitForTimeout(720)
    assert((await center()) < 1.2)
    const info = await active.evaluate((el) => {
      const spans = [...el.querySelectorAll('[data-ms]')]
      return {
        first: spans[0].style.transform,
        ink: spans[3].style.backgroundImage,
        scale: spans[2].style.transform,
        depth: getComputedStyle(el.nextElementSibling.firstElementChild).opacity,
      }
    })
    console.log('sweep', info)
    assert(info.ink.includes('linear-gradient') && info.scale.includes('scale(') && info.depth === '0.48')
    const fills = () =>
      active.evaluate((el) =>
        el.parts.map(({ el: word }) => {
          const style = getComputedStyle(word)
          return { fill: word.className, color: style.color, image: style.backgroundImage !== 'none' }
        }),
      )
    const state = await fills()
    assert(state.slice(0, 3).every((x) => x.fill === 'sung' && !x.image))
    assert(state[3].fill === 'sweeping' && state[3].image)
    assert(state.slice(4).every((x) => x.fill === '' && !x.image))
    assert.notEqual(state[0].color, state.at(-1).color)
    await shot('words')
    await progress(8.4)
    await w.waitForFunction(() => document.querySelector('.line.active [data-ms]').style.transform === '')
    assert((await fills()).every((x) => x.fill === '' && !x.image))
    await progress(8.635)
    await w.waitForFunction(() =>
      document.querySelector('.line.active [data-ms]').style.transform.includes('1.006'),
    )
    await progress(9.5)
    await w.waitForFunction(() =>
      document.querySelector('.line.active [data-ms]').style.transform.includes('scale(1)'),
    )
    await progress(10.6)
    await cue(5)
    await w.waitForTimeout(92)
    const jump = await w.evaluate(async () => {
      const p = await import('./player.js')
      const el = document.querySelector('[data-act="jump:6"]')
      const top = el.getBoundingClientRect().top
      p.progress({ position: 12.7, duration: 1008 })
      await new Promise((r) => requestAnimationFrame(r))
      return Math.abs(el.getBoundingClientRect().top - top)
    })
    assert(jump < 25, 'interrupted step jumped ' + jump)
    await w.mouse.move(863, 365)
    await w.mouse.down()
    await w.mouse.move(860, 270, { steps: 8 })
    await w.waitForTimeout(3600)
    assert(await w.locator('#rolling.browse').count())
    await w.mouse.up()
    await w.waitForFunction(() => !document.querySelector('#rolling.browse'))
    await w.waitForTimeout(740)
    assert((await center()) < 1.2)
    assert.equal(
      (await w.evaluate(() => window.pure.invoke('events'))).filter((e) => e.op === 'seek').length,
      0,
    )
    await progress(840.1)
    await cue(400)
    assert(await active.evaluate((el) => Math.abs(el.start) <= 220))
    await w.waitForTimeout(690)
    assert((await center()) < 1.2)
    await w.emulateMedia({ reducedMotion: 'reduce' })
    await progress(842.32)
    await cue(401)
    assert(await active.evaluate((el) => !el.glide && !el.querySelector('[data-ms]').style.transform))
    await w.emulateMedia({ reducedMotion: 'no-preference' })
    await click('match')
    await click('lookup:1')
    await w.locator('#versions button').first().waitFor()
    const input = w.locator('#words')
    await input.fill('迟到结果')
    assert.equal(await w.locator('#versions button').count(), 0)
    await input.press('Enter')
    await input.fill('')
    await w.waitForTimeout(410)
    assert.equal(await w.locator('#versions button').count(), 0)
    assert.equal(await w.locator('#matchStatus').textContent(), '请输入歌名和歌手')
    await input.fill('远处的桥')
    assert.equal(await w.locator('#matchStatus').textContent(), '按回车或点击搜索')
    await input.press('Enter')
    await w.locator('#versions button').first().waitFor()
    await shot('match')
    await click('version:1--75')
    await cue(401)
    await click('match')
    assert.equal(await w.locator('[data-act=resetLrc]').innerText(), '恢复原版歌词')
    await click('resetLrc')
    await cue(401)
    const history = await w.evaluate(() => window.pure.invoke('events'))
    assert(history.some((e) => e.op === 'lyrics' && e.a.key === '0-17' && e.a.to === '1--75'))
    assert(history.some((e) => e.op === 'lyrics' && e.a.text === 'reset'))
    assert(history.some((e) => e.op === 'matchSearch' && e.a.text === '迟到结果'))
    assert(history.some((e) => e.op === 'cancelMatch'))
    assert(!history.some((e) => e.op === 'select'))
    const wrapped = async (ms) => {
      await progress((405 * 2100 + ms) / 1000)
      await cue(405)
      await w.waitForFunction((ms) => {
        const el = document.querySelector('.line.active')
        return Math.abs(el.lastTime - 405 * 2100 - ms) < 0.1
      }, ms)
      return fills()
    }
    const middle = await wrapped(920)
    const glyphs = await active.evaluate((el) => ({
      last: el.parts.slice(-2).map((w) => w.el.textContent),
      lines: new Set(el.parts.map((w) => w.el.offsetTop)).size,
      masks: [...el.querySelectorAll('[data-emoji]')].map((span) => [
        span.textContent,
        getComputedStyle(span).backgroundClip,
      ]),
    }))
    assert.deepEqual(glyphs.last, ['🎙️', 'e\u0301'])
    assert(glyphs.lines >= 2)
    assert.deepEqual(glyphs.masks, [['🎙️', 'text']])
    assert(middle[0].fill === 'sung' && middle.at(-1).fill === '')
    const edges = middle.filter((x) => x.image)
    assert(edges.length >= 1 && edges.length <= 2 && edges.every((x) => x.fill === 'sweeping'))
    assert((await wrapped(1850)).every((x) => x.fill === 'sung' && !x.image))
    assert.deepEqual(await wrapped(920), middle)
    assert((await wrapped(0)).every((x) => x.fill === '' && !x.image))
    assert.deepEqual(errors, [])
    console.log(
      'PASS focus, delayed rows, mid-flight continuity, held drag, seek, rewind, reduced motion, alternate lyrics and reset',
    )
  } finally {
    await app.close()
  }
}
run()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => fs.rmSync(dir, { recursive: true, force: true }))
