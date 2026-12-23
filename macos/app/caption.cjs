const { ipcRenderer } = require('electron')
const byId = (id) => document.getElementById(id)
const tool = (name, value) => ipcRenderer.send('caption-tool', name, value)
const motion = matchMedia('(prefers-reduced-motion: no-preference)')
let lineIndex, revision, slide, slideFrame
function nearby(id, rows, start, active) {
  const list = byId(id)
  const nodes = rows.map((text, index) => {
    const distance = Math.abs(start + index - active)
    const el = document.createElement('div')
    el.className = 'neighbor'
    el.style.setProperty('--depth', [1, 0.5, 0.34, 0.22][distance] ?? 0.14)
    el.textContent = text
    return el
  })
  list.replaceChildren(...nodes)
}
function stopSlide() {
  if (slideFrame !== undefined) cancelAnimationFrame(slideFrame)
  slideFrame = undefined
  slide?.cancel()
  slide = null
}
function startSlide(node, frames, timing) {
  const animation = node.animate(frames, timing)
  slide = animation
  // A new transparent window can show the starting transform twice while
  // Chromium waits for the compositor's start time. Anchor a pending slide
  // to its first frame, preserving the full offset and the display's cadence.
  slideFrame = requestAnimationFrame((frame) => {
    slideFrame = undefined
    if (slide === animation && animation.pending && animation.playState === 'running')
      animation.startTime = frame
  })
}
motion.addEventListener('change', stopSlide)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopSlide()
})
ipcRenderer.on('line', (_, line) => {
  const panel = document.querySelector('main')
  const immersive = document.body.classList.contains('immersive')
  const next = line?.index ?? -1
  const delta = next - lineIndex
  const sameSong = line?.revision === revision
  const [text, ...extra] = (line?.text || '').split('\n')
  const translation = extra.join('\n')
  const changed = byId('text').textContent !== text || byId('translation').textContent !== translation
  const animate = !document.hidden && motion.matches && next >= 0
  // Read the old line's actual position before replacing it. This includes
  // wrapping, translation and any remaining distance from an interrupted scroll.
  let shift = 0
  if (animate && immersive && sameSong && Math.abs(delta) === 1) {
    const neighbor = delta > 0 ? byId('after').firstElementChild : byId('before').lastElementChild
    if (neighbor) {
      const row = neighbor.getBoundingClientRect()
      const area = byId('viewport').getBoundingClientRect()
      shift = row.top + row.height / 2 - (area.top + area.height / 2)
    }
  }
  if (!sameSong || delta || changed) stopSlide()
  byId('title').textContent = line?.title || ''
  byId('text').textContent = text
  byId('translation').textContent = translation
  const before = line?.before || []
  nearby('before', before, next - before.length, line?.active)
  nearby('after', line?.after || [], next + 1, line?.active)
  lineIndex = next
  revision = line?.revision
  if (!animate) return
  if (!immersive && changed) {
    startSlide(
      byId('text'),
      [
        { transform: 'translateY(8px)', opacity: 0.35 },
        { transform: 'none', opacity: 1 },
      ],
      { id: 'classic-line', duration: 200, easing: 'cubic-bezier(.333333,1,.666667,1)' },
    )
  } else if (Math.abs(shift) > 0.35) {
    // Windows closes 16% of the remaining gap on each tick. Express the
    // 120 Hz curve in elapsed time so a faster panel keeps the same tempo.
    const ticks = Math.max(1, Math.ceil(Math.log(0.35 / Math.abs(shift)) / Math.log(0.84)))
    const steps = Array.from({ length: ticks }, (_, i) => 1 - 0.84 ** i)
    const timing = line.browsing
      ? { duration: 130, easing: 'cubic-bezier(.18,.7,.28,1)' }
      : { duration: (ticks * 1000) / 120, easing: 'linear(' + steps.join(',') + ',1)' }
    startSlide(panel, [{ transform: 'translateY(' + shift + 'px)' }, { transform: 'none' }], {
      id: 'caption-scroll',
      ...timing,
    })
  }
})
let fontId, face
async function applyFont(id) {
  fontId = id
  let family = '-apple-system'
  if (id === 'source' || (id === 'auto' && devicePixelRatio < 1.5)) family = 'PTSource'
  if (id.startsWith('system:')) family = JSON.stringify(id.slice(7))
  if (/^[a-f0-9]{64}\.(ttf|otf|ttc)\?face=\d{1,3}$/.test(id)) {
    const next = await new FontFace('PTCaption', 'url("pure-art://custom/' + id + '")')
      .load()
      .catch(() => null)
    if (fontId !== id) return
    if (next) {
      if (face) document.fonts.delete(face)
      document.fonts.add((face = next))
      family = 'PTCaption'
    }
  }
  document.body.style.fontFamily = family + ', -apple-system, sans-serif'
}
function listenScale() {
  matchMedia('(resolution: ' + devicePixelRatio + 'dppx)').addEventListener(
    'change',
    () => {
      if (fontId) applyFont(fontId)
      listenScale()
    },
    { once: true },
  )
}
listenScale()
function toggle(id, value, title) {
  const b = byId(id)
  b.setAttribute('aria-pressed', String(!!value))
  b.title = title
  b.setAttribute('aria-label', title)
}
function showOpacity(value) {
  document.querySelector('main').style.opacity = value / 100
  document.querySelector('output').value = value + '%'
}
ipcRenderer.on('playState', (_, playing) => toggle('toggle', playing, playing ? '暂停' : '播放'))
ipcRenderer.on('appearance', (_, cfg) => {
  if (cfg.font !== fontId) applyFont(cfg.font || 'auto')
  if (!document.body.classList.contains(cfg.style)) stopSlide()
  document.body.classList.toggle('immersive', cfg.style === 'immersive')
  document.body.classList.toggle('classic', cfg.style === 'classic')
  document.body.classList.toggle('locked', !!cfg.clickThrough)
  document.body.style.fontSize = cfg.size + 'px'
  toggle('pin', cfg.pinned, cfg.pinned ? '取消置顶' : '置顶桌面歌词')
  toggle('translate', cfg.translate, cfg.translate ? '隐藏翻译' : '显示翻译')
  toggle('style', cfg.style === 'immersive', cfg.style === 'immersive' ? '改用经典双行' : '改用沉浸歌词')
  byId('opacity').value = cfg.opacity
  showOpacity(cfg.opacity)
})
// Keep window dragging native. Only the narrow edges take pointer capture.
// Send at most one size per frame and always flush the pointer-up position.
function resizeEdges() {
  for (const edge of ['n', 's', 'w', 'e', 'nw', 'ne', 'se', 'sw']) {
    const el = document.createElement('div')
    el.className = 'edge'
    el.dataset.edge = edge
    el.setAttribute('aria-hidden', 'true')
    el.title = '拖动调整桌面歌词大小'
    let drag
    el.onpointerdown = (e) => {
      if (e.button || !e.isPrimary || document.body.classList.contains('locked')) return
      e.preventDefault()
      el.setPointerCapture(e.pointerId)
      const style = document.body.classList.contains('immersive') ? 'immersive' : 'classic'
      drag = { id: e.pointerId, style, x: e.screenX, y: e.screenY, dx: 0, dy: 0 }
      tool('resize', { phase: 'start', style, edge })
    }
    const send = (phase) => {
      drag.frame = null
      const { style, dx, dy } = drag
      tool('resize', { phase, style, dx, dy })
    }
    el.onpointermove = (e) => {
      if (drag?.id !== e.pointerId) return
      drag.dx = e.screenX - drag.x
      drag.dy = e.screenY - drag.y
      drag.frame ??= requestAnimationFrame(() => send('move'))
    }
    el.onpointerup =
      el.onpointercancel =
      el.onlostpointercapture =
        (e) => {
          if (drag?.id !== e.pointerId) return
          if (e.type === 'pointerup') el.onpointermove(e)
          if (drag.frame != null) cancelAnimationFrame(drag.frame)
          send('end')
          drag = null
        }
    document.body.append(el)
  }
}
window.onload = () => {
  resizeEdges()
  for (const b of document.querySelectorAll('nav button')) {
    b.setAttribute('aria-label', b.title)
    b.onclick = () => tool(b.id)
  }
  const opacity = byId('opacity')
  opacity.oninput = () => showOpacity(+opacity.value)
  opacity.onchange = () => tool('opacity', +opacity.value)
  document.body.onmouseenter = () => document.body.classList.add('hover')
  document.body.onmouseleave = () => document.body.classList.remove('hover')
  let lastWheel = -Infinity
  window.addEventListener(
    'wheel',
    (e) => {
      if (document.body.classList.contains('locked') || !e.deltaY) return
      e.preventDefault()
      const now = performance.now()
      if (now - lastWheel < 75) return
      lastWheel = now
      if (e.metaKey || e.ctrlKey) tool(e.deltaY > 0 ? 'smaller' : 'larger')
      else if (document.body.classList.contains('immersive')) tool('browse', Math.sign(e.deltaY))
    },
    { passive: false },
  )
}
