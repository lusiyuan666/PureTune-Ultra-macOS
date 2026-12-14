import { $, esc } from './ui-kit.js'

// Binary search also handles rewinds, timing offsets and duplicate timestamps.
export function lineAt(lines, ms) {
  let lo = 0,
    hi = lines.length
  while (lo < hi) {
    const m = (lo + hi) >>> 1
    if (lines[m].ms <= ms) lo = m + 1
    else hi = m
  }
  return lo - 1
}

// Only the visible rows plus a margin are mounted. The tree stores measured
// height corrections, including wrapping, translation and romanisation.
export class LyricViewport {
  constructor(cfg, wordMarkup) {
    this.cfg = cfg
    this.words = wordMarkup
    this.box = $('#lines')
    this.view = $('#rolling')
    this.nodes = new Map()
    this.rows = []
    this.view.addEventListener(
      'scroll',
      () => {
        if (this.pending || !this.rows.length) return
        this.pending = requestAnimationFrame(() => {
          this.pending = 0
          if (this.rows.length && (this.view.scrollTop < this.low || this.view.scrollTop > this.high))
            this.render(this.indexAt(this.view.scrollTop + this.view.clientHeight * 0.45))
        })
      },
      { passive: true },
    )
  }
  reset(rows, empty) {
    this.nodes.clear()
    this.active = -2
    this.rows = rows
    this.box.style.setProperty('--size', this.cfg.size / 100)
    this.box.innerHTML = rows.length ? '' : empty
    this.view.scrollTo({ top: 0, behavior: 'instant' })
    this.viewHeight = this.view.clientHeight
    this.pad = this.viewHeight * 0.45
    this.gap = Math.round(innerHeight * 0.02)
    this.estimate = Math.max(
      38,
      (Math.min(48, Math.max(22, innerWidth * 0.0255)) * 1.23 * this.cfg.size) / 100 + innerHeight * 0.046,
    )
    this.tree = new Float64Array(rows.length + 1)
    this.heights = new Map()
    this.box.style.height = rows.length ? this.y(rows.length) + this.viewHeight * 0.56 + 'px' : ''
    if (rows.length) this.render(0)
  }
  y(i) {
    let y = this.pad + i * this.estimate
    for (; i > 0; i -= i & -i) y += this.tree[i]
    return y
  }
  indexAt(y) {
    let a = 0,
      b = this.rows.length
    while (a + 1 < b) {
      const m = (a + b) >> 1
      if (this.y(m) <= y) a = m
      else b = m
    }
    return a
  }
  render(target) {
    if (!this.rows.length) return
    const range = Math.min(26, Math.max(10, Math.ceil(this.viewHeight / this.estimate) + 5))
    const a = Math.max(0, target - range),
      b = Math.min(this.rows.length, target + range + 1)
    for (const [i, node] of this.nodes) {
      if (i < a || i >= b) {
        node.remove()
        this.nodes.delete(i)
      }
    }
    const before = this.y(target)
    const added = []
    for (let i = b - 1; i >= a; --i) {
      if (this.nodes.has(i)) continue
      const line = this.rows[i],
        node = document.createElement('button')
      node.dataset.act = 'jump:' + i
      node.className = 'line'
      node.innerHTML = `<b>${this.words(line)}</b>${this.cfg.roman && line.romanization ? '<small>' + esc(line.romanization) + '</small>' : ''}${this.cfg.translate && line.translation ? '<small>' + esc(line.translation) + '</small>' : ''}`
      node.parts = [...node.querySelectorAll('[data-ms]')].map((el) => ({
        el,
        start: Number(el.dataset.ms),
        duration: Math.max(1, Number(el.dataset.dur)),
      }))
      node.ordered = node.parts.every((p, n, parts) => !n || p.start >= parts[n - 1].start)
      node.cursor = 0
      this.box.insertBefore(node, this.nodes.get(i + 1) || null)
      this.nodes.set(i, node)
      added.push(i)
    }
    for (const i of added) {
      const h = this.nodes.get(i).offsetHeight + this.gap
      const delta = h - (this.heights.get(i) ?? this.estimate)
      this.heights.set(i, h)
      for (let j = i + 1; j < this.tree.length; j += j & -j) this.tree[j] += delta
    }
    this.box.style.height = this.y(this.rows.length) + this.viewHeight * 0.56 + 'px'
    for (const [i, node] of this.nodes) node.style.top = this.y(i) + 'px'
    this.low = a === 0 ? -Infinity : this.y(a) + this.viewHeight * 0.25
    this.high = b === this.rows.length ? Infinity : this.y(b) - this.viewHeight * 1.25
    const shift = this.y(target) - before
    if (Math.abs(shift) > 0.5) this.view.scrollTop += shift
    this.highlight()
  }
  highlight() {
    for (const [i, node] of this.nodes) {
      const d = Math.abs(i - Math.max(this.active, 0))
      if (node.distance !== d) {
        node.distance = d
        node.style.setProperty(
          '--blur',
          (this.cfg.blurEnabled === false ? 0 : (Math.min(7, d * 1.5) * this.cfg.blur) / 100) + 'px',
        )
      }
      node.classList.toggle('active', i === this.active)
    }
  }
  move(i, browse) {
    if (i === this.active) return
    this.active = i
    if (!browse) this.center()
    this.highlight()
  }
  center() {
    if (!this.rows.length) return
    const i = Math.max(0, this.active)
    if (!this.nodes.has(i) || this.y(i) - this.pad > this.high || this.y(i) - this.pad < this.low)
      this.render(i)
    const top = this.y(i) - this.pad + (this.heights.get(i) - this.gap) / 2
    const delta = top - this.view.scrollTop
    if (Math.abs(delta) < 1) return
    const instant =
      Math.abs(delta) > this.viewHeight * 0.95 || matchMedia('(prefers-reduced-motion:reduce)').matches
    this.view.scrollTo({ top, behavior: instant ? 'instant' : 'smooth' })
  }
  sweep(ms) {
    const node = this.nodes.get(this.active)
    if (!node || !node.parts.length) return
    // Skip finished syllables. On rewind reset even future syllables so
    // returning to a previously highlighted line doesn't leave it filled.
    const reset = ms < node.lastTime
    if (reset) node.cursor = 0
    node.lastTime = ms
    for (let i = node.cursor; i < node.parts.length; i++) {
      const w = node.parts[i]
      if (!reset && node.ordered && w.start > ms) break
      const p = Math.max(0, Math.min(1, (ms - w.start) / w.duration))
      if (p === 1 && node.cursor === i) node.cursor++
      const amount = Math.round(p * 100)
      if (w.amount === amount) continue
      w.amount = amount
      w.el.style.setProperty('--amount', amount + '%')
      w.el.style.transform = p === 0 || p === 1 ? '' : `translateY(${-2 * Math.sin(Math.PI * p)}px)`
    }
  }
}
