// Same millisecond timeline as LyricFollowMotion and KaraokeText on Windows.
// Keeping timing independent of the DOM also lets us test dropped frames and seeks.
export const focus = 0.43
const clamp = (x, low, high) => Math.min(high, Math.max(low, x))
const smooth = (x) => x * x * (3 - 2 * x)
export const bands = [
  [0, 1],
  [5, 0.48],
  [6.4, 0.41],
  [7.2, 0.34],
  [8, 0.3],
  [8.6, 0.26],
  [9, 0.23],
  [9.5, 0.2],
]
export function step(delta, height, adjacent, interval) {
  const limit = Math.min(220, height * 0.35)
  const extra = adjacent ? Math.round(clamp((Math.abs(delta) / height - 0.12) * 1100, 0, 150)) : 0
  const duration = Math.min(470 + extra, Math.trunc(clamp(interval * 0.74, 150, 620)))
  return {
    duration,
    limit,
    shift: (carry) => (adjacent ? delta + carry : clamp(delta + carry, -limit, limit)),
    delay: (offset) => clamp(offset * Math.sign(delta), 0, 5) * Math.min(22, Math.floor(duration / 22)),
  }
}
export function syllable(elapsed, duration) {
  const delay = Math.min(duration * 0.14, 55)
  const tail = clamp(480 + duration * 0.32, 540, 880)
  const time = clamp(elapsed, 0, duration)
  const rise = smooth(Math.max(0, (time - delay) / (duration - delay)))
  const settle = smooth(clamp((elapsed - duration) / tail, 0, 1))
  const lift = rise * (1 - settle)
  return {
    ink: time / duration,
    scale: 1 + 0.006 * lift,
    y: 0.44 * rise + 0.56 * lift,
    done: elapsed >= duration + tail,
  }
}
export class WordClock {
  constructor() {
    this.value = 0
    this.moving = false
  }
  read(now) {
    return this.value + (this.moving ? clamp(now - this.anchor, 0, 85) : 0)
  }
  sync(ms, playing, now, reset = false) {
    const predicted = this.read(now)
    const stalled = !reset && playing && this.anchor != null && this.sample === ms
    if (stalled && now - this.anchor < 40) return
    this.value =
      !reset && this.moving && playing && !stalled && Math.abs(ms - predicted) < 35
        ? predicted + (ms - predicted) * 0.25
        : ms
    this.sample = ms
    this.anchor = playing ? now : null
    this.moving = playing && !stalled
  }
}

// Normalised damped step response. CSS linear() samples run on the
// compositor. Preserve incoming velocity when another cue interrupts.
export function spring(velocity = 0) {
  const speed = clamp(velocity, -1.5, 4)
  const response = (t) =>
    1 - Math.exp(-6.6 * t) * (Math.cos(5.2 * t) + ((6.6 - speed) / 5.2) * Math.sin(5.2 * t))
  const end = response(1)
  return Array.from({ length: 33 }, (_, n) => Number((response(n / 32) / end).toFixed(5)))
}
export function heldNote(elapsed, duration) {
  const base = syllable(elapsed, duration)
  const long = smooth(clamp((duration - 230) / 900, 0, 1))
  const onset = smooth(clamp(elapsed / Math.min(450, duration), 0, 1))
  const release = smooth(clamp((elapsed - duration) / (420 + long * 300), 0, 1))
  const weight = onset * (1 - release)
  return {
    ...base,
    y: weight * (0.68 + 0.6 * long),
    scale: 1 + weight * (0.009 + 0.018 * long),
    glow: Math.round(weight * (3 + long * 11) * 2) / 2,
    done: base.done && release === 1,
  }
}
export function voice(text) {
  const tag = text
    .match(/^\s*(?:【|\[|（|\()?\s*(男声?|女声?|合唱?|伴唱|和声|主唱|A|B|BGV)\s*(?:】|\]|）|\)|[:：])/iu)?.[1]
    ?.toUpperCase()
  if (!tag) return ''
  if (['女', '女声', 'B'].includes(tag)) return 'right'
  if (['伴唱', '和声', 'BGV'].includes(tag)) return 'backing'
  if (tag.startsWith('合')) return 'both'
  return 'left'
}
export function restWindow(line, next) {
  if (!next) return null
  let start = 0
  if (line) {
    // Unknown line duration can indicate a sustained note. Never replace
    // an untimed line with an inferred interlude.
    if (!line.words.length) return null
    start = line.words.reduce((t, w) => Math.max(t, w.startMs + w.durationMs), line.ms) + 450
  }
  return next.ms - start >= 4000 ? { start, end: next.ms } : null
}
