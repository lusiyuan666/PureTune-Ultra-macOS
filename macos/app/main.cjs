const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  nativeImage,
  clipboard,
  dialog,
  screen,
  ipcMain,
  protocol,
  session,
  shell,
  safeStorage,
  nativeTheme,
  globalShortcut,
  powerMonitor,
} = require('electron')
const path = require('node:path'),
  fs = require('node:fs'),
  crypto = require('node:crypto')
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')

const { Scenario, storage, launchPolicy, presentation, alignPresentation } = require('./runtime-policy.cjs')
const { sameRoute, applyProgress } = require('./playback-recovery.cjs')
const { setTimeout: pause } = require('node:timers/promises')
const captionBounds = require('./caption-bounds.cjs')
const { frameRates } = require('./frame-cadence.mjs')
const { prefix } = require('./text-limits.mjs')
const { artwork, releaseArtwork, smallCover, trimCache } = require('./artwork.cjs')
const title = 'PureTune Ultra'
app.setName(title)
// During Chromium shutdown the disk shader cache can block on background
// filesystem syncs after the windows and audio process have already exited.
// Keep GPU compositing and the in-process cache, avoid those persistent writes.
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache')
if (process.platform === 'darwin') alignPresentation(app.commandLine, parseInt(process.getSystemVersion(), 10))
app.setPath(
  'userData',
  path.resolve(app.commandLine.getSwitchValue('user-data-dir') || path.join(app.getPath('appData'), title)),
)
const home = app.getPath('userData')
const dir = path.join(home, 'Library')
fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
const resources = app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '../.build')
const maintain=require('./maintenance.cjs').maintenance(dir,app,session,require('./artwork.cjs'),dialog,rpc,()=>updates.view())
const skinFiles = require('./skin-files.cjs').storage(dir)
const media = require(path.join(resources, 'NowPlaying.node'))
const keyFile = path.join(dir, 'session.key')
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'pure-art',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
])
if (!app.requestSingleInstanceLock()) {
  app.quit()
  return
}
const albumArt=require('./artwork.cjs')
albumArt.setup(dir,rpc)
const { transitions, fit } = require('./window-state.cjs')
const runtime=storage(dir)
let scenario=new Scenario(),budget=scenario.evaluate(runtime.value,{visible:true},null)
let monitor,captionHidden=false,displayMode,startedAtLogin=false,explicitOpen=false,loginTrack
const launch=()=>launchPolicy({packaged:app.isPackaged,login:startedAtLogin,
  upgrade:app.commandLine.hasSwitch('pt-upgrade')||app.commandLine.hasSwitch('pt-update-failed'),
  openingFiles:files.length>0,explicit:explicitOpen||checkMode},runtime.value)
function getDisplay(bounds){
  try{
    if(screen.getAllDisplays().length)return bounds?screen.getDisplayMatching(bounds):screen.getPrimaryDisplay()
  }catch{}
  return null
}
function updatePresentation(){
  if(!main || main.isDestroyed() || quitting)return
  const display=getDisplay(main.getBounds())
  const mode=presentation(runtime.value.presentation,{
    scale:display?.scaleFactor,displays:!!display,
    graphics:gpuCompositing !== false,reduced:nativeTheme.prefersReducedTransparency
  })
  if(mode.native!==displayMode?.native){
    try{main.setVibrancy(mode.native?'sidebar':null)}
    catch{mode.native=false;mode.reason='当前显示环境使用标准窗口'}
  }
  displayMode=mode
}
function displayInfo(){
  const d=getDisplay(main.getBounds())
  return {hz:media.displayHz()||d?.displayFrequency||60,scale:d?.scaleFactor||1,displayMode}
}
let fullScreen, mini, menu, tint
let main,
  overlay,
  tray,
  child,
  latest,
  thumb,
  seq = 0,
  quitting = false,
  ready = false,
  files = [],
  lastLine = ''
// Before Chromium's first GPU update the reported capability can be a
// temporary software fallback. Re-evaluate on startup and GPU process restarts.
let gpuCompositing
app.on('gpu-info-update', () => {
  const status = app.getGPUFeatureStatus()?.gpu_compositing
  const enabled = status ? status.startsWith('enabled') : undefined
  if (enabled === gpuCompositing) return
  gpuCompositing = enabled
  if (!main || main.isDestroyed() || quitting) return
  updatePresentation()
  if (ready) send('display', displayInfo())
})
let upgradeExit, restoredUpgrade = false
const updates = require('./update-manager.cjs').manager({
  home,
  current: require('../package.json').version,
  target: app.isPackaged ? path.resolve(process.execPath, '../../..') : null,
  notify: (data) => send('update', data),
  quit: (nonce) => {
    upgradeExit = nonce
    app.quit()
  },
})
const checkMode = app.commandLine.hasSwitch('check-account')
let unlocked = false,
  unlocking
const { lyricReply } = require('./lyric-reply.cjs')
const pending = new Map()
const audioTypes = 'mp3 flac m4a m4b mp4 wav ogg aif aiff mp2 mp1 aac opus wma ncm'.split(' ')
const send = (kind, data) => {
  if (main && !main.isDestroyed()) main.webContents.send('event', kind, data)
}
const focus = () => {
  if (main) {
    explicitOpen=true
    if (main.isMinimized()) main.restore()
    showMain()
    main.focus()
  }
}
// Window occlusion notifications need not fire for a programmatic show or
// close in another Space. Apply these transitions synchronously as well.
function showMain() {
  fullScreen?.reopen()
  main.show()
  if (hidden) occluded = false
  hidden = false
  minimized = main.isMinimized()
  checkOcclusion(false)
  publishActivity()
}
function hideMain() {
  main.hide()
  hidden = true
  publishActivity()
}
let occluded = false, occlusionTimer, wakeVisibilityTimer, trimTimer, quietSince=0, reclaimedAt=-Infinity, attempted=false
function checkOcclusion(notify = true) {
  if (!main || quitting || main.isDestroyed()) return
  clearTimeout(occlusionTimer)
  if (!media.obscured()) {
    if (occluded) {
      occluded = false
      if (notify) publishActivity()
    }
  } else if (!occluded && !hidden && !minimized) {
    // Moving between Spaces and opening a sheet produce transient notifications.
    occlusionTimer = setTimeout(() => {
      if (!quitting && !hidden && !minimized && media.obscured()) {
        occluded = true
        publishActivity()
      }
    }, 1200)
  }
}
// On unlock or wake, AppKit can coalesce the occlusion change with another
// notification. Re-read the window state before resuming the display clock.
// If the lock overlay is still fading, check once more after the transition.
function restoreWindowActivity() {
  clearTimeout(wakeVisibilityTimer)
  checkOcclusion(false)
  if (occluded && !hidden && !minimized) {
    wakeVisibilityTimer = setTimeout(() => {
      if (occluded && !hidden && !minimized && !locked && !sleeping) checkOcclusion()
    }, 1200)
  }
  publishActivity()
}
function trimBackground() {
  if (quitting || activity().visible) return
  if(!budget.saver)return
  trimCache()
  if(budget.saver) send('trimInactive')
  const now=performance.now()
  const canTrim=(hidden || minimized || budget.detected) && !attempted && (!overlay || captionHidden) &&
    now-quietSince>=(budget.game?8000:18000) && now-reclaimedAt>=180000 && !latest?.active &&
    !latest?.resolving && (!latest?.playing || latest.position>3 && latest.duration-latest.position>10)
  if(canTrim){
    attempted=true
    const rss=app.getAppMetrics().reduce((n,p)=>n+p.memory.workingSetSize,0)
    if(rss>(budget.game?104:120)*1024){
      main.webContents.send('releaseIdle')
      reclaimedAt=now
    }
  }
  rpc('backgroundTrim',{flag:budget.game}).then(delay => {
    if (!quitting && !activity().visible && delay && budget.saver && !trimTimer){
      const pending=(budget.game?8000:18000)-(now-quietSince)
      if(!attempted&&pending>0)delay=Math.min(delay,pending+100)
      trimTimer=setTimeout(()=>{trimTimer=null;trimBackground()},delay)
    }
  }).catch(() => {})
}
let minimized = false,
  hidden = true,
  locked = false,
  sleeping = false
