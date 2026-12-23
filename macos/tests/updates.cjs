// End-to-end QA in a throwaway app and profile. Network fixtures are injected
// only by Playwright, never by a production command-line option or renderer IPC.
const { _electron } = require('playwright')
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path')
const { execFileSync: exec } = require('node:child_process')
const assert = require('node:assert/strict')
const { filename, deltaName } = require('../app/update-feed.cjs')
const { version } = require('../package.json')
const screenshot = path.resolve('.build/screens')
fs.mkdirSync(screenshot, { recursive: true })
const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pt-update-'))
const appPath = path.join(tmp, 'PureTune Ultra.app'),
  profile = path.join(tmp, 'profile')
const exe = path.join(appPath, 'Contents/MacOS/PureTune Ultra')
const src =
  process.env.PURETUNE_EXE || path.resolve('artifacts/PureTune Ultra.app/Contents/MacOS/PureTune Ultra')
const deltaFrom = process.env.UPDATE_DELTA_FROM
const live = process.env.UPDATE_LIVE === '1'
const remote = process.env.UPDATE_PUBLIC_UPGRADE === '1'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const read = () =>
  JSON.parse(fs.readFileSync(path.join(appPath, 'Contents/Resources/app/package.json'))).version
const procs = () =>
  exec('/bin/ps', ['-A', '-o', 'pid=,command='], { encoding: 'utf8' })
    .split('\n')
    .filter((l) => l.includes(exe + ' --user-data-dir=' + profile))
