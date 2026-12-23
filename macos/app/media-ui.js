import { comparing, listenButton } from './listen-details.js'
import { $, $$, btn, icon, modal, esc, rpc, toast, guard } from './ui-kit.js'
import { cfg, ctx as c } from './player.js'

const mb = (bytes) =>
  bytes >= 1073741824 ? (bytes / 1073741824).toFixed(2) + ' GB' : ((bytes || 0) / 1048576).toFixed(1) + ' MB'
const usage = (u) => (u?.count || 0) + ' 首 · ' + mb(u?.bytes || 0)
let statusTicket = 0,
  countdown,
  dismissed,
  lastGrant,
  grantDeadline = 0,
  grantVersion = 0
const toggle = (key, label, value, disabled = false) =>
  `<label>${label}<em></em><input data-media="${key}" type="checkbox" role="switch" ${value ? 'checked' : ''} ${disabled ? 'disabled' : ''}></label>`
const capacity = (key, label, value, canDisable) => `<label class="cap">${label}<em></em>
<input type="number" data-cap="${key}" step="0.01" min="${canDisable ? 0 : 0.25}" max="100" value="${+(value / 1024).toFixed(3)}" aria-label="${label}"> GB
${btn('applyCap:' + key, 'Check', '应用')}${canDisable ? btn('cacheSwitch', 'Power', value ? '关闭缓存' : '开启缓存') : ''}</label>`
export const mediaSettings =
  () => `<h3>下载与离线缓存</h3><section id="downloadOptions" class="panel glass media-options"><p>正在读取缓存…</p></section>
<h3>免费听歌</h3><section id="freeOptions" class="panel glass media-options"><small>网易云音乐 · 正在核对账号状态</small></section>
<h3>本地曲库与网络</h3><section id="mediaOptions" class="panel glass media-options"></section>`
function folder(action, title, selected) {
  return `<header><span>${title}</span><small>${esc(selected || (action === 'watch' ? '未监听' : '默认位置'))}</small><em></em>${btn('mediaFolder:' + action, 'FolderOpen', selected ? '更换' : '选择')}${selected ? btn('defaultFolder:' + action, 'RotateCcw', action === 'watch' ? '停止监听' : '恢复默认') : ''}</header>`
}
export async function renderMedia(known) {
  const target = $('#downloadOptions')
  if (!target) return
  const grantAtStart = grantVersion
  const version = ++statusTicket,
    status = known || (await rpc('mediaStatus'))
  if (!target.isConnected || version !== statusTicket) return
  const {
    songCacheLimitMb: limit,
    freeAccount: available,
    neteaseFreeListenScope: scope,
    snapshotAvailable: secure,
  } = status
  const enabled = available && !!scope
  target.innerHTML =
    folder('download', '音乐下载目录', status.folder) +
    `<header><b>播放缓存</b><small>${limit ? usage(status.usage) : '已关闭'}</small><em></em>${btn('openDownloads', 'FolderOpen', '打开下载目录')}</header>` +
    capacity('limit', '容量上限', limit, true) +
    `<small>只保存平台另行允许下载的免费标准音质。播放缓存保留 24 小时，按账号隔离，并预留 1 GB 磁盘空间。清理缓存会保留下载文件。</small>
    <header>${btn('nav:offline', 'WifiOff', '查看离线歌曲')}${btn('cacheQueue', 'ArrowDownToLine', '缓存待播清单')}<em></em>${btn('clearOffline', 'Trash2', '清理播放缓存')}</header>
    <header id="transferLine" role="status"><span></span><em></em>${btn('stopTransfer', 'X', '取消任务')}</header>`
  transferLine({ busy: status.busy, text: status.transferStatus || status.lastTransfer })
  $('#freeOptions').innerHTML = `<label>网易云音乐<small>${esc(status.membership)}</small><em></em>
    <select data-media="scope" aria-label="免费听歌提醒范围" ${available ? '' : 'disabled'}>${['关闭', '仅网易云', '全局'].map((v, i) => `<option value="${i}" ${i === scope ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <small>仅在确认非会员身份并检测到试听后提示。请在官方 App 领取，能否完整播放以该账号和原曲的实际返回为准。全局仅扩大网易云提醒的显示范围。</small>
    ${toggle('countdown', '显示经核实的剩余时间', status.showFreeListenCountdown, !enabled)}
    ${toggle('auto', '自动缓存有独立下载权限的歌曲', status.neteaseAutoOfflineCache, !enabled || !limit)}
    ${toggle('snapshots', '领取后自动缓存全部', status.freeSnapshotAuto, !enabled || !secure)}
    <header><b>网易云加密快照</b><small>${secure ? usage(status.snapshotUsage) : '暂不可用 · 原文件保留'}</small><em></em>
      ${enabled && secure ? btn('snapshotAll', 'ArrowDownToLine', '立即缓存') : ''}${secure ? btn('clearOffline:snapshot', 'Trash2', '清空快照') : ''}</header>
    ${secure ? capacity('snapshotLimit', '快照容量上限', status.freeSnapshotLimitMb, false) : ''}
    <small>${secure ? '确认原曲完整播放后，按当前账号逐首核对队列和歌单。快照由 macOS 钥匙串保护，独立计量，空间不足时按最近使用时间清理。' : '登录后使用本机钥匙串。无法解锁时请检查原账号、钥匙串和目录权限后重启。'}</small>`
  $('#mediaOptions').innerHTML =
    folder('watch', '监听音乐文件夹', status.watch) +
    `<small>${status.watch && !status.watching ? '监听已中断，请重新选择目录。' : ''}首次选择会扫描文件夹，之后自动导入新增和重命名的音乐。移出文件不会删除曲库记录。</small>` +
    folder('buffer', '下一首预缓冲目录', status.buffer) +
    toggle('retry', '代理失败时允许只读请求直连重试', status.directReadRetry) +
    toggle('retryForSession', '仅本次运行允许只读直连重试', status.retryForSession, status.directReadRetry) +
    '<small>仅对允许的 HTTPS 查询和封面重试一次，可能直连平台并携带必要的登录信息。登录、取音频、歌单编辑及收听上报不重试。</small>' +
    '<header>网络诊断<em></em><button id="checkSites" type="button">检查连接</button></header>' +
    '<small id="networkResult" role="status">使用系统网络检查两个站点。本机登录状态仅在本机读取，检查请求不携带登录信息。</small>'
  const check = $('#checkSites'),
    result = $('#networkResult')
  check.onclick = async () => {
    check.disabled = true
    result.textContent = '正在检查系统网络…'
    try {
      const { sites, netease, qq } = await rpc('networkCheck')
      if (check.isConnected)
        result.textContent = [
          '网易云音乐 · ' + sites[0] + ' · ' + netease,
          'QQ 音乐 · ' + sites[1] + ' · ' + qq,
          '仅检查站点连通性，播放权限以歌曲实际返回为准。',
        ].join('\n')
    } catch {
      result.textContent = '检查暂未完成，请重试'
    } finally {
      check.disabled = false
    }
  }
  for (const el of $$('[data-media]'))
    el.onchange = guard(async () => {
      el.disabled = true
      try {
        const updated = await rpc('mediaOption', {
          key: el.dataset.media,
          value: +el.value || 0,
          flag: !!el.checked,
        })
        if (el.isConnected) await renderMedia(updated)
      } catch (error) {
        await renderMedia()
        throw error
      }
    })
  if (grantVersion === grantAtStart) showFree(status.free)
  if ($('#settingSearch')?.value) $('#settingSearch').oninput()
}
export function transferLine(data) {
  const row = $('#transferLine')
  if (row) {
    row.hidden = !data.text
    row.querySelector('span').textContent = data.text || ''
    row.querySelector('button').hidden = !data.busy
  }
  const dock = $('#transferDock')
  if (dock) {
    dock.hidden = !data.busy
    dock.title = data.text || ''
    dock.querySelector('span').textContent = data.text || ''
  }
}
export function showFree(data) {
  grantVersion++
  grantDeadline = data?.seconds > 0 ? Date.now() + data.seconds * 1000 : 0
  if (!data || data.key !== lastGrant?.key) dismissed = null
  lastGrant = data
  refreshGrant()
}
export function refreshGrant() {
  const data = lastGrant
  clearInterval(countdown)
  const banner = $('#freeNotice')
  if (!banner) return
  banner.hidden =
    !data ||
    (!data.global && cfg.source !== 0) ||
    (!data.text && !data.seconds) ||
    (dismissed && dismissed === data.key + data.text)
  if (banner.hidden) return
  banner.title = data.text || ''
  let left = data.seconds
  const until = grantDeadline
  banner.innerHTML = `${icon('Headphones', 17)}<span>${esc(data.text)}</span><time></time>${data.prompt ? btn('listenQr', 'ScanLine', '官方 App') : ''}${data.confirmed ? btn('originalReplay', 'Play', '播放原曲') : btn('listenCheck:' + data.key, 'RefreshCw', '复查')}${btn('dismissFree', 'X', '', '关闭提醒')}`
  if (!left) return
  const clock = banner.querySelector('time')
  const tick = () => {
    left = Math.max(0, Math.ceil((until - Date.now()) / 1000))
    clock.textContent = left
      ? [Math.floor(left / 3600), Math.floor(left / 60) % 60, left % 60]
          .slice(left >= 3600 ? 0 : 1)
          .map((v) => String(v).padStart(2, '0'))
          .join(':')
      : ''
    if (!left) {
      showFree(null)
      rpc('listenFocus').catch(() => {})
    }
  }
  tick()
  if (left) countdown = setInterval(tick, 1000)
}
export function fileButtons(t) {
  if (!t || t.source === 2 || t.cloud || t.offlineOnly) return ''
  return (
    '<hr>' +
    btn('downloadSong:' + t.key, 'ArrowDownToLine', '下载歌曲') +
    btn('cacheSong:' + t.key, 'WifiOff', '缓存歌曲') +
    listenButton(t, c.state?.listenScope, cfg.source)
  )
}
export async function mediaAction(op, k, keys) {
  switch (op) {
    case 'applyCap':
    case 'cacheSwitch': {
      const input = $('[data-cap="' + (k || 'limit') + '"]')
      let value = op === 'cacheSwitch' ? (+input.value ? 0 : 2048) : Math.round(Number(input.value) * 1024)
      if (
        !Number.isFinite(value) ||
        (value !== 0 && value < 256) ||
        value > 102400 ||
        (value === 0 && k !== 'limit' && op !== 'cacheSwitch')
      )
        return toast('请输入 0.25 到 100 GB 之间的容量')
      if (
        value === 0 &&
        !(await rpc('confirm', {
          text: '关闭并清空普通播放缓存？',
          detail: '快照和下载文件保留。',
          action: '关闭缓存',
        }))
      )
        return
      await renderMedia(await rpc('mediaOption', { key: k || 'limit', value }))
      return toast('容量已更新')
    }
    case 'mediaFolder':
    case 'defaultFolder': {
      const done = await rpc('libraryFile', { action: k, reset: op === 'defaultFolder' })
      if (done) {
        await renderMedia()
        toast('目录设置已更新')
      }
      return
    }
    case 'openDownloads':
      return rpc('libraryFile', { action: 'show' })
    case 'clearOffline': {
      if (
        !(await rpc('confirm', {
          text: k ? '清空网易云加密快照？' : '清理普通播放缓存？',
          detail: k
            ? '清空后相应快照将无法离线播放。普通播放缓存和下载文件保留。'
            : '只清理播放器管理的普通缓存。加密快照和下载文件保留。',
          action: '清理',
        }))
      )
        return
      await rpc('clearOffline', { flag: !!k })
      return renderMedia()
    }
    case 'stopTransfer':
      return rpc('cancelTransfer')
    case 'dismissFree':
      clearInterval(countdown)
      dismissed = lastGrant?.key + lastGrant?.text
      $('#freeNotice').hidden = true
      return
    case 'originalReplay':
      if (lastGrant?.key) return rpc('originalReplay', { key: lastGrant.key })
      return
    case 'listenCheck':
      dismissed = null
      return rpc('checkListening', { key: k })
    case 'listenQr': {
      const key = lastGrant?.key,
        png = await rpc('listenCode')
      if (!key || key !== lastGrant?.key) return
      modal(
        `<h2>网易云音乐原曲</h2><div id="qr"><img alt="歌曲页面二维码" src="data:image/png;base64,${esc(png)}"></div><p>使用同一账号在官方 App 领取。返回时会重新检查授权。</p>${btn('listenCheck:' + lastGrant.key, 'RefreshCw', '重新核对')}`,
      )
      return
    }
    default: {
      const text = {
        downloadSong: 'download',
        cacheSong: 'cache',
        cacheQueue: 'all',
        cacheList: 'all',
        snapshotAll: 'snapshots',
      }[op]
      if (!text) return
      if (op === 'cacheList' && !keys.length) return toast('列表中没有可缓存的歌曲')
      return rpc('songFiles', { text, key: k || '', keys: op === 'cacheList' ? keys : [] })
    }
  }
}
window.addEventListener('focus', () => {
  if (lastGrant && !comparing()) rpc('listenFocus').catch(() => {})
})
