import { correctedElapsed } from './frame-cadence.mjs'

// Same millisecond timeline as LyricFollowMotion and KaraokeText on Windows.
// Keeping timing independent of the DOM also lets us test dropped frames and seeks.
export const focus = 0.43
export const positionTolerance = 0.9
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
  const displacement = adjacent ? delta : clamp(delta, -limit, limit)
  const extra = adjacent ? clamp((Math.abs(delta) / height - 0.12) * 1100, 0, 150) : 0
  // WPF uses Math.Round(double), which resolves exact midpoints to an even integer.
  const ms = extra % 2 === 0.5 ? Math.floor(extra) : Math.round(extra)
  const duration = Math.min(470 + ms, Math.trunc(clamp(interval * 0.74, 150, 620)))
  return {
    duration,
    limit,
    // Cap a distant step first so a rapid reversal keeps the outgoing row's offset.
    shift: (carry) => (adjacent ? delta + carry : clamp(displacement + carry, -limit, limit)),
    delay: (offset) => clamp(delta < 0 ? -offset : offset, 0, 5) * Math.min(22, Math.floor(duration / 22)),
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
    if (!this.moving) return this.value
    return this.value + correctedElapsed(clamp(now - this.anchor, 0, 85), this.correctionMs)
  }
  sync(ms, playing, now, reset = false) {
    const predicted = this.read(now)
    const stalled = !reset && playing && this.anchor != null && this.sample === ms
    if (stalled && now - this.anchor < 40) return
    const drift = ms - predicted
    const tracking = !reset && this.moving && playing && !stalled && Math.abs(drift) < 35
    this.value = tracking ? predicted : ms
    this.correctionMs = tracking ? drift * 0.25 : 0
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
    const words = line.words
    if (!words.length) return null
    start = words.reduce((t, w) => Math.max(t, w.startMs + w.durationMs), line.ms) + 450
  }
  return next.ms - start >= 4000 ? { start, end: next.ms } : null
}

// The next sentence may lead the audio by 120 ms. An unfinished syllable
// owns that interval. Precompute once so even very large lyric sets remain searchable.
export function cueTimes(lines) {
  const values=new Float64Array(lines.length)
  for(let i=0;i<lines.length;i++){
    const start = lines[i].ms, prev = lines[i - 1]
    let priorEnd = prev?.wordEnd
    if (priorEnd === undefined) {
      const last = prev?.words?.at(-1)
      priorEnd = last ? last.startMs + last.durationMs : -Infinity
    }
    values[i]=Math.max(i?values[i-1]:-Infinity,Math.min(start,Math.max(start-120,priorEnd)))
  }
  return values
}
export function lineAt(lines,ms,times) {
  let lo=0,hi=lines.length
  while(lo<hi){
    const mid=(lo+hi)>>>1
    if((times?.[mid]??lines[mid].ms)<=ms)lo=mid+1
    else hi=mid
  }
  let index=lo-1
  if(lines[index]?.isCredit){
    for(let i=index-1;i>=0&&lines[i].ms===lines[index].ms;i--)
      if(!lines[i].isCredit)return i
  }
  return index
}
export function seekStep(before,after,index,height,interval){
  if(!before.length || !after.length)return null
  const target=before.find(r=>r.index===index)||before.find(r=>after.some(a=>r.index===a.index))
  const common=target && after.find(r=>r.index===target.index)
  const shift=common?target.top-common.top:index>before.at(-1).index?
    before.at(-1).bottom-after[0].top:before[0].top-after.at(-1).bottom
  if (!Number.isFinite(shift) || Math.abs(shift) < positionTolerance) return null
  const duration=Math.min(Math.trunc(clamp(interval*.74,150,620)),190+Math.floor(100*Math.min(1,Math.abs(shift)/height)))
  return {shift,duration,joined:!common}
}
