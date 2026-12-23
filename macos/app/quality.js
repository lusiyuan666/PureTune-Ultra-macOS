import { listenButton } from './listen-details.js'
import { $, btn, esc, icon, rpc, toast } from './ui-kit.js'

// Numeric IDs are persisted across versions. QQ 4 used to mean Hi-Res and now falls under master.
export const qualities = [
  ['标准', '较高', '极高', '无损', 'HR 高解析无损', '高清臻音', '超清母带', '沉浸环绕声', '臻音全景'],
  ['标准品质', '', 'HQ 高品质', 'SQ 无损', '', '臻品全景声', '臻品母带', '', '', '臻品音质'],
]
const order = [
  [6, 5, 7, 8, 4, 3, 2, 1, 0],
  [6, 9, 5, 3, 2, 0],
]
const names = ['网易云音乐', 'QQ 音乐', '本地音乐']
const hints = [
  [
    '流畅省流',
    '适合移动网络',
    '高码率音源',
    'FLAC 无损音源',
    '独立高解析音源',
    '空间立体声',
    '黑胶母带音源',
    '环绕音效',
    '全景音效',
  ],
  [
    '流畅省流',
    '',
    '高码率 MP3 或 OGG',
    'FLAC 无损音源',
    '',
    '多声道音源 · 立体声输出',
    '未取得母带时依次尝试臻品音质、SQ',
    '',
    '',
    '独立双声道音源 · 无此档时尝试 SQ',
  ],
]
const preferred = (s, n) => (n === 1 && s.preferences?.[1] === 4 ? 6 : (s.preferences?.[n] ?? 2))
export function options(s, n) {
  return [...order[n]]
    .reverse()
    .map((i) => `<option value="${i}" ${preferred(s, n) === i ? 'selected' : ''}>${qualities[n][i]}</option>`)
    .join('')
}
function svg(part, id, w = 24) {
  return `<svg class="quality-art" data-symbol="${id}" width="${w}" height="22" viewBox="0 0 ${w} 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" aria-hidden="true">${part}</svg>`
}
function mark(n, i) {
  if (n === 2) return svg('<path d="M6 3h8l4 4v13H6zM14 3v5h4M9 14v2m3-5v7m3-5v3"/>', 'local')
  if (i === 6 && n === 1)
    return svg(
      '<rect x="1" y="1" width="22" height="22" rx="3" stroke="none" fill="#efbc51"/><g fill="#281e0b" stroke="none" font-family="Helvetica Neue, sans-serif" text-anchor="middle" font-weight="800"><text x="12" y="11.4" font-size="6.9">Hi-Res</text><text x="12" y="17.6" font-size="4.9" letter-spacing=".6">AUDIO</text></g>',
      'gold',
    )
  if (i === 6)
    return svg(
      '<circle cx="12" cy="12" r="10" fill="#1c1b21" stroke-width=".9"/><path d="M5 12a7 7 0 0 1 7-7m7 7a7 7 0 0 1-7 7" stroke-width="1.05" stroke="#eee"/><circle cx="12" cy="12" r="3.7" fill="#e74256" stroke="none"/><circle cx="12" cy="12" r="1.1" fill="#fff" stroke="none"/>',
      'vinyl',
    )
  if ([2, 3, 4].includes(i)) {
    const symbol = ['HQ', 'SQ', 'HR'][i - 2]
    return svg(
      `<path d="M2 11v3m3-8v12m3-10v8" stroke-width="1.85"/><text x="10.2" y="16.8" stroke="none" fill="currentColor" font-family="Helvetica Neue,sans-serif" font-weight="750" font-size="13.5" letter-spacing="-.7">${symbol}</text>`,
      symbol,
      32,
    )
  }
  if (i === 9) return svg('<path d="m3 10 4-6h10l4 6-9 10zm0 0h18M8 10l4-6 4 6-4 10z"/>', 'premium')
  if (i === 5)
    return svg(
      '<circle cx="12" cy="12" r="3.1"/><path d="M7 6a8 8 0 0 0 0 12M17 6a8 8 0 0 1 0 12M3.5 4a12 12 0 0 0 0 16m17-16a12 12 0 0 1 0 16"/>',
      'spatial',
    )
  if (i === 7)
    return svg(
      '<ellipse cx="12" cy="13" rx="10" ry="5"/><path d="M7 9a6 6 0 0 1 10 0m0 7a6 6 0 0 1-10 0M12 10v6"/>',
      'sky',
    )
  if (i === 8) return svg('<path d="M3 5a7 7 0 1 1 0 14zm18 0a7 7 0 1 0 0 14z"/>', 'panorama')
  if (i === 1) return svg('<path d="M4 11v3m4-7v11m4-15v18m4-14v11m4-7v3" stroke-width="2.5"/>', 'higher')
  if (i === 0) return svg('<path d="M5 10v5m5-9v12m5-10v9m5-7v4" stroke-width="2.7"/>', 'standard')
  return icon('SlidersHorizontal', 18)
}
function status(s, n) {
  const t = s.track,
    info = s.qualityInfo
  if (!t) return '选择歌曲后确认播放音质'
  if (n === 2) return '本地音乐 · ' + (t.format || '原文件音质')
  if (t.offlineOnly) return '离线缓存 · 标准音质，切换音质请从原歌单播放'
  if (info?.quality == null) return '实际音质待音源确认'
  const tier = qualities[info.source]?.[info.quality] || info.label
  return (info.cached ? '已缓存' : '实际播放') + ' · ' + names[info.source] + ' · ' + tier
}
let lastMark = ''
export function badge(s, fallback) {
  const t = s.track,
    n = t?.source ?? fallback,
    info = s.qualityInfo
  const fixed = n === 2 || t?.offlineOnly
  const confirmed = fixed || info?.quality != null
  const waiting = !confirmed && !!t && s.resolving
  let symbol
  if (confirmed) symbol = lastMark = mark(info?.source ?? n, t?.offlineOnly ? 0 : info?.quality)
  else if (waiting && lastMark) symbol = lastMark
  else {
    lastMark = ''
    const choice = preferred(s, n)
    symbol = mark(n, choice === 6 || choice === 4 ? null : choice)
  }
  const text =
    (fixed ? '' : names[n] + ' · 首选 ' + qualities[n][preferred(s, n)] + '\n') +
    status(s, n) +
    (info?.note ? '\n' + info.note : '') +
    (fixed ? '\n查看输出详情' : '\n点击切换音质')
  return btn(fixed ? 'audioDetails' : 'quality', '', '', text, 'quality pill').replace(
    '</button>',
    symbol + '</button>',
  )
}
const menu = $('#qualityMenu')
const motion = () => !matchMedia('(prefers-reduced-motion: reduce)').matches
const defaultHelp = '实际播放档位取决于账号权限和曲目音源'
let opened, animation
function layout() {
  if (!opened) return
  const anchor = $(opened.anchor)
  if (!anchor?.isConnected || !anchor.getClientRects().length) return closeQuality(true)
  const r = anchor.getBoundingClientRect()
  const above = r.top >= innerHeight - r.bottom
  const max = Math.max(155, (above ? r.top : innerHeight - r.bottom) - 24)
  menu.style.maxHeight = Math.round(max) + 'px'
  const width = menu.offsetWidth
  menu.style.top = Math.round(above ? r.top - menu.offsetHeight - 9 : r.bottom + 9) + 'px'
  menu.style.left =
    Math.round(Math.max(12, Math.min(innerWidth - width - 12, (r.left + r.right - width) / 2))) + 'px'
  menu.dataset.side = above ? 'above' : 'below'
  anchor.setAttribute('aria-expanded', 'true')
}
function reveal(show) {
  animation?.cancel()
  if (!motion()) {
    if (!show) menu.hidden = true
    return
  }
  const up = menu.dataset.side === 'above'
  const seed = {
    opacity: 0.12,
    clipPath: up ? 'inset(94% 43% 0 43% round 16px)' : 'inset(0 43% 94% 43% round 16px)',
    transform: 'translateY(' + (up ? 6 : -6) + 'px)',
  }
  const end = { opacity: 1, clipPath: 'inset(0% 0% 0% 0% round 17px)', transform: 'translateY(0)' }
  animation = menu.animate(show ? [seed, end] : [end, seed], {
    duration: show ? 245 : 166,
    easing: show ? 'cubic-bezier(.16,.84,.27,1)' : 'cubic-bezier(.5,0,.9,.42)',
  })
  animation.onfinish = () => {
    if (!opened) menu.hidden = true
  }
}
export function closeQuality(immediate = false) {
  if (!opened) return
  const anchor = $(opened.anchor)
  anchor?.setAttribute('aria-expanded', 'false')
  if (menu.contains(document.activeElement)) anchor?.focus({ preventScroll: true })
  opened = null
  menu.inert = true
  if (immediate) {
    animation?.cancel()
    menu.hidden = true
  } else reveal(false)
}
const authorized = (n, i, d) =>
  n === 1 ? i === 0 || (!!d.vip && (![6, 9, 5].includes(i) || !!d.superVip)) : i < 2 || !!d.vip
