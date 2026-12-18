const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { randomUUID } = require('node:crypto')
const { execFile, spawn } = require('node:child_process')
const run = require('node:util').promisify(execFile)
const { product, UpdateError } = require('./update-feed.cjs')
const name = 'PureTune Ultra.app'
async function preflight(target, size) {
  if (
    process.platform !== 'darwin' ||
    process.arch !== 'arm64' ||
    path.basename(target) !== name ||
    target.startsWith('/Volumes/') ||
    target.includes('/AppTranslocation/') ||
    (await fs.realpath(target)) !== target
  )
    throw new UpdateError('请先将 PureTune Ultra 拖入「应用程序」，从那里启动后再升级。')
  const parent = path.dirname(target)
  await fs.access(parent, fs.constants.W_OK).catch(() => {
    throw new UpdateError('没有权限替换当前应用，请从发布页下载后手动安装。')
  })
  const disk = await fs.statfs(parent)
  if (disk.bavail * disk.bsize < size + 700 * 1024 * 1024)
    throw new UpdateError('磁盘空间不足，请清理出约 1 GB 后重试。')
}
async function validateBundle(app, version) {
  const plist = path.join(app, 'Contents/Info.plist')
  const prop = async (key) =>
    (await run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist])).stdout.trim()
  if (
    (await fs.lstat(app)).isSymbolicLink() ||
    (await prop('CFBundleIdentifier')) !== product ||
    (await prop('CFBundleShortVersionString')) !== version ||
    (await prop('CFBundleExecutable')) !== 'PureTune Ultra'
  )
    throw new UpdateError('下载的应用标识或版本不匹配，已停止升级。')
  const pkg = JSON.parse(await fs.readFile(path.join(app, 'Contents/Resources/app/package.json'), 'utf8'))
  if (pkg.version !== version || pkg.name !== 'puretune-ultra-mac')
    throw new UpdateError('程序版本不一致，已停止升级。')
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { timeout: 60000 }).catch(() => {
    throw new UpdateError('应用签名或完整性检查未通过，已保留原版本。')
  })
}
async function stageDelta(target, file, release) {
  await preflight(target, release.size)
  await validateBundle(target, release.delta.from)
  if ((await fs.lstat(file)).size !== release.delta.size) throw Error('增量文件长度异常')
  const stage = await fs.mkdtemp(path.join(path.dirname(target), '.PureTune-Update-'))
  try {
    const candidate = path.join(stage, name)
    await require('./delta.cjs').reconstruct(target, candidate, await fs.readFile(file), release)
    await validateBundle(candidate, release.version)
    return stage
  } catch (e) {
    await fs.rm(stage, { recursive: true, force: true }).catch(() => {})
    throw e
  }
}
async function stageImage(target, dmg, release) {
  await preflight(target, release.size)
  const mount = await fs.mkdtemp(path.join(os.tmpdir(), 'pt-mount-'))
  let mounted = false,
    stage
  try {
    await run(
      '/usr/bin/hdiutil',
      ['attach', '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mount, dmg],
      { timeout: 120000 },
    )
    mounted = true
    const source = path.join(mount, name)
    await validateBundle(source, release.version)
    stage = await fs.mkdtemp(path.join(path.dirname(target), '.PureTune-Update-'))
    const candidate = path.join(stage, name)
    await run('/usr/bin/ditto', [source, candidate], { timeout: 120000 })
    await validateBundle(candidate, release.version)
    return stage
  } catch (e) {
    if (stage) await fs.rm(stage, { recursive: true, force: true }).catch(() => {})
    if (e instanceof UpdateError) throw e
    throw new UpdateError('无法准备安装，请检查权限、磁盘空间和安装包。原版本未改动。')
  } finally {
    if (mounted) await run('/usr/bin/hdiutil', ['detach', mount], { timeout: 30000 }).catch(() => {})
    // Never recursively remove a mount point.
    await fs.rmdir(mount).catch(() => {})
  }
}
async function handoff(target, stage, home) {
  const helper = path.join(target, 'Contents/Resources/UpdateHelper')
  try {
    const nonce = randomUUID()
    await new Promise((resolve, reject) => {
      const child = spawn(helper, [String(process.pid), target, stage, home, nonce], {
        detached: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      const timeout = setTimeout(() => {
        child.kill()
        reject(Error('timeout'))
      }, 12000)
      function failed() {
        clearTimeout(timeout)
        reject(Error('helper unavailable'))
      }
      child.once('exit', failed)
      child.once('error', failed)
      child.stdout.once('data', (data) => {
        if (data.toString().trim() !== 'READY') return failed()
        clearTimeout(timeout)
        child.stdout.destroy()
        child.unref()
        resolve()
      })
    })
    return nonce
  } catch {
    await fs.rm(stage, { recursive: true, force: true }).catch(() => {})
    throw new UpdateError('无法启动更新助手，已保留原版本。')
  }
}
module.exports = { preflight, stageImage, stageDelta, validateBundle, handoff }
