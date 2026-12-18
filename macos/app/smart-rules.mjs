const norm = (s) =>
  String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
export const lossless = (t) =>
  /^(flac|wav|aiff?|alac)$/i.test(t.format) || /无损|lossless|hi-?res/i.test(t.quality || '')
const score = (t) => (lossless(t) ? 4 : 0) + (t.source === 2 ? 2 : 0) + (t.liked ? 1 : 0)
function recording(t) {
  const name = norm(t.name),
    artist = norm(t.artists)
  if (!name || !artist || artist === '未知艺术家' || !t.durationMs) return t.key
  // Keep full titles and require an album match. Do not conflate live or
  // remastered editions with a different recording just to reduce rows.
  return JSON.stringify([name, artist, norm(t.album)])
}
export function selectSongs(songs, r = {}, now = Date.now()) {
  const find = norm(r.artist),
    album = norm(r.album)
  const rows = songs.filter(
    (t) =>
      (!r.days || t.lastPlayed >= now - r.days * 86400000) &&
      (!r.plays || (t.plays || 0) >= r.plays) &&
      (!r.min || t.durationMs >= r.min * 60000) &&
      (!r.max || (t.durationMs > 0 && t.durationMs <= r.max * 60000)) &&
      (!find || norm(t.artists).includes(find)) &&
      (!album || norm(t.album).includes(album)) &&
      (!r.format || t.format === r.format) &&
      (!r.source || String(t.source) === r.source) &&
      (!r.lossless || lossless(t)) &&
      (!r.liked || t.liked) &&
      (!r.recent || t.recent),
  )
  if (!r.mode) return rows
  const groups = new Map(),
    versions = []
  for (const t of rows) {
    const id = recording(t)
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(t)
  }
  for (const group of groups.values()) {
    group.sort((a, b) => a.durationMs - b.durationMs)
    let set
    for (const t of group) {
      if (!set || t.durationMs - set[0].durationMs > 2000) {
        set = []
        versions.push(set)
      }
      set.push(t)
    }
  }
  const order = new Map(rows.map((song, i) => [song, i]))
  const first = (group) => group.reduce((n, t) => Math.min(n, order.get(t)), Infinity)
  const positions = new Map(versions.map((group) => [group, first(group)]))
  return versions
    .sort((a, b) => positions.get(a) - positions.get(b))
    .filter((group) => r.mode !== 'duplicates' || group.length > 1)
    .flatMap((group) => {
      group.sort((a, b) => score(b) - score(a))
      return r.mode === 'best' ? [group[0]] : group
    })
}
