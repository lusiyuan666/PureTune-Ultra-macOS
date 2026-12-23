// The viewport recycles rows. Keep selection by stable track key and always
// resolve actions in the current display order, including after a filter.
export class TrackSelection extends Set {
  constructor(items) {
    super()
    this.reconcile(items)
  }
  reconcile(items) {
    this.rows = new Map()
    for (const t of items) if (!this.rows.has(t.key)) this.rows.set(t.key, this.rows.size)
    for (const key of this) if (!this.rows.has(key)) this.delete(key)
    if (!this.rows.has(this.anchor)) this.anchor = null
  }
  toggle(key, range = false) {
    const b = this.rows.get(key)
    if (b == null) return
    const a = this.rows.get(this.anchor)
    if (range && a != null) {
      const first = Math.min(a, b),
        last = Math.max(a, b)
      for (const [id, i] of this.rows) {
        if (i > last) break
        if (i >= first) this.add(id)
      }
      return
    }
    this.anchor = key
    if (!this.delete(key)) this.add(key)
  }
  get all() {
    return this.size > 0 && this.rows.size === this.size
  }
  toggleAll() {
    this.anchor = null
    if (this.all) this.clear()
    else for (const key of this.rows.keys()) this.add(key)
  }
  ordered() {
    if (!this.size) return []
    if (this.size < 100) return [...this].sort((a, b) => this.rows.get(a) - this.rows.get(b))
    return [...this.rows.keys()].filter((key) => this.has(key))
  }
}
