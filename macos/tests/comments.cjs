const waitForResult = require('./wait-for-result.cjs')
// Playwright replaces only the isolated instance's IPC handler. No personal account or cloud write.
const { _electron } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os')
const profile = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pt-comments-'))
async function run() {
  const exe = process.env.PURETUNE_EXE
  const app = await _electron.launch({
    executablePath:
      exe ||
      process.env.ELECTRON ||
      path.resolve('.build/vendor/electron/Electron.app/Contents/MacOS/Electron'),
    args: [...(exe ? [] : [path.resolve('.')]), '--user-data-dir=' + profile],
    timeout: 35000,
  })
  try {
    const w = await app.firstWindow()
    w.setDefaultTimeout(9500)
    const errors = []
    w.on('pageerror', (e) => errors.push(e.message))
    const click = (key) =>
      w
        .locator('[data-act="' + key + '"]:visible')
        .first()
        .click()
    const shot = async (key) => {
      fs.mkdirSync('.build/screens', { recursive: true })
      await w.mouse.move(7, 70)
      await w.waitForTimeout(320)
      await w.screenshot({ path: '.build/screens/comments-' + key + '.png', scale: 'css' })
    }
    await w.locator('nav button').first().waitFor()
    await app.evaluate(({ ipcMain }) => {
      const calls = []
      ipcMain.removeHandler('invoke')
      ipcMain.handle('invoke', async (_, op, a) => {
        if (op === 'events') return calls
        if (op === 'lyrics')
          return {
            timed: true,
            source: '测试歌词',
            lines: [
              '河堤上的灯陆续亮起',
              '天空还留着晚霞',
              '远处的汽笛慢慢响起',
              '风把云推向海面',
              '我们在桥上听完这首歌',
              '等最后一班车',
              '经过熟悉的路口',
            ].map((text, i) => ({ text, ms: i * 3500, words: [] })),
          }
        if (op !== 'comments') return null
        calls.push(a)
        if (a.key === '0-1') await new Promise((r) => setTimeout(r, 680))
        const row = {
          author: '听众',
          initial: '听',
          text: '一首歌的回忆 <img onerror=alert()>',
          quote: '好久不见',
          detail: '昨天 · 12 赞',
        }
        const comments = [
          ['清风', '前奏刚响，就想起夏天傍晚骑车去海边的那段路。', '昨天 · 128 赞'],
          [
            '听风的人',
            '我也喜欢这里，一到副歌，鼓声就像浪花拍在堤岸上。',
            '昨天 · 57 赞',
            '最喜欢第二段的鼓点。',
          ],
          ['小满', '今天下班绕了远路，正好听完最后一段。', '周三 · 39 赞'],
          ['橘子汽水', '戴上耳机才听见开头的浪声。', '周二 · 24 赞'],
          ['阿南', '在去看海的火车上听到这首，窗外刚好是日落。', '周二 · 19 赞'],
        ].map(([author, text, detail, quote]) => ({ author, text, detail, quote, initial: author[0] }))
        return {
          hot: calls.length <= 2 ? [{ ...row, author: a.key }] : comments,
          latest: a.value ? [{ ...row, author: '第2页' }] : comments,
          more: !a.value,
          total: 36,
        }
      })
    })
    const set = (source) =>
      w.evaluate(async (source) => {
        const { setState, ctx } = await import('./player.js')
        setState({
          ...ctx.state,
          track: {
            source,
            key: source + '-1',
            name: '蓝色海岸',
            artists: '夏日乐队',
            artistList: [],
            cover: '',
          },
          position: 11,
          duration: 219,
        })
      }, source)
    await set(0)
    await w.locator('#player [data-act="comments"]').click()
    await waitForResult(w, async () => (await window.pure.invoke('events')).length === 1)
    await set(1)
    await w.waitForTimeout(800)
    assert.equal(await w.locator('#drawer article b').textContent(), '1-1')
    assert.equal(await w.locator('#drawer article img').count(), 0)
    await click('commentTab:latest')
    await click('commentTab:next')
    await w.locator('#drawer article b').filter({ hasText: '第2页' }).waitFor()
    await click('commentTab:prev')
    await w.locator('#drawer article b').filter({ hasText: '清风' }).waitFor()
    await shot('main')
    await w.locator('#drawer [data-act="comments"]').click()
    await w.locator('#player .mini').click()
    await w.bringToFront()
    await w.waitForFunction(() => document.documentElement.dataset.render === 'lyrics')
    await w.locator('#transport [data-act="comments"]').click()
    await w
      .locator('#lyricQueue article')
      .first()
      .waitFor()
      .catch(async (error) => {
        console.log(
          'comments',
          await w.evaluate(() => [
            document.visibilityState,
            document.documentElement.dataset.render,
            document.body.className,
            document.querySelector('#lyricQueue').textContent.slice(0, 100),
          ]),
          errors,
        )
        throw error
      })
    await shot('lyrics')
    // Always go through the app's close-to-background and Dock activation path.
    // On a live desktop also exercise raw hide/show. macOS can suppress those
    // notifications on the lock screen, where the occlusion input is simulated.
    const count = () => w.evaluate(async () => (await window.pure.invoke('events')).length)
    const windowHandle = await app.browserWindow(w)
    const simulated = process.env.TEST_OCCLUSION_FIXTURE === '1'
    for (const path of simulated ? ['close'] : ['close', 'hide']) {
      await w.locator('#lyricQueue [data-act="comments"]').click()
      const requests = await count()
      await windowHandle.evaluate((win, path) => (path === 'close' ? win.close() : win.hide()), path)
      await waitForResult(w, () => document.documentElement.dataset.render === 'idle')
      assert(!(await windowHandle.evaluate((win) => win.isVisible())))
      await w.evaluate(() => document.querySelector('#transport [data-act="comments"]').click())
      assert.equal(await w.locator('#lyricQueue .commentRows').count(), 1)
      assert.equal(await count(), requests)
      if (path === 'close') await app.evaluate(({ app }) => app.emit('activate'))
      else await windowHandle.evaluate((win) => win.show())
      await waitForResult(w, () => document.documentElement.dataset.render === 'lyrics')
      assert(await windowHandle.evaluate((win) => win.isVisible()))
      await w.locator('#lyricQueue article').first().waitFor()
      assert.equal(await count(), requests + 1)
      console.log('PASS hidden comments defer the request and load once on return', path)
    }
    await w.locator('#lyricQueue [data-act="queue"]').click()
    await w.locator('#lyricQueue .qrows').waitFor()
    await w.locator('#lyricQueue [data-act="comments"]').click()
    await w.locator('#lyricQueue article').first().waitFor()
    await set(2)
    assert.match(await w.locator('#lyricQueue').innerText(), /本地歌曲暂无/)
    assert.equal(
      await w.evaluate(async () => (await window.pure.invoke('events')).some((a) => a.key === '2-1')),
      false,
    )
    assert.deepEqual(errors, [])
    console.log('PASS comments: delayed switch, escaping, pagination, drawer swap, local privacy')
  } finally {
    await app.close()
  }
}
run()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => fs.rmSync(profile, { recursive: true, force: true }))