function paint() {
  const { ctx, n, detail: d } = opened,
    s = ctx.state,
    t = s.track,
    actual = s.qualityInfo,
    choice = preferred(s, n)
  const focused = menu.contains(document.activeElement) ? document.activeElement?.dataset?.act : null
  const oldTop = menu.querySelector('.quality-scroll')?.scrollTop || 0
  const source = actual?.source === n,
    retry = (i) =>
      t &&
      !t.cloud &&
      actual &&
      !s.resolving &&
      authorized(n, i, d) &&
      (i === 6 || (n === 1 && [5, 9].includes(i)) || (n === 0 && i === 4))
  const rows = order[n]
    .map((i) => {
      const now = source && actual.quality === i,
        selected = choice === i
      if (i === 4 && !(t && !t.cloud && (now || d.tiers?.[4]))) return ''
      const again = selected && !now && retry(i)
      const known = d.tiers?.[i],
        access = authorized(n, i, d)
      const tag = now
        ? '当前播放'
        : again
          ? '点击重试'
          : known === false
            ? '未见此档'
            : !access && d.vip !== undefined
              ? '需会员'
              : known
                ? '有音源'
                : '待确认'
      const help =
        now && d.format
          ? d.format + (n && i === 5 ? ' → 立体声' : '')
          : i === 4 && d.hiResSampleRate
            ? '独立音源 · ' + d.hiResSampleRate / 1000 + ' kHz'
            : hints[n][i]
      return `<button data-act="setQuality:${i}" data-help="${esc(help)}" role="menuitemradio" aria-checked="${selected}" aria-disabled="${!!(selected && !again)}"><i>${mark(n, i)}</i><span>${qualities[n][i]}</span><em></em><small class="${now ? 'actual' : ''}">${tag}</small><b></b></button>`
    })
    .join('')
  const note =
    actual?.note ||
    (actual?.quality == null
      ? ''
      : !source
        ? '原音源不可用，正在使用其他平台'
        : choice !== actual.quality
          ? '首选音质暂不可用，已按可用档位播放'
          : '')
  const lock =
    t && !t.cloud && !t.offlineOnly
      ? `<label>本曲只播放原音源<em></em><input role="switch" aria-label="本曲只播放原音源" type="checkbox" ${(d.locked ?? t.originalOnly) ? 'checked' : ''}></label>`
      : ''
  menu.innerHTML = `<header><strong>${names[n]} · 音质</strong><em></em>${listenButton(t, s.listenScope, opened.fallback, true)}${btn('audioDetails', 'AudioLines', '', '音频输出详情')}${btn('equalizer', 'SlidersHorizontal', '', '均衡器')}</header>
    <p>${esc(status(s, n))}${note ? '<br>' + esc(note) : ''}</p>${lock}
    <div class="quality-scroll" role="menu">${rows}</div>
    <small class="quality-help" aria-live="polite">${defaultHelp}</small>`
  const control = menu.querySelector('input')
  if (control)
    control.onchange = async () => {
      control.disabled = true
      try {
        const locked = await rpc('sourceLock', { key: t.key, flag: control.checked })
        d.locked = t.originalOnly = locked
        if (control.isConnected) control.checked = locked
      } catch (e) {
        control.checked = !control.checked
        toast(e)
      } finally {
        control.disabled = false
      }
    }
  menu.querySelector('.quality-scroll').scrollTop = oldTop
  if (focused) menu.querySelector('[data-act="' + focused + '"]')?.focus({ preventScroll: true })
  layout()
}
export function refreshQuality(s) {
  if (!opened) return
  if (opened.key !== s.track?.key || opened.immersive !== opened.ctx.immersive) return closeQuality(true)
  const next = JSON.stringify([s.preferences, s.qualityInfo, s.resolving, s.listenScope])
  if (next !== opened.signature) {
    opened.signature = next
    paint()
  } else if (!$(opened.anchor)?.hasAttribute('aria-expanded')) layout()
}
export async function qualityAction(op, key, el, ctx, fallback) {
  if (op === 'setQuality') {
    if (!opened || opened.key !== ctx.state.track?.key) return
    const request = { key: opened.key || '', source: opened.n, value: +key }
    closeQuality()
    if (el.getAttribute('aria-disabled') !== 'true') await rpc('quality', request)
    return
  }
  if (opened) return closeQuality()
  const t = ctx.state.track,
    n = t?.source ?? fallback
  if (n === 2 || t?.offlineOnly) return
  const anchor = '#' + el.closest('#transport,#drawer,#player').id + ' .quality'
  const item = (opened = { ctx, n, fallback, anchor, immersive: ctx.immersive, key: t?.key, detail: {} })
  menu.inert = false
  menu.hidden = false
  refreshQuality(ctx.state)
  reveal(true)
  menu.querySelector('[aria-checked=true]')?.focus({ preventScroll: true })
  if (!t) return
  const detail = await rpc('qualityDetails', { key: t.key }).catch(() => null)
  if (opened !== item || detail?.key !== t.key) return
  item.detail = detail
  paint()
}
function help(target) {
  const output = menu.querySelector('.quality-help')
  if (output) output.textContent = target?.closest?.('[data-help]')?.dataset.help || defaultHelp
}
menu.onmouseover = (e) => help(e.target)
menu.onfocusin = (e) => help(e.target)
menu.onmouseleave = () => help()
document.addEventListener(
  'pointerdown',
  (e) => {
    if (opened && !e.target.closest('#qualityMenu,.quality')) closeQuality()
  },
  true,
)
document.addEventListener(
  'keydown',
  (e) => {
    if (!opened) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopImmediatePropagation()
      return closeQuality()
    }
    if (e.target.closest('#qualityMenu') && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      e.stopImmediatePropagation()
      const all = [...menu.querySelectorAll('[role=menuitemradio]')]
      all[(all.indexOf(e.target) + (e.key === 'ArrowUp' ? -1 : 1) + all.length) % all.length]?.focus()
    }
  },
  true,
)
menu.addEventListener('click', (e) => {
  if (e.target.closest('[data-act=audioDetails],[data-act=equalizer],.listen-check')) closeQuality()
})
window.addEventListener('blur', () => closeQuality(true))
window.addEventListener('resize', layout)
