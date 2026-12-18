// Run after building the DMG. The private key is held by the Swift Keychain tool.
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const crypto = require('node:crypto')
const { verifyEnvelope, filename, product } = require('../app/update-feed.cjs')
const { version } = require('../package.json')
async function sign() {
  const channel = process.argv[2] || 'stable'
  if (!['stable', 'beta'].includes(channel)) throw Error('Use stable or beta')
  const file = path.resolve('artifacts', filename(version))
  const hash = crypto.createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
  const notes = fs.readFileSync('../CHANGELOG.md', 'utf8').split(/^## /m)[1]
  if (!notes.startsWith('[' + version + ']')) throw Error('Update CHANGELOG.md first')
  const data = {
    product,
    arch: 'arm64',
    version,
    channel,
    notes: notes.split('\n').slice(1).join('\n').trim(),
    publishedAt: new Date().toISOString(),
    size: fs.statSync(file).size,
    sha256: hash.digest('hex'),
  }
  const local = process.argv.includes('--local')
  if (process.env.DELTA_FROM) {
    const { deltaName } = require('../app/update-feed.cjs')
    const from = process.env.DELTA_FROM
    const bytes = fs.readFileSync(path.resolve('artifacts', deltaName(from, version)))
    data.delta = { from, size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') }
  }
  const payload = JSON.stringify(data)
  const signature = execFileSync('.build/tools/update-key', ['sign'], {
    input: payload,
    encoding: 'utf8',
  }).trim()
  const envelope = JSON.stringify({ payload, signature }, null, 2) + '\n'
  verifyEnvelope(envelope, channel)
  if (!local) {
    fs.mkdirSync('../updates', { recursive: true })
    fs.writeFileSync('../updates/' + channel + '.json', envelope)
  }
  fs.writeFileSync(
    'artifacts/' +
      (local ? 'local-' : '') +
      (channel === 'stable' ? 'update-macos' : 'update-macos-beta') +
      '.json',
    envelope,
  )
  fs.writeFileSync(file + '.sha256', data.sha256 + '  ' + filename(version) + '\n')
  console.log('Signed', channel, version, data.sha256)
}
sign().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
