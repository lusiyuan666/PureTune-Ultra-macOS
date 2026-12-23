const fs = require('node:fs')
const path = require('node:path')
const feed = require('./update-feed.cjs')
const installer = require('./update-install.cjs')
const day = 86400000
const channels = ['stable', 'beta']
function manager({
  home,
  current,
  target,
  notify,
  quit,
  lookup = feed.lookup,
  download = feed.download,
  install = installer,
  now = Date.now,
}) {
  const folder = path.join(home, 'Updates')
  const settings = path.join(folder, 'preferences.json')
  let saved = {}
  function ensureFolder() {
    try {
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
      if (!fs.lstatSync(folder).isDirectory()) throw Error()
    } catch {
      throw new feed.UpdateError('无法访问更新目录，请检查数据目录权限后重试。')
    }
  }
  try {
    ensureFolder()
    saved = JSON.parse(fs.readFileSync(settings, 'utf8')) || {}
  } catch {}
  const prefs = {
    channel: saved.channel === 'beta' ? 'beta' : 'stable',
    automatic: saved.automatic !== false,
  }
  for (const c of channels) {
    const s = saved[c] || {}
    prefs[c] = {
      attempted: Number.isSafeInteger(s.attempted) ? s.attempted : 0,
      checked: Number.isSafeInteger(s.checked) ? s.checked : 0,
      skip: typeof s.skip === 'string' ? s.skip : '',
      remind: Number.isSafeInteger(s.remind) ? s.remind : 0,
    }
  }
  function save() {
    ensureFolder()
    const temp = settings + '.' + require('node:crypto').randomUUID()
    try {
      fs.writeFileSync(temp, JSON.stringify(prefs), { mode: 0o600, flag: 'wx' })
      fs.renameSync(temp, settings)
    } catch {
      try {
        fs.unlinkSync(temp)
      } catch {}
      throw new feed.UpdateError('无法保存更新设置，请检查数据目录权限或磁盘空间。')
    }
  }
  let job = null,
    candidate = null,
    active = false,
    shuttingDown = false,
    startupTimer
  let state = { phase: 'idle' }
  // Record only allowlisted stage names. Network responses, URLs and error
  // messages must not enter a diagnostic export.
  const steps = { stable: [], beta: [] }
  const allowedSteps = new Set([
    'releases',
    'stable-mirror',
    'beta-feed',
    'limited',
    'cooldown',
    'verify-stable',
    'verify-beta',
    'signed-stable',
    'signed-beta',
  ])
  const view = () => ({
    ...state,
    channel: prefs.channel,
    steps: steps[prefs.channel].slice(),
    current,
    automatic: prefs.automatic,
    checked: prefs[prefs.channel].checked,
    skipped: prefs[prefs.channel].skip,
    release: candidate,
    mayInstall: !!target,
  })
  function send(data = {}, show = false) {
    state = data
    notify({ ...view(), show })
  }
  async function check(auto = false) {
    const c = prefs.channel,
      s = prefs[c]
    const previous = Math.max(s.checked, s.attempted)
    const age = now() - previous
    if (
      shuttingDown ||
      job ||
      active ||
      (auto &&
        (!prefs.automatic ||
          state.phase !== 'idle' ||
          (previous && age >= 0 && age < day) ||
          s.remind > now()))
    )
      return
    const ctrl = (job = new AbortController())
    candidate = null
    steps[c] = []
    send({ phase: 'checking' })
    try {
      if (auto) {
        s.attempted = now()
        save()
      }
      const r = await lookup(c, ctrl.signal, current, (step) => {
        if (job === ctrl && !ctrl.signal.aborted && steps[c].length < 16 && allowedSteps.has(step))
          steps[c].push(step)
      })
      ctrl.signal.throwIfAborted()
      const newer = feed.compare(r.version, current) > 0
      s.checked = now()
      if (s.skip && s.skip !== r.version) s.skip = ''
      save()
      if (newer) {
        candidate = r
        const ignored = auto && s.skip === r.version
        send({ phase: ignored ? 'skipped' : 'available' }, auto && !ignored && prefs.automatic)
      } else send({ phase: 'current', latest: r.version })
    } catch (e) {
      send(
        ctrl.signal.aborted
          ? { phase: 'idle' }
          : {
              phase: 'error',
              failureStage: state.phase,
              error: e instanceof feed.UpdateError ? e.message : '无法检查更新，请确认网络连接后重试。',
            },
      )
    } finally {
      job = null
    }
  }
  async function upgrade() {
    if (
      shuttingDown ||
      job ||
      active ||
      !candidate ||
      !target ||
      feed.compare(candidate.version, current) <= 0
    )
      return
    const release = candidate
    const ctrl = (job = new AbortController())
    send({ phase: 'downloading', bytes: 0, speed: 0 })
    try {
      ensureFolder()
      await install.preflight(target, release.size)
      let file, stage
      async function prepare(delta) {
        const part = delta ? { ...release.delta, version: release.version } : release
        const progress = (p) =>
          send({ ...p, delta, total: part.size, phase: p.verifying ? 'verifying' : 'downloading' })
        progress({ bytes: 0, speed: 0 })
        file = await download({ folder, release: part, signal: ctrl.signal, onProgress: progress })
        ctrl.signal.throwIfAborted()
        send({ phase: 'preparing', delta })
        return delta ? install.stageDelta(target, file, release) : install.stageImage(target, file, release)
      }
      if (release.delta?.from === current && install.stageDelta) {
        try {
          stage = await prepare(true)
        } catch {
          ctrl.signal.throwIfAborted()
          if (file) await fs.promises.unlink(file).catch(() => {})
        }
      }
      if (!stage) stage = await prepare(false)
      const nonce = await install.handoff(target, stage, home)
      active = true
      send({ phase: 'installing' })
      await fs.promises.unlink(file).catch(() => {})
      quit(nonce)
    } catch (e) {
      send(
        ctrl.signal.aborted
          ? { phase: 'paused' }
          : {
              phase: 'error',
              failureStage: state.phase,
              error: e instanceof feed.UpdateError ? e.message : '下载未完成，请检查网络或磁盘空间后继续。',
            },
      )
    } finally {
      job = null
    }
  }
  function act(op, value) {
    if (op === 'auto' && typeof value === 'boolean') {
      const prior = prefs.automatic
      prefs.automatic = value
      try {
        save()
      } catch (e) {
        prefs.automatic = prior
        throw e
      }
      send(state)
    }
    if (op === 'channel' && channels.includes(value) && !job && !active && prefs.channel !== value) {
      const prior = prefs.channel
      prefs.channel = value
      try {
        save()
      } catch (e) {
        prefs.channel = prior
        throw e
      }
      candidate = null
      send({ phase: 'idle' })
    }
    if (op === 'check') void check()
    if (op === 'install') void upgrade()
    if (op === 'pause' && ['checking', 'downloading'].includes(state.phase)) job?.abort()
    if ((op === 'skip' || op === 'later') && candidate && !job && !active) {
      const s = prefs[prefs.channel]
      if (op === 'skip') s.skip = candidate.version
      else {
        s.skip = ''
        s.remind = now() + day
      }
      save()
      send({ phase: op === 'skip' ? 'skipped' : 'available' })
    }
    return view()
  }
  return {
    act,
    check,
    upgrade,
    view,
    start() {
      if (startupTimer || shuttingDown) return
      startupTimer = setTimeout(() => check(true), 3000).unref()
    },
    closing() {
      if (state.phase === 'preparing') return false
      shuttingDown = true
      clearTimeout(startupTimer)
      if (!active) job?.abort()
      return true
    },
  }
}
module.exports = { manager }
