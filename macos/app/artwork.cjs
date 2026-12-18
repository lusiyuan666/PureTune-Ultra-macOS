// Only accept the current track supplied by the playback core. Renderer IPC
// never supplies a remote address or filesystem path.
const { nativeImage, net } = require('electron')
const { createHash } = require('node:crypto')
// One album often has only one cover. Keep encoded results, never raw
// bitmaps. Hash bytes so replacing a local cover invalidates it immediately.
const processed = new Map()
let cachedBytes = 0
let maxBytes = 12 * 1024 * 1024
function cache(key, value) {
  const bytes = (value.scene?.length || 0) + value.surface.length + value.thumb.length
  if (bytes > maxBytes || processed.has(key)) return
  while (processed.size && (cachedBytes + bytes > maxBytes || processed.size >= 12)) {
    const oldest = processed.keys().next().value
    cachedBytes -= processed.get(oldest).bytes
    processed.delete(oldest)
  }
  processed.set(key, { bytes, value })
  cachedBytes += bytes
}
let active
function coverAddress(raw) {
  const url = new URL(String(raw).replace(/^http:/i, 'https:'))
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !/(^|\.)(126\.net|163\.com|qq\.com|gtimg\.(cn|com)|qpic\.cn|qlogo\.cn)$/i.test(url.hostname)
  )
    throw Error('封面地址不可用')
  return url.href
}
async function remote(raw, signal) {
  const response = await net.fetch(coverAddress(raw), { credentials: 'omit', redirect: 'error', signal })
  if (!response.ok || !response.body) throw Error('无法获取封面')
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > 12 * 1024 * 1024) throw Error('图片过大')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
async function decode(track, rpc, signal) {
  const bytes =
    track.source === 2
      ? Buffer.from((await rpc('art', { key: track.key })) || '', 'base64')
      : await remote(track.cover, signal)
  if (!bytes.length || signal.aborted) return null
  const digest = createHash('sha256').update(bytes).digest('hex')
  return { digest, bytes }
}
function pixelsFor(bytes) {
  const image = nativeImage.createFromBuffer(bytes)
  if (image.isEmpty()) return null
  const { width, height } = image.getSize()
  const w = Math.min(width, Math.max(1, Math.round((height * 16) / 9)))
  const h = Math.min(height, Math.max(1, Math.round((width * 9) / 16)))
  const crop = image.crop({ x: (width - w) >> 1, y: (height - h) >> 1, width: w, height: h })
  const pixels = (img, width, height) =>
    img.resize({ width, height, quality: 'best' }).toBitmap().toString('base64')
  // Sample ungraded original pixels, skipping transparent mattes. Electron returns premultiplied BGRA.
  const original = image.toBitmap()
  const samples = Buffer.alloc(112 * 112 * 4)
  for (let y = 0; y < 112; y++) {
    const row = Math.floor(((y + 0.5) * height) / 112) * width
    for (let x = 0; x < 112; x++) {
      const offset = (row + Math.floor(((x + 0.5) * width) / 112)) * 4
      const dest = (y * 112 + x) * 4,
        a = original[offset + 3]
      if (a < 128) continue
      for (let i = 0; i < 3; i++)
        samples[dest + i] = Math.min(255, Math.round((original[offset + i] * 255) / a))
      samples[dest + 3] = a
    }
  }
  const side = Math.min(width, height)
  const square = image.crop({ x: (width - side) >> 1, y: (height - side) >> 1, width: side, height: side })
  return {
    samples: samples.toString('base64'),
    square: pixels(square, 256, 256),
    classic: pixels(square, 160, 160),
    from: pixels(image, 24, 24),
    text: pixels(crop, 240, 135),
    thumb: image.resize({ width: 180, height: 180, quality: 'best' }).toJPEG(86).toString('base64'),
  }
}
function releaseArtwork(clear = false) {
  if (clear) {
    processed.clear()
    cachedBytes = 0
  }
  active?.controller.abort()
  active = null
}
async function artwork(track, options, rpc) {
  if (!track || track.key !== options.key || !track.cover) return null
  const identity = track.key + '\n' + track.cover
  if (active?.identity !== identity) {
    releaseArtwork()
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])
    active = { identity, controller, image: decode(track, rpc, signal) }
  }
  const request = active
  let input
  try {
    input = await request.image
  } catch {
    if (active === request) releaseArtwork()
    return null
  }
  if (!input || active !== request) return null
  const classic = options.effect === 'Classic' && !options.lyricLight
  const picture = ['Artwork', 'CinematicCover', 'Classic'].includes(options.effect)
  const key = JSON.stringify([
    input.digest,
    options.effect,
    !!options.lyricLight,
    !!options.light,
    !!options.high,
  ])
  const hit = processed.get(key)
  if (hit) {
    processed.delete(key)
    processed.set(key, hit)
    request.finished = true
    if (input.bytes) releaseArtwork()
    return hit.value
  }
  if (!input.pixels) {
    input.pixels = pixelsFor(input.bytes)
    input.bytes = null
  }
  input = input.pixels
  if (!input) {
    releaseArtwork()
    return null
  }
  const result = await rpc('ambient', {
    key: input.samples,
    keys: picture ? [classic ? input.classic : input.square] : [],
    source: classic ? 2 : options.effect === 'Artwork' ? 1 : 0,
    value: options.lyricLight ? 1 : 0,
    from: input.from,
    text: input.text,
    flag: !!options.light,
    to: options.high ? 'High' : 'Standard',
  })
  if (active !== request) return null
  const surface = nativeImage
    .createFromBitmap(Buffer.from(result.surface, 'base64'), { width: 480, height: 270 })
    .toJPEG(93)
    .toString('base64')
  const scene = result.image
    ? 'data:image/png;base64,' +
      nativeImage
        .createFromBitmap(Buffer.from(result.image, 'base64'), {
          width: classic ? 512 : 576,
          height: classic ? 512 : 576,
        })
        .toPNG()
        .toString('base64')
    : null
  const output = {
    dominant: result.dominant,
    ink: result.ink,
    scene,
    palette: result.palette,
    surface: 'data:image/jpeg;base64,' + surface,
    thumb: input.thumb,
  }
  if (active !== request) return null
  request.finished = true
  cache(key, output)
  return output
}
function setLimit(bytes) {
  maxBytes = bytes
  while (processed.size && cachedBytes > maxBytes) {
    const oldest = processed.keys().next().value
    cachedBytes -= processed.get(oldest).bytes
    processed.delete(oldest)
  }
}
function trimCache() {
  processed.clear()
  cachedBytes = 0
  if (active?.finished) releaseArtwork()
}
async function smallCover(track, rpc) {
  const controller = new AbortController()
  const slot = (active = { controller })
  try {
    const input = await decode(track, rpc, AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]))
    if (!input || slot !== active) return
    const image = nativeImage.createFromBuffer(input.bytes)
    if (!image.isEmpty())
      return image.resize({ width: 180, height: 180, quality: 'good' }).toJPEG(86).toString('base64')
  } finally {
    if (slot === active) active = null
  }
}
module.exports = { smallCover, trimCache, artwork, releaseArtwork, setLimit, usage: () => cachedBytes }
