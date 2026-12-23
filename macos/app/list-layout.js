import { $, btn, esc, art, pop } from './ui-kit.js'
import { cfg, save } from './player.js'
import { DragScrollClock } from './frame-cadence.mjs'

export function rowHeight() {
  return [46, 56, 66].includes(cfg.rowHeight) ? cfg.rowHeight : 56
}
export function columns() {
  const host = $('main')
  host.classList.toggle('shortRows', rowHeight() === 46)
  host.classList.toggle('hideAlbum', !!cfg.hideAlbum)
  host.classList.toggle('hideArtist', !!cfg.hideArtist)
}
export function showOptions(anchor) {
  pop(
    anchor,
    [
      ['紧凑', 46],
      ['标准', 56],
      ['宽松', 66],
    ]
      .map(([label, value]) => btn('rowStyle:' + value, rowHeight() === value ? 'Check' : '', label))
      .join('') +
      '<hr>' +
      btn('rowStyle:hideArtist', cfg.hideArtist ? '' : 'Check', '显示歌手') +
      btn('rowStyle:hideAlbum', cfg.hideAlbum ? '' : 'Check', '显示专辑'),
  )
}
export function rowStyle(key, paint) {
  const root = $('#rows')
  const offset = root.getBoundingClientRect().top - $('main').getBoundingClientRect().top
  const row = -offset / rowHeight()
  if (['hideAlbum', 'hideArtist'].includes(key)) cfg[key] = !cfg[key]
  else if ([46, 56, 66].includes(+key)) cfg.rowHeight = +key
  save()
  columns()
  paint()
  if (row > 0) $('main').scrollTop += row * rowHeight() + offset
}
export function summary(songs) {
  const sources = new Set()
  let ms = 0,
    unknown = false
  for (const t of songs) {
    if (t.durationMs > 0) ms += t.durationMs
    else unknown = true
    sources.add(t.source)
  }
  const min = Math.floor(ms / 60000)
  const duration = ms
    ? (unknown ? '至少 ' : '') +
      (min >= 60 ? Math.floor(min / 60) + ' 小时 ' : '') +
      (min % 60 ? (min % 60) + ' 分钟' : min < 60 ? Math.floor(ms / 1000) + ' 秒' : '')
    : ''
  return [duration, sources.size > 1 ? sources.size + ' 个来源' : '']
    .filter(Boolean)
    .map((s) => '<span>' + s + '</span>')
    .join('')
}
// A zero-height slot keeps all virtual row offsets unchanged when the heading folds.
export function folded(page, songs) {
  const cover = page.localAlbum?.cover || page.list?.cover || songs[0]?.cover
  return (
    '<div id="folded" inert><header class="glass">' +
    art(cover, 'tiny', page.title, false) +
    '<strong>' +
    esc(page.title) +
    '</strong><small>' +
    songs.length +
    ' 首</small><em></em>' +
    btn('foldPlay', 'Play', '播放全部') +
    btn('topRecord', 'ArrowLeft', '', '返回顶部') +
    '</header></div>'
  )
}
let watch
export function watchRecord(main,previous) {
  watch?.disconnect()
  const record = main.querySelector('.record'),
    fold = $('#folded')
  if (!record || !fold) return
  let img = record.querySelector('.listHead img')
  if(previous?.naturalWidth && img) {
    previous.classList.remove('underlay')
    if(previous.src===img.src){
      img.replaceWith(previous)
      img=previous
    }else if(!matchMedia('(prefers-reduced-motion: reduce)').matches){
      previous.classList.add('underlay')
      img.after(previous)
      const stale=setTimeout(()=>{if(previous.parentElement===img.parentElement)previous.remove()},2000)
      img.decode().then(()=>{
        if(!img.isConnected||!previous.isConnected||previous.parentElement!==img.parentElement)return
        clearTimeout(stale)
        previous.animate([{opacity:1},{opacity:0}],{duration:230,easing:'ease-out'})
          .finished.then(()=>{if(previous.parentElement===img.parentElement)previous.remove()},()=>{})
      },()=>{if(previous.parentElement===img.parentElement)previous.remove()})
    }
  }
  if (img) {
    const tint = () => {
      if (record.isConnected && img.naturalWidth)
        record.style.setProperty('--record-art', 'url(' + JSON.stringify(img.currentSrc||img.src) + ')')
    }
    if (img.complete) tint()
    img.onload=tint
  }
  watch = new IntersectionObserver(
    ([entry]) => {
      const show = !entry.isIntersecting && entry.boundingClientRect.bottom <= entry.rootBounds.top + 1
      fold.inert = !show
      fold.classList.toggle('show', show)
    },
    { root: main, rootMargin: '-48px 0px 0px' },
  )
  watch.observe(record)
}
const dragClock = new DragScrollClock()
let animation = 0,
  point,
  marked
export function stopDrag() {
  dragClock.reset()
  cancelAnimationFrame(animation)
  animation = 0
  point = null
  marked?.classList.remove('over', 'below')
  marked = null
}
function afterRow(y, rect, forward) {
  const diff = y - rect.top - rect.height / 2
  return Math.abs(diff) < 5 ? forward : diff > 0
}
export function dragMove(row, e, queue, start) {
  if (!row || !!row.dataset.queue !== queue) return stopDrag()
  const scroller = queue ? row.closest('.tracks-window').parentElement : $('main')
  const rect = row.getBoundingClientRect()
  const below = afterRow(e.clientY, rect, start < +row.getAttribute('aria-posinset'))
  if (marked !== row) {
    marked?.classList.remove('over', 'below')
    marked = row
    row.classList.add('over')
  }
  row.classList.toggle('below', below)
  point = { scroller, y: e.clientY, queue }
  if (!animation) animation = requestAnimationFrame(scrollDrag)
}
function scrollDrag(now) {
  animation = 0
  if (!point || !point.scroller.isConnected) return stopDrag()
  const { scroller, y, queue } = point
  const box = scroller.getBoundingClientRect()
  const edge = y > box.bottom - (queue ? 36 : 106) ? 1 : y < box.top + (queue ? 40 : 90) ? -1 : 0
  const distance = dragClock.distance(now, edge)
  if (edge) {
    const pos = scroller.scrollTop
    if (distance) scroller.scrollTop += distance
    if (!distance || pos !== scroller.scrollTop) animation = requestAnimationFrame(scrollDrag)
    else dragClock.reset()
  }
}
export function dropTarget(items, from, row, e) {
  const target = items.findIndex((t) => t.key === row.dataset.track)
  const start = items.findIndex((t) => t.key === from.key)
  if (target < 0 || start < 0 || target === start) return -1
  const rect = row.getBoundingClientRect()
  if (!e.clientY) return target
  return target + (afterRow(e.clientY, rect, start < target) ? 1 : 0) - (start < target ? 1 : 0)
}
