const fs = require('node:fs/promises'),
  path = require('node:path')
const { digest, sha } = require('../app/delta.cjs')
const { compare, deltaName } = require('../app/update-feed.cjs')
const { validateBundle } = require('../app/update-install.cjs')
const gzip = require('node:util').promisify(require('node:zlib').gzip)
const pkg = async (root) =>
  JSON.parse(await fs.readFile(path.join(root, 'Contents/Resources/app/package.json'), 'utf8')).version
async function build(base, target, folder) {
  const from = await pkg(base),
    version = await pkg(target)
  if (compare(from, version) >= 0) throw Error('基线版本应低于目标版本')
  await validateBundle(base, from)
  await validateBundle(target, version)
  const files = []
  let changed = 0,
    bytes = 0
  async function walk(key) {
    const source = path.join(target, key),
      old = path.join(base, key)
    const stat = await fs.lstat(source)
    if (stat.isDirectory()) {
      files.push(['dir', key])
      for (const name of (await fs.readdir(source)).sort()) await walk(key + '/' + name)
    } else if (stat.isSymbolicLink()) {
      files.push(['link', key, 0, null, await fs.readlink(source)])
    } else if (stat.isFile()) {
      const hash = await digest(source)
      const same = await fs
        .lstat(old)
        .then(async (s) => s.isFile() && s.size === stat.size && (await digest(old)) === hash)
        .catch(() => false)
      if (!same) {
        changed++
        bytes += stat.size
        if (bytes > 55 * 1024 * 1024) throw Error('变更超过增量上限，请使用完整镜像')
      }
      files.push([
        'file',
        key,
        stat.mode & 0o777,
        hash,
        same ? null : (await fs.readFile(source)).toString('base64'),
      ])
    } else throw Error('发现不支持的文件类型')
  }
  await walk('Contents')
  const raw = Buffer.from(JSON.stringify({ from, version, files }))
  const data = await gzip(raw, { level: 9 })
  if (raw.length > 80 * 1024 * 1024 || data.length > 32 * 1024 * 1024) throw Error('请使用完整镜像')
  const name = deltaName(from, version)
  await fs.mkdir(folder, { recursive: true })
  await fs.writeFile(path.join(folder, name), data)
  const info = { from, size: data.length, sha256: sha(data) }
  console.log('Delta', from, version, changed, files.length, info.size)
  return info
}
if (require.main === module)
  build(...process.argv.slice(2)).catch((e) => {
    console.error(e.message)
    process.exitCode = 1
  })
module.exports = { build }
