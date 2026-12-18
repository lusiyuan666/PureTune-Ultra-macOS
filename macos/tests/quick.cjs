const assert = require('node:assert/strict')
const fixture = require('./playback-fixture.cjs')
fixture(async ({ w, app, rpc, keys }) => {
  const open = async () => {
    await w.keyboard.press('Meta+k')
    await w.locator('#quick input').waitFor({ timeout: 5000 })
  }
  await open()
  await w.locator('#quick input').fill('云端')
  await w.locator('#quickItems button').filter({ hasText: '02 云端' }).waitFor()
  await w.keyboard.press('Meta+Enter')
  await w.waitForFunction(async (key) => (await window.pure.invoke('state')).queue[1].key === key, keys[1])
  await open()
  assert(
    await w
      .locator('#quickItems button')
      .first()
      .innerText()
      .then((s) => s.includes('最近搜索')),
  )
  await w.locator('#quick input').fill('晨曦')
  await w.keyboard.press('Enter')
  await w.waitForFunction(async (key) => (await window.pure.invoke('state')).state.track.key === key, keys[2])
  await open()
  await w.locator('#quick input').fill('采样率')
  await w.locator('#quickItems button').filter({ hasText: '在设置中查找' }).click()
  const field = w.locator('#settingSearch')
  await field.waitFor({ timeout: 4000 })
  assert.equal(await field.inputValue(), '采样率')
  assert(await w.locator('#outputDevices').isVisible())
  assert(!(await w.locator('[data-opt=lyricMotion]').isVisible()))
  await field.fill('歌词动效')
  assert(await w.locator('[data-opt=lyricMotion]').isVisible())
  await open()
  await w.locator('#clearQuick').click()
  await w.locator('#quick input').fill('单曲')
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('invoke')
    ipcMain.handle('invoke', async (e, op, a) => {
      if (op === 'suggest')
        return {
          songs: [
            { key: a.source + '-114', source: a.source, name: '测试单曲', artists: '艺术家', album: '专辑' },
          ],
          artists: [],
        }
      if (op === 'local') return { songs: [] }
      return true
    })
  })
  for (const service of ['QQ 音乐', '网易云音乐']) {
    await w
      .locator('#quickItems button')
      .filter({ hasText: service + ' · 搜索' })
      .click()
    await w
      .locator('#quickItems button')
      .filter({ hasText: '测试单曲' })
      .filter({ hasText: service })
      .waitFor({ timeout: 4000 })
  }
  await w.screenshot({ path: '.build/screens/quick.png', scale: 'css' })
  await w.keyboard.press('Escape')
  assert(!(await w.locator('#quick').isVisible()))
  console.log('PASS queue, local, settings filter, history, QQ and Netease simulated results')
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
