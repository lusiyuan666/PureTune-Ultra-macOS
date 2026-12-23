// A detent adds one impulse. Precision trackpads keep AppKit's native momentum.
const bounded = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
export class PanelWheel {
  steps = []
  constructor(start, dpr = 1) {
    this.target = this.raw = start
    this.scale = Math.max(1, dpr)
  }
  add(detents, offset, limit, now) {
    if (this.steps.length && Math.sign(detents) !== Math.sign(this.steps.at(-1).distance)) {
      this.steps = []
      this.raw = this.target = offset
    }
    this.raw = bounded(this.raw + 110.4 * detents, 0, limit)
    const next = Math.min(Math.round(this.raw * this.scale) / this.scale, limit)
    const start = this.previous == null ? now : this.clock + (now - this.tick)
    if (next !== this.target) this.steps.push({ start, distance: next - this.target })
    this.target = next
  }
  at(frame, now, hz) {
    const elapsed = frame - this.previous
    this.previous = frame
    this.tick = now
    if (!(elapsed > 0 && elapsed < 100)) this.clock = this.requested = now
    else if (hz >= 90) {
      this.requested = bounded(this.requested + elapsed, now - 25, now + 25)
      this.clock = Math.max(now - 25, Math.min(this.requested, this.clock + 1250 / hz))
    } else
      this.clock = this.requested = bounded(
        this.clock + Math.min(elapsed, 2000 / Math.max(hz, 1)),
        now - 25,
        now + 25,
      )
    let left = 0
    for (let i = this.steps.length - 1; i >= 0; i--) {
      const { start, distance } = this.steps[i],
        t = Math.max(0, (this.clock - start) / 220)
      if (t >= 1) this.steps.splice(i, 1)
      else left += distance * (1 - t) * (1 - t) * (1 + 2 * t)
    }
    return this.target - left
  }
}
export function detents(e) {
  if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.deltaX || !Number.isFinite(e.deltaY)) return 0
  if (e.deltaMode === 1) return e.deltaY / 3
  if (e.deltaMode !== 0 || !e.wheelDeltaY || e.wheelDeltaY % 120) return 0
  if (e.deltaY % 100 === 0 || e.deltaY % 120 === 0) return -e.wheelDeltaY / 120
  return 0
}
export function attachWheel(box, refresh) {
  const cleanup = new AbortController(),
    { signal } = cleanup
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let element,
    raf,
    top,
    motion,
    precise = -Infinity
  function stop() {
    if (raf) cancelAnimationFrame(raf)
    raf = element = motion = null
  }
  function tick(frame) {
    raf = null
    if (!element?.isConnected || Math.abs(element.scrollTop - top) > 1 || reduced.matches || document.hidden)
      return stop()
    element.scrollTop = motion.at(frame, performance.now(), refresh() || 60)
    top = element.scrollTop
    if (motion.steps.length) raf = requestAnimationFrame(tick)
    else stop()
  }
  box.addEventListener(
    'wheel',
    (e) => {
      if (
        !box ||
        reduced.matches ||
        e.defaultPrevented ||
        !e.cancelable ||
        e.target.closest('select,textarea,[contenteditable]')
      )
        return stop()
      const now = performance.now(),
        n = detents(e)
      if (!n) {
        precise = now
        return stop()
      }
      if (now - precise < 250) return stop()
      const limit = box.scrollHeight - box.clientHeight
      if (limit <= 0) return stop()
      if (box !== element || Math.abs(box.scrollTop - top) > 1) {
        stop()
        element = box
        top = box.scrollTop
        motion = new PanelWheel(top, devicePixelRatio)
      }
      e.preventDefault()
      motion.add(n, top, limit, now)
      if (!raf) raf = requestAnimationFrame(tick)
    },
    { passive: false, signal },
  )
  for (const event of ['pointerdown', 'keydown', 'visibilitychange', 'close', 'pagechange'])
    document.addEventListener(event, stop, { capture: true, signal })
  return () => {
    stop()
    cleanup.abort()
  }
}
