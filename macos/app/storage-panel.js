import { $, btn, modal, rpc, toast } from './ui-kit.js'
import { cfg, ctx, save, captionOptions, applySweep } from './player.js'
const op = (action, extra) => rpc('maintenance', { action, ...extra })
const mb = (bytes) => (bytes / 1048576).toFixed(1) + ' MB'
export async function storage(action, key, refresh) {
  const close = () => $('dialog').close()
  if (action === 'prefSave') {
    const {
      theme,
      skin,
      palette,
      glass,
      lyricMotion,
      backdrop,
      captionStyle,
      captionOpacity,
      captionSize,
      fps,
      delay,
      size,
      blur,
      rowHeight,
      hotkeys,
      offset,
      opaque,
      contrast,
      motion,
      estimate,
      pulse,
      roman,
      translate,
      blurEnabled,
      autoHide,
      hideLyrics,
      hideCover,
      hideArtist,
      hideAlbum,
      visualizer,
      energySaver,
    } = cfg
    if (
      await op('export', {
        values: {
          theme, sweep:cfg.sweep, songSweep:cfg.songSweep, hiddenNav:cfg.hiddenNav,
          profile:ctx.runtime?.profile,presentation:ctx.runtime?.presentation,
          skin: skin || null,
          palette,
          glass,
          lyricMotion,
          backdrop,
          captionStyle,
          captionOpacity,
          captionSize,
          classicCaptionSize: cfg.classicCaptionSize,
          immersiveCaptionSize: cfg.immersiveCaptionSize,
          fps,
          delay,
          size,
          blur,
          rowHeight,
          hotkeys,
          offset,
          opaque,
          contrast,
          motion,
          estimate,
          pulse,
          roman,
          translate,
          blurEnabled,
          autoHide,
          hideLyrics,
          hideCover,
          hideArtist,
          hideAlbum,
          visualizer,
          energySaver,
        },
      })
    )
      toast('备份已保存在本机')
    return
  }
  if (action === 'prefPreview') {
    const info = await op('preview')
    if (!info) return
    modal(
      '<h2>恢复偏好与歌词</h2><p>备份中有 ' +
        info.fields +
        ' 项偏好、' +
        info.offsets +
        ' 首歌曲的校时、' +
        info.lyrics +
        ' 条手动匹配的歌词。</p><p>会覆盖备份中列出的偏好和快捷键组合。保留已有歌词与校时，不会开启全局快捷键。</p><header>' +
        btn('closeDialog', '', '取消') +
        btn('prefApply:' + info.ticket, 'RotateCcw', '确认恢复', '确认恢复', 'accent') +
        '</header>',
    )
    return
  }
  if (action === 'prefApply') {
    const { prefs, count } = await op('restore', { ticket: key })
    if (cfg.shortcuts && prefs.hotkeys) {
      try {
        await rpc('shortcuts', { flag: true, keys: prefs.hotkeys })
      } catch (e) {
        await rpc('shortcuts', { flag: true, keys: cfg.hotkeys })
        throw e
      }
    }
    if(prefs.songSweep)prefs.songSweep={...prefs.songSweep,...cfg.songSweep}
    if (prefs.offset) prefs.offset = { ...prefs.offset, ...cfg.offset }
    for(const key of ['profile','presentation']){
      if(prefs[key]){
        ctx.runtime=await rpc('runtimeOption',{key,text:prefs[key]})
        delete prefs[key]
      }
    }
    Object.assign(cfg, prefs)
    if(ctx.runtime)cfg.backgroundSaver=ctx.runtime.profile!=='Extreme'
    applySweep()
    save()
    close()
    refresh()
    await rpc('captionOptions', captionOptions())
    toast('偏好已恢复，新增 ' + count + ' 条手动歌词')
    return
  }
  if (action === 'diagnostics') {
    if (await op('report')) toast('诊断报告已保存到本机')
    return
  }
  let state
  if (action === 'applyLimit') {
    const values = Object.fromEntries(
      [...document.querySelectorAll('#storage select')].map((el) => [el.name, +el.value]),
    )
    state = await op('limits', { values })
  } else if (action === 'trim') {
    if (
      !(await rpc('confirm', {
        text: '清除此项缓存？',
        detail: '保留账号、原始文件、手动匹配与偏好设置。',
        action: '清除',
      }))
    )
      return
    state = await op('trim', { kind: key })
  } else state = await op('status')
  const row = (k, name, values) =>
    '<label>' +
    name +
    '<small>' +
    mb(state[k]) +
    '</small><select aria-label="' +
    name +
    '限额" name="' +
    k +
    '">' +
    values
      .map(
        (n) =>
          '<option value="' + n + '" ' + (state.limits[k] === n ? 'selected' : '') + '>' + n + ' MB</option>',
      )
      .join('') +
    '</select>' +
    btn('trim:' + k, 'Trash2', '', '清除' + name) +
    '</label>'
  modal(
    '<section id="storage"><h2>缓存管理</h2>' +
      row('web', '网页', [64, 128, 256, 512]) +
      row('covers', '封面', [4, 8, 12, 24]) +
      row('lyrics', '歌词', [16, 32, 64, 128]) +
      '<p>网页限额在下次启动时生效。封面限额适用于内存，磁盘已用 '+mb(state.coverDisk||0)+'，超过 128 MB 或 260 张时清理较早的图片。歌词优先清除较旧的自动缓存，手动匹配受保护，可能超过限额。</p><header><small role="status">' +
      (action === 'applyLimit' ? '已保存限额' : '') +
      '</small><em></em>' +
      btn('applyLimit', '', '保存限额', '保存限额', 'accent') +
      '</header></section>',
  )
}
