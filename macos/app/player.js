import {options,badge,qualityAction,refreshQuality,closeQuality} from './quality.js'
import { showComments, closeComments, commentTab, commentVisibility } from './comments.js'
import { equalizer } from './tone.js'
import { WordClock, cueTimes, lineAt } from './lyric-motion.js'
import { FramePacer, PlaybackClock, clockRunning, frameBudget } from './frame-cadence.mjs'
const wordClock = new WordClock()
const playbackClock = new PlaybackClock()
const pacer = new FramePacer()
import { $, $$, esc, btn, icon, art, time, rpc, toast, pop, modal } from './ui-kit.js'

import { TrackSelection } from './track-selection.mjs'
import { paintChecks, selectionRow, updateActions } from './batch-picker.js'
import { TrackViewport } from './track-viewport.js'
import { LyricViewport } from './lyric-viewport.js'
import { LyricPanel } from './lyric-panel.js'
import { decodeLyrics, hasWords, untimed, lyricStream } from './lyric-pages.mjs'
import { paintCover, renderMode } from './ambient.js'
const defaults = {
  smartSource: true,
  energySaver: true,
  backgroundSaver: true,
  lyricMotion: 'classic',
  report0: false,
  report1: false,
  uiFont: 'auto',
  lyricFont: 'auto',
  imports: [],
  savedSkins: [],
  palette: 'adaptive',
  motion: true,
  backdrop: 'cover',
  shortcuts: false,
  hotkeys: [
    'Control+Shift+Space',
    'Control+Shift+Left',
    'Control+Shift+Right',
    'Control+Shift+Up',
    'Control+Shift+Down',
  ],
  source: 0,
  captionStyle: 'immersive',
  captionSize: 24,
  captionOpacity: 92,
  clickThrough: false,
  captionOnMinimize: false,
  theme: 'system',
  glass: 1,
  section: 0,
  size: 100,
  blur: 100,
  estimate: true,
  songSweep: {},
  hiddenNav: [],
  translate: true,
  roman: false,
  online: false,
  pulse: true,
  blurEnabled: true,
  autoHide: true,
  hideLyrics: true,
  hideCover: true,
  fps: 0,
  visualizer: true,
  fade: 160,
  delay: 0,
  offset: {},
  collapse: false,
}
function preferences() {
  try {
    return JSON.parse(localStorage.getItem('preferences') || '{}')
  } catch {
    return {}
  }
}
export const cfg = { ...defaults, ...preferences() }
if(![0,1,2].includes(cfg.sweep))cfg.sweep=cfg.estimate===false?1:0
if(!cfg.songSweep||typeof cfg.songSweep!=='object')cfg.songSweep={}
if (cfg.palette === 'WarmSand') {
  cfg.palette = 'DynamicLight'
  save()
}
export function save() {
  localStorage.setItem('preferences', JSON.stringify(cfg))
}
export const ctx = {
  state: {},
  queue: [],
  tracks: new Map(),
  likes: new Set(),
  likeChanges: new Map(),
  likeSnapshots:new Set(),
  songs: [],
  desktop: false,
  immersive: false,
  full: false,
  drawer: false,
  focus: false,
  profile: {},
  mine: [],
  sourceNames: ['网易云音乐', 'QQ 音乐', '本地音乐'],
}
export const remember = (songs) => {
  for (const t of songs) {
    ctx.tracks.set(t.key, t)
    if (t.liked && !ctx.likeSnapshots.has(t.source) && !ctx.likeChanges.has(t.heartKey||t.key)) ctx.likes.add(t.heartKey||t.key)
  }
  return songs
}
export const isCurrent = (t) => ctx.state.track?.key === t.key
export function liked(k) {
  return ctx.likes.has(ctx.tracks.get(k)?.heartKey||k)
}
export function heart(t, cls = '') {
  return btn(
    'heart:' + t.key,
    'Heart',
    '',
    liked(t.key) ? '取消喜欢' : '我喜欢',
    cls + (liked(t.key) ? ' loved' : ''),
  )
}
export const qualityOptions=n=>options(ctx.state,n)
let duration = 0,
  active = -1,
  browsing = 0,
  lines = [],
  lastLine = '',
  dragging = '',
  lyricRevision = 0
let lyricSource = '',
  timed = false, rawLines=[],cues=[],warmup=0,warmIndex=-1
const sweepNames=['自动','仅真实逐字','纯逐行']
const lyricKey=()=>ctx.state.track?.key?.replace(/-offline$/,'')
const songMode=()=>cfg.songSweep[lyricKey()]??-1
const sweepMode=()=>songMode()===-1?cfg.sweep:songMode()
const shiftMs=()=>100*(cfg.delay+(cfg.offset[lyricKey()]||0))
function timingLabel(){
  return !lines.length?'暂无歌词':!lines.some(hasWords)?'逐行歌词':timed?'逐字高亮 · 原始时间':'逐字高亮 · 按行估算'
}
export function applySweep(){
  const mode=sweepMode()
  lines=mode===2 || mode===1&&!timed ? rawLines.map(untimed):rawLines
  cues=cueTimes(lines)
  drawLines()
  if(ctx.immersive)tools()
}
function sweepMenu(){
  const key=lyricKey()
  if(!key)return
  const list=['跟随全局 · '+sweepNames[cfg.sweep],...sweepNames]
  pop($('[data-act=sweep]'),'<small>'+esc(timingLabel())+'</small>'+
      list.map((label,i)=>btn('songSweep:'+(i-1),songMode()===i-1?'Check':'',label,label,songMode()===i-1?'chosen':'')).join(''))
  $('#popup').dataset.song=key
}
const slider = (kind, title, max = 1) =>
  `<input type="range" class="${kind}" aria-label="${title}" min="0" max="${max}" step="0.001">`
const block = () => {
  const s = ctx.state
  const state = s.exclusive ? (s.active ? '开' : s.playing ? '共享' : '待机') : '关'
  const markup = btn(
    'exclusive',
    'Headphones',
    '',
    '独占 · ' + state + '　' + s.output,
    'pill exclusive ' + (s.active ? 'owned' : ''),
    17,
  )
  return markup.replace('</button>', icon('LockKeyhole', 10) + '<span>独占 · ' + state + '</span></button>')
}
const quality=()=>badge(ctx.state,cfg.source)
const volume = (home = false) => {
  const speaker = ctx.state.volume ? 'Volume2' : 'VolumeX'
  const value = '<output class="level">' + Math.round(ctx.state.volume * 100) + '%</output>'
  return home
    ? btn('volumeCard', speaker, '', '调节音量，右键静音') +
        '<div id="levelCard" class="glass">' +
        value +
        slider('volume', '音量') +
        btn('mute', speaker, '', '静音', '', 15) +
        '</div>'
    : btn('mute', speaker, '', '静音') + slider('volume', '音量') + value
}
function volumeCard(visible) {
  const player = $('#player')
  player.classList.toggle('adjusting', visible)
  player.querySelector('[data-act=volumeCard]')?.setAttribute('aria-expanded', String(visible))
}
document.addEventListener(
  'pointerdown',
  (e) => {
    if (!e.target.closest('#player .volumeBox')) volumeCard(false)
  },
  true,
)
document.addEventListener(
  'keydown',
  (e) => {
    if ($('#player').classList.contains('adjusting')) {
      if (e.key === 'Tab') volumeCard(false)
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault()
        e.stopPropagation()
        playerAction(e.key === 'ArrowUp' ? 'louder' : 'quieter')
      }
    }
    if (e.key === 'Escape' && $('#player').classList.contains('adjusting')) {
      volumeCard(false)
      $('#player [data-act=volumeCard]')?.focus()
      e.stopPropagation()
    }
  },
  true,
)
window.addEventListener('blur', () => volumeCard(false))
const mode = () =>
  btn(
    'mode',
    ['Repeat', 'Repeat1', 'Shuffle'][ctx.state.mode],
    '',
    ['列表循环', '单曲循环', '随机播放'][ctx.state.mode],
  )