async function run() {
  if (!live) {
    exec('/usr/bin/ditto', ['--norsrc', '--noextattr', path.resolve(src, '../../..'), appPath])
    const file = path.join(appPath, 'Contents/Resources/app/package.json')
    const pkg = JSON.parse(fs.readFileSync(file))
    if (process.env.UPDATE_ORIGINAL === '1') {
      assert(['1.2.13', '1.2.15', '1.2.17', '1.2.18', '1.2.25', '1.3.0', '1.3.1'].includes(pkg.version))
      exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', appPath])
      if (deltaFrom) assert.equal(deltaFrom, pkg.version)
      console.log('PASS original signed application', pkg.version)
    } else {
      pkg.version = '1.2.13'
      fs.writeFileSync(file, JSON.stringify(pkg))
      exec('/usr/bin/plutil', [
        '-replace',
        'CFBundleShortVersionString',
        '-string',
        pkg.version,
        path.join(appPath, 'Contents/Info.plist'),
      ])
      exec('/usr/bin/codesign', ['-fs', '-', '--deep', appPath], { stdio: 'pipe' })
    }
  }
  // Test manual checks independently of the three-second startup prompt.
  // A slow app launch can otherwise put the automatic modal over Settings.
  fs.mkdirSync(path.join(profile, 'Updates'), { recursive: true })
  fs.writeFileSync(
    path.join(profile, 'Updates/preferences.json'),
    JSON.stringify({ automatic: true, stable: { attempted: Date.now() } }),
  )
  const app = await _electron.launch({
    executablePath: live ? src : exe,
    args: ['--user-data-dir=' + profile],
    timeout: 30000,
  })
  let closed = false
  try {
    const w = await app.firstWindow()
    const errors = []
    w.on('pageerror', (e) => errors.push(e.message))
    w.setDefaultTimeout(35000)
    const click = (key) =>
      w
        .locator('[data-act="' + key + '"]:not([inert] *):visible')
        .first()
        .click()
    const shot = async (n) => {
      await w.waitForTimeout(300)
      await w.screenshot({ path: path.join(screenshot, 'update-' + n + '.png'), scale: 'css' })
    }
    const waitStatus = async (text) =>
      w.waitForFunction((text) => document.querySelector('#updateStatus')?.textContent.includes(text), text)
    const tabPos = async () => w.locator('#updateCard .update-tabs').boundingBox()
    if (!live && !remote)
      await app.evaluate(
        ({ app }, paths) => {
          const fs = process.getBuiltinModule('fs')
          const { Readable } = process.getBuiltinModule('stream')
          global.fetch = async (url, opts) => {
            if (url.href.endsWith('.json')) {
              await new Promise((r) => setTimeout(r, 600))
              return new Response(fs.readFileSync(url.href.endsWith('beta.json') ? paths.beta : paths.stable))
            }
            if (!url.href.endsWith(paths.expected)) throw Error('Unexpected URL')
            const begin = Number(opts.headers.Range?.match(/\d+/)?.[0] || 0)
            if (begin) fs.writeFileSync(paths.range, String(begin))
            const length = fs.statSync(paths.dmg).size
            const chunkSize = Math.min(1024 * 1024, Math.max(1, Math.ceil(length / 180)))
            const chunks = async function* () {
              for await (const chunk of fs.createReadStream(paths.dmg, {
                start: begin,
                highWaterMark: chunkSize,
              })) {
                opts.signal.throwIfAborted()
                await new Promise((r) => setTimeout(r, 18))
                yield chunk
              }
            }
            return new Response(Readable.toWeb(Readable.from(chunks())), {
              status: begin ? 206 : 200,
              headers: { 'content-range': 'bytes ' + begin + '-' + (length - 1) + '/' + length },
            })
          }
        },
        {
          beta: process.env.LOCAL_BETA_FEED || path.resolve('../updates/beta.json'),
          stable: process.env.LOCAL_UPDATE_FEED || path.resolve('../updates/stable.json'),
          expected: deltaFrom ? deltaName(deltaFrom, version) : filename(version),
          dmg: path.resolve('artifacts', deltaFrom ? deltaName(deltaFrom, version) : filename(version)),
          range: path.join(tmp, 'range'),
        },
      )
    await w.locator('nav button').first().waitFor()
    await click('settings')
    await w.locator('#updateCard').waitFor()
    await w.waitForTimeout(400)
    await shot('settings')
    if (await w.locator('#autoUpdates').isChecked()) await w.locator('#autoUpdates').uncheck()
    const pos = await tabPos()
    await click('updater:check')
    await shot('checking')
    assert.deepEqual(await tabPos(), pos)
    await waitStatus(live ? '已是最新' : '发现新版本')
    await shot(live ? 'current' : 'available')
    assert.deepEqual(await tabPos(), pos)
    await w.locator('#updateWindow [data-act="updater:beta"]').click()
    await waitStatus(live ? '已是最新' : '发现新版本')
    await w.waitForFunction(
      () => document.querySelector('#updateWindow [aria-pressed=true]')?.textContent === '测试版',
    )
    console.log('PASS both channels, fixed position, dialog, automatic preference')
    await w.locator('dialog .close').click()
    await w.locator('#updateCard [data-act="updater:stable"]').click()
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()
        .items[0].submenu.items.find((i) => i.label === '检查更新…')
        .click(),
    )
    await waitStatus(live ? '已是最新' : '发现新版本')
    assert.equal(await w.locator('#updateWindow').count(), 1)
    assert.deepEqual(errors, [])
    if (live) return
    await click('updater:skip')
    await w.waitForFunction(() =>
      document.querySelector('#updateCard .update-strip small').textContent.includes('已跳过'),
    )
    await click('updater:check')
    await waitStatus('发现新版本')
    await click('updater:install')
    await w.waitForFunction(() => document.querySelector('#updateProgress')?.value > 0.03)
    await shot('progress')
    await click('updater:pause')
    await waitStatus('已暂停')
    await click('updater:install')
    const end = Date.now() + 240000
    for (; Date.now() < end && !w.isClosed(); ) {
      const text = await w
        .locator('#updateStatus')
        .textContent({ timeout: 800 })
        .catch(() => '')
      if (text && !/正在|即将|已暂停/.test(text)) throw Error(text)
      await sleep(350)
    }
    closed = w.isClosed()
    assert(closed, 'app did not close for update')
    if (!remote) assert(+fs.readFileSync(path.join(tmp, 'range'), 'utf8') > 0)
    for (let n = 0; n < 160; n++) {
      if (
        read() === version &&
        !fs.readdirSync(tmp).some((n) => n.startsWith('.PureTune-Update-')) &&
        procs().length
      )
        break
      await sleep(300)
    }
    assert.equal(read(), version)
    assert(!fs.readdirSync(tmp).some((n) => n.startsWith('.PureTune-Update-')), 'staging not cleared')
    assert(procs().length > 0, 'updated application did not restart')
    assert.equal(JSON.parse(fs.readFileSync(path.join(profile, 'Updates/preferences.json'))).automatic, false)
    exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', appPath])
    console.log(
      'PASS signed',
      deltaFrom ? 'delta' : 'DMG',
      'pause/resume, replacement and healthy restart',
      version,
    )
  } finally {
    if (!closed) await app.close().catch(() => {})
    for (const l of procs()) process.kill(Number(l.trim().split(/\s+/)[0]), 'SIGTERM')
    await sleep(700)
  }
}
run()
  .then(() => fs.rmSync(tmp, { force: true, recursive: true }))
  .catch((e) => {
    console.error(e.message, tmp)
    process.exitCode = 1
  })
