// Capture public previews in a new anonymous profile. Mask private regions
// before capture. Never open or copy the installed user's profile.
const { _electron } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path')
const profile = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pt-public-'))
async function run() {
  const bin = process.env.PURETUNE_EXE
  const app = await _electron.launch({
    executablePath:
      bin ||
      process.env.ELECTRON ||
      path.resolve('.build/vendor/electron/Electron.app/Contents/MacOS/Electron'),
    args: [...(bin ? [] : [path.resolve('.')]), '--user-data-dir=' + profile],
    timeout: 28000,
  })
  try {
    const w = await app.firstWindow()
    w.setDefaultTimeout(13000)
    assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile)
    const rpc = (op, args) => w.evaluate(([op, args]) => window.pure.invoke(op, args), [op, args])
    const click = (key) => w.locator(`[data-act="${key}"]:not([inert] *):visible`).first().click()
    await w.locator('#nav button').first().waitFor()
    await rpc('volume', { value: 0 })
    assert(!(await rpc('profile', { source: 0 })).logged)
    const win = await app.browserWindow(w)
    await win.evaluate((x) => x.setSize(1300, 820))
    await w.addStyleTag({
      content: `
  #account > button:first-child{position:relative;width:125px;height:40px}
  #account > button:first-child > *,#playlists .sideList > *{visibility:hidden!important}
  #account > button:first-child:before,#account > button:first-child:after,#playlists .sideList:after{content:"";position:absolute;left:3px;top:5px;width:30px;height:30px; border-radius:50%;background:repeating-conic-gradient(#aaabba 0 25%,#9395a6 0 50%) 0/10px 10px}
  #account > button:first-child:after,#playlists .sideList:after{left:43px;top:12px;border-radius:5px;width:71px;height:15px}
  #playlists .sideList:after{left:4px;width:81%}
 `,
    })
    let track, marker
    for (const text of process.env.PREVIEW_QUERY
      ? [process.env.PREVIEW_QUERY]
      : ['水星记 郭顶', '有何不可 许嵩', '奇妙能力歌 陈粒', '晴天', 'My Love Westlife']) {
      const songs = await rpc('search', { text, source: 0 }).catch(() => [])
      for (const t of songs
        .filter((t) => t.cover && t.fee !== 1 && !/伴奏|翻唱|DJ版|说唱版|纯音乐/.test(t.name))
        .slice(0, 3)) {
        const result = await rpc('lyrics', { source: 0, key: t.key, value: 1 }).catch(() => null)
        if (!result?.lines || result.lines.length < 16) continue
        const passage = result.lines.find(
          (l, i) =>
            i >= 7 &&
            l.ms > 46000 &&
            l.ms < 153000 &&
            result.lines[i + 1]?.ms - l.ms > 3300 &&
            l.text.trim().length > 5,
        )
        if (!passage) continue
        const ok = await rpc('select', { key: t.key, keys: [t.key] }).catch(() => false)
        if (!ok) continue
        await w.waitForTimeout(420)
        if (!(await rpc('state')).state.playing) continue
        track = t
        marker = passage.ms / 1000
        break
      }
      if (track) break
    }
    assert(track, 'Could not play a public song with timed lyrics')
    await w.waitForFunction((k) => document.querySelector('#backdrop').dataset.track === k, track.key)
    await w.locator('#hero h1').waitFor()
    await w.locator('#recommend .tile').first().waitFor()
    await w.waitForFunction(() =>
      [...document.querySelectorAll('#recommend .tile img')].slice(0, 4).every((x) => x.naturalWidth > 0),
    )
    await w.mouse.move(6, 95)
    await w.waitForTimeout(900)
    const shot = async (name) => {
      const check = await w.evaluate(() => ({
        anonymous: document.querySelector('#account button').title === '登录账号',
        masked: [...document.querySelectorAll('#account>button:first-child>*,#playlists .sideList>*')].every(
          (n) => getComputedStyle(n).visibility === 'hidden',
        ),
        publicOnly:
          !document.querySelector('.sideList') &&
          !document.querySelector('.greeting h1').textContent.includes('，'),
        noQuery: !document.querySelector('#query').value,
        playing: document.body.classList.contains('playing'),
        noPopup: !document.querySelector('dialog[open],#toast.show'),
      }))
      assert(Object.values(check).every(Boolean), JSON.stringify(check))
      fs.mkdirSync('.build/previews', { recursive: true })
      await w.screenshot({ path: '.build/previews/' + name + '.png', scale: 'css' })
    }
    await shot('home')
    await click('lyrics')
    await w.locator('#lines .line').first().waitFor()
    await w.mouse.move(8, 90)
    await rpc('seek', { value: marker + 0.1 })
    await w.waitForFunction(() => !!document.querySelector('.line.active'))
    await w.locator('body.idle').waitFor()
    await w.waitForTimeout(680)
    await shot('lyrics')
    if (process.env.PREVIEW_GALLERY === '1')
      await require('./gallery.cjs')({ w, rpc, click, track, profile, app })
    console.log(
      'Captured public previews',
      track.name,
      track.artists,
      'at',
      Math.round((await rpc('state')).state.position),
      's',
    )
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
