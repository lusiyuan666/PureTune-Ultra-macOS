import { compareRecording, closeComparison } from './listen-details.js'
import { configure,loginSettings,captionSettings,performancePanel,startMeter,stopMeter } from './performance.js'
import { devicesHeader, libraryTools, manageCollection, resetDeviceEditor, cloudTools, cloudAfter, openSidebarOptions, saveSide } from './collections.js'
import { fileButtons, mediaSettings, renderMedia, mediaAction, transferLine, showFree, refreshGrant } from './media-ui.js'
import {storage} from './storage-panel.js'
import {showOptions,rowStyle,rowHeight,columns,watchRecord,folded,dragMove,stopDrag,dropTarget} from './list-layout.js'
import {smartLibrary,editRule,dropRule} from './smart.js'
import {editTags} from './tag-editor.js'
import { quickSearch, settingsSearch } from './quick-search.js'
import { $, $$, btn, icon, art, esc, rpc, guard, toast, time, modal, pop } from './ui-kit.js'
import {
  ctx as c,
  cfg,
  save,
  remember,
  setState,
  progress,
  mark,
  liked,
  heart,
  isCurrent,
  qualityOptions,
  playerAction,
  queue,
  drawQueue,
  queueBatch,
  checkQueue,
  toggleQueueBatch,
  trimInactive,
  immersive,
  showLibrary,
  loadLyrics,
  acceptLyricPage,
  seekAcknowledged,
  applySweep,
  currentLyrics,
  resizeLyrics,
  captionOptions,
  captionStyle,
  captionTool,
  updateBeat,
  setActivity,
  focusCover,
} from './player.js'

import { updateCard, handleUpdate, showUpdates, syncUpdates } from './updates.js'
import { TrackSelection } from './track-selection.mjs'
import { BatchPicker, paintChecks } from './batch-picker.js'
import { TrackViewport } from './track-viewport.js'
import {
  seedLists,
  resetLists,
  refreshLikes,
  searchPage,
  playlistHeader,
  recordHeader,
  orderSettings,
  destinationPanel,
  switchDest,
  replaceLikes,
  beginEdit,
  exportLists,
  previewLists,
  restoreLists,
  tabs,
  songOrigin,
} from './library.js'
import { openSkin } from './skin.js'
import { monitorFonts, quickChange } from './appearance.js'
import { applyTheme } from './ambient.js'
const main = $('main'),
  dialog = $('dialog')
let page,
  history = [],
  forward = [],
  serial = 0,
  accountVersion = 0,
  loginVersion = 0,
  batch = null,
  dragging,
  matches = 0,
  discovery = 14,
  visible = [],
  filter = '',
  picker,
  listWrite
const pages = [
  ['home', 'Compass', '主页'],
  ['daily', 'CalendarDays', '每日推荐'],
  ['radio', 'Infinity', '歌曲漫游'],
  ['local', 'FolderClosed', '本地音乐'],
  ['smart', 'ListChecks','智能曲库'],
  ['devices', 'ListMusic', '本机歌单'],
  ['offline', 'WifiOff', '离线歌曲'],
  ['recent', 'Clock3', '最近播放'],
  ['likes', 'Heart', '我喜欢的音乐'],
  ['cloud', 'Cloud', '音乐云盘'],
  ['queue', 'ListMusic', '播放列表'],
  ['collection', 'Disc3', '收藏的专辑'],
]
const api = (op, a = {}) => rpc(op, { source: cfg.source, ...a })
const song = (k) => c.tracks.get(k)
const cards = new Map()
const headline = (title, extra = '') =>
  `<header class="headline"><h1>${esc(title)}</h1><em></em>${extra}</header>`
const busy = `<div class="empty">${icon('LoaderCircle', 24)}<p>正在加载…</p></div>`
const liking=new Set()
let sideKey, lastLists, lastProfile, libraryDetails
function refreshSide(){sideKey=null;sidebar()}
document.addEventListener('change',e=>{if(e.target.dataset.nav)saveSide(false,refreshSide)})
function sidebar() {
  const profile = c.profile
  const wasCollapsed = document.body.classList.contains('collapsed')
  const moveFocus = wasCollapsed !== cfg.collapse && document.activeElement?.dataset.act === 'collapse'
  document.body.classList.toggle('collapsed', cfg.collapse)
  const brand = $('.brand')
  brand.dataset.act = cfg.collapse ? 'collapse' : 'nav:home'
  brand.title = cfg.collapse ? '展开侧栏' : '返回主页'
  brand.setAttribute('aria-label', brand.title)
  const tools = $('#tools')
  if (!tools.childElementCount)
    tools.innerHTML =
      btn('back', 'ArrowLeft', '', '返回', '', 15) + btn('collapse', 'PanelLeft', '', '切换侧栏', '', 15)
  tools.firstElementChild.classList.toggle('dim', !history.length)
  if (moveFocus) (cfg.collapse ? brand : tools.lastElementChild).focus({ preventScroll: true })
  const nextSide = [cfg.source, cfg.foldtrue, cfg.foldfalse, page?.id, page?.key].join(':')
  if (nextSide === sideKey && c.mine === lastLists && lastProfile === profile) return
  const scroll = $('.navscroll').scrollTop
  const keepLists =
    c.mine === lastLists &&
    lastProfile === profile &&
    sideKey?.split(':').slice(0, 3).join(':') === nextSide.split(':').slice(0, 3).join(':')
  sideKey = nextSide
  lastLists = c.mine
  lastProfile = profile
  if (keepLists) {
    for (const row of $$('#nav button, .sideList')) {
      const active = row.dataset.act === 'nav:' + page?.id || row.dataset.act === 'card:' + page?.key
      row.classList.toggle('chosen', active)
      row.classList.toggle('glass', active)
    }
    return
  }
  $('#nav').innerHTML = pages
    .filter(([id]) => !cfg.hiddenNav?.includes(id) && (id !== 'cloud' || (!cfg.source && profile.logged)))
    .map(([p, i, title]) => btn('nav:' + p, i, title, title, page?.id === p ? 'chosen glass' : ''))
    .join('')
  const group = (mine, label) => {
    const lists = c.mine.filter((p) => p.isMine === mine && !p.likes)
    return `<div class="group"><header>${btn('group:' + mine, '', label + (lists.length ? '  (' + lists.length + ')' : ''))}<em></em>${mine ? btn('create', 'Plus', '', '新建歌单') : ''}${btn('group:' + mine, cfg['fold' + mine] ? 'ChevronRight' : 'ChevronDown', '', '展开或收起', '', 13)}</header>
   ${cfg['fold' + mine] ? '' : lists.map((p) => `<button data-act="card:${esc(p.key)}" class="sideList ${page?.key === p.key ? 'glass chosen' : ''}" title="${esc(p.name)}${p.bound ? ' · ' + p.totalTrackCount + ' 首' : ''}">${art(p.cover, 'tiny', p.name)}<span>${esc(p.name)}${p.importedCount ? '<small> ' + p.totalTrackCount + '</small>' : ''}</span></button>`).join('')}</div>`
  }
  $('#playlists').innerHTML =
    group(true, '创建的歌单') + (c.mine.some((p) => !p.isMine) ? group(false, '收藏的歌单') : '')
  $('#account').innerHTML =
    `<button data-act="account" title="${esc(profile.name || '登录账号')}">${profile.avatar ? art(profile.avatar, 'avatar') : icon('CircleUserRound', 29)}<span><b>${esc(profile.name || '未登录')}</b><small>${esc(profile.badge || c.sourceNames[cfg.source])}</small></span></button><em></em>` +
    c.sourceNames
      .slice(0, 2)
      .map(
        (v, i) =>
          `<button class="source ${cfg.source === i ? 'selected' : ''}" title="${v}" data-act="source:${i}"><img alt="${v}" src="generated/${i ? 'qq' : 'netease'}.png"></button>`,
      )
      .join('')
  $('.navscroll').scrollTop = scroll
}
async function profile() {
  const id = ++accountVersion,
    source = cfg.source
  const user = await api('profile').catch(() => ({}))
  if (id !== accountVersion) return
  const changed = !!user.logged !== !!c.profile.logged
  c.profile = user
  sidebar()
  if (changed && ['home', 'account', 'daily', 'collection', 'rank', 'cloud', 'list'].includes(page?.id))
    go(page, false)
  if (!user.logged) return
  const lists = await api('mine')
  if (id !== accountVersion) return
  c.mine = lists
  seedLists(source, lists)
  lists.forEach((t) => cards.set(t.key, t))
  sidebar()
  const changes=new Map(c.likeChanges)
  const likedTracks = await api('likes')
  if (id !== accountVersion) return
  replaceLikes(source,likedTracks.map(t=>t.heartKey||t.key),changes)
  remember(likedTracks)
}
function tiles(list) {
  return list
    .map((t) => {
      cards.set(t.key, t)
      return `<button class="tile" title="${esc(t.name)}" data-act="card:${esc(t.key)}">${art(t.cover, 'square', t.name)}${t.playCountText ? `<span class="count">${icon('Headphones', 12)} ${esc(t.playCountText)}</span>` : ''}<span class="goPlay">${icon('Play')}</span><b>${esc(t.name)}</b>${t.artistName ? '<small>' + esc(t.artistName) + '</small>' : ''}</button>`
    })
    .join('')
}
function strip(title, id, refresh = false) {
  return `<section class="strip"><header><h3>${title}</h3><em></em>${id === 'releases' ? btn('pickNew','ListChecks','多选','多选新歌','muted',14) : ''}${refresh ? btn('refresh', 'RefreshCw', '换一批', '换一批', 'muted', 12) : ''}${btn('scroll:-1', 'ChevronLeft', '', '向左', '', 14)}${btn('scroll:1', 'ChevronRight', '', '向右', '', 14)}</header><div id="${id}" class="rail">${'<i class="skeleton"></i>'.repeat(6)}</div></section>`
}
const date = new Date(),
  md = date.getMonth() + 1 + '月' + date.getDate() + '日',
  ymd = md + ' 星期' + '日一二三四五六'[date.getDay()]
