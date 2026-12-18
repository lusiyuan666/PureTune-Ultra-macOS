const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path')
const fixture = require('./playback-fixture.cjs')
fixture(async ({ w, rpc, app, keys, click, wait, folder }) => {
  const profile = path.join(folder, '恢复.json'),
    report = path.join(folder, '报告.json')
  await app.evaluate(
    ({ dialog }, [a, b]) => {
      dialog.showSaveDialog = async (_, opts) => ({
        canceled: false,
        filePath: opts.defaultPath.includes('Diagnostics') ? b : a,
      })
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [a] })
    },
    [profile, report],
  )
  await click('settings')
  await click('cachePanel')
  await w.locator('#storage select[name=covers]').selectOption('4')
  await click('applyLimit')
  await w.waitForFunction(() =>
    document.querySelector('#storage [role=status]')?.innerText.includes('已保存'),
  )
  assert.equal((await rpc('maintenance', { action: 'status' })).limits.covers, 4)
  await click('closeDialog')
  await click('prefSave')
  await wait(320)
  const prefs = JSON.parse(fs.readFileSync(profile, 'utf8'))
  assert.equal(prefs.preferences.lyricMotion, 'classic')
  await w.locator('[data-opt=lyricMotion]').selectOption('light')
  await click('prefPreview')
  await w.locator('[data-act^="prefApply:"]').click()
  await w.waitForFunction(() => document.querySelector('[data-opt=lyricMotion]')?.value === 'classic')
  await click('diagnostics')
  await wait(310)
  const data = fs.readFileSync(report, 'utf8')
  const info = JSON.parse(data)
  assert(info.runtime && info.version && info.processes.length)
  for (const text of [folder, keys[0], '暮色', 'cookie', 'device', 'account', '/Users/'])
    assert(!data.includes(text))
  console.log('PASS memory limit, diagnostics allowlist and native settings backup and preview')
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
