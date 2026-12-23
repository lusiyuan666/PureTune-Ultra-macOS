// Keep a UTF-16 storage limit without cutting a family emoji, a flag or an accented letter in half.
const glyphs = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
export function prefix(value, limit) {
  if (value.length <= limit) return value
  let end = 0
  for (const g of glyphs.segment(value)) {
    const next = g.index + g.segment.length
    if (next > limit) break
    end = next
  }
  return value.slice(0, end)
}
