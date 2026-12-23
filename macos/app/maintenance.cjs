const fs = require('node:fs'),
  fsp = fs.promises,
  path = require('node:path')
const { frameRates } = require('./frame-cadence.mjs')
const MB = 1024 * 1024
const defaults = { web: 256, covers: 12, lyrics: 64 }
const choices = { web: [64, 128, 256, 512], covers: [4, 8, 12, 24], lyrics: [16, 32, 64, 128] }
function limits(data = {}) {
  return Object.fromEntries(
    Object.keys(defaults).map((k) => [k, choices[k].includes(data?.[k]) ? data[k] : defaults[k]]),
  )
}
function load(dir) {
  try {
    return limits(JSON.parse(fs.readFileSync(path.join(dir, 'cache-policy.json'), 'utf8')))
  } catch {
    return { ...defaults }
  }
}
const lyricFile = /^(?:online-[A-F0-9]{64}|[A-F0-9]{16})\.json$/
async function scan(dir) {
  const root = path.join(dir, 'Lyrics')
  const entries = []
  const stat = await fsp.lstat(root).catch(() => null)
  if (!stat?.isDirectory()) return entries
  for (const item of await fsp.readdir(root, { withFileTypes: true })) {
    if (!item.isFile() || !lyricFile.test(item.name)) continue
    const file = path.join(root, item.name)
    const meta = await fsp.lstat(file).catch(() => null)
    if (!meta?.isFile() || meta.size > 4 * MB) continue
    entries.push({ file, name: item.name, size: meta.size, time: meta.mtimeMs, ino: meta.ino })
  }
  return entries.sort((a, b) => a.time - b.time)
}
async function trim(dir, bytes) {
  const entries = await scan(dir)
  let total = entries.reduce((sum, v) => sum + v.size, 0),
    removed = 0
  for (const f of entries) {
    if (total <= bytes) break
    try {
      const data = JSON.parse(await fsp.readFile(f.file, 'utf8'))
      if (data.Manual !== false || !Array.isArray(data.Lines)) continue
      const now = await fsp.lstat(f.file)
      if (!now.isFile() || now.mtimeMs !== f.time || now.ino !== f.ino) continue
      await fsp.unlink(f.file)
      total -= f.size
      removed++
    } catch {}
  }
  return { total, removed }
}
const enums = {
  palette: ['adaptive', 'RosePaper', 'Porcelain', 'DynamicLight', 'Carbon', 'PureBlack', 'Dynamic'],
  theme: ['dark', 'light', 'system'],
  lyricMotion: ['classic', 'immersive', 'light'],
  sweep: [0,1,2],
  profile:['Adaptive','Balanced','Extreme','Game'],
  presentation:['auto','standard','vibrant'],
  backdrop: ['classic', 'cover', 'art', 'solid', 'color'],
  captionStyle: ['immersive', 'classic'],
  glass: [0, 1, 2],
  fps: frameRates,
  rowHeight: [46, 56, 66],
}
const switches =
  'motion contrast opaque energySaver backgroundSaver estimate pulse roman translate blurEnabled autoHide hideLyrics hideCover hideArtist hideAlbum visualizer'.split(
    ' ',
  )
