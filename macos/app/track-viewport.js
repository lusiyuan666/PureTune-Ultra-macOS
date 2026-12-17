// A bounded set of rows for both the page (nested under its heading) and
// the two queues. Keep the original data indices for range selection and DnD.
export class TrackViewport {
  constructor(host, scroller, items, height, row) {
    this.host = host
    this.scroller = scroller
    this.items = items
    this.height = height
    this.row = row
    this.nodes = new Map()
    this.onScroll = () => {
      if (!this.frame)
        this.frame = requestAnimationFrame(() => {
          this.frame = 0
          this.paint()
        })
    }
    host.classList.add('tracks-window')
    host.setAttribute('role', 'list')
    host.style.height = items.length * height + 'px'
    host.replaceChildren()
    this.resize = new ResizeObserver(() => {
      this.low = this.high = undefined
      this.onScroll()
    })
    this.resize.observe(scroller)
    scroller.addEventListener('scroll', this.onScroll, { passive: true })
    this.paint()
  }
  dispose() {
    this.resize.disconnect()
    this.scroller.removeEventListener('scroll', this.onScroll)
    cancelAnimationFrame(this.frame)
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
    if (!force && top >= this.low && top <= this.high) return
    const first = Math.max(0, Math.min(this.items.length - 1, Math.floor(top / h) - 10))
    const last = Math.min(this.items.length, Math.max(first + 1, Math.ceil((top + view) / h) + 10))
    this.low = first === 0 ? -Infinity : (first + 3) * h
    this.high = last === this.items.length ? Infinity : (last - 3) * h - view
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