const dateNumber = [date.getMonth() + 1, date.getDate()].map((x) => String(x).padStart(2, '0')).join('/')
async function dailySongs(preview, ticket) {
  const source = cfg.source
  const personal = c.profile.logged ? await api('daily').catch(() => []) : []
  if (personal.length || !source || ticket !== serial) return { songs: personal, chart: false }
  const songs = await api('dailyChart', { source, flag: preview }).catch(() => [])
  return { songs, chart: songs.length > 0 }
}
async function home(ticket) {
  nextSongs = []
  const h = new Date().getHours(),
    greeting = h < 5 ? '夜深了' : h < 11 ? '早上好' : h < 14 ? '中午好' : h < 18 ? '下午好' : '晚上好'
  const user = c.profile
  main.innerHTML = `<div class="greeting"><small>${ymd}</small><h1>${greeting}${user.name ? '，' + esc(user.name) : ''}</h1></div>
 <div class="hero" id="hero"><div class="dateNumber">${dateNumber}</div></div>${strip('今日为你推荐', 'recommend')}${strip('精选好歌单', 'top', true)}${cfg.source ? '' : strip('官方排行榜', 'charts')}${strip('新歌速递', 'releases')}`
  const retry = btn('reload', 'RefreshCw', '重新加载')
  async function fill(name, promise) {
    const list = await promise.catch(() => [])
    if (ticket !== serial) return
    $('#' + name).innerHTML = list.length ? tiles(list) : retry
  }
  discovery = 14
  fill('recommend', api('discover'))
  fill('top', api('discover', { value: 14 }))
  if (!cfg.source) fill('charts', api('charts'))
  const fresh = api('new').catch(() => [])
  fresh.then((items) => {
    if (ticket !== serial) return
    remember(items)
    $('#releases').innerHTML =
      items
        .map(
          (t) =>
            `<button class="release" data-act="fresh:${t.key}">${art(t.cover, 'square', t.name)}<span><b>${esc(t.name)}</b><small>${esc(t.artists)}</small></span>${icon('Play', 13)}</button>`,
        )
        .join('') || retry
    nextSongs = items
  })
  const result = await dailySongs(true, ticket)
  let daily = result.songs
  const personal = !!daily.length && !result.chart
  if (!daily.length) daily = await fresh
  if (ticket !== serial) return
  const offline = !daily.length
  if (offline) daily = (await api('local').catch(() => ({ songs: [] }))).songs
  if (ticket !== serial) return
  c.songs = remember(daily)
  const title = personal ? '每日推荐' : result.chart ? 'QQ 音乐热歌榜' : offline ? '本地音乐' : '新歌速递'
  const artists = [...new Set(daily.map((t) => t.artists))].slice(0, 3).join('、')
  $('#hero').dataset.act = 'heroList'
  $('#hero').innerHTML =
    `<div class="dateNumber">${dateNumber}</div><div class="heroText"><small>${md} · ${personal ? '每天 6:00 更新' : offline ? '离线聆听' : c.sourceNames[cfg.source]}</small>
   <button data-act="heroList"><h1>${title}</h1></button><p>${daily.length ? esc(artists) + ' 等 ' + daily.length + ' 首' : '导入歌曲，随时离线播放'}</p>${daily.length ? btn('all', 'Play', '播放', '播放', 'accent', 14) + btn('pickDaily','ListChecks','','多选推荐歌曲','daily-batch',16) : btn('files', 'Plus', '添加音乐', '添加音乐', 'accent')}</div>
   <div class="picks">${daily
     .slice(0, 3)
     .map((t, i) => `<button data-act="play:${t.key}">0${i + 1}　${esc(t.name)} - ${esc(t.artists)}</button>`)
     .join('')}</div>
   <button class="decks" data-act="heroList">${
     daily
       .slice(0, 2)
       .reverse()
       .map((t) => art(t.cover, '', t.name, false))
       .join('') || icon('Music2', 50)
   }</button>`
}
function trackActions(songs) {
  if(!songs.length && page.list?.device)return '<small class="scope-note">在歌曲菜单中选择「添加到歌单 → 本机歌单」。</small>'
  const cache=songs.some(t=>t.source!==2&&!t.offlineOnly&&!t.cloud)?btn('cacheList','ArrowDownToLine','','缓存当前列表','',16):''

  return `<header class="actions">${btn('all', 'Play', '播放全部', '播放全部', 'accent', 14)}${btn('shuffleAll', 'Shuffle', '随机播放')}${btn('batch', 'ListChecks', '多选')}${btn('locate', 'LocateFixed', '', '定位当前歌曲')}${cache}<em></em><input id="filter" class="glass" type="search" aria-label="筛选歌曲" placeholder="筛选歌曲"></header>`
}
function trackTable() {
  return `<div class="row titles">${btn('rowMenu','Ellipsis','','列表密度与列','',15)}<span>歌曲</span><span>歌手</span><span>专辑</span><span></span><span>时长</span></div><div id="rows"></div>`
}
let trackView
function renderRows() {
  trackView?.dispose()
  trackView = null
  const box = $('#rows')
  if (!box) return
  const items = page.importedOnly ? c.songs.filter((t) => t.source !== page.list.source) : c.songs
  const query = filter.toLowerCase()
  visible = query
    ? items.filter(
        (t) =>
          [t.name, t.artists, t.album].some((x) => x?.toLowerCase().includes(query)) ||
          t.artistList?.some((a) => a.name?.toLowerCase().includes(query)),
      )
    : items
  batch?.reconcile(visible)
  const sortable = page.list?.bound && !page.blocked && !page.importedOnly && !filter && !batch
  if (visible.length) {
    trackView = new TrackViewport(box, main, visible, rowHeight(), (t, i) => {
      const key = t.key
      return `<div class="row ${isCurrent(t) ? 'current' : ''} ${batch?.has(key) ? 'checked' : ''}" data-track="${key}" ${batch ? `data-batch-key="${esc(key)}"` : ''} draggable="${!!sortable}" title="${esc(t.name + ' — ' + t.artists)}">
    ${batch ? `<button class="checkbox" data-act="check:${esc(key)}" aria-label="选择 ${esc(t.name)}" aria-pressed="${batch.has(key)}">${batch.has(key) ? icon('Check', 15) : ''}</button>` : `<button data-act="play:${key}" class="num" aria-label="播放 ${esc(t.name)}"><span>${String(i + 1).padStart(2, '0')}</span>${icon('Play', 13)}</button>`}
    <button class="song" data-act="play:${key}">${art(t.cover, 'tiny', t.name)}<b>${esc(t.name)}</b>${(page.list?.bound && t.source !== page.list.source) || page.id === 'search' || (t.source !== cfg.source && !page.list?.bound) ? songOrigin(t) : ''}${page.missingRefs?.has(key)?'<sup title="可从更多菜单重新定位">失效</sup>':t.fee === 1 ? '<sup>VIP</sup>' : ''}</button>
    ${artistLinks(t)}${btn('album:' + key, '', t.album, t.album, 'text')}
    <div class="extra">${btn('to:' + key, 'FolderPlus', '', '添加到歌单', 'hover', 15)}${heart(t)}${btn('more:' + key, 'Ellipsis', '', '更多操作', '', 16)}</div><span>${t.durationMs ? time(t.durationMs / 1000) : '—'}</span></div>`
    })
    return
  }
  box.style.height = ''
  box.innerHTML = `<div class="empty">${filter ? '没有符合条件的歌曲' : page.id === 'local' ? '添加文件或文件夹后，歌曲会出现在这里。' : '没有找到歌曲'}${!c.profile.logged && ['search', 'daily', 'radio'].includes(page.id) ? btn('login', 'UserRound', '登录音乐账号') : ''}</div>`
}
function renderSongs(title, songs, top = '', after = '') {
  c.songs = remember(songs)
  const detail = page.id === 'list' || page.id === 'album' || page.localAlbum
  const actions = trackActions(songs)
  if (page.id!=='smart' && songs.some((t) => t.source === 1 - cfg.source)) void refreshLikes(1 - cfg.source)
  const head = detail
    ? recordHeader(page, songs, actions, top)
    : headline(title, '<small>' + songs.length + ' 首</small>') +
      top +
      (page.list?.bound && !page.local ? playlistHeader(page, songs) : '') +
      actions
  columns()
  const previousImage=detail&&main.querySelector('.listHead img:not([hidden])')
  main.innerHTML = head + (detail&&songs.length?folded(page,songs):'') + (page.list?.device&&!songs.length?'':trackTable()) + after
  watchRecord(main,previousImage)
  renderRows()
}
const localTools = () =>
  `<header class="actions">${['歌曲', '专辑', '歌手'].map((label, i) => btn('section:' + i, '', label, label, cfg.section === i ? 'chosen glass' : '')).join('')}<em></em>${btn('files', 'FileMusic', '添加文件')}${btn('folder', 'FolderPlus', '添加文件夹')}${btn('cue','Disc3','CUE','导入分轨表')}${btn('manageLibrary','ListFilter','','曲库管理', '',16)}${btn('forgetAll', 'Trash2', '', '清空曲库', '', 16)}</header>`
function recentTools(n) {
  return (
    '<header class="actions recentTools">' +
    ['本机', '网易云音乐', 'QQ 音乐']
      .map((t, i) => btn('recentTab:' + i, '', t, t, i === n ? 'chosen glass' : ''))
      .join('') +
    '<em></em><small>' +
    (n ? '按平台顺序' : '最近 100 首') +
    '</small>' +
    btn('reload', 'RefreshCw', '', '刷新') +
    '</header>'
  )
}
const snapshotPage = () => ({ ...page, smartSongs:undefined, scroll: main.scrollTop, queryFilter: filter })
async function go(next, push = true, switching = false) {
  stopMeter()
  dismissHints()
  if (listWrite) listWrite.stop = true
  if (picker) {
    if (picker.host.isConnected) dialog.close()
    endPicker()
  }
  if (push && page) {
    history.push(snapshotPage())
    forward.length = 0
    if (history.length > 32) history.shift()
  }
  trackView?.dispose()
  trackView = null
  if (page?.id === 'cloud') rpc('cancelCloud').catch(()=>{})
  if (page?.id === 'recent' && page.recentTab && next.id !== 'recent') rpc('cancelRecent').catch(() => {})
  if(next.id!=='local' || !next.manage)libraryDetails=null
  page = next
  const ticket = ++serial
  batch = null
  filter = next.queryFilter || ''
  visible = []
  c.songs = []
  batchBar()
  sidebar()
  queue(false)
  showLibrary()
  main.scrollTop = 0
  const keepRecord=(next.id==='list'||next.id==='album'||next.localAlbum) && $('.record')
  if(keepRecord){
    keepRecord.inert=true
    main.replaceChildren(keepRecord)
    main.insertAdjacentHTML('beforeend',busy)
  }else main.innerHTML = busy
  if (!keepRecord && !switching && !matchMedia('(prefers-reduced-motion: reduce)').matches)
    main.animate(
      [
        { opacity: 0.76, translate: '0 10px' },
        { opacity: 1, translate: 'none' },
      ],
      { duration: 210, easing: 'cubic-bezier(.165,.84,.44,1)' },
    )
  const { id, key, title } = next
  const likesBefore=(id==='likes'||next.list?.likes)?new Map(c.likeChanges):null
  if (id === 'search') {
    main.innerHTML =
      headline(title) +
      '<header class="search-sources">' +
      tabs('searchSource', next.searchSource ?? cfg.source) +
      '</header>' +
      busy
    if (switching) $('.search-sources .source-tabs').classList.add('moving')
  }
  if (id === 'home') {
    await home(ticket)
    if (ticket === serial && next.scroll) main.scrollTop = next.scroll
    return
  }
  if (id === 'settings') return settings()
  if (id === 'account') return account()
  if (
    ((id === 'daily' && !cfg.source) || ['radio', 'cloud', 'collection', 'rank'].includes(id) ||
      (id === 'list' && next.list?.source === 1)) &&
    !next.albums &&
    !c.profile.logged
  ) {
    main.innerHTML =
      headline(title) +
      `<div class="empty">${icon('CircleUserRound', 44)}<h3>登录${c.sourceNames[cfg.source]}后查看${esc(title)}</h3>${btn('login', 'ScanLine', '扫码登录', '扫码登录', 'accent')}</div>`
    return
  }
  let preview = false
  async function showPreview(key, top = '') {
    if (!c.profile.logged || ticket !== serial) return
    const data = await api('pagePreview', { key }).catch(() => null)
    if (ticket !== serial || !data?.songs?.length) return
    // Old native rows can be played immediately. They cannot supply a
    // baseline for a reorder, a write or the authoritative likes set.
    preview = true
    next.blocked = true
    renderSongs(next.title, data.songs, top)
    const stamp = new Date(data.updated).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' })
    const status = document.createElement('header')
    status.className = 'actions'
    status.id = 'previewStatus'
    status.setAttribute('role', 'status')
    status.innerHTML = '<small>上次同步于 ' + esc(stamp) + '</small><em></em><small>正在刷新…</small>'
    main.querySelector('.row.titles')?.before(status)
    if (filter && $('#filter')) $('#filter').value = filter
    if (next.scroll) main.scrollTop = next.scroll
  }
  try {
    let songs,
      top = '',
      after = ''
    if(id==='devices'){
      const lists=await rpc('deviceLists')
      if(ticket!==serial)return
      main.innerHTML=headline('本机歌单','<small>'+lists.length+' 张</small>')+devicesHeader()+
        (lists.length?'<div class="grid">'+tiles(lists)+'</div>':'<div class="empty">'+icon('ListMusic',40)+'<h3>创建第一张本机歌单</h3><p>从歌曲菜单或多选工具栏添加歌曲。</p></div>')
      return
    }else if(id==='offline'){
      songs=await rpc('offlineList')
      top=`<header class="actions"><small>当前账号 · 仅使用已缓存文件</small><em></em>${btn('manageOffline','Settings','管理缓存')}${btn('reload','RefreshCw','','刷新离线列表')}</header>`
    }else if(id==='cloud'){
      const info=await rpc('cloudPage')
      if(ticket!==serial)return
      songs=info.songs;next.cloud=info;next.loading=false
      top=cloudTools(info,songs.length);after=cloudAfter(info)
    }else if(id==='list'&&next.list?.device){
      const result=await rpc('deviceOpen',{key})
      if(ticket!==serial)return
      next.list=result.list; next.title=next.list.name; songs=result.songs
      if(!next.list.cover)next.list.cover=songs[0]?.cover
      next.missingRefs=new Set(result.missingKeys||[])
      if(result.absent||result.hidden)after=`<p>找不到本机文件 ${result.absent} 首 · 已隐藏其他账号的云盘歌曲 ${result.hidden} 首</p>`
    }else if(id==='smart'){
      const pool=await rpc('smartLibrary')
      if(ticket!==serial)return
      const result=smartLibrary(next,pool)
      songs=result.songs
      top=result.top
    }else if (id === 'recent') {
      const tab = next.recentTab ?? 0
      top = recentTools(tab)
      main.innerHTML = headline(title) + top + busy
      if (tab === 0) songs = await rpc('recent')
      else {
        const result = await rpc('cloudRecent', { source: tab - 1 })
        if (ticket !== serial) return
        if (!result.logged) {
          main.innerHTML =
            headline(title) +
            top +
            '<div class="empty">登录' +
            c.sourceNames[tab - 1] +
            '后查看最近播放' +
            btn('recentLogin:' + (tab - 1), 'ScanLine', '扫码登录') +
            '</div>'
          return
        }
        songs = result.songs
        if(result.fallback)top+='<p class="scope-note">平台读取失败，正在显示本机记录。'+(result.synced?'上次同步于 '+new Date(result.synced).toLocaleString():'尚无成功同步记录。')+'</p>'
      }
    } else if(id==='local' && next.manage){
      const details=await rpc('libraryDetails',{text:next.rule||''})
      if(ticket!==serial)return
      libraryDetails=details
      top=libraryTools(details,next.rule||'');songs=details.songs
    } else if (id === 'local') {
      const res = await api('local', { value: cfg.section })
      if (ticket !== serial) return
      top = localTools()
      if (res.groups) {
        c.songs = remember(res.songs)
        const groups = res.groups.map((g, i) => {
          const cover = song(g.keys[0]).cover
          return {
            key: 'g' + i,
            name: g.name,
            artistName: [g.subtitle, g.detail].filter(Boolean).join(' · '),
            cover,
            group: g.keys,
            localAlbum: cfg.section === 1 ? { cover, artistName: g.subtitle } : null,
          }
        })
        main.innerHTML = headline('本地音乐') + top + '<div class="grid">' + tiles(groups) + '</div>'
        return
      }
      songs = res.songs
    } else if (id === 'queue') songs = c.queue
    else if (id === 'saved') songs = next.songs
    else if (id === 'likes') {
      const local = next.local || !c.profile.logged
      top = `<header class="actions">${btn('likesCloud', '', c.sourceNames[cfg.source], c.sourceNames[cfg.source], local ? '' : 'chosen glass')}${btn('likesLocal', '', '本地音乐', '本地音乐', local ? 'chosen glass' : '')}</header>`
      next.list = local ? null : c.mine.find((p) => p.likes)
      if (!local && !next.list) next.list = (await api('mine')).find((p) => p.likes)
      if (next.list?.bound) {
        await showPreview(next.list.key, top)
        if (ticket !== serial) return
        const result = await api('openList', { key: next.list.key })
        songs = result.songs
        next.localOrder = result.localOrder
        next.blocked = result.blocked
      } else {
        next.importedOnly = false
        songs = await api('likes', { source: local ? 2 : cfg.source })
      }
    } else if (id === 'rank') {
      const ranking = await api('rank', { flag: !!next.week })
      songs = ranking
      top = `<section id="stats" class="panel glass"></section>${cfg.source ? '' : `<header class="actions">${btn('rank:all', '', '累计排行', '累计排行', next.week ? '' : 'glass chosen')}${btn('rank:week', '', '最近一周', '最近一周', next.week ? 'glass chosen' : '')}</header>`}`
      loadStats(ticket)
    } else if (id === 'artist') {
      const a = await api('artist', { key })
      if (ticket !== serial) return
      next.artist = a
      next.title = a.name || title
      const latest = a.albums[0]
      top = `<div class="artistBanner glass">${art(a.cover, 'portrait', a.name)}<div><small>${a.fans ? a.fans.toLocaleString() + ' 位粉丝' : '歌手'}</small><header>${btn('follow:' + key, a.isFollowed ? 'Check' : 'Plus', a.isFollowed ? '已关注' : '关注')}${btn('bio', 'CircleAlert', '简介')}</header></div><em></em>${latest ? `<button class="latest" data-act="card:${esc(latest.key)}">${art(latest.cover, 'square', latest.name)}<span><small>最新发行</small><b>${esc(latest.name)}</b><small>${esc(latest.yearText)}</small></span></button>` : ''}</div>`
      after =
        (a.songs.length > 8 ? btn('allArtist', 'ListMusic', '查看全部热门歌曲') : '') +
        (a.albums.length
          ? `<header class="actions"><h3>代表专辑</h3><em></em>${a.albums.length > 6 ? btn('allAlbums', 'ChevronRight', '全部专辑') : ''}</header><div class="grid">${tiles(a.albums.slice(0, 6))}</div>`
          : '')
      songs = a.songs.slice(0, 8)
      remember(a.songs)
    } else if (id === 'collection') {
      const albums = next.albums || (await api(id))
      if (ticket === serial)
        main.innerHTML = headline(title) + '<div class="grid">' + tiles(albums) + '</div>'
      return
    } else {
      if (id === 'search') {
        const { request, artist } = searchPage(next)
        next.extras = artist
        songs = await request
        top =
          '<header class="search-sources">' +
          tabs('searchSource', next.searchSource) +
          '</header><div id="artists"></div>'
      } else if (id === 'daily') {
        await showPreview('')
        if (ticket !== serial) return
        const result = await dailySongs(false, ticket)
        songs = result.songs
        if (result.chart)
          top = '<p class="scope-note">暂未获取到 QQ 音乐每日推荐，先看看热歌榜。</p>'
        else if (!songs.length && c.profile.logged) throw Error('平台暂未返回每日推荐，请稍后再试')
        next.blocked = false
      } else if (id === 'list' && next.list?.bound) {
        await showPreview(key)
        if (ticket !== serial) return
        const result = await api('openList', { key })
        songs = result.songs
        next.localOrder = result.localOrder
        next.blocked = result.blocked
      } else songs = await api(id, { key, text: next.text, flag: !!next.heartbeat, value: next.round || 1 })
      if (id === 'radio') top = btn('radioMore', 'RefreshCw', '换一批')
      if (id === 'album' && String(key).match(/^(album\/)?0[-/]/) && cfg.source === 0) {
        top = btn('collect', 'Bookmark', '收藏专辑', '收藏专辑', 'glass', 16)
        if (c.profile.logged)
          api('albumSaved', { key })
            .then((saved) => {
              if (ticket === serial) setCollected(saved)
            })
            .catch(() => {})
      }
    }
    if (ticket !== serial) return
    if(likesBefore&&!next.blocked){
      const platform=id==='likes'&&!next.list&&(next.local||!c.profile.logged)?2:next.list?.source??cfg.source
      replaceLikes(platform,songs.filter(t=>t.source===platform).map(t=>t.heartKey||t.key),likesBefore)
    }
    const tabsInFlight = switching ? $('.search-sources') : null
    const focusFilter = preview && document.activeElement === $('#filter')
    if (preview) next.scroll = main.scrollTop
    renderSongs(next.title, songs, top, after)
    if (focusFilter) {
      const input = $('#filter')
      if (input) {
        input.value = filter
        input.focus({ preventScroll: true })
      }
    }
    if (preview && batch) batchBar()
    if(id==='local'&&next.manage)$('#libraryFilter').onchange=e=>go({...next,rule:e.target.value,scroll:0,queryFilter:''},false)
    if(id==='smart')$('#smartPick').onchange=e=>switchRule(+e.target.value)
    if (tabsInFlight && $('.search-sources')) $('.search-sources').replaceWith(tabsInFlight)
    if (id === 'search')
      next.extras.then((data) => {
        if (ticket === serial && data?.artists?.length && $('#artists')) {
          $('#artists').innerHTML = data.artists.map(artistCard).join('')
          trackView?.paint(true)
          if(next.scroll)main.scrollTop=next.scroll
        }
      })
    if (filter && $('#filter')) $('#filter').value = filter
    if (next.collected !== undefined) setCollected(next.collected)
    if (id === 'radio' && songs.length && next.scroll === undefined) {
      if(next.heartbeat && c.state.track) {
        const added=await rpc('append',{keys:songs.map(t=>t.key)})
        if(ticket===serial)toast('心动模式已补充到待播清单')
      }else await play(songs[0].key)
    }
    if (next.scroll) {
      main.scrollTop = next.scroll
      trackView?.paint()
    }
  } catch (e) {
    if (ticket !== serial) return
    if (preview && $('#previewStatus')) {
      $('#previewStatus small:last-child').outerHTML =
        '<small>暂未更新，显示本机记录</small>' + btn('reload', 'RefreshCw', '重试')
      return
    }
    main.innerHTML =
      headline(title) +
      (id === 'recent' ? recentTools(next.recentTab ?? 0) : '') +
      (id === 'search'
        ? '<header class="search-sources">' + tabs('searchSource', next.searchSource) + '</header>'
        : '') +
      `<div class="empty"><p>暂时无法加载，请检查网络或登录状态。</p>${btn('reload', 'RefreshCw', '重试')}</div>`
    toast(e)
  }
}
async function nextCloudPage(manual=false) {
  const current=page, ticket=serial
  if(!current?.cloud?.more || current.loading || batch || (filter && !manual))return
  current.loading=true
  const button=$('#cloudMore button')
  if(button){button.disabled=true;button.textContent='载入中…'}
  try{
    const info=await rpc('cloudPage',{key:current.cloud.token})
    if(ticket!==serial || page!==current)return
    current.cloud=info
    c.songs.push(...remember(info.songs))
    $('#cloudTools').outerHTML=cloudTools(info,c.songs.length)
    $('#cloudMore').outerHTML=cloudAfter(info)
    const top=main.scrollTop
    renderRows()
    main.scrollTop=top
    $('.headline small').textContent=c.songs.length+' 首'
  }catch(e){
    if(ticket===serial&&button){button.dataset.act='reload';button.disabled=false;button.textContent='重新载入云盘';current.cloud.more=false;toast(e)}
  }finally{current.loading=false}
}
main.addEventListener('scroll',()=>{if(page?.id==='cloud' && main.scrollTop+main.clientHeight>=main.scrollHeight-250)void nextCloudPage()},{passive:true})
function account() {
  const user = c.profile
  main.innerHTML =
    headline('音乐账号') +
    `<div class="panel glass"><header>${user.avatar ? art(user.avatar, 'avatar') : icon('CircleUserRound', 35)}<strong>${esc(user.name || '未登录')}</strong><small>${esc(user.badge)}</small><em></em>${user.logged ? btn('logout', 'LogOut', '退出登录') : btn('login', 'ScanLine', user.expired ? '重新扫码' : '扫码登录', '扫码登录', 'accent')}</header>
 ${c.sourceNames
   .slice(0, 2)
   .map((v, n) => btn('source:' + n, n === cfg.source ? 'Check' : '', v))
   .join('')}</div>` +
    (user.logged
      ? `<h3>我的音乐</h3><div class="panel glass">${btn('nav:rank', 'ListOrdered', '听歌排行')}${btn('nav:collection', 'Disc3', '收藏专辑')}${!cfg.source ? btn('nav:cloud', 'Cloud', '音乐云盘') + btn('heartbeat', 'HeartPulse', '心动模式') : ''}</div>`
      : '')
}
let deviceQuery = 0,
  switchingDevice = false
