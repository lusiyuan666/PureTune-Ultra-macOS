const fs = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')
const { prefix } = require('./text-limits.mjs')
const { dialog, nativeImage } = require('electron')
const formats = {
  font: ['ttf', 'otf', 'ttc'],
  wallpaper: ['png', 'jpg', 'jpeg', 'webp', 'bmp'],
  open: ['json'],
}
const maxBytes = { font: 64 * 1024 ** 2, wallpaper: 32 * 1024 ** 2, open: 16384 }
const safe = /^[a-f0-9]{64}\.(?:png|ttf|otf|ttc)$/

// Chromium's font sanitizer expects individual sfnt faces. Rebase each table
// from the TTC file to its own aligned offset without rewriting glyph data.
function face(bytes, index) {
  if (bytes.toString('ascii', 0, 4) !== 'ttcf') return bytes
  if (!Number.isInteger(index) || index < 0 || index >= Math.min(128, bytes.readUInt32BE(8)))
    throw Error('字体编号无效')
  const start = bytes.readUInt32BE(12 + 4 * index),
    tables = bytes.readUInt16BE(start + 4)
  let length = 12 + 16 * tables
  if (tables > 256 || start + length > bytes.length) throw Error('字体目录无效')
  const header = Buffer.from(bytes.subarray(start, start + length)),
    chunks = [header]
  for (let pos = 12; pos < header.length; pos += 16) {
    const offset = header.readUInt32BE(pos + 8),
      size = header.readUInt32BE(pos + 12)
    if (offset + size > bytes.length || length + size > maxBytes.font) throw Error('字体数据无效')
    header.writeUInt32BE(length, pos + 8)
    const pad = (4 - (size % 4)) % 4
    chunks.push(bytes.subarray(offset, offset + size), Buffer.alloc(pad))
    length += size + pad
  }
  return Buffer.concat(chunks, length)
}
function storage(dir) {
  const location = (id) => path.join(dir, id.endsWith('.png') ? 'Wallpapers' : 'Fonts', id)
  async function asset(url) {
    const key = url.pathname.slice(1)
    if (!safe.test(key)) return new Response(null, { status: 404 })
    try {
      const bytes = await fs.readFile(location(key))
      return new Response(key.endsWith('.png') ? bytes : face(bytes, Number(url.searchParams.get('face'))), {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Content-Type': key.endsWith('.png') ? 'image/png' : 'font/sfnt',
          'Cache-Control': 'private,max-age=86400',
        },
      })
    } catch {
      return new Response(null, { status: 404 })
    }
  }
  async function choose(main, rpc, { kind, text }) {
    if (kind === 'save') {
      const data = await rpc('skinCodec', { text })
      const result = await dialog.showSaveDialog(main, {
        title: '导出外观搭配',
        defaultPath: 'PureTune.json',
        filters: [{ name: 'PureTune 搭配', extensions: ['json'] }],
      })
      if (result.canceled) return null
      await fs.writeFile(result.filePath, data)
      return true
    }
    if (!Object.hasOwn(formats, kind)) throw Error('未知类型')
    const { filePaths, canceled } = await dialog.showOpenDialog(main, {
      properties: ['openFile'],
      filters: [
        { name: kind === 'font' ? '字体' : kind === 'open' ? '搭配' : '壁纸', extensions: formats[kind] },
      ],
    })
    if (canceled || !filePaths.length) return null
    const file = filePaths[0],
      info = await fs.stat(file)
    let ext = path.extname(file).slice(1).toLowerCase()
    if (!info.isFile() || info.size > maxBytes[kind] || !formats[kind].includes(ext))
      throw Error('文件过大或格式不支持')
    let data = await fs.readFile(file),
      count = 1
    if (kind === 'open') return rpc('skinCodec', { text: data.toString('utf8').replace(/^\uFEFF/, '') })
    if (kind === 'wallpaper') {
      let img = nativeImage.createFromBuffer(data)
      if (img.isEmpty()) throw Error('壁纸无法读取')
      const { width, height } = img.getSize()
      if (Math.max(width, height) > 2880)
        img = img.resize(width >= height ? { width: 2880 } : { height: 2880 })
      data = img.toPNG()
      ext = 'png'
    } else {
      if (
        data.length < 16 ||
        ![0x74746366, 0x4f54544f, 0x00010000, 0x74727565].includes(data.readUInt32BE(0))
      )
        throw Error('请选择有效的 TTF、OTF 或 TTC 字体')
      if (data.readUInt32BE(0) === 0x74746366) {
        count = data.readUInt32BE(8)
        if (!count || count > 128) throw Error('字体集合无效')
        face(data, 0)
      }
    }
    const id = crypto.createHash('sha256').update(data).digest('hex') + '.' + ext
    const out = location(id)
    await fs.mkdir(path.dirname(out), { recursive: true, mode: 0o700 })
    await fs.writeFile(out, data, { mode: 0o600, flag: 'wx' }).catch((e) => {
      if (e.code !== 'EEXIST') throw e
    })
    return { id, count, name: prefix(path.basename(file, path.extname(file)), 80) }
  }
  return { asset, choose }
}
module.exports = { storage }
