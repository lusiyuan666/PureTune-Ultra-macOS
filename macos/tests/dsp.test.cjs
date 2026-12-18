const { test } = require('node:test')
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
test('PCM bypass, 1 kHz attenuation, linked stereo, level and clipping', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-dsp-'))
  try {
    const binary = path.join(dir, 'tone')
    execFileSync('clang', [
      '-std=c11',
      '-O2',
      '-Wall',
      '-Werror',
      path.join(__dirname, 'tone.c'),
      '-o',
      binary,
      '-lm',
    ])
    execFileSync(binary)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
