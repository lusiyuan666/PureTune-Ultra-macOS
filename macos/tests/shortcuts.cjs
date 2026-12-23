const waitForResult = require('./wait-for-result.cjs')
// Verify macOS accelerators in the actual menu and route key events only
// to Playwright's temporary window. Never change system key bindings.
const assert = require('node:assert/strict')
const loadAppKit = require('./appkit-fixture.cjs')
const fixture = require('./playback-fixture.cjs')
fixture(async ({ w, app, keys, rpc }) => {
  w.setDefaultTimeout(7000)
  const bindings = await app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu().items.flatMap((item) =>
      (item.submenu?.items || [])
        .filter((entry) => entry.enabled && entry.visible && entry.accelerator)
        .map((entry) => [entry.label, entry.accelerator]),
    ),
  )
  const required = {
    播放或暂停: 'Cmd+P',
    上一首: 'Cmd+Left',
    下一首: 'Cmd+Right',
    调高音量: 'Cmd+Up',
    调低音量: 'Cmd+Down',
    待播清单: 'Cmd+L',
    快速搜索: 'Cmd+K',
    搜索: 'Cmd+F',
    沉浸歌词: 'Cmd+Shift+L',
    桌面歌词: 'Cmd+Shift+D',
    切换全屏: 'Control+Command+F',
    迷你播放器: 'Cmd+Shift+M',
    播放工具: 'Cmd+Shift+T',
    显示或隐藏侧栏: 'Cmd+Shift+S',
    '添加音乐文件…': 'Cmd+O',
    '添加文件夹…': 'Cmd+Shift+O',
    '设置…': 'Cmd+,',
  }
  for (const [label, key] of Object.entries(required))
    assert.deepEqual(
      bindings.filter((entry) => entry[1] === key),
      [[label, key]],
    )
  console.log('PASS macOS menu bindings', Object.keys(required).length)

  // CDP key events bypass AppKit. Use NSMenu for the native combinations.
  await loadAppKit(app)
  async function press(key) {
    if (!key.startsWith('Meta+')) return w.keyboard.press(key)
    const ch = key.split('+').at(-1)
    const shift = key.includes('Shift')
    const code =
      { ArrowUp: 0xf700, ArrowDown: 0xf701, ArrowLeft: 0xf702, ArrowRight: 0xf703 }[ch] ?? ch.charCodeAt(0)
    assert(await app.evaluate((_, [c, s]) => globalThis.testMenu.press(c, s), [code, shift]), key)
  }
  const check = async (field, value) =>
    waitForResult(
      w,
      async ([field, value]) => {
        const { state } = await window.pure.invoke('state')
        if (field === 'key') return state.track?.key === value && state.playing
        if (field === 'position') return Math.abs(state.position - value) < 0.15
        if (field === 'volume') return Math.abs(state.volume - value) < 0.001
        return state[field] === value
      },
      [field, value],
    )
  await check('key', keys[0])
  await press('Meta+ArrowRight')
  await check('key', keys[1])
  await press('Meta+ArrowLeft')
  await check('key', keys[0])
  // Exercise volume only after the fade to pause. Restore mute before play.
  await press('Meta+p')
  await check('playing', false)
  await press('Meta+ArrowUp')
  await check('volume', 0.02)
  await press('Meta+ArrowDown')
  await check('volume', 0)
  await rpc('seek', { value: 8 })
  await check('position', 8)
  await press('ArrowRight')
  await check('position', 13)
  await press('ArrowLeft')
  await check('position', 8)
  await check('playing', false)
  await press('Space')
  await check('playing', true)
  console.log('PASS previous, next, paused ±5s seek, volume and play')

  await press('Meta+l')
  await w.waitForFunction(() => document.body.classList.contains('queued'))
  await press('Meta+Shift+s')
  await w.waitForFunction(() => document.body.classList.contains('collapsed'))
  await press('Meta+f')
  await w.waitForFunction(
    () => document.activeElement?.id === 'query' && !document.body.matches('.collapsed,.queued'),
  )
  await press('Space')
  await check('playing', true)
  await press('Escape')
  await press('Meta+Shift+l')
  await w.waitForFunction(() => document.querySelector('#shell').inert)
  await press('Meta+f')
  await w.waitForFunction(
    () => !document.querySelector('#shell').inert && document.activeElement?.id === 'query',
  )
  await press('Escape')
  await press('Meta+Shift+t')
  await w.locator('#toolsPane').waitFor()
  await press('Escape')
  await w.locator('#toolsPane').waitFor({ state: 'hidden' })
  await press('Meta+k')
  await w.locator('#quick input').waitFor()
  await press('Escape')
  await check('volume', 0)
  console.log('PASS queue, sidebar, search focus, typing space, immersive, play tools, quick search')
}).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
