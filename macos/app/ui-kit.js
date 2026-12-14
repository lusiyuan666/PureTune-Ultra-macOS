import icons from './generated/icons.js'
export const $ = (s) => document.querySelector(s)
export const $$ = (s) => [...document.querySelectorAll(s)]
export const esc = (s) =>
  String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
export const icon = (name, size = 18) =>
  '<svg aria-hidden="true" width="' +
  size +
  '" height="' +
  size +
  '" viewBox="0 0 24 24" fill="' +
  (['Play', 'Pause', 'FastForward', 'Rewind'].includes(name) ? 'currentColor' : 'none') +
  '" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
  icons[name] +
  '</svg>'
export const btn = (act, i, label = '', title = label, cls = '', sz = 18) =>
  '<button class="' +
  cls +
  '" data-act="' +
  esc(act) +
  '" title="' +
  esc(title) +
  '" aria-label="' +
  esc(title) +
  '">' +
  (i ? icon(i, sz) : '') +
  esc(label) +
  '</button>'
export function art(url, cls = '', name = '', lazy = true) {
  const clean = String(url || '').replace(/^http:/, 'https:')
  const valid =
    /^https:\/\/(?:[\w-]+\.)*(?:126\.net|163\.com|qq\.com|gtimg\.(?:cn|com)|qpic\.cn|qlogo\.cn)\//i.test(
      clean,
    ) || /^pure-art:\/\/cover\/2-\d+$/.test(clean)
  return (
    '<span class="art ' +
    cls +
    '" style="--h:' +
    (((name.codePointAt(0) || 16) * 61) % 360) +
    '">' +
    icon('Music2', 24) +
    (valid
      ? '<img decoding="async" ' +
        (lazy ? 'loading="lazy"' : '') +
        ' alt="" draggable="false" src="' +
        esc(clean) +
        '">'
      : '') +
    '</span>'
  )
}
export const time = (t) => {
  t = Math.floor(Number(t) || 0)
  return [Math.floor(t / 60), t % 60].map((v) => String(v).padStart(2, '0')).join(':')
}
export const rpc = (op, args) => window.pure.invoke(op, args)
export function toast(message) {
  const t = $('#toast')
  t.innerText = String(message?.message || message).replace(/^Error invoking remote method .*?Error: /, '')
  t.classList.add('show')
  clearTimeout(toast.timer)
  toast.timer = setTimeout(() => t.classList.remove('show'), 3200)
}
export function guard(fn) {
  return (...args) => {
    try {
      return Promise.resolve(fn(...args)).catch(toast)
    } catch (error) {
      toast(error)
    }
  }
}
export function pop(anchor, html) {
  const p = $('#popup')
  p.innerHTML = html
  p.hidden = false
  const rect = anchor.getBoundingClientRect?.() || {
    left: anchor.clientX,
    top: anchor.clientY,
    bottom: anchor.clientY,
  }
  p.style.left = Math.max(10, Math.min(innerWidth - p.offsetWidth - 10, rect.left)) + 'px'
  p.style.top =
    Math.max(
      10,
      rect.bottom + p.offsetHeight > innerHeight ? rect.top - p.offsetHeight - 6 : rect.bottom + 5,
    ) + 'px'
}
export function modal(html) {
  const d = $('dialog')
  d.innerHTML = btn('closeDialog', 'X', '', '关闭', 'close') + html
  if (!d.open) d.showModal()
}
document.addEventListener(
  'error',
  (e) => {
    if (e.target.tagName === 'IMG') e.target.hidden = true
  },
  true,
)
window.onunhandledrejection = (e) => toast(e.reason)
