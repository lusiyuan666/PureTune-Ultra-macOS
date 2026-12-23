// Public metadata only. Does not read the installed app's profile or change any playlists.
const { spawn } = require('node:child_process')
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path')
const assert = require('node:assert/strict')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-online-'))
const proc = spawn(process.env.CORE || '.build/core/PureTuneCore', ['--data-dir', profile], {
  stdio: ['pipe', 'pipe', 'inherit'],
})
const pending = new Map()
let seq = 0
require('node:readline')
  .createInterface({ input: proc.stdout })
  .on('line', (line) => {
    const m = JSON.parse(line)
    if (pending.has(m.id)) {
      const finish = pending.get(m.id)
      pending.delete(m.id)
      finish(m)
    }
  })
function request(op, args = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq
    const timeout = setTimeout(() => reject(new Error('timeout ' + op)), 40000)
    pending.set(id, (m) => {
      clearTimeout(timeout)
      if (m.error) reject(Error(m.error))
      else resolve(m.data)
    })
    proc.stdin.write(JSON.stringify({ id, op, args }) + '\n')
  })
}
async function run() {
  const network = await request('networkCheck')
  assert.deepEqual([network.netease, network.qq], ['未登录', '未登录'])
  assert(network.sites.length === 2 && network.sites.every((s) => /连接正常|已连接|服务器限流/.test(s)))
  console.log('PASS anonymous site checks', network.sites)
  const chart = await request('dailyChart', { source: 1, flag: true })
  assert(chart.length > 0 && chart.every((s) => s.source === 1))
  console.log('PASS anonymous QQ chart preview', chart.length)
  const samples = [],
    paired = []
  for (const text of ['晴天 周杰伦', '小幸运 田馥甄', 'Drag Me Down', '稻香 周杰伦', '光年之外 邓紫棋']) {
    const [qq, net] = await Promise.all([1, 0].map((source) => request('search', { text, source })))
    assert(qq.length && net.length)
    assert(qq.every((t) => t.source === 1) && net.every((t) => t.source === 0))
    const q = qq.find((t) => t.durationMs > 90000)
    if (q) {
      samples.push(q)
      paired.push([q, net[0]])
    }
  }
  const methods = {}
  for (const item of samples) {
    const result = await request('chorus', { key: item.key })
    const type = result?.reason || '无可靠标记'
    methods[type] = (methods[type] || 0) + 1
    if (result) assert(result.start > 1 && result.start < item.durationMs / 1000 - 2)
  }
  console.log('PASS searches on both providers, QQ marker sample', samples.length, methods)
  assert(samples.length >= 3 && Object.keys(methods).some((m) => m !== '无可靠标记'))
  for (const [index, platform] of [
    [0, '网易云音乐'],
    [1, 'QQ 音乐'],
  ]) {
    let ok = false
    for (const pair of paired.slice(0, 3)) {
      const key = pair[index].key
      try {
        const change = await request('lyrics', { key, to: pair[1 - index].key })
        assert(change.lines.length > 0 && change.source.includes(platform))
        const same = await request('lyrics', { key })
        assert.equal(same.source, change.source)
        const reset = await request('lyrics', { key, text: 'reset' })
        assert(reset.source !== change.source && (!reset.lines.length || reset.source.includes('原版')))
        ok = true
        break
      } catch (e) {
        if (e.name === 'AssertionError') throw e
      }
    }
    assert(ok, 'could not confirm lyric source ' + platform)
  }
  console.log('PASS real manual lyric match, cached selection and original lyrics on both providers')
  if (process.env.TEST_PUBLIC_COMMENTS === '1') {
    for (const i of [0, 1]) {
      let verified = false
      for (const pair of paired.slice(0, 3)) {
        try {
          const { key, source } = pair[i]
          const first = await request('comments', { key, value: 0 })
          if (!first.hot.length || !first.more) continue
          const next = await request('comments', { key, value: 1 })
          const ids = new Set(first.latest.map((c) => c.id))
          if (!next.latest.some((c) => c.id && !ids.has(c.id))) continue
          assert.equal(next.hot.length, 0)
          assert(first.latest.length > 0 && first.total > 0)
          console.log('PASS public comments', source === 1 ? 'QQ' : 'NetEase', {
            hot: first.hot.length,
            latest: first.latest.length,
            page2: next.latest.length,
          })
          verified = true
          break
        } catch (e) {
          if (e.name === 'AssertionError') throw e
        }
      }
      assert(verified, 'could not verify public comment pagination on source ' + (1 - i))
    }
  }
  const stale = request('chorus', { key: samples[0].key })
  await request('chorus', { key: '' })
  await stale
  assert.equal(await request('smartSource', { flag: false }), false)
  assert.equal(await request('smartSource', { flag: true }), true)
  console.log('PASS smart source switch, clear during metadata query')
}
proc.once('exit', () => fs.rmSync(profile, { force: true, recursive: true }))
run()
  .catch((e) => {
    console.error(e.message)
    process.exitCode = 1
  })
  .finally(() => proc.stdin.end('quit\n'))
