const fs = require('node:fs'),
  path = require('node:path')
const profiles = ['Extreme', 'Adaptive', 'Balanced', 'Game']
const defaults = {
  profile: 'Adaptive',
  detectFullscreen: true,
  switchForGames: true,
  restoreAfterGame: true,
  showResourceUsage: true,
  shareSystemPlayback: true,
  deferSystemCover: true,
  hideGameCaptions: true,
  hideFullCaptions: true,
  pinCaptions: true,
  programs: [],
  loginHidden: true,
  resumeAtLogin: true,
  presentation: 'auto',
}
function programs(names) {
  const unique = new Map()
  for (const name of Array.isArray(names) ? names : []) {
    if (typeof name !== 'string' || name.length > 255 || !/^[^/:\x00-\x1f]+\.app$/iu.test(name)) continue
    const key = name.normalize('NFC').toLowerCase()
    if (!unique.has(key)) unique.set(key, name)
    if (unique.size >= 64) break
  }
  return [...unique.values()]
}
function clean(raw = {}, legacy = {}) {
  const result = { ...defaults }
  for (const [k, x] of Object.entries(defaults))
    if (typeof x === 'boolean' && typeof raw?.[k] === 'boolean') result[k] = raw[k]
  result.profile = profiles.includes(raw?.profile)
    ? raw.profile
    : legacy?.backgroundSaver === false
      ? 'Extreme'
      : legacy?.deepSaver
        ? 'Game'
        : 'Adaptive'
  result.presentation = ['standard', 'vibrant', 'auto'].includes(raw?.presentation)
    ? raw.presentation
    : 'auto'
  result.programs = programs(raw?.programs)
  return result
}
function launchPolicy({ packaged, login, upgrade, openingFiles, explicit }, prefs) {
  const fromLogin = !!(packaged && login && !upgrade && !openingFiles && !explicit)
  return { hidden: fromLogin && prefs.loginHidden, resume: fromLogin && prefs.resumeAtLogin }
}
// Let Chromium coordinate actual layer-tree commits with the display. A
// display link on its own only asks macOS for a faster clock. Preserve flags
// and field trials provided by Electron or by the person launching the app.
function alignPresentation(commandLine, major) {
  if (!(major >= 14) || commandLine.hasSwitch('disable-gpu') || commandLine.hasSwitch('disable-gpu-vsync'))
    return
  const feature = 'VSyncAlignedPresentation'
  const listed = (value) =>
    value.split(',').some((entry) => entry.trim().replace(/^\*/, '').split(/[<:]/, 1)[0] === feature)
  const existing = commandLine.getSwitchValue('enable-features')
  if (listed(existing) || listed(commandLine.getSwitchValue('disable-features'))) return
  commandLine.appendSwitch('enable-features', existing ? existing + ',' + feature : feature)
}
function presentation(choice, { scale = 1, graphics = true, reduced = false, displays = true } = {}) {
  if (choice === 'standard') return { native: false, reason: '已选择标准窗口' }
  if (!displays) return { native: false, reason: '等待显示器可用' }
  if (reduced) return { native: false, reason: '系统减少透明度' }
  if (!graphics) return { native: false, reason: '图形加速受限' }
  if (choice === 'auto' && scale >= 1.5) return { native: false, reason: '高分辨率显示器使用标准窗口' }
  return { native: true, reason: '使用系统侧栏材质' }
}
// AppKit's own visibility is authoritative. A game on a different screen
// never forces a still-visible player into a background budget.
class Scenario {
  candidate = null
  since = 0
  held = false
  last = ''
  evaluate(prefs, window, front, now = performance.now()) {
    const { visible, suspended } = window
    const matched =
      !!front?.program &&
      prefs.programs.some(
        (n) => n.normalize('NFC').toLowerCase() === front.program.normalize('NFC').toLowerCase(),
      )
    const fullscreen = !!front?.fullscreen
    const hideCaption = !!(
      suspended ||
      (matched && prefs.hideGameCaptions) ||
      (fullscreen && prefs.hideFullCaptions)
    )
    const adaptive = prefs.profile === 'Adaptive'
    const key =
      adaptive && !visible && !suspended && (matched || (fullscreen && prefs.detectFullscreen))
        ? front.pid
        : null
    if (this.candidate !== key) {
      this.candidate = key
      this.since = now
    }
    const detected = !!key && now - this.since >= 2500
    if (detected) this.last = matched ? '已识别指定应用' : '已识别全屏应用'
    else if (!key && this.last) this.last = '已退出全屏或指定应用'
    if (!adaptive || !prefs.switchForGames || prefs.restoreAfterGame) this.held = false
    else if (detected) this.held = true
    const game = prefs.profile === 'Game' || (adaptive && prefs.switchForGames && (detected || this.held))
    return {
      game,
      detected,
      held: this.held,
      fast: prefs.profile === 'Extreme' || (adaptive && !game),
      saver: prefs.profile !== 'Extreme',
      hideCaption,
      summary: adaptive ? this.last : '',
    }
  }
}
function storage(dir) {
  const file = path.join(dir, 'runtime-options.json')
  let prefs
  try {
    prefs = clean(JSON.parse(fs.readFileSync(file, 'utf8')))
  } catch {}
  const save = (raw) => {
    const next = clean(raw)
    fs.writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600 })
    fs.renameSync(file + '.tmp', file)
    return (prefs = next)
  }
  return {
    get value() {
      return prefs || clean()
    },
    migrate(legacy) {
      if (!prefs) {
        const migrated = clean({}, legacy)
        try {
          save(migrated)
        } catch {
          prefs = migrated
        }
      }
      return prefs
    },
    async change(main, dialog, a) {
      const key = a?.key
      if (key === 'addProgram') {
        const result = await dialog.showOpenDialog(main, {
          title: '选择要识别的应用',
          properties: ['openFile', 'multiSelections'],
          filters: [{ name: 'macOS 应用', extensions: ['app'] }],
        })
        if (result.canceled) return prefs
        const names = programs([...prefs.programs, ...result.filePaths.map((f) => path.basename(f))])
        if (names.length === prefs.programs.length) throw Error('请选择尚未添加的应用，最多可添加 64 个')
        return save({ ...prefs, programs: names })
      }
      if (key === 'removeProgram' && prefs.programs.includes(a.text))
        return save({ ...prefs, programs: prefs.programs.filter((n) => n !== a.text) })
      if (
        (key === 'profile' && profiles.includes(a.text)) ||
        (key === 'presentation' && ['auto', 'standard', 'vibrant'].includes(a.text))
      )
        return save({ ...prefs, [key]: a.text })
      if (Object.hasOwn(defaults, key) && typeof defaults[key] === 'boolean' && typeof a.flag === 'boolean')
        return save({ ...prefs, [key]: a.flag })
      throw Error('无法保存该选项')
    },
  }
}
module.exports = { Scenario, clean, programs, storage, launchPolicy, presentation, alignPresentation }
