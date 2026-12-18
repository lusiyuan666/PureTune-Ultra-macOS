import { btn, esc, rpc } from './ui-kit.js'

// One bounded page plus the first response for fast tab switches.
let panel,
  track,
  first,
  page,
  hot,
  pending,
  deferred,
  generation = 0
function cancel() {
  generation++
  if (pending) rpc('cancelComments').catch(() => {})
  pending = false
}
export function closeComments() {
  cancel()
  panel = track = first = null
  deferred = false
}
export function commentVisibility(visible) {
  if (!panel) return
  if (!visible && pending) {
    cancel()
    deferred = true
  } else if (visible && deferred) load()
}
export function showComments(dest, song, visible) {
  if (panel === dest && track?.key === song?.key) return
  const same = panel && track?.key === song?.key
  cancel()
  panel = dest
  track = song
  if (!same) {
    hot = true
    page = 0
    first = null
  }
  const source = ['网易云音乐', 'QQ 音乐', '本地音乐'][song?.source] || ''
  dest.innerHTML = `<header><strong>评论</strong><small>${source}</small><em></em>${btn('queue', 'ListMusic', '', '切换到待播清单')}${btn('comments', 'X', '', '关闭')}</header>
    <div class="commentSong">${esc(song?.name)}</div><div class="commentTabs"></div>
    <div class="commentRows" aria-live="polite" tabindex="0"></div><div class="commentPager"></div>`
  deferred = false
  if (!song || ![0, 1].includes(song.source)) {
    rows().textContent = song ? '本地歌曲暂无平台评论' : '请先选择一首歌曲'
    return
  }
  if (visible) load()
  else deferred = true
}
const rows = () => panel.querySelector('.commentRows')
function tabs() {
  panel.querySelector('.commentTabs').innerHTML =
    btn('commentTab:hot', '', '热门评论', '热门评论', hot ? 'on' : '') +
    btn('commentTab:latest', '', '最新评论', '最新评论', hot ? '' : 'on')
}
function row(r) {
  return `<article><span aria-hidden="true">${esc(r.initial)}</span><div><b>${esc(r.author)}</b><p>${esc(r.text)}</p>${r.quote ? `<blockquote>${esc(r.quote)}</blockquote>` : ''}<small>${esc(r.detail)}</small></div></article>`
}
async function load() {
  cancel()
  deferred = false
  const epoch = generation
  tabs()
  const pager = panel.querySelector('.commentPager')
  pager.replaceChildren()
  rows().textContent = '正在加载评论…'
  rows().scrollTop = 0
  try {
    pending = true
    const data = (!page && first) || (await rpc('comments', { key: track.key, value: page }))
    if (epoch !== generation) return
    if (!page) first = data
    panel.querySelector('strong').textContent = '评论' + (data.total ? ' ' + data.total.toLocaleString() : '')
    if (hot && !data.hot.length && data.latest.length) {
      hot = false
      tabs()
    }
    const list = hot ? data.hot : data.latest
    rows().innerHTML = list.map(row).join('') || (hot ? '暂无热门评论' : '暂无最新评论')
    if (!hot && (page || data.more))
      pager.innerHTML =
        (page ? btn('commentTab:prev', 'ChevronLeft', '上一页') : '<span></span>') +
        `<small>第 ${page + 1} 页</small>` +
        (data.more ? btn('commentTab:next', '', '下一页') : '<span></span>')
  } catch {
    if (epoch === generation)
      rows().innerHTML = '暂时无法加载评论 ' + btn('commentTab:retry', 'RefreshCw', '重试')
  } finally {
    if (epoch === generation) pending = false
  }
}
export function commentTab(action) {
  if (!panel || ![0, 1].includes(track?.source)) return
  if (action === 'prev') page = Math.max(0, page - 1)
  if (action === 'next') page++
  if (action === 'hot' || action === 'latest') {
    hot = action === 'hot'
    page = 0
  }
  return load()
}