async function outputDevices() {
  const menu = $('#outputDevices')
  if (!menu || switchingDevice) return
  const request = ++deviceQuery
  try {
    const { devices = [], selected = '' } = await rpc('outputDevices')
    if (request !== deviceQuery || !menu.isConnected) return
    const choices = [new Option('跟随系统默认', ''), ...devices.map((d) => new Option(d.name, d.id))]
    if (selected && !devices.some((d) => d.id === selected))
      choices.push(new Option('已断开的设备', selected))
    menu.replaceChildren(...choices)
    menu.value = selected
    menu.disabled = false
    menu.title = menu.selectedOptions[0]?.text || ''
  } catch {
    if (menu.isConnected) toast('无法列出音频设备，请刷新后重试')
  }
}
window.addEventListener('focus', outputDevices)
function settings() {
  const previousQuery=$('#settingSearch')?.value||''
  const focusKey=document.activeElement?.dataset?.opt
  const scroll=main.scrollTop
  const pick = (label, k, items) =>
    `<label>${label}<em></em><select data-opt="${k}">${Object.entries(items)
      .map(
        ([key, t]) => `<option value="${key}" ${String(cfg[k]) === key ? 'selected' : ''}>${esc(t)}</option>`,
      )
      .join('')}</select></label>`
  const toggle = (label, k, detail = '') =>
    `<label>${label}<small>${detail}</small><em></em><input type="checkbox" role="switch" data-opt="${k}" ${(['rememberVolume','matchRate','exclusive'].includes(k) ? c.state[k] : k === 'desktop' ? c.desktop : k === 'startup' ? c.startup : cfg[k]) ? 'checked' : ''}></label>`
  const adjust = (name, key, min, max) =>
    `<label>${name}<em></em><output>${cfg[key]}%</output><input type="range" min="${min}" max="${max}" step="${key==='captionOpacity'?1:10}" value="${cfg[key]}" data-opt="${key}"></label>`
  main.innerHTML =
    headline('设置', btn('back', 'X', '', '关闭设置')) +
    '<input id="settingSearch" type="search" placeholder="查找设置" aria-label="查找设置">' +
    updateCard() +
    `<h3>外观与启动</h3><div class="panel glass">
 <header><strong>外观与个性化</strong><em></em>${btn('skins', 'Shirt', '皮肤与壁纸')}${btn('fonts', 'Palette', '字体')}</header>
 <header><strong>侧栏显示</strong><em></em>${btn('navEdit','PanelLeft','自定义导航入口')}</header>
 <label>外观<em></em><select data-opt="theme">${['跟随系统', '浅色', '深色']
   .map((v, i) => {
     const k = ['system', 'light', 'dark'][i]
     return `<option value="${k}" ${k === cfg.theme ? 'selected' : ''}>${v}</option>`
   })
   .join('')}</select></label>
 <label>设计师配色<em></em><select data-opt="palette">${Object.entries({
   adaptive: cfg.skin ? '自定义搭配' : '跟随封面与系统外观',
   RosePaper: '雅致红白',
   Porcelain: '极简纯白',
   DynamicLight: '流光沉浸（白底）',
   Carbon: '石墨深灰',
   PureBlack: '纯粹极黑',
   Dynamic: '流光沉浸（黑底）',
 })
   .map(([id, v]) => `<option value="${id}" ${cfg.palette === id ? 'selected' : ''}>${v}</option>`)
   .join('')}</select></label>
 <label>玻璃效果强度<em></em><select data-opt="glass">${['关闭', '标准', '强'].map((v, n) => `<option value="${n}" ${+cfg.glass === n ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
 <label>歌词页背景<em></em><select data-opt="backdrop"><option value="cover">封面柔焦</option><option value="art" ${cfg.backdrop === 'art' ? 'selected' : ''}>专辑图片模糊</option><option value="solid" ${cfg.backdrop === 'solid' ? 'selected' : ''}>纯色</option><option value="color" ${cfg.backdrop === 'color' ? 'selected' : ''}>流光</option></select></label>
 ${toggle('背景流动', 'motion')}${toggle('登录时启动', 'startup')}${loginSettings()}${toggle('歌曲漫游前不再询问', 'roam')}</div>
 <h3>播放设置</h3><header class="actions">${btn('playTools','Clock3','睡眠定时与 A-B 循环','播放工具 ⇧⌘T','glass')}</header><section class="panel glass cross-settings">${toggle('智能音源补全', 'smartSource', '原曲不可用时，尝试另一平台的同一录音')}${toggle('同步 QQ 音乐最近播放', 'report1', '实际使用 QQ 音源满 15 秒后提交')}${toggle('同步网易云音乐收听记录', 'report0', '实际使用网易云音源满 15 秒后提交，本地音乐不上报')}${orderSettings(page.orderPage)}</section>
 <h3>音频输出</h3><div class="panel glass"><div class="output-picker"><label for="outputDevices">音频输出设备</label><select disabled id="outputDevices" data-opt="device"><option>正在读取…</option></select>${btn('refreshDevices', 'RefreshCw', '', '刷新输出设备')}</div>${[0, 1].map((n) => `<label>${c.sourceNames[n]}音质<em></em><select data-opt="quality${n}">${qualityOptions(n)}</select></label>`).join('')}${pick('暂停柔和淡出', 'fade', { 0: '关闭', 160: '0.16 秒', 400: '0.4 秒', 650: '0.65 秒', 1000: '1 秒' })}${toggle('独占输出', 'exclusive', '暂停时释放设备')}${toggle('按输出设备记忆音量','rememberVolume','新设备首次使用时最高为 25%，静音切换保持静音')}${c.state.device?toggle('自动匹配采样率','matchRate','此设备下次打开独占输出时生效，设备支持时切换，释放后恢复'):'<p>指定内置、USB 或雷雳输出后可设置采样率自动匹配。</p>'}${btn('equalizer','SlidersHorizontal','均衡器与音量均衡','按输出设备设置','pill')}${btn('audioDetails','AudioLines','音频输出详情','查看当前解码与设备信息','pill')}<p id="outputText">${esc(c.state.output)}</p></div>
 <h3>歌词</h3><div class="panel glass">${pick('歌词动效', 'lyricMotion', { classic: '经典 · Windows 同款', immersive: '沉浸 · 弹性跟随与长音光晕', light: '轻量 · 30 Hz' })}${adjust('字号', 'size', 70, 160)}${toggle('非当前歌词渐进景深模糊', 'blurEnabled')}${adjust('模糊强度', 'blur', 0, 200)}
 <label>全局歌词校时<em></em>${btn('timing:-1', 'Minus', '', '提前 0.1 秒')}${btn('timing:0', '', (-cfg.delay / 10).toFixed(1) + ' 秒', '归零')}${btn('timing:1', 'Plus', '', '推迟 0.1 秒')}</label>${pick('逐字模式','sweep',{0:'自动',1:'仅真实逐字',2:'纯逐行'})}${toggle('本地音乐自动匹配在线歌词', 'online', '将歌名与歌手发送至音乐平台')}${toggle('桌面歌词', 'desktop')}${toggle('封面律动', 'pulse')}${toggle('底部旋律律动', 'visualizer')}${toggle('无操作自动隐藏播放控制', 'autoHide', '3.5 秒后隐藏')}
 ${cfg.autoHide ? toggle('歌词页', 'hideLyrics') + toggle('纯享封面页', 'hideCover') : ''}</div>
 <h3>桌面歌词</h3><div class="panel glass"><header><strong>迷你播放器</strong><em></em>${btn('miniPlayer','Monitor','打开小窗　⇧⌘M')}</header>${pick('显示样式', 'captionStyle', { classic: '经典双行', immersive: '沉浸歌词' })}${pick('字号', 'captionSize', Object.fromEntries(Array.from({length:18}, (_, i) => [14 + 2*i, String(14 + 2*i)])))}${adjust('不透明度', 'captionOpacity', 20, 100)}${toggle('鼠标穿透', 'clickThrough', '锁定位置，点击下方窗口')}${toggle('最小化时显示桌面歌词', 'captionOnMinimize')}${captionSettings()}</div>
 <h3>全局快捷键</h3><div class="panel glass">${toggle('后台快捷键', 'shortcuts', '使用两个以上修饰键与字母、方向键或空格组合')}${['播放或暂停', '上一首', '下一首', '增加音量', '降低音量'].map((v, i) => `<label>${v}<em></em>${btn('record:' + i, '', cfg.hotkeys[i], '录制快捷键', 'glass')}</label>`).join('')}${btn('resetKeys', 'RotateCcw', '恢复默认快捷键')}</div>
 <h3>辅助功能</h3><div class="panel glass">${toggle('减少透明度','opaque','让面板和工具栏更易阅读')}${toggle('增强对比度','contrast','加深文字与焦点边框')}<small>自动跟随系统辅助功能。以上开关可单独增强本应用。</small></div>
 ${performancePanel(toggle,pick)}
 ${mediaSettings()}
 <h3>本机数据与诊断</h3><div class="panel glass"><header class="actions">${btn('cachePanel','FolderClosed','缓存管理')}${btn('prefSave','FileMusic','备份偏好')}${btn('prefPreview','RotateCcw','恢复偏好')}${btn('diagnostics','ListChecks','导出诊断')}</header><small>偏好备份包含当前配色、快捷键组合、歌词显示与校时、手动匹配。壁纸、字体文件和歌单单独管理。诊断仅含版本、资源用量和音频参数，保存在本机。</small></div>
 <h3>账号与音源管理</h3><div class="panel glass">${btn('verify:1', 'ScanLine', 'QQ 音乐 · 重新扫码')}${btn('account', 'CircleUserRound', '管理账号与登录状态')}${btn('source:0', '', '网易云音乐')}${btn('source:1', '', 'QQ 音乐')}</div>
 <h3>关于</h3><div class="panel glass"><b>PureTune Ultra　${esc(c.buildLabel)}</b><p>macOS · Apple Silicon · Electron · Core Audio</p><small>WMA 解码使用 FFmpeg 9.1（LGPL 2.1 或更高版本）。对应源码、许可证和构建脚本位于应用包内的 Resources/licenses/ffmpeg。</small><small>原作 i-han9　Ultra 维护 lusiyuan666　仅供非商业使用</small><header>${btn('changes', 'BookOpen', '更新内容')}${btn('dataFolder', 'FolderClosed', '打开数据目录')}${btn('project', 'ExternalLink', 'GitHub 仓库')}</header></div>`
  settingsSearch(main)
  renderMedia().catch(toast)
  if(previousQuery){$('#settingSearch').value=previousQuery;$('#settingSearch').oninput()}
  if(focusKey){
    main.scrollTop=scroll
    main.querySelector('[data-opt="'+CSS.escape(focusKey)+'"]')?.focus({preventScroll:true})
  }
  syncUpdates()
  outputDevices()
  startMeter()
}
const lessGlass=matchMedia('(prefers-reduced-transparency: reduce)')
const stronger=matchMedia('(prefers-contrast: more)')
function accessibility(){
  document.body.classList.toggle('opaque',!!cfg.opaque||lessGlass.matches)
  document.body.classList.toggle('contrast',!!cfg.contrast||stronger.matches)
}
for(const media of [lessGlass,stronger])media.addEventListener('change',accessibility)
function theme() {
  accessibility()
  applyTheme(cfg, c.state.track)
}
document.addEventListener(
  'change',
  guard(async (e) => {
    const el = e.target,
      k = el.dataset.opt
    if (!k) return
    // A frame cap only changes the playback clocks. Keep the focused select,
    // the live meter and the current audio device list mounted.
    if (k === 'fps') {
      cfg.fps = Number(el.value)
      save()
      return updateBeat()
    }
    try {
      if (k === 'device') {
        if (switchingDevice) return
        switchingDevice = true
        ++deviceQuery
        el.disabled = true
        try {
          await rpc('setOutput', { key: el.value })
        } finally {
          switchingDevice = false
        }
      } else if(k==='rememberVolume'||k==='matchRate') {
        c.state[k]=await rpc(k,{flag:el.checked,key:c.state.device||''})
      } else if (k === 'shortcuts') {
        await rpc('shortcuts', { flag: el.checked, keys: cfg.hotkeys })
        cfg.shortcuts = el.checked
        save()
      } else if (k === 'report0' || k === 'report1') {
        cfg[k] = await rpc('reporting', { source: +k.at(-1), flag: el.checked })
        save()
      } else if (k === 'smartSource') {
        cfg.smartSource = await rpc('smartSource', { flag: el.checked })
        save()
      } else if (k === 'startup') c.startup = await rpc('startup', { flag: el.checked })
      else if (k === 'captionStyle') {
        captionStyle(el.value)
        save()
        await rpc('captionOptions', captionOptions())
        resizeLyrics()
      } else if (k.startsWith('quality')) await rpc('quality', { source: +k.at(-1), value: +el.value })
      else if (['exclusive', 'desktop', 'pulse'].includes(k)) await playerAction(k)
      else {
        cfg[k] =
          el.type === 'checkbox'
            ? el.checked
            : el.type === 'range' || ['glass', 'fade', 'sweep', 'captionSize', 'captionOpacity'].includes(k)
              ? +el.value
              : el.value
        quickChange(cfg, k)
        theme()
        save()
        if (k === 'online') loadLyrics()
        if(k==='sweep')applySweep()
        if (k === 'lyricMotion') updateBeat()
        if (['size', 'blur', 'blurEnabled', 'lyricMotion'].includes(k)) resizeLyrics(true)
        if (k === 'fade') await rpc('fade', { value: cfg.fade })
        if (k === 'visualizer' || k === 'energySaver' || k === 'backgroundSaver') updateBeat()
        if (k.startsWith('caption') || k === 'clickThrough') await rpc('captionOptions', captionOptions())
      }
    } finally {
      // Independent switches already reflect their value. Leave the live
      // glass, scroll position and device selector attached to the document.
      if (page.id === 'settings' && !['backgroundSaver','energySaver','visualizer','blurEnabled','autoHide'].includes(k)) settings()
    }
  }),
)
async function login(wechat = false) {
  const ver = ++loginVersion
  const type = cfg.source ? (wechat ? '微信' : 'QQ') : '网易云音乐'
  modal(
    `<h2>${type}扫码登录</h2><div id="qr">${busy}</div><p id="qrState">请使用手机${type}扫码</p><header>${btn(wechat ? 'wechat' : 'login', 'RefreshCw', '刷新二维码')}${cfg.source ? btn(wechat ? 'login' : 'wechat', 'ScanLine', wechat ? 'QQ 登录' : '微信登录') : ''}</header>`,
  )
  try {
    if(!dialog.open || ver!==loginVersion)return
    const png = await api('qr', { flag: wechat })
    if (!dialog.open || ver !== loginVersion) return
    if (!png) throw Error('二维码获取失败')
    $('#qr').innerHTML = `<img alt="登录二维码" src="data:image/png;base64,${esc(png)}">`
    while (dialog.open && ver === loginVersion) {
      await new Promise((r) => setTimeout(r, 1800))
      if (!dialog.open || ver !== loginVersion) return
      const state = await api('poll', { flag: wechat })
      if (!dialog.open || ver !== loginVersion) return
      if (state.done) {
        dialog.close()
        return changeSource(cfg.source)
      }
      if (state.message) $('#qrState').textContent = state.message
      if (state.failed) break
    }
  } catch (e) {
    if (ver === loginVersion && $('#qr')) $('#qr').textContent = '无法获取登录状态，请点击刷新'
  }
}
dialog.addEventListener('close', () => {
  if(dialog.open)return
  endPicker()
  if($('#qrState'))rpc('cancelLogin').catch(()=>{})
  loginVersion++
  if($('#lyricMatch'))rpc('cancelMatch').catch(()=>{})
  matches++
  resetDeviceEditor()
  if(!dialog.open)editing=null
  if (!dialog.open) dialog.replaceChildren()
})
function batchBar() {
  const bar = $('#batch')
  bar.hidden = !batch
  if (!batch) {
    bar.replaceChildren()
    return
  }
  const inQueue = page.id === 'queue'
  const actions = btn('batchPlay', 'Play', '播放所选') +
      (inQueue ? '' : btn('append', 'ListPlus', '加入待播')) +
      btn('to', 'FolderPlus', '添加到歌单') +
      (inQueue ? btn('batchDrop', 'Trash2', '移出待播') :
       page.id === 'local' || page.local || (page.id === 'likes' && !c.profile.logged)
        ? btn('forget', 'Trash2', '移出曲库')
        : '') +
      (page.list?.device?btn('deviceDrop','Trash2','移出歌单'):canModify(selected()) ? btn('transfer', 'MoveRight', '移动') + btn('delSong', 'Trash2', '移除') : '')
  const focused = bar.contains(document.activeElement) && document.activeElement.dataset.act
  bar.innerHTML = btn('checkAll', 'CheckCheck', batch.all ? '取消全选' : '全选') +
      `<span role="status">已选 ${batch.size} 首 · ${time([...batch].reduce((sum,k)=>sum+(song(k)?.durationMs||0),0)/1000)}</span>` +
      '<div class="batch-tools">' + actions + '</div>' + btn('batch', 'X', '', '完成')
  for (const b of bar.querySelectorAll('.batch-tools button')) b.disabled = !batch.size
  if (focused) bar.querySelector('[data-act="' + CSS.escape(focused) + '"]')?.focus({preventScroll:true})
}
function setBatch(enabled) {
  batch = enabled ? new TrackSelection(visible) : null
  renderRows()
  batchBar()
}
function checkRows(key, shift) {
  if (!batch) return
  if (key == null) batch.toggleAll()
  else batch.toggle(key, shift)
  paintChecks($('#rows'), batch)
  batchBar()
}
const selected = (k) => k ? [k] : batch?.ordered() || []
function endPicker() {
  if (!picker) return
  picker.dispose()
  picker = null
}
function openPicker(title, items, after) {
  if (!items.length) return toast('当前列表没有可选歌曲')
  if (batch) setBatch(false)
  if (queueBatch) toggleQueueBatch()
  dismissHints()
  endPicker()
  picker = new BatchPicker(title, items, after)
}
function finishGroup(group) {
  if (!group) return
  if (group === batch) setBatch(false)
  else if (group === queueBatch) toggleQueueBatch()
  else if (group === picker?.selection || group === picker) {
    endPicker()
    dialog.close()
  }
}
function playGroup(group) {
  if (!group?.size) return toast('请先选择歌曲')
  const keys = group.ordered()
  const from = group === batch ? page.list?.key || '' : ''
  finishGroup(group)
  return rpc('select', { key: keys[0], keys, from })
}
async function appendGroup(keys, after = '', group) {
  if (!keys.length) return toast('请先选择歌曲')
  const count = await rpc('append', {key: after, keys})
  if (count < 0) return toast('插入位置已变化，请重新选择')
  if (!count) return toast('所选歌曲均已在待播清单中')
  finishGroup(group)
  toast('已加入待播清单 ' + count + ' 首' + (count < keys.length ? '，跳过重复 ' + (keys.length - count) + ' 首' : ''))
}
async function dropQueueGroup(group) {
  if (!group?.size) return
  const keys = group.ordered()
  if (!await rpc('confirm', {
    text: '从待播清单移除所选 ' + keys.length + ' 首歌曲？',
    detail: '保留原歌单和磁盘文件。移除正在播放的歌曲时会切换到下一首可用歌曲。',
    action: '移出待播'
  })) return
  if (group !== batch && group !== queueBatch) return
  finishGroup(group)
  return rpc('remove', {keys})
}
function context(k, anchor, q = false) {
  const t = song(k)
  pop(
    anchor,
    btn('soon:' + k, 'ListStart', '下一首播放') +
      (q
        ? btn('insert:' + k, 'ListPlus', '在此之后插歌') + btn('remove:' + k, 'X', '从队列移除')
        : btn('append:' + k, 'ListEnd', '加入待播清单')) +
      '<hr>' +
      btn('to:' + k, 'FolderPlus', '添加到歌单') +
      (!q && page.list?.device?btn('deviceDrop:'+k,'Trash2','从本机歌单移除'):!q && canModify([k])
        ? btn('transfer:' + k, 'MoveRight', '移动到歌单') + btn('delSong:' + k, 'Trash2', '从歌单移除')
        : '') +
      (t.source === 2
        ? (!t.cue&&['MP3','FLAC','M4A','WAV','OGG','AIFF'].includes(t.format)?btn('tags:'+k,'FileMusic','编辑标签…'):'') +
          btn('relink:'+k,'FolderOpen','重新定位…') + btn('chooseCover:'+k,'Image','选择本机封面…') + btn('clearCover:'+k,'RotateCcw','恢复原封面') +
          btn('reveal:' + k, 'FolderOpen', '在 Finder 中显示') +
          (!page.list?.bound ? btn('forget:' + k, 'Trash2', '移出本地曲库') : '')
        : btn('artist:' + k, 'UserRound', '查看歌手') + btn('album:' + k, 'Disc3', '查看专辑') + fileButtons(t)),
  )
}
let editing,
  savingOrder = false,
  savingList = false
function canModify(keys) {
  return (
    page.list?.bound &&
    !page.blocked &&
    (page.list.edit || (keys.length > 0 && keys.every((key) => song(key)?.source !== page.list.source)))
  )
}
async function edit(keys,from='',to='',target) {
  if(!keys.length||savingList||savingOrder)return toast('请先选择歌曲或等待保存完成')
  const origin=page, generation=accountVersion
  const platform=target?.source??(to?+to.split('/')[0]:origin.list.source)
  if(![0,1].includes(platform))return toast('请重新选择目标歌单')
  const ids=new Set(),cloud=[],local=[]
  for(const key of keys){
    const t=song(key),id=t?.heartKey||key
    if(!t||t.cloud||ids.has(id))continue
    ids.add(id)
    if(t.source===platform)cloud.push(key)
    else local.push(key)
  }
  let skipped=keys.length-cloud.length-local.length
  if(!ids.size)return toast('云盘原件仅可加入本机歌单，请重新选择')
  const targetName=target?.name||cards.get(to)?.name||'所选歌单'
  if(from&&!await rpc('confirm',{
    text:to?'移动 '+ids.size+' 首歌曲到「'+targetName+'」？':'从「'+origin.list.name+'」移除 '+ids.size+' 首歌曲？',
    detail:'同步到'+c.sourceNames[platform]+' '+cloud.length+' 首，仅修改本机 '+local.length+' 首。'+
      (skipped?'重复或无法同步 '+skipped+' 首。':'')+(to?'先添加到目标，确认成功后再从原歌单移除。':''),
    action:to?'移动':'移除'
  }))return
  if(page!==origin||generation!==accountVersion)return
  savingList=true
  const write = listWrite = { stop: false }
  let onDevice=0,online=0,reason='',result
  // A provider write already in flight must complete once. Stop only the
  // remaining writes, and report all unconfirmed tracks separately.
  const notice = document.createElement('section')
  if (cloud.length + Number(local.length > 0) > 1) {
    notice.id = 'editProgress'
    notice.className = 'glass'
    notice.innerHTML = '<span role="status"></span>' + btn('stopEdit','X','停止')
    document.body.append(notice)
  }
  try {
    // Batch local references. Verify provider writes individually and stop on
    // the first ambiguous response so a write can never be replayed.
    for(const group of [...(local.length?[local]:[]),...cloud.map(k=>[k])]){
      if(generation!==accountVersion){reason='账号已变化，已停止';break}
      if(write.stop){reason='已停止后续操作';break}
      if (notice.isConnected) notice.firstElementChild.textContent = '正在处理 ' + (onDevice + online + skipped + 1) + ' / ' + keys.length
      try{result=await rpc('edit',{keys:group,from,to})}
      catch(e){reason=e.message.replace(/^Error invoking remote method .*?Error: /,'');break}
      const count=result.count||0
      if(group===local)onDevice+=count
      else online+=count
      const ignored=result.skipped??(!result.confirmed&&/已有|已在|已不在/.test(result.message)?group.length-count:0)
      skipped+=ignored
      if(count+ignored<group.length){reason=result.message;break}
    }
    const uncertain=keys.length-onDevice-online-skipped
    const details='已同步 '+online+' 首 · 仅本机 '+onDevice+' 首 · 跳过 '+skipped+' 首'+
      (uncertain?' · 未确认或未处理 '+uncertain+' 首':'')
    toast(keys.length===1?reason||result?.message||details:details+(reason?'。'+reason:''))
  } finally {
    notice.remove()
    listWrite = null
    savingList = false
    resetLists()
    if (generation===accountVersion && page === origin && (from || origin.list?.key === to)) await go(snapshotPage(), false)
    if (generation===accountVersion&&c.profile.logged) void reloadLists()
  }
}
async function reloadLists() {
  const ver = accountVersion
  try {
    const lists = await api('mine')
    if (ver !== accountVersion) return
    c.mine = lists
    lists.forEach((p) => cards.set(p.key, p))
    seedLists(cfg.source, lists)
    sidebar()
  } catch {}
}
function destination(k, move, keys = selected(k)) {
  if (!keys.length) return toast('请先选择歌曲')
  if (savingList || savingOrder) return toast('请等待歌单保存完成')
  editing = beginEdit(keys, move ? page.list.key : '')
  if(!move&&editing.tracks.every(t=>t.cloud))return destinationPanel(editing,2)
  const mixed = editing.tracks.some((t) => t.source !== editing.tracks[0].source)
  return destinationPanel(
    editing,
    move
      ? page.list.source
      : mixed || editing.tracks[0].source === 2
        ? (page.list?.source ?? cfg.source)
        : editing.tracks[0].source,
  )
}
function play(key) {
  if (page.id === 'queue') return playerAction('playQ', key)
  const pool = visible.length || filter || page.importedOnly ? visible : c.songs
  const same = pool.length === c.queue.length && pool.every((t, i) => t.key === c.queue[i].key)
  if (same && pool.some((t) => t.key === key)) return rpc('select', { key })
  return rpc('select', { key, from: page.list?.key || '', keys: pool.map((t) => t.key) })
}
function imported(r) {
  if (!r) return
  toast(`已添加 ${r.addedCount} 首 · 重复 ${r.duplicateCount} 首 · 跳过 ${r.skippedCount} 项`)
  cfg.section = 0
  save()
  return go({ id: 'local', title: '本地音乐' }, page?.id !== 'local')
}
async function match() {
  const t = c.state.track
  if (!t) return
  const ticket = ++matches,
    lyric = currentLyrics()
  const provider = t.source === 2 ? cfg.source : lyric.available ? t.source : 1 - t.source
  const query = await rpc('lyricQuery', { key: t.key }).catch(() => null)
  if (ticket !== matches || c.state.track?.key !== t.key) return
  const value = typeof query === 'string' ? query : t.name + ' ' + t.artists
  modal(`<section id="lyricMatch"><h2>匹配歌词</h2><p>当前歌词 · ${esc(lyric.source || '暂无歌词')} · ${esc(lyric.timing)}</p>
    <header><input aria-label="搜索歌名与歌手" type="search" id="words" autocomplete="off" value="${esc(value)}">${btn('findLyrics', 'Search', '搜索')}</header>
    ${tabs('lookup', provider)}<div class="options" id="versions"></div>
    <small id="matchStatus" role="status">保留音源、播放进度和校时设置。版本有偏差时可调整歌词校时。</small>
    ${btn('resetLrc', 'RotateCcw', t.source === 2 ? '重新自动匹配' : '恢复原版歌词')}</section>`)
  dialog.dataset.song = t.key
  dialog.dataset.provider = String(provider)
  $('#words').oninput = e => {
    ++matches
    $('#versions').replaceChildren()
    $('#matchStatus').textContent = e.target.value.trim() ? '按回车或点击搜索' : '请输入歌名和歌手'
    rpc('cancelMatch').catch(() => {})
  }
  $('#words').focus()
  $('#words').select()
  if (value.trim()) return action('lookup:' + provider)
}
function switchRule(rule){
  return go({id:'smart',title:'智能曲库',rule},false)
}
async function action(act, el) {
  const [op, k] = act.split(':')
  if (batch && ['queue', 'lyrics', 'comments'].includes(op)) setBatch(false)
  switch (op) {
    case 'deviceNew':case 'deviceRename':case 'deviceSave':case 'deviceDelete':case 'deviceExport':
    case 'deviceImport':case 'deviceApply':case 'deviceMenu':case 'deviceDrop':case 'newDestination':
    case 'manageLibrary':case 'libraryDone':case 'moveRoot':case 'newRoot':case 'relink':
    case 'watchFolder':case 'setWatch':case 'stopWatch':case 'rescan':case 'chooseCover':case 'clearCover':{
      const current=page
      return manageCollection(op,k,el,{page,go,selected,editing,details:libraryDetails,refresh:()=>current===page&&go(snapshotPage(),false)})
    }
    case 'cacheList':case 'cacheQueue':case 'cacheSong':case 'downloadSong':case 'snapshotAll':case 'applyCap':
    case 'cacheSwitch':case 'mediaFolder':case 'defaultFolder':case 'openDownloads':case 'clearOffline':case 'stopTransfer':
    case 'dismissFree':case 'originalReplay':case 'listenQr':case 'listenCheck':
      return mediaAction(op,k,op==='cacheList'?visible.map(t=>t.key):[])
    case 'manageOffline':
      if(page.id!=='settings')await action('settings')
      if($('#settingSearch')?.value){$('#settingSearch').value='';$('#settingSearch').oninput()}
      $('#downloadOptions')?.previousElementSibling.scrollIntoView({block:'start'})
      return
    case 'navEdit':return openSidebarOptions(pages,c.profile.logged)
    case 'navReset':return saveSide(true,refreshSide)
    case 'cloudNext':return nextCloudPage(true)
    case 'rules':return editRule(page,switchRule)
    case 'dropRule':dropRule(page.rule);return switchRule(0)
    case 'rowMenu':return showOptions(el)
    case 'rowStyle':return rowStyle(k,renderRows)
    case 'topRecord':main.scrollTop=0;return
    case 'quickSearch': return quickSearch({action,go,pages})
    case 'openLyrics': return immersive(true)
    case 'miniPlayer':return rpc('miniPlayer')
    case 'skins':
    case 'fonts':
      return openSkin(
        () => {
          if (page.id === 'settings') settings()
        },
        op === 'fonts' ? 2 : 0,
      )
    case 'recentTab':
      return go({ id: 'recent', title: '最近播放', recentTab: +k }, false, true)
    case 'recentLogin':
      if (cfg.source !== +k) await changeSource(+k)
      await go({ id: 'recent', title: '最近播放', recentTab: +k }, false)
      return login()
    case 'addCurrent': {
      const t = c.state.track
      if (t) {
        pop(
          el,
          btn('heart:' + t.key, 'Heart', liked(t.key) ? '取消喜欢' : '喜欢歌曲') +
            btn('to:' + t.key, 'FolderPlus', '添加到歌单') + fileButtons(t),
        )
        $('#popup button').focus({ preventScroll: true })
      }
      return
    }
    case 'checkUpdate':
      return showUpdates()
    case 'updater':
      return handleUpdate(k)
    case 'changes':
      return modal(
        '<h2>1.3.2 · Mac 修订 17</h2><p>同步 Windows 1.2.54。支持本机混合歌单、目录监听、重新定位、云盘分页、歌曲下载与离线缓存。新增 AAC、Opus、WMA 本地播放。会员音质标记以实际音源为准，缓冲时也能暂停和跳转。歌词支持三种逐字策略、署名和整列跳转。播放进度与逐字动画默认跟随屏幕刷新，支持 120 Hz 及更高刷新率。可在「性能与缓存」关闭「向系统同步播放状态」来减少播放、暂停时的动画卡顿。设置新增性能模式、场景识别、启动方式和六套皮肤预设。免费听歌提醒仅适用于已确认的网易云非会员账号。</p><h3>1.3.1 · Mac 修订 16</h3><p>播放栏和歌词页可查看 QQ 音乐及网易云音乐评论。皮肤增加经典原版歌词背景。设置可控制游戏与后台省内存。改进后台预加载、Dock 封面和系统媒体信息。使用本版更新器升级时可按退出状态续播。</p><h3>1.3.0 · Mac 修订 15</h3><p>加入智能曲库和规则筛选，改进歌单滚动、列宽与行高、键盘操作及辅助功能。新增偏好备份、缓存管理、诊断和增量更新。</p><h3>1.2.30 · Mac 修订 14</h3><p>加入定时停止、A-B 循环、交叉淡化、按设备保存的十段均衡器和音量均衡。本地曲库可导入 CUE 并另存编辑过标签的副本。</p><h3>1.2.29 · Mac 修订 13</h3><p>从菜单栏或 ⇧⌘M 打开迷你播放器，支持封面、歌词、播放条和标准布局。⌘K 搜索本地音乐、待播、歌单与设置，可选择在线平台。⌘↵ 插入下一首。</p><h3>1.2.28 · Mac 修订 12</h3><p>点音质标记查看音源、设备、采样率与重采样。可选按输出记忆音量，切换时淡出淡入。为指定的内置、USB 或雷雳设备开启采样率匹配后，下次打开独占输出时生效。该功能尚未经过外接 DAC 实测。</p><h3>1.2.27 · Mac 修订 11</h3><p>在「设置 → 歌词 → 歌词动效」选择经典、沉浸或轻量。沉浸模式支持长音光晕、弹性换行、间奏提示和带角色标记的对唱与和声。拖动进度时同步预览歌词。</p><h3>1.2.26 · Mac 修订 10</h3><p>后台播放减少进度推送，低电量时暂停部分动效。同专辑封面复用处理结果。改进全屏切换、桌面歌词窗口定位和播放服务异常恢复。</p><h3>1.2.25 · Mac 修订 9</h3><p>从衣服图标分别设置主页与歌词，试用封面取色、流光、壁纸和自选字体。播放栏支持点按展开歌词、竖向音量和音质对照。最近播放增加平台列表，收听同步可在播放设置中单独开启。</p><h3>1.2.18</h3><p>歌单和专辑详情页采用左侧大封面、右侧标题和播放控件的布局。封面和标题随窗口调整，长标题与歌手名可悬停查看全文。</p><h3>1.2.17</h3><p>重做沉浸歌词的逐字渐亮、抬升回落、分行跟随和景深。歌曲可手动匹配两个平台的歌词，保留原播放音源。</p><p>新增输出设备选择、本地音乐加入歌单和本机备份恢复。支持预览 JSON 与补入缺失的本机排序。</p><p>支持跨平台歌单、仅看跨平台、歌单排序与备份。搜索后可切换两个平台。在播放设置中管理智能音源补全和平台顺序。</p><p>QQ 音乐副歌可参考同一录音或重复歌词。设计师配色新增白底流光沉浸。</p><p>新增「版本与更新」。在设置顶部或应用菜单中检查更新，查看版本说明、一键升级，支持暂停和继续下载。</p><p>沉浸歌词与纯享封面页静置 3.5 秒后，封面、歌名和歌手同步下沉。移动鼠标即可唤回播放控制。可在设置中分别关闭自动隐藏。</p><p>多位歌手保持在同一行，点击人数可查看完整名单。长歌单和待播队列按可见区域加载，减少滚动和切歌时的卡顿。</p><p>主页和歌词页随专辑封面变色。点击歌词页的封面进入纯享模式，再点一次回到歌词。</p><p>长歌词按可见范围绘制，支持拖动浏览、逐字高亮和单曲校时。</p><p>「独占 · 开」表示已获得设备。「待机」表示播放时申请，暂停后释放。「共享」表示系统未授予独占。</p>',
      )
    case 'dataFolder':
      return rpc('dataFolder')
    case 'project':
      return rpc('project')
    case 'cachePanel':case 'trim':case 'applyLimit':case 'diagnostics':case 'prefSave':case 'prefPreview':case 'prefApply':
      return storage(op,k,()=>{theme();refreshSide();settings();resizeLyrics(true);updateBeat()})
    case 'cleanCache':
      if (
        await rpc('confirm', {
          text: '清理网页缓存？',
          detail: '保留登录状态、播放列表及本地音乐。',
          action: '清理',
        })
      ) {
        await rpc('clearCache')
        settings()
        toast('已清理网页缓存')
      }
      return
    case 'timing':
      cfg.delay = +k ? Math.min(600, Math.max(-600, cfg.delay - +k)) : 0
      save()
      return settings()
    case 'record':
      el.textContent = '请按组合键'
      el.focus()
      el.onkeydown = guard(async (e) => {
        e.preventDefault()
        e.stopPropagation()
        if(e.repeat||!el.isConnected||el.disabled)return
        if(e.key==='Escape'){
          el.onkeydown=null
          el.textContent=cfg.hotkeys[k]
          return
        }
        const mods = [
          e.ctrlKey && 'Control',
          e.altKey && 'Option',
          e.metaKey && 'Command',
          e.shiftKey && 'Shift',
        ].filter(Boolean)
        if (mods.length < 2 || !/^(?:Key[A-Z]|Digit[0-9]|Space|Arrow(Up|Down|Left|Right))$/.test(e.code))
          return
        const keys = cfg.hotkeys.slice()
        keys[+k] = [...mods, e.code.replace(/^(Key|Arrow|Digit)/, '')].join('+')
        if (new Set(keys).size !== 5) return toast('该快捷键已分配')
        el.disabled=true
        try{
          await rpc('shortcuts', { flag: cfg.shortcuts, keys })
          cfg.hotkeys = keys
          save()
        }finally{
          if(el.isConnected){
            el.disabled=false
            el.onkeydown=null
            el.textContent=cfg.hotkeys[k]
            el.focus({preventScroll:true})
          }
        }
      })
      el.onblur = () => {
        el.onkeydown = null
        el.textContent = cfg.hotkeys[k]
      }
      return
    case 'resetKeys': {
      const keys = ['Space', 'Left', 'Right', 'Up', 'Down'].map((k) => 'Control+Shift+' + k)
      await rpc('shortcuts', { flag: cfg.shortcuts, keys })
      cfg.hotkeys = keys
      save()
      return settings()
    }
    case 'suggestSong':
      return rpc('select', { key: k, keys: hints.songs.map((t) => t.key) })
    case 'suggestArtist':
      return go({ id: 'artist', key: k, title: el.innerText })
    case 'keyword':
      $('#query').value = el.innerText
      return searchFor(el.innerText)
    case 'fresh':
      return rpc('select', { key: k, keys: nextSongs.map((s) => s.key) })
    case 'rank':
      return go({ id: 'rank', title: '听歌排行', week: k === 'week' }, false)
    case 'allArtist':
      return go({ id: 'saved', title: page.title + ' · 热门歌曲', songs: page.artist.songs })
    case 'allAlbums':
      return go({ id: 'collection', title: page.title + ' · 全部专辑', albums: page.artist.albums })
    case 'bio': {
      const artist = page.artist,
        id = page.key
      modal(`<h2>${esc(page.title)}</h2><p id="bio">${esc(artist.brief || '正在加载歌手简介…')}</p>`)
      const bio = $('#bio')
      const full = await api('bio', { key: id, text: artist.brief || '' }).catch(() => null)
      bio.innerText = full || artist.brief || '暂无歌手简介'
      return
    }
    case 'collect': {
      if (!c.profile.logged) return login()
      const target = page
      el.disabled = true
      try {
        if (await api('collect', { key: page.key, flag: !page.collected })) {
          if (page === target) setCollected(!target.collected)
        } else toast('专辑收藏未能更新')
      } finally {
        el.disabled = false
      }
      return
    }
    case 'nav': {
      const title =
        pages.find((p) => p[0] === k)?.[2] ||
        { rank: '听歌排行', collection: '收藏专辑', cloud: '音乐云盘' }[k]
      if (k === 'likes') return go({ id: k, title, local: !c.profile.logged })
      if (k === 'radio' && c.profile.logged && !cfg.roam)
        return modal(
          `<h2>开始歌曲漫游？</h2><p>当前待播清单会替换为漫游推荐。</p><label><input type="checkbox" id="skip"> 不再提示</label><header>${btn('closeDialog', '', '取消')}${btn('roam', 'Play', '开始漫游', '开始漫游', 'accent')}</header>`,
        )
      return go({ id: k, title })
    }
    case 'roam':
      cfg.roam = $('#skip').checked
      save()
      dialog.close()
      return go({ id: 'radio', title: '歌曲漫游' })
    case 'radioMore':
      return go({ ...page, round: (page.round || 1) + 1 }, false)
    case 'heartbeat':
      return go({ id: 'radio', title: '心动模式', heartbeat: true })
    case 'reload':
      return go(page, false)
    case 'heroList':
      return go({ id: 'saved', title: $('#hero h1').textContent, songs: c.songs })
    case 'scroll':
      return el
        .closest('.strip')
        .querySelector('.rail')
        .scrollBy({ left: +k * 570, behavior: 'smooth' })
    case 'refresh': {
      const ticket = serial,
        n = (discovery += 14),
        list = await api('discover', { value: n })
      if (ticket === serial && n === discovery && list.length) {
        $('#top').innerHTML = tiles(list)
        $('#top').scrollLeft = 0
      }
      return
    }
    case 'card': {
      const p = cards.get(k)
      if (!p) return
      if (p.group)
        return go({
          id: 'saved',
          title: p.name,
          songs: p.group.map(song),
          local: true,
          localAlbum: p.localAlbum,
        })
      return go({ id: p.album ? 'album' : 'list', key: k, title: p.name, list: p })
    }
    case 'credits': {
      const track = song(k)
      return pop(
        el,
        track.artistList.map((a, i) => btn('artist:' + k + '~' + i, '', a.name, a.name, 'credit')).join(''),
      )
    }
    case 'artist':
    case 'album': {
      const [key, idx] = k.split('~')
      const t = song(key)
      const performer = idx !== undefined ? t.artistList?.[+idx]?.name : null
      const by = op === 'artist' ? 'artists' : 'album'
      if (t.source === 2) {
        const ticket=serial, local=await rpc('local')
        if(ticket!==serial)return
        return go({
          id: 'saved',
          title: performer || t[by],
          localAlbum: op === 'album' ? { cover: t.cover, artistName: t.artists } : null,
          songs: local.songs.filter((item) =>
            performer ? item.artistList.some((ar) => ar.name === performer) : item[by] === t[by],
          ),
          local: true,
        })
      }
      return go({
        id: op,
        key: k,
        title: performer || t[by],
        list: op === 'album' ? { source: t.source, cover: t.cover, artistName: t.artists } : null,
      })
    }
    case 'follow':
      if (!c.profile.logged) return login()
      if (await api('follow', { key: k, flag: el.innerText !== '已关注' })) return go(page, false)
      return toast('未能更新关注状态')
    case 'settings':
      if (page?.id === 'settings') return
      return go({ id: op, orderPage: page?.list?.bound && !page.list.device && !batch ? page : null })
    case 'syncOrder': {
      const p = page.id==='settings'? page.orderPage : page
      if (!p?.list?.bound || p.list.device || savingOrder) return
      if (
        p.localOrder &&
        !(await rpc('confirm', {
          text: '恢复「' + p.title + '」的官方歌单顺序？',
          detail: '将替换本机排序，跨平台歌曲会保留。不会写入云端。',
          action: '确认恢复',
        }))
      )
        return
      el.disabled = true
      savingOrder = true
      try {
        const result = await rpc('syncOrder', { key: p.list.key })
        p.localOrder = false
        if (page.orderPage === p) page.orderPage.localOrder = false
        if (page === p)await go(snapshotPage(),false)
        toast(
          '已恢复 ' +
            (result.songs.length - result.imported) +
            ' 首平台歌曲的顺序，保留 ' +
            result.imported +
            ' 首跨平台歌曲',
        )
      } finally {
        el.disabled = false
        savingOrder = false
      }
      return
    }
    case 'refreshDevices':
      return outputDevices()
    case 'previewLists':
      return previewLists(el)
    case 'restoreLists': {
      const counts = await restoreLists()
      if (!counts) return
      for (const p of new Set([...cards.values(), ...c.mine, page.orderPage?.list]))
        if (p && Object.hasOwn(counts, p.key)) {
          p.importedCount = counts[p.key]
          p.totalTrackCount = p.trackCount + p.importedCount
        }
      sidebar()
      return
    }
    case 'exportLists':
      return exportLists(el)
    case 'importFilter':
      if (batch) return toast('请先完成多选')
      page.importedOnly = !page.importedOnly
      el.innerHTML =
        icon('ListFilter', 15) +
        (page.importedOnly
          ? '显示全部'
          : '仅看跨平台 · ' + c.songs.filter((t) => t.source !== page.list.source).length)
      el.classList.toggle('chosen', page.importedOnly)
      return renderRows()
    case 'searchSource':
      if (page.id === 'search' && (+k !== page.searchSource || !$('#rows')))
      {
        const positions=page.positions||{}
        positions[page.searchSource]={scroll:main.scrollTop,queryFilter:filter}
        return go({...page,positions,searchSource:+k,scroll:0,queryFilter:'',...positions[k]},false,true)
      }
      return
    case 'account':
      if (cfg.collapse && el?.closest('#account')) return action('collapse')
      return go({ id: op })
    case 'verify':
      if (dialog.open) dialog.close()
      changeSource(+k)
      return login()
    case 'login':
    case 'wechat':
      return login(op === 'wechat')
    case 'logout':
      if (await rpc('confirm', { text: '退出当前音乐账号？', action: '退出登录' })) {
        await api('logout')
        return changeSource(cfg.source)
      }
      return
    case 'source':
      return changeSource(+k)
    case 'collapse':
      cfg.collapse = !cfg.collapse
      save()
      return sidebar()
    case 'group':
      cfg['fold' + k] = !cfg['fold' + k]
      save()
      return sidebar()
    case 'search':
      showLibrary()
      if (c.drawer) queue(false)
      if (cfg.collapse) await action('collapse')
      $('#query').focus()
      $('#query').select()
      return
    case 'back':
    case 'forward': {
      const [from, to] = op === 'back' ? [history, forward] : [forward, history]
      if (!from.length || dialog.open) return
      to.push(snapshotPage())
      return go(from.pop(), false)
    }
    case 'section':
      cfg.section = +k
      save()
      return go({ id: 'local', title: '本地音乐' }, false)
    case 'likesLocal':
    case 'likesCloud':
      if (op === 'likesCloud' && !c.profile.logged) return login()
      return go({ ...page, local: op === 'likesLocal' }, false)
    case 'cue':
    case 'files':
    case 'folder':
      return imported(await rpc(op))
    case 'tags':
      return editTags(song(k),()=>go({id:'local',title:'本地音乐'},false))
    case 'reveal':
      return rpc('reveal', { key: k })
    case 'shuffleAll': {
      const pool = visible.length ? visible : filter ? [] : c.songs
      if (!pool.length) return toast('当前列表为空')
      return rpc('select', {
        key: pool[Math.floor(Math.random() * pool.length)].key,
        keys: pool.map((t) => t.key),
        from: page.list?.key || '',
        flag: true,
      })
    }
    case 'foldPlay':
    case 'all':
    case 'play': {
      const first = k || visible[0]?.key || (!filter && !page.importedOnly && c.songs[0]?.key)
      if (first) return play(first)
      return toast('当前列表为空')
    }
    case 'locate': {
      if (!c.state.track) return toast('尚未选择歌曲')
      if (!visible.some(isCurrent) && filter && c.songs.some(isCurrent)) {
        filter = $('#filter').value = ''
        renderRows()
        if (batch) batchBar()
      }
      const row = trackView?.locate(visible.findIndex(isCurrent))
      if (!row) {
        queue(true)
        return playerAction('locateQ')
      }
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
        row.animate(
          [{ background: 'var(--hover)' }, { background: 'var(--glint)' }, { background: 'var(--hover)' }],
          { duration: 820 },
        )
      return
    }
    case 'more':
      return context(k, el)
    case 'heart': {
      const t = song(k)
      if (t.source === cfg.source && !c.profile.logged) return login()
      const id=t.heartKey||k, ver=accountVersion
      if(liking.has(id))return
      liking.add(id)
      try {
        const value=await api('heart',{key:k,flag:!liked(k)})
        if(ver!==accountVersion || typeof value!=='boolean')return
        c.likeChanges.set(id,(c.likeChanges.get(id)||0)+1)
        value ? c.likes.add(id) : c.likes.delete(id)
        for(const current of [t,...c.songs,...c.queue,c.state.track]){
          if(current && (current.heartKey||current.key)===id)current.liked=value
        }
      } finally {liking.delete(id)}
      mark()
      setState(c.state)
      if (page.id === 'likes' && !c.immersive && (!page.list || t.source === page.list.source))
        return go(page, false)
      return
    }
    case 'batch':
      if (c.drawer) queue(false)
      return setBatch(!batch)
    case 'check':
      return checkRows(k)
    case 'checkAll':
      return checkRows()
    case 'batchPlay':
      return playGroup(batch)
    case 'batchDrop':
      if (page.id === 'queue') return dropQueueGroup(batch)
      return
    case 'queueBatch':
      if (batch) setBatch(false)
      return toggleQueueBatch()
    case 'queueCheck':
      return checkQueue(k)
    case 'queueAll':
      return checkQueue()
    case 'queuePlay':
      return playGroup(queueBatch)
    case 'queueDrop':
      return dropQueueGroup(queueBatch)
    case 'queueTo':
      return destination('', false, queueBatch?.ordered() || [])
    case 'pickDaily':
      return openPicker('每日推荐', c.songs.slice(0, 3))
    case 'pickNew':
      return openPicker('新歌速递', nextSongs)
    case 'pickHints':
      return openPicker('搜索建议', hints.songs)
    case 'pickMany':
      return picker?.multiple()
    case 'pickCheck':
      return picker?.check(k)
    case 'pickAll':
      return picker?.check()
    case 'pickPlay':
      return playGroup(picker?.selection)
    case 'pickAppend':
      if (picker?.selection) return appendGroup(picker.selection.ordered(), picker.insertAfter, picker)
      return
    case 'pickTo': {
      const keys = picker?.selection?.ordered()
      if (!keys?.length || savingOrder || savingList) return toast('请先选择歌曲或等待保存完成')
      endPicker()
      return destination('', false, keys)
    }
    case 'append':
      return appendGroup(selected(k), '', k ? null : batch)
    case 'insert': {
      const queued = new Set(c.queue.map(t => t.key))
      const items = c.songs.filter(t => !queued.has(t.key) && (!page.importedOnly || t.source !== page.list.source))
      if (!items.length) return toast('请先打开有其他歌曲的列表')
      return openPicker(k ? '在此之后插歌' : '添加到队尾', items, k || '')
    }
    case 'insertSong':
      if (picker?.insert) return appendGroup([k], picker.insertAfter, picker)
      return
    case 'stopEdit':
      if (listWrite) {
        listWrite.stop = true
        el.disabled = true
        el.textContent = '正在停止…'
      }
      return
    case 'forget':
    case 'forgetAll': {
      const keys = selected(k)
      if (op === 'forget' && !keys.length) return
      if (
        await rpc('confirm', {
          text: op === 'forget' ? '从曲库移出 ' + keys.length + ' 首歌曲？' : '清空本地曲库？',
          detail: '只移除曲库索引，原文件会保留。',
          action: '移出',
        })
      ) {
        await rpc('forget', { keys, flag: op === 'forgetAll' })
        return go({ id: 'local', title: '本地音乐' }, false)
      }
      return
    }
    case 'to':
    case 'transfer':
      return destination(k, op === 'transfer')
    case 'delSong':
      return edit(selected(k), page.list.key)
    case 'destSource':
      return switchDest(editing, +k)
    case 'target':
      if (!editing?.allowed.has(k) || !dialog.open) return
      const editRequest=editing
      editing.allowed.clear()
      dialog.close()
      if(k.startsWith('device/')){
        const added=await rpc('deviceEdit',{from:'add',key:k,keys:editRequest.keys})
        if(page.list?.key===k)await go(snapshotPage(),false)
        toast(`已添加 ${added.added} 首 · 已有 ${added.duplicates} 首`)
        return
      }
      return edit(editRequest.keys, editRequest.from, k,editRequest.targets?.get(k))
    case 'create':
      if (!c.profile.logged) return login()
      if(!el?.closest('#destPanel'))editing=null
      modal(
        `<h2>新建歌单</h2><p>${c.sourceNames[cfg.source]}</p><input id="newName" placeholder="歌单名称"><header>${btn('closeDialog', '', '取消')}${btn('saveList', 'Plus', '创建', '创建', 'accent')}</header>`,
      )
      $('#newName').focus()
      return
    case 'saveList': {
      const text = $('#newName').value.trim()
      if (!text||el.disabled) return
      el.disabled = true
      const adding=editing?.keys?.slice()
      const source=cfg.source
      try {
        if (await api('create', { text })) {
          dialog.close()
          await profile()
          if(adding?.length && source===cfg.source){
            const candidates=c.mine.filter(l=>l.name===text && l.edit)
            if(candidates.length===1)return edit(adding,'',candidates[0].key)
            return toast('已创建歌单，请重新选择添加目标')
          }
          toast('已创建歌单')
        } else toast('未能创建，请检查登录状态')
      } finally {
        el.disabled = false
      }
      return
    }
    case 'closeDialog':
      return dialog.close()
    case 'match':
      return match()
    case 'findLyrics':
      return action('lookup:' + dialog.dataset.provider)
    case 'lookup': {
      const n = ++matches,
        box = $('#versions'),
        text = $('#words').value.trim()
      dialog.dataset.provider = k
      for (const b of $$('#lyricMatch .source-tabs button'))
        b.setAttribute('aria-pressed', String(b.dataset.act === 'lookup:' + k))
      if (!text) {
        box.replaceChildren()
        $('#matchStatus').textContent = '请输入歌名和歌手'
        return
      }
      box.innerHTML = busy
      $('#matchStatus').textContent = '保留音源、播放进度和校时设置。版本有偏差时可调整歌词校时。'
      let list
      try {
        list = await rpc('matchSearch', { source: +k, text })
      } catch {
        if (n === matches && box.isConnected) box.textContent = '查询失败，请重试'
        return
      }
      if (n !== matches || !box.isConnected || !dialog.open) return
      box.scrollTop = 0
      box.innerHTML =
        remember(list)
          .map(
            (t) =>
              `<button data-act="version:${esc(t.key)}">${art(t.cover, 'tiny', t.name)}<span><strong>${esc(t.name)}</strong><small>${esc([t.artists, t.album].filter(Boolean).join(' · '))}</small></span><time>${time(t.durationMs / 1000)}</time></button>`,
          )
          .join('') || '没有搜索结果，请修改关键词或切换平台'
      return
    }
    case 'version':
    case 'resetLrc': {
      if (dialog.dataset.song !== c.state.track?.key) return toast('当前歌曲已切换')
      const match = $('#lyricMatch')
      if (!match || match.inert) return
      ++matches
      rpc('cancelMatch').catch(() => {})
      match.inert = true
      $('#matchStatus').textContent = '正在获取歌词…'
      try {
        await loadLyrics(op === 'version' ? { to: k } : { text: 'reset', flag: c.state.track.source === 2 })
        if (match.isConnected) dialog.close()
      } catch (e) {
        if (match.isConnected) $('#matchStatus').textContent = '没有取得此版本的歌词，请选择其他版本'
      } finally {
        match.inert = false
      }
      return
    }
    default:
      return playerAction(op, k, el)
  }
}
async function changeSource(n) {
  resetLists()
  closeComparison()
  cfg.source = n
  c.likeChanges.clear()
  c.likeSnapshots.clear()
  for(const n of [0,1])c.likeSnapshots.add(n)
  cards.clear()
  refreshGrant()
  save()
  history = []
  forward = []
  c.profile = {}
  c.mine = []
  for (const k of c.likes) if (!k.startsWith('2-')) c.likes.delete(k)
  mark()
  setState(c.state)
  go({ id: 'home' }, false)
  await profile()
}
// Keep synthetic and keyboard activations. A pointer must finish on its original item.
let pointerStart
const hit=el=>el?.closest?.('[data-act],[data-track],.tile,#mask,#player')
document.addEventListener('pointerdown',event=>{
  const el=hit(event.target)
  pointerStart={id:event.pointerId,el,act:el?.dataset.act,key:el?.closest('[data-track]')?.dataset.track}
},true)
document.addEventListener('pointercancel',()=>{pointerStart=null},true)
document.addEventListener('click',event=>{
  if(!event.detail || event.pointerId<0)return
  const el=hit(event.target),down=pointerStart
  pointerStart=null
  if(!el||down && down.id===event.pointerId && down.el===el && down.act===el.dataset.act &&
    down.key===el.closest('[data-track]')?.dataset.track)return
  event.preventDefault()
  event.stopImmediatePropagation()
},true)
document.onclick = guard(async (e) => {
  const el = e.target.closest('[data-act]')
  if (!e.target.closest('#find')) dismissHints()
  $('#popup').hidden = true
  const pick = e.target.closest('[data-batch-key]')
  if (pick) {
    const key = pick.dataset.batchKey
    if (pick.closest('#batchPicker')) return picker?.check(key, e.shiftKey)
    if (pick.dataset.queue) return checkQueue(key, e.shiftKey)
    if (batch) return checkRows(key, e.shiftKey)
  }
  if (el?.classList.contains('listen-check') && e.shiftKey) {
    const key = el.dataset.act.split(':')[1]
    return compareRecording(c.state.track?.key === key ? c.state.track : song(key), el)
  }
  if (el) return action(el.dataset.act, el)
  if (e.target.closest('#player') && !e.target.closest('button,input,.volumeBox,.controls') && c.state.track)
    return action('lyrics')
  if (e.target.id === 'mask') queue(false)
})
document.addEventListener('mouseup', (e) => {
  if (e.button === 3 || e.button === 4) {
    e.preventDefault()
    action(e.button === 3 ? 'back' : 'forward')
  }
})
document.oncontextmenu = (e) => {
  if (e.target.closest('#player .info small') && c.state.track) {
    e.preventDefault()
    const t = c.state.track
    const names = t.artistList?.length ? t.artistList : [{ name: t.artists }]
    return pop(
      e,
      names
        .map((a, i) => btn('artist:' + t.key + (t.artistList?.length ? '~' + i : ''), 'UserRound', a.name))
        .join(''),
    )
  }
  if (e.target.closest('[data-act=volumeCard]')) {
    e.preventDefault()
    return playerAction('mute')
  }
  const row = e.target.closest('[data-track]')
  if (!row) return
  e.preventDefault()
  if (!row.hasAttribute('data-batch-key')) context(row.dataset.track, e, !!row.dataset.queue)
}
document.oninput = (e) => {
  if (e.target.id === 'query' && !e.isComposing) suggest()
  if (e.target.id === 'filter') {
    filter = e.target.value
    renderRows()
    if(batch)batchBar()
  }
  if (e.target.matches('.panel input[type=range]'))
    e.target.previousElementSibling.value = e.target.value + '%'
}
document.onkeydown = guard(async (e) => {
  if (e.isComposing) return
  if (!dialog.open && e.metaKey && e.code==='KeyK'){e.preventDefault();return action('quickSearch')}
  if (!$('#popup').hidden && e.target.closest('#popup') && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
    e.preventDefault()
    const options = $$('#popup button:not(:disabled)')
    if (options.length)
      options[
        (options.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length
      ].focus()
    return
  }
  if (
    !$('#suggestions').hidden &&
    e.target.id === 'query' &&
    ['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(e.key)
  ) {
    const options = $$('#suggestions button')
    if (e.key === 'Escape') {
      e.preventDefault()
      return dismissHints()
    }
    const chosen = options.findIndex((el) => el.classList.contains('chosen'))
    if (e.key === 'Enter' && chosen >= 0) {
      e.preventDefault()
      return options[chosen].click()
    }
    if (e.key !== 'Enter' && options.length) {
      e.preventDefault()
      const idx =
        chosen < 0
          ? e.key === 'ArrowDown'
            ? 0
            : options.length - 1
          : (chosen + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length
      options[chosen]?.classList.remove('chosen')
      options[idx].classList.add('chosen')
      options[idx].scrollIntoView({ block: 'nearest' })
      return
    }
  }
  if (e.key === 'Escape') {
    if (dialog.open || e.repeat) return
    if (!$('#popup').hidden) {
      $('#popup').hidden = true
      return
    }
    if (closeComparison()) {
      e.preventDefault()
      return
    }
    if (queueBatch) return toggleQueueBatch()
    if (c.drawer) return queue(false)
    if (c.full || c.immersive) {
      e.preventDefault()
      const full = c.full, active = c.immersive, ticket = serial
      if ((await rpc('fullscreen', { text: 'escape' })) === true || full || active !== c.immersive || ticket !== serial)
        return
    }
    if (c.focus) focusCover(false)
    else if (c.immersive) immersive(false)
    else if (batch) await action('batch')
    else if (page?.id === 'settings') await action('back')
    else if (document.activeElement) document.activeElement.blur()
    return
  }
  if (e.metaKey && e.key.toLowerCase() === 'a' && !e.target.matches('input,textarea,[contenteditable]')) {
    const all = dialog.open ? (picker?.selection && 'pickAll') : queueBatch ? 'queueAll' : !c.drawer && !c.immersive && batch && 'checkAll'
    if (all) {
      e.preventDefault()
      return action(all)
    }
  }
  if (e.key === ' ' && e.target.closest('[data-batch-key], .batch-tools, #batch, #batchPicker, .queue-heading, button[data-act="collapse"]:focus-visible')) return
  if (e.target.matches('input,select,textarea')) {
    if (e.key === 'Enter') {
      const text = e.target.value.trim()
      if (!text) return
      if (e.target.id === 'query') {
        e.target.blur()
        return searchFor(text)
      }
      if (e.target.id === 'newName') return action('saveList', $('[data-act="saveList"]'))
      if(e.target.id==='deviceName'&&!e.isComposing)return action('deviceSave',$('[data-act=deviceSave]'))
      if (e.target.id === 'words' && !e.isComposing) return action('findLyrics')
    }
    return
  }
  if (!dialog.open && e.metaKey && ['BracketLeft', 'BracketRight'].includes(e.code)) {
    e.preventDefault()
    return action(e.code === 'BracketLeft' ? 'back' : 'forward')
  }
  if (dialog.open || e.metaKey || e.altKey) return
  const act = { ' ': 'toggle', ArrowLeft: 'seek:-5', ArrowRight: 'seek:5', F11: 'full' }[e.key]
  if (act) {
    e.preventDefault()
    if (act==='toggle' && e.repeat)return
    return action(act)
  }
})
document.ondragstart = (e) => {
  const row = e.target.closest('[draggable=true]')
  if (!row) return
  dragging = { start:+row.getAttribute('aria-posinset'),key: row.dataset.track, queue: !!row.dataset.queue }
  e.dataTransfer.effectAllowed = 'move'
  e.dataTransfer.setData('text/plain', dragging.key)
}
document.ondragover = (e) => {
  e.preventDefault()
  const row = e.target.closest('[data-track]')
  if(dragging)dragMove(row,e,dragging.queue,dragging.start)
}
document.ondragend=()=>{dragging=null;stopDrag()}
document.addEventListener('dragleave',e=>{if(!e.relatedTarget)stopDrag()})
document.ondrop = guard(async (e) => {
  e.preventDefault()
  stopDrag()
  if (e.dataTransfer.files.length) return imported(await window.pure.drop([...e.dataTransfer.files]))
  const row = e.target.closest('[data-track]'),
    from = dragging
  if (!row || !from || !!row.dataset.queue !== from.queue) return
  const value=dropTarget(from.queue?c.queue:visible,from,row,e)
  if(value<0)return
  if (from.queue) return rpc('move', { key: from.key, value })
  if (
    !page.list?.bound ||
    page.blocked ||
    filter ||
    batch ||
    page.importedOnly ||
    savingList ||
    savingOrder ||
    value < 0
  )
    return
  const start = visible.findIndex((t) => t.key === from.key)
  if (start < 0 || start === value) return
  const origin = page
  const before = c.songs
  const localOnly = page.list.source === 1 || !page.list.edit
  const localChange =
    localOnly &&
    visible[start].source === page.list.source &&
    visible
      .slice(Math.min(start, value), Math.max(start, value) + 1)
      .some((t) => t.source === page.list.source && t.key !== from.key)
  if (localChange && !cfg.orderAcknowledged) {
    if (
      !(await rpc('confirm', {
        text: '此排序仅保存在本机',
        detail: '可随时在设置 → 播放设置中恢复官方歌单顺序。仅提示一次。',
        action: '继续排序',
      }))
    )
      return
    if (origin !== page || before !== c.songs) return
    cfg.orderAcknowledged = true
    save()
  }
  savingOrder = true
  const updated = [...before]
  updated.splice(value, 0, ...updated.splice(start, 1))
  c.songs = updated
  renderRows()
  try {
    const res = origin.list.device ? await rpc('deviceEdit',{key:origin.list.key,from:'move',keys:before.map(t=>t.key),text:from.key,value}) : await rpc('reorder', {
      key: origin.list.key,
      keys: before.map((t) => t.key),
      from: from.key,
      value,
    })
    origin.localOrder = res.localOrder
    if (page === origin) {
      const header = $('.list-details')
      if (header) header.outerHTML = playlistHeader(page, updated)
      toast(res.cloud ? '已同步网易云歌单并核对顺序' : '已保存本机排序')
    }
  } catch (e) {
    if (origin === page) {
      c.songs = before
      renderRows()
      await go(snapshotPage(), false)
    }
    toast(e)
  } finally {
    savingOrder = false
  }
})
window.pure.on(
  guard(async (kind, data) => {
    if (kind === 'lyricPage') return acceptLyricPage(data)
    if (kind === 'state') {
      setState(data)
      if (page?.id === 'settings') {
        const box = $('[data-opt=exclusive]')
        if (box) box.checked = data.exclusive
        if ($('#outputText')) $('#outputText').textContent = data.output
        if (
          $('#outputDevices') &&
          !$('#outputDevices').disabled &&
          data.device != null &&
          $('#outputDevices').value !== data.device
        )
          outputDevices()
      }
    }
    if(kind==='libraryChanged'&&page?.id==='local'){
      if(batch)toast('曲库已更新，多选结束后可刷新')
      else if(data.addedCount>0)await go(snapshotPage(),false)
    }
    if(kind==='listenAccount' && page?.id==='settings')await renderMedia()
    if(kind==='comparisonClosed')closeComparison(data)
    if(kind==='freeListening')showFree(data)
    if(kind==='transfer'){
      transferLine(data)
      if(!data.busy){if(!data.automatic)toast(data.text);if(page?.id==='settings')void renderMedia().catch(toast)}
    }
    if(kind==='offlineChanged' && page?.id==='offline'&&!batch)await go(snapshotPage(),false)
    if (kind === 'recentChanged' && page?.id === 'recent' && !page.recentTab && !batch) {
      if (!c.songs.length) await go(page, false)
      else if ($('.recentTools small')) $('.recentTools small').textContent = '记录已更新，点击刷新'
    }
    if (kind === 'queue') {
      const sameQueue = c.queue.length === data.length && data.every((t,i) => {
        const q = c.queue[i]
        return t.key === q.key && t.name === q.name && t.artists === q.artists && t.cover === q.cover
      })
      c.queue = remember(data)
      if (c.drawer && !sameQueue) drawQueue()
      if (page?.id === 'queue') {
        c.songs = c.queue
        if (!sameQueue) {
          renderRows()
          if (batch) batchBar()
        }
        const label = $('.headline small')
        if (label) label.textContent = c.queue.length + ' 首'
      }
    }
    if (kind === 'loginExpired') {
      resetLists()
      c.likeSnapshots.add(1)
      for(const k of c.likes)if(k.startsWith('1-'))c.likes.delete(k)
      for(const k of c.likeChanges.keys())if(k.startsWith('1-'))c.likeChanges.delete(k)
      mark()
      setState(c.state)
      if (cfg.source === 1) {
        ++accountVersion
        c.profile = {logged:false,expired:true,badge:'请重新扫码'}
        c.mine = []
        sidebar()
      }
      toast('QQ 音乐登录已失效，请在设置中重新扫码')
    }
    if (kind === 'update') syncUpdates(data)
    if (kind === 'accountRestored') {
      resetLists()
      await profile()
      return
    }
    if (kind === 'recovered') {
      closeComparison()
      toast(data?'播放服务已恢复，正在续播':'播放服务已恢复，按播放键继续')
      resetLists()
      if (page && !batch) go(page,false).catch(toast)
      if(c.state.track)loadLyrics()
    }
    if (kind === 'activity') setActivity(data)
    if (kind === 'trimInactive') trimInactive()
    if(kind==='seekTarget')seekAcknowledged(data)
    if (kind === 'time') progress(data)
    if (kind === 'notice') toast(data)
    if (kind === 'command') await action(data)
    if (kind === 'imported') await imported(data)
    if (kind === 'display') {configure(data);updateBeat();resizeLyrics(true)}
    if (kind === 'fullscreen') {
      c.full = data
      resizeLyrics()
    }
    if (kind === 'captionPin') {
      if (c.runtime) c.runtime.pinCaptions = data
      const pin = $('[data-runtime=pinCaptions]')
      if (pin) pin.checked = data
    }
    if (kind === 'captionTool') {
      await captionTool(data)
      if (data.name !== 'browse' && page?.id === 'settings') {
        for (const key of ['captionStyle','captionSize','captionOpacity','clickThrough']) {
          const el = $('[data-opt=' + key + ']')
          if (!el) continue
          if (el.type === 'checkbox') el.checked = !!cfg[key]
          else {
            el.value = cfg[key]
            if (key === 'captionOpacity') el.previousElementSibling.textContent = cfg[key] + '%'
          }
        }
      }
    }
    if (kind === 'overlay') {
      c.desktop = data
      updateBeat()
      resizeLyrics()
    }
  }),
)
async function start() {
  $('.shirt').innerHTML = icon('Shirt', 17)
  $('.gear').innerHTML = icon('Settings', 16)
  $('#find').insertAdjacentHTML('beforeend', btn('search', 'Search', '', '搜索 ⌘F', '', 15))
  theme()
  const init = await rpc('ready',{backgroundSaver:cfg.backgroundSaver,deepSaver:cfg.deepSaver})
  configure(init)
  monitorFonts(cfg, resizeLyrics)
  for (const source of [0, 1]) await rpc('reporting', { source, flag: cfg['report' + source] === true })
  await rpc('smartSource', { flag: cfg.smartSource })
  syncUpdates(init.update)
  c.startup = init.startup
  c.buildLabel=init.update.current+'　Mac 修订 '+init.revision
  await rpc('captionOptions', captionOptions())
  await rpc('fade', { value: cfg.fade })
  if (cfg.shortcuts)
    await rpc('shortcuts', { flag: true, keys: cfg.hotkeys }).catch((e) => {
      cfg.shortcuts = false
      save()
      toast(e)
    })
  c.desktop = init.desktop
  setActivity(init.activity)
  c.likes = new Set(init.hearts)
  c.queue = remember(init.queue)
  setState(init.state)
  go({ id: 'home' }, false)
  if (!init.restoring) profile().catch(toast)
  const outcome = await rpc('updateReady')
  if (outcome)
    toast(outcome === 'updated' ? '已更新到 ' + init.update.current : '更新未完成，已恢复到上一版本')
  if (init.checkMode)
    modal(
      '<h2>登录并检查音源</h2><p>选择平台后，请在手机上确认扫码登录。</p><p>检查账号、歌单、每日推荐、歌词和静音解码。<br>不会修改收藏或歌单。</p><header>' +
        btn('verify:0', 'ScanLine', '网易云音乐') +
        btn('verify:1', 'ScanLine', 'QQ 音乐') +
        '</header>',
    )
}
start().catch(toast)

let hints,
  hintVersion = 0,
  hintTimer,
  nextSongs = []
const artistCard = (ar) =>
  `<button data-act="suggestArtist:${esc(ar.key)}">${art(ar.cover, 'avatar', ar.name)}<span><b>${esc(ar.name)}</b><small>歌手</small></span>${icon('ChevronRight', 13)}</button>`
function artistLinks(t) {
  if (t.artistList?.length > 1) {
    const list = t.artistList
    const names = list
      .slice(0, 2)
      .map((a, i) => btn('artist:' + t.key + '~' + i, '', a.name, a.name, 'text'))
      .join('<span>/</span>')
    const more =
      list.length > 2
        ? btn(
            'credits:' + t.key,
            '',
            '+' + (list.length - 2),
            '查看全部 ' + list.length + ' 位歌手',
            'credits',
          )
        : ''
    return `<div class="performers" title="${esc(t.artists)}">${names}${more}</div>`
  }
  return btn('artist:' + t.key, '', t.artists, t.artists, 'text')
}
function dismissHints() {
  ++hintVersion
  clearTimeout(hintTimer)
  $('#suggestions').hidden = true
}
function searchFor(text) {
  $('#query').blur()
  return go({ id: 'search', text, title: '搜索「' + text + '」' })
}
function suggest() {
  dismissHints()
  const text = $('#query').value.trim(),
    version = hintVersion
  if (!text || cfg.collapse) return
  hintTimer = setTimeout(async () => {
    const result = await api('suggest', { text }).catch(() => null)
    if (!result || version !== hintVersion || document.activeElement !== $('#query')) return
    hints = result
    remember(hints.songs)
    const box = $('#suggestions')
    box.innerHTML =
      (result.keywords || [])
        .slice(0, 4)
        .map((k) => btn('keyword', 'Search', k))
        .join('') +
      result.artists.slice(0, 2).map(artistCard).join('') +
      result.songs
        .map(
          (t) =>
            `<button data-act="suggestSong:${t.key}">${art(t.cover, 'tiny', t.name)}<span><b>${esc(t.name)}</b><small>${esc(t.artists)}</small></span></button>`,
        )
        .join('') +
      (result.songs.length ? btn('pickHints','ListChecks','多选歌曲','多选建议歌曲','muted',15) : '')
    box.hidden = !box.childElementCount
  }, 260)
}
$('#query').addEventListener('compositionend', suggest)
$('#query').addEventListener('focus', suggest)
function setCollected(state) {
  page.collected = !!state
  const el = $('[data-act=collect]')
  if (el) {
    el.innerHTML = icon(state ? 'Check' : 'Bookmark', 16) + (state ? '已收藏' : '收藏专辑')
    el.title = state ? '取消收藏专辑' : '收藏专辑'
    el.setAttribute('aria-label', el.title)
  }
}
async function loadStats(ticket) {
  const data = await api('stats').catch(() => null)
  if (ticket !== serial || !$('#stats')) return
  const duration = (s) => Math.floor((s || 0) / 60) + ' 分钟'
  const box = $('#stats')
  if (!data) {
    box.hidden = true
    return
  }
  box.innerHTML = cfg.source
    ? `<header><b>今日听歌　${duration(data.stat?.todaySeconds)}</b><em></em>音响力　${esc(data.stat?.levelName || data.stat?.level || '—')}</header>${data.friends?.length ? '<h3>好友听歌日榜</h3>' + data.friends.map((f) => `<header>${f.rank} ${art(f.avatarUrl, 'avatar')} ${esc(f.nickname)}<em></em>${duration(f.seconds)}</header>`).join('') : ''}`
    : `<header><b>累计听歌　${data.listenSongs} 首</b><em></em>等级　Lv.${data.level}</header>`
}
