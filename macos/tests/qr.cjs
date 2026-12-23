// Anonymous live check. Never save QR pixels, session identifiers or the profile.
const { _electron } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

async function check() {
  const profile = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pt-scan-'))
  let app
  try {
    app = await _electron.launch({
      executablePath:
        process.env.PURETUNE_EXE ||
        path.resolve('artifacts/PureTune Ultra.app/Contents/MacOS/PureTune Ultra'),
      args: ['--user-data-dir=' + profile, '--check-account'],
    })
    const w = await app.firstWindow()
    w.setDefaultTimeout(23000)
    // Anonymous QR rendering needs a disposable session, not the login
    // keychain of the person running this test. Keep the random session key
    // in the test process only. Never persist it or override normal app code.
    await app.evaluate(({ app, safeStorage }, testDir) => {
      if (app.getPath('userData') !== testDir || !app.commandLine.hasSwitch('check-account'))
        throw Error('QR test requires its own temporary profile')
      safeStorage.encryptStringAsync = async () => Buffer.from('ephemeral-qr-test')
    }, profile)
    const errors = []
    w.on('pageerror', (e) => errors.push(e.name))
    const step = async (type) => {
      await w.waitForFunction(
        (t) =>
          document.querySelector('dialog[open] h2')?.textContent === t + '扫码登录' &&
          document.querySelector('#qr img')?.naturalWidth > 100,
        type,
      )
      console.log('PASS rendered login code for', type)
    }
    const click = (name) => w.locator('dialog[open] [data-act="' + name + '"]').click()
    await click('verify:0')
    await step('网易云音乐')
    await click('closeDialog')
    await w.locator('[data-act="source:1"]').click()
    await w.locator('[data-act="account"]').click()
    await w.locator('main [data-act="login"]:visible').click()
    await step('QQ')
    await click('wechat')
    await step('微信')
    await click('login')
    await step('QQ')
    // Cancel while a different provider is still generating its image.
    await click('wechat')
    await click('closeDialog')
    await w.waitForTimeout(2300)
    assert.equal(await w.locator('dialog[open] #qr, #qr img').count(), 0)
    assert.deepEqual(errors, [])
    console.log('PASS switch and dismiss login without late images')
  } finally {
    if (app) await app.close()
    fs.rmSync(profile, { recursive: true, force: true })
  }
}
check().catch((e) => {
  console.error('QR verification failed', e.name, e.message.split('\n')[0].slice(0, 140))
  process.exitCode = 1
})