// An AppKit window can already be key and on screen before Electron delivers
// show (or even focus). A track selected in this interval must not inherit
// the background display budget or publish the new timeline prematurely.
function reconcileFocusedPlayer() {
  if ((!hidden && !minimized) || locked || sleeping || quitting || !main || main.isDestroyed()) return false
  if (!main.isFocused() || !main.isVisible() || main.isMinimized()) return false
  hidden = minimized = occluded = false
  checkOcclusion(false)
  publishActivity()
  return true
}
function activity() {
  const suspended = locked || sleeping
  return {
    mini: !!mini?.visible(),
    suspended,
    visible: !suspended && !hidden && !minimized && !occluded,
    low: media.lowPower(), budget, captionHidden, minimized, hidden, occluded,
  }
}
let frameCap = 0, motionTimer, miniTimer, captionTimer
function clearMotionTimer() {
  clearTimeout(motionTimer)
  motionTimer = null
}
function clearMiniTimer() {
  clearTimeout(miniTimer)
  miniTimer = null
}
function clearCaptionTimer() {
  clearTimeout(captionTimer)
  captionTimer = null
}
function syncDisplayLink(state = activity()) {
  const allowed = !quitting && !state.suspended && budget.fast && !budget.game && (!frameCap || frameCap > 60)
  const active = allowed && state.visible
  if (!active || state.low || latest?.playing) clearMotionTimer()
  if (!allowed || !state.mini || state.low || latest?.playing) clearMiniTimer()
  if (!allowed || state.low || captionHidden || !overlay?.isVisible()) clearCaptionTimer()
  const floating = !quitting && state.mini ? mini.nativeHandle() : null
  const captions = captionTimer ? overlay.getNativeWindowHandle() : null
  // Send only native handles from our own visible windows. The bridge
  // deduplicates requests per screen, preferring the main window.
  media.preferRefresh(
    active && (latest?.playing || motionTimer) ? frameCap : -1,
    frameCap,
    allowed && (latest?.playing || miniTimer) ? floating : null,
    captions,
  )
  if (floating) mini.screenRate(media.displayHz(floating))
}
// A paused floating player can reveal and hide its controls even when the
// main window is closed. Cover its 180 ms fade, then give up the display.
function miniMotion() {
  if (quitting || latest?.playing || !mini?.visible() || nativeTheme.shouldUseReducedMotion) return
  clearMiniTimer()
  miniTimer = setTimeout(() => {
    miniTimer = null
    syncDisplayLink()
  }, 300)
  syncDisplayLink()
}
// Desktop lyrics may be on a different display or be the only visible
// window. Request the display clock just for a change of line or browsing.
function captionMotion() {
  if (quitting || captionHidden || !overlay?.isVisible() || nativeTheme.shouldUseReducedMotion) return
  clearCaptionTimer()
  captionTimer = setTimeout(() => {
    captionTimer = null
    syncDisplayLink()
  }, 520)
  syncDisplayLink()
}
// A paused song has no playback clock. Cover the longest staggered entry
// (42 ms lead, five 21 ms offsets and 470 ms travel) with a bounded request.
function preferInteraction() {
  if (quitting || latest?.playing || !budget.fast || budget.game || (frameCap && frameCap <= 60)) return
  const state = activity()
  if (!state.visible || state.low || nativeTheme.shouldUseReducedMotion) return
  clearMotionTimer()
  motionTimer = setTimeout(() => {
    motionTimer = null
    syncDisplayLink()
  }, 760)
  syncDisplayLink(state)
}
function publishActivity() {
  if (!main || main.isDestroyed() || quitting) return
  refreshScenario()
  const state = activity()
  syncDisplayLink(state)
  systemPlayback.flushDeferred()
  // Desktop captions still need the renderer's lyric timeline when the main
  // window is closed. All other hidden windows can use Chromium throttling.
  main.webContents.setBackgroundThrottling(!state.visible && (((!overlay || captionHidden) && !state.mini) || state.suspended))
  if (state.visible || !budget.saver) {
    quietSince=0; attempted=false
    clearTimeout(trimTimer)
    trimTimer = null
  } else if (!trimTimer) {
    quietSince ||= performance.now()
    trimTimer = setTimeout(() => { trimTimer = null; trimBackground() }, budget.game?2500:5000)
  }
  send('activity', state)
}
function refreshScenario(){
  const state=activity(),p=runtime.value
  const watch=!state.suspended && (!!overlay&&(p.hideFullCaptions||p.hideGameCaptions&&p.programs.length) ||
    !state.visible && p.profile==='Adaptive' && (p.detectFullscreen||p.programs.length))
  const before=budget
  budget=scenario.evaluate(p,state,watch?media.foreground():null)
  if(before.game!==budget.game){clearTimeout(trimTimer);trimTimer=null;attempted=false}
  const hide=!!overlay&&budget.hideCaption
  if(captionHidden!==hide){
    captionHidden=hide
    if(overlay&&!overlay.isDestroyed()){
      if(hide)overlay.hide()
      else if(!overlay.webContents.isLoading())overlay.showInactive()
    }
  }
  clearTimeout(monitor)
  if(watch){
    monitor=setTimeout(()=>{
      if(quitting||main?.isDestroyed())return
      const old=JSON.stringify(budget)
      refreshScenario()
      if(old!==JSON.stringify(budget))publishActivity()
    },budget.detected?4500:2800)
    monitor.unref()
  }
}
function tryResumeLogin(){
  const key=loginTrack
  if(!key || !ready || quitting || locked || sleeping || controlsRevision || latest?.track?.key!==key ||
     !launch().resume || latest.playing || latest.resolving)return
  if(latest.track.source!==2 && fs.existsSync(keyFile)&&!unlocked)return
  loginTrack=null
  command('play')
}
const command = (op) => {
  if (op === 'restoreCaption') {
    if (!quitting && overlay?.isVisible() && !captionConfig.clickThrough) focus()
    return
  }
  if (op === 'occlusion') return checkOcclusion()
  if (op === 'power') return publishActivity()
  if (op === 'play' || op === 'pause') {
    if (!latest || (latest.resolving?latest.playWhenReady:latest.playing) === (op === 'play')) return
    op = 'toggle'
  }
  if (['toggle', 'previous', 'next'].includes(op)) {
    controlsRevision++
    rpc(op).catch((e) => send('notice', e.message))
  } else {
    focus()
    send('command', op)
  }
}
function openFiles() {
  if (!ready || !files.length) return
  const keys = files.splice(0)
  rpc('import', { keys })
    .then(async (r) => {
      const { songs } = await rpc('local')
      send('imported', r)
      const selected = songs.filter((t) => r.keys.includes(t.key))
      if (selected.length) await rpc('select', { key: selected[0].key, keys: selected.map((t) => t.key) })
    })
    .catch((e) => send('notice', e.message))
}
app.on('open-file', (e, file) => {
  e.preventDefault()
  explicitOpen=true
  files.push(file)
  setTimeout(openFiles, 150)
})
app.on('second-instance', focus)
app.on('activate', () => { if (ready || !launch().hidden) focus() })
app.on('window-all-closed', () => {})
app.on('before-quit', (event) => {
  if (quitting) return
  if (!updates.closing()) {
    event.preventDefault()
    send('notice', '正在验证更新，请稍候')
    return
  }
  quitting = true
  clearMotionTimer()
  clearMiniTimer()
  clearCaptionTimer()
  systemPlayback.cancel()
  media.preferRefresh(-1)
  clearTimeout(monitor);clearTimeout(trimTimer);clearTimeout(occlusionTimer)
  clearTimeout(wakeVisibilityTimer)
  if (child && child.exitCode === null && child.stdin.writable) {
    event.preventDefault()
    child.once('exit', () => app.quit())
    child.stdin.end(upgradeExit && !locked && !sleeping ? 'upgrade ' + upgradeExit + '\n' : 'quit\n')
    setTimeout(() => {
      child?.kill()
      app.quit()
    }, 2400).unref()
  }
})
function rpc(op, args = {}, onLyricPage) {
  return new Promise((resolve, reject) => {
    if (!child?.stdin.writable) return reject(Error('播放服务不可用，请重新启动'))
    const id = ++seq
    const timeout = setTimeout(
      () => {
        pending.delete(id)
        reject(Error('操作超时，请重试'))
      },
      ['import','mediaFolder','rescan'].includes(op) ? 600000 : 90000,
    )
    const lyrics = op === 'lyrics' && args?.compact ? lyricReply(onLyricPage) : null
    if (lyrics) args = { ...args, streamPages: true }
    pending.set(id, { resolve, reject, timeout, lyrics })
    child.stdin.write(JSON.stringify({ id, op, args }) + '\n')
  })
}
function restoreAccount(recovering = false) {
  if (unlocked || unlocking || !fs.existsSync(keyFile)) return
  unlocking = (async () => {
    try {
      const key = (await safeStorage.decryptStringAsync(fs.readFileSync(keyFile))).result
      if (quitting) return
      if (Buffer.from(key, 'base64').length !== 32) throw Error('invalid key')
      await rpc('unlock', { text: key, flag: true })
      unlocked = true
      send('accountRestored', true)
      if(!recovering)tryResumeLogin()
      if (app.commandLine.hasSwitch('check-saved')) for (const source of [0, 1]) await checkAccount(source)
    } catch {
      if (!quitting) send('accountRestored', false)
      if (!quitting) send('notice', '未解锁已保存的账号，本地音乐仍可使用。点登录可重试钥匙串授权。')
    }
  })().finally(() => {
    unlocking = null
  })
}
// Keep only acknowledged, idempotent local preferences. Never replay a
// request that may have mutated a remote playlist or sent listening history.
const localSettings = new Map()
let restarts = [],
  controlsRevision = 0