const controls = (large) =>
  btn('previous', 'Rewind', '', '上一首', '', large ? 23 : 16) +
  btn(
    'toggle',
    (ctx.state.resolving ? ctx.state.playWhenReady : ctx.state.playing) ? 'Pause' : 'Play',
    '',
    ctx.state.resolving ? (ctx.state.playWhenReady?'加载中 · 暂停':'加载中 · 继续') : ctx.state.playing ? '暂停' : '播放',
    ctx.state.resolving ? 'buffering' : '',
    large ? 29 : 20,
  ) +
  btn('next', 'FastForward', '', '下一首', '', large ? 23 : 16)
let commentsOpen = false
const commentButton = () => btn('comments', 'MessageCircle', '', '歌曲评论', commentsOpen ? 'on' : '', 19)
const queueButton = () =>
  btn('queue', 'ListMusic', '', '待播清单 ⌘L', ctx.drawer && !commentsOpen ? 'on' : '', 20)
let lastKey,
  lastArt,
  signature = ''
let barFrame = null
export function setState(s) {
  const toolsChanged = $('#toolsPane') && JSON.stringify(ctx.state?.tools) !== JSON.stringify(s.tools)
  ctx.state = s
  if (toolsChanged) playTools(s.tools)
  scheduleFrame()
  const t = s.track
  const changed = lastKey !== t?.key
  if (t) remember([t])
  if (!s.playing && barFrame === null && document.body.classList.contains('playing')) clearBeat()
  const running = clockRunning(s), now = performance.now()
  wordClock.sync((s.position || 0) * 1000, running, now, lastKey !== t?.key)
  playbackClock.sync(s.position, running, now, lastKey !== t?.key)
  duration = s.duration
  if (changed || lastArt !== t?.cover) {
    if(changed){
      dragging=''
      if(!$('#popup').hidden && $('#popup [data-act^="songSweep:"]'))$('#popup').hidden=true
    }
    lastArt = t?.cover
    lastKey = t?.key
    if (!t && ctx.immersive) immersive(false)
    if ($('dialog').open && $('#lyricMatch') && $('dialog').dataset.song !== t?.key) $('dialog').close()
    if (visible()) renderTrack(t)
    else deferredTrack = true
    if (commentsOpen) drawQueue()
    loadChorus(t)
    if (ctx.immersive) tools()
    if(changed)loadLyrics()
    mark()
  }
  // The decoder may report preparation, playback and confirmation within
  // one refresh. Apply the clocks, selection and lyrics above immediately.
  // Draw a transient loading bar only if it survives to the next frame.
  const preparing = changed && s.resolving
  if (
    (preparing || barFrame !== null) &&
    t?.source === 2 && (s.playing || s.playWhenReady) && !s.seekPending &&
    visible() && signature && !dragging
  ) {
    // Unlike play/skip, the favourite action carries a specific track key.
    if (changed) {
      const heart = $('#transport [data-act^="heart:"]')
      if (heart) heart.dataset.act = 'heart:' + t.key
    }
    if (barFrame === null) barFrame = requestAnimationFrame(flushBars)
    return
  }
  flushBars()
}
function flushBars() {
  if (barFrame !== null) {
    cancelAnimationFrame(barFrame)
    barFrame = null
    // A quick jump back to the previous key must restore its actions too.
    signature = ''
  }
  drawBars(ctx.state)
}
function drawBars(s) {
  const t = s.track
  const sig = JSON.stringify([
    lastKey,
    lastArt,
    s.mode,
    s.playing,
    s.qualityInfo,
    s.playWhenReady,
    s.quality,
    s.preferences,
    cfg.pulse,
    s.output,
    s.exclusive,
    s.active,
    s.resolving,
    !!s.volume,
    t && liked(t.key),
    ctx.drawer,
    commentsOpen,
  ])
  if (sig !== signature && !dragging) {
    signature = sig
    controlsCache = null
    $('#player').innerHTML = `<div class="controls">${mode()}${controls(false)}</div>
     <button class="mini" data-act="lyrics" title="沉浸歌词">${art(!deferredTrack && t?.cover, 'tiny', t?.name, false)}</button>
     <div class="info"><span class="now">00:00</span><button data-act="lyrics"><b title="${esc(t?.name)}">${esc(t?.name || 'PureTune Ultra')}</b><span aria-hidden="true"> — </span><small title="${esc(t?.artists)}">${esc(t?.artists || '选择音乐开始播放')}</small></button><span class="end">00:00</span>${slider('progress', '播放进度')}</div>
     ${quality(t)}<div class="volumeBox">${volume(true)}</div>${block()}${t ? btn('addCurrent', 'Plus', '', '喜欢或添加到歌单') : ''}${commentButton()}${queueButton()}`
    volumeCard($('#player').classList.contains('adjusting'))
    $('#transport').innerHTML =
      `${slider('progress', '播放进度')}<div class="detail"><span class="now"></span>${quality(t)}${commentButton()}${btn('pulse', 'AudioWaveform', '', cfg.pulse ? '关闭封面律动' : '开启封面律动', 'pill ' + (cfg.pulse ? 'on' : ''), 17)}<span class="end"></span></div>
   <div class="controls">${mode()}${queueButton()}<em></em>${controls(true)}<em></em>${block()}${t ? heart(t) : ''}</div>
   <div class="volumeBox">${volume()}</div>`
    const footer = ctx.drawer && !ctx.immersive && $('#drawer > header:last-child')
    if (footer) footer.innerHTML = block() + '<em></em>' + quality(t)
    document.body.classList.toggle('playing', s.playing)
  }
  if(sig===signature && !dragging)refreshQuality(s)
  updateRanges()
}
export function mark() {
  for (const row of $$('[data-track]')) {
    row.classList.toggle('current', row.dataset.track === ctx.state.track?.key)
    const heart=row.querySelector('[data-act^="heart:"]')
    if(heart){
      const on=liked(row.dataset.track)
      heart.classList.toggle('loved',on)
      heart.title=on?'取消喜欢':'我喜欢'
      heart.setAttribute('aria-label',heart.title)
    }
  }
}
function clock() {
  return Math.min(duration || Infinity, playbackClock.read(performance.now()))
}
let controlsCache
function ranges() {
  if (!controlsCache) {
    const select = (selector) =>
      [$('#player'), $('#transport')].flatMap((root) => [...root.querySelectorAll(selector)])
    controlsCache = {
      progress: select('.progress'),
      now: select('.now'),
      end: select('.end'),
      volume: select('.volume'),
    }
  }
  return controlsCache
}
function range(r, value) {
  r.value = value
  r.style.setProperty('--fill', (100 * Number(r.value)) / Number(r.max) + '%')
}
function updateRanges(animation = false) {
  const controls = ranges()
  const elapsed = clock()
  if (controls.duration !== duration) {
    controls.duration = duration
    updateChorus()
    for (const el of controls.end) el.textContent = time(duration)
  }
  if (dragging !== 'progress') {
    if (animation) {
      // The other set of controls belongs to the inert background layer.
      const r = controls.progress[ctx.immersive ? 1 : 0]
      if (r) range(r, elapsed)
    } else {
      for (const r of controls.progress) {
        if (+r.max !== (duration || 1)) r.max = duration || 1
        range(r, elapsed)
      }
    }
    if (controls.second !== Math.floor(elapsed)) {
      controls.second = Math.floor(elapsed)
      for (const r of controls.progress)
        r.setAttribute('aria-valuetext', time(elapsed) + ' / ' + time(duration))
      for (const el of controls.now) el.textContent = time(elapsed)
    }
  }
  if (dragging !== 'volume' && controls.level !== ctx.state.volume) {
    controls.level = ctx.state.volume
    for (const el of $$('.volumeBox .level')) el.textContent = Math.round(controls.level * 100) + '%'
    for (const r of controls.volume) {
      r.setAttribute('aria-valuetext', Math.round(controls.level * 100) + '%')
      range(r, controls.level)
    }
  }
}
export function progress(data) {
  if(data.key && data.key!==ctx.state.track?.key)return
  const now = performance.now()
  const running = clockRunning(ctx.state)
  wordClock.sync(data.position * 1000, running, now)
  playbackClock.sync(data.position, running, now)
  const resized = duration !== data.duration
  ctx.state.position = data.position
  duration = data.duration
  scheduleFrame()
  if (visible()) {
    if (resized || !running) updateRanges()
    if(!ctx.immersive && ctx.state.playing)warmLyrics()
  }
  const effects = ctx.immersive && visible() && !saving() && !panelMotion.flight && !panelMotion.queueFlight && !focusTimer
  if (effects && cfg.lyricMotion === 'immersive' && cfg.motion && cfg.pulse)
    $('#aurora').style.opacity = String(0.15 + Math.min(1, data.peak || 0) * 0.23)
  if (effects && cfg.pulse)
    $('#large').style.setProperty('--pulse', 1 + data.peak * 0.042)
  if (effects && cfg.visualizer && data.bands) {
    bars.forEach((bar, i) => {
      bar.style.transform = `scaleY(${0.035 + 0.965 * data.bands[Math.floor(i / 2)]})`
    })
  }
  if ((ctx.desktop && !activity.captionHidden || activity.mini) && (!ctx.immersive || !visible() || ctx.focus)) follow(false)
}
document.addEventListener('input', (e) => {
  const r = e.target
  if (!r.matches('.volume,.progress')) return
  dragging = r.className
  range(r, r.value)
  if (dragging === 'progress') {
    r.dataset.trackKey=ctx.state.track?.key||''
    if (ctx.immersive && cfg.lyricMotion === 'immersive' && lines.length) {
      if (browsing) endBrowse(false)
      const ms=+r.value*1000+shiftMs()
      const index=lineAt(lines,ms,cues)
      if(index!==viewport.active)viewport.seek(index)
      viewport.sweep(ms)
    }
    ranges().second = -1
    for (const el of ranges().now) el.textContent = time(r.value)
  } else {
    for (const el of $$('.volumeBox .level')) el.textContent = Math.round(r.value * 100) + '%'
    rpc('volume', { value: +r.value })
  }
})
document.addEventListener('change', (e) => {
  const r = e.target
  if (!r.matches('.volume,.progress')) return
  dragging = ''
  signature = ''
  if(r.className==='progress'){
    if(r.dataset.trackKey===ctx.state.track?.key)seekTo(+r.value).catch(toast)
  }else rpc('volume',{value:+r.value}).catch(toast)
})
window.addEventListener('pointerup', () =>
  setTimeout(() => {
    if (dragging) {
      if (dragging === 'progress' && cfg.lyricMotion === 'immersive') center()
      dragging = ''
      setState(ctx.state)
    }
  }, 50),
)
let deferredTrack = false,
  deferredQueue = false
