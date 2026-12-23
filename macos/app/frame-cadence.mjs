// 0 is native cadence. An unlisted faster display needs no new preset.
export const frameRates = Object.freeze([
  0, 30, 60, 90, 120, 144, 165, 180, 200, 240, 280, 300, 360, 480, 540,
])

export function frameBudget(selection, budget, saving) {
  const cap = frameRates.includes(selection) ? selection : 0
  if (saving || budget?.game) return 30
  if (budget?.fast === false) return Math.min(cap || 60, 60)
  return cap
}

// While waiting for a network seek the playback intent stays active but
// the stream is held. A quality lookup alone must not freeze the clock.
export const clockRunning = (state) => !!state.playing && !state.seekPending

// Keep the phase on capped displays (e.g. 120 on 144 Hz or 90 on 120 Hz).
// Resetting the deadline to now + period would round every interval up to
// a whole display cycle. A new deadline is evaluated only on a real frame.
export class FramePacer {
  reset() {
    this.next = this.limit = this.previous = undefined
  }
  due(t, limit, screenHz) {
    if (!limit || (screenHz > 0 && limit >= screenHz)) {
      if (this.limit) this.reset()
      return true
    }
    const step = 1000 / limit
    // Judge stalls by consecutive callbacks, not distance from the deadline.
    // A floating window may be on a 119.88 Hz display with a 120 Hz cap.
    // Its timestamps can straddle the deadline without any dropped frames.
    const interval = t - this.previous
    this.previous = t
    if (this.limit !== limit || interval >= 2 * step || interval < 0) {
      this.limit = limit
      this.next = t + step
      return true
    }
    if (interval === 0 || t + 0.25 < this.next) return false
    // Bound residual phase to one frame plus a quarter-frame jitter margin.
    // A slower display cannot build up an unbounded backlog.
    this.next = Math.max(this.next + step, t - step / 4)
    return true
  }
}

// Blend one correction over 40 ms of playback. A late audio sample may be
// further behind than the entire next display interval, especially above
// 120 Hz. Use elapsed time so the sweep never steps back between valid samples.
export function correctedElapsed(elapsedMs, correctionMs) {
  return elapsedMs + correctionMs * Math.min(1, elapsedMs / 40)
}

// Interpolate in the renderer, independently of the much lower audio IPC rate.
// The next sample corrects drift, seeks reset immediately and a stopped core
// cannot make the progress indicator play indefinitely.
export class PlaybackClock {
  constructor() {
    this.position = 0
    this.sync(0, false, 0)
  }
  read(now) {
    if (!this.playing) return this.position
    const elapsed = Math.max(0, Math.min(1000, now - this.tick))
    return this.position + correctedElapsed(elapsed, this.correctionMs) / 1000
  }
  sync(seconds, playing, now, discontinuity = false) {
    const point = Math.max(0, Number(seconds) || 0)
    // A stalled decoder may still publish its last position. Do not make
    // the bar bounce between that timestamp and a new extrapolation.
    const repeated = playing && this.requested && !discontinuity && point === this.sample
    if (repeated && now - this.tick < 40) return
    this.requested = playing
    this.sample = point
    const predicted = this.read(now)
    const drift = point - predicted
    const blend = !repeated && this.playing && playing && !discontinuity && Math.abs(drift) < 0.09
    this.position = blend ? predicted : point
    this.correctionMs = blend ? Math.max(-1.5, Math.min(1.5, drift * 1000 * 0.25)) : 0
    this.playing = playing && !repeated
    this.tick = now
  }
}

// Integrate elapsed time (540 CSS px/s). Preserve fractional pixels on
// integer scroll surfaces, and avoid a large jump when a drag resumes.
export class DragScrollClock {
  reset() {
    this.previous = undefined
    this.remainder = 0
    this.edge = 0
  }
  distance(now, edge) {
    if (!edge) {
      this.reset()
      return 0
    }
    if (this.edge !== edge) {
      this.remainder = 0
      this.edge = edge
    }
    const elapsed = this.previous == null ? 0 : Math.min(40, Math.max(0, now - this.previous))
    this.previous = now
    const pixels = elapsed * 0.54 + this.remainder
    const whole = Math.floor(pixels)
    this.remainder = pixels - whole
    return edge * whole
  }
}