async function restartCore(snapshot, hadKey) {
  const now = Date.now()
  restarts = restarts.filter((n) => now - n < 60000)
  if (!ready || restarts.length >= 2) {
    send('notice', '播放服务无法稳定运行，请按 ⌘Q 后重新启动')
    return
  }
  restarts.push(now)
  const revision = controlsRevision
  await new Promise((r) => setTimeout(r, 300 * restarts.length))
  if (quitting) return
  await connect()
  const instance = child
  if (hadKey) {
    if (unlocking) await unlocking
    if (quitting || instance !== child) return
    restoreAccount(true)
    await unlocking
  }
  if (instance !== child || quitting) return
  for (const [op, args] of localSettings.values()) {
    if (quitting || instance !== child) return
    await rpc(op, args)
  }
  const init = await rpc('state')
  const same = !!snapshot?.track && init.state.track?.key === snapshot.track.key
  send('queue', init.queue)
  const current = () => !quitting && instance === child && revision === controlsRevision
  if (current() && same) {
    await rpc('volume', { value: snapshot.volume })
    if (current()) await rpc('seek', { value: snapshot.position })
  }
  const routeOK = await sameRoute(snapshot, init, current, rpc, pause)
  if (
    current() &&
    routeOK &&
    (!hadKey || unlocked || snapshot.track.source === 2) &&
    !sleeping &&
    !locked
  ) {
    await rpc('toggle')
  }
  if (instance !== child || quitting) return
  const { state } = await rpc('state')
  nowPlaying(state)
  send('state', state)
  send('recovered', state.playing)
}
async function connect() {
  const args = ['--data-dir', dir]
  // A notarization or signing change may cause macOS to ask for approval.
  // Bring up the local player first so that a pending sheet cannot time out
  // UpdateHelper. No saved credentials are sent to the renderer.
  child = spawn(path.join(resources, 'core', 'PureTuneCore'), args, { stdio: ['pipe', 'pipe', 'inherit'] })
  const instance = child
  child.stdin.on('error', () => {})
  child.on('error', (e) => send('notice', '播放服务启动失败，请检查安装包'))
  child.on('exit', () => {
    if (instance !== child) return
    for (const { reject, timeout } of pending.values()) {
      clearTimeout(timeout)
      reject(Error('播放服务已关闭'))
    }
    pending.clear()
    if (quitting) return
    const snapshot = latest,
      hadKey = unlocked || !!unlocking
    unlocked = false
    if (snapshot) {
      const paused = { ...snapshot, playing: false, resolving: false, active: false }
      nowPlaying(paused)
      send('state', paused)
    }
    restartCore(snapshot, hadKey).catch(() => send('notice', '播放服务恢复失败，请重新打开应用'))
  })
  createInterface({ input: child.stdout }).on('line', (line) => {
    if (child !== instance || instance.exitCode !== null || instance.signalCode) return
    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      return
    }
    if (msg.kind) {
      if (msg.kind === 'checkpoint') {
        applyProgress(latest, msg.data)
        return
      }
      if (msg.kind === 'state') nowPlaying(msg.data)
      if (msg.kind === 'time') {
        if (!applyProgress(latest, msg.data)) return
        mini?.time(msg.data)
      }
      send(msg.kind, msg.data)
      return
    }
    const request = pending.get(msg.id)
    if (!request) return
    try {
      if (msg.error) throw Error(msg.error)
      if (request.lyrics && Object.hasOwn(msg, 'lyricPage')) {
        request.lyrics.append(msg.index, msg.lyricPage)
        return
      }
      request.resolve(request.lyrics ? request.lyrics.finish(msg.data) : msg.data)
    } catch (error) {
      request.reject(error)
    }
    clearTimeout(request.timeout)
    pending.delete(msg.id)
  })
}
const { mediaState, deferSystemDetails, keepVisibleDuration, nativePublisher } = require('./media-state.cjs')
const updateSystem = nativePublisher((message) => media.update(message))
const systemPlayback = mediaState(
  (art, pendingDuration) => updateSystem(latest, art, pendingDuration),
  (pending, switching) => {
    if (quitting || !main || main.isDestroyed()) return false
    const { visible, low, suspended, mini: miniVisible } = activity()
    const handoff = switching && !suspended && (visible || miniVisible)
    const floating = !suspended && mini?.focused()
    return deferSystemDetails({
      pending,
      enabled: runtime.value.deferSystemCover,
      visible: visible || floating || handoff,
      focused: main.isFocused() || floating || handoff,
      fast: budget.fast,
      low,
      reduced: nativeTheme.shouldUseReducedMotion,
      cap: frameCap,
      hz: floating ? media.displayHz(mini.nativeHandle()) : media.displayHz(),
    })
  },
  () => {
    if (quitting || !main || main.isDestroyed() || !runtime.value.deferSystemCover || !budget.fast) return false
    const { visible, mini: miniVisible, suspended, low } = activity()
    if (suspended || (!visible && !miniVisible)) return false
    return keepVisibleDuration({
      enabled: runtime.value.deferSystemCover,
      profile: runtime.value.profile,
      // Preserve an active handoff when the new decoder has yet to confirm playback.
      playing: !!(latest?.playing || (latest?.resolving && latest?.playWhenReady)),
      fast: budget.fast,
      low,
      reduced: nativeTheme.shouldUseReducedMotion,
      cap: frameCap,
      mainHz: visible ? media.displayHz() : 0,
      miniHz: miniVisible ? media.displayHz(mini.nativeHandle()) : 0,
    })
  },
)
let coverEpoch = 0
function nowPlaying(state, artworkChanged = false) {
  const newCover = latest?.track?.key !== state.track?.key || latest?.track?.cover !== state.track?.cover
  if (newCover) {
    ++coverEpoch
    thumb = null
    tint = null
    releaseArtwork()
  }
  const changed = latest?.track?.key !== state.track?.key || latest?.playing !== state.playing
  const metadataChanged =
    newCover ||
    latest?.track?.name !== state.track?.name ||
    latest?.track?.artists !== state.track?.artists ||
    latest?.track?.album !== state.track?.album
  // Only state events reach the publisher. It compares them to the last
  // native snapshot because time events may already have moved latest.position.
  latest = state
  if (changed && !reconcileFocusedPlayer()) syncDisplayLink()
  if (changed) overlay?.webContents.send('playState', !!state.playing)
  if (!quitting && runtime.value.shareSystemPlayback && (state.track || changed))
    systemPlayback.update(state, thumb)
  if (!quitting && minimized && (newCover || artworkChanged)) refreshDockTile()
  if (newCover && !activity().visible && state.track?.cover) {
    const epoch = coverEpoch
    smallCover(state.track, rpc).then(image => {
      if (image && epoch === coverEpoch && !thumb && !quitting) {
        thumb = image
        nowPlaying(latest,true)
      }
    }).catch(() => {})
  }
  if (changed || metadataChanged || artworkChanged) quickMenu()
  mini?.update()
}
function refreshDockTile() {
  media.updateTile(thumb ? Buffer.from(thumb, 'base64') : null)
}
function quickMenu() {
  const items = [
    { label: latest?.track?.name || title, enabled: false },
    { label: '显示主窗口', click: focus },
    { type: 'separator' },
    { label: '上一首', click: () => command('previous') },
    { label: latest?.playing ? '暂停' : '播放', click: () => command('toggle') },
    { label: '下一首', click: () => command('next') },
    { type: 'separator' },
    { label: '桌面歌词', click: () => command('desktop') },
  ]
  if (thumb) items[0].icon = nativeImage.createFromBuffer(Buffer.from(thumb,'base64')).resize({width:22,height:22})
  app.dock.setMenu(Menu.buildFromTemplate(items))
  menu = Menu.buildFromTemplate([...items, { role: 'quit', label: '退出 ' + title }])
}
function menus() {
  const hot = (label, accelerator, op) => ({ label, accelerator, click: () => command(op) })
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: title,
        submenu: [
          { role: 'about', label: '关于 ' + title },
          { label: '检查更新…', click: () => command('checkUpdate') },
          hot('设置…', 'Cmd+,', 'settings'),
          { type: 'separator' },
          { role: 'services', label: '服务' },
          { type: 'separator' },
          { role: 'hide', label: '隐藏 ' + title },
          { role: 'hideOthers', label: '隐藏其他应用' },
          { role: 'unhide', label: '全部显示' },
          { type: 'separator' },
          { role: 'quit', label: '退出 ' + title },
        ],
      },
      {
        label: '文件',
        submenu: [
          hot('添加音乐文件…', 'Cmd+O', 'files'),
          hot('添加文件夹…', 'Cmd+Shift+O', 'folder'),
          { type: 'separator' },
          { role: 'close', label: '关闭窗口' },
        ],
      },
      {
        label: '编辑',
        submenu: ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'].map((role, i) => ({
          role,
          label: ['撤销', '重做', '剪切', '复制', '粘贴', '全选'][i],
        })),
      },
      {
        label: '播放',
        submenu: [
          hot('播放或暂停', 'Cmd+P', 'toggle'),
          hot('上一首', 'Cmd+Left', 'previous'),
          hot('下一首', 'Cmd+Right', 'next'),
          hot('调高音量', 'Cmd+Up', 'louder'),
          hot('调低音量', 'Cmd+Down', 'quieter'),
          hot('待播清单', 'Cmd+L', 'queue'),
        ],
      },
      {
        label: '显示',
        submenu: [
          hot('播放工具', 'Cmd+Shift+T', 'playTools'),
          hot('快速搜索', 'Cmd+K', 'quickSearch'),
          hot('搜索', 'Cmd+F', 'search'),
          hot('显示或隐藏侧栏', 'Cmd+Shift+S', 'collapse'),
          hot('沉浸歌词', 'Cmd+Shift+L', 'lyrics'),
          { label: '迷你播放器', accelerator: 'Cmd+Shift+M', click: () => openMini(true) },
          hot('桌面歌词', 'Cmd+Shift+D', 'desktop'),
          { label: '切换全屏', accelerator: 'Control+Command+F', click: () => fullScreen.request() },
        ],
      },
      {
        label: '窗口',
        role: 'windowMenu',
        submenu: [
          { role: 'minimize', label: '最小化' },
          { role: 'zoom', label: '缩放' },
          { role: 'front', label: '全部置于顶层' },
        ],
      },
      {
        label: '帮助',
        role: 'help',
        submenu: [
          {
            label: 'PureTune Ultra 项目主页',
            click: () => shell.openExternal('https://github.com/lusiyuan666/PureTune-Ultra-macOS'),
          },
        ],
      },
    ]),
  )
  app.setAboutPanelOptions({
    applicationName: title,
    applicationVersion: app.getVersion(),
    version: String(require('../package.json').macRevision),
    copyright: '© 2026 i-han9 · Ultra by lusiyuan666',
    credits: 'PureTune · MIT\nBASS © Un4seen Developments Ltd.\nQRC © Jixun Wu · Lucide icons',
  })
}
const prefs = { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true }
function restrict(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.on('will-attach-webview', (e) => e.preventDefault())
}
let activeShortcuts = []
app.on('will-quit', () => globalShortcut.unregisterAll())
let captionConfig = { style: 'immersive', size: 24, opacity: 92 }
let automaticOverlay = false
const captionPath = path.join(dir, 'caption.json')
let resize, savedCaption
try {
  savedCaption = JSON.parse(fs.readFileSync(captionPath, 'utf8'))
} catch {}
const captionLayout = captionBounds.restoreCaption(savedCaption)
function saveCaption(win) {
  if (win.isDestroyed()) return
  const { x, y } = win.getBounds()
  Object.assign(captionLayout, { x, y })
  try {
    fs.writeFileSync(captionPath, JSON.stringify(captionLayout))
  } catch {}
}
function captionSettings() {
  if (!overlay || overlay.isDestroyed()) return
  if (captionConfig.clickThrough) resize = null
  overlay.setIgnoreMouseEvents(!!captionConfig.clickThrough, { forward: true })
  overlay.webContents.send('appearance', { ...captionConfig, pinned: runtime.value.pinCaptions })
  overlay.webContents.send('playState', !!latest?.playing)
}
function placeCaption(center = false) {
  if (!overlay || overlay.isDestroyed() || (resize && !center)) return
  resize = null
  const current = overlay.getBounds()
  const size = captionLayout.sizes[captionConfig.style]
  const next = captionBounds.place(current, size, getDisplay(current)?.workArea || current, center)
  if (Object.keys(next).some((k) => next[k] !== current[k])) overlay.setBounds(next)
}

