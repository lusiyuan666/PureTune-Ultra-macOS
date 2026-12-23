import { FramePacer, PlaybackClock, clockRunning } from './frame-cadence.mjs'
import icons from './generated/icons.js'
const $ = (s) => document.querySelector(s)
const call = window.compact.call
const glyph = (id, size = 16) =>
  '<svg aria-hidden="true" width="' +
  size +
  '" height="' +
  size +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">' +
  icons[id] +
  '</svg>'
const symbols = {
  close: 'X',
  layout: 'Monitor',
  pin: 'Pin',
  lyrics: 'Maximize',
  like: 'Heart',
  previous: 'SkipBack',
  next: 'SkipForward',
  device: 'Headphones',
  queue: 'ListMusic',
}
for (const el of document.querySelectorAll('[data-op]')) {
  const op = el.dataset.op
  el.setAttribute('aria-label', el.title)
  if (symbols[op]) el.innerHTML = glyph(symbols[op], ['next', 'previous', 'like'].includes(op) ? 19 : 15)
}
$('#cover').innerHTML = glyph('AudioLines', 25) + '<img hidden alt="">'
$('footer span').innerHTML = glyph('Volume2', 14)
const artwork = $('#cover img')
let state = {},
  drawer = '',
  rev = 0,
  timer