export function trimInactive() {
  if (visible()) return
  cancelIdleCallback(warmup)
  warmup=0
  if(!ctx.immersive)viewport.release()
  // Keep current page actions (including hidden tabs), the full virtual
  // lists and the play queue. Discard references left by earlier pages.
  if (ctx.tracks.size > 400 && !$('dialog[open]')) {
    const keep = new Set([ctx.state.track?.key])
    for (const songs of [ctx.queue, ctx.songs]) for (const song of songs) keep.add(song.key)
    for (const node of $$('[data-act],[data-track]')) {
      if (node.dataset.track) keep.add(node.dataset.track)
      for (const key of node.dataset.act?.match(/[012]--?\d+/g) || []) keep.add(key)
    }
    for (const key of ctx.tracks.keys()) if (!keep.has(key)) ctx.tracks.delete(key)
  }
  for (const node of [$('#drawer'), $('#lyricQueue')]) {
    if (!ctx.drawer || node !== (ctx.immersive ? $('#lyricQueue') : $('#drawer'))) node.replaceChildren()
  }
}
function renderTrack(t) {
  deferredTrack = false
  $('#large').innerHTML = art(t?.cover, 'cover', t?.name, false)
  $('#queueTrack b').textContent = t?.name || ''
  $('#queueTrack small').textContent = t?.artists || ''
  $('#meta').innerHTML = t
    ? `<h2 title="${esc(t.name)}">${esc(t.name)}</h2>${btn('artist:' + t.key, '', t.artists)}${btn('album:' + t.key, '', t.album)}`
    : ''
  const painted = paintCover(t, cfg)
  if (t && (!panelMotion.prepared || (!panelMotion.colourPrepared && cfg.lyricMotion === 'immersive')))
    painted.then(() => preparePanel(t))
}
function highRefreshMotion() {
  const cap = frameLimit()
  return visible() && !saving() && ctx.hz >= 90 && (!cap || cap >= 90) && panelMotion.motion.matches
}
function preparePanel(track) {
  panelMotion.prepare(() => track.key === ctx.state.track?.key && !ctx.immersive && highRefreshMotion())
}
const closedQueueOffsets = new WeakMap()
export function queue(open = !ctx.drawer || commentsOpen, comments = false, animate = true) {
  // Read while the old list is still laid out. Measuring after reopening would
  // force layout of the entire previous range just before replacing it.
  if (queueView && (!open || comments)) {
    const {scroller} = queueView
    closedQueueOffsets.set(scroller.parentElement, scroller.scrollTop)
  }
  const changed = ctx.drawer !== open
  if (changed) requestMotion()
  const finished = ctx.immersive && changed ? panelMotion.queue(open, animate && visible()) : null
  if (ctx.drawer!==open || commentsOpen!==comments)closeQuality(true)
  if (!open || comments) queueBatch = null
  commentsOpen = open && comments
  if (!commentsOpen) closeComments()
  if (ctx.focus && open) focusCover(false)
  if (ctx.immersive) wake()
  ctx.drawer = open
  const inside = open && ctx.immersive
  $('#queuePanel').inert = !inside
  $('#meta').inert = inside
  $('#drawer').inert = !open || ctx.immersive
  document.body.classList.toggle('queued', open)
  if (open) drawQueue()
  else {
    queueView?.dispose()
    queueView = null
    if (changed) {
      // Release offscreen rows after the exit, preserving only the scroll
      // offset. A re-open or switch to comments has its own fresh DOM.
      const host = ctx.immersive ? $('#lyricQueue') : $('#drawer')
      const previous = host.firstElementChild
      const release = () => {
        if (previous && previous === host.firstElementChild && host.closest('[inert]')) host.replaceChildren()
      }
      if (finished) finished.then(release)
      else if (panelMotion.motion.matches && visible()) setTimeout(release, 390)
      else release()
    }
  }
  for (const bar of [$('#player'), $('#transport')]) {
    bar.querySelector('[data-act="queue"]')?.classList.toggle('on', open && !commentsOpen)
    bar.querySelector('[data-act="comments"]')?.classList.toggle('on', commentsOpen)
  }
}
let queueView
export let queueBatch = null
export function toggleQueueBatch() {
  if (!ctx.drawer || commentsOpen) return
  if (!queueBatch && !ctx.queue.length) return toast('待播清单为空')
  queueBatch = queueBatch ? null : new TrackSelection(ctx.queue)
  drawQueue()
}
export function checkQueue(key, shift) {
  if (!queueBatch) return
  if (key == null) queueBatch.toggleAll()
  else queueBatch.toggle(key, shift)
  const host = queueView?.scroller.parentElement
  if (host) {
    paintChecks(host, queueBatch)
    updateActions(host, queueBatch)
  }
}
export function drawQueue() {
  queueView?.dispose()
  queueView = null
  const dest = ctx.immersive ? $('#lyricQueue') : $('#drawer')
  if (commentsOpen) return showComments(dest, ctx.state.track, visible())
  if (!visible()) {
    deferredQueue = true
    return
  }
  deferredQueue = false
  const previous = dest.querySelector('.qrows')
  const scroll = closedQueueOffsets.get(dest) ?? previous?.scrollTop
  closedQueueOffsets.delete(dest)
  if (!ctx.queue.length) queueBatch = null
  queueBatch?.reconcile(ctx.queue)
  const row = (t) => queueBatch ? selectionRow(t, queueBatch, true) : `<div class="qrow ${isCurrent(t) ? 'current' : ''}" draggable="true" data-queue="${t.key}" data-track="${t.key}">
   <button data-act="playQ:${t.key}">${art(t.cover, 'tiny', t.name)}<span><b title="${esc(t.name)}">${esc(t.name)}</b><small title="${esc(t.artists)}">${esc(t.artists)}</small></span></button>
   ${heart(t,'qheart')}${btn('soon:' + t.key, 'ListStart', '', '下一首播放', 'hover', 15)}${btn('remove:' + t.key, 'X', '', '从队列移除', 'hover', 16)}</div>`
  const tools = queueBatch
    ? '<button data-act="queueAll" data-select-all></button><span role="status"></span><em></em>' + btn('queueBatch', 'Check', '完成')
    : '<strong>待播清单</strong><small>' + ctx.queue.length + '</small><em></em>' +
      btn('comments', 'MessageCircle', '', '切换到评论') +
      (ctx.queue.some(t=>t.source!==2&&!t.cloud&&!t.offlineOnly)?btn('cacheQueue','ArrowDownToLine','','缓存待播清单','',16):'') +
      btn('locateQ', 'LocateFixed', '', '定位当前歌曲') + btn('insert', 'Plus', '', '从当前页插歌') +
      btn('queueBatch', 'ListChecks', '', '多选待播歌曲', '', 16) +
      btn('clear', 'Trash2', '', '清空', '', 16) + btn('queue', 'X', '', '关闭')
  const footer = queueBatch
    ? '<footer class="batch-tools">' + btn('queuePlay', 'Play', '播放所选') + btn('queueTo','FolderPlus','添加到歌单') +
      btn('queueDrop','Trash2','移出待播','从待播清单移除，保留原歌单与文件') + '</footer>'
    : ctx.immersive ? '' : `<header>${block()}<em></em>${quality(ctx.state.track)}</header>`
  dest.innerHTML = `<header class="queue-heading">${tools}</header><div class="qrows">${ctx.queue.length ? '<div class="queue-window"></div>' : '<p class="empty">待播清单为空</p>'}</div>${footer}`
  if (queueBatch) updateActions(dest, queueBatch)
  if (!ctx.queue.length) return
  const scroller = dest.querySelector('.qrows')
  queueView = new TrackViewport(scroller.firstElementChild, scroller, ctx.queue, 54, row, {
    scroll,
    index: scroll == null ? ctx.queue.findIndex(isCurrent) : -1,
  })
}
const panelMotion = new LyricPanel($('#immersive'), $('#shell'))
export function showLibrary() {
  if (ctx.immersive) immersive(false)
  panelMotion.restoreLists()
}
let restoreWindow = false,
  transition = 0
