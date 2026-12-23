import {deviceMeta} from './collections.js'
import {summary} from './list-layout.js'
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
export function replaceLikes(n,keys,changes) {
  if(!Array.isArray(keys))return
  const result=new Set(keys)
  const untouched=k=>changes.get(k)===ctx.likeChanges.get(k)
  for(const key of ctx.likes)
    if(key.startsWith(n+'-')&&!result.has(key)&&untouched(key))ctx.likes.delete(key)
  for(const key of result)if(untouched(key))ctx.likes.add(key)
  ctx.likeSnapshots.add(n)
  mark()
  if(ctx.state.track?.source===n)setState(ctx.state)
}
export function refreshLikes(n) {
  const gen = generation
  const changes = new Map(ctx.likeChanges)
  return rpc('otherLikes', { source: n })
    .then((keys) => {
      if (gen !== generation || !keys) return
      replaceLikes(n,keys,changes)
    })
    .catch(() => {})
}
export function songOrigin(t) {
  return t.source < 2
    ? '<span class="song-origin" title="' + names[t.source] + '">' + logo(t.source) + '</span>'
    : '<span class="song-origin" title="本地音乐">' + icon('FileMusic', 15) + '</span>'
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
function recordSource(kind, source, action = '', localOrder = false) {
  const local = source === 2
  const label = local ? '本地音乐' : names[source]
  return (
    '<header class="list-details">' +
    (local ? icon('FileMusic', 16) : logo(source)) +
    '<small>' +
    kind +
    ' · ' +
    label +
    (localOrder ? ' · 排序仅本机' : '') +
    '</small><em></em>' +
    action +
    '</header>'
  )
}
export function playlistHeader(page, songs) {
  if(page.list.device)return deviceMeta(page,songs)
  const imported = songs.filter((t) => t.source !== page.list.source).length
  if (!imported) page.importedOnly = false
  const action = imported
    ? btn(
        'importFilter',
        'ListFilter',
        page.importedOnly ? '显示全部' : '仅看跨平台 · ' + imported,
        '筛选跨平台歌曲',
        page.importedOnly ? 'chosen glass' : 'glass',
        15,
      )
    : ''
  const sync=page.blocked ? '' : btn('syncOrder','RotateCcw','','恢复官方歌单顺序','glass',15)
  return recordSource('歌单', page.list.source, action+sync, page.localOrder)
}

export function recordHeader(page, songs, actions, extra) {
  const { title, localAlbum } = page
  const list = localAlbum ?? page.list
  const album = page.id === 'album' || !!localAlbum
  const source = localAlbum ? 2 : (list.source ?? cfg.source)
  const meta = list.bound ? playlistHeader(page, songs) : recordSource(album ? '专辑' : '歌单', source, extra)
  const author = album ? list.artistName : list.creatorName
  const detail = album ? list.yearText : list.playCountText
  const byline =
    (author ? '<strong title="' + esc(author) + '">' + esc(author) + '</strong>' : '') +
    '<span>' +
    songs.length +
    ' 首</span>' + summary(songs) +
    (detail ? '<span>' + esc(detail) + '</span>' : '')
  const cover = list.cover || (album ? songs[0]?.cover : '')
  return (
    '<section class="record" aria-labelledby="record-title">' +
    art(cover, 'listHead', title, false) +
    '<div class="record-copy">' +
    meta +
    '<div class="record-heading"><h1 id="record-title" title="' +
    esc(title) +
    '">' +
    esc(title) +
    '</h1>' +
    '<div class="record-byline">' +
    byline +
    '</div></div>' +
    actions +
    '</div></section>'
  )
}

export function orderSettings(p) {
  const active = p?.list?.bound && !p.blocked && !p.local && !p.list.device
  const hint = active
    ? '恢复「' + esc(p.title) + '」的官方顺序，只改本机排列，保留跨平台歌曲。'
    : '先打开自建歌单或「我喜欢的音乐」，再到此处恢复。'
  return (
    '<div class="list-setting"><div><strong>歌单排序</strong><small>' +
    hint +
    '</small></div>' +
    '<button data-act="syncOrder" ' +
    (active ? '' : 'disabled') +
    '>' +
    icon('RefreshCw', 15) +
    '恢复官方歌单顺序</button></div>' +
    '<div class="list-setting"><div><strong>本机歌单备份与恢复</strong><small>保存跨平台歌曲和本机排序，不含音频、路径或登录凭据。</small></div>' +
    btn('exportLists', 'ArrowDownToLine', '导出备份') +
    btn('previewLists', 'FolderOpen', '导入恢复') +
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
      (editing.from ? '<div class="fixed-source">' + logo(n) + names[n] + '</div>' : tabs('destSource', n)
        .replace('</div>', '<button data-act="destSource:2" aria-pressed="false">'+icon('ListMusic',15)+'本机歌单</button></div>')) +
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
  const eligible=editing.tracks.filter(t=>n===2||!t.cloud)
  const anyNative = eligible.some(t=>t.source===n)
  const local=eligible.filter(t=>t.source===2).length
  const native=n===2 ? 0 : eligible.filter(t=>t.source===n).length
  const cross=eligible.length-native-local
  const skipped=editing.tracks.length-eligible.length
  for (const b of panel.querySelectorAll('.source-tabs button'))
    b.setAttribute('aria-pressed', String(b.dataset.act === 'destSource:' + n))
  panel.querySelector('.dest-note').textContent = n===2
    ? '仅存本机 · 在线歌曲 '+cross+' 首 · 本地文件引用 '+local+' 首'
    : [native&&('同步到'+names[n]+' '+native+' 首'),cross&&('跨平台 '+cross+' 首'),local&&('本地文件引用 '+local+' 首')].filter(Boolean).join(' · ')+
      (cross+local?'。跨平台和本地歌曲仅保存在本机。':'')+(skipped?'跳过云盘原件 '+skipped+' 首，原件仅可加入本机歌单。':'')
  const footer = panel.querySelector('.dest-footer')
  footer.replaceChildren()
  if(!eligible.length){
    box.inert=false
    box.innerHTML=btn('destSource:2','ListMusic','选择本机歌单')
    return
  }
  box.inert = true
  const loading = setTimeout(() => {
    if (valid()) box.innerHTML = '<p>正在读取歌单…</p>'
  }, 160)
  try {
    const result = n===2 ? {logged:true,lists:await rpc('deviceLists')} : await destinations(n)
    if (!valid()) return
    if (!result.logged) {
      box.innerHTML = '<p>登录' + names[n] + '后即可选择歌单</p>'
      footer.innerHTML = btn('verify:' + n, 'ScanLine', '登录' + names[n])
      return
    }
    const items = result.lists.filter((p) => p.bound && (!anyNative || p.edit) && p.key !== editing.from)
    editing.allowed = new Set(items.map((p) => p.key))
    editing.targets=new Map(items.map(p=>[p.key,p]))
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
    if(n===2)footer.innerHTML=btn('newDestination','Plus','新建本机歌单')
    else if (n === cfg.source) footer.innerHTML = btn('create', 'Plus', '新建歌单')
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
        r.lists
          ? '已导出 ' + r.lists + ' 个歌单 · ' + r.songs + ' 首歌曲 · ' + r.ordered + ' 份排序'
          : '没有可导出的歌曲或本机排序，请先登录对应平台',
      )
  } finally {
    el.disabled = false
  }
}

let pendingRestore
export async function previewLists(el) {
  el.disabled = true
  try {
    const r = await rpc('previewLists')
    if (!r) return
    const rows = r.lists
      .map(
        (l) =>
          '<li><strong>' +
          logo(l.source) +
          esc(l.name) +
          '</strong><small>' +
          [
            l.added ? '补入 ' + l.added + ' 首' : '',
            l.duplicates ? '已有 ' + l.duplicates + ' 首' : '',
            l.restoreOrder ? '补入排序' : '',
            l.keepOrder ? '保留现有排序' : '',
            l.localFiles ? '跳过 ' + l.localFiles + ' 个本地文件' : '',
          ]
            .filter(Boolean)
            .join(' · ') +
          '</small></li>',
      )
      .join('')
    modal(
      '<section id="restoreReview"><h2>恢复本机歌单备份</h2><p>补入 ' +
        r.songs +
        ' 首歌曲和 ' +
        r.orders +
        ' 份排序，只更新本机。</p><ul>' +
        rows +
        '</ul>' +
        '<p>跳过 ' +
        r.duplicates +
        ' 首重复歌曲、' +
        r.skippedFiles +
        ' 个本地文件和 ' +
        r.unmatched +
        ' 个未匹配的歌单。保留 ' +
        r.conflicts +
        ' 份已有排序。</p>' +
        '<small>仅匹配已登录账号加载过的自有歌单，已有歌曲和顺序优先。' +
        (!r.ticket ? '没有需要恢复的内容。' : '') +
        '</small><footer>' +
        btn('closeDialog', '', r.ticket ? '取消' : '完成') +
        (r.ticket ? btn('restoreLists', 'RotateCcw', '确认恢复', '确认恢复到本机', 'primary') : '') +
        '</footer></section>',
    )
    pendingRestore = r
    $('dialog').addEventListener(
      'close',
      () => {
        if (pendingRestore === r) {
          pendingRestore = null
          if (r.ticket) void rpc('restoreLists', { key: r.ticket, flag: false }).catch(() => {})
        }
      },
      { once: true },
    )
  } finally {
    el.disabled = false
  }
}
export async function restoreLists() {
  const r = pendingRestore
  if (!r?.ticket) return
  pendingRestore = null
  $('dialog').close()
  const result = await rpc('restoreLists', { key: r.ticket, flag: true })
  if (result.applied) {
    resetLists()
    toast('已恢复 ' + r.songs + ' 首歌曲、' + r.orders + ' 份本机排序')
    return result.counts
  }
}
