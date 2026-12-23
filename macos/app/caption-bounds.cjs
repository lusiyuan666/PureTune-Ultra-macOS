const { fit } = require('./window-state.cjs')

const modes = {
  classic: { width: 820, height: 148, minHeight: 104, maxHeight: 420 },
  immersive: { width: 490, height: 240, minHeight: 180, maxHeight: 960 },
}
const bounded = (value, min, max) => Math.max(min, Math.min(Math.round(value), max))
function sizeFor(style, value) {
  const m = modes[style]
  return {
    width: Number.isFinite(value?.width) ? bounded(value.width, 300, 1600) : m.width,
    height: Number.isFinite(value?.height) ? bounded(value.height, m.minHeight, m.maxHeight) : m.height,
  }
}

function restoreCaption(saved) {
  // Older builds persisted a single rectangle. Keep its origin and start
  // each style at its original size until the user resizes it.
  const sizes = {
    classic: sizeFor('classic', saved?.sizes?.classic),
    immersive: sizeFor('immersive', saved?.sizes?.immersive),
  }
  if (![saved?.x, saved?.y].every((x) => Number.isFinite(x) && Math.abs(x) < 1e6)) return { sizes }
  return { x: Math.round(saved.x), y: Math.round(saved.y), sizes }
}

function place(current, size, area, center) {
  const { x, y, width, height } = current
  return fit(
    {
      x: center ? Math.round(x + (width - size.width) / 2) : x,
      y: center ? Math.round(y + (height - size.height) / 2) : y,
      ...size,
    },
    area,
  )
}

const validEdge = (edge) => typeof edge === 'string' && /^(?:[ns][we]?|[we])$/.test(edge)
// Derive every step from the initial pointer and the original rectangle.
// Rounding per event would drift across a long drag on a scaled display.
function resizeCaption({ edge, start, area, style }, dx, dy) {
  if (!validEdge(edge) || ![dx, dy].every(Number.isFinite)) return
  const west = edge.includes('w'),
    north = edge.includes('n')
  const right = start.x + start.width,
    bottom = start.y + start.height
  const target = sizeFor(style, {
    width: start.width + (west ? -dx : edge.includes('e') ? dx : 0),
    height: start.height + (north ? -dy : edge.includes('s') ? dy : 0),
  })
  const width = Math.min(target.width, west ? right - area.x : area.x + area.width - start.x)
  const height = Math.min(target.height, north ? bottom - area.y : area.y + area.height - start.y)
  const x = west ? right - width : start.x,
    y = north ? bottom - height : start.y
  return { x, y, width, height }
}

module.exports = { place, restoreCaption, resizeCaption, sizeFor, validEdge }
