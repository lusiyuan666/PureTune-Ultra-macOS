import { $, $$, btn, icon, esc, rpc, pop, modal, toast } from './ui-kit.js'
import { cfg, save } from './player.js'

const dialog = () => $('dialog')
const cut = (value) => String(value).replace(/^Error invoking remote method .*?Error: /, '')
let adding, restoring, localName
export function resetDeviceEditor() {
  if (dialog().open) return
  adding = null
  if (restoring) rpc('deviceRestore', { key: restoring, flag: false }).catch(() => {})
  restoring = null
}
export function devicesHeader() {
  return `<header class="actions deviceTools">${btn('deviceNew', 'Plus', '新建歌单', '新建本机歌单', 'accent')}<em></em>${btn('deviceExport', 'ArrowDownToLine', '导出')}${btn('deviceImport', 'FolderOpen', '导入')}</header><p class="scope-note">仅保存在这台 Mac。可以混排本地、QQ 音乐与网易云音乐，在线歌曲仍需原平台授权。</p>`
}
export function deviceMeta(page, songs) {
  const counts = ['网易云', 'QQ', '本地']
    .map((n, i) => n + ' ' + songs.filter((t) => t.source === i).length)
    .join(' · ')
  return `<header class="list-details device-meta">${icon('ListMusic', 16)}<small title="${esc(counts)}">本机歌单 · ${counts}</small><em></em>${btn('deviceMenu', 'Ellipsis', '', '管理本机歌单')}</header>`
}
export function libraryTools(details, rule) {
  const opt = (value, name = value) =>
    `<option value="${esc(value)}" ${value === rule ? 'selected' : ''}>${esc(name)}</option>`
  return `<header class="actions libraryTools"><select id="libraryFilter" aria-label="筛选本地曲库">
  ${opt('', '所有歌曲')}${opt('路径失效', '路径失效 · ' + details.missing)}${opt('疑似重复')}${opt('无损格式')}
  <optgroup label="格式">${details.formats.map((f) => opt(f, f.slice(1).toUpperCase())).join('')}</optgroup>
  <optgroup label="年份">${details.years.map((y) => opt(y, y + ' 年')).join('')}</optgroup></select>
  <em></em>${details.missing ? btn('moveRoot', 'FolderOpen', '更换根目录') : ''}${btn('watchFolder', 'FolderPlus', '监听目录')}${btn('rescan', 'RefreshCw', '重新扫描')}${btn('libraryDone', 'Check', '完成')}</header>`
}
export function cloudTools(info, count) {
  const capacity =
    info.max > 0
      ? (info.used / 1073741824).toFixed(1) + ' / ' + (info.max / 1073741824).toFixed(1) + ' GB'
      : ''
  return `<header id="cloudTools" class="actions"><small>已加载 ${count} / ${Math.max(info.total, count)} 首${info.skipped ? ' · 跳过 ' + info.skipped + ' 条无效记录' : ''}</small><em></em><small>${capacity}</small>${btn('reload', 'RefreshCw', '', '刷新云盘')}</header>`
}
export const cloudAfter = (info) =>
  info.more ? `<div id="cloudMore">${btn('cloudNext', 'ChevronDown', '加载下一页')}</div>` : ''
