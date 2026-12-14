import { $, btn, esc, modal, rpc, art, icon, toast } from './ui-kit.js'
import { cfg, ctx, mark, setState } from './player.js'

const names = ['网易云音乐', 'QQ 音乐']
export const logo = (n) =>
  '<img class="platform-logo" alt="' + names[n] + '" src="generated/' + (n ? 'qq' : 'netease') + '.png">'
export const tabs = (op, selected) =>
  '<div class="source-tabs" role="group" aria-label="音乐平台">' +
  names
    .map(
      (name, i) =>
        '<button data-act="' +
        op +
        ':' +
        i +
        '" aria-pressed="' +
        (selected === i) +
        '">' +
        logo(i) +
        name +
        '</button>',
    )
    .join('') +
  '</div>'

const sessionLists = new Map()
let generation = 0
export function resetLists() {
  sessionLists.clear()
  generation++
}
export function seedLists(n, lists) {
  if (lists.length)
    sessionLists.set(n, { time: Date.now(), request: Promise.resolve({ logged: true, lists }) })
}
export function destinations(n) {
  const previous = sessionLists.get(n)
  if (previous && Date.now() - previous.time < 60000) return previous.request
  const request = rpc('destinations', { source: n })
  const entry = { time: Date.now(), request }
  sessionLists.set(n, entry)
  const drop = () => {
    if (sessionLists.get(n) === entry) sessionLists.delete(n)
  }
  request.then((result) => {
    if (!result.logged || !result.lists.length) drop()
  }, drop)
  return request
}
export function refreshLikes(n) {
  const gen = generation
  const initial = new Set([...ctx.likes].filter((k) => k.startsWith(n + '-')))
  return rpc('otherLikes', { source: n })
    .then((keys) => {
      if (gen !== generation || !keys) return
      const result = new Set(keys)
      // Preserve likes the listener changed while the list was being fetched.
      for (const key of initial) if (!result.has(key)) ctx.likes.delete(key)
      for (const key of result) if (!initial.has(key)) ctx.likes.add(key)
      mark()
      if (ctx.state.track?.source === n) setState(ctx.state)
    })
    .catch(() => {})
}
export function songOrigin(t) {
  return t.source < 2
    ? '<span class="song-origin" title="' + names[t.source] + '">' + logo(t.source) + '</span>'
    : ''
}
export function searchPage(page) {
  page.responses ??= new Map()
  const n = page.searchSource ?? cfg.source
  page.searchSource = n
  if (!page.responses.has(n)) {
    const args = { source: n, text: page.text }
    const request = rpc('search', args)
    const artist = rpc('searchArtists', args)
      .then((artists) => ({ artists }))
      .catch(() => null)
    page.responses.set(n, { request, artist })
    request.catch(() => page.responses.delete(n))
  }
  return page.responses.get(n)
}
export function playlistHeader(page, songs) {
  const imported = songs.filter((t) => t.source !== page.list.source).length
  if (!imported) page.importedOnly = false
  return (
    '<header class="list-details">' +
    logo(page.list.source) +
    '<small>' +
    names[page.list.source] +
    (page.localOrder ? ' · 排序仅本机' : '') +
    '</small><em></em>' +
    (imported
      ? btn(
          'importFilter',
          'ListFilter',
          page.importedOnly ? '显示全部' : '仅看跨平台 · ' + imported,
          '筛选跨平台歌曲',
          page.importedOnly ? 'chosen glass' : 'glass',
          15,
        )
      : '') +
    '</header>'
  )
}
export function orderSettings(p) {
  const active = p?.list?.bound && !p.blocked && !p.local
  const hint = active
    ? '恢复「' + esc(p.title) + '」的平台顺序，保留跨平台歌曲。'
    : '先打开自建歌单或「我喜欢的音乐」，再到此处同步。'
  return (
    '<div class="list-setting"><div><strong>歌单排序</strong><small>' +
    hint +
    '</small></div>' +
    '<button data-act="syncOrder" ' +
    (active ? '' : 'disabled') +
    '>' +
    icon('RefreshCw', 15) +
    '同步平台顺序</button></div>' +
    '<div class="list-setting"><div><strong>跨平台歌单备份</strong><small>导出本机歌曲信息和排列位置，不含音频或登录凭据。</small></div>' +
    btn('exportLists', 'ArrowDownToLine', '导出备份') +
    '</div>'
  )
}
export function destinationPanel(editing, n) {
  const first = editing.tracks[0]
  modal(
    '<section id="destPanel"><h2>' +
      (editing.from ? '移动到歌单' : '添加到歌单') +
      '</h2>' +
      '<div class="dest-song">' +
      art(first.cover, 'tiny', first.name) +
      '<div><b>' +
      esc(first.name) +
      '</b>' +
      '<small>' +
      esc(editing.tracks.length > 1 ? '已选择 ' + editing.tracks.length + ' 首歌曲' : first.artists) +
      '</small></div></div>' +
      (editing.from ? '<div class="fixed-source">' + logo(n) + names[n] + '</div>' : tabs('destSource', n)) +
      '<small class="dest-note"></small><div id="destOptions" class="options" aria-live="polite"></div>' +
      '<div class="dest-footer"></div></section>',
  )
  return switchDest(editing, n)
}
export async function switchDest(editing, n) {
  const panel = $('#destPanel')
  if (!panel || !editing) return
  const box = $('#destOptions')
  const stamp = ++editing.revision
  const valid = () =>
    box.isConnected && $('dialog').open && editing.revision === stamp && editing.gen === generation
  editing.source = n
  editing.allowed = new Set()
  const anyNative = editing.tracks.some((t) => t.source === n)
  const imported = editing.tracks.some((t) => t.source !== n)
  for (const b of panel.querySelectorAll('.source-tabs button'))
    b.setAttribute('aria-pressed', String(b.dataset.act === 'destSource:' + n))
  panel.querySelector('.dest-note').textContent = imported
    ? anyNative
      ? '同平台歌曲同步到歌单，跨平台歌曲仅保存在本机。'
      : '跨平台歌曲仅保存在本机，不会写入平台歌单。'
    : '同步到' + names[n] + '的自建歌单。'
  const footer = panel.querySelector('.dest-footer')
  footer.replaceChildren()
  box.inert = true
  const loading = setTimeout(() => {
    if (valid()) box.innerHTML = '<p>正在读取歌单…</p>'
  }, 160)
  try {
    const result = await destinations(n)
    if (!valid()) return
    if (!result.logged) {
      box.innerHTML = '<p>登录' + names[n] + '后即可选择歌单</p>'
      footer.innerHTML = btn('verify:' + n, 'ScanLine', '登录' + names[n])
      return
    }
    const items = result.lists.filter((p) => p.bound && (!anyNative || p.edit) && p.key !== editing.from)
    editing.allowed = new Set(items.map((p) => p.key))
    box.innerHTML =
      items
        .map(
          (p) =>
            '<button data-act="target:' +
            esc(p.key) +
            '" title="' +
            esc(p.name) +
            '">' +
            art(p.cover, 'tiny', p.name) +
            '<b>' +
            esc(p.name) +
            '</b><small>' +
            Number(p.totalTrackCount ?? p.trackCount ?? 0) +
            ' 首</small></button>',
        )
        .join('') || '<p>暂无可选的自建歌单</p>'
    if (n === cfg.source) footer.innerHTML = btn('create', 'Plus', '新建歌单')
  } catch {
    if (valid()) box.innerHTML = '<p>歌单载入失败</p>' + btn('destSource:' + n, 'RefreshCw', '重试')
  } finally {
    clearTimeout(loading)
    if (valid()) {
      box.scrollTop = 0
      box.inert = false
    }
  }
}
export const beginEdit = (keys, from) => ({
  keys,
  from,
  tracks: keys.map((k) => ctx.tracks.get(k)),
  revision: 0,
  gen: generation,
})
export async function exportLists(el) {
  el.disabled = true
  try {
    const r = await rpc('exportLists')
    if (r)
      toast(
        r.songs
          ? '已导出 ' + r.lists + ' 个歌单，共 ' + r.songs + ' 首跨平台歌曲'
          : '暂无跨平台歌曲，未生成文件',
      )
  } finally {
    el.disabled = false
  }
}
