const fs = require('node:fs'),
  path = require('node:path')
function fixture(temp) {
  const folder = path.join(temp, '测试 & música')
  fs.mkdirSync(folder, { recursive: true })
  for (const name of ['01 暮色', '02 云端', '03 晨曦', '04 星海']) {
    const size = 44100 * 23 * 4,
      b = Buffer.alloc(44 + size)
    b.write('RIFF')
    b.writeUInt32LE(size + 36, 4)
    b.write('WAVEfmt ', 8)
    b.writeUInt32LE(16, 16)
    b.writeUInt16LE(1, 20)
    b.writeUInt16LE(2, 22)
    b.writeUInt32LE(44100, 24)
    b.writeUInt32LE(44100 * 4, 28)
    b.writeUInt16LE(4, 32)
    b.writeUInt16LE(16, 34)
    b.write('data', 36)
    b.writeUInt32LE(size, 40)
    fs.writeFileSync(path.join(folder, name + '.wav'), b)
    fs.writeFileSync(
      path.join(folder, name + '.lrc'),
      '[00:00.00]晚风轻轻吹过山谷\n[00:03.50]海面映出星光\n[00:06.00]抬头看天边的云\n[00:09.00]静静等候日出\n[00:13.00]走向下一个清晨\n[00:16.00]直到天亮',
    )
  }
  fs.copyFileSync('app/generated/brand.png', path.join(folder, 'cover.png'))
  return folder
}

// The same 90-second silent track and 18,000 timestamped cues for both meters.
function denseLyrics(folder) {
  const file = path.join(folder, '01 暮色')
  const wav = fs.readFileSync(file + '.wav')
  const size = 44100 * 4 * 90
  const longer = Buffer.alloc(size + 44)
  wav.copy(longer, 0, 0, 44)
  longer.writeUInt32LE(size + 36, 4)
  longer.writeUInt32LE(size, 40)
  fs.writeFileSync(file + '.wav', longer)
  const lines = Array.from({ length: 18000 }, (_, i) => {
    const t = i * 250
    const mm = String(Math.floor(t / 60000)).padStart(2, '0')
    const ss = String(Math.floor(t / 1000) % 60).padStart(2, '0')
    const ms = String(t % 1000).padStart(3, '0')
    const text = i % 7 === 4 ? '风从夜色里的山海之间经过，经过了漫长的街道与旧日的车站' : '天空慢慢亮起来'
    return `[${mm}:${ss}.${ms}]${i + 1}　${text}`
  })
  fs.writeFileSync(file + '.lrc', lines.join('\n'))
}
module.exports = { fixture, denseLyrics }
