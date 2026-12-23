// Listen for a whole change in the live immersive view, including the time
// before a new cue exists. Synthetic words, no user account or captured text.
const path = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const fixture = require('./playback-fixture.cjs')
const traceWindow = require('./window-trace.cjs')
const n = 18000
const totalPages = Math.ceil(n / 256)
const minimum = Number(process.env.REQUIRE_HZ || 0)
const seq = ['甲', '乙', '丙', '丁']
const pause = 2300
function prepare(folder) {
  const files = fs
    .readdirSync(folder)
    .filter((s) => s.endsWith('.wav'))
    .sort()
  files.forEach((file, i) => {
    const dir = path.join(folder, 'album' + i)
    fs.mkdirSync(dir)
    fs.renameSync(path.join(folder, file), path.join(dir, file))
    fs.copyFileSync(
      path.resolve('app/generated/' + ['brand', 'qq', 'netease', 'brand'][i] + '.png'),
      path.join(dir, 'cover.png'),
    )
    const rows = Array.from({ length: n }, (_, j) => {
      const t = j * 250
      const stamp =
        [Math.floor(t / 60000), Math.floor(t / 1000) % 60]
          .map((value) => String(value).padStart(2, '0'))
          .join(':') +
        '.' +
        String(t % 1000).padStart(3, '0')
      return (
        '[' +
        stamp +
        ']' +
        seq[i] +
        (j + 1) +
        '　' +
        (j % 7 === 4 ? '风从夜色里的山海之间经过，经过了漫长的街道与旧日的车站' : '天空慢慢亮起来')
      )
    })
    fs.writeFileSync(path.join(dir, file.slice(0, -4) + '.lrc'), rows.join('\n'))
  })
}
async function checkInterrupted(w, keys, rpc) {
  // Replace the selection from inside the second packet's event handler.
  // Deliver a stale packet again while the next song is still arriving.
  const interrupted = await w.evaluate(async (keys) => {
    const player = await import('./player.js')
    let old,
      replayed = false,
      atSwitch = 0
    return new Promise((resolve, reject) => {
      let done = false
      const fail = (e) => {
        done = true
        reject(e)
      }
      window.pure.on((kind, event) => {
        if (done || kind !== 'lyricPage') return
        if (!old && event.index === 1) {
          old = event
          atSwitch = event.index + 1
          window.pure.invoke('select', { keys, key: keys[1] }).catch(fail)
        } else if (old && event.token !== old.token && event.index === 0) {
          player.acceptLyricPage({ ...old, index: 0 })
          replayed = true
          done = true
          resolve({ atSwitch, replayed })
        }
      })
      window.pure.invoke('select', { keys, key: keys[0] }).catch(fail)
      setTimeout(() => {
        if (!done) fail(Error('no replacement lyric stream'))
      }, 9000)
    })
  }, keys)
  assert.deepEqual(interrupted, { atSwitch: 2, replayed: true })
  await w.waitForFunction(
    (marker) => document.querySelector('#lines .line.active')?.textContent.includes(marker),
    seq[1],
  )
  await rpc('seek', { value: 7.5 })
  await w.waitForFunction(
    (marker) => document.querySelector('#lines .line.active')?.textContent.includes(marker),
    seq[1] + '31',
  )
  assert.equal((await rpc('state')).state.track.key, keys[1])
  assert.equal(
    await w.evaluate(
      (marker) =>
        [...document.querySelectorAll('#lines .line')].filter(
          (el) => el.textContent && !el.textContent.includes(marker),
        ).length,
      seq[1],
    ),
    0,
  )
}
async function run({ w, click, rpc, wait, keys }) {
  assert(keys.length === 4)
  w.setDefaultTimeout(11000)
  await w.evaluate(async () => {
    const p = await import('./player.js')
    p.cfg.lyricMotion = 'immersive'
    p.cfg.autoHide = false
    p.cfg.fps = 0
    await p.updateBeat()
  })
  const loading = await w.evaluate(async () => {
    const { LyricViewport } = await import('./lyric-viewport.js')
    const box = document.createElement('div')
    box.style.height = '102400px'
    const viewport = Object.assign(Object.create(LyricViewport.prototype), {
      box, nodes: new Map(), cfg: { size: 100 },
      view: {
        get clientHeight() { throw Error('measured viewport during loading') },
        scrollTo() { throw Error('forced scroll layout during loading') },
      },
    })
    viewport.reset([], '<span>载入中</span>')
    return [box.textContent, box.style.height, viewport.viewHeight, viewport.rows.length]
  })
  assert.deepEqual(loading, ['载入中', '', 0, 0])
  await click('lyrics')
  await w.locator('.line.active b span').first().waitFor()
  await w.mouse.move(800, 140)
  await wait(1500)
  await w.evaluate(() => {
    const sheets = (window.receivedPages = new Map())
    window.pure.on((kind, event) => {
      if (kind !== 'lyricPage') return
      if (!sheets.has(event.token)) sheets.set(event.token, [])
      sheets.get(event.token).push(event.index)
    })
  })
  const stop = await traceWindow(w)
  const samples = []
  for (let i = 1; i <= 3; i++) {
    const label = 'switch-' + i
    await w.evaluate(
      ([mode, key, marker]) =>
        new Promise((resolve) => {
          const times = [],
            gaps = [],
            delivered = [],
            lost = []
          let slider = document.querySelector('#transport .progress')
          const rows = document.querySelector('#lines')
          const backdrop = document.querySelector('#backdrop')
          const round = (x) => +x.toFixed(2)
          let id,
            t0,
            start,
            previous,
            first80Max = 0,
            firstCue,
            firstArt,
            visibleRows = 0,
            changes = 0,
            inks = 0,
            compared = 0,
            switches = 0,
            wrong = 0,
            active,
            lastValue,
            lastInk,
            hidden = false
          function sample(t) {
            // The frame timestamp may still be regular when JavaScript runs late.
            const at = performance.now()
            if (!times.length) {
              t0 = t
              start = at
              performance.mark('PT-start-' + mode)
              resolve()
            } else {
              const wall = round(at - previous)
              delivered.push(wall)
              if (previous - start < 80) first80Max = Math.max(first80Max, wall)
              const d = round(t - times.at(-1))
              gaps.push(d)
              if (d > 12.5) lost.push([round(times.at(-1) - t0), d])
            }
            previous = at
            times.push(t)
            if (document.hidden) hidden = true
            const cue = rows.querySelector('.line.active')
            if (!slider.isConnected) slider = document.querySelector('#transport .progress')
            const progress = slider.valueAsNumber
            const newCue = cue?.textContent.includes(marker)
            const ink = Array.from(
              cue?.querySelectorAll('b span') || [],
              (s) => s.style.backgroundImage,
            ).join('|')
            visibleRows = Math.max(visibleRows, rows.childElementCount)
            if (firstArt == null && backdrop.dataset.track === key)
              firstArt = round(performance.now() - start)
            if (firstCue != null && !newCue) wrong++
            if (newCue && ink) {
              if (firstCue == null) firstCue = round(performance.now() - start)
              else {
                compared++
                if (progress !== lastValue) changes++
                if (ink !== lastInk) inks++
              }
              if (active !== cue) switches++
              active = cue
              lastValue = progress
              lastInk = ink
            }
            id = requestAnimationFrame(sample)
          }
          id = requestAnimationFrame(sample)
          window.finishSwitch = () => {
            performance.mark('PT-end-' + mode)
            cancelAnimationFrame(id)
            delete window.finishSwitch
            const elapsed = round(times.at(-1) - t0)
            const firstCallback = delivered[0]
            delivered.sort((a, b) => a - b)
            gaps.sort((a, b) => a - b)
            return {
              mode,
              elapsed,
              frames: gaps.length,
              rate: round((gaps.length * 1000) / elapsed),
              p95: gaps[Math.floor(gaps.length * 0.95)],
              max: gaps.at(-1),
              late: lost.length,
              lost: lost.slice(0, 8),
              firstCallback,
              first80Max,
              wallP95: delivered[Math.floor(delivered.length * 0.95)],
              wallMax: delivered.at(-1),
              wallLate: delivered.filter((d) => d > 12.5).length,
              firstCue,
              firstArt,
              visibleRows,
              changes,
              inks,
              compared,
              switches,
              wrong,
              hidden,
              idle: document.body.classList.contains('idle'),
            }
          }
        }),
      [label, keys[i], seq[i]],
    )
    const selected = await rpc('next')
    await wait(pause)
    const row = await w.evaluate(() => finishSwitch())
    const { state } = await rpc('state')
    const { hz, linkTarget } = await rpc('metrics')
    assert(
      selected && state.playing && state.track.key === keys[i] && state.volume === 0 && state.position > 1.5,
    )
    samples.push({ ...row, position: +state.position.toFixed(3), n, hz, linkTarget })
  }
  await stop(samples)
  for (const x of samples) console.log('lyrics change', JSON.stringify(x))
  for (const s of samples) {
    assert(s.hz >= minimum && (!minimum || s.linkTarget >= minimum) && !s.hidden)
    assert(s.wrong === 0 && s.switches >= 7 && s.visibleRows <= 56)
    assert(s.firstCue != null && s.firstArt != null && s.compared > 30 && s.inks > s.compared * 0.9)
    assert(s.coreAnimation && s.frames > 30 && s.p95 < 50)
    assert(s.wallP95 < 50 && s.wallMax >= s.first80Max && s.first80Max >= s.firstCallback)
    if (!s.idle) assert(s.changes > s.compared * 0.85)
  }
  const sheets = await w.evaluate(() => Array.from(window.receivedPages.values()))
  assert.deepEqual(
    sheets,
    Array.from({ length: 3 }, () => Array.from({ length: totalPages }, (_, i) => i)),
  )
  await checkInterrupted(w, keys, rpc)
  console.log('PASS ' + totalPages + ' packets per song, interruption at packet 2, late replay discarded')
  console.log('PASS live immersive changes, clock progression, colors, timed rows, no stale words')
  if (minimum)
    for (const row of samples)
      assert(
        Math.round(row.rate) >= minimum && row.p95 < 1500 / minimum,
        'full sample below target ' + row.mode,
      )
}
fixture(run, prepare).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
