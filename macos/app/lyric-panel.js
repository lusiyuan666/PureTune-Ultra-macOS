// Match the Windows entry spline, SineEase exit and ExponentialEase reversal.
// Sampling the easing by fraction of the duration keeps it independent of Hz.
const curve = (f) => {
  const points = Array.from({ length: 65 }, (_, i) => +f(i / 64).toFixed(6))
  return 'linear(' + points.join(',') + ')'
}
const sine = curve((t) => (1 - Math.cos(t * Math.PI)) / 2)
const expo = curve((t) => Math.expm1(-4.5 * t) / Math.expm1(-4.5))
const cubic = 'cubic-bezier(.333333,1,.666667,1)'

export class LyricPanel {
  constructor(panel, shell) {
    this.panel = panel
    this.shell = shell
    this.lists = [shell.querySelector('main'), shell.querySelector('#playlists')]
    this.restoreFrame = null
    const restore = () => this.restoreLists()
    document.addEventListener('keydown', restore, true)
    document.addEventListener('pointerdown', restore, true)
    document.addEventListener('visibilitychange', restore)
    panel.style.setProperty('--focus-expo', expo)
    this.motion = matchMedia('(prefers-reduced-motion: no-preference)')
    this.motion.addEventListener('change', () => {
      if (!this.motion.matches) this.finish()
    })
  }

  // Changing inert recalculates styles throughout the song and playlist
  // trees. Give the closing animation its first frame before reactivating
  // those descendants. Search and transport are interactive immediately.
  setActive(open, defer) {
    if (this.restoreFrame !== null) cancelAnimationFrame(this.restoreFrame)
    this.restoreFrame = null
    if (open || !defer) {
      for (const list of this.lists) list.inert = open
    } else {
      this.restoreFrame = requestAnimationFrame(() => {
        this.restoreFrame = requestAnimationFrame(() => this.restoreLists())
      })
    }
    this.shell.inert = open
    this.panel.inert = !open
  }

  // Input, navigation and a suspended window cannot wait for a display tick.
  restoreLists() {
    if (this.restoreFrame === null) return
    cancelAnimationFrame(this.restoreFrame)
    this.restoreFrame = null
    for (const list of this.lists) list.inert = false
  }

  // Classic mode does not paint the animated colour layer. If the user enables
  // immersive motion later, prepare that extra layer once as well.
  get usesColourLayer() {
    return document.documentElement.matches(
      ".flow.painted[data-lyric-motion='immersive']:not([data-lyrics='Solid'],[data-lyrics='Classic'])",
    )
  }

  get needsPreparation() {
    return !this.prepared || (!this.colourPrepared && this.usesColourLayer)
  }

  rememberLayers() {
    this.prepared = true
    if (this.usesColourLayer) this.colourPrepared = true
  }

  // Prepare during idle time while the panel is inert.
  // The filter hides the whole composite, including descendants with their
  // own visibility transitions. Do not keep the extra backing layers alive.
  prepare(allowed) {
    if (this.idle || this.flight || !this.needsPreparation || !this.motion.matches || !allowed()) return
    this.idle = requestIdleCallback(() => {
      this.idle = 0
      if (this.flight || !this.needsPreparation || !this.motion.matches || !allowed()) return
      this.rememberLayers()
      clearTimeout(this.release)
      this.panel.classList.add('preparing')
      this.release = setTimeout(() => this.discard(), 100)
    })
  }

  discard() {
    if (this.idle) cancelIdleCallback(this.idle)
    this.idle = 0
    if (!this.release) return
    clearTimeout(this.release)
    this.release = 0
    this.panel.classList.remove('preparing')
  }

  finish() {
    this.restoreLists()
    this.discard()
    this.stopControls()
    for (const a of this.flight || []) a.finish()
    for (const a of this.queueFlight || []) a.finish()
  }

