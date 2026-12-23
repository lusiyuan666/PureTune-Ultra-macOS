// Exercise the real before-quit handler against a loopback-only update request.
// Separate processes keep the fetch shim and diagnostics subscriptions isolated.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { once } = require('node:events')
const { _electron } = require('playwright')

async function probe(point, url) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pt-update-quit-'))
  const trace = path.join(dir, 'quit-events')
  const exe = process.env.PURETUNE_EXE
  let instance, proc, timer
  try {
    fs.mkdirSync(path.join(dir, 'Updates'))
    fs.writeFileSync(path.join(dir, 'Updates', 'preferences.json'), '{"automatic":false}')
    instance = await _electron.launch({
      executablePath:
        exe ||
        process.env.ELECTRON ||
        path.resolve('.build/vendor/electron/Electron.app/Contents/MacOS/Electron'),
      args: [...(exe ? [] : [path.resolve('.')]), '--user-data-dir=' + dir],
    })
    proc = instance.process()
    const w = await instance.firstWindow()
    await w.locator('nav button').first().waitFor()
    assert.equal(await instance.evaluate(({ app }) => app.getPath('userData')), dir)
    await instance.evaluate(
      ({ app }, { trace, point, url }) => {
        const fs = process.getBuiltinModule('node:fs')
        const log = (event) => fs.appendFileSync(trace, event + '\n')
        process.once('uncaughtExceptionMonitor', () => log('error'))
        app.once('will-quit', () => log('quit'))
        const original = globalThis.fetch
        let inside = false,
          triggered = false
        const stop = () => {
          if (triggered) return
          triggered = true
          log(point)
          app.quit()
        }
        const created = process.getBuiltinModule('node:diagnostics_channel').channel('undici:request:create')
        created.subscribe(() => {
          if (inside && point === 'constructor') stop()
        })
        globalThis.fetch = (_, options) => {
          inside = true
          try {
            const response = original(url, options)
            if (point === 'body') {
              response.then(
                (r) => {
                  if (r.ok)
                    setTimeout(() => {
                      if (r.bodyUsed && r.body.locked) stop()
                      else log('body not being read')
                    }, 50)
                },
                () => log('no response'),
              )
            }
            return response
          } finally {
            inside = false
          }
        }
      },
      { trace, point, url },
    )
    const exit = once(proc, 'exit')
    await w.evaluate(() => {
      setTimeout(() => void window.pure.invoke('update', { action: 'check' }), 30)
    })
    const [code, signal] = await Promise.race([
      exit,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Timed out during ' + point)), 40000)
      }),
    ])
    assert.equal(signal, null)
    assert.equal(code, 0)
    assert.deepEqual(fs.readFileSync(trace, 'utf8').trim().split('\n'), [point, 'quit'])
    console.log('PASS normal update quit during', point)
  } catch (e) {
    if (fs.existsSync(trace)) console.error(fs.readFileSync(trace, 'utf8'))
    throw e
  } finally {
    clearTimeout(timer)
    if (proc && proc.exitCode == null && proc.signalCode == null) {
      const stopped = once(proc, 'exit')
      proc.kill('SIGKILL')
      await stopped
    }
    await instance?.close().catch(() => {})
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

async function run() {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.write('{')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    for (const point of ['constructor', 'body'])
      await probe(point, 'http://127.0.0.1:' + server.address().port + '/')
  } finally {
    server.close()
    server.closeAllConnections()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
