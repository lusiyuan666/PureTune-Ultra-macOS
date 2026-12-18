import { $, btn, esc, modal, rpc, toast } from './ui-kit.js'

let state
const busy = () => ['checking', 'downloading', 'verifying', 'preparing', 'installing'].includes(state.phase)
const locked = () => ['verifying', 'preparing', 'installing'].includes(state.phase)
const action = (op, label, cls = '', symbol = '') => btn('updater:' + op, symbol, label, label, cls, 15)
const request = (action, value) => rpc('update', { action, value })
function channelButtons() {
  return (
    '<div class="update-tabs" role="group" aria-label="更新通道">' +
    action('stable', '稳定版') +
    action('beta', '测试版') +
    '</div>'
  )
}
function lastChecked() {
  return state.checked
    ? '上次检查  ' +
        new Date(state.checked).toLocaleString('zh-CN', {
          month: 'numeric',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })
    : '尚未检查'
}
export function updateCard() {
  return `<h3>版本与更新</h3>
  <section id="updateCard" class="panel glass">
    <div class="update-row"><img class="update-icon" src="generated/brand.png" alt="">
      <div class="update-title"><strong>PureTune Ultra <span>v${esc(state.current)}</span></strong>
      <small id="updateStamp"></small></div><em></em>
      ${action('check', '检查更新', 'accent', 'RefreshCw')}
    </div>
    <div class="update-row update-channel"><span>更新通道</span><em></em>${channelButtons()}</div>
    <label>自动检查更新<small>启动时检查，每个通道每天最多一次</small><em></em>
      <input role="switch" type="checkbox" id="autoUpdates"></label>
    <div class="update-strip"><small role="status"></small><progress max="1" hidden></progress></div>
  </section>`
}
const mb = (n) => (n / 1048576).toFixed(1) + ' MB'
function status() {
  const r = state.release
  switch (state.phase) {
    case 'current':
      return '已是最新版本' + (state.current !== state.latest ? '，公开版本为 v' + state.latest : '')
    case 'checking':
      return '正在检查更新…'
    case 'available':
      return '发现新版本 v' + r.version
    case 'skipped':
      return '已跳过 v' + r.version + '，手动检查可再次查看'
    case 'downloading':
      return (
        (state.delta ? '正在下载增量包 ' : '正在下载 ') +
        Math.floor((100 * state.bytes) / (state.total || r.size)) +
        '%'
      )
    case 'verifying':
      return '正在核对安装包的 SHA-256…'
    case 'preparing':
      return '正在验证应用并准备安装，请勿退出…'
    case 'installing':
      return '即将退出并重新打开 PureTune Ultra…'
    case 'paused':
      return '下载已暂停，已保留进度'
    case 'error':
      return state.error
    default:
      return state.channel === 'beta' ? '测试版可能包含尚未稳定的功能' : '仅接收正式发布的稳定版本'
  }
}
function progress(p) {
  p.hidden = !busy()
  if (state.phase === 'downloading') p.value = state.bytes / (state.total || state.release.size)
  else p.removeAttribute('value')
}
function paintTabs(root) {
  for (const b of root.querySelectorAll('.update-tabs button')) {
    b.disabled = busy()
    b.setAttribute('aria-pressed', String(b.dataset.act === 'updater:' + state.channel))
  }
}
function draw() {
  const root = $('#updateWindow')
  if (!root) return
  const { phase, release: r } = state
  paintTabs(root)
  root.closest('dialog').querySelector('.close').disabled = locked()
  $('#updateStatus').textContent = status()
  $('#updateVersion').textContent = '当前版本 v' + state.current + '  ·  ' + lastChecked()
  $('#updateInfo').hidden = !r
  if (r) {
    $('#updateInfo strong').textContent = 'v' + r.version + '  ·  ' + mb(r.size)
    $('#updateInfo time').textContent = new Date(r.publishedAt).toLocaleDateString('zh-CN')
    if ($('#updateNotes').textContent !== r.notes) $('#updateNotes').textContent = r.notes
  }
  progress($('#updateProgress'))
  let detail = ''
  if (phase === 'downloading') {
    const { speed, bytes } = state
    detail = mb(bytes) + ' / ' + mb(state.total || r.size)
    if (speed)
      detail +=
        '　' +
        (speed >= 1048576 ? mb(speed) : Math.round(speed / 1024) + ' KB') +
        '/s　剩余约 ' +
        Math.ceil(((state.total || r.size) - bytes) / speed) +
        ' 秒'
  } else if (r && !busy())
    detail = state.mayInstall
      ? '升级将自动重启播放器，保留账号、曲库和播放队列。'
      : '请从「应用程序」启动正式版后升级。'
  $('#updateDetail').textContent = detail
  let buttons = ''
  if (phase === 'checking') buttons = action('pause', '取消检查')
  else if (phase === 'downloading') buttons = action('pause', '暂停下载')
  else if (!busy() && r) {
    buttons =
      (phase === 'error' ? action('releases', '手动下载') : action('skip', '跳过此版本')) +
      action('later', '稍后提醒') +
      (state.mayInstall
        ? action(
            'install',
            phase === 'paused' ? '继续下载' : phase === 'error' ? '重试升级' : '一键升级',
            'accent',
            'ArrowDownToLine',
          )
        : action('releases', '下载正式版', 'accent', 'ExternalLink'))
  } else if (!busy())
    buttons = action('releases', '查看发布页') + action('check', '再次检查', 'accent', 'RefreshCw')
  const actions = $('#updateActions')
  if (actions.dataset.layout !== buttons) {
    actions.dataset.layout = buttons
    actions.innerHTML = buttons
  }
}
function open() {
  if ($('#updateWindow')) {
    draw()
    return
  }
  modal(`<section id="updateWindow" aria-label="软件更新">
    <img class="update-icon" src="generated/brand.png" alt="">
    <h2>软件更新</h2>
    <small id="updateVersion"></small>${channelButtons()}
    <strong id="updateStatus" role="status"></strong>
    <div id="updateInfo" hidden><div class="update-row"><strong></strong><em></em><time></time></div>
    <div id="updateNotes" tabindex="0"></div></div>
    <progress id="updateProgress" max="1" hidden></progress>
    <small id="updateDetail"></small>
    <header id="updateActions"></header>
  </section>`)
  draw()
}
export function syncUpdates(data) {
  if (data) state = data
  if (!state) return
  const card = $('#updateCard')
  if (card) {
    paintTabs(card)
    $('#autoUpdates').checked = state.automatic
    $('#autoUpdates').onchange = async (e) => {
      try {
        syncUpdates(await request('auto', e.target.checked))
      } catch (err) {
        syncUpdates()
        toast(err)
      }
    }
    $('#updateStamp').textContent = lastChecked()
    const button = card.querySelector('[data-act="updater:check"]')
    const label = busy()
      ? '查看进度'
      : state.phase === 'paused'
        ? '继续更新'
        : state.phase === 'available'
          ? '查看更新'
          : '检查更新'
    button.lastChild.textContent = label
    button.title = label
    button.setAttribute('aria-label', label)
    const summary = card.querySelector('.update-strip small')
    summary.textContent = status()
    progress(card.querySelector('progress'))
  }
  if (data?.show && !$('dialog').open && !document.hidden) open()
  else draw()
}
export async function showUpdates() {
  if (!state) return
  if ($('dialog').open && !$('#updateWindow')) return toast('请先关闭当前对话框')
  const checkAgain = !!$('#updateWindow')
  open()
  if (!busy() && (!state.release || state.phase === 'skipped' || checkAgain)) await request('check')
}
export async function handleUpdate(op) {
  if (op === 'check') return showUpdates()
  if (op === 'stable' || op === 'beta') {
    if (busy() || state.channel === op) return
    syncUpdates(await request('channel', op))
    if ($('#updateWindow')) await request('check')
    return
  }
  if (op === 'skip' || op === 'later') $('dialog').close()
  await request(op)
}
$('dialog').addEventListener('cancel', (e) => {
  if ($('#updateWindow') && locked()) e.preventDefault()
})
