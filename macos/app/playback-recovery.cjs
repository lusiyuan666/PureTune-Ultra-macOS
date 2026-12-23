// Audio notifications can be queued while the selected track changes.
// An old clock must not replace the new track's restart checkpoint.
function applyProgress(state, data) {
  if (!state?.track || data?.key !== state.track.key || !Number.isFinite(data.position) || data.position < 0)
    return false
  state.position = data.position
  return true
}

// Check the route again after restoring the volume and playhead. Core Audio
// may briefly report no default output while the old audio client exits.
// A real change, an exclusive route or any intervening user input cancels
// automatic resume. Never substitute the first available device.
async function sameRoute(snapshot, init, current, rpc, pause) {
  if (
    !snapshot?.playing ||
    snapshot.resolving ||
    snapshot.exclusive ||
    !snapshot.track ||
    init.state.exclusive ||
    snapshot.track.key !== init.state.track?.key ||
    snapshot.device !== init.state.device ||
    !current()
  )
    return false
  if (snapshot.device) {
    const list = await rpc('outputDevices')
    return (
      current() && list.selected === snapshot.device && list.devices.some((d) => d.id === snapshot.device)
    )
  }
  if (!(snapshot.route > 0) || (init.outputRoute && init.outputRoute !== snapshot.route)) return false
  for (const delay of [0, 75, 175]) {
    if (delay) await pause(delay)
    if (!current()) return false
    const { state, outputRoute } = await rpc('state')
    if (
      !current() ||
      state.exclusive ||
      state.device !== snapshot.device ||
      state.playing ||
      state.resolving ||
      state.track?.key !== snapshot.track.key
    )
      return false
    if (outputRoute) return outputRoute === snapshot.route
  }
  return false
}

module.exports = { sameRoute, applyProgress }