export function immersive(show = !ctx.immersive) {
  if (show === ctx.immersive) return
  if (show && !ctx.state.track) {
    toast('先选择一首歌')
    return
  }
  requestMotion()
  const epoch = ++transition
  const from = panelMotion.snapshot(show)
  // A whole-panel exit supersedes the slower queue and cover transitions,
  // including a close that had already started in the other direction.
  if (ctx.drawer) queue(false, false, show)
  else if (!show && panelMotion.queueFlight) panelMotion.queue(false, false)
  if (!show) {
    endBrowse(false)
    if (ctx.focus || focusTimer) focusCover(false, false)
    viewport.pauseFollow()
    document.body.classList.remove('idle')
    clearTimeout(idleTimer)
  }
  closeQuality(true)
  ctx.immersive = show
  // Measure the rows while the home layer is still laid out. Changing inert
  // first would force a second layout on the click which opens the player.
  updateBeat()
  updateRanges()
  if (show) {
    cancelIdleCallback(warmup)
    warmup = 0
    follow(true, from.reversed ? 'reverse' : 'enter')
  }
  panelMotion.setActive(show, !show && highRefreshMotion())
  document.body.classList.toggle('immersive', show)
  if (show) {
    restoreWindow = !ctx.full
    wake()
    tools()
    if (!from.reversed && !saving() && visible()) {
      panelMotion.revealControls()
      viewport.reveal()
    }
  }
  const finished = panelMotion.move(show, from, visible())
  if (!show) {
    // Wait for the home layer before restoring the native window. An
    // interrupted close must not pop the user out of their current Space.
    finished.then(() => {
      if (transition !== epoch || ctx.immersive) return
      viewport.stop()
      if (restoreWindow) rpc('fullscreen', { flag: false }).catch(toast)
    })
  }
}
let toolbarHTML, languageHTML
function tools() {
  const toolbar =
    btn('lyrics', 'ChevronDown', '收起歌词') +
    btn('full', ctx.full ? 'Minimize' : 'Maximize', ctx.full ? '退出全屏' : '全屏') +
    btn('smaller', '', 'A−', '缩小歌词') +
    btn('bigger', '', 'A+', '放大歌词') +
    btn('playTools', 'Clock3', '', '播放工具 ⇧⌘T') +
    btn('sync', 'Clock3', '歌词校时', '歌词校时', 'pill') +
    btn('sweep','ChevronDown',['自动','逐字','逐行'][sweepMode()],(songMode()<0?'跟随全局 · ':'本曲 · ')+sweepNames[sweepMode()]+' · '+timingLabel(),'pill') +
    btn('desktop', '', ctx.desktop ? '桌面歌词 · 开' : '桌面歌词 · 关', '桌面歌词', 'pill') +
    (ctx.desktop
      ? btn('lock', '', cfg.clickThrough ? '鼠标穿透 · 开' : '鼠标穿透 · 关', '鼠标穿透', 'pill')
      : '') +
    (ctx.state.track
      ? btn('match', 'Search', '匹配歌词', '当前歌词 · ' + (lyricSource || '暂无歌词'), 'pill')
      : '')
  const language =
    btn('translate', '', '译', '翻译', cfg.translate ? 'on' : '') +
    btn('roman', '', '音', '音译', cfg.roman ? 'on' : '')
  if (toolbar !== toolbarHTML) {
    $('#lyricTools').innerHTML = toolbar
    toolbarHTML = toolbar
  }
  if (language !== languageHTML) {
    $('#lingo').innerHTML = language
    languageHTML = language
  }
}
export function currentLyrics() {
  return { source: lyricSource, timing:timingLabel(), available: !!lines.length }
}
let reading
export function acceptLyricPage({ token, index, page }) {
  if (token === lyricRevision) reading?.append(index, page)
}
export async function loadLyrics(args = {}) {
  reading?.cancel()
  reading = undefined
  const t = ctx.state.track,
    gen = ++lyricRevision
  const preserve = (args.to || args.text === 'reset') && lines.length
  if (!preserve) {
    rawLines=lines = []
    cues=[];timed=false
    active = -1
    lyricSource = '正在载入歌词'
    drawLines()
  }
  if (!t) {
    lyricSource = ''
    follow(false)
    return
  }
  const stream = (reading = lyricStream())
  try {
    const result = await rpc('lyrics', {
      key: t.key,
      source: cfg.source,
      flag: cfg.online,
      // One read keeps the provider's words, or fills gaps only for a fully untimed sheet.
      value: 1,
      compact: true,
      ...args,
      pageToken: gen,
    })
    if (gen !== lyricRevision) return
    const decoded = result.pageCount === undefined
      ? await decodeLyrics(result, () => gen === lyricRevision)
      : await stream.finish(result.pageCount)
    if (!decoded || gen !== lyricRevision) return
    rawLines = decoded
    lyricSource = result.source
    timed = result.originalTiming??result.timed
    if (args.to || args.text === 'reset') toast((lyricSource || '已重置歌词')+(shiftMs()?' · 已保留歌词校时，请核对当前进度':' · 如有偏差可打开歌词校时'))
  } catch (e) {
    if (gen !== lyricRevision) return
    if (args.to) {
      if (!preserve) {
        lyricSource = '暂无歌词'
        drawLines()
      }
      throw e
    }
    if (preserve) return toast(e)
    lyricSource = '无法获取歌词'
    if (ctx.immersive) toast(e)
  } finally {
    if (reading === stream) reading = undefined
  }
  applySweep()
}
const glyphs = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const colorGlyph = /[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\u20E3]/u
function wordMarkup(l) {
  let words = l.words
  if (!words.length) return esc(l.text)
  let end = 0,
    html = ''
  for (const w of words) {
    html += esc(l.text.slice(end, w.offset))
    const text = l.text.slice(w.offset, w.offset + w.length)
    const fragments = text.length > 8 ? [...glyphs.segment(text)].map((part) => part.segment) : [text]
    for (const [j, part] of fragments.entries()) {
      const more = j + 1 < fragments.length ? ' data-more' : ''
      const emoji = colorGlyph.test(part) ? ' data-emoji' : ''
      html += `<span data-ms="${w.startMs}" data-dur="${w.durationMs}"${more}${emoji}>${esc(part)}</span>`
    }
    end = w.offset + w.length
  }
  return html + esc(l.text.slice(end))
}
const viewport = new LyricViewport(cfg, wordMarkup)
function warmLyrics(){
  // Idle pre-layout must not replace the lines still fading over the home page.
  if(ctx.immersive || panelMotion.flight || !visible() || !lines.length || warmup || saving())return
  const next=Math.max(0,lineAt(lines,wordClock.read(performance.now())+shiftMs(),cues))
  if(warmIndex>=0 && Math.abs(next-warmIndex)<5 && viewport.nodes.has(next))return
  warmup=requestIdleCallback(()=>{
    warmup=0
    if(ctx.immersive || panelMotion.flight || !visible() || !lines.length || saving())return
    warmIndex=Math.max(0,lineAt(lines,wordClock.read(performance.now())+shiftMs(),cues))
    tools()
    viewport.place(warmIndex)
  },{timeout:850})
}
function drawLines() {
  cancelIdleCallback(warmup)
  warmup=0;warmIndex=-1
  active = -2
  clearTimeout(browsing)
  browsing = 0
  $('#rolling').classList.remove('browse')
  viewport.reset(
    lines,
    `<div class="empty">${lyricSource === '正在载入歌词' ? lyricSource : '暂无歌词'}${ctx.state.track && lyricSource !== '正在载入歌词' ? btn('match', 'Search', '匹配歌词') : ''}</div>`,
  )
  follow(true,'place')
  warmLyrics()
  scheduleFrame()
}
function center() {
  if (!browsing && ctx.immersive) viewport.center()
}
let captionBrowse, returnCaption
function clearBrowse() {
  clearTimeout(returnCaption)
  captionBrowse = null
}
export function captionStyle(style) {
  if (!['classic', 'immersive'].includes(style) || cfg.captionStyle === style) return
  clearBrowse()
  cfg[cfg.captionStyle + 'CaptionSize'] = cfg.captionSize
  cfg.captionStyle = style
  const size = cfg[style + 'CaptionSize']
  if (Number.isInteger(size) && size >= 14 && size <= 48) cfg.captionSize = size
}
export async function captionTool({name, value}) {
  if (name === 'browse') {
    if (!ctx.desktop || cfg.captionStyle !== 'immersive' || !lines.length) return
    const at = captionBrowse?.revision === lyricRevision
      ? captionBrowse.index
      : lineAt(lines, wordClock.read(performance.now()) + shiftMs(), cues)
    clearTimeout(returnCaption)
    captionBrowse = { index:Math.max(0,Math.min(lines.length - 1, at + value)), revision:lyricRevision }
    returnCaption = setTimeout(() => { clearBrowse(); follow(false) }, 3500)
    return follow(false)
  }
  if (name === 'lock' || name === 'translate') return playerAction(name)
  if (name === 'style') captionStyle(cfg.captionStyle === 'classic' ? 'immersive' : 'classic')
  else if (name === 'opacity') cfg.captionOpacity = value
  else if (name === 'larger' || name === 'smaller')
    cfg.captionSize = Math.max(14,Math.min(48,cfg.captionSize + (name === 'larger' ? 2 : -2)))
  else return
  save()
  await rpc('captionOptions', captionOptions())
  follow(false)
}
function follow(visual,mode) {
  const s = ctx.state
  const ms = wordClock.read(performance.now()) + shiftMs()
  const i = lineAt(lines, ms,cues)
  if ((ctx.desktop && !activity.captionHidden || activity.mini) && !activity.suspended) {
    if (captionBrowse && (!ctx.desktop || captionBrowse.revision !== lyricRevision)) clearBrowse()
    const j = captionBrowse?.index ?? i
    const textAt = (row) => row.text + (cfg.translate && row.translation ? '\n' + row.translation : '')
    const fallback = s.track?.name || 'PureTune Ultra'
    const text = lines[j] ? textAt(lines[j]) : fallback
    const neighbors = ctx.desktop && !activity.captionHidden && cfg.captionStyle === 'immersive'
    const captionKey = [lyricRevision, i, j, !!captionBrowse, cfg.translate, neighbors, text].join('/')
    if (captionKey !== lastLine) {
      lastLine = captionKey
      // Bound the caption window to a screenful on either side, even for
      // long transcripts. Browsing the overlay must not move the mini player.
      rpc('caption', {
        text,
        index: j,
        active: i,
        revision: lyricRevision,
        browsing: !!captionBrowse,
        current: !captionBrowse ? undefined : lines[i] ? textAt(lines[i]) : fallback,
        before: neighbors && j > 0 ? lines.slice(Math.max(0, j - 16), j).map(textAt) : [],
        after: neighbors ? lines.slice(j + 1, j + 17).map(textAt) : [],
        title: s.track?.name || '',
      })
    }
  }
  if (
    !visual ||
    !lines.length ||
    !ctx.immersive ||
    !visible() ||
    (dragging === 'progress' && cfg.lyricMotion === 'immersive')
  )
    return
  if (ctx.focus) return
  active = i
  viewport.move(i, browsing,mode)
  viewport.sweep(ms)
}
let activity = { visible: true, low: false, suspended: false }
const visible = () => activity.visible && !document.hidden
const saving = () => activity.budget?.game || cfg.lyricMotion === 'light' || (cfg.energySaver && activity.low)
let pendingFrame = null
const hasWordsOnScreen = () => ctx.immersive && !ctx.focus && lines.length > 0
const frameLimit = () => frameBudget(cfg.fps, activity.budget, saving())
let lastMotion = -Infinity
function requestMotion() {
  if (ctx.state.playing || !visible() || saving() || !panelMotion.motion.matches || ctx.hz <= 60) return
  const now = performance.now()
  const cap = frameLimit()
  if (now - lastMotion < 96 || (cap && cap <= 60)) return
  lastMotion = now
  rpc('motion').catch(() => {})
}
// Hover transitions and keyboard clicks do not begin with pointerdown.
// Request only on entry/exit of a control, never on every pointer move.
function hoverMotion(event) {
  if (ctx.state.playing) return
  const control = event.target.closest?.('button, .art, .tile, .row, input, [data-act]')
  if (control && !control.contains(event.relatedTarget)) requestMotion()
}
document.addEventListener('pointerover', hoverMotion)
document.addEventListener('pointerout', hoverMotion)
document.addEventListener('click', (event) => {
  if (!event.detail && event.target.closest?.('button, [data-act], input')) requestMotion()
}, true)
$('#shell').addEventListener('transitionrun', (event) => {
  if (event.target === event.currentTarget) requestMotion()
})
document.addEventListener('wheel', requestMotion, { passive: true })
document.addEventListener('pointerdown', (e) => {
  if (e.target.closest('[data-act],.rail,.navscroll,main,input[type=range]')) requestMotion()
}, true)
function scheduleFrame() {
  if (!visible() || (!clockRunning(ctx.state) && !hasWordsOnScreen())) {
    if (pendingFrame !== null) cancelAnimationFrame(pendingFrame)
    pendingFrame = null
    pacer.reset()
  } else if (pendingFrame === null) pendingFrame = requestAnimationFrame(frame)
}
function frame(now) {
  pendingFrame = null
  if (!visible()) return
  const running = clockRunning(ctx.state)
  if (!running || pacer.due(now, frameLimit(), ctx.hz)) {
    if (running && dragging !== 'progress' && !document.body.classList.contains('idle'))
      updateRanges(true)
    if (hasWordsOnScreen()) follow(true)
  }
  if (running) scheduleFrame()
}
const rolling = $('#rolling')
function endBrowse(recenter = true) {
  clearTimeout(browsing)
  browsing = 0
  rolling.classList.remove('browse')
  if (recenter) center()
}
function browse() {
  if (!browsing) viewport.interrupt()
  rolling.classList.add('browse')
  clearTimeout(browsing)
  browsing = press?.drag ? -1 : setTimeout(endBrowse, 3500)
}
rolling.addEventListener('wheel', browse, { passive: true })

