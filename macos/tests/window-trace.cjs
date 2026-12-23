// Measure compositor submissions within each renderer mark. Store only timings,
// no screenshots, URLs, user data or raw trace files.
const assert = require('node:assert/strict')
const { once } = require('node:events')
const roll = (a, b) => Math.round(((a * 1000) / b) * 100) / 100

async function traceWindow(w) {
  const client = await w.context().newCDPSession(w)
  const marks = new Map(),
    commits = [],
    draws = []
  client.on('Tracing.dataCollected', ({ value }) => {
    for (const { name, ts } of value) {
      if (name === 'CommitPresentedFrameToCA') commits.push(ts / 1000)
      if (name === 'Display::DrawAndSwap') draws.push(ts / 1000)
      if (name.startsWith('PT-')) marks.set(name, ts / 1000)
    }
  })
  await client.send('Tracing.start', {
    categories: 'blink.user_timing,viz,gpu',
    transferMode: 'ReportEvents',
  })
  return async (samples) => {
    const ready = once(client, 'Tracing.tracingComplete')
    await client.send('Tracing.end')
    await ready
    await client.detach()
    for (const sample of samples) {
      const t0 = marks.get('PT-start-' + sample.mode),
        t1 = marks.get('PT-end-' + sample.mode)
      assert(t1 > t0)
      function stats(stamps) {
        const list = stamps.filter((t) => t >= t0 && t < t1).sort((a, b) => a - b)
        if (list.length < 2) return null
        const gaps = list
          .slice(1)
          .map((x, i) => x - list[i])
          .sort((a, b) => a - b)
        return {
          count: list.length,
          rate: roll(gaps.length, list.at(-1) - list[0]),
          p95: +gaps[Math.floor(gaps.length * 0.95)].toFixed(2),
          max: +gaps.at(-1).toFixed(2),
        }
      }
      sample.compositor = stats(draws)
      sample.coreAnimation = stats(commits)
    }
  }
}

module.exports = traceWindow
