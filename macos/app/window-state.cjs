// macOS changes Spaces asynchronously. Keep one native operation in flight
// and coalesce clicks against the last requested state, not the stale flag.
function transitions(win, publish, hide, timeout = 2700) {
  let target,
    flight,
    timer,
    closing = false
  let savedBounds
  const simple = () => !!win.isSimpleFullScreen?.()
  const full = () => win.isFullScreen() || simple()
  function commit(actual) {
    clearTimeout(timer)
    flight = undefined
    publish('fullscreen', actual)
    if (target === undefined || target === actual) {
      target = undefined
      if (closing && !actual) hide()
      closing = false
    } else setImmediate(pump)
  }
  function expire() {
    if (win.isDestroyed()) return
    // A locked or inactive Space may refuse a native transition without an
    // event. Only fall back if the same request is still wanted.
    if (target && flight && !full() && win.isVisible?.() && !win.isFocused() && win.setSimpleFullScreen) {
      try {
        savedBounds = win.getBounds()
        win.setSimpleFullScreen(true)
      } catch {
        savedBounds = undefined
      }
    }
    const actual = full()
    if (actual !== flight && target !== actual) {
      target = undefined
      publish('notice', '系统未完成全屏切换，请回到当前桌面后重试')
    }
    commit(actual)
  }
  function pump() {
    if (flight !== undefined || win.isDestroyed() || target === undefined) return
    if (target === full()) {
      if (closing) {
        closing = false
        hide()
      }
      target = undefined
      return
    }
    if (!target && simple()) {
      win.setSimpleFullScreen(false)
      if (!full() && savedBounds) win.setBounds(savedBounds)
      savedBounds = undefined
      if (!full()) return commit(false)
    }
    flight = target
    timer = setTimeout(expire, timeout)
    try {
      win.setFullScreen(flight)
    } catch {
      expire()
    }
  }
  win.on('enter-full-screen', () => commit(true))
  win.on('leave-full-screen', () => commit(false))
  win.on('closed', () => clearTimeout(timer))
  return {
    request(flag) {
      closing = false
      target = flag ?? !(target ?? full())
      pump()
    },
    // Native Spaces report the new size and fullscreen flag before the
    // renderer receives its event. One Escape must dismiss just this layer.
    exitIfPresented() {
      if (flight === undefined && !target && !full()) return false
      target = false
      pump()
      return true
    },
    close() {
      closing = true
      target = false
      pump()
    },
    reopen() {
      closing = false
    },
    get busy() {
      return flight !== undefined || simple()
    },
  }
}
function fit(bounds, area) {
  const width = Math.min(bounds.width, area.width)
  const height = Math.min(bounds.height, area.height)
  const x = Math.max(area.x, Math.min(bounds.x, area.x + area.width - width))
  const y = Math.max(area.y, Math.min(bounds.y, area.y + area.height - height))
  return { x, y, width, height }
}
module.exports = { transitions, fit }
