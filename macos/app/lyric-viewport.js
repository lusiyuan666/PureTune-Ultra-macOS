import { focus, bands, step, syllable, spring, voice, heldNote, restWindow } from './lyric-motion.js'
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
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)')
    this.reduced.addEventListener('change', () => {
      this.stop()
      for (const node of this.nodes.values()) {
        node.cursor = 0
        for (const w of node.parts) {
          w.el.style.transform = ''
          w.el.style.textShadow = ''
          w.glow = 0
        }
      }
      if (this.rows.length && !this.view.classList.contains('browse')) this.center()
    })
    this.view.addEventListener(
      'scroll',
      () => {
        if (this.pending || !this.rows.length) return
        this.pending = requestAnimationFrame(() => {
          this.pending = 0
          if (this.rows.length && (this.view.scrollTop < this.low || this.view.scrollTop > this.high))
            this.render(this.indexAt(this.view.scrollTop + this.view.clientHeight * focus))
        })
      },
      { passive: true },
    )
  }
  reset(rows, empty) {
    this.stop()
    this.dots = null
    this.nodes.clear()
    this.hasVoices = false
    this.active = -2
    this.rows = rows
    this.scale =
      Math.round(
        Math.min(3.5, Math.max(0.72, Math.min(innerWidth / 1160, innerHeight / 740))) * this.cfg.size * 10,
      ) / 1000
    this.em = 31 * this.scale
    this.box.style.setProperty('--em', this.em + 'px')
    this.box.innerHTML = rows.length ? '' : empty
    this.view.scrollTo({ top: 0, behavior: 'instant' })
    this.viewHeight = this.view.clientHeight
    this.pad = this.viewHeight * focus
    this.gap = 18 * this.scale
    this.estimate = 71 * this.scale
    this.tree = new Float64Array(rows.length + 1)
    this.heights = new Map()
    this.box.style.height = rows.length ? this.y(rows.length) + this.viewHeight * (1 - focus) + 'px' : ''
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
        node.glide?.cancel()
        if (this.dots?.parentElement === node) this.dots = null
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
      if (this.cfg.lyricMotion === 'immersive') {
        node.dataset.voice = voice(line.text)
        if (node.dataset.voice) this.hasVoices = true
        node.rest = restWindow(this.rows[i - 1], line)
      }
      node.innerHTML = `<span class="verse"><b>${this.words(line)}</b>${this.cfg.roman && line.romanization ? '<small>' + esc(line.romanization) + '</small>' : ''}${this.cfg.translate && line.translation ? '<small>' + esc(line.translation) + '</small>' : ''}</span>`
      node.parts = [...node.querySelectorAll('[data-ms]')].map((el) => ({
        el,
        start: Number(el.dataset.ms),
        duration: Math.max(1, Number(el.dataset.dur)),
      }))
      node.until = node.parts.reduce((latest, w) => Math.max(latest, w.start + w.duration), line.ms)
      node.ordered = node.parts.every((p, n, parts) => !n || p.start >= parts[n - 1].start)
      node.cursor = 0
      this.box.insertBefore(node, this.nodes.get(i + 1) || null)
      this.nodes.set(i, node)
      added.push(i)
    }
    for (const i of added) {
      const h = this.nodes.get(i).offsetHeight + this.gap
      // Measure each fragment once, before any transformed rows animate.
      const parts = this.nodes.get(i).parts
      let total = 0
      for (let n = 0; n < parts.length; n++) {
        const word = parts[n]
        const width = word.el.offsetWidth
        word.offset = total
        total += width
        if (!word.el.hasAttribute('data-more')) {
          for (let j = n; j >= 0; j--) {
            parts[j].width = total
            parts[j].feather = Math.min(this.em * 0.32, total * 0.45)
            if (parts[j].offset === 0) break
          }
          total = 0
        }
      }
      const delta = h - (this.heights.get(i) ?? this.estimate)
      this.heights.set(i, h)
      for (let j = i + 1; j < this.tree.length; j += j & -j) this.tree[j] += delta
    }
    this.box.style.height = this.y(this.rows.length) + this.viewHeight * (1 - focus) + 'px'
    for (const [i, node] of this.nodes) node.style.top = this.y(i) + 'px'
    this.low = a === 0 ? -Infinity : this.y(a) + this.viewHeight * 0.25
    this.high = b === this.rows.length ? Infinity : this.y(b) - this.viewHeight * 1.25
    const shift = this.y(target) - before
    if (Math.abs(shift) > 0.5) this.view.scrollTop += shift
    this.highlight()
  }
  highlight() {
    for (const [i, node] of this.nodes) {
      const d = Math.min(7, Math.abs(i - Math.max(0, this.active)))
      const active = i === this.active
      const [radius, opacity] = bands[d]
      if (node.distance !== d || node.singing !== active) {
        node.distance = d
        if (active) node.classList.remove('leaving')
        else if (node.singing && !this.reduced.matches) node.classList.add('leaving')
        node.singing = active
        // WPF blur radius covers ~3 standard deviations. CSS uses sigma.
        node.style.setProperty(
          '--blur',
          (this.cfg.blurEnabled === false ? 0 : (radius * this.scale * this.cfg.blur) / 300) + 'px',
        )
        node.style.setProperty('--depth', this.active < 0 && i === 0 && node.parts.length ? 0.47 : opacity)
        node.classList.toggle('active', active)
        node.classList.toggle('lead', !active && i === 0 && this.active < 0)
      }
    }
  }
  preview(i, ms) {
    this.active = i
    this.center(true)
    this.highlight()
    this.sweep(ms)
  }
  move(i, browse) {
    if (i === this.active) return
    this.active = i
    if (!browse) this.center()
    this.highlight()
  }
  residual(node) {
    if (!node?.glide) return 0
    const t = node.glide.effect.getComputedTiming().progress
    return t == null ? 0 : node.start * (1 - t)
  }
  stop() {
    for (const node of this.nodes.values()) {
      node.glide?.cancel()
      node.glide = null
    }
    this.anchor = null
  }
  interrupt() {
    const pos = this.view.scrollTop - this.residual(this.nodes.get(this.anchor))
    this.stop()
    this.view.scrollTop = pos
    return this.view.scrollTop
  }
  center(immediate = false) {
    if (!this.rows.length || !this.viewHeight) return
    const i = Math.max(0, this.active)
    const adjacent = this.anchor != null && Math.abs(i - this.anchor) === 1
    if (!this.nodes.has(i) || this.y(i) - this.pad > this.high || this.y(i) - this.pad < this.low)
      this.render(i)
    const top = this.y(i) - this.pad + (this.heights.get(i) - this.gap) / 2
    const old = this.view.scrollTop
    if (Math.abs(top - old) < 0.6 && i === this.anchor) return
    const carry = new Map()
    const velocities = new Map()
    for (const [n, node] of this.nodes) {
      if (!node.glide) continue
      carry.set(n, this.residual(node))
      const curve = node.curve
      if (!curve) continue
      const t = (node.glide.currentTime - node.lag) / node.duration
      if (t >= 0 && t < 1) {
        const j = Math.floor(t * (curve.length - 1))
        velocities.set(n, (-node.start * (curve[j + 1] - curve[j]) * (curve.length - 1)) / node.duration)
      }
    }
    this.stop()
    this.anchor = i
    // Move layout once. Animate only composited offsets, preserving the
    // previous presentation if a new cue arrives during a tall step.
    this.view.scrollTop = top
    if (this.reduced.matches || immediate) return
    const delta = this.view.scrollTop - old
    const transition = step(
      delta,
      this.viewHeight,
      adjacent,
      (this.rows[i + 1]?.ms ?? Infinity) - this.rows[i].ms,
    )
    for (const [n, node] of this.nodes) {
      const shift = transition.shift(carry.get(n) || 0)
      const y = this.y(n) - top
      const margin = Math.max(Math.abs(shift), transition.limit) + 32
      if (Math.abs(shift) < 0.25 || y > this.viewHeight + margin || y + this.heights.get(n) < -margin)
        continue
      node.start = shift
      const rich =
        this.cfg.lyricMotion === 'immersive' && !document.documentElement.classList.contains('energySaver')
      node.duration =
        this.cfg.lyricMotion === 'light' ? Math.min(transition.duration, 240) : transition.duration
      node.lag = velocities.has(n) || this.cfg.lyricMotion === 'light' ? 0 : transition.delay(n - i)
      node.curve = rich ? spring((-(velocities.get(n) || 0) * node.duration) / shift) : null
      node.glide = node.animate(
        [{ transform: 'translateY(' + shift + 'px)' }, { transform: 'translateY(0px)' }],
        {
          duration: node.duration,
          delay: node.lag,
          fill: 'backwards',
          easing: node.curve ? 'linear(' + node.curve.join(',') + ')' : 'cubic-bezier(.24,.04,.19,1)',
        },
      )
    }
  }
  sweep(ms) {
    const rich =
      this.cfg.lyricMotion === 'immersive' &&
      !this.reduced.matches &&
      !document.documentElement.classList.contains('energySaver')
    const next = this.nodes.get(this.active + 1)
    const rest = next?.rest
    if (rich && rest && ms >= rest.start && ms < rest.end && !this.view.classList.contains('browse')) {
      if (!this.dots) {
        this.dots = document.createElement('span')
        this.dots.className = 'restDots'
        this.dots.setAttribute('aria-hidden', 'true')
        this.dots.innerHTML = '<i></i><i></i><i></i>'
      }
      if (this.dots.parentNode !== next) next.append(this.dots)
      const span = rest.end - rest.start
      const t = ms - rest.start
      const beat = (2 * Math.PI * t) / (span / Math.max(1, Math.round(span / 1500)))
      this.dots.style.opacity = String(Math.min(1, t / 340, (span - t) / 430))
      for (let j = 0; j < 3; j++) {
        const phase = beat - j * 0.68
        const dot = this.dots.children[j]
        dot.style.transform = 'scale(' + (0.84 + 0.16 * Math.sin(phase)) + ')'
        dot.style.opacity = String(0.67 + 0.33 * Math.sin(phase))
      }
    } else if (this.dots) {
      this.dots.remove()
      this.dots = null
    }
    const current = this.nodes.get(this.active)
    this.paint(current, ms, rich)
    if (this.cfg.lyricMotion === 'immersive' && this.hasVoices) {
      for (const [index, node] of this.nodes) {
        if (!node.dataset.voice) continue
        const overlap = !!node.dataset.voice && index < this.active && ms < node.until
        if (overlap !== !!node.overlap) {
          node.overlap = overlap
          node.classList.toggle('overlap', overlap)
        }
        if (overlap) this.paint(node, ms, rich)
      }
    }
  }
  paint(node, ms, rich) {
    if (!node?.parts.length) return
    const reset = ms < node.lastTime
    if (reset) node.cursor = 0
    node.lastTime = ms
    const reduced = this.reduced.matches
    for (let n = node.cursor; n < node.parts.length; n++) {
      const w = node.parts[n]
      const elapsed = ms - w.start
      if (!reset && node.ordered && elapsed < 0) break
      const { ink, y, scale, done, glow = 0 } = (rich ? heldNote : syllable)(elapsed, w.duration)
      if ((w.glow || 0) !== glow) {
        w.glow = glow
        w.el.style.textShadow = glow
          ? '0 0 ' + glow + 'px color-mix(in srgb,var(--lyric-ink) 48%,transparent)'
          : ''
      }
      if (done && node.cursor === n) node.cursor++
      if (w.ink !== ink) {
        const edge = ink * (w.width + w.feather) - w.offset
        w.el.style.backgroundImage =
          'linear-gradient(90deg,var(--lyric-ink) ' +
          (edge - w.feather) +
          'px,var(--lyric-faint) ' +
          edge +
          'px)'
        w.ink = ink
      }
      if (!reduced && this.cfg.lyricMotion !== 'light') {
        w.el.style.transform = y
          ? 'translateY(' +
            -(rich ? Math.min(4.8, this.em * 0.087) : Math.min(1.8, this.em * 0.038)) * y +
            'px) scale(' +
            scale +
            ')'
          : ''
      }
    }
  }
}
