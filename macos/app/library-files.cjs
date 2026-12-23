// User-selected paths never come from renderer IPC. Return song keys and display names only.
const { dialog, shell, nativeImage } = require('electron')
const fs = require('node:fs/promises')
const path = require('node:path')
exports.libraryFiles = async (window, options, rpc, audioTypes, home) => {
  const { action, key, reset } = options
  const privatePath = await fs.realpath(home)
  const outside = (file) => {
    if (file === privatePath || file.startsWith(privatePath + path.sep))
      throw Error('请在应用数据目录以外选择位置')
    return file
  }
  async function pick(title, extensions, description = '音乐文件') {
    const result = await dialog.showOpenDialog(window, {
      title,
      properties: extensions ? ['openFile'] : ['openDirectory', 'createDirectory'],
      filters: extensions ? [{ name: description, extensions }] : [],
    })
    if (result.canceled || !result.filePaths.length) return null
    const file = outside(await fs.realpath(result.filePaths[0]))
    const stat = await fs.stat(file)
    if (
      extensions
        ? !stat.isFile() || !extensions.includes(path.extname(file).slice(1).toLowerCase())
        : !stat.isDirectory()
    )
      throw Error('请选择有效的文件或目录')
    return file
  }
  switch (action) {
    case 'export': {
      const save = await dialog.showSaveDialog(window, {
        title: '导出独立本机歌单',
        defaultPath: 'PureTune-本机歌单-' + new Date().toISOString().slice(0, 10) + '.json',
        filters: [{ name: '本机歌单备份', extensions: ['json'] }],
        properties: ['createDirectory', 'showOverwriteConfirmation'],
      })
      if (save.canceled || !save.filePath) return null
      const output = outside(
        path.join(await fs.realpath(path.dirname(save.filePath)), path.basename(save.filePath)),
      )
      if (!output.toLowerCase().endsWith('.json')) throw Error('请使用 JSON 格式')
      return rpc('deviceExport', { text: output })
    }
    case 'preview': {
      const file = await pick('预览本机歌单备份', ['json'], '本机歌单备份')
      return file && rpc('devicePreview', { text: file })
    }
    case 'download':
    case 'watch':
    case 'buffer': {
      const folder = reset
        ? ''
        : await pick(
            { download: '选择音乐下载目录', watch: '监听本地音乐文件夹', buffer: '选择下一首预缓冲目录' }[
              action
            ],
          )
      if (folder === null) return null
      return rpc('mediaFolder', { key: action, text: folder })
    }
    case 'relink':
    case 'root': {
      const many = action === 'root'
      const file = await pick(many ? '选择新的音乐根目录' : '重新定位音频文件', many ? null : audioTypes)
      if (!file) return null
      const plan = await rpc('planLocation', { key, flag: many, text: file })
      const { response } = await dialog.showMessageBox(window, {
        type: 'question',
        message: '重新定位 ' + plan.count + ' 个音频文件？',
        detail: plan.names.join('\n') + '\n只更新曲库引用，原文件与播放记录保留。',
        buttons: ['重新定位', '取消'],
        cancelId: 1,
        defaultId: 0,
      })
      return rpc('applyLocation', { key: plan.token, flag: response === 0 })
    }
    case 'cover': {
      if (reset) return rpc('localCover', { key, flag: true })
      const file = await pick('选择这首歌的本机封面', ['png', 'jpg', 'jpeg', 'webp'], '封面图片')
      if (!file) return null
      if ((await fs.stat(file)).size > 16 * 1024 * 1024) throw Error('请选择 16 MB 以内的图片')
      let image = nativeImage.createFromBuffer(await fs.readFile(file))
      if (image.isEmpty()) throw Error('无法读取图片')
      const { width, height } = image.getSize()
      if (Math.max(width, height) > 1600)
        image = image.resize(width > height ? { width: 1600 } : { height: 1600 })
      return rpc('localCover', { key, text: image.toPNG().toString('base64') })
    }
    case 'show': {
      const folder = await rpc('openDownloads')
      if (!(await fs.stat(folder)).isDirectory() || (await shell.openPath(folder)))
        throw Error('无法打开下载目录')
      return true
    }
    default:
      throw Error('未知的曲库操作')
  }
}
