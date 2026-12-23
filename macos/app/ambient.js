import { $, rpc } from './ui-kit.js'
import { profile, styleSkin } from './appearance.js'
import { renditions } from './cover-source.mjs'
const system = matchMedia('(prefers-color-scheme: dark)')
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const root = document.documentElement
const still = () =>
  reduced.matches ||
  document.hidden ||
  root.classList.contains('energySaver') ||
  ['idle', 'caption'].includes(root.dataset.render)
let lastTheme,
  current,
  preferences,
  generation = 0,
  signature
function isLight() {
  return root.dataset.theme === 'light' || (root.dataset.theme === 'system' && !system.matches)
}
export function applyTheme(cfg, track) {
  const style = cfg.palette
  const theme =
    style === 'adaptive' ? cfg.theme : ['Carbon', 'PureBlack', 'Dynamic'].includes(style) ? 'dark' : 'light'
  styleSkin(cfg)
  root.dataset.theme = theme
  root.dataset.palette = style
  root.dataset.background = cfg.backdrop
  root.dataset.glass = Number(cfg.glass)
  root.classList.toggle('flow', cfg.motion)
  document.body.classList.toggle('subtle', !+cfg.glass)
  if (lastTheme !== theme) {
    lastTheme = theme
    rpc('theme', { text: theme })
  }
  paintCover(track, cfg)
}
system.addEventListener('change', () => {
  if (preferences) paintCover(current, preferences)
})
// Only these selectors consume the non-inheriting properties in parity.css.
// A live rule also covers panels, previews and heroes inserted after a song
// change. Set individual values through CSSOM, never interpolate a URL into CSS.
const albumSheet = new CSSStyleSheet()
albumSheet.replaceSync(`
  :root, body, .hero, #queuePanel, #large .art, #aurora,
  #ambient, #ambient::before, #backdrop::after, .sampleSurface::after, #skinScene::after {}
  #backdrop::after, .sampleSurface::after, #ambient::before { --art: inherit; }
`)
document.adoptedStyleSheets = [...document.adoptedStyleSheets, albumSheet]
const palette = albumSheet.cssRules[0].style
// Set artwork on its three hosts. Editing a CSSStyleRule on a hot switch
// also invalidates unrelated text and controls. The non-inheriting custom
// property reaches just the pseudo-elements via the explicit inherit rule.
let coverSource = 'none'
const lastSurface = new WeakMap()
// Detach the compositor clocks while occluded. Keep only their phase,
// including the reverse half of each alternate animation.
const phases = new Map()
export function renderMode(mode) {
  const from = root.dataset.render
  if (from === mode) return
  const hosts = { home: ['#backdrop'], lyrics: ['#ambient', '#aurora'] }
  const drift = (id) =>
    $(id)
      .getAnimations()
      .find((a) => ['albumDrift', 'drift'].includes(a.animationName))
  for (const id of hosts[from] || []) {
    const animation = drift(id)
    if (animation?.currentTime != null)
      phases.set(id, animation.currentTime - animation.effect.getTiming().delay)
  }
  root.dataset.render = mode
  for (const id of hosts[mode] || []) {
    if (!phases.has(id)) continue
    if (id === '#backdrop') {
      // The home clock was detached while covered. Restart it at the saved
      // phase in CSS so closing the player does not force a second style pass.
      $(id).style.animationDelay = -phases.get(id) + 'ms'
    } else {
      // Reversals can still have both lyric layers attached and paused.
      const animation = drift(id)
      if (animation) animation.currentTime = phases.get(id)
    }
    phases.delete(id)
  }
}
let previousPalette
// Keep the image alive until its own outgoing layer has left the composite.
// A superseded fade, a hidden window and switching to a solid background
// must all release the same resources as a normal transition.
const imageURLs = new WeakMap()
function discard(layer) {
  const url = imageURLs.get(layer)
  if (url) {
    URL.revokeObjectURL(url)
    imageURLs.delete(layer)
  }
  layer.remove()
}
function blend(host, surface, duration, identity = surface) {
  if (lastSurface.get(host) === identity && host.childElementCount) return
  lastSurface.set(host, identity)
  if (!surface) {
    while (host.firstChild) discard(host.firstChild)
    return
  }
  const layer = document.createElement('div')
  layer.className = 'surface'
  let source = surface
  if (ArrayBuffer.isView(surface)) {
    source = URL.createObjectURL(new Blob([surface], { type: 'image/png' }))
    imageURLs.set(layer, source)
  }
  layer.style.backgroundImage = `url("${source}")`
  host.append(layer)
  if (still()) {
    while (layer.previousSibling) discard(layer.previousSibling)
    return
  }
  // A single incoming opaque surface fades over the current composite. Never
  // remove the outgoing surface on completion of a superseded transition.
  const animation = layer.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration,
    easing: 'cubic-bezier(.22,.61,.36,1)',
  })
  animation.onfinish = () => {
    if (host.lastChild === layer) while (layer.previousSibling) discard(layer.previousSibling)
  }
  while (host.children.length > 4) discard(host.firstChild)
}
// A hidden renderer may stop receiving animation frames. Finish pending work
// on hide as well so it can release decoded artwork and use the still path.
function nextPaint() {
  return new Promise((resolve) => {
    const done = () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', done)
      document.removeEventListener('activitychange', done)
      resolve()
    }
    const frame = requestAnimationFrame(done)
    document.addEventListener('visibilitychange', done)
    document.addEventListener('activitychange', done)
  })
}
export async function paintCover(track, cfg) {
  if (track?.key !== current?.key || track?.cover !== current?.cover) {
    // currentSrc may still be empty (or the 1× fallback) until load. Supply
    // the same two candidates as the large cover so changing screens never
    // needs a second request just to correct the backdrop resolution.
    const img = $('#large img')
    const source = img?.srcset && renditions(String(track?.cover).replace(/^http:/, 'https:'), 'cover')
    const url = (src) => 'url(' + JSON.stringify(src) + ')'
    coverSource = source
      ? `image-set(${url(source.src)} 1x, ${url(source.high)} 2x)`
      : img?.src ? url(img.src) : 'none'
    $('#ambient').style.setProperty('--art', coverSource)
    $('#backdrop').style.setProperty('--art', coverSource)
  }
  // A skin preview can open after the last change of track.
  $('.sampleSurface')?.style.setProperty('--art', coverSource)
  current = track
  preferences = cfg
  const light = isLight()
  const skin = profile(cfg)
  const effect = skin.LyricsBackdrop,
    lyricLight = skin.LyricsMode === 'Light'
  const key = JSON.stringify([track?.key, track?.cover, light, cfg.glass, cfg.palette, effect, lyricLight])
  if (signature === key) return
  signature = key
  const rev = ++generation
  const out = $('#backdrop'),
    scene = $('#ambient')
  const value = track?.cover
    ? await rpc('artwork', { key: track.key, light, effect, lyricLight, high: +cfg.glass === 2 }).catch(
        () => null,
      )
    : null
  if (rev !== generation) return
  if (track?.cover && root.dataset.render === 'lyrics' && !still()) {
    await nextPaint()
    if (rev !== generation) return
  }
  if (!value && track?.cover) signature = undefined
  const p = value?.palette
  // Cross-fade the old gradient on its own layer. Animating inherited custom
  // properties on :root invalidated the full library on every animation frame.
  const paletteKey = JSON.stringify([light, cfg.palette, p])
  // The steady lyric panel is opaque. Its own artwork still blends below,
  // but the hidden home gradient does not need a snapshot or a second fade.
  // Keep the home transition throughout both directions of panel travel.
  const covered = document.body.classList.contains('immersive') && !$('#immersive').classList.contains('moving')
  if (!covered && !still() && paletteKey !== previousPalette) {
    const previous = document.createElement('div')
    previous.className = 'surface'
    previous.style.background = getComputedStyle(document.body).background
    out.before(previous)
    const fade = previous.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 460, easing: 'ease-out' })
    fade.onfinish = fade.oncancel = () => previous.remove()
  }
  styleSkin(preferences, value)
  previousPalette = paletteKey
  root.classList.toggle('painted', !!p)
  out.dataset.track = p ? track.key : ''
  const colors = ['primary', 'secondary', 'accent', 'deepBase']
  for (const name of colors) {
    const c = p?.[name]
    if (!c) palette.removeProperty('--art-' + name)
    else palette.setProperty('--art-' + name, `rgb(${c.r} ${c.g} ${c.b})`)
  }
  if (p) {
    const tint = (c, factor, shift, min, max) =>
      'rgb(' +
      [c.r, c.g, c.b]
        .map((v, i) =>
          Math.max(
            min,
            Math.min(max + (i === 2 ? 4 : 0), Math.trunc(v * factor) + shift + (i === 2 ? 2 : 0)),
          ),
        )
        .join(' ') +
      ')'
    palette.setProperty('--shell-top', tint(p.primary, 0.36, 10, 12, 72))
    palette.setProperty('--shell-mid', tint(p.secondary, 0.22, 8, 10, 44))
  } else {
    palette.removeProperty('--shell-top')
    palette.removeProperty('--shell-mid')
  }
  const strong = +cfg.glass === 2
  out.style.opacity = !cfg.glass
    ? 0
    : cfg.palette === 'DynamicLight'
      ? strong
        ? 0.58
        : 0.38
      : light
        ? strong
          ? 0.62
          : 0.44
        : cfg.palette === 'Dynamic'
          ? strong
            ? 0.8
            : 0.6
          : strong
            ? 0.56
            : 0.38
  blend(out, value?.surface, skin.Transition)
  if (effect === 'Solid') blend(scene, null, skin.Transition)
  else if (effect === 'DominantBlur') blend(scene, value?.surface, skin.Transition)
  else blend(scene, value?.scene, skin.Transition, value?.sceneKey)
  const preview = document.querySelector('#skinScene')
  const mini = document.querySelector('.sampleSurface')
  if (mini) mini.style.backgroundImage = out.lastElementChild?.style.backgroundImage || 'none'
  if (preview) preview.style.backgroundImage = scene.lastElementChild?.style.backgroundImage || 'none'
}

// One static, monochrome sample per physical pixel, including scaled displays.
// No timers or canvas work while playing. Refresh only on display scale changes.
function grain() {
  const size = 128
  const tile = document.createElement('canvas')
  tile.width = tile.height = size
  const ctx = tile.getContext('2d')
  const pixels = ctx.createImageData(size, size)
  let seed = 2026
  for (let i = 0; i < pixels.data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    pixels.data.fill(seed >>> 24, i, i + 3)
    pixels.data[i + 3] = 255
  }
  ctx.putImageData(pixels, 0, 0)
  root.style.setProperty('--fine-grain', 'url(' + tile.toDataURL() + ')')
  function scale() {
    root.style.setProperty('--grain-size', size / devicePixelRatio + 'px')
    matchMedia('(resolution: ' + devicePixelRatio + 'dppx)').addEventListener('change', scale, {
      once: true,
    })
  }
  scale()
}
grain()
