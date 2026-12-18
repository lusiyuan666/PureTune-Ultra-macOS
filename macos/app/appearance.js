const root = document.documentElement
const dark = matchMedia('(prefers-color-scheme: dark)')
const glass = ['Off', 'Standard', 'High']
const hex = (c) =>
  c &&
  '#' +
    [c.r, c.g, c.b]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
export const classic = {
  LyricsMode: 'Dark',
  LyricsBackdrop: 'CinematicCover',
  LyricsHighlight: 'White',
  CustomLyricColor: '#73D9FF',
}
export const presets = {
  RosePaper: '雅致红白',
  Porcelain: '极简纯白',
  DynamicLight: '流光沉浸（白底）',
  Carbon: '石墨深灰',
  PureBlack: '纯粹极黑',
  Dynamic: '流光沉浸（黑底）',
}
export function preset(key) {
  return {
    Mode: ['Carbon', 'PureBlack', 'Dynamic'].includes(key) ? 'Dark' : 'Light',
    Graphite: key === 'Carbon',
    Accent: { Carbon: '#4F75FF', Porcelain: '#335EEA' }[key] || '#FA2D48',
    Background: key.startsWith('Dynamic') ? 'Flow' : 'Solid',
    Strength: 60,
    Saturation: 100,
    Motion: false,
    Speed: 100,
    Transition: 800,
    ImageBlur: 12,
    ImageBrightness: 100,
    Glass: 'Standard',
    Transparency: 65,
    Blur: 100,
    Rim: 100,
    Tint: 'Neutral',
    ...classic,
  }
}
export function independent(p) {
  const light =
    p.LyricsMode === 'Light' ||
    (p.LyricsMode === 'Follow' && (p.Mode === 'Light' || (p.Mode === 'System' && !dark.matches)))
  const ink =
    p.LyricsHighlight === 'Auto'
      ? light
        ? 'Black'
        : 'White'
      : p.LyricsHighlight === 'Accent'
        ? p.Accent
        : p.LyricsHighlight
  return {
    ...p,
    LyricsMode: light ? 'Light' : 'Dark',
    LyricsHighlight: ink,
    CustomLyricColor: ink.startsWith('#') ? ink : p.CustomLyricColor,
    LyricsBackdrop:
      p.LyricsBackdrop !== 'Follow'
        ? p.LyricsBackdrop
        : p.Background === 'Solid'
          ? 'Solid'
          : ['Diffuse', 'Flow'].includes(p.Background)
            ? 'DominantBlur'
            : 'CinematicCover',
  }
}
export function profile(cfg) {
  if (cfg.skin) return { ...cfg.skin }
  const p = preset(cfg.palette)
  if (cfg.palette === 'adaptive') {
    p.Mode = cfg.theme[0].toUpperCase() + cfg.theme.slice(1)
    p.Background = 'Diffuse'
  }
  return {
    ...p,
    Motion: cfg.motion,
    Glass: glass[+cfg.glass] || 'Standard',
    LyricsBackdrop:
      { color: 'DominantBlur', classic: 'Classic', solid: 'Solid', art: 'Artwork' }[cfg.backdrop] ||
      'CinematicCover',
  }
}
export function quickChange(cfg, k) {
  if (!cfg.skin) return
  const p = cfg.skin
  if (k === 'palette') {
    const { Mode, Graphite, Accent, Background } = profile({ ...cfg, skin: null })
    Object.assign(p, { Mode, Graphite, Accent, Background })
  }
  if (k === 'theme') p.Mode = cfg.theme[0].toUpperCase() + cfg.theme.slice(1)
  if (k === 'glass') p.Glass = glass[+cfg.glass]
  if (k === 'motion') p.Motion = cfg.motion
  if (k === 'backdrop')
    p.LyricsBackdrop = {
      classic: 'Classic',
      color: 'DominantBlur',
      cover: 'CinematicCover',
      art: 'Artwork',
      solid: 'Solid',
    }[cfg.backdrop]
}
export function asConfig(cfg, p, wallpaper) {
  return {
    ...cfg,
    skin: p,
    palette: 'adaptive',
    theme: p.Mode.toLowerCase(),
    glass: glass.indexOf(p.Glass),
    motion: p.Motion,
    backdrop: {
      Classic: 'classic',
      CinematicCover: 'cover',
      DominantBlur: 'color',
      Artwork: 'art',
      Solid: 'solid',
    }[p.LyricsBackdrop],
    wallpaper,
  }
}
function readableAccent(color, light) {
  const rgb = color
    .slice(1)
    .match(/../g)
    .map((v) => parseInt(v, 16))
  for (let n = 0; n < 20; n++) {
    const [r, g, b] = rgb.map((v) => (v <= 10 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
    if (light ? luma <= 0.235 : luma >= 0.28) break
    for (let i = 0; i < 3; i++) rgb[i] = Math.round(rgb[i] * 0.92 + (light ? 0 : 20.4))
  }
  return 'rgb(' + rgb.join(' ') + ')'
}
let sampled
export function styleSkin(cfg, artwork = sampled) {
  sampled = artwork
  const p = profile(cfg),
    light = p.LyricsMode === 'Light',
    homeLight = p.Mode === 'Light' || (p.Mode === 'System' && !dark.matches)
  const accent = readableAccent(
    p.Accent === 'Cover' ? hex(sampled?.dominant) || '#FA2D48' : p.Accent,
    homeLight,
  )
  const highlight =
    { White: '#FFFFFF', Black: '#000000', Cover: hex(sampled?.ink) || (light ? '#16161A' : '#FFFFFF') }[
      p.LyricsHighlight
    ] || p.LyricsHighlight
  const set = (k, v) => root.style.setProperty('--' + k, v)
  root.dataset.lyrics = p.LyricsBackdrop
  root.dataset.lyricMode = p.LyricsMode
  root.dataset.homeMode = homeLight ? 'Light' : p.Graphite ? 'Graphite' : 'Dark'
  root.dataset.effect = p.Background
  root.dataset.tint = p.Tint
  root.classList.toggle('custom-skin', !!cfg.skin)
  root.classList.toggle('has-wall', !!cfg.wallpaper)
  if (cfg.skin) set('accent', accent)
  else root.style.removeProperty('--accent')
  set('lyric-ink', highlight)
  set('lyric-text', light ? '#15151a' : '#ffffff')
  set(
    'ink-contrast',
    parseInt(highlight.slice(1, 3), 16) * 0.299 +
      parseInt(highlight.slice(3, 5), 16) * 0.587 +
      parseInt(highlight.slice(5), 16) * 0.114 >
      140
      ? '#0005'
      : '#fff6',
  )
  set('cover-ink', hex(sampled?.ink) || 'transparent')
  set('skin-accent', accent)
  set('skin-tint', p.Tint === 'Accent' ? accent : p.Tint === 'Cover' ? 'var(--art-primary)' : 'var(--panel)')
  set('skin-glass', 100 - p.Transparency + '%')
  set('skin-blur', p.Blur * (p.Glass === 'High' ? 0.34 : 0.22) + 'px')
  set('skin-rim', Math.round(p.Rim * 0.45) + '%')
  set('duration', p.Transition + 'ms')
  set('flow-time', 1800 / p.Speed + 's')
  set('strength', p.Strength * (homeLight ? 0.0065 : 0.008))
  set('saturation', p.Saturation + '%')
  set('image-blur', p.ImageBlur + 'px')
  set('brightness', p.ImageBrightness + '%')
  set(
    'wallpaper',
    /^[a-f0-9]{64}\.png$/.test(cfg.wallpaper) ? 'url("pure-art://custom/' + cfg.wallpaper + '")' : 'none',
  )
  const text = document.querySelector('#inkCode')
  if (text) text.textContent = highlight
}
const loaded = new Map()
export async function fontName(id, lyrics) {
  if (id === 'source' || (id === 'auto' && lyrics && devicePixelRatio < 1.5)) return 'PTSource'
  if (id?.startsWith('system:')) return JSON.stringify(id.slice(7))
  if (!/^[a-f0-9]{64}\.(ttf|otf|ttc)\?face=\d{1,3}$/.test(id)) return '-apple-system'
  if (!loaded.has(id)) {
    const name = 'PT' + id.slice(0, 20) + 'f' + id.split('=').pop()
    const face = new FontFace(name, 'url("pure-art://custom/' + id + '")')
    loaded.set(
      id,
      face.load().then((font) => {
        document.fonts.add(font)
        return name
      }),
    )
  }
  return loaded.get(id)
}
let revision = 0
export async function applyFonts(cfg, resize) {
  const ticket = ++revision
  const [ui, lyric] = await Promise.all([
    fontName(cfg.uiFont, false).catch(() => '-apple-system'),
    fontName(cfg.lyricFont, true).catch(() => '-apple-system'),
  ])
  if (ticket !== revision) return
  root.style.setProperty('--ui-font', ui)
  const follow = cfg.lyricFont === 'follow' || (cfg.lyricFont === 'auto' && devicePixelRatio >= 1.5)
  root.style.setProperty('--verse-font', follow ? ui : lyric)
  await document.fonts.load('700 31px ' + (follow ? ui : lyric)).catch(() => {})
  if (ticket === revision) resize(true)
}
export function monitorFonts(cfg, resize) {
  function reset() {
    applyFonts(cfg, resize)
    matchMedia('(resolution: ' + devicePixelRatio + 'dppx)').addEventListener('change', reset, { once: true })
  }
  reset()
}
