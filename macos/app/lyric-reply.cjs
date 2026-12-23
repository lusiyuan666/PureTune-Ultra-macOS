// Each receiver belongs to one pending core request. Forward small messages
// directly to the requesting frame. Non-window clients can collect them here.
function lyricReply(forward) {
  let count = 0,
    closed = false
  const pages = []
  return {
    append(index, page) {
      if (closed || index !== count || typeof page !== 'string') throw Error('歌词分组顺序错误，请重试')
      if (forward) forward(index, page)
      else pages.push(page)
      count++
    },
    finish(data) {
      if (closed) throw Error('歌词传输已结束')
      closed = true
      // Older cores can still supply a single reply.
      if (!count && data?.pageCount == null && (Array.isArray(data?.pages) || Array.isArray(data?.lines)))
        return data
      if (data?.pageCount !== count) throw Error('歌词分组不完整，请重试')
      if (forward) return data
      const { pageCount, ...sheet } = data
      return { ...sheet, pages }
    },
  }
}

module.exports = { lyricReply }
