import { showComments, closeComments, commentTab, commentVisibility } from './comments.js'
import { equalizer } from './tone.js'
import { WordClock } from './lyric-motion.js'
const wordClock = new WordClock()
import { $, $$, esc, btn, icon, art, time, rpc, toast, pop, modal } from './ui-kit.js'

import { TrackViewport } from './track-viewport.js'
import { LyricViewport, lineAt } from './lyric-viewport.js'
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
  songs: [],
  desktop: false,
  immersive: false,
  full: false,
  drawer: false,
  profile: {},
  mine: [],
  sourceNames: ['网易云音乐', 'QQ 音乐', '本地音乐'],
}
export const remember = (songs) => {
  for (const t of songs) {
    ctx.tracks.set(t.key, t)
    if (t.liked) ctx.likes.add(t.key)
  }
  return songs
}
export const isCurrent = (t) => ctx.state.track?.key === t.key
export function liked(k) {
  return ctx.likes.has(k)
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
export const qualities = [
  ['标准', '较高', '极高', '无损', 'Hi-Res', '高清臻音', '超清母带'],
  ['标准品质', '', 'HQ 高品质', 'SQ 无损', 'Hi-Res 品质', '臻品全景声', '臻品母带 2.0'],
]
export function qualityOptions(n) {
  return qualities[n]
    .map((v, i) =>
      v ? `<option value="${i}" ${ctx.state.preferences?.[n] === i ? 'selected' : ''}>${v}</option>` : '',
    )
    .join('')
}
let tick = 0,
  position = 0,
  duration = 0,
  active = -1,
  browsing = 0,
  lines = [],
  lastLine = '',
  dragging = '',
  lyricRevision = 0
let lyricSource = '',
  timed = false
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
const quality = (t) => {
  const n = t?.source ?? cfg.source
  const i = ctx.state.preferences?.[n] ?? 2
  const desired = n === 2 ? t.format : qualities[n][i]
  const label =
    n === 2 ? '原音' : ['标准', n ? 'HQ' : '较高', 'HQ', 'SQ', 'Hi-Res', n ? '全景' : '臻音', '母带'][i]
  const detail =
    n === 2 ? '本地音乐 · ' + desired : '所选 ' + desired + '　实际 ' + (ctx.state.quality || '等待播放')
  return n === 2
    ? btn('audioDetails', '', label, detail + ' · 输出详情', 'quality pill', 15)
    : btn('quality', '', label, detail, 'quality pill', 15)
}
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
    ctx.state.resolving ? 'LoaderCircle' : ctx.state.playing ? 'Pause' : 'Play',
    '',
    ctx.state.playing ? '暂停' : '播放',
    ctx.state.resolving ? 'spin' : '',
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
export function setState(s) {
  const toolsChanged = $('#toolsPane') && JSON.stringify(ctx.state?.tools) !== JSON.stringify(s.tools)
  ctx.state = s
  if (toolsChanged) playTools(s.tools)
  scheduleFrame()
  const t = s.track
  if (t) remember([t])
  if (!s.playing && document.body.classList.contains('playing')) clearBeat()
  wordClock.sync((s.position || 0) * 1000, s.playing, performance.now(), lastKey !== t?.key)
  position = s.position
  duration = s.duration
  tick = performance.now()
  if (lastKey !== t?.key || lastArt !== t?.cover) {
    lastArt = t?.cover
    lastKey = t?.key
    if (!t && ctx.immersive) immersive(false)
    if ($('dialog').open && $('#lyricMatch') && $('dialog').dataset.song !== t?.key) $('dialog').close()
    if (visible()) renderTrack(t)
    else deferredTrack = true
    if (commentsOpen) drawQueue()
    loadChorus(t)
    if (ctx.immersive) tools()
    loadLyrics()
    mark()
  }
  const sig = JSON.stringify([
    lastKey,
    lastArt,
    s.mode,
    s.playing,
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
     <div class="info"><span class="now">00:00</span><button data-act="lyrics"><b>${esc(t?.name || 'PureTune Ultra')}</b><small>${esc(t?.artists || '选择音乐开始播放')}</small></button><span class="end">00:00</span>${slider('progress', '播放进度')}</div>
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
  updateRanges()
}
export function mark() {
  for (const row of $$('[data-track]')) {
    row.classList.toggle('current', row.dataset.track === ctx.state.track?.key)
    row.querySelector('[data-act^="heart:"]')?.classList.toggle('loved', liked(row.dataset.track))
  }
}
function clock() {
  return Math.min(
    duration || Infinity,
    Math.max(0, position + (ctx.state.playing ? Math.min(1000, performance.now() - tick) / 1000 : 0)),
  )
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
function updateRanges() {
  const controls = ranges()
  const elapsed = clock()
  if (controls.duration !== duration) {
    controls.duration = duration
    updateChorus()
    for (const el of controls.end) el.textContent = time(duration)
  }
  if (dragging !== 'progress') {
    for (const r of controls.progress) {
      if (+r.max !== (duration || 1)) r.max = duration || 1
      range(r, elapsed)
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
  wordClock.sync(data.position * 1000, ctx.state.playing, performance.now())
  const predicted = clock()
  position =
    ctx.state.playing && Math.abs(predicted - data.position) < 0.09
      ? 0.75 * predicted + 0.25 * data.position
      : data.position
  scheduleFrame()
  ctx.state.position = data.position
  duration = data.duration
  tick = performance.now()
  if (visible()) updateRanges()
  if (ctx.immersive && visible() && !saving() && cfg.lyricMotion === 'immersive' && cfg.motion && cfg.pulse)
    $('#aurora').style.opacity = String(0.15 + Math.min(1, data.peak || 0) * 0.23)
  if (ctx.immersive && cfg.pulse && visible() && !saving())
    $('#large').style.setProperty('--pulse', 1 + data.peak * 0.042)
  if (ctx.immersive && cfg.visualizer && data.bands && visible() && !saving()) {
    bars.forEach((bar, i) => {
      bar.style.transform = `scaleY(${0.035 + 0.965 * data.bands[Math.floor(i / 2)]})`
    })
  }
  if ((ctx.desktop || activity.mini) && (!ctx.immersive || !visible() || ctx.focus)) follow(false)
}
document.addEventListener('input', (e) => {
  const r = e.target
  if (!r.matches('.volume,.progress')) return
  dragging = r.className
  range(r, r.value)
  if (dragging === 'progress') {
    if (ctx.immersive && cfg.lyricMotion === 'immersive' && lines.length) {
      if (browsing) endBrowse(false)
      const ms = +r.value * 1000 + 100 * (cfg.delay + (cfg.offset[ctx.state.track?.key] || 0))
      viewport.preview(lineAt(lines, ms), ms)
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
  if (r.className === 'progress' && browsing) endBrowse(false)
  rpc(r.className === 'volume' ? 'volume' : 'seek', { value: +r.value })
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
  $('#meta').innerHTML = t
    ? `<h2>${esc(t.name)}</h2>${btn('artist:' + t.key, '', t.artists)}${btn('album:' + t.key, '', t.album)}`
    : ''
  paintCover(t, cfg)
}
export function queue(open = !ctx.drawer || commentsOpen, comments = false) {
  commentsOpen = open && comments
  if (!commentsOpen) closeComments()
  if (ctx.focus && open) focusCover(false)
  if (ctx.immersive) wake()
  ctx.drawer = open
  document.body.classList.toggle('queued', open)
  if (open) drawQueue()
  else {
    queueView?.dispose()
    queueView = null
  }
  for (const bar of [$('#player'), $('#transport')]) {
    bar.querySelector('[data-act="queue"]')?.classList.toggle('on', open && !commentsOpen)
    bar.querySelector('[data-act="comments"]')?.classList.toggle('on', commentsOpen)
  }
}
let queueView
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
  const scroll = dest.querySelector('.qrows')?.scrollTop
  const row = (
    t,
  ) => `<div class="qrow ${isCurrent(t) ? 'current' : ''}" draggable="true" data-queue="${t.key}" data-track="${t.key}">
   <button data-act="playQ:${t.key}">${art(t.cover, 'tiny', t.name)}<span><b>${esc(t.name)}</b><small>${esc(t.artists)}</small></span></button>
   ${btn('soon:' + t.key, 'ListStart', '', '下一首播放', 'hover', 15)}${btn('remove:' + t.key, 'X', '', '从队列移除', 'hover', 16)}</div>`
  dest.innerHTML = `<header><strong>待播清单</strong><small>${ctx.queue.length}</small><em></em>${btn('comments', 'MessageCircle', '', '切换到评论')}${btn('locateQ', 'LocateFixed', '', '定位当前歌曲')}${btn('insert', 'Plus', '', '从当前页插歌')}${btn('clear', 'Trash2', '', '清空', '', 16)}${btn('queue', 'X', '', '关闭')}</header><div class="qrows">${ctx.queue.length ? '<div class="queue-window"></div>' : '<p class="empty">待播清单为空</p>'}</div>${ctx.immersive ? '' : `<header>${block()}<em></em>${quality(ctx.state.track)}</header>`}`
  if (!ctx.queue.length) return
  const scroller = dest.querySelector('.qrows')
  queueView = new TrackViewport(scroller.firstElementChild, scroller, ctx.queue, 54, row)
  if (scroll != null) {
    scroller.scrollTop = scroll
    queueView.paint()
  } else queueView.locate(ctx.queue.findIndex(isCurrent), false)
}
let restoreWindow = false,
  transition = 0
export function immersive(show = !ctx.immersive) {
  if (show === ctx.immersive) return
  if (show && !ctx.state.track) {
    toast('先选择一首歌')
    return
  }
  const epoch = ++transition
  const panel = $('#immersive')
  if (!show) {
    if (ctx.focus) focusCover(false)
    document.body.classList.remove('idle')
    clearTimeout(idleTimer)
  }
  ctx.immersive = show
  // Keep both layers painted while the compositor reverses a fade. Only
  // the active layer should participate in mouse and keyboard navigation.
  $('#shell').inert = show
  panel.inert = !show
  document.body.classList.toggle('immersive', show)
  if (ctx.drawer) drawQueue()
  if (show) {
    restoreWindow = !ctx.full
    wake()
    tools()
    follow(true)
    center()
    scheduleFrame()
  } else if (restoreWindow) {
    // Restore the native window after the homepage has become fully visible.
    // A reversal cancels this request, including under Reduce Motion.
    Promise.allSettled(panel.getAnimations().map((a) => a.finished)).then(() => {
      if (transition === epoch && !ctx.immersive) rpc('fullscreen', { flag: false }).catch(toast)
    })
  }
  updateBeat()
}
function tools() {
  $('#lyricTools').innerHTML =
    btn('lyrics', 'ChevronDown', '收起歌词') +
    btn('full', ctx.full ? 'Minimize' : 'Maximize', ctx.full ? '退出全屏' : '全屏') +
    btn('smaller', '', 'A−', '缩小歌词') +
    btn('bigger', '', 'A+', '放大歌词') +
    btn('playTools', 'Clock3', '', '播放工具 ⇧⌘T') +
    btn('sync', 'Clock3', '歌词校时', '歌词校时', 'pill') +
    btn('desktop', '', ctx.desktop ? '桌面歌词 · 开' : '桌面歌词 · 关', '桌面歌词', 'pill') +
    (ctx.desktop
      ? btn('lock', '', cfg.clickThrough ? '鼠标穿透 · 开' : '鼠标穿透 · 关', '鼠标穿透', 'pill')
      : '') +
    (ctx.state.track
      ? btn('match', 'Search', '匹配歌词', '当前歌词 · ' + (lyricSource || '暂无歌词'), 'pill')
      : '')
  $('#lingo').innerHTML =
    btn('translate', '', '译', '翻译', cfg.translate ? 'on' : '') +
    btn('roman', '', '音', '音译', cfg.roman ? 'on' : '')
}
export function currentLyrics() {
  return { source: lyricSource, available: !!lines.length }
}
export async function loadLyrics(args = {}) {
  const t = ctx.state.track,
    gen = ++lyricRevision
  const preserve = (args.to || args.text === 'reset') && lines.length
  if (!preserve) {
    lines = []
    active = -1
    lyricSource = '正在载入歌词'
    drawLines()
  }
  if (!t) {
    lyricSource = ''
    follow(false)
    return
  }
  try {
    const result = await rpc('lyrics', {
      key: t.key,
      source: cfg.source,
      flag: cfg.online,
      value: cfg.estimate ? 1 : 0,
      ...args,
    })
    if (gen !== lyricRevision) return
    lines = result.lines
    lyricSource = result.source
    timed = result.timed
    if (ctx.immersive) tools()
    if (args.to || args.text === 'reset') toast(lyricSource || '已重置歌词')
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
  }
  drawLines()
}
const glyphs = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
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
      html += `<span data-ms="${w.startMs}" data-dur="${w.durationMs}"${j + 1 < fragments.length ? ' data-more' : ''}>${esc(part)}</span>`
    }
    end = w.offset + w.length
  }
  return html + esc(l.text.slice(end))
}
const viewport = new LyricViewport(cfg, wordMarkup)
function drawLines() {
  active = -2
  clearTimeout(browsing)
  browsing = 0
  $('#rolling').classList.remove('browse')
  viewport.reset(
    lines,
    `<div class="empty">${lyricSource === '正在载入歌词' ? lyricSource : '暂无歌词'}${ctx.state.track && lyricSource !== '正在载入歌词' ? btn('match', 'Search', '匹配歌词') : ''}</div>`,
  )
  follow(true)
  scheduleFrame()
}
function center() {
  if (!browsing && ctx.immersive) viewport.center()
}
function follow(visual) {
  const s = ctx.state
  const ms = wordClock.read(performance.now()) + 100 * (cfg.delay + (cfg.offset[s.track?.key] || 0))
  const i = lineAt(lines, ms)
  if ((ctx.desktop || activity.mini) && !activity.suspended) {
    const l = lines[i],
      text = l
        ? l.text + (cfg.translate && l.translation ? '\n' + l.translation : '')
        : s.track?.name || 'PureTune Ultra'
    const captionKey = lyricRevision + '/' + i + '/' + cfg.translate + '/' + text
    if (captionKey !== lastLine) {
      lastLine = captionKey
      rpc('caption', {
        text,
        before: lines[i - 1]?.text || '',
        after: lines[i + 1]?.text || '',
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
  viewport.move(i, browsing)
  viewport.sweep(ms)
}
let activity = { visible: true, low: false, suspended: false }
const visible = () => activity.visible && !document.hidden
const saving = () => cfg.lyricMotion === 'light' || (cfg.energySaver && activity.low)
let previousFrame = 0,
  pendingFrame = null
function scheduleFrame() {
  if (!ctx.immersive || !visible() || ctx.focus || !lines.length) {
    if (pendingFrame !== null) cancelAnimationFrame(pendingFrame)
    pendingFrame = null
  } else if (pendingFrame === null) pendingFrame = requestAnimationFrame(frame)
}
function frame(now) {
  pendingFrame = null
  if (!ctx.immersive || !visible() || ctx.focus) return
  const cap = saving() ? 30 : cfg.fps
  if (!ctx.state.playing || !cap || now - previousFrame >= 1000 / cap - 0.8) {
    previousFrame = now
    follow(true)
  }
  if (ctx.state.playing) scheduleFrame()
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
  const key = ctx.state.track.key
  const row = (name, k, v) =>
    `<header>${name}${btn('offset:' + k + '/-1', 'ArrowLeft', '', '歌词快了')}${btn('offset:' + k + '/0', '', (v / 10).toFixed(1) + ' s', '归零')}${btn('offset:' + k + '/1', 'ArrowRight', '', '歌词慢了')}</header>`
  pop(
    $('[data-act="sync"]'),
    `<small>${esc(lyricSource)} · ${timed ? '逐字时间轴' : cfg.estimate ? '按行估算' : '逐行时间轴'}</small>${row('本曲', 'track', cfg.offset[key] || 0)}${row('全局', 'all', cfg.delay)}`,
  )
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
      if (t?.key === key) return s.playing ? true : rpc('toggle')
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
      return rpc('seek', { value: Math.max(0, Math.min(duration, clock() + Number(key))) })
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
        ['音源', t ? ctx.sourceNames[t.source] : '未播放'],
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
    case 'quality': {
      const n = t?.source ?? cfg.source
      return pop(
        el,
        '<small>实际播放 · ' +
          esc(s.quality || '等待播放') +
          '</small>' +
          qualities[n]
            .map((v, i) => (v ? btn('setQuality:' + i, s.preferences[n] === i ? 'Check' : '', v) : ''))
            .join('') +
          btn('audioDetails', 'AudioLines', '音频输出详情') +
          btn('equalizer', 'SlidersHorizontal', '均衡器'),
      )
    }
    case 'setQuality':
      return rpc('quality', { source: t?.source ?? cfg.source, value: +key })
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
      ctx.desktop = await rpc('desktop', { flag: !ctx.desktop })
      lastLine = ''
      tools()
      follow(false)
      return updateBeat()
    case 'jump':
      if (!lines[key] || !t) return
      endBrowse(+key === active)
      return rpc('seek', {
        value: Math.max(0, (lines[key].ms - 100 * (cfg.delay + (cfg.offset[t.key] || 0))) / 1000),
      })
    case 'sync':
      return syncMenu()
    case 'offset': {
      const [k, step] = key.split('/'),
        all = k === 'all'
      let v = +step ? Math.min(600, Math.max(-600, (all ? cfg.delay : cfg.offset[t.key] || 0) + +step)) : 0
      if (all) cfg.delay = v
      else cfg.offset[t.key] = v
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
  const opened = state.mini && !activity.mini
  activity = state
  if (opened) {
    lastLine = ''
    follow(false)
  }
  updateBeat()
}
export function updateBeat() {
  const shown = visible()
  if (shown && deferredTrack) {
    const t = ctx.state.track
    renderTrack(t)
    $('#player .mini').innerHTML = art(t?.cover, 'tiny', t?.name, false)
  }
  if (shown && deferredQueue && ctx.drawer) drawQueue()
  commentVisibility(shown)
  const captions = (ctx.desktop || activity.mini) && !activity.suspended
  const mode = shown ? (ctx.immersive ? 'lyrics' : 'home') : captions ? 'caption' : 'idle'
  const value = mode === 'lyrics' ? 25 : captions ? 100 : shown ? 200 : -1
  const flag = mode === 'lyrics' && !saving() && (cfg.pulse || cfg.visualizer)
  document.documentElement.dataset.lyricMotion = cfg.lyricMotion
  document.documentElement.classList.toggle('energySaver', !!saving())
  renderMode(mode)
  $('#spectrum').hidden = !cfg.visualizer || saving()
  if (!flag) clearBeat()
  if (!cfg.pulse) $('#aurora').style.removeProperty('opacity')
  scheduleFrame()
  const key = value + '/' + flag + '/' + cfg.backgroundSaver
  if (lastBudget === key) return
  lastBudget = key
  return rpc('spectrum', { flag, value, saver: cfg.backgroundSaver }).catch(() => {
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
    clickThrough: !!cfg.clickThrough,
    onMinimize: !!cfg.captionOnMinimize,
  }
}
export function focusCover(enabled) {
  ctx.focus = enabled
  scheduleFrame()
  document.body.classList.toggle('focus-cover', enabled)
  $('#rolling').inert = $('#lingo').inert = enabled
  $('#large').setAttribute('aria-pressed', String(enabled))
  if (!enabled && ctx.immersive) {
    follow(true)
    center()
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
  document.body.classList.remove('idle')
  if (!cfg.autoHide) return
  idleTimer = setTimeout(() => {
    if (!ctx.immersive || ctx.drawer || dragging || browsing || !$('#popup').hidden || $('dialog').open)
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
      rpc('seek', { value: chorus.start }).catch(toast)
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
