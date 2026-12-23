import { btn, esc, icon, rpc, time, toast } from './ui-kit.js'

let active
export const comparing = () => !!active
export function listenButton(t, scope, source, compact = false) {
  if (
    !(scope === 2 || (scope === 1 && source === 0)) ||
    t?.source !== 0 ||
    t.offlineOnly ||
    t.cloud ||
    !/^0-[1-9]\d*$/.test(t.key)
  )
    return ''
  return btn(
    'listenCheck:' + t.key,
    'Headphones',
    compact ? '' : '核对网易云原曲',
    '核对网易云原曲，按住 Shift 点按查看详情',
    'listen-check',
  )
}
export function closeComparison(token) {
  if (!active || (token && active.token !== token)) return false
  const old = active
  active = null
  clearInterval(old.timer)
  old.detach()
  old.box.remove()
  if (!token) old.send('close').catch(() => {})
  if (old.anchor?.isConnected && old.anchor.getClientRects().length) old.anchor.focus({ preventScroll: true })
  return true
}
export function compareRecording(track, anchor) {
  if (!track || !track.key) return toast('请重新打开歌曲菜单')
  closeComparison()
  const key = track.key,
    token = crypto.randomUUID(),
    box = document.createElement('section')
  const send = (text) => rpc('listenDetails', { text, key, from: token })
  const item = (active = { box, send, token, anchor })
  const find = (selector) => box.querySelector(selector)
  const button = (name) => find('[data-probe="' + name + '"]')
  box.id = 'recordingCheck'
  box.className = 'glass'
  box.setAttribute('role', 'dialog')
  box.setAttribute('aria-label', '网易云原曲核对')
  box.innerHTML = `<header><strong>网易云原曲核对</strong><em></em><button data-probe="close" aria-label="关闭">${icon('X', 16)}</button></header>
    <b>${esc(track.name)}</b><small>${time(track.durationMs / 1000)} · ${esc(track.artists)}</small>
    <dl><dt>首次检查</dt><dd id="initialCheck">正在核对…</dd><dt>再次检查</dt><dd id="nextCheck">尚未复查</dd></dl>
    <p id="checkNote"></p><p id="checkStatus" role="status"></p>
    <div><button data-probe="again">立即复查</button><button data-probe="focus">切回时复查</button><button data-probe="later">60 秒后复查</button></div>
    <div><button data-probe="copy">复制结果</button><button data-probe="code">手机打开原曲</button><button class="accent" data-probe="play" hidden>播放原曲</button></div>
    <figure hidden><img alt="官方歌曲页二维码"><figcaption>仅打开官方歌曲页。请使用同一账号在官方 App 查看和领取时长。</figcaption></figure>
    <small>仅核对标准音质的文件头和时长。复制内容不含账号、歌名和地址。</small>`
  document.body.append(box)
  const bar = find('header')
  let drag
  const place = (x, y) => {
    box.style.left = Math.max(8, Math.min(innerWidth - box.offsetWidth - 8, x)) + 'px'
    box.style.top = Math.max(44, Math.min(innerHeight - box.offsetHeight - 104, y)) + 'px'
  }
  const constrain = () => {
    if (box.style.left) place(box.offsetLeft, box.offsetTop)
  }
  bar.onpointerdown = (e) => {
    if (e.button || e.target.closest('button')) return
    drag = { x: e.clientX - box.offsetLeft, y: e.clientY - box.offsetTop }
    bar.setPointerCapture(e.pointerId)
  }
  bar.onpointermove = (e) => {
    if (drag && bar.hasPointerCapture(e.pointerId)) place(e.clientX - drag.x, e.clientY - drag.y)
  }
  bar.onlostpointercapture = () => {
    drag = null
  }
  const size = new ResizeObserver(constrain)
  size.observe(box)
  window.addEventListener('resize', constrain)
  item.detach = () => {
    window.removeEventListener('resize', constrain)
    size.disconnect()
  }
  button('close').focus({ preventScroll: true })
  const status = find('#checkStatus')
  function display(result) {
    item.armed = result.armed
    find('#initialCheck').textContent = result.first || '未取得结果'
    find('#nextCheck').textContent = result.last || '尚未复查'
    find('#checkNote').textContent = result.note || ''
    button('play').hidden = !result.canPlay
    button('focus').hidden = button('later').hidden = !result.canSchedule
    button('focus').textContent = result.armed === 'focus' ? '取消切回复查' : '切回时复查'
    button('later').textContent = result.armed === 'later' ? '取消定时复查' : '60 秒后复查'
    status.textContent = result.armed === 'focus' ? '10 分钟内离开应用再切回，将复查一次。' : ''
    if (result.armed !== 'later') return
    const end = Date.now() + result.seconds * 1000
    function count() {
      const left = Math.ceil((end - Date.now()) / 1000)
      if (left <= 0) return void update('timer')
      status.textContent = left + ' 秒后复查一次'
    }
    item.timer = setInterval(count, 250)
    count()
  }
  async function update(command) {
    if (active !== item || item.busy) return
    clearInterval(item.timer)
    item.busy = true
    if (item.armed === command) command = 'cancel'
    item.armed = ''
    const controls = [...box.querySelectorAll('button:not([data-probe="close"])')]
    for (const b of controls) b.disabled = true
    status.textContent = '正在核对…'
    try {
      const result = await send(command)
      if (active !== item) return
      if (!result) return closeComparison()
      display(result)
    } catch (error) {
      if (active !== item) return
      closeComparison()
      toast(error)
    } finally {
      item.busy = false
      for (const b of controls) b.disabled = false
    }
  }
  item.update = update
  box.onclick = async (e) => {
    const command = e.target.closest('button')?.dataset.probe
    if (!command || item !== active) return
    if (command === 'close') return closeComparison()
    if (item.busy) return
    if (!['copy', 'code', 'play'].includes(command)) return update(command)
    const pane = find('figure')
    if (command === 'code' && !pane.hidden) {
      pane.hidden = true
      button('code').textContent = '手机打开原曲'
      return
    }
    try {
      const value = await send(command)
      if (active !== item) return
      if (command === 'code') {
        find('img').src = 'data:image/png;base64,' + value
        pane.hidden = false
        constrain()
        button('code').textContent = '收起二维码'
        pane.scrollIntoView({ block: 'nearest' })
      } else if (command === 'play') {
        if (value && typeof value === 'object') display(value)
        else closeComparison()
      } else status.textContent = '已复制脱敏结果'
    } catch (error) {
      if (active === item) toast(error)
    }
  }
  return update('open')
}
window.addEventListener('blur', () => {
  if (active?.armed === 'focus') active.send('leave').catch(() => {})
})
window.addEventListener('focus', () => {
  if (active?.armed === 'focus') active.update('return')
})