export function openSidebarOptions(pages, logged) {
  const names = pages.filter(([id]) => id !== 'cloud' || (!cfg.source && logged))
  modal(`<h2>侧栏显示</h2><p>勾选需要保留的入口。隐藏入口不会删除任何歌单或播放记录。</p>
    <div id="sidebarChoices">${names.map(([id, i, n]) => `<label>${icon(i, 16)}${esc(n)}<em></em><input type="checkbox" role="switch" data-nav="${id}" ${!cfg.hiddenNav?.includes(id) ? 'checked' : ''}></label>`).join('')}</div>
    <header>${btn('navReset', 'RotateCcw', '恢复默认')}<em></em>${btn('closeDialog', 'Check', '完成', '完成', 'accent')}</header>`)
}
export function saveSide(reset, refresh) {
  const hidden = new Set(cfg.hiddenNav || [])
  for (const el of $$('[data-nav]')) {
    if (reset) el.checked = true
    if (el.checked) hidden.delete(el.dataset.nav)
    else hidden.add(el.dataset.nav)
  }
  cfg.hiddenNav = [...hidden]
  save()
  refresh()
}
export async function manageCollection(
  op,
  k,
  el,
  { page, go, selected, editing, snapshot, refresh, details },
) {
  const file = (action, args = {}) => rpc('libraryFile', { action, ...args })
  const edit = (from, opts = {}) => rpc('deviceEdit', { key: page.key || '', from, ...opts })
  const show = async (key) =>
    go(
      { id: 'list', key, title: '本机歌单', list: { key, device: true, bound: true, edit: true, source: 2 } },
      false,
    )
  switch (op) {
    case 'deviceMenu':
      return pop(
        el,
        btn('deviceRename', 'SquarePen', '重命名') +
          btn('deviceExport', 'ArrowDownToLine', '导出本机歌单') +
          btn('deviceDelete', 'Trash2', '删除歌单'),
      )
    case 'deviceNew':
    case 'deviceRename':
    case 'newDestination': {
      const rename = op === 'deviceRename'
      adding = op === 'newDestination' ? editing?.keys?.slice() : []
      localName = rename ? page.key : ''
      modal(
        `<h2>${rename ? '重命名' : '新建'}本机歌单</h2><p>${adding?.length ? '同时添加 ' + adding.length + ' 首歌曲。' : ''}仅保存在这台 Mac。</p><input id="deviceName" placeholder="歌单名称" value="${rename ? esc(page.title) : ''}"><header>${btn('closeDialog', '', '取消')}${btn('deviceSave', 'Check', rename ? '保存' : '创建', '保存本机歌单', 'accent')}</header>`,
      )
      $('#deviceName').focus()
      $('#deviceName').select()
      return
    }
    case 'deviceSave': {
      const text = $('#deviceName')?.value.trim()
      if (!text) return toast('请填写歌单名称')
      if (el.disabled) return
      el.disabled = true
      const picking = adding?.length
      try {
        const res = await edit(localName ? 'rename' : 'create', {
          key: localName || '',
          text,
          keys: adding || [],
        })
        dialog().close()
        if (picking) toast('已添加 ' + res.added + ' 首到新歌单')
        else return show(res.key)
      } finally {
        el.disabled = false
      }
      return
    }
    case 'deviceDrop':
    case 'deviceDelete': {
      const remove = op === 'deviceDrop',
        keys = remove ? selected(k) : []
      if (remove && !keys.length) return toast('请选择歌曲')
      if (
        !(await rpc('confirm', {
          text: remove ? '从歌单移除 ' + keys.length + ' 首歌曲？' : '删除「' + page.title + '」？',
          detail: '仅修改本机歌单。原文件、曲库与平台歌单保留。',
          action: remove ? '移除' : '删除',
        }))
      )
        return
      await edit(remove ? 'remove' : 'delete', { keys })
      return remove ? refresh() : go({ id: 'devices', title: '本机歌单' }, false)
    }
    case 'deviceExport': {
      const answer = await rpc('confirm', {
        text: '导出全部本机歌单？',
        detail: '备份仅含曲目信息和标识，云盘歌曲包含所属账号 ID。请私下保存。',
        action: '选择位置',
      })
      if (!answer) return
      const result = await file('export')
      if (result) toast(`已导出 ${result.count} 张歌单 · ${result.songs} 首`)
      return
    }
    case 'deviceImport': {
      const p = await file('preview')
      if (!p) return
      restoring = p.token
      return modal(`<h2>合并本机歌单</h2><p>新增 ${p.count} 张歌单 · 补充 ${p.added} 首 · 已有 ${p.duplicates} 首 · 未匹配 ${p.skipped} 首</p>
      <p class="previewNames">${p.names.map(esc).join('、')}</p><small>仅补充缺少的记录。其他账号的云盘歌曲和找不到的本地文件会被跳过。</small>
      <header>${btn('closeDialog', '', '取消')}${btn('deviceApply', 'Check', '确认合并', '确认合并', 'accent')}</header>`)
    }
    case 'deviceApply': {
      if (!restoring) return
      const token = restoring
      restoring = null
      const result = await rpc('deviceRestore', { key: token, flag: true })
      dialog().close()
      await go({ id: 'devices', title: '本机歌单' }, false)
      return toast(`现有 ${result.count} 张歌单，共 ${result.songs} 首 · 跳过 ${result.skipped} 首`)
    }
    case 'manageLibrary':
    case 'libraryDone':
      cfg.section = 0
      save()
      return go({ id: 'local', manage: op === 'manageLibrary', title: '本地音乐' }, false)
    case 'watchFolder': {
      const status = await rpc('mediaStatus')
      modal(`<h2>监听音乐文件夹</h2><p>${status.watch ? '当前目录 · ' + esc(status.watch) : '当前未监听文件夹'}</p><small>首次选择时扫描全部子文件夹，之后自动导入新增和重命名的歌曲。移出时保留原曲库记录。</small>
        <header>${status.watch ? btn('stopWatch', 'X', '停止监听') : ''}${btn('setWatch', 'FolderOpen', '选择文件夹', '选择文件夹', 'accent')}</header>`)
      return
    }
    case 'setWatch':
    case 'stopWatch':
      if (await file('watch', { reset: op === 'stopWatch' })) {
        dialog().close()
        await refresh()
        toast(op === 'stopWatch' ? '已停止监听' : '已扫描并开始监听')
      }
      return
    case 'rescan': {
      const res = await rpc('rescan')
      await refresh()
      return toast(`新增 ${res.addedCount} 首 · 重复 ${res.duplicateCount} 首 · 跳过 ${res.skippedCount} 项`)
    }
    case 'moveRoot': {
      const rows = details?.roots || []
      if (!rows.length) return toast('暂无需要更换目录的记录')
      return modal(`<h2>更换根目录</h2><p>选择原目录，再选取新位置。只会重新关联失效且时长相符的文件。</p>
        <section class="options" id="rootList">${rows.map((r) => btn('newRoot:' + r.key, 'FolderOpen', r.name + ' · ' + r.count + ' 首')).join('')}</section>`)
    }
    case 'newRoot':
    case 'relink': {
      const count = await file(op === 'newRoot' ? 'root' : 'relink', { key: k })
      if (count) {
        dialog().close()
        await refresh()
        toast(`已重新定位 ${count} 个文件`)
      }
      return
    }
    case 'chooseCover':
    case 'clearCover': {
      if (!(await file('cover', { key: k, reset: op === 'clearCover' }))) return
      await refresh()
      return toast(op === 'clearCover' ? '已恢复原封面' : '已更新本机封面')
    }
  }
}
