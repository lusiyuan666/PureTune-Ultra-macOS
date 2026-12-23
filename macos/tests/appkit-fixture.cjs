const path = require('node:path')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
// Compile test-only AppKit events for this app's isolated window.
module.exports = async function loadAppKit(app) {
  const loader = path.resolve('.build/test-menu.node')
  const vendor = process.env.VENDOR || path.resolve('.build/vendor')
  fs.mkdirSync(path.dirname(loader), { recursive: true })
  execFileSync('clang', [
    '-fobjc-arc',
    '-bundle',
    '-undefined',
    'dynamic_lookup',
    '-framework',
    'AppKit',
    '-framework',
    'CoreGraphics',
    '-framework',
    'MediaPlayer',
    '-I' + path.join(vendor, 'node-v22.14.0/include/node'),
    'tests/menu-key.m',
    '-o',
    loader,
  ])
  await app.evaluate(({ app }, file) => {
    const path = process.getBuiltinModule('path')
    const fs = process.getBuiltinModule('fs')
    const temp = fs.realpathSync(process.getBuiltinModule('os').tmpdir())
    if (!fs.realpathSync(app.getPath('userData')).startsWith(temp + '/pt-runtime-'))
      throw Error('Menu test requires an isolated instance')
    const load = process.getBuiltinModule('module').createRequire(path.join(app.getAppPath(), 'package.json'))
    globalThis.testMenu = load(file)
  }, loader)
}
