// Only accept the current track supplied by the playback core. Renderer IPC
// never supplies a remote address or filesystem path.
const { nativeImage, net } = require('electron')
const path=require('node:path')
const {cache:diskCache,imageType}=require('./cover-cache.cjs')
const {anonymous}=require('./cover-source.mjs')
const { fetchCover, qqArtworkTransport } = require('./cover-network.cjs')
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
let files
function setup(dir,rpc){
  const viaSystem = qqArtworkTransport((...args) => net.fetch(...args))
  files=diskCache(path.join(dir,'CoverCache'),async(address,signal)=>{
    const data=await fetchCover(address,signal,viaSystem,()=>rpc('artRetryAllowed').catch(()=>false))
    if(/T002R(?:1200|800)x\d+M000/i.test(address)&&nativeImage.createFromBuffer(data).getSize().width<=400)
      throw Object.assign(Error('高清封面不可用'),{trySmaller:true})
    return data
  })
}
async function album(url,signal){
  try{
    const raw=decodeURIComponent(url.pathname.slice(1))
    const data=await files.get(raw,+url.searchParams.get('size'),AbortSignal.any([signal,AbortSignal.timeout(12000)]))
    if(data)return new Response(data,{headers:{'Content-Type':imageType(data),'Cache-Control':'private,max-age=1800','X-Content-Type-Options':'nosniff'}})
  }catch{}
  return new Response(null,{status:404})
}
async function remote(raw,signal,side){
  const address=coverAddress(raw)
  if(anonymous(address))return await files.get(address,side,signal)||Buffer.alloc(0)
  return fetchCover(address,signal,(...args)=>net.fetch(...args),()=>false)
}
async function decode(track, rpc, signal,side=1200) {
  const bytes =
    track.source === 2
      ? Buffer.from((await rpc('art', { key: track.key,value:side })) || '', 'base64')
      : await remote(track.cover, signal,side)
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
  const sampleImage = Math.max(width,height)>512?image.resize({width:Math.min(width,512),height:Math.min(height,512),quality:'good'}):image
  const original = sampleImage.toBitmap(), size=sampleImage.getSize()
  const samples = Buffer.alloc(112 * 112 * 4)
  for (let y = 0; y < 112; y++) {
    const row = Math.floor(((y + 0.5) * size.height) / 112) * size.width
    for (let x = 0; x < 112; x++) {
      const offset = (row + Math.floor(((x + 0.5) * size.width) / 112)) * 4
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
    active = {
      identity, controller, readers: 0,
      image: decode(track, rpc, signal),
      rendering: new Map(),
    }
  }
  const request = active
  let input
  request.readers++
  try {
    input = await request.image
  } catch {
    // Treat failed reads like an empty response so the next request can retry.
    input = null
  } finally {
    request.readers--
  }
  if (active !== request) return null
  if (!input) {
    releaseArtwork()
    return null
  }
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
    // A rapid A → B → A can start several readers on the same decode.
    // Releasing on the first hit would discard the newest caller's palette.
    if (input.bytes && !request.readers) releaseArtwork()
    return hit.value
  }
  // A theme change may need a different render of the same file. Share
  // work only when all palette, material and backdrop parameters agree.
  if (request.rendering.has(key)) return request.rendering.get(key)
  if (!input.pixels) {
    input.pixels = pixelsFor(input.bytes)
    input.bytes = null
  }
  if (!input.pixels) {
    releaseArtwork()
    return null
  }
  const pending = renderArtwork(request, input.pixels, options, rpc, key)
  request.rendering.set(key, pending)
  try {
    return await pending
  } finally {
    request.rendering.delete(key)
  }
}
async function renderArtwork(request, input, options, rpc, key) {
  const classic = options.effect === 'Classic' && !options.lyricLight
  const picture = ['Artwork', 'CinematicCover', 'Classic'].includes(options.effect)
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
  // Hand the renderer bytes, not a multi-megabyte CSS value to parse on
  // every song change. The cache key preserves same-cover fade suppression.
  const scene = result.scenePng ? Buffer.from(result.scenePng, 'base64') : null
  const output = {
    dominant: result.dominant,
    ink: result.ink,
    scene,
    sceneKey: scene ? key : null,
    palette: result.palette,
    surface: 'data:image/jpeg;base64,' + surface,
    thumb: input.thumb,
  }
  if (active !== request) return null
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
  releaseArtwork(true)
}
async function smallCover(track, rpc) {
  releaseArtwork()
  const controller = new AbortController()
  const slot = (active = { controller })
  try {
    const input = await decode(track, rpc, AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),300)
    if (!input || slot !== active) return
    const image = nativeImage.createFromBuffer(input.bytes)
    if (!image.isEmpty())
      return image.resize({ width: 180, height: 180, quality: 'good' }).toJPEG(86).toString('base64')
  } finally {
    if (slot === active) active = null
  }
}
module.exports = { setup,album,stats:()=>files?.stats(),clearFiles:()=>files?.clear(),smallCover, trimCache, artwork, releaseArtwork, setLimit, usage: () => cachedBytes }
