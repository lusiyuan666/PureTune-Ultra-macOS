const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  assert = require('node:assert/strict')
const { _electron } = require('playwright')
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function run() {
  const exe = process.env.PURETUNE_EXE
  assert(exe)
  for (const hide of [false, true, 'native']) {
    const folder = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pt-exit-'))
    const app = await _electron.launch({ executablePath: exe, args: ['--user-data-dir=' + folder] })
    try {
      const w = await app.firstWindow()
      await w.locator('nav button').first().waitFor()
      const policy = await app.evaluate(({ app }) => ({
        noShaderDiskCache: app.commandLine.hasSwitch('disable-gpu-shader-disk-cache'),
        noGPU: app.commandLine.hasSwitch('disable-gpu'),
        compositor: app.getGPUFeatureStatus().gpu_compositing,
      }))
      assert(policy.noShaderDiskCache && !policy.noGPU, 'disable persistent shader writes only')
      console.log('GPU compositing', policy.compositor)
      if (hide) await (await app.browserWindow(w)).evaluate((win) => win.close())
      await wait(hide === 'native' ? 5800 : 1800)
      const start = performance.now(),
        proc = app.process()
      const close =
        hide === 'native'
          ? require('node:util').promisify(require('node:child_process').execFile)('/usr/bin/swift', [
              '-e',
              'import AppKit; guard let a=NSRunningApplication(processIdentifier:' +
                proc.pid +
                '), a.bundleIdentifier=="com.lusiyuan666.puretune.ultra", a.terminate() else {exit(1)}',
            ])
          : app.close()
      close.catch(() => {})
      while (performance.now() - start < 16000 && proc.exitCode == null && proc.signalCode == null)
        await wait(100)
      console.log(
        hide === 'native' ? 'native' : hide ? 'hidden' : 'visible',
        'quit',
        Math.round(performance.now() - start),
        proc.exitCode,
        proc.signalCode,
      )
      if (proc.exitCode == null && proc.signalCode == null) {
        console.error('Waiting for test app', proc.pid)
        await close
        assert.fail('Quit took longer than 16s')
      }
      await close
      assert.equal(proc.exitCode, 0)
    } finally {
      await app.close().catch(() => {})
      fs.rmSync(folder, { recursive: true, force: true })
    }
  }
  console.log('PASS normal exit after visible and hidden launch')
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
