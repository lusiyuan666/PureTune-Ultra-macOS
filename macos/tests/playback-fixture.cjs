const { _electron } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path')
const { fixture } = require('./support.cjs')
const temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pt-runtime-'))
const folder = fixture(temp)
module.exports = async function playbackFixture(task, prepare, beforeSelect, options = {}) {
  // Optional side-by-side refresh measurement. Exercise the real persisted
  // preference in the isolated test profile, without changing the user's app.
  if (process.env.TEST_LOCAL_PLAYBACK === '1') {
    const library = path.join(temp, 'profile', 'Library')
    fs.mkdirSync(library, { recursive: true })
    fs.writeFileSync(path.join(library, 'runtime-options.json'), '{"shareSystemPlayback":false}')
    console.log('TEST Now Playing synchronization disabled in temporary profile')
  }
  if (prepare) await prepare(folder)
  const started = performance.now()
  const exe = process.env.PURETUNE_EXE
  const app = await _electron.launch({
    executablePath:
      exe ||
      process.env.ELECTRON ||
      path.resolve('.build/vendor/electron/Electron.app/Contents/MacOS/Electron'),
    args: [
      ...(options.unaligned ? ['--disable-features=VSyncAlignedPresentation'] : []),
      ...(exe ? [] : [path.resolve('.')]),
      '--user-data-dir=' + path.join(temp, 'profile'),
    ],
  })
  const proc = app.process()
  try {
    const w = await app.firstWindow()
    const win = await app.browserWindow(w)
    const errors = []
    w.on('pageerror', (e) => errors.push(e.message))
    await w.locator('nav button').first().waitFor()
    const rpc = (op, args) => w.evaluate(([op, args]) => window.pure.invoke(op, args), [op, args])
    const click = (act) =>
      w.evaluate((act) => document.querySelector('[data-act="' + act + '"]').click(), act)
    const wait = (ms) => w.waitForTimeout(ms)
    await rpc('volume', { value: 0 })
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
    }, folder)
    await click('nav:local')
    await w.locator('[data-act="folder"]').waitFor()
    await click('folder')
    await w.locator('.row[data-track]').first().waitFor()
    const keys = (await rpc('local')).songs.map((t) => t.key)
    if (beforeSelect) await beforeSelect({ app, w, win, keys, rpc })
    await rpc('select', { key: keys[0], keys })
    await task({ app, w, win, rpc, keys, click, wait, started, folder })
    assert.deepEqual(errors, [])
  } finally {
    await app.close().finally(() => fs.rmSync(temp, { recursive: true, force: true }))
  }
  assert.equal(proc.exitCode, 0, 'test application did not exit normally')
}