let resizing, press
window.addEventListener('resize', () => {
  clearTimeout(resizing)
  resizing = setTimeout(() => {
    if (lines.length) drawLines()
  }, 130)
})
rolling.onpointerdown = (event) => {
  if (event.button !== 0) return
  press = { id: event.pointerId, y: event.clientY, top: rolling.scrollTop }
}
rolling.onpointermove = (event) => {
  if (!press || press.id !== event.pointerId) return
  const delta = press.y - event.clientY
  if (!press.drag && Math.abs(delta) < 5) return
  if (!press.drag) {
    rolling.setPointerCapture(press.id)
    if (!browsing) press.top = viewport.interrupt()
    press.drag = true
  }
  browse()
  rolling.scrollTop = press.top + delta
}
rolling.onpointercancel = rolling.onpointerup = () => {
  const dragged = press?.drag
  press = null
  if (dragged) browse()
}
function syncMenu() {
  const key = lyricKey()
  const row = (name, k, v) =>
    `<header>${name}${btn('offset:' + k + '/-1', 'ArrowLeft', '', '提前 0.1 秒')}${btn('offset:' + k + '/0', '', (-v / 10).toFixed(1) + ' s', '归零')}${btn('offset:' + k + '/1', 'ArrowRight', '', '推迟 0.1 秒')}</header>`
  pop(
    $('[data-act="sync"]'),
    `<small>${esc(lyricSource)} · ${timingLabel()} · 合计 ${(-shiftMs()/1000).toFixed(1)} 秒</small>${row('本曲', 'track', cfg.offset[key] || 0)}${row('全局', 'all', cfg.delay)}`,
  )
}
// A seek notification is emitted before State. The renderer follows the final
// target once, independent of any elapsed time spent opening audio or buffering.
export function seekAcknowledged({key,value,seekPending=false}) {
  if(!key || key!==ctx.state.track?.key || !Number.isFinite(value))return
  if(browsing)endBrowse(false)
  const now = performance.now()
  const running = ctx.state.playing && !seekPending
  playbackClock.sync(value, running, now, true)
  wordClock.sync(value*1000,running,now,true)
  updateRanges()
  follow(true,'seek')
}
function seekTo(value){
  const key=ctx.state.track?.key
  if(!key||!Number.isFinite(value))return Promise.resolve(false)
  return rpc('seek',{key,value:Math.max(0,value)})
}
let mute = 0.75
function playTools(status = ctx.state.tools || {}) {
  const minutes = $('#timerMinutes')?.value
  const { stopWhen, deadline, pointA, pointB } = status
  const stop =
    stopWhen === 'timer'
      ? new Date(deadline).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) + ' 暂停'
      : stopWhen === 'song'
        ? '本曲结束后暂停'
        : stopWhen === 'queue'
          ? '顺序播完队列后暂停'
          : '未启用'
  const stamp = (t) => (t == null ? '未设置' : time(t) + '.' + (Math.floor(t * 10) % 10))
  const item = (k, label) => btn('tool:' + k, '', label, label, 'glass')
  modal(
    '<section id="toolsPane"><h2>播放工具</h2><h3>睡眠定时</h3><p>' +
      esc(stop) +
      '</p><header>' +
      [15, 30, 45, 60].map((m) => item(m, m + ' 分钟')).join('') +
      '</header><header><input id="timerMinutes" aria-label="自定义分钟" type="number" required min="1" max="1440" value="20">' +
      item('custom', '分钟后暂停') +
      '</header><header>' +
      item('song', '播完本曲') +
      item('queue', '播完队列') +
      item('cancel', '取消定时') +
      '</header><h3>A-B 循环</h3><p>A　' +
      stamp(pointA) +
      '　　 B　' +
      stamp(pointB) +
      '</p><header>' +
      item('a', '标记 A') +
      item('b', '标记 B') +
      item('clear', '清除区间') +
      '</header><p>在播放中依次标记起点和终点。切歌时自动清除。曲终或队列定时与区间循环互斥。</p></section>',
  )
  if (minutes) $('#timerMinutes').value = minutes
}
export async function playerAction(op, key, el) {
  const s = ctx.state,
    t = s.track
  switch (op) {
    case 'toggle':
      if (!t) return toast('选择一首歌开始播放')
      return rpc(op)
    case 'previous':
    case 'next':
    case 'mode':
      return rpc(op)
    case 'playQ':
      if (t?.key === key) return (s.playing || s.resolving && s.playWhenReady) ? true : rpc('toggle')
      return rpc('select', { key })
    case 'exclusive': {
      if (ctx.settingOutput) return
      ctx.settingOutput = true
      try {
        await rpc('exclusive', { flag: !s.exclusive })
        const status = (await rpc('state')).state
        setState(status)
        if (status.exclusive && !status.active && !status.playing)
          toast('独占已启用，播放时申请设备，暂停时释放')
        else toast(status.output)
        return
      } finally {
        ctx.settingOutput = false
      }
    }
    case 'seek':
      return seekTo(Math.min(duration, clock() + Number(key)))
    case 'louder':
    case 'quieter':
      return rpc('volume', { value: Math.min(1, Math.max(0, s.volume + (op === 'louder' ? 0.02 : -0.02))) })
    case 'volumeCard':
      volumeCard(!$('#player').classList.contains('adjusting'))
      if ($('#player').classList.contains('adjusting')) $('#levelCard input').focus({ preventScroll: true })
      return
    case 'mute':
      if (s.volume) mute = s.volume
      return rpc('volume', { value: s.volume ? 0 : mute })
    case 'equalizer':
      return equalizer()
    case 'playTools':
      return playTools()
    case 'tool': {
      const numeric = Number(key)
      const args = numeric ? { text: 'timer', value: numeric * 60 } : { text: key, key: t?.key }
      if (key === 'custom') {
        const input = $('#timerMinutes')
        if (!input.reportValidity()) return
        args.text = 'timer'
        args.value = +input.value * 60
      }
      const status = await rpc('playTools', args)
      if ($('#toolsPane')) playTools(status)
      return
    }
    case 'audioDetails': {
      const key = t?.key
      const info = await rpc('audioDetails')
      if (ctx.state.track?.key !== key) return toast('歌曲已切换，请重新查看')
      const hz = (rate) => (rate ? Number((rate / 1000).toFixed(3)) + ' kHz' : '未启用')
      const items = [
        ['音源', t ? ctx.sourceNames[s.qualityInfo?.source??t.source] : '未播放'],
        ['实际播放',s.qualityInfo?.label || (t?.source===2?'本地原音':'等待确认')],
        [
          '解码格式',
          [
            info.format?.replace(/^Stream/, '') || t?.format,
            info.bits ? info.bits + ' bit' : '',
            info.channels ? info.channels + ' 声道' : '',
          ]
            .filter(Boolean)
            .join(' · ') || '未知',
        ],
        ['设备', info.device + ' · ' + info.transport],
        ['音源采样率', hz(info.source)],
        ['设备采样率', hz(info.rate)],
        ['输出模式', !info.rate ? '待机' : info.exclusive ? 'Core Audio 独占' : 'Core Audio 共享'],
        ['重采样', !info.source || !info.rate ? '待机' : info.source === info.rate ? '无需转换' : 'BASSmix'],
        [
          '自动匹配',
          info.matched
            ? '已调整设备，释放后恢复'
            : info.matchRate
              ? '已启用 · 仅在独占时生效'
              : info.canMatch
                ? '关闭'
                : '跟随系统',
        ],
        ['十段均衡器', info.tone?.enabled ? '开启' : '关闭'],
        ['音量均衡', info.tone?.level ? '开启' : '关闭'],
        ['软件音量', info.muted ? '已静音' : Math.round(info.volume * 100) + '%'],
      ]
      return modal(
        '<h2>音频输出详情</h2><p>' +
          esc(t?.name || '未播放') +
          '</p><dl class="signalInfo">' +
          items.map(([k, v]) => '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>').join('') +
          '</dl><p>采样率相同只表示无需重采样。位深由解码器报告，未验证逐位一致性。</p>',
      )
    }
    case 'quality':
    case 'setQuality':
      return qualityAction(op,key,el,ctx,cfg.source)
    case 'comments':
      return queue(!commentsOpen, true)
    case 'commentTab':
      return commentTab(key)
    case 'queue':
      return queue()
    case 'locateQ':
      return queueView?.locate(ctx.queue.findIndex(isCurrent))
    case 'clear':
      if (
        ctx.queue.length &&
        (await rpc('confirm', {
          text: '清空待播清单？',
          detail: '播放将停止，曲库和歌单保持不变。',
          action: '清空',
        }))
      )
        await rpc('clear')
      return
    case 'soon':
      await rpc('soon', { key })
      return toast('已设为下一首')
    case 'remove':
      return rpc('remove', { keys: [key] })
    case 'coverFocus':
      if (ctx.drawer) return queue(false)
      return focusCover(!ctx.focus)
    case 'lock':
      cfg.clickThrough = !cfg.clickThrough
      save()
      await rpc('captionOptions', captionOptions())
      tools()
      return
    case 'lyrics':
      return immersive()
    case 'full':
      return rpc('fullscreen')
    case 'pulse':
      cfg.pulse = !cfg.pulse
      save()
      $('#large').style.setProperty('--pulse', 1)
      signature = ''
      setState(s)
      return updateBeat()
    case 'desktop':
      clearBrowse()
      ctx.desktop = await rpc('desktop', { flag: !ctx.desktop })
      lastLine = ''
      tools()
      follow(false)
      return updateBeat()
    case 'jump':
      if (!lines[key] || !t) return
      return seekTo((lines[key].ms-shiftMs())/1000)
    case 'sweep': return sweepMenu()
    case 'songSweep':{
      const id=lyricKey()
      if(!id||id!==$('#popup').dataset.song)return
      if(+key===-1)delete cfg.songSweep[id]
      else if([0,1,2].includes(+key))cfg.songSweep[id]=+key
      save()
      return applySweep()
    }
    case 'sync':
      return syncMenu()
    case 'offset': {
      const [k, step] = key.split('/'),
        all = k === 'all'
      let v = +step ? Math.min(600, Math.max(-600, (all ? cfg.delay : cfg.offset[lyricKey()] || 0) - +step)) : 0
      if (all) cfg.delay = v
      else cfg.offset[lyricKey()] = v
      save()
      follow(true)
      return syncMenu()
    }
    case 'bigger':
    case 'smaller':
      cfg.size = Math.min(160, Math.max(70, cfg.size + (op === 'bigger' ? 10 : -10)))
      break
    case 'translate':
    case 'roman':
      cfg[op] = !cfg[op]
      if (op === 'translate') await rpc('captionOptions', captionOptions())
      break
    default:
      return
  }
  save()
  tools()
  drawLines()
}
export function resizeLyrics(updateText = false) {
  if (ctx.desktop) {
    lastLine = ''
    follow(false)
  }
  if (updateText) drawLines()
  if (!ctx.immersive) return
  tools()
  setTimeout(center, 400)
}

