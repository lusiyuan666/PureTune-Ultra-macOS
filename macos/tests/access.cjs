const assert = require('node:assert/strict')
const fixture = require('./playback-fixture.cjs')
fixture(async ({ w, click, rpc, keys }) => {
  await click('settings')
  for (const key of ['opaque', 'contrast']) {
    const control = w.locator('[data-opt="' + key + '"]')
    await control.focus()
    await w.keyboard.press('Space')
    await w.waitForFunction((k) => document.body.classList.contains(k), key)
    assert.equal(await w.evaluate(() => document.activeElement.dataset.opt), key)
  }
  assert.equal(await w.locator('#player').evaluate((el) => getComputedStyle(el).backdropFilter), 'none')
  await w.locator('[data-act=playTools]').click()
  assert.equal(await w.locator('dialog').getAttribute('aria-label'), '播放工具')
  await click('tool:b')
  await w.locator('dialog [role=status]').waitFor({ timeout: 3000 })
  await rpc('playTools', { text: 'timer', value: 1 })
  await w.waitForFunction(() => document.querySelector('#toolsPane p')?.innerText.includes('暂停'))
  await w.waitForFunction(() => document.querySelector('#toolsPane p')?.innerText.includes('未启用'))
  await w.keyboard.press('Escape')
  assert.equal((await w.locator('#player [aria-valuetext]').count()) > 0, true)
  console.log('PASS keyboard focus, opaque panels, contrast, dialog error and timer refresh')
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
