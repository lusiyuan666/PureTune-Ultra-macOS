// Optional GitHub gallery for the anonymous profile in preview.cjs.
// Pick only public pages. No comments, scan codes, library paths or account data.
const assert = require('node:assert/strict')
const path = require('node:path')

module.exports = async function gallery({ w, rpc, click, track, profile, app }) {
  const wait = (ms) => w.waitForTimeout(ms)
  const show = (s) => w.locator(s).first().waitFor()
  const shot = async (name) => {
    await wait(750)
    await w.waitForFunction(() => !document.querySelector('#toast.show'))
    assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile)
    const safe = await w.evaluate(() => {
      const account = document.querySelector('#account > button:first-child')
      return (
        account?.title === '登录账号' &&
        [...account.children].every((n) => getComputedStyle(n).visibility === 'hidden') &&
        !document.querySelector('.sideList, #qr, dialog[open]:not(#skin), .commentSong') &&
        !document.querySelector('.greeting h1')?.textContent.includes('，') &&
        ['', '郭顶'].includes(document.querySelector('#query')?.value || '') &&
        document.body.classList.contains('playing')
      )
    })
    assert(safe, 'non-public or incomplete preview, ' + name)
    await w.screenshot({
      path: path.join('.build', 'previews', name + '.jpg'),
      type: 'jpeg',
      quality: 91,
      scale: 'css',
    })
    console.log('PASS anonymous preview', name)
  }
  const wake = async () => {
    await w.mouse.move(210, 127)
    await w.mouse.move(230, 105, { steps: 3 })
    await w.waitForFunction(() => !document.body.classList.contains('idle'))
  }
  const songs = await rpc('search', { text: '郭顶', source: 0 })
  const keys = [...new Set(songs.filter((t) => t.cover && t.key !== track.key).map((t) => t.key))].slice(
    0,
    24,
  )
  assert(keys.length >= 6)
  assert((await rpc('append', { key: track.key, keys })) > 0)
  await wake()
  await w.locator('#transport [data-act="queue"]').click()
  await show('#lyricQueue .qrow')
  await w.waitForFunction(
    () =>
      [...document.querySelectorAll('#lyricQueue .qrow img')].filter((i) => i.naturalWidth > 0).length >= 4,
  )
  await w.mouse.move(668, 37)
  await shot('queue')
  await w.locator('#lyricQueue [data-act="queue"]').click()
  await wake()
  await click('coverFocus')
  await w.locator('body.idle').waitFor()
  await shot('focus')
  await wake()
  await click('coverFocus')
  await wait(750)
  await click('lyrics')
  await show('#recommend .tile')
  await wait(880)
  await w.locator('#recommend .tile').first().click()
  await show('#rows .song')
  await w.mouse.move(7, 96)
  await shot('playlist')
  await w.locator('#query').fill('郭顶')
  await w.locator('#query').press('Enter')
  await show('#artists button')
  await show('#rows .song')
  await shot('search')
  await w.locator('#artists button').first().click()
  await show('.artistBanner')
  await show('#rows .song')
  await shot('artist')
  await w.locator('#player .quality').click()
  await show('#qualityMenu:not([inert])')
  await w.mouse.move(7, 96)
  await shot('quality')
  await w.keyboard.press('Escape')
  await click('nav:home')
  await show('#recommend .tile')
  await click('skins')
  await w.locator('[data-skin="tab:4"]').click()
  await show('[data-field="Glass"]')
  await w.mouse.move(7, 96)
  await shot('glass')
  await w.locator('[data-skin="cancel"]').click()
  await click('settings')
  await show('.performance')
  await w.evaluate(() => document.querySelector('.performance').scrollIntoView({ block: 'center' }))
  await w.mouse.move(7, 96)
  await wait(980)
  await shot('settings')
}
