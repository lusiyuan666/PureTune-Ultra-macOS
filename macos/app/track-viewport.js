// A bounded set of rows for both the page (nested under its heading) and
// the two queues. Keep the original data indices for range selection and DnD.
export class TrackViewport {
  constructor(host, scroller, items, height, row, initial) {
    this.host = host
    this.scroller = scroller
    this.items = items
    this.height = height
    this.row = row
    this.nodes = new Map()
    // The compositor coalesces scroll events just before animation callbacks.
    // Waiting for another callback lets the viewport overtake the mounted rows.
    this.onScroll = () => this.paint()
    host.classList.add('tracks-window')
    host.setAttribute('role', 'list')
    host.style.height = items.length * height + 'px'
    host.replaceChildren()
    this.resize = new ResizeObserver(() => this.paint(true))
    this.resize.observe(scroller)
    scroller.addEventListener('scroll', this.onScroll, { passive: true })
    // Settle on the requested range before constructing any rows or decoding covers.
    if (initial?.scroll != null) scroller.scrollTop = initial.scroll
    else if (initial?.index > 0 && initial.index < items.length) {
      this.locate(initial.index, false)
      return
    }
    this.paint()
  }
  dispose() {
    this.resize.disconnect()
    this.scroller.removeEventListener('scroll', this.onScroll)
  }
  offset() {
    return this.scroller.getBoundingClientRect().top - this.host.getBoundingClientRect().top
  }
  paint(force = false) {
    if (!this.host.isConnected || !this.items.length) return
    const top = this.offset()
    const h = this.height,
      view = this.scroller.clientHeight
    const scale = window.devicePixelRatio || 1
    if (this.scale !== scale) {
      this.scale = scale
      force = true
      for (const [i, node] of this.nodes) node.style.top = Math.round(i * h * scale) / scale + 'px'
    }
    // Keep the first render and jumps to a song small. At trackpad speeds,
    // reserve ~90 ms at 10,000 px/s in BOTH directions for delayed frames and
    // immediate reversals. Refill in runs of seven, reusing all overlapping rows.
    const distance = Math.abs(top - (this.previousTop ?? top))
    this.previousTop = top
    const fast = !force && distance >= h / 3 && distance <= 20 * h
    if (!force && (!fast || this.fast) && top >= this.low && top <= this.high) return
    this.fast = fast
    const guard = fast ? 18 : 3
    const overscan = guard + 7
    const first = Math.max(0, Math.min(this.items.length - 1, Math.floor(top / h) - overscan))
    const last = Math.min(this.items.length, Math.max(first + 1, Math.ceil((top + view) / h) + overscan))
    this.low = first === 0 ? -Infinity : (first + guard) * h
    this.high = last === this.items.length ? Infinity : (last - guard) * h - view
    for (const [i, el] of this.nodes) {
      if (i >= first && i < last) continue
      el.remove()
      this.nodes.delete(i)
    }
    // Preserve existing rows, focus and cover decodes. Parse each new run once.
    for (let i = first; i < last; ) {
      if (this.nodes.has(i)) {
        i++
        continue
      }
      const from = i
      let html = ''
      while (i < last && !this.nodes.has(i)) {
        html += this.row(this.items[i], i)
        i++
      }
      const template = document.createElement('template')
      template.innerHTML = html
      let j = from
      for (const node of template.content.children) {
        node.style.top = Math.round(j * h * scale) / scale + 'px'
        node.style.height = h + 'px'
        node.setAttribute('role', 'listitem')
        node.setAttribute('aria-posinset', j + 1)
        node.setAttribute('aria-setsize', this.items.length)
        this.nodes.set(j++, node)
      }
      this.host.insertBefore(template.content, this.nodes.get(i) || null)
    }
  }
  locate(index, animate = true) {
    if (index < 0 || index >= this.items.length) return null
    const view = this.scroller.clientHeight
    const delta = (index + 0.5) * this.height - this.offset() - view / 2
    const smooth =
      animate && Math.abs(delta) < view && !matchMedia('(prefers-reduced-motion: reduce)').matches
    this.scroller.scrollBy({ top: delta, behavior: smooth ? 'smooth' : 'instant' })
    this.paint(true)
    return this.nodes.get(index)
  }
}