function settings(raw) {
  const result = {}
  for (const [k, values] of Object.entries(enums)) if (values.includes(raw?.[k])) result[k] = raw[k]
  for (const k of switches) if (typeof raw?.[k] === 'boolean') result[k] = raw[k]
  for (const [k, min, max] of [
    ['delay', -600, 600],
    ['size', 70, 160],
    ['blur', 0, 200],
    ['captionSize', 12, 64],
    ['classicCaptionSize', 14, 48],
    ['immersiveCaptionSize', 14, 48],
    ['captionOpacity', 20, 100],
  ]) {
    if (Number.isInteger(raw?.[k]) && raw[k] >= min && raw[k] <= max) result[k] = raw[k]
  }
  if (
    Array.isArray(raw?.hotkeys) &&
    raw.hotkeys.length === 5 &&
    new Set(raw.hotkeys).size === 5 &&
    raw.hotkeys.every(
      (k) =>
        typeof k === 'string' &&
        /^(?:(?:Command|Option|Shift|Control)\+){2,4}(?:[A-Z0-9]|Space|Left|Right|Up|Down)$/.test(k),
    )
  )
    result.hotkeys = raw.hotkeys
  const validKey=/^[012]--?\d{1,20}(?:-cloud-\d{1,20}-[\da-fA-F]{12})?$/
  if(raw?.songSweep && typeof raw.songSweep==='object')
    result.songSweep=Object.fromEntries(Object.entries(raw.songSweep).filter(([id,v])=>validKey.test(id)&&[0,1,2].includes(v)).slice(0,10000))
  if(Array.isArray(raw?.hiddenNav))
    result.hiddenNav=[...new Set(raw.hiddenNav.filter(k=>['home','daily','local','smart','devices','offline','recent','likes','collection','radio','rank','queue','cloud'].includes(k)))]
  if (raw?.offset && typeof raw.offset === 'object')
    result.offset = Object.fromEntries(
      Object.entries(raw.offset)
        .filter(([k, v]) => validKey.test(k) && Number.isInteger(v) && Math.abs(v) <= 600)
        .slice(0, 10000),
    )
  return result
}
async function preferenceFile(raw, rpc) {
  const prefs = settings(raw)
  if (raw?.skin) {
    const codec = await rpc('skinCodec', {
      text: JSON.stringify({ Format: 1, Theme: { Name: '备份搭配', Profile: raw.skin } }),
    })
    prefs.skin = JSON.parse(codec).Theme.Profile
  } else if (raw?.skin === null) prefs.skin = null
  return prefs
}
async function backupLyrics(dir) {
  const manual = []
  let size = 0
  for (const f of await scan(dir)) {
    const text = await fsp.readFile(f.file, 'utf8').catch(() => null)
    if (!text) continue
    let data
    try {
      data = JSON.parse(text)
    } catch {
      continue
    }
    if (!data?.Manual) continue
    size += f.size
    if (size > 24 * MB) throw Error('手动匹配歌词超过 24 MB，请先整理后再备份')
    manual.push([f.name, text])
  }
  return manual
}
function validateLyrics(rows) {
  if (!Array.isArray(rows) || rows.length > 10000) throw Error('无法识别歌词备份')
  for (const item of rows) {
    if (
      !Array.isArray(item) ||
      item.length !== 2 ||
      typeof item[0] !== 'string' ||
      !lyricFile.test(item[0]) ||
      typeof item[1] !== 'string' ||
      Buffer.byteLength(item[1]) > 4 * MB
    )
      throw Error('无效的歌词条目')
    const data = JSON.parse(item[1])
    if (
      data.Manual !== true ||
      !Array.isArray(data.Lines) ||
      data.Lines.length > 10000 ||
      data.Lines.some((row) => typeof row?.Text !== 'string' || !Array.isArray(row.Words))
    )
      throw Error('无效的歌词条目')
  }
  return rows
}
async function restoreLyrics(dir, rows) {
  validateLyrics(rows)
  const root = path.join(dir, 'Lyrics')
  await fsp.mkdir(root, { recursive: true })
  if (!(await fsp.lstat(root)).isDirectory()) throw Error('请检查歌词目录')
  let count = 0
  for (const [name, data] of rows) {
    try {
      await fsp.writeFile(path.join(root, name), data, { flag: 'wx', mode: 0o600 })
      count++
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
  }
  return count
}
function maintenance(dir, app, session, artwork, dialog, rpc, updateView=()=>({})) {
  const policy = load(dir)
  app.commandLine.appendSwitch('disk-cache-size', String(policy.web * MB))
  artwork.setLimit(policy.covers * MB)
  let busy = null
  function maintain() {
    if (!busy)
      busy = trim(dir, policy.lyrics * MB)
        .catch(() => null)
        .finally(() => (busy = null))
    return busy
  }
  const timer = setInterval(maintain, 30 * 60000)
  timer.unref()
  app.whenReady().then(maintain)
  async function status() {
    const lyric = await maintain()
    return {
      limits: { ...policy },
      web: await session.defaultSession.getCacheSize(),
      covers: artwork.usage(),
      coverDisk:artwork.stats?.()?.bytes||0,
      lyrics: lyric?.total ?? 0,
    }
  }
  async function save(main, data, name) {
    const dest = await dialog.showSaveDialog(main, {
      title: '导出到本机',
      defaultPath: name,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    })
    if (dest.canceled || !dest.filePath) return false
    const text = JSON.stringify(data)
    if (Buffer.byteLength(text) > 32 * MB) throw Error('备份超出容量限制')
    try {
      await fsp.writeFile(dest.filePath, text, { mode: 0o600, flag: 'wx' })
    } catch (e) {
      if (e.code === 'EEXIST') throw Error('请选择新的文件名，现有文件已保留')
      throw e
    }
    return true
  }
  let pending = null
  return async (main, a) => {
    switch (a.action) {
      case 'status':
        return status()
      case 'limits': {
        const next = limits(a.values)
        await fsp.writeFile(path.join(dir, 'cache-policy.json'), JSON.stringify(next), { mode: 0o600 })
        Object.assign(policy, next)
        artwork.setLimit(policy.covers * MB)
        await busy
        return status()
      }
      case 'trim':
        if (a.kind === 'web') await session.defaultSession.clearCache()
        else if (a.kind === 'covers') {artwork.releaseArtwork(true);await artwork.clearFiles?.()}
        else if (a.kind === 'lyrics') {
          await busy
          await trim(dir, 0)
        }
        return status()
      case 'report': {
        const output = await rpc('audioDetails').catch(() => ({}))
        const { channel, phase, failureStage, checked, steps } = updateView()
        const clean = {
          updates: { channel, phase, failureStage, checked, steps },
          pictures:artwork.stats?.(),
          core:await rpc('resources').catch(()=>null),
          version: app.getVersion(),
          arch: process.arch,
          os: process.getSystemVersion(),
          runtime: process.versions.electron,
          uptime: Math.round(process.uptime()),
          cache: await status(),
          processes: app
            .getAppMetrics()
            .map((p) => ({ type: p.type, ramKiB: p.memory.workingSetSize, cpu: p.cpu.percentCPUUsage })),
          audio: {
            source: output.source,
            rate: output.rate,
            bits: output.bits,
            channels: output.channels,
            exclusive: output.exclusive,
          },
        }
        return save(main, clean, 'PureTune-Diagnostics-' + Date.now() + '.json')
      }
      case 'export':
        return save(
          main,
          {
            format: 'PureTune-Mac-1',
            preferences: await preferenceFile(a.values, rpc),
            lyrics: await backupLyrics(dir),
          },
          'PureTune-Preferences-' + Date.now() + '.json',
        )
      case 'preview': {
        pending = null
        const res = await dialog.showOpenDialog(main, {
          title: '预览偏好备份',
          properties: ['openFile'],
          filters: [{ name: '偏好备份', extensions: ['json'] }],
        })
        if (res.canceled) return null
        const file = res.filePaths[0],
          stat = await fsp.lstat(file)
        if (!stat.isFile() || stat.size > 32 * MB) throw Error('请选择小于 32 MB 的偏好备份')
        const raw = JSON.parse(await fsp.readFile(file, 'utf8'))
        if (raw.format !== 'PureTune-Mac-1') throw Error('无法识别此备份')
        const prefs = await preferenceFile(raw.preferences, rpc),
          rows = validateLyrics(raw.lyrics)
        const ticket = require('node:crypto').randomUUID()
        pending = { ticket, prefs, rows }
        return {
          ticket,
          fields: Object.keys(prefs).length,
          offsets: Object.keys(prefs.offset || {}).length,
          lyrics: rows.length,
        }
      }
      case 'restore': {
        if (!pending || a.ticket !== pending.ticket) throw Error('请重新预览备份')
        const { prefs, rows } = pending
        pending = null
        return { prefs, count: await restoreLyrics(dir, rows) }
      }
      default:
        throw Error('无法执行此项操作')
    }
  }
}
module.exports = { maintenance, settings, limits, trim, restoreLyrics, backupLyrics }
