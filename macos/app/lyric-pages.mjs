// Read the JSON pages produced by bridge/LyricPages.cs. Keep the numeric
// tuples compact. Only rows reaching the visible range need individual words.
const empty = Object.freeze([])
class LyricRow {
  constructor(values) {
    if (!Array.isArray(values) || values.length < 5 || (values.length - 5) % 4) throw Error('歌词行格式错误')
    this.ms = values[0]
    this.text = values[1]
    this.translation = values[2]
    this.romanization = values[3]
    this.isCredit = values[4]
    this.data = values
    this.hasWords = values.length > 5
    this.wordEnd = this.hasWords ? values.at(-2) + values.at(-1) : -Infinity
  }

  get words() {
    if (!this.hasWords) return empty
    const v = this.data,
      list = []
    for (let i = 5; i < v.length; i += 4)
      list.push({ offset: v[i], length: v[i + 1], startMs: v[i + 2], durationMs: v[i + 3] })
    return list
  }
}

export function hasWords(line) {
  return line.hasWords ?? line.words.length > 0
}

export function untimed(line) {
  if (!hasWords(line)) return line
  const { ms, text, translation, romanization, isCredit } = line
  return { ms, text, translation, romanization, isCredit, words: empty }
}

function appendRows(rows, page) {
  const input = JSON.parse(page)
  if (!Array.isArray(input) || !input.length || input.length > 256) throw Error('歌词分组格式错误')
  for (const row of input) rows.push(new LyricRow(row))
}

// The message containing the final count and the frame events can arrive on
// different IPC paths. Decode small pages as they arrive, but never publish
// a partial timeline. A new selection releases an outstanding wait at once.
export function lyricStream() {
  const rows = []
  let count = 0,
    expected,
    error,
    cancelled = false,
    closed = false,
    wake
  const signal = () => {
    if (cancelled || error || count >= expected) wake?.()
  }
  return {
    append(index, page) {
      if (cancelled || closed || error) return
      try {
        if (index !== count) throw Error('歌词分组顺序错误')
        appendRows(rows, page)
        count++
      } catch (err) {
        error = err
      }
      signal()
    },
    cancel() {
      if (closed) return
      cancelled = true
      rows.length = 0
      signal()
    },
    async finish(size) {
      if (expected !== undefined || !Number.isSafeInteger(size) || size < 0) throw Error('歌词分组数量错误')
      expected = size
      if (!cancelled && !error && count < size) {
        await new Promise((resolve) => {
          const timeout = setTimeout(resolve, 3000)
          wake = () => {
            clearTimeout(timeout)
            resolve()
          }
        })
        wake = undefined
      }
      closed = true
      if (cancelled) return null
      if (error) throw error
      if (count !== size) throw Error('歌词分组不完整')
      return rows
    },
  }
}

async function yieldToPlayer() {
  if (globalThis.scheduler?.yield) await globalThis.scheduler.yield()
  else await new Promise((resolve) => setTimeout(resolve, 0))
}

// Keep the legacy shape for older cores and test services. A new selection
// invalidates an in-flight decode without publishing even a partial sheet.
export async function decodeLyrics(result, current = () => true) {
  if (!current()) return null
  if (!result.pages) return result.lines || []
  const lines = []
  let start = performance.now()
  for (const page of result.pages) {
    appendRows(lines, page)
    if (performance.now() - start >= 4) {
      await yieldToPlayer()
      if (!current()) return null
      start = performance.now()
    }
  }
  return lines
}
