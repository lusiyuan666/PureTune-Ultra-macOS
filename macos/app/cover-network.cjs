const { get } = require('node:https')
const { anonymous } = require('./cover-source.mjs')
const { imageType, limit } = require('./cover-cache.cjs')

function direct(address, signal) {
  return new Promise((resolve, reject) => {
    // Fresh connection, no browser state, proxy headers, cookies or redirects.
    get(address, { agent: false, signal }, (res) => resolve({ status: res.statusCode, body: res })).once(
      'error',
      reject,
    )
  })
}
async function dispose(body) {
  if (body?.cancel) await body.cancel().catch(() => {})
  else body?.destroy?.()
}
function canReplay(err) {
  return /(?:^|net::)ERR_(?:PROXY_CONNECTION_FAILED|TUNNEL_CONNECTION_FAILED|NAME_NOT_RESOLVED|CONNECTION_(?:CLOSED|REFUSED|RESET|FAILED))\b/.test(
    err.message,
  )
}
// QQ serves the same public album and artist paths on two hosts. Both requests
// use Chromium's normal transport. Never pass credentials or rewrite a signed URL.
// Only bound time to response headers. An active download keeps its caller's signal.
function qqArtworkTransport(primary, { timeout = 1600, now = () => performance.now() } = {}) {
  let preferred,
    until = 0
  return async (address, options) => {
    const { signal } = options
    signal.throwIfAborted()
    if (anonymous(address) !== 'qq' || options.credentials !== 'omit' || options.redirect !== 'error')
      return primary(address, options)
    const target = new URL(address)
    if (preferred && now() < until) target.hostname = preferred
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeout)
    try {
      return await primary(target.href, { ...options, signal: AbortSignal.any([signal, controller.signal]) })
    } catch (err) {
      signal.throwIfAborted()
      const stalled = controller.signal.aborted && (err.name === 'AbortError' || err.name === 'TimeoutError')
      if (!stalled && !canReplay(err) && !/^(?:net::)?ERR_(?:CONNECTION_)?TIMED_OUT\b/.test(err.message))
        throw err
    } finally {
      clearTimeout(timer)
    }
    target.hostname = target.hostname === 'y.gtimg.cn' ? 'y.qq.com' : 'y.gtimg.cn'
    const response = await primary(target.href, options)
    if (
      !signal.aborted &&
      response.status === 200 &&
      /^image\//i.test(response.headers?.get('content-type') || '')
    ) {
      preferred = target.hostname
      until = now() + 300000
    }
    return response
  }
}
async function fetchCover(address, signal, primary, allowed, backup = direct) {
  const replay = () => anonymous(address) && !signal.aborted && allowed()
  let response
  try {
    response = await primary(address, { credentials: 'omit', redirect: 'error', cache: 'no-store', signal })
  } catch (err) {
    if (!canReplay(err) || !(await replay())) throw err
  }
  if (response?.status === 407 && (await replay())) {
    await dispose(response.body)
    response = null
  }
  signal.throwIfAborted()
  if (!response) response = await backup(address, signal)
  const { body, status } = response
  if (status !== 200 || !body) {
    await dispose(body)
    throw Object.assign(Error('无法获取封面'), { trySmaller: [400, 404, 410].includes(status) })
  }
  const chunks = []
  let size = 0
  for await (const part of body) {
    signal.throwIfAborted()
    size += part.length
    if (size > limit) throw Error('图片过大')
    chunks.push(part)
  }
  const data = Buffer.concat(chunks)
  if (!imageType(data)) throw Object.assign(Error('无效封面'), { trySmaller: true })
  return data
}
module.exports = { fetchCover, qqArtworkTransport }