  // Animate the shell and the cover separately. The normal stack stays in
  // layout while the queue is open, including during live window resizing.
  async queue(open, shown) {
    const sheet = this.panel.querySelector('#queuePanel')
    const cover = this.panel.querySelector('#coverSlot')
    const meta = this.panel.querySelector('#meta')
    const old = this.queueFlight
    const animate = shown && this.motion.matches && !document.hidden
    const compact = 'var(--queue-transform)'
    const rest = 'translate(0px, 0px) scale(1)'
    const startCover = animate && old ? getComputedStyle(cover).transform : open ? rest : compact
    const startSheet = animate && old ? Number(getComputedStyle(sheet).opacity) : Number(!open)
    const startMeta = animate && (old || this.controls) ? Number(getComputedStyle(meta).opacity) : Number(open)
    for (const a of old || []) a.cancel()
    for (const a of this.controls || []) if (a.effect.target === meta) a.cancel()
    document.body.classList.toggle('cover-queue', open)
    this.queueFlight = null
    if (!animate) {
      sheet.classList.remove('sliding')
      return
    }
    sheet.classList.add('sliding')
    const options = { duration: open ? 360 : 290, easing: cubic, fill: 'both' }
    const position = (opacity) => ({ opacity, transform: 'translateY(' + 15 * (1 - opacity) + 'px)' })
    const group = [
      cover.animate([{ transform: startCover }, { transform: open ? compact : rest }], {
        ...options,
        id: 'queue-cover',
      }),
      sheet.animate([position(startSheet), position(Number(open))], { ...options, id: 'queue-reveal' }),
      meta.animate([{ opacity: startMeta }, { opacity: Number(!open) }], { ...options, id: 'queue-credits' }),
    ]
    const time = document.timeline.currentTime
    if (time != null) for (const a of group) a.startTime = time
    this.queueFlight = group
    await Promise.allSettled(group.map((a) => a.finished))
    if (group !== this.queueFlight) return
    this.queueFlight = null
    sheet.classList.remove('sliding')
    for (const a of group) a.cancel()
  }

  // Read only on an actual reversal and before any style/layout writes.
  snapshot(open) {
    this.rememberLayers()
    this.discard()
    if (!this.flight) return open ? { opacity: 0, y: 36 } : { opacity: 1, y: 0 }
    const style = getComputedStyle(this.panel)
    return {
      opacity: Number(style.opacity),
      y: style.transform === 'none' ? 0 : new DOMMatrixReadOnly(style.transform).m42,
      reversed: true,
    }
  }

  stopControls() {
    for (const a of this.controls || []) a.cancel()
    this.controls = null
  }

  // Split toolbar, cover and lyric painting on a fresh opening. Never restart
  // the delayed controls over a reversal, focus mode or Reduce Motion.
  revealControls() {
    this.stopControls()
    if (!this.motion.matches) return
    const controls = Array.from(this.panel.querySelectorAll('#lyricTools, #lingo, #transport, #meta'), (el) =>
      el.animate(
        [
          { opacity: 0, visibility: 'hidden' },
          { opacity: 1, visibility: 'visible' },
        ],
        { id: 'controls-reveal', duration: 118, delay: 20, easing: 'ease-out', fill: 'backwards' },
      ),
    )
    // Start the 20 ms delay on the input frame even for clicks between two paints.
    const start = document.timeline.currentTime
    if (start != null) for (const animation of controls) animation.startTime = start
    this.controls = controls
    Promise.allSettled(controls.map((a) => a.finished)).then(() => {
      if (this.controls === controls) this.controls = null
    })
  }

  async move(open, from, shown) {
    for (const a of this.flight || []) a.cancel()
    const node = this.panel
    if (!this.motion.matches || !shown || document.hidden) {
      this.flight = null
      node.classList.remove('moving')
      return
    }
    const enter = open && !from.reversed
    node.classList.add('moving')
    const fade = node.animate([{ opacity: from.opacity }, { opacity: open ? 1 : 0 }], {
      id: 'panel-opacity',
      duration: enter ? 340 : open ? 240 : 190,
      easing: enter ? 'cubic-bezier(.25,.25,.25,1)' : open ? cubic : sine,
      fill: 'both',
    })
    const slide = node.animate(
      [
        { transform: 'translateY(' + from.y + 'px)' },
        { transform: open ? 'translateY(0)' : 'translateY(48px)' },
      ],
      {
        id: 'panel-translate',
        duration: enter ? 360 : open ? 260 : 220,
        easing: enter ? 'cubic-bezier(.25,.08,.24,1)' : open ? expo : sine,
        fill: 'both',
      },
    )
    const current = [fade, slide]
    // Use the input frame as the common origin. Waiting for the compositor
    // handoff can leave the first position on screen for an extra refresh.
    const start = document.timeline.currentTime
    if (start != null) for (const a of current) a.startTime = start
    this.flight = current
    await Promise.allSettled(current.map((a) => a.finished))
    if (this.flight !== current) return
    this.flight = null
    node.classList.remove('moving')
    for (const a of current) a.cancel()
  }
}
