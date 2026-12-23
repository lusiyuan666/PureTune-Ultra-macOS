import {
  focus, positionTolerance, bands, step, syllable, spring, voice, heldNote, restWindow, seekStep,
} from './lyric-motion.js'
import { $, esc } from './ui-kit.js'

const entryLead = 42
// Most lines start at rest. Reuse their identical samples and CSS string
// while keeping the incoming velocity of each interrupted line.
const restCurve = Object.freeze(spring())
const timing = (points) => 'linear(' + points.join(',') + ')'
const restTiming = timing(restCurve)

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
      this.cancelReveal()
      this.stop()
      for (const node of this.nodes.values()) {
        node.cursor = 0
        for (const w of node.parts) {
          w.el.style.transform = ''
          w.y = w.scale = undefined
          w.el.style.textShadow = ''
          w.glow = 0
        }
      }
      if (this.rows.length && !this.view.classList.contains('browse')) this.center()
    })
    this.view.addEventListener(
      'scroll',
      () => {
        if (this.pending || !this.nodes.size || !this.rows.length) return
        this.pending = requestAnimationFrame(() => {
          this.pending = 0
          if (this.nodes.size && this.rows.length && (this.view.scrollTop < this.low || this.view.scrollTop > this.high))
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
    this.low = this.high = 0
    this.tree = new Float64Array(rows.length + 1)
    this.heights = new Map()
    // The loading and missing-lyrics states have no rows to place. Let the
    // shrinking box clamp the scroll offset at the next layout. Reading
    // clientHeight or calling scrollTo here forces a layout during setState.
    if (!rows.length) {
      this.viewHeight = this.pad = 0
      this.box.style.height = ''
      this.box.innerHTML = empty
      return
    }
    this.scale =
      Math.round(
        Math.min(3.5, Math.max(0.72, Math.min(innerWidth / 1160, innerHeight / 740))) * this.cfg.size * 10,
      ) / 1000
    this.em = 31 * this.scale
    this.box.style.setProperty('--em', this.em + 'px')
    this.box.replaceChildren()
    this.view.scrollTo({ top: 0, behavior: 'instant' })
    this.viewHeight = this.view.clientHeight
    this.pad = this.viewHeight * focus
    this.gap = 18 * this.scale
    this.estimate = 71 * this.scale
    this.box.style.height = this.y(rows.length) + this.viewHeight * (1 - focus) + 'px'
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
      node.dataset.cue=i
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
      const h = this.nodes.get(i).getBoundingClientRect().height + this.gap
      // Measure each fragment once, before any transformed rows animate.
      const parts = this.nodes.get(i).parts
      let total = 0
      for (let n = 0; n < parts.length; n++) {
        const word = parts[n]
        const width = word.el.offsetWidth
        word.extent = width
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
  // Let the cover lift first. Keep the masked list out of the first raster pass
  // without changing its measured height or delaying the playback clock.
  reveal() {
    if (this.reduced.matches || this.cfg.lyricMotion === 'light') return
    this.cancelReveal()
    const animation = this.view.animate(
      [{ opacity: 0, visibility: 'hidden' }, { opacity: 1, visibility: 'visible' }],
      { id: 'lyrics-reveal', duration: 118, delay: entryLead, easing: 'ease-out', fill: 'backwards' },
    )
    // The mask, per-line delays and panel all use the same display timestamp.
    const start = document.timeline.currentTime
    if (start != null) animation.startTime = start
    this.revealAnimation = animation
    animation.onfinish = () => {
      if (this.revealAnimation === animation) this.revealAnimation = null
    }
  }
  cancelReveal() {
    this.revealAnimation?.cancel()
    this.revealAnimation = null
  }
  // Idle preparation never animates. Opening uses a fixed lead-in even when
  // the current cue is very short or the home screen already shaped the text.
  place(i,enter=false){
    this.stop()
    this.active=i
    this.center(!enter,enter)
    this.highlight()
  }
  release() {
    this.stop()
    this.nodes.clear()
    this.dots=null
    if(this.rows.length)this.box.replaceChildren()
  }
  // The panel is still visible for most of its exit. Keep each line at
  // its own composited offset, including a stagger or a long-distance seek.
  pauseFollow() {
    const held = []
    const pause = (a) => {
      if (a?.playState !== 'running') return
      const time = a.currentTime
      a.pause()
      if (time != null) a.currentTime = time
      held.push(a)
    }
    pause(this.reel?.animation)
    for (const node of this.nodes.values()) pause(node.glide)
    this.held = held.length ? held : null
  }
  move(i,browse,mode) {
    if (mode === 'reverse') {
      if (this.held && this.active === i && !this.reduced.matches) {
        for (const a of this.held) if (a.playState === 'paused') a.play()
        this.held = null
        return
      }
      // A seek or song change during the fade takes precedence.
      return this.place(i)
    }
    if(mode==='enter'||mode==='place'){
      this.place(i,mode==='enter')
      return
    }
    if(i===this.active && mode!=='seek')return
    if(!browse && (mode==='seek'||this.reel))return this.seek(i)
    this.active=i
    if(!browse)this.center()
    this.highlight()
  }
  visibleRows(){
    const rect=this.view.getBoundingClientRect()
    const rows=[]
    for(const el of this.box.children) {
      if(!el.dataset.cue || el.hidden)continue
      const {top,bottom}=el.getBoundingClientRect()
      if(bottom<=rect.top||top>=rect.bottom)continue
      rows.push({el,index:Number(el.dataset.cue),top:top-rect.top,bottom:bottom-rect.top})
    }
    return rows.sort((a,b)=>a.top-b.top)
  }
  clearReel(){
    if(!this.reel)return
    const {animation,ghosts,hidden}=this.reel
    this.reel=null
    animation.cancel()
    for(const el of ghosts)el.remove()
    for(const el of hidden)el.hidden=false
  }
  seek(i){
    if(!this.rows.length || this.reduced.matches || this.cfg.lyricMotion==='light')return this.place(i)
    const before=this.visibleRows()
    this.place(i)
    const after=this.visibleRows(),target=Math.max(0,i)
    const plan=seekStep(before,after,target,this.viewHeight,(this.rows[target+1]?.ms??Infinity)-this.rows[target].ms)
    if(!plan)return
    // Keep a single compositor transform. Only the outgoing viewport is
    // duplicated, never the thousands of unobserved cues between both ends.
    const {shift,duration,joined}=plan,ghosts=[],hidden=[]
    const top=this.view.scrollTop
    const first=after[0].index,last=after.at(-1).index
    if(joined){
      for(const [n,el] of this.nodes){
        if(shift>0?n<first:n>last){el.hidden=true;hidden.push(el)}
      }
    }
    for(const old of before){
      if(!joined && this.nodes.has(old.index))continue
      const ghost=old.el.cloneNode(true)
      ghost.inert=true
      ghost.hidden=false
      ghost.setAttribute('aria-hidden','true')
      ghost.removeAttribute('data-act')
      ghost.classList.remove('active','overlap','leaving')
      ghost.classList.add('lyric-trail')
      ghost.style.top=top+old.top-shift+'px'
      ghosts.push(ghost)
      this.box.appendChild(ghost)
    }
    const animation=this.box.animate([{transform:'translateY('+shift+'px)'},{transform:'translateY(0)'}],
      {duration,easing:'cubic-bezier(.333333,1,.666667,1)'})
    this.reel={animation,ghosts,hidden,shift}
    animation.onfinish=()=>{if(this.reel?.animation===animation)this.clearReel()}
  }
  residual(node) {
    if (!node?.glide) return 0
    const t = node.glide.effect.getComputedTiming().progress
    return t == null ? 0 : node.start * (1 - t)
  }
  stop() {
    this.held = null
    this.clearReel()
    for (const node of this.nodes.values()) {
      node.glide?.cancel()
      node.glide = null
    }
    this.anchor = null
  }
  interrupt() {
    const shift=this.reel?this.reel.shift*(1-(this.reel.animation.effect.getComputedTiming().progress??1)):this.residual(this.nodes.get(this.anchor))
    const pos = this.view.scrollTop - shift
    this.stop()
    this.view.scrollTop = pos
    return this.view.scrollTop
  }
  center(immediate = false,entering=false) {
    if (!this.rows.length || !this.viewHeight) return
    const i = Math.max(0, this.active)
    const adjacent = this.anchor != null && Math.abs(i - this.anchor) === 1
    if (!this.nodes.has(i) || this.y(i) - this.pad > this.high || this.y(i) - this.pad < this.low)
      this.render(i)
    const top = this.y(i) - this.pad + (this.heights.get(i) - this.gap) / 2
    const old = this.view.scrollTop
    if (Math.abs(top - old) < positionTolerance && i === this.anchor) return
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
    if (this.reduced.matches || immediate || entering && !i) return
    const delta = entering?this.view.scrollTop:this.view.scrollTop - old
    const transition = step(
      delta,
      this.viewHeight,
      adjacent,
      entering?Infinity:(this.rows[i + 1]?.ms ?? Infinity) - this.rows[i].ms,
    )
    const rich =
      this.cfg.lyricMotion === 'immersive' && !document.documentElement.classList.contains('energySaver')
    const entryStart = entering ? document.timeline.currentTime : null
    for (const [n, node] of this.nodes) {
      const shift = transition.shift(carry.get(n) || 0)
      const y = this.y(n) - top
      const margin = Math.max(Math.abs(shift), transition.limit) + 32
      if (Math.abs(shift) < 0.25 || y > this.viewHeight + margin || y + this.heights.get(n) < -margin)
        continue
      node.start = shift
      node.duration =
        this.cfg.lyricMotion === 'light' ? Math.min(transition.duration, 240) : transition.duration
      const velocity = velocities.get(n)
      node.lag = velocity != null || this.cfg.lyricMotion === 'light'
        ? 0
        : (entering ? entryLead : 0) + transition.delay(n - i)
      let easing = 'cubic-bezier(.24,.04,.19,1)'
      if (rich) {
        node.curve = velocity ? spring((-velocity * node.duration) / shift) : restCurve
        easing = velocity ? timing(node.curve) : restTiming
      } else node.curve = null
      node.glide = node.animate(
        [{ transform: 'translateY(' + shift + 'px)' }, { transform: 'translateY(0px)' }],
        {
          duration: node.duration,
          delay: node.lag,
          fill: 'backwards',
          easing,
        },
      )
      if (entryStart != null) node.glide.startTime = entryStart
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
        // A wrapped word shares one continuous sweep. Only the fragments
        // intersecting its soft edge need a clipped gradient. The other
        // letters are solid but still lift, glow and settle independently.
        const fill = ink === 1 || edge >= w.extent + w.feather ? 'sung' : edge > 0 ? 'sweeping' : ''
        if (fill !== (w.fill || '')) {
          w.el.className = fill
          if (w.fill === 'sweeping') w.el.style.backgroundImage = ''
          w.fill = fill
        }
        if (fill === 'sweeping') {
          w.el.style.backgroundImage =
            'linear-gradient(90deg,var(--lyric-ink) ' +
            (edge - w.feather) +
            'px,var(--lyric-faint) ' +
            edge +
            'px)'
        }
        w.ink = ink
      }
      if (!reduced && this.cfg.lyricMotion !== 'light' && (y !== w.y || scale !== w.scale)) {
        w.y = y
        w.scale = scale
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
