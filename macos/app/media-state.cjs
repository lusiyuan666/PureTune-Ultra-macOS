// Showing a new system timeline can stall window submissions as the macOS
// media UI appears. On fast displays keep the real clock, state and titles
// current. Publish duration and artwork when the foreground session ends.
function canUseHighRefresh({ fast, low, reduced, cap }, hz) {
  return fast && !low && !reduced && (!cap || cap >= 120) && hz >= 119.5
}

function deferSystemDetails(options) {
  const { enabled, visible, focused, pending, hz } = options
  // Changing the display budget during a song must not wake the system UI.
  // An explicit preference change or leaving both player windows flushes it.
  return !!(enabled && visible && focused && (pending || canUseHighRefresh(options, hz)))
}

// Showing the native scrubber can stall compositing on another window of
// the same display. A window can keep animating while another app is
// focused. Release artwork independently. Adaptive releases a new duration
// on a real pause outside the player. Extreme also protects paused motion.
// Hidden windows contribute zero. A previously sent duration stays intact.
function keepVisibleDuration(options) {
  const { enabled, profile, mainHz = 0, miniHz = 0 } = options
  const active = profile === 'Extreme' || (profile === 'Adaptive' && options.playing)
  return !!(enabled && active && canUseHighRefresh(options, Math.max(mainHz, miniHz)))
}

// Audio ticks can arrive before the state announcing a seek. Compare the
// new playhead to the media center's own published clock, never to the most
// recent audio tick. Project only fields used by the native media center.
function nativePublisher(send, now = () => performance.now()) {
  let last, publishedAt, lastSeekRevision
  return (state, art, deferDuration = false) => {
    if (!state.track) {
      last = undefined
      send('{"track":null}')
      return
    }
    const { key, name, artists, album } = state.track
    const { playing, seekPending, position } = state
    const duration = deferDuration ? undefined : state.duration
    const time = now()
    if (
      last &&
      last.track.key === key &&
      last.track.name === name &&
      last.track.artists === artists &&
      last.track.album === album &&
      last.art === art &&
      last.playing === playing &&
      last.seekPending === seekPending &&
      lastSeekRevision === state.seekRevision &&
      last.duration === duration &&
      (playing && !seekPending
        ? Math.abs(position - last.position - (time - publishedAt) / 1000) < 0.1
        : position === last.position)
    )
      return
    publishedAt = time
    lastSeekRevision = state.seekRevision
    last = { track: { key, name, artists, album }, playing, seekPending, position, duration, art }
    send(JSON.stringify(last))
  }
}

function mediaState(publish, defer = () => false, keepDuration = () => false) {
  let timer,
    blurTimer,
    playing = false,
    loading = false,
    withheld = false,
    shownKey,
    timedKey,
    key,
    picture
  function cancelTimer() {
    clearTimeout(timer)
    timer = null
  }
  // Moving between player windows or opening a short-lived popup can
  // briefly take away focus. Avoid asking macOS to animate a new timeline
  // during the handoff. Visibility and explicit preferences still win.
  function blur() {
    if (!key || !(withheld || timer)) return
    clearTimeout(blurTimer)
    blurTimer = setTimeout(() => {
      blurTimer = null
      flushDeferred()
    }, 360)
  }
  function cancel() {
    cancelTimer()
    clearTimeout(blurTimer)
    blurTimer = null
    playing = loading = withheld = false
    shownKey = timedKey = key = picture = undefined
  }
  function deliver() {
    // A song may have a duration without an image. Remember the two fields
    // separately so that a seek after focus returns never removes either.
    const needsTime = !!key && timedKey !== key
    const needsArt = !!(key && picture && shownKey !== key)
    const delay = (needsTime || needsArt) && defer(withheld, !!blurTimer)
    const deferDuration = needsTime && (delay || keepDuration())
    const deferArt = needsArt && delay
    withheld = deferDuration || deferArt
    timedKey = deferDuration ? undefined : key
    shownKey = picture && !deferArt ? key : undefined
    publish(deferArt ? null : picture, deferDuration)
  }
  function flushDeferred() {
    if (!withheld || timer || defer(true, !!blurTimer)) return
    // Repeated visibility notifications must not republish the same cover.
    if ((picture && shownKey !== key) || !keepDuration()) deliver()
  }
  function update(state, art) {
    if (key !== state.track?.key) withheld = false
    key = state.track?.key
    picture = state.track ? art : null
    const active = !!(state.track && state.playing)
    // A quick change of decoder is not a user pause. If loading takes longer
    // than 120 ms, expose the pending track and its stopped clock. Repeated
    // artwork, progress or queue events must never extend this deadline.
    if (state.track && state.resolving && !state.seekPending && state.playWhenReady && !active) {
      if (!loading) {
        loading = true
        cancelTimer()
        timer = setTimeout(() => {
          timer = null
          playing = false
          deliver()
        }, 120)
      } else if (!timer) deliver()
      return
    }
    if (loading) cancelTimer()
    loading = false
    if (active && !playing) {
      // Suppress a start followed immediately by pause or cancellation.
      if (!timer)
        timer = setTimeout(() => {
          timer = null
          playing = true
          deliver()
        }, 80)
      return
    }
    cancelTimer()
    playing = active
    deliver()
  }
  return { update, cancel, blur, flushDeferred }
}
module.exports = { mediaState, deferSystemDetails, keepVisibleDuration, nativePublisher }
