const { ipcRenderer } = require('electron')
ipcRenderer.on('line', (_, line) => {
  for (const key of ['title', 'before', 'text', 'after'])
    document.getElementById(key).textContent = line?.[key] || ''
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
ipcRenderer.on('appearance', (_, cfg) => {
  if (cfg.font !== fontId) applyFont(cfg.font || 'auto')
  document.body.className = cfg.style
  document.body.style.fontSize = cfg.size + 'px'
  document.body.style.opacity = cfg.opacity / 100
})
window.onload = () => (document.querySelector('button').onclick = () => ipcRenderer.send('dismiss'))
