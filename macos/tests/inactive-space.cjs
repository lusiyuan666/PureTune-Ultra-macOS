// For a locked test desktop only. Replace one read-only visibility sensor
// inside the isolated Playwright child, never in a normal application launch.
// Minimize, hide, power events, timers, playback and rendering stay native.
if (process.env.TEST_OCCLUSION_FIXTURE === '1') {
  const { _electron } = require('playwright')
  const launch = _electron.launch.bind(_electron)
  _electron.launch = async (options) => {
    const instance = await launch(options)
    await instance.firstWindow()
    await instance.evaluate(({ app, BrowserWindow }) => {
      const path = process.getBuiltinModule('path')
      const os = process.getBuiltinModule('os')
      const fs = process.getBuiltinModule('fs')
      const temp = fs.realpathSync(os.tmpdir()) + path.sep
      if (!fs.realpathSync(app.getPath('userData')).startsWith(temp)) throw Error('isolated profile required')
      const load = process
        .getBuiltinModule('module')
        .createRequire(path.join(app.getAppPath(), 'package.json'))
      const dir = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), '.build')
      const sensor = load(path.join(dir, 'NowPlaying.node'))
      const win = BrowserWindow.getAllWindows()[0]
      sensor.obscured = () =>
        BrowserWindow.getAllWindows().some((w) => w.getTitle() === 'PureTune test occluder')
      if (win.isVisible()) win.emit('show')
    })
    console.log('TEST desktop occlusion input simulated')
    return instance
  }
}
