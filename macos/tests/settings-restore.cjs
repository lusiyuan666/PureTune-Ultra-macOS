// Exercise persistence across clean launches without playing audio, contacting a
// service, reading account data or changing the signed app's real preferences.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { createInterface } = require('node:readline')

const resources = process.env.PURETUNE_EXE
  ? path.resolve(path.dirname(process.env.PURETUNE_EXE), '../Resources')
  : null
const app = resources ? path.join(resources, 'app/app') : path.resolve(__dirname, '../app')
const core =
  process.env.CORE || (resources ? path.join(resources, 'core/PureTuneCore') : '.build/core/PureTuneCore')
const runtime = require(path.join(app, 'runtime-policy.cjs'))
const { settings } = require(path.join(app, 'maintenance.cjs'))

// Send one request at a time and ignore unsolicited state notifications.
async function launch(dir, check) {
  const proc = spawn(core, ['--data-dir', dir], { stdio: ['pipe', 'pipe', 'inherit'] })
  const exited = once(proc, 'exit')
  const input = createInterface({ input: proc.stdout })
  const replies = input[Symbol.asyncIterator]()
  let id = 0
  async function rpc(op, args = {}) {
    proc.stdin.write(JSON.stringify({ id: ++id, op, args }) + '\n')
    for (;;) {
      const { value, done } = await replies.next()
      assert(!done, 'core stopped during ' + op)
      const reply = JSON.parse(value)
      if (!reply.id) continue
      assert.equal(reply.id, id)
      if (reply.error) throw Error(reply.error)
      return reply.data
    }
  }
  const timer = setTimeout(() => proc.kill(), 20000)
  try {
    await check(rpc)
  } finally {
    proc.stdin.end('quit\n')
    try {
      const [code] = await exited
      assert.equal(code, 0)
    } finally {
      clearTimeout(timer)
      input.close()
    }
  }
}
async function uiPreferences(dir) {
  const store = runtime.storage(dir)
  assert.equal(store.migrate({ deepSaver: true }).profile, 'Game')
  const options = {
    detectFullscreen: false,
    switchForGames: false,
    restoreAfterGame: false,
    showResourceUsage: false,
    hideGameCaptions: false,
    hideFullCaptions: false,
    pinCaptions: false,
    loginHidden: false,
    resumeAtLogin: false,
    shareSystemPlayback: false,
    deferSystemCover: false,
  }
  for (const [key, flag] of Object.entries(options)) await store.change(null, null, { key, flag })
  await store.change(null, null, { key: 'profile', text: 'Extreme' })
  await store.change(null, null, { key: 'presentation', text: 'standard' })
  const picker = { showOpenDialog: async () => ({ filePaths: ['/Games/比赛.app', '/Test/比赛.app'] }) }
  await store.change(null, picker, { key: 'addProgram' })
  const restored = runtime.storage(dir).migrate({ deepSaver: true })
  assert.deepEqual(restored, {
    ...options,
    profile: 'Extreme',
    presentation: 'standard',
    programs: ['比赛.app'],
  })
  assert.deepEqual(runtime.launchPolicy({ packaged: true, login: true }, restored), {
    hidden: false,
    resume: false,
  })
  const sample = {
    sweep: 2,
    songSweep: { '0-4': 1, '1-3': 0, '0-47-cloud-50-123456789abc': 2, invalid: 1, '1-30': 3 },
    hiddenNav: ['daily', 'cloud', 'daily', 'invalid'],
    fps: 0,
  }
  const restoredUI = settings(JSON.parse(JSON.stringify(sample)))
  assert.equal(restoredUI.sweep, 2)
  assert.equal(restoredUI.fps, 0)
  assert.deepEqual(restoredUI.songSweep, { '0-4': 1, '1-3': 0, '0-47-cloud-50-123456789abc': 2 })
  assert.deepEqual(restoredUI.hiddenNav, ['daily', 'cloud'])
  console.log(
    'PASS runtime persistence, login policy, caption controls, sidebar and lyric preference validation',
  )
}
async function mediaPreferences(dir) {
  const file = path.join(dir, 'media-options.json')
  const queue = path.join(dir, 'queue.json')
  const read = (name) => JSON.parse(fs.readFileSync(name, 'utf8'))
  const recent = { 'synthetic-account': 1700000000000 }
  fs.writeFileSync(file, JSON.stringify({ RecentSync: recent }))
  const tracks = [
    { source: 0, id: 43, name: '普通曲目' },
    { source: 1, id: 45, name: '已缓存曲目', offlineOnly: true },
    { source: 0, id: 47, name: '云盘原件', cloudSongId: 50, cloudOwnerId: 19 },
  ]
  fs.writeFileSync(
    queue,
    JSON.stringify({
      queue: tracks,
      current: '0-43',
      localHearts: [],
      quality: [9, 4],
      volume: 0,
    }),
  )
  const selected = { download: 'Downloads', buffer: 'Buffer', watch: 'Library' }
  for (const name of Object.values(selected)) fs.mkdirSync(path.join(dir, name), { recursive: true })
  const checkRows = ({ state, queue: rows }) => {
    assert(!state.playing && !state.exclusive)
    assert.equal(rows.length, 3)
    assert.equal(rows[1].key, '1-45-offline')
    assert.equal(rows[1].offlineOnly, true)
    assert.match(rows[2].key, /^0-47-cloud-50-[0-9a-f]{12}$/i)
    assert.equal(rows[2].cloud, true)
  }
  await launch(dir, async (rpc) => {
    const initial = await rpc('state')
    checkRows(initial)
    // QQ's retired HR selection becomes Master. QQ premium is invalid on NetEase.
    assert.deepEqual(initial.state.preferences, [2, 6])
    const before = await rpc('mediaStatus')
    assert(before.showFreeListenCountdown && before.neteaseAutoOfflineCache && before.freeSnapshotAuto)
    assert.equal(before.neteaseFreeListenScope, 1)
    for (const [key, value] of Object.entries({ scope: 2, limit: 768, snapshotLimit: 1536 })) {
      await rpc('mediaOption', { key, value })
    }
    for (const key of ['countdown', 'auto', 'snapshots']) await rpc('mediaOption', { key, flag: false })
    for (const [key, name] of Object.entries(selected))
      await rpc('mediaFolder', { key, text: path.join(dir, name) })
    await rpc('mediaOption', { key: 'retryForSession', flag: true })
    await rpc('quality', { source: 0, value: 4 })
    await rpc('quality', { source: 1, value: 9 })
    assert.equal(await rpc('sourceLock', { key: '0-43', flag: true }), true)
    assert.equal((await rpc('mediaStatus')).retryForSession, true)
  })
  assert.deepEqual(read(file).RecentSync, recent)
  assert(!Object.hasOwn(read(file), 'RetryForSession'))
  assert.deepEqual(read(queue).quality, [4, 9])
  assert.equal(read(queue).queue[2].cloudOwnerId, 19)
  const checkPersisted = async (rpc) => {
    const current = await rpc('state')
    checkRows(current)
    assert.deepEqual(current.state.preferences, [4, 9])
    assert.equal(current.state.listenScope, 0, 'preferences cannot assign account privileges')
    const status = await rpc('mediaStatus')
    for (const [key, value] of Object.entries({
      neteaseFreeListenScope: 2,
      songCacheLimitMb: 768,
      freeSnapshotLimitMb: 1536,
      showFreeListenCountdown: false,
      neteaseAutoOfflineCache: false,
      freeSnapshotAuto: false,
      retryForSession: false,
      folder: 'Downloads',
      buffer: 'Buffer',
      watch: 'Library',
      watching: true,
    }))
      assert.equal(status[key], value, key)
    return { current, status }
  }
  await launch(dir, async (rpc) => {
    const { current, status } = await checkPersisted(rpc)
    assert.equal(current.state.track.originalOnly, true)
    assert.equal(status.directReadRetry, false)
    await rpc('mediaOption', { key: 'retry', flag: true })
    await rpc('sourceLock', { key: '0-43', flag: false })
    await assert.rejects(rpc('mediaOption', { key: 'snapshotLimit', value: 0 }))
    await assert.rejects(rpc('mediaFolder', { key: 'download', text: 'relative/path' }))
  })
  await launch(dir, async (rpc) => {
    const { current, status } = await checkPersisted(rpc)
    assert.equal(current.state.track.originalOnly, false)
    assert.equal(status.directReadRetry, true)
    assert.equal(await rpc('artRetryAllowed'), true)
  })
  assert.deepEqual(read(file).RecentSync, recent)
  console.log(
    'PASS three isolated core launches, media folders, cache limits, retry scope, quality, locks and queue identity',
  )
}
async function run() {
  fs.accessSync(core, fs.constants.X_OK)
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pt-preferences-'))
  try {
    await uiPreferences(dir)
    await mediaPreferences(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
