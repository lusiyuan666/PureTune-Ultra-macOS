const { build } = require('../scripts/delta.cjs')
const { stageDelta, validateBundle } = require('../app/update-install.cjs')
const { deltaName } = require('../app/update-feed.cjs')
const path = require('node:path'),
  fs = require('node:fs/promises'),
  os = require('node:os')
const exec = require('node:util').promisify(require('node:child_process').execFile)
const assert = require('node:assert/strict')
async function main() {
  const [old, next, folder] = process.argv.slice(2)
  const tmp = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'pt-stage-'))
  const base = path.join(tmp, 'PureTune Ultra.app')
  try {
    await exec('/usr/bin/ditto', ['--norsrc', '--noextattr', old, base])
    const version = JSON.parse(
      await fs.readFile(path.join(next, 'Contents/Resources/app/package.json'), 'utf8'),
    ).version
    const delta = await build(base, next, folder)
    const file = path.join(folder, deltaName(delta.from, version))
    const release = { version, delta, size: 256 * 1024 ** 2 }
    await assert.rejects(stageDelta(base, file, { ...release, delta: { ...delta, sha256: '0'.repeat(64) } }))
    const stage = await stageDelta(base, file, release)
    await validateBundle(path.join(stage, 'PureTune Ultra.app'), version)
    await validateBundle(base, delta.from)
    console.log('PASS reconstructed signed bundle, unchanged base and rejected corrupt delta')
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