const bars = Array.from({ length: 48 }, () => $('#spectrum').appendChild(document.createElement('i')))
function clearBeat() {
  for (const b of bars) b.style.transform = 'scaleY(.035)'
  $('#large').style.setProperty('--pulse', 1)
  $('#aurora').style.removeProperty('opacity')
}
let lastBudget
export function setActivity(state) {
  const returning=!activity.visible && state.visible
  const opened = state.mini && !activity.mini || activity.captionHidden && !state.captionHidden
  if (activity.visible && !state.visible) {
    panelMotion.finish()
    viewport.cancelReveal()
  }
  activity = state
  ctx.visible=state.visible
  if(state.budget){
    cfg.backgroundSaver=state.budget.saver
    document.documentElement.dataset.performance=state.budget.game?'game':state.budget.fast&&state.visible?'fast':'balanced'
  }
  document.dispatchEvent(new Event('activitychange'))
  if(returning && !deferredTrack)paintCover(ctx.state.track,cfg)
  if(returning && ctx.immersive && !browsing)follow(true,'place')
  if (opened) {
    lastLine = ''
    follow(false)
  }
  updateBeat()
}
export function updateBeat() {
  const shown = visible()
  if (!shown && barFrame !== null) flushBars()
  if (shown && deferredTrack) {
    const t = ctx.state.track
    renderTrack(t)
    $('#player .mini').innerHTML = art(t?.cover, 'tiny', t?.name, false)
  }
  if (shown && deferredQueue && ctx.drawer) drawQueue()
  commentVisibility(shown)
  const captions = (ctx.desktop && !activity.captionHidden || activity.mini) && !activity.suspended
  const mode = shown ? (ctx.immersive ? 'lyrics' : 'home') : captions ? 'caption' : 'idle'
  const value = mode === 'lyrics' ? 25 : captions ? 100 : shown ? 200 : -1
  const flag = mode === 'lyrics' && !saving() && (cfg.pulse || cfg.visualizer)
  document.documentElement.dataset.lyricMotion = cfg.lyricMotion
  document.documentElement.classList.toggle('energySaver', !!saving())
  renderMode(mode)
  // The initial preparation waits for artwork. Switching motion modes can
  // introduce an additional colour layer without changing the current track.
  if (mode === 'home' && panelMotion.prepared && panelMotion.needsPreparation && ctx.state.track)
    preparePanel(ctx.state.track)
  $('#spectrum').hidden = !cfg.visualizer || saving()
  if (!flag) clearBeat()
  if (!cfg.pulse) $('#aurora').style.removeProperty('opacity')
  scheduleFrame()
  const cap = frameLimit()
  const key = value + '/' + flag + '/' + cfg.backgroundSaver + '/' + cap
  if (lastBudget === key) return
  lastBudget = key
  return rpc('spectrum', { flag, value, saver: cfg.backgroundSaver, cap }).catch(() => {
    if (lastBudget === key) lastBudget = undefined
  })
}
document.addEventListener('visibilitychange', updateBeat)
export function captionOptions() {
  return {
    font: cfg.lyricFont === 'follow' ? cfg.uiFont : cfg.lyricFont,
    style: cfg.captionStyle,
    size: cfg.captionSize,
    opacity: cfg.captionOpacity,
    translate: cfg.translate,
    clickThrough: !!cfg.clickThrough,
    onMinimize: !!cfg.captionOnMinimize,
  }
}
let focusTimer
export function focusCover(enabled, transition = true) {
  requestMotion()
  if (enabled) {
    viewport.cancelReveal()
    panelMotion.stopControls()
  }
  clearTimeout(focusTimer)
  const panel = $('#immersive')
  const animate = transition && panelMotion.motion.matches && visible() && !saving()
  panel.classList.toggle('focusing', animate)
  focusTimer = animate ? setTimeout(() => {
    panel.classList.remove('focusing')
    focusTimer = null
  }, enabled ? 460 : 440) : null
  ctx.focus = enabled
  scheduleFrame()
  document.body.classList.toggle('focus-cover', enabled)
  $('#rolling').inert = $('#lingo').inert = enabled
  $('#large').setAttribute('aria-pressed', String(enabled))
  if (!enabled && ctx.immersive) {
    follow(true, transition ? undefined : 'place')
    if (transition) center()
  }
  wake()
}
let idleTimer, lastPointer
function wake(event) {
  if (!ctx.immersive) return
  // Like the Windows player, ignore incidental motion below three pixels.
  if (event?.type === 'pointermove' && !event.buttons) {
    const { clientX: x, clientY: y } = event
    if (lastPointer && Math.abs(x - lastPointer.x) < 3 && Math.abs(y - lastPointer.y) < 3) return
    lastPointer = { x, y }
  } else lastPointer = null
  clearTimeout(idleTimer)
  if (document.body.classList.contains('idle')) {
    const transport = $('#transport')
    transport.style.setProperty('--controls-delay', +getComputedStyle(transport).opacity < 0.02 ? '90ms' : '0ms')
    document.body.classList.remove('idle')
    updateRanges()
  }
  if (!cfg.autoHide) return
  idleTimer = setTimeout(() => {
    if (!ctx.immersive || ctx.drawer || dragging || browsing || !$('#popup').hidden || !$('#qualityMenu').hidden || $('dialog').open)
      return
    if (
      (ctx.focus ? cfg.hideCover : cfg.hideLyrics) &&
      !document.activeElement?.matches(
        '#lyricTools :focus-visible,#transport :focus-visible,#meta button:last-child:focus-visible,#lingo :focus-visible',
      )
    )
      document.body.classList.add('idle')
  }, 3500)
}
for (const event of ['pointermove', 'pointerdown', 'wheel', 'keydown', 'pointerup'])
  document.addEventListener(event, wake, { passive: true })
