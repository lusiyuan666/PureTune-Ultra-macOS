import { $, rpc } from './ui-kit.js'
import { profile, styleSkin } from './appearance.js'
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
    const time = drift(id)?.currentTime
    if (time != null) phases.set(id, time)
  }
  root.dataset.render = mode
  for (const id of hosts[mode] || []) {
    if (!phases.has(id)) continue
    const animation = drift(id)
    if (animation) animation.currentTime = phases.get(id)
    phases.delete(id)
  }
}
let previousPalette
function blend(host, surface, duration) {
  if (lastSurface.get(host) === surface && host.childElementCount) return
  lastSurface.set(host, surface)
  if (!surface) {
    host.replaceChildren()
    return
  }
  const layer = document.createElement('div')
  layer.className = 'surface'
  layer.style.backgroundImage = `url("${surface}")`
  host.append(layer)
  if (still()) {
    host.replaceChildren(layer)
    return
  }
  // A single incoming opaque surface fades over the current composite. Never
  // remove the outgoing surface on completion of a superseded transition.
  const animation = layer.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration,
    easing: 'cubic-bezier(.22,.61,.36,1)',
  })
  animation.onfinish = () => {
    if (host.lastChild === layer) while (layer.previousSibling) layer.previousSibling.remove()
  }
  while (host.children.length > 4) host.firstChild.remove()
}
export async function paintCover(track, cfg) {
  if (track?.key !== current?.key || track?.cover !== current?.cover) {
    const cover = $('#large img')?.src
    root.style.setProperty('--art', cover ? 'url(' + JSON.stringify(cover) + ')' : 'none')
  }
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
  styleSkin(preferences, value)
  const p = value?.palette
  // Cross-fade the old gradient on its own layer. Animating inherited custom
  // properties on :root invalidated the full library on every animation frame.
  const paletteKey = JSON.stringify([light, cfg.palette, p])
  if (!still() && paletteKey !== previousPalette) {
    const previous = document.createElement('div')
    previous.className = 'surface'
    previous.style.background = getComputedStyle(document.body).background
    out.before(previous)
    const fade = previous.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 460, easing: 'ease-out' })
    fade.onfinish = fade.oncancel = () => previous.remove()
  }
  previousPalette = paletteKey
  root.classList.toggle('painted', !!p)
  out.dataset.track = p ? track.key : ''
  const colors = ['primary', 'secondary', 'accent', 'deepBase']
  for (const name of colors) {
    const c = p?.[name]
    if (!c) root.style.removeProperty('--art-' + name)
    else root.style.setProperty('--art-' + name, `rgb(${c.r} ${c.g} ${c.b})`)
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
    root.style.setProperty('--shell-top', tint(p.primary, 0.36, 10, 12, 72))
    root.style.setProperty('--shell-mid', tint(p.secondary, 0.22, 8, 10, 44))
  } else {
    root.style.removeProperty('--shell-top')
    root.style.removeProperty('--shell-mid')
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
  blend(
    scene,
    effect === 'Solid' ? null : effect === 'DominantBlur' ? value?.surface : value?.scene,
    skin.Transition,
  )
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
