const { ipcRenderer } = require('electron')
ipcRenderer.on('line', (_, line) => {
  for (const key of ['title', 'before', 'text', 'after'])
    document.getElementById(key).textContent = line?.[key] || ''
})
ipcRenderer.on('appearance', (_, cfg) => {
  document.body.className = cfg.style
  document.body.style.fontSize = cfg.size + 'px'
  document.body.style.opacity = cfg.opacity / 100
})
window.onload = () => (document.querySelector('button').onclick = () => ipcRenderer.send('dismiss'))
