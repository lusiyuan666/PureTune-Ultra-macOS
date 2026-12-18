import { $, esc, modal, rpc, toast } from './ui-kit.js'
export function editTags(track, refresh) {
  if (!track) return
  const old = [track.name, track.artists, track.album]
  const names = ['歌曲标题', '歌手', '专辑']
  modal(
    '<section id="tags"><h2>编辑标签</h2><p>将标签写入新的音频副本，原文件保持不变。</p><form>' +
      names
        .map(
          (name, i) =>
            '<label>' + name + '<input required maxlength="256" value="' + esc(old[i]) + '"></label>',
        )
        .join('') +
      '<p role="status"></p><button class="accent">预览更改</button></form></section>',
  )
  const form = $('#tags form'),
    status = form.querySelector('p'),
    apply = form.querySelector('button')
  let preview = null
  form.oninput = () => {
    preview = null
    apply.textContent = '预览更改'
    status.textContent = ''
  }
  form.onsubmit = async (e) => {
    e.preventDefault()
    const keys = [...form.querySelectorAll('input')].map((x) => x.value.trim())
    if (!keys.every(Boolean)) {
      status.textContent = '请填写全部标签'
      return
    }
    const changes = keys.flatMap((v, i) => (v === old[i] ? [] : [names[i] + '　' + old[i] + ' → ' + v]))
    if (!changes.length) {
      status.textContent = '尚未修改标签'
      return
    }
    if (preview !== JSON.stringify(keys)) {
      preview = JSON.stringify(keys)
      status.textContent = changes.join('\n')
      apply.textContent = '另存并加入曲库…'
      return
    }
    apply.disabled = true
    try {
      const result = await rpc('tagCopy', { key: track.key, keys })
      if (!result) return
      if (form.isConnected) $('dialog').close()
      toast('标签副本已保存，原文件未改动')
      await refresh()
    } catch (error) {
      status.textContent = error.message
    } finally {
      apply.disabled = false
    }
  }
}
