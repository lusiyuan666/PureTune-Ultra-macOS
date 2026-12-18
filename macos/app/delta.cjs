// Signed file-level delta. Reconstruct in an empty private directory.
// Existing app files are only read. Never execute archive scripts or tools.
const fs = require('node:fs'),
  fsp = fs.promises,
  path = require('node:path')
const { createHash } = require('node:crypto')
const { promisify } = require('node:util')
const gunzip = promisify(require('node:zlib').gunzip)
const sha = (data) => createHash('sha256').update(data).digest('hex')
const MB = 1024 * 1024
async function digest(file) {
  const hash = createHash('sha256')
  for await (const bytes of fs.createReadStream(file)) hash.update(bytes)
  return hash.digest('hex')
}
function check(ok) {
  if (!ok) throw Error('无效的增量文件')
}
function child(root, key) {
  check(typeof key === 'string' && key.length < 2048 && (key === 'Contents' || key.startsWith('Contents/')))
  check(!key.includes('\0') && !key.split('/').some((p) => !p || p === '.' || p === '..'))
  return path.join(root, key)
}
async function reconstruct(base, target, data, release) {
  check(data.length === release.delta.size && data.length <= 32 * MB && sha(data) === release.delta.sha256)
  const raw = await gunzip(data, { maxOutputLength: 80 * MB })
  const { from, version, files } = JSON.parse(raw.toString('utf8'))
  check(
    from === release.delta.from &&
      version === release.version &&
      Array.isArray(files) &&
      files.length <= 25000,
  )
  const links = []
  await fsp.mkdir(target, { mode: 0o755 })
  let size = 0
  for (const [kind, key, mode, hash, body] of files) {
    const dest = child(target, key)
    if (kind === 'link') {
      check(
        typeof body === 'string' &&
          !path.isAbsolute(body) &&
          path.resolve(path.dirname(dest), body).startsWith(target + '/Contents/'),
      )
      links.push([dest, body])
    } else if (kind === 'dir') {
      await fsp.mkdir(dest, { mode: 0o755 })
    } else {
      check(kind === 'file' && Number.isInteger(mode) && mode >= 0 && mode <= 0o777)
      if (body === null) {
        const source = child(base, key)
        check((await fsp.realpath(source)) === source && (await fsp.stat(source)).isFile())
        await fsp.copyFile(source, dest, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE)
      } else {
        check(typeof body === 'string')
        await fsp.writeFile(dest, Buffer.from(body, 'base64'), { flag: 'wx' })
      }
      size += (await fsp.stat(dest)).size
      check(size <= 1024 * MB && (await digest(dest)) === hash)
      await fsp.chmod(dest, mode)
    }
  }
  // All writes to regular files precede any symlinks.
  for (const [dest, link] of links) await fsp.symlink(link, dest)
}
module.exports = { reconstruct, digest, sha }
