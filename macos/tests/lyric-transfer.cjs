// Measure before the first active lyric, which the steady-state sampler skips.
// Restrict collection to the disposable app in long.cjs. No trace, arguments,
// source URLs or lyric text are written to disk.
const { once } = require('node:events')
const assert = require('node:assert/strict')

async function watchTransfer(w) {
  const client = await w.context().newCDPSession(w)
  const names = new Map()
  const values = new Map()
  client.on('Tracing.dataCollected', ({ value }) => {
    for (const entry of value) {
      const { name, ph, pid, tid, dur, args } = entry
      if (ph === 'M' && name === 'thread_name') names.set(pid + '/' + tid, args.name)
      if (ph !== 'X' || (name !== 'Receive mojo reply' && name !== 'ThreadControllerImpl::RunTask')) continue
      const key = pid + '/' + tid
      let peak = values.get(key)
      if (!peak) values.set(key, (peak = { reply: 0, task: 0 }))
      const type = name === 'Receive mojo reply' ? 'reply' : 'task'
      peak[type] = Math.max(peak[type], dur || 0)
    }
  })
  await client.send('Tracing.start', {
    categories: 'toplevel,renderer.scheduler,blink,devtools.timeline',
    transferMode: 'ReportEvents',
  })
  return async function finish() {
    const ready = once(client, 'Tracing.tracingComplete')
    await client.send('Tracing.end')
    await ready
    await client.detach()
    function max(thread, field) {
      return (
        Math.round(
          Math.max(0, ...[...values].filter(([k]) => names.get(k) === thread).map(([, v]) => v[field])) / 100,
        ) / 10
      )
    }
    const result = {
      replyMs: max('CrRendererMain', 'reply'),
      rendererMs: max('CrRendererMain', 'task'),
      mainMs: max('CrBrowserMain', 'task'),
    }
    console.log('lyric entry', JSON.stringify(result))
    assert(
      result.replyMs > 0 && result.rendererMs > 0 && result.mainMs > 0,
      'trace did not record the lyric entry',
    )
    if (!process.env.BASELINE) assert(result.replyMs < 125, 'large synchronous receive task on lyric entry')
  }
}

module.exports = watchTransfer
