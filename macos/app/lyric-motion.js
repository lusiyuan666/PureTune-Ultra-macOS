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
