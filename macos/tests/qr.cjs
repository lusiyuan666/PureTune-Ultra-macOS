const { _electron } = require('playwright'),
  path = require('path')
;(async () => {
  const app = await _electron.launch({
    executablePath: process.env.PURETUNE_EXE || path.resolve('artifacts/PureTune Ultra.app/Contents/MacOS/PureTune Ultra'),
    args: ['--user-data-dir=' + path.resolve('.build/login-qa'), '--check-account'],
  })
  try {
    const w = await app.firstWindow()
    w.setDefaultTimeout(13000)
    await w.locator('[data-act="verify:0"]').click()
    await w.waitForFunction(() => document.querySelector('#qr img')?.naturalWidth > 100)
    console.log('NetEase QR rendered')
    await w.locator('[data-act="closeDialog"]').click()
    await w.locator('[data-act="source:1"]').click()
    await w.locator('[data-act="account"]').click()
    await w.locator('main [data-act="login"]:visible').click()
    await w.waitForFunction(() => document.querySelector('#qr img')?.naturalWidth > 100)
    console.log('QQ QR rendered')
  } finally {
    await app.close()
  }
})().catch((e) => {
  console.log(e)
  process.exitCode = 1
})
