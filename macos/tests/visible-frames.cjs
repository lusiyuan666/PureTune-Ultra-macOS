// Optional end-to-end display measurement on a visible, isolated macOS window.
// It never requests recording permission and does not write images or audio.
const assert = require('node:assert/strict')
const { execFile } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const run = require('node:util').promisify(execFile)
const { denseLyrics } = require('./support.cjs')

const minimum = Number(process.env.REQUIRE_HZ || 0)
const seconds = Number(process.env.FRAME_SECONDS || 10)
const unaligned = process.argv.includes('--unaligned')
const backgroundOnly = process.argv.includes('--background-only')
const profile = process.argv.includes('--extreme') ? 'Extreme' : 'Adaptive'

async function runMeter(executable, { app, w, win, rpc, click, wait }) {
  const policy = await app.evaluate(({ app }) => {
    const fs = process.getBuiltinModule('fs')
    const home = fs.realpathSync(app.getPath('userData'))
    const tmp = fs.realpathSync(process.getBuiltinModule('os').tmpdir())
    const selected = (name) =>
      app.commandLine.getSwitchValue(name).split(',').includes('VSyncAlignedPresentation')
    return {
      isolated: home.startsWith(tmp + '/pt-runtime-'),
      aligned: selected('enable-features'),
      disabled: selected('disable-features'),
    }
  })
  assert.deepEqual(policy, { isolated: true, aligned: !unaligned, disabled: unaligned })
  const prefs = await rpc('runtimeOption', { key: 'profile', text: profile })
  assert.equal(prefs.profile, profile)
  await w.evaluate(async () => {
    const player = await import('./player.js')
    player.cfg.autoHide = false
    player.cfg.lyricMotion = 'immersive'
    player.cfg.fps = 0
    await player.updateBeat()
  })
  await click('lyrics')
  await w.locator('.line.active b span').first().waitFor()
  if (backgroundOnly) {
    // Keep the same music, clock, progress bars and ambient motion. Check
    // how often these alone trigger the region detector.
    await w.addStyleTag({ content: '#lines .line .verse { visibility: hidden !important }' })
  }
  await wait(1500)
  const nonce = randomUUID().toUpperCase()
  const target = await win.evaluate((window, nonce) => {
    window.setTitle('PureTune test ' + nonce)
    return {
      id: window.getMediaSourceId().split(':')[1],
      active: window.isVisible() && window.isFocused(),
      bounds: window.getBounds(),
    }
  }, nonce)
  assert(target.active && /^\d+$/.test(target.id))
  const { hz, linkTarget } = await rpc('metrics')
  assert(hz >= minimum)
  if (hz > 60) assert.equal(linkTarget, hz)
  const initial = (await rpc('state')).state
  assert(initial.playing && initial.volume === 0)
  await w.evaluate(() => {
    const lines = document.querySelector('#lines')
    let frame,
      start,
      end,
      frames = 0,
      cues = 0,
      previous,
      obscured = false
    const tick = (t) => {
      const current = lines.querySelector('.line.active')
      if (start == null) start = t
      else frames++
      if (current && current !== previous) cues++
      previous = current
      if (!document.hasFocus() || document.hidden) obscured = true
      end = t
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    window.finishMeasure = () => {
      cancelAnimationFrame(frame)
      delete window.finishMeasure
      return { callbackHz: +((frames * 1000) / (end - start)).toFixed(3), cues, obscured }
    }
  })
  const { stdout } = await run(executable, [String(app.process().pid), target.id, String(seconds), nonce], {
    timeout: (seconds + 12) * 1000,
  })
  const result = JSON.parse(stdout)
  const motion = await w.evaluate(() => window.finishMeasure())
  const last = (await rpc('state')).state
  console.log(
    'visible frames',
    JSON.stringify({
      aligned: policy.aligned,
      profile,
      backgroundOnly,
      hz,
      linkTarget,
      ...motion,
      ...result,
    }),
  )
  assert.equal(last.track.key, initial.track.key)
  assert(last.playing && last.position - initial.position >= seconds - 0.5)
  assert(!motion.obscured && motion.cues >= seconds * 3)
  assert.deepEqual(await win.evaluate((window) => window.getBounds()), target.bounds)
  assert(result.recordingMs >= seconds * 1000 - 1)
  const trimmed = result.recordingMs - result.milliseconds
  assert(trimmed >= 219.99 && trimmed <= 450.01)
  assert.equal(result.held + result.changes, result.frameIntervals)
  if (backgroundOnly) assert(result.visibleHz < hz * 0.1, 'background is triggering the lyric detector')
  else assert(result.changes > 0)
  assert(result.visibleHz <= result.captureHz && result.gridPoints > 0)
  if (minimum) {
    assert(result.visibleHz >= minimum, 'lyric-region changes below target')
    assert(result.p95 < 1500 / minimum, '95th percentile exceeds the frame budget')
  }
}

async function main() {
  if (backgroundOnly) assert.equal(minimum, 0, 'omit REQUIRE_HZ for background measurements')
  assert(Number.isInteger(seconds) && seconds >= 3 && seconds <= 30)
  assert(Number.isFinite(minimum) && minimum >= 0)
  fs.mkdirSync('.build', { recursive: true })
  const output = fs.mkdtempSync(path.resolve('.build/display-meter-'))
  const executable = path.join(output, 'measure')
  try {
    await run(
      'xcrun',
      [
        'swiftc',
        '-parse-as-library',
        '-O',
        '-target',
        'arm64-apple-macos14.2',
        path.join(__dirname, 'visible-frames.swift'),
        '-o',
        executable,
      ],
      { timeout: 90000 },
    )
    const fixture = require('./playback-fixture.cjs')
    await fixture((args) => runMeter(executable, args), denseLyrics, null, { unaligned })
    console.log('PASS isolated playback sampling', backgroundOnly ? 'background' : 'lyrics')
  } finally {
    fs.rmSync(output, { recursive: true, force: true })
  }
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
