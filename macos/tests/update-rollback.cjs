// Exercise the real swap helper with two temporary test bundles. The candidate
// deliberately exits without sending the startup acknowledgement.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { execFileSync: exec } = require('node:child_process')
const assert = require('node:assert/strict')
const { handoff } = require('../app/update-install.cjs')
async function run() {
  if (process.argv[2] === 'handoff') {
    await handoff(...process.argv.slice(3))
    return
  }
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pt-rollback-'))
  const target = path.join(root, 'PureTune Ultra.app')
  const stage = path.join(root, '.PureTune-Update-rollback')
  const staged = path.join(stage, 'PureTune Ultra.app')
  const home = path.join(root, 'profile')
  fs.mkdirSync(home)
  const helper = path.resolve(
    process.env.CORE
      ? path.join(path.dirname(process.env.CORE), '../UpdateHelper')
      : 'artifacts/PureTune Ultra.app/Contents/Resources/UpdateHelper',
  )
  fs.writeFileSync(
    path.join(root, 'probe.c'),
    [
      '#include <stdio.h>',
      '#include <string.h>',
      'int main(int argc,char **argv){',
      ' if(argc<3)return 1;',
      ' int restored=strcmp(argv[2],"--pt-update-failed")==0;',
      ' char file[4096];',
      ' snprintf(file,sizeof(file),"%s/%s",argv[1]+16,restored?"restored":"started");',
      ' FILE *p=fopen(file,"w");if(!p)return 1;fclose(p);return 0;}',
    ].join('\n'),
  )
  exec('/usr/bin/clang', [path.join(root, 'probe.c'), '-o', path.join(root, 'probe')])
  for (const app of [target, staged]) {
    fs.mkdirSync(path.join(app, 'Contents/MacOS'), { recursive: true })
    fs.mkdirSync(path.join(app, 'Contents/Resources'), { recursive: true })
    fs.copyFileSync(path.join(root, 'probe'), path.join(app, 'Contents/MacOS/PureTune Ultra'))
    fs.copyFileSync(helper, path.join(app, 'Contents/Resources/UpdateHelper'))
    fs.writeFileSync(
      path.join(app, 'Contents/Info.plist'),
      '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.lusiyuan666.puretune.ultra</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleExecutable</key><string>PureTune Ultra</string><key>CFBundleVersion</key><string>' +
        (app === target ? '1' : '2') +
        '</string></dict></plist>',
    )
    exec('/usr/bin/codesign', ['-fs', '-', app], { stdio: 'pipe' })
  }
  exec(process.execPath, [__filename, 'handoff', target, stage, home], { timeout: 20000 })
  for (let i = 0; i < 150 && !fs.existsSync(path.join(home, 'restored')); i++)
    await new Promise((r) => setTimeout(r, 200))
  assert(fs.existsSync(path.join(home, 'started')), 'candidate did not start')
  assert(fs.existsSync(path.join(home, 'restored')), 'rollback was not relaunched')
  assert(!fs.existsSync(stage))
  assert(fs.readFileSync(path.join(target, 'Contents/Info.plist'), 'utf8').includes('<string>1</string>'))
  fs.rmSync(root, { recursive: true, force: true })
  console.log('PASS failed candidate launch restored and reopened previous copy')
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