$('#large').onkeydown = (e) => {
  if (e.key === 'Enter') $('#large').click()
}
let chorus,
  chorusGeneration = 0
async function loadChorus(t) {
  const rev = ++chorusGeneration
  chorus = null
  updateChorus()
  const marker = await rpc('chorus', { key: t?.source === 0 || t?.source === 1 ? t.key : '' }).catch(
    () => null,
  )
  if (rev === chorusGeneration && ctx.state.track?.key === t?.key && marker?.start > 1) {
    chorus = marker
    updateChorus()
  }
}
function updateChorus() {
  for (const r of ranges().progress) {
    const value = chorus && duration > chorus.start + 2 ? (100 * chorus.start) / duration + '%' : ''
    if (r.dataset.chorus === value) continue
    r.dataset.chorus = value
    r.style.setProperty('--chorus', value || '-20px')
    r.title = value ? '副歌 ' + time(chorus.start) + ' · ' + chorus.reason + ' · 点击标记跳转' : '播放进度'
  }
}
document.addEventListener(
  'pointerdown',
  (e) => {
    const r = e.target
    if (!r.matches?.('input.progress') || e.button !== 0 || !r.dataset.chorus || !chorus) return
    const box = r.getBoundingClientRect()
    const distance = Math.abs(e.clientX - box.left - (box.width * chorus.start) / duration)
    if (distance <= 6) {
      e.preventDefault()
      seekTo(chorus.start).catch(toast)
    }
  },
  true,
)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    updateRanges()
    updateChorus()
  }
})
document.addEventListener(
  'wheel',
  (e) => {
    if (!e.target.closest('.volumeBox')) return
    e.preventDefault()
    const volume = Math.min(1, Math.max(0, ctx.state.volume - 0.02 * Math.sign(e.deltaY)))
    rpc('volume', { value: volume })
    toast('音量 ' + Math.round(volume * 100) + '%')
  },
  { passive: false },
)
