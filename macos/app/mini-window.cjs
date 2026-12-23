const { BrowserWindow, ipcMain, screen } = require('electron')
const path = require('node:path'),
  fs = require('node:fs')
const { fit } = require('./window-state.cjs')
const sizes = { bar: [394, 78], cover: [312, 394], verse: [394, 238], panel: [352, 305] }
function miniPlayer({ dir, prefs, restrict, rpc, latest, activity, moved, motion, showLyrics, like, controls }) {
  let win,
    attached,
    anchor,
    ready = false,
    reportedVisible = false,
    layout = 'panel',
    pinned = true,
    opacity = 100,
    expanded = false,
    lastRate,
    snapTimer
  const file = path.join(dir, 'mini.json')
  let bounds
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (Object.hasOwn(sizes, v.layout)) layout = v.layout
    if ([v.x, v.y].every(Number.isSafeInteger)) bounds = { x: v.x, y: v.y }
    opacity = Math.min(100, Math.max(60, Number(v.opacity) || 100))
    pinned = v.pinned !== false
  } catch {}
  const visible = () => !!win && !win.isDestroyed() && ready && win.isVisible()
  function send(kind, value) {
    if (visible()) win.webContents.send('mini-data', kind, value)
  }
  function update() {
    if (!visible()) return
    const { track, playing, seekPending, volume, duration, position, quality, cap, thumb, line, tint } = latest()
    send('state', {
      expanded,
      cap,
      tint,
      key: track?.key,
      name: track?.name,
      artists: track?.artists,
      liked: !!track?.liked,
      playing,
      seekPending,
      volume,
      duration,
      position,
      quality,
      thumb,
      line,
      layout: attached ? 'panel' : layout,
      pinned,
      attached,
      opacity,
    })
  }
  function save() {
    if (!win || win.isDestroyed() || attached) return
    const { x, y } = win.getBounds()
    bounds = { x, y }
    try {
      fs.writeFileSync(file, JSON.stringify({ x, y, pinned, opacity, layout }))
    } catch {}
  }
  function place(snap = false) {
    if (!win || win.isDestroyed()) return
    const [width, h] = sizes[attached ? 'panel' : layout]
    const height = h + (expanded ? 146 : 0)
    const prev = win.getBounds()
    const area = screen.getDisplayMatching(
      attached ? anchor : bounds ? { ...bounds, width, height } : prev,
    ).workArea
    const origin = attached
      ? { x: Math.round(anchor.x + (anchor.width - width) / 2), y: anchor.y + anchor.height + 5 }
      : bounds || prev
    let { x, y } = origin
    if (snap && !attached) {
      const left = area.x + 8,
        right = area.x + area.width - width - 8,
        top = area.y + 8,
        bottom = area.y + area.height - height - 8
      if (Math.abs(x - left) < 18) x = left
      if (Math.abs(x - right) < 18) x = right
      if (Math.abs(y - top) < 18) y = top
      if (Math.abs(y - bottom) < 18) y = bottom
    }
    const next = fit({ x, y, width, height }, area)
    if (Object.keys(next).some((k) => next[k] !== prev[k])) win.setBounds(next)
    win.setAlwaysOnTop(attached || pinned, 'floating')
    win.setOpacity(attached ? 1 : opacity / 100)
  }
  // AppKit can hide or restore a floating panel without going through its
  // close button. Restore current track data as well as the display budget.
  function syncVisibility() {
    const shown = visible()
    if (shown === reportedVisible) return
    reportedVisible = shown
    if (shown) update()
    else {
      clearTimeout(snapTimer)
      lastRate = undefined
    }
    activity()
  }
  function hide() {
    if (!win) return
    clearTimeout(snapTimer)
    save()
    expanded = false
    win.hide()
    syncVisibility()
  }
  async function open(rect, floating = false) {
    if (visible() && !floating && attached) {
      hide()
      return
    }
    if (visible() && !attached) {
      win.show()
      win.focus()
      return
    }
    anchor = rect
    attached = !floating
    expanded = false
    if (!win) {
      win = new BrowserWindow({
        show: false,
        frame: false,
        transparent: true,
        hasShadow: true,
        resizable: false,
        minimizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        width: 352,
        height: 305,
        title: 'PureTune 迷你播放器',
        vibrancy: 'popover',
        visualEffectState: 'active',
        webPreferences: { ...prefs, preload: path.join(__dirname, 'mini-preload.cjs') },
      })
      restrict(win)
      win.on('show', syncVisibility)
      win.on('hide', syncVisibility)
      win.on('blur', () => {
        if (attached) hide()
      })
      win.on('closed', () => {
        win = null
        ready = false
        lastRate = undefined
        clearTimeout(snapTimer)
        syncVisibility()
      })
      win.on('moved', () => {
        if (attached || !ready || !win?.isVisible()) return
        save()
        clearTimeout(snapTimer)
        snapTimer = setTimeout(() => {
          place(true)
          save()
          moved()
        }, 160)
      })
      const initial = win
      await win.loadFile(path.join(__dirname, 'mini.html'))
      if (!win || win !== initial) return
      ready = true
    }
    if (!ready) return
    place()
    const alreadyShown = visible()
    win.show()
    if (alreadyShown) update()
    syncVisibility()
  }
  let lastTick = 0
  function time(value) {
    if (!visible() || Date.now() - lastTick < 95) return
    lastTick = Date.now()
    send('time', value.position)
  }
  ipcMain.handle('mini', async (e, op, value) => {
    if (!win || e.sender !== win.webContents || e.senderFrame !== win.webContents.mainFrame || !visible())
      return
    if (op === 'motion') return motion()
    if (op === 'close') return hide()
    if (op === 'lyrics') {
      if (attached) hide()
      return showLyrics()
    }
    if (op === 'like') return like()
    if (op === 'layout' && Object.hasOwn(sizes, value)) {
      attached = false
      layout = value
      expanded = false
      place()
      save()
      update()
      return
    }
    if (op === 'pin' && !attached) {
      pinned = !pinned
      place()
      save()
      update()
      return
    }
    if (op === 'opacity' && !attached && Number.isFinite(value)) {
      opacity = Math.min(100, Math.max(60, value))
      place()
      save()
      return
    }
    if (op === 'expand') {
      expanded = !!value
      place()
      if (value === 'queue') {
        const { queue } = await rpc('state')
        return queue.map(({ key, name, artists }) => ({ key, name, artists }))
      }
      if (value === 'device') return rpc('outputDevices')
      return
    }
    if (['toggle', 'next', 'previous'].includes(op)) {
      controls()
      return rpc(op)
    }
    if (['seek', 'volume'].includes(op) && Number.isFinite(value)) {
      controls()
      return rpc(op, { value: Math.max(0, Math.min(op === 'volume' ? 1 : latest().duration || 0, value)) })
    }
    if (['setOutput', 'select'].includes(op) && typeof value === 'string') {
      controls()
      return rpc(op, { key: value })
    }
  })
  const focused = () => visible() && win.isFocused()
  const nativeHandle = () => visible() ? win.getNativeWindowHandle() : null
  function screenRate(hz) {
    if (!visible() || lastRate === hz) return
    lastRate = hz
    send('hz', hz)
  }
  const owns = (other) => !!win && other === win
  return { open, send, update, visible, focused, owns, place, time, nativeHandle, screenRate }
}
module.exports = { miniPlayer }