function resizeOverlay(win, value) {
  if (!value || value.style !== captionConfig.style) return
  if (value.phase === 'start') {
    if (!captionBounds.validEdge(value.edge)) return
    const current = win.getBounds()
    const area = getDisplay(current)?.workArea || current
    resize = { edge: value.edge, start: fit(current, area), area, style: value.style }
    return
  }
  if (!resize || !['move', 'end'].includes(value.phase)) return
  const next = captionBounds.resizeCaption(resize, value.dx, value.dy)
  if (next) {
    const current = win.getBounds()
    if (Object.keys(next).some((key) => current[key] !== next[key])) win.setBounds(next)
    captionLayout.sizes[resize.style] = { width: next.width, height: next.height }
  }
  if (value.phase === 'end') {
    resize = null
    saveCaption(win)
  }
}
function desktop(flag) {
  if (!flag) {
    overlay?.close()
    return false
  }
  if (overlay) return true
  const area = getDisplay(main.getBounds())?.workArea || main.getBounds()
  const size = captionLayout.sizes[captionConfig.style]
  const { x, y } = captionLayout
  const saved = Number.isFinite(x) && Number.isFinite(y)
  const bounds = {
    x: saved ? x : area.x + Math.round((area.width - size.width) / 2),
    y: saved ? y : area.y + area.height - size.height - 40,
    ...size,
  }
  overlay = new BrowserWindow({
    ...fit(bounds, saved ? getDisplay(bounds)?.workArea || area : area),
    frame: false,
    transparent: true,
    hasShadow: false,
    focusable: false,
    alwaysOnTop: runtime.value.pinCaptions,
    skipTaskbar: true,
    show: false,
    resizable: false,
    webPreferences: { ...prefs, preload: path.join(__dirname, 'caption.cjs') },
  })
  restrict(overlay)
  publishActivity()
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  const win = overlay
  media.watchCaption(win.getNativeWindowHandle())
  win.on('moved', () => { if (captionTimer) syncDisplayLink() })
  win.on('close', () => saveCaption(win))
  win.on('closed', () => {
    if (overlay !== win) return
    resize = null
    media.watchCaption(null)
    overlay = null
    publishActivity()
    send('overlay', false)
  })
  win.loadFile(path.join(__dirname, 'caption.html')).then(() => {
    if (overlay !== win || win.isDestroyed()) return
    placeCaption()
    captionSettings()
    if(!captionHidden)win.showInactive()
    overlay?.webContents.send('line', lastLine)
    mini?.send('caption', lastLine.current ?? lastLine.text)
  })
  return true
}
ipcMain.on('caption-tool', async (e, name, value) => {
  const win = overlay
  if (!win || win.isDestroyed() || e.sender !== win.webContents ||
      e.senderFrame !== win.webContents.mainFrame || captionConfig.clickThrough || quitting) return
  if (name === 'resize') return resizeOverlay(win, value)
  if (name === 'dismiss') return desktop(false)
  if (name === 'restore') return focus()
  if (['previous', 'toggle', 'next'].includes(name)) return command(name)
  if (name === 'pin') {
    try {
      const prefs = await runtime.change(main, dialog, { key: 'pinCaptions', flag: !runtime.value.pinCaptions })
      overlay?.setAlwaysOnTop(prefs.pinCaptions)
      captionSettings()
      send('captionPin', prefs.pinCaptions)
    } catch { send('notice', '无法保存桌面歌词置顶设置') }
    return
  }
  if (name === 'browse' && (value === 1 || value === -1) && captionConfig.style === 'immersive') {
    captionMotion()
    return send('captionTool', {name, value})
  }
  if (name === 'opacity' && Number.isInteger(value) && value >= 20 && value <= 100)
    return send('captionTool', {name, value})
  if (['style', 'translate', 'smaller', 'larger', 'lock'].includes(name))
    send('captionTool', {name})
})
async function checkAccount(source) {
  const result = await rpc('checkAccess', { source }).catch(() => ({}))
  console.log('Account check', source, JSON.stringify(result))
  const text = Object.entries({
    profile: '账号',
    playlists: '歌单',
    listRead: '歌单详情',
    daily: '每日推荐',
    lyrics: '歌词',
    decoded: '静音解码',
    ...(source === 0 ? { likes: '红心列表', cloud: '云盘首页' } : {}),
  })
    .map(([k, v]) => v + (result[k] ? ' ✓' : ' 待核对'))
    .join('   ')
  send('notice', text)
}
const allowed = new Set(
  'deviceLists deviceOpen deviceEdit deviceRestore libraryDetails rescan cloudPage cancelCloud cancelLogin qualityDetails sourceLock mediaStatus networkCheck offlineList cancelTransfer clearOffline songFiles originalReplay checkListening listenFocus listenCode mediaOption comments cancelComments lyricQuery matchSearch cancelMatch smartLibrary restoreLists tone setTone crossfade playTools audioDetails matchRate rememberVolume outputDevices setOutput searchArtists smartSource destinations pagePreview openList otherLikes syncOrder suggest recent cloudRecent cancelRecent reporting skinCodec stats bio collect albumSaved fade chorus state local forget lyrics profile qr poll logout mine discover charts new daily dailyChart radio cloud collection rank search list artist follow album likes heart create edit reorder select toggle previous next seek volume mode exclusive spectrum quality append soon move remove clear'.split(
    ' ',
  ),
)
ipcMain.handle('drop', (e, keys) => {
  if (e.sender !== main.webContents || !keys.every((k) => typeof k === 'string' && path.isAbsolute(k)))
    throw Error('文件无效')
  return rpc('import', { keys })
})
ipcMain.handle('invoke', async (e, op, a) => {
  if (e.sender !== main.webContents || e.senderFrame !== main.webContents.mainFrame) throw Error('未知窗口')
  if (op === 'lyrics' && a?.compact && Number.isSafeInteger(a.pageToken)) {
    const frame = e.senderFrame
    return rpc(op, a, (index, page) => {
      frame.send('event', 'lyricPage', { token: a.pageToken, index, page })
    })
  }
  if (op === 'motion') {
    preferInteraction()
    return true
  }
  if (op === 'libraryFile') return require('./library-files.cjs').libraryFiles(main,a,rpc,audioTypes,home)
  if (op === 'miniPlayer') return openMini(true)
  if (op === 'listenDetails') {
    const result = await rpc(op, a)
    if (a.text !== 'copy') return result
    if (typeof result !== 'string' || !result.startsWith('PureTune v')) throw Error('检查结果已过期')
    clipboard.writeText(result)
    return true
  }
  if(op==='maintenance')return maintain(main,a)
  if (op === 'fontFamilies') return media.fontFamilies()
  if (op === 'skinFile') return skinFiles.choose(main, rpc, a)
  if (op === 'update') {
    if (a.action === 'releases') return shell.openExternal(require('./update-feed.cjs').releases)
    return updates.act(a.action, a.value)
  }
  if (op === 'updateReady') {
    const token = app.commandLine.getSwitchValue('pt-upgrade')
    if (/^[0-9a-f-]{36}$/i.test(token)) {
      fs.writeFileSync(path.join(home, 'Updates', 'ready-' + token), 'ok', { mode: 0o600 })
    }
    if (app.isPackaged) updates.start()
    setImmediate(async () => {
      restoreAccount()
      if (!token || restoredUpgrade || controlsRevision || !latest?.track) return
      restoredUpgrade = true
      const t = latest.track
      if (t.source !== 2 && fs.existsSync(keyFile)) {
        await unlocking
        if (!unlocked) return
      }
      if (!quitting && !locked && !sleeping && !controlsRevision && latest?.track?.key === t.key)
        await rpc('resumeUpgrade',{text:token,key:t.key}).catch(() => {})
    })
    return token ? 'updated' : app.commandLine.hasSwitch('pt-update-failed') ? 'rollback' : ''
  }
  if(op==='runtimeOption'){
    const prefs=await runtime.change(main,dialog,a)
    if (!quitting && a.key === 'shareSystemPlayback') {
      // Drop pending start/loading notifications and details awaiting blur.
      // Re-enabling must publish the latest state, even for the same track.
      systemPlayback.cancel()
      if (!prefs.shareSystemPlayback) updateSystem({ track: null })
      else if (latest?.track) systemPlayback.update(latest, thumb)
    }
    if(a.key==='profile')scenario=new Scenario()
    if (a.key === 'pinCaptions' && overlay) {
      overlay.setAlwaysOnTop(prefs.pinCaptions)
      captionSettings()
    }
    if(a.key==='presentation')updatePresentation()
    publishActivity()
    return prefs
  }
  if (op === 'ready') {
    const prefs=runtime.migrate(a)
    ready = true
    publishActivity()
    openFiles()
    const init = await rpc('state')
    nowPlaying(init.state)
    if(launch().resume && init.state.track && !init.state.playing && !init.state.resolving){
      loginTrack=init.state.track.key
      setImmediate(tryResumeLogin)
    }
    return {
      ...init,runtime:prefs,...displayInfo(),
      restoring: fs.existsSync(keyFile) && !unlocked,
      update: updates.view(),
      checkMode,
      startup: app.isPackaged && app.getLoginItemSettings().openAtLogin,
      desktop: !!overlay,
      activity: activity(),
      revision: require('../package.json').macRevision,
    }
  }
  if (op === 'caption') {
    const text = (v) => prefix(typeof v === 'string' ? v : '', 500)
    const adjacent = (rows) => Array.isArray(rows) ? rows.slice(0, 16).map(text) : []
    lastLine = {
      text: text(a.text),
      title: text(a.title),
      before: adjacent(a.before),
      after: adjacent(a.after),
      active: Number.isSafeInteger(a.active) ? a.active : -1,
      revision: Number.isSafeInteger(a.revision) ? a.revision : 0,
    }
    lastLine.index = Number.isInteger(a.index) ? a.index : -1
    lastLine.browsing = !!a.browsing
    lastLine.current = lastLine.browsing ? prefix(String(a.current || ''), 500) : lastLine.text
    if (lastLine.index >= 0) captionMotion()
    overlay?.webContents.send('line', lastLine)
    mini?.send('caption', lastLine.current)
    return
  }
  if (op === 'desktop') {
    automaticOverlay = false
    return desktop(!!a.flag)
  }
  if (op === 'captionOptions') {
    const old = captionConfig.style
    captionConfig = {
      font: typeof a.font === 'string' && a.font.length < 256 ? a.font : '',
      style: a.style === 'classic' ? 'classic' : 'immersive',
      size: Math.max(14, Math.min(48, Number(a.size) || 24)),
      opacity: Math.max(20, Math.min(100, Number(a.opacity) || 92)),
      translate: !!a.translate,
      onMinimize: !!a.onMinimize,
      clickThrough: !!a.clickThrough,
    }
    if (overlay && old !== captionConfig.style) placeCaption(true)
    captionSettings()
    return
  }
  if (op === 'dataFolder') {
    const error = await shell.openPath(home)
    if (error) throw Error('无法打开应用数据目录')
    return
  }
  if (op === 'project') return shell.openExternal('https://github.com/lusiyuan666/PureTune-Ultra-macOS')
  if (op === 'metrics') {
    // Disk space is sampled on demand. Keep paths in the main process.
    const inspectBuffer = async () => {
      const { path: location, custom, missing } = await rpc('bufferLocation')
      const disk = await fs.promises.statfs(location).catch(async (error) => {
        if (custom || error.code !== 'ENOENT') throw error
        return fs.promises.statfs(dir)
      })
      return { custom, missing, freeMiB: Math.floor((disk.bavail * disk.bsize) / 1048576) }
    }
    const [cache, core, buffer] = await Promise.all([
      session.defaultSession.getCacheSize(),
      rpc('resources').catch(() => null),
      a?.flag === true ? inspectBuffer().catch(() => ({ unavailable: true })) : null,
    ])
    const processes=app.getAppMetrics()
    const ram=processes.reduce((n,p)=>n+p.memory.workingSetSize,0)
    const cpu=processes.reduce((n,p)=>n+(p.cpu?.percentCPUUsage||0),0)
    const update=updates.view()
    return {
      cache: Math.round(cache / 1048576),
      ram: Math.round(ram / 1024)+(core?.ram||0),
      cpu:cpu+(core?.cpu||0), core, budget, linkHz:media.linkHz(), linkTarget:media.linkTarget(),
      miniTarget:media.linkTarget(1), miniLinkHz:media.linkHz(1), captionTarget:media.linkTarget(2),
      ...displayInfo(),
      buffer,
      update: { channel: update.channel, phase: update.phase, checked: update.checked,
        failureStage: update.failureStage, steps: update.steps, version: update.release?.version || update.latest },
      pictures: { ...albumArt.stats?.(), memory: albumArt.usage() },
    }
  }
  if (op === 'clearCache') {
    await session.defaultSession.clearCache()
    releaseArtwork(true)
    return true
  }
  if (op === 'shortcuts') {
    const next = a.flag ? a.keys : []
    if (
      !Array.isArray(next) ||
      next.length > 5 ||
      next.some(
        (k) =>
          typeof k !== 'string' ||
          !/^(?:(?:Command|Option|Shift|Control)\+){2,4}(?:[A-Z0-9]|Space|Left|Right|Up|Down)$/.test(k),
      )
    )
      throw Error('快捷键需包含两个修饰键')
    const register = (values) => {
      globalShortcut.unregisterAll()
      return values.every((shortcut, i) =>
        globalShortcut.register(shortcut, () => {
          const cmd = ['toggle', 'previous', 'next', 'louder', 'quieter'][i]
          if (i < 3) command(cmd)
          else send('command', cmd)
        }),
      )
    }
    try {
      if (!register(next)) throw Error()
    } catch {
      register(activeShortcuts)
      throw Error('快捷键冲突，请重新设置')
    }
    activeShortcuts = next
    return true
  }
  if (op === 'spectrum') {
    const cap = frameRates.includes(a.cap) ? a.cap : 0
    delete a.cap
    if (frameCap !== cap) {
      frameCap = cap
      syncDisplayLink()
      systemPlayback.flushDeferred()
      mini?.send('cap', cap)
    }
    a.saver=budget.saver
    if (!activity().visible && !trimTimer) publishActivity()
  }
  if (op === 'artwork') {
    const t = latest?.track
    const epoch = coverEpoch
    const result = await artwork(t, a, rpc)
    if (epoch !== coverEpoch) return null
    if (!result || latest?.track?.key !== t.key || latest.track.cover !== t.cover) return null
    thumb = result.thumb
    const c = result.palette?.primary
    tint = c ? 'rgb(' + c.r + ' ' + c.g + ' ' + c.b + ')' : null
    nowPlaying(latest, true)
    return {
      palette: result.palette,
      surface: result.surface,
      scene: result.scene,
      sceneKey: result.sceneKey,
      ink: result.ink,
      dominant: result.dominant,
    }
  }
  if (op === 'fullscreen') {
    if (a?.text === 'escape') return fullScreen.exitIfPresented()
    fullScreen.request(typeof a.flag === 'boolean' ? a.flag : undefined)
    return
  }
  if (op === 'theme') {
    nativeTheme.themeSource = ['system', 'light', 'dark'].includes(a.text) ? a.text : 'system'
    return
  }
  if (op === 'startup') {
    if (!app.isPackaged) throw Error('请在安装的应用内设置登录启动')
    app.setLoginItemSettings({ openAtLogin: !!a.flag })
    return app.getLoginItemSettings().openAtLogin
  }
  if (op === 'reveal') {
    const file = await rpc('reveal', a)
    if (file) shell.showItemInFolder(file)
    return
  }
  if (op === 'tagCopy') {
    const file=await rpc('reveal',{key:a.key})
    const ext=path.extname(file)
    const result=await dialog.showSaveDialog(main,{title:'保存带标签的音频副本',defaultPath:path.join(path.dirname(file),path.basename(file,ext)+' · 已编辑'+ext),filters:[{name:'音频副本',extensions:[ext.slice(1)]}]})
    if(result.canceled||!result.filePath)return null
    if(fs.existsSync(result.filePath))throw Error('请使用新的文件名，避免覆盖原文件')
    const ok=await rpc('tagCopy',{key:a.key,keys:a.keys,to:result.filePath})
    if(!ok)throw Error('副本已保存，但未加入曲库，请检查文件格式')
    return true
  }
  if (op === 'cue') {
    const res=await dialog.showOpenDialog(main,{title:'选择 CUE 分轨表',properties:['openFile'],filters:[{name:'CUE',extensions:['cue']}]})
    if(res.canceled || !res.filePaths.length)return null
    const file=fs.realpathSync(res.filePaths[0])
    if(!fs.statSync(file).isFile())throw Error('请选择 CUE 文件')
    return rpc('cue',{text:file})
  }
  if (op === 'files' || op === 'folder') {
    const res = await dialog.showOpenDialog(main, {
      title: '添加到本地音乐',
      properties: [op === 'files' ? 'openFile' : 'openDirectory', 'multiSelections'],
      filters: op === 'files' ? [{ name: '音乐文件', extensions: audioTypes }] : [],
    })
    return res.canceled ? null : rpc('import', { keys: res.filePaths })
  }
  if (op === 'previewLists') {
    const result = await dialog.showOpenDialog(main, {
      title: '选择本机歌单备份',
      properties: ['openFile'],
      filters: [{ name: '歌单备份', extensions: ['json'] }],
    })
    if (result.canceled || !result.filePaths.length) return null
    const file = fs.realpathSync(result.filePaths[0])
    if (
      path.extname(file).toLowerCase() !== '.json' ||
      !fs.statSync(file).isFile() ||
      file.startsWith(fs.realpathSync(home) + path.sep)
    )
      throw Error('请选择应用数据目录以外的 JSON 备份文件')
    return rpc('previewLists', { text: file })
  }
  if (op === 'exportLists') {
    const result = await dialog.showSaveDialog(main, {
      title: '导出本机歌单备份',
      defaultPath: path.join(
        app.getPath('documents'),
        'PureTune-本机歌单-' + new Date().toISOString().slice(0, 10) + '.json',
      ),
      filters: [{ name: '歌单备份', extensions: ['json'] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    })
    if (result.canceled || !result.filePath) return null
    const output = path.join(fs.realpathSync(path.dirname(result.filePath)), path.basename(result.filePath))
    if (fs.existsSync(output) && !fs.lstatSync(output).isFile()) throw Error('请选择普通 JSON 文件')
    if (!output.endsWith('.json') || output.startsWith(path.resolve(home) + path.sep))
      throw Error('请在应用数据目录以外选择 JSON 文件')
    return rpc('exportLists', { text: output, flag: fs.existsSync(output) })
  }
  if (op === 'confirm') {
    const ans = await dialog.showMessageBox(main, {
      type: 'question',
      message: String(a.text),
      detail: String(a.detail || ''),
      buttons: ['取消', String(a.action || '继续')],
      defaultId: 0,
      cancelId: 0,
    })
    return ans.response === 1
  }
  if (op === 'logout' && !unlocked && fs.existsSync(keyFile)) throw Error('请先完成钥匙串授权')
  if (op === 'qr' && !unlocked) {
    if (fs.existsSync(keyFile)) {
      restoreAccount()
      await unlocking
      if (!unlocked) throw Error('请允许 PureTune Ultra 读取已保存的钥匙串凭据')
      throw Error('已重新载入保存的账号，请查看当前登录状态')
    }
    unlocking ??= (async () => {
      const key = crypto.randomBytes(32).toString('base64')
      fs.writeFileSync(keyFile, await safeStorage.encryptStringAsync(key), { mode: 0o600 })
      await rpc('unlock', { text: key })
      unlocked = true
    })().finally(() => (unlocking = null))
    await unlocking
  }
  if (op === 'poll' || op === 'qr') {
    const value = await rpc(op, a)
    if (checkMode && op === 'qr' && value) console.log('QR ready', a.source)
    if (checkMode && op === 'poll' && value.done) {
      console.log('Login confirmed', a.source)
      checkAccount(a.source)
    }
    return value
  }
  if (allowed.has(op)) {
    if (
      [
        'select',
        'exclusive',
        'setOutput',
        'toggle',
        'seek',
        'next',
        'previous',
        'volume',
        'clear',
        'remove',
      ].includes(op)
    )
      controlsRevision++
    const result = await rpc(op, a)
    if (op === 'heart' && latest?.track?.key === a.key) {
      latest.track.liked = !!result
      mini?.update()
    }
    if (op === 'mediaOption' && ['retry', 'retryForSession'].includes(a?.key)) {
      if (result.retryForSession)
        localSettings.set('retryForSession', ['mediaOption', { key: 'retryForSession', flag: true }])
      else localSettings.delete('retryForSession')
    }
    if (['fade', 'smartSource', 'spectrum', 'reporting'].includes(op))
      localSettings.set(op + (op === 'reporting' ? a.source : ''), [op, a])
    return result
  }
  throw Error('不支持的操作')
})
function openMini(floating = false) {
  if (!tray || !mini) return
  return mini.open(tray.getBounds(), floating).catch(() => send('notice', '迷你播放器暂不可用'))
}
app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  protocol.handle('pure-art', async (request) => {
    const url = new URL(request.url)
    if (url.hostname === 'custom') return skinFiles.asset(url)
    if(url.hostname==='album')return albumArt.album(url,request.signal)
    if(url.hostname!=='cover')return new Response(null,{status:404})
    const key = url.pathname.slice(1)
    if (!/^2-\d+$/.test(key)) return new Response(null, { status: 404 })
    const requested=Number(url.searchParams.get('size'))
    const value=[68,150,300,500,800,1200].includes(requested)?requested:1200
    const bytes = await rpc('art', { key,value }).catch(() => null)
    if (!bytes) return new Response(null, { status: 204 })
    const data = Buffer.from(bytes, 'base64')
    return new Response(data, {
      headers: {
        'Content-Type': data[0] === 137 ? 'image/png' : 'image/jpeg',
        'Cache-Control': 'private,max-age=1800',
        'Access-Control-Allow-Origin': '*',
      },
    })
  })
  startedAtLogin=!!(app.isPackaged && app.getLoginItemSettings().wasOpenedAtLogin)
  const { width, height } = getDisplay()?.workAreaSize||{width:1190,height:765}
  main = new BrowserWindow({
    width: Math.min(width, 1190),
    height: Math.min(height, 765),
    minWidth: 900,
    minHeight: 590,
    show: false,
    title,
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: 21, y: 18 },
    vibrancy: null,
    visualEffectState: 'active',
    webPreferences: { ...prefs, backgroundThrottling: false, preload: path.join(__dirname, 'preload.cjs') },
  })
  restrict(main)
  updatePresentation()
  fullScreen = transitions(main, send, hideMain)
  let layoutTimer
  function updateDisplays() {
    clearTimeout(layoutTimer)
    layoutTimer = setTimeout(() => {
      if (quitting || main.isDestroyed()) return
      updatePresentation()
      if (getDisplay() && !fullScreen.busy && !main.isFullScreen() && !main.isMinimized()) {
        const b = main.getBounds()
        const area = getDisplay(b)?.workArea||b
        if (
          b.y < area.y ||
          b.y > area.y + area.height - 40 ||
          b.x + b.width < area.x + 90 ||
          b.x > area.x + area.width - 90
        )
          main.setBounds(fit(b, area))
      }
      placeCaption()
      mini?.place()
      send('display',displayInfo())
      publishActivity()
    }, 200)
  }
  for (const event of ['display-metrics-changed', 'display-added', 'display-removed'])
    screen.on(event, updateDisplays)
  nativeTheme.on('updated',updateDisplays)
  main.on('moved',updateDisplays)
  powerMonitor.on('resume', updateDisplays)
  main.on('close', (e) => {
    if (quitting) return
    e.preventDefault()
    fullScreen.close()
  })
  main.on('show', () => {
    hidden = false
    occluded = false
    checkOcclusion()
    publishActivity()
  })
  main.on('focus', () => {
    if (!reconcileFocusedPlayer()) checkOcclusion()
  })
  // The old key window loses focus before AppKit assigns the new one.
  app.on('browser-window-blur', (_, win) => {
    if (!quitting && (win === main || mini?.owns(win))) systemPlayback.blur()
  })
  main.on('hide', () => {
    hidden = true
    publishActivity()
  })
  powerMonitor.on('lock-screen', () => {
    locked = true
    publishActivity()
  })
  powerMonitor.on('unlock-screen', () => {
    locked = false
    restoreWindowActivity()
    tryResumeLogin()
  })
  powerMonitor.on('suspend', () => {
    sleeping = true
    publishActivity()
  })
  powerMonitor.on('resume', () => {
    sleeping = false
    tryResumeLogin()
    rpc('playTools', { text: 'wake' }).catch(() => {})
    restoreWindowActivity()
  })
  main.on('minimize', () => {
    minimized = true
    refreshDockTile()
    publishActivity()
    if (!overlay && captionConfig.onMinimize) {
      automaticOverlay = true
      desktop(true)
      send('overlay', true)
    }
  })
  main.on('restore', () => {
    minimized = false
    occluded = false
    media.updateTile(null)
    checkOcclusion()
    publishActivity()
    if (automaticOverlay) {
      automaticOverlay = false
      desktop(false)
    }
  })
  main.on('ready-to-show', () => {
    if (!launch().hidden) showMain()
  })
  await connect()
  media.watchWindow(main.getNativeWindowHandle())
  media.listen(command)
  menus()
  const trayIcon = nativeImage
    .createFromPath(path.join(__dirname, 'generated/tray.png'))
    .resize({ width: 17, height: 17 })
  trayIcon.setTemplateImage(true)
  tray = new Tray(trayIcon)
  tray.setToolTip(title)
  mini = require('./mini-window.cjs').miniPlayer({
    dir,
    prefs,
    restrict,
    rpc,
    activity: publishActivity,
    moved: () => {
      syncDisplayLink()
      systemPlayback.flushDeferred()
    },
    motion: miniMotion,
    latest: () => ({ ...latest, cap: frameCap, thumb, tint, line: lastLine?.current ?? lastLine?.text }),
    controls: () => {
      controlsRevision++
    },
    showLyrics: () => {
      focus()
      send('command', 'openLyrics')
    },
    like: () => {
      if (latest?.track) send('command', 'heart:' + latest.track.key)
    },
  })
  tray.on('click', () => openMini())
  tray.on('right-click', () => tray.popUpContextMenu(menu))
  quickMenu()
  main.loadFile(path.join(__dirname, 'index.html'))
})
