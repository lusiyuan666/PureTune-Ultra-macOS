const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os')
const { trim, settings, restoreLyrics, backupLyrics, limits } = require('../app/maintenance.cjs')
test('quota only removes auto entries, backup preserves ticks and never overwrites', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-maint-')),
    root = path.join(dir, 'Lyrics')
  fs.mkdirSync(root)
  try {
    const name = '0123456789ABCDEF.json'
    const raw = '{"Manual":true,"Modified":638842249436091877,"Lines":[{"Text":"中文","Words":[]}]}'
    fs.writeFileSync(path.join(root, name), raw)
    fs.writeFileSync(path.join(root, '1123456789ABCDEF.json'), raw.replace('true', 'false'))
    fs.writeFileSync(path.join(root, 'other.json'), raw)
    fs.symlinkSync(path.join(root, name), path.join(root, '2123456789ABCDEF.json'))
    assert.equal((await trim(dir, 0)).removed, 1)
    const rows = await backupLyrics(dir)
    assert.deepEqual(rows, [[name, raw]])
    assert.equal(await restoreLyrics(dir, rows), 0)
    await assert.rejects(restoreLyrics(dir, [['../session.key', raw]]))
    assert.equal(await restoreLyrics(dir, [['3123456789ABCDEF.json', raw]]), 1)
    assert.equal(fs.readFileSync(path.join(root, '3123456789ABCDEF.json'), 'utf8'), raw)
    assert.deepEqual(
      settings({
        cookie: 'SENSITIVE',
        wallpaper: 'file://',
        report0: true,
        opaque: true,
        offset: { '2-99': 4, x: 1 },
      }),
      { opaque: true, offset: { '2-99': 4 } },
    )
    assert.equal(limits({ web: -10 }).web, 256)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