function time(seconds) {
  const s = Math.floor(seconds || 0)
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
}
const slider = $('#seek'), elapsed = $('time')
const playhead = new PlaybackClock(), pacing = new FramePacer()
let frame = null, cap = 0, screenHz = 0
let lastMotion = -Infinity
document.addEventListener('transitionrun', (event) => {
  if (event.propertyName !== 'opacity' || state.playing || document.hidden || (cap && cap <= 60)) return
  const now = performance.now()
  if (now - lastMotion < 60) return
  lastMotion = now
  call('motion').catch(() => {})
})
function paint(t) {
  if (slider.matches(':active')) return
  slider.value = t
  const stamp = time(t)
  if (elapsed.textContent !== stamp) elapsed.textContent = stamp
}
function schedule() {
  if (!clockRunning(state) || document.hidden) {
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
    pacing.reset()
  } else if (frame === null) frame = requestAnimationFrame(animate)
}
function animate(now) {
  frame = null
  if (clockRunning(state) && !document.hidden && pacing.due(now, cap, screenHz))
    paint(Math.min(state.duration || Infinity, playhead.read(performance.now())))
  schedule()
}
document.addEventListener('visibilitychange', schedule)
function caption(text) {
  $('#line').textContent = String(text || '').split('\n')[0]
}
window.compact.listen((kind, v) => {
  if (kind === 'hz') {
    screenHz = v
    pacing.reset()
    return
  }
  if (kind === 'cap') {
    cap = v
    return
  }
  if (kind === 'time') {
    const running = clockRunning(state)
    playhead.sync(v, running, performance.now())
    if (!running) paint(v)
    return
  }
  if (kind === 'caption') return caption(v)
  if (kind !== 'state') return
  if (v.layout !== state.layout || v.attached !== state.attached || !v.expanded) {
    drawer = ''
    $('#extra').hidden = true
  }
  document.body.dataset.layout = v.layout
  document.body.classList.toggle('pinned', !v.attached)
  $('strong').textContent = v.name || 'PureTune Ultra'
  $('small').textContent = v.artists || '选择一首歌开始播放'
  $('em').textContent = v.quality || ''
  if (v.thumb !== state.thumb) {
    artwork.hidden = !v.thumb
    if (v.thumb) artwork.src = 'data:image/jpeg;base64,' + v.thumb
    else artwork.removeAttribute('src')
  }
  document.body.style.setProperty('--tint', v.tint || '#4a5371')
  $('[data-op=like]').classList.toggle('on', v.liked)
  $('[data-op=like]').setAttribute('aria-pressed', String(v.liked))
  $('[data-op=toggle]').innerHTML = glyph(v.playing ? 'Pause' : 'Play', 22)
  $('[data-op=pin]').hidden = v.attached
  $('[data-op=pin]').classList.toggle('on', v.pinned)
  $('[data-op=pin]').setAttribute('aria-pressed', String(v.pinned))
  slider.max = v.duration || 1
  playhead.sync(v.position, clockRunning(v), performance.now(), state.key !== v.key)
  paint(v.position || 0)
  $('time:last-child').textContent = time(v.duration)
  if (!$('#volume').matches(':active')) $('#volume').value = v.volume || 0
  caption(v.line)
  state = v
  cap = v.cap || 0
  schedule()
})
function error(e) {
  const message = $('[role=status]')
  message.hidden = false
  message.textContent = String(e.message || e)
    .split('Error: ')
    .at(-1)
  clearTimeout(timer)
  timer = setTimeout(() => (message.hidden = true), 2500)
}
function button(op, key, name, on) {
  const b = document.createElement('button')
  b.dataset.op = op
  b.dataset.key = key
  b.textContent = name
  b.title = name
  if (on) b.className = 'selected'
  return b
}
async function expand(kind) {
  const seq = ++rev
  const extra = $('#extra')
  drawer = drawer === kind ? '' : kind
  extra.hidden = !drawer
  extra.textContent = drawer ? '正在加载…' : ''
  const result = await call('expand', drawer)
  if (seq !== rev || !drawer) return
  extra.replaceChildren()
  if (drawer === 'layout') {
    const row = document.createElement('div')
    row.className = 'styles'
    for (const [key, title] of Object.entries({ bar: '播放条', cover: '封面', verse: '歌词', panel: '标准' }))
      row.append(button('switch', key, title, !state.attached && state.layout === key))
    extra.append(row)
    if (state.attached) extra.append('选择样式，将播放器固定为独立小窗。')
    else {
      const label = document.createElement('label')
      label.textContent = '不透明度'
      const range = document.createElement('input')
      Object.assign(range, { type: 'range', min: 60, max: 100, value: state.opacity, id: 'opacity' })
      label.append(range)
      extra.append(label)
    }
  } else if (drawer === 'device') {
    extra.append(button('setOutput', '', '跟随系统', !result.selected))
    for (const item of result.devices)
      extra.append(button('setOutput', item.id, item.name, item.id === result.selected))
  } else {
    if (!result.length) extra.textContent = '还没有待播歌曲'
    let first = 0
    const populate = () => {
      const end = Math.min(first + 50, result.length)
      for (; first < end; first++) {
        const song = result[first]
        extra.append(button('select', song.key, song.name + ' · ' + song.artists, state.key === song.key))
      }
    }
    populate()
    extra.onscroll = () => {
      if (seq === rev && extra.scrollTop + extra.clientHeight > extra.scrollHeight - 35) populate()
    }
  }
}
document.addEventListener('click', (e) => {
  const target = e.target.closest('button')
  if (!target) return
  const { op, key } = target.dataset
  async function run() {
    if (['queue', 'device', 'layout'].includes(op)) return expand(op)
    if (op === 'switch') return call('layout', key)
    if (['setOutput', 'select'].includes(op)) {
      await call(op, key)
      return expand('')
    }
    await call(op)
  }
  run().catch(error)
})
document.addEventListener('input', (e) => {
  if (e.target.id === 'seek') $('time').textContent = time(e.target.value)
  else if (e.target.type === 'range') call(e.target.id, +e.target.value).catch(error)
})
$('#seek').onchange = () => call('seek', +$('#seek').value).catch(error)
document.onkeydown = (e) => {
  if (e.key === 'Escape') {
    if (drawer) expand('').catch(error)
    else call('close').catch(error)
  }
  if (e.key === ' ' && e.target === document.body) {
    e.preventDefault()
    call('toggle').catch(error)
  }
}
