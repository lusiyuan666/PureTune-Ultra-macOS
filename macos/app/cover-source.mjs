// Only public provider artwork may use the private album protocol.
// Signed and user-specific addresses stay on Chromium's normal path.
const qq = /^\/music\/photo_new\/T002(?:R\d+x\d+)?M000[a-z0-9]+\.jpg$/i
const singer = /^\/music\/photo_new\/T001(?:R\d+x\d+)?M000[a-z0-9]+(?:_\d{1,6})?\.jpg$/i
const netease = /^\/[a-z0-9=_-]+\/[a-z0-9_-]+\.(?:jpe?g|png)$/i
export function anonymous(raw) {
  if (typeof raw !== 'string' || raw.length > 2048 || !raw.startsWith('https://')) return
  try {
    const u = new URL(raw)
    if (u.href !== raw || u.port || u.username || u.password || u.hash) return
    if (
      ['y.gtimg.cn', 'y.qq.com'].includes(u.hostname) &&
      !u.search &&
      (qq.test(u.pathname) || singer.test(u.pathname))
    )
      return 'qq'
    if (
      /^[a-z0-9-]+\.music\.126\.net$/.test(u.hostname) &&
      netease.test(u.pathname) &&
      (!u.search || /^\?param=\d{1,4}y\d{1,4}$/i.test(u.search))
    )
      return 'netease'
  } catch {}
}
const scales = [68, 150, 300, 500, 800, 1200]
export function variants(raw, pixels) {
  const kind = anonymous(raw)
  if (!kind || !scales.includes(pixels)) return []
  if (kind === 'qq')
    return [
      ...new Set(
        [pixels, ...(pixels === 1200 ? [800] : []), 300]
          .map((n) =>
            raw.replace(/(T00[12])(?:R\d+x\d+)?M000/i, (_, type) => type + 'R' + n + 'x' + n + 'M000'),
          )
          .concat(raw),
      ),
    ]
  return [...new Set([raw.split('?')[0] + '?param=' + pixels + 'y' + pixels, raw])]
}
export function renditions(raw, cls) {
  const local = /^pure-art:\/\/cover\/2-\d+(?:\?v=\d+)?$/.test(raw)
  if (cls === 'avatar' || (!local && !anonymous(raw))) return
  const sizes = cls === 'tiny' ? [68, 150] : cls === 'cover' ? [800, 1200] : [300, 500]
  const path = local
    ? raw + (raw.includes('?') ? '&' : '?') + 'size='
    : 'pure-art://album/' + encodeURIComponent(raw) + '?size='
  const src = path + sizes[0]
  const high = path + sizes[1]
  return { src, high, srcset: src + ' 1x, ' + high + ' 2x' }
}
