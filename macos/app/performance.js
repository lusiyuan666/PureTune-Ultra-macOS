import { attachWheel } from './wheel-motion.js'
import { $, btn, esc, rpc, guard } from './ui-kit.js'
import { cfg, ctx, save, updateBeat } from './player.js'

import { frameBudget, frameRates } from './frame-cadence.mjs'

const rateLabels = Object.fromEntries(frameRates.map((hz) => [hz, hz ? hz + ' Hz' : '跟随屏幕最高刷新率']))
const profiles = {
  Extreme: ['极致性能', '优先流畅，保留后台缓存。高刷延后同步开启时，窗口可见期间暂缓同步总时长。'],
  Adaptive: ['智能自适应', '可见时优先流畅，按场景节能'],
  Balanced: ['均衡', '播放动画最高 60 Hz，后台回收'],
  Game: ['游戏极省', '降低动画开销，优先释放闲置内存'],
}
const phases = {
  checking: '检查更新',
  downloading: '下载',
  verifying: '校验',
  preparing: '准备安装',
  installing: '安装',
  paused: '已暂停',
  current: '已是最新',
  available: '可更新',
  skipped: '已跳过',
}
const stepNames = {
  releases: 'GitHub Releases',
  'stable-mirror': '稳定版备用清单',
  'beta-feed': '测试版清单',
  limited: '请求受限',
  cooldown: '等待重试',
  'verify-stable': '校验稳定版签名',
  'verify-beta': '校验测试版签名',
  'signed-stable': '稳定版签名有效',
  'signed-beta': '测试版签名有效',
}
function describeSample(m) {
  const core = m.core,
    art = m.pictures,
    buffer = m.buffer,
    update = m.update || {}
  const mb = (bytes) => (bytes / 1048576).toFixed(1) + ' MB'
  const lines = [`CPU ${Number(m.cpu || 0).toFixed(1)}%　内存 ${m.ram} MB`]
  if (core) lines.push(`音频核心　托管堆 ${core.heap} MB　已提交 ${core.committed} MB`)
  if (art)
    lines.push(
      `封面　内存 ${mb(art.memory)}　磁盘 ${mb(art.bytes)}　命中 ${art.hits} / ${art.hits + art.misses}`,
    )
  if (buffer?.unavailable || !buffer) lines.push('预缓冲目录暂不可用，可回退到流式播放')
  else {
    const label = buffer.missing ? '已回退到默认目录' : buffer.custom ? '自选目录' : '默认目录'
    lines.push(`预缓冲　${label}　可用 ${(buffer.freeMiB / 1024).toFixed(1)} GB`)
  }
  const channel = update.channel === 'beta' ? '测试通道' : '稳定通道'
  const status = update.failureStage
    ? (phases[update.failureStage] || '更新') + '失败'
    : phases[update.phase] || '本次启动尚未检查更新'
  lines.push([channel, status, update.version].filter(Boolean).join(' · '))
  if (update.steps?.length)
    lines.push(
      update.steps
        .map((s) => stepNames[s])
        .filter(Boolean)
        .join(' → '),
    )
  return lines.join('\n')
}
const pref = () => ctx.runtime || { profile: 'Adaptive', programs: [] }
const switcher = (name, k, hint = '') =>
  `<label>${name}<small>${hint}</small><em></em><input type="checkbox" role="switch" data-runtime="${k}" ${pref()[k] ? 'checked' : ''}></label>`

export function configure(data) {
  if (data.runtime) {
    ctx.runtime = data.runtime
    cfg.backgroundSaver = pref().profile !== 'Extreme'
  }
  if (data.hz) ctx.hz = data.hz
  if (data.displayMode) ctx.displayMode = data.displayMode
}
export const loginSettings = () =>
  switcher('登录时在后台打开', 'loginHidden', '手动启动时始终显示主窗口') +
  switcher('登录启动后恢复播放', 'resumeAtLogin', '从上次退出的位置继续')
export const captionSettings = () =>
  switcher('歌词窗口置顶', 'pinCaptions') +
  switcher('全屏应用在前台时隐藏', 'hideFullCaptions') +
  switcher('指定的游戏在前台时隐藏', 'hideGameCaptions', '应用列表可在性能设置中编辑')
// Only these small groups change structure when a runtime preference changes.
// Keep the device list, meter, update card and unsaved inputs mounted.
const runtimeRows = {
  profile: (p) =>
    p.profile === 'Adaptive'
      ? switcher('识别前台全屏应用', 'detectFullscreen', '播放器仍可见时保持流畅') +
        switcher('自动切换至游戏极省', 'switchForGames', '持续识别到全屏或指定应用后生效') +
        rows('switchForGames')
      : '',
  switchForGames: (p) =>
    p.switchForGames ? switcher('退出后恢复原策略', 'restoreAfterGame', '关闭后可点选任一模式恢复') : '',
  programs: (p) =>
    p.programs
      .map(
        (name) =>
          `<div class="profile-program"><span>${esc(name)}</span><button data-program="remove" data-name="${esc(name)}" aria-label="移除 ${esc(name)}">移除</button></div>`,
      )
      .join(''),
  shareSystemPlayback: (p) =>
    p.shareSystemPlayback === false
      ? ''
      : switcher(
          '高刷时延后同步封面和总时长',
          'deferSystemCover',
          '在 120 Hz 及以上，切走 360 毫秒后先同步封面，隐藏高刷播放窗口后补发总时长。智能自适应下，切走后暂停也会补发。关闭此项可立即同步完整时间轴。',
        ),
}
const rows = (key) => `<div data-runtime-rows="${key}">${runtimeRows[key](pref())}</div>`

function updateRuntimeRows(panel, key) {
  const p = pref()
  if (key === 'profile') {
    for (const button of panel.querySelectorAll('[data-profile]'))
      button.ariaPressed = String(button.dataset.profile === p.profile)
    panel.querySelector('.profile-summary').textContent = profiles[p.profile][1]
  }
  if (key === 'showResourceUsage') panel.querySelector('#performanceStatus').hidden = !p.showResourceUsage
  const group = panel.querySelector(`[data-runtime-rows="${key}"]`)
  if (group) {
    group.innerHTML = runtimeRows[key](p)
    const search = $('#settingSearch')
    if (search?.value) search.oninput()
  }
}

export function performancePanel(toggle, pick) {
  const p = pref()
  return `<h3>性能与缓存</h3><div class="panel glass performance">
  <div role="group" aria-label="性能模式" class="performance-profiles">${Object.entries(profiles)
    .map(
      ([k, [title, hint]]) =>
        `<button data-profile="${k}" aria-pressed="${k === p.profile}" title="${hint}">${title}</button>`,
    )
    .join('')}</div>
  <small class="profile-summary">${profiles[p.profile][1]}</small>
  ${rows('profile')}
  <header>指定游戏<em></em><button data-program="add">添加应用…</button></header>
  ${rows('programs')}
  ${toggle('跟随低电量模式', 'energySaver', '低电量模式下将播放动画限制在 30 Hz，暂停流光、频谱和封面律动')}
  ${pick('播放动画刷新率上限', 'fps', rateLabels)}
  ${switcher('向系统同步播放状态', 'shareSystemPlayback', '在控制中心显示曲目和进度。关闭可减少播放、暂停时的动画卡顿，媒体键可能改为控制其他播放器。应用内、菜单栏和 Dock 仍可控制播放。')}
  ${rows('shareSystemPlayback')}
  <label>窗口材质<em></em><select data-runtime="presentation">${Object.entries({
    auto: '自动选择',
    standard: '标准窗口',
    vibrant: '系统侧栏材质',
  })
    .map(([k, v]) => `<option value="${k}" ${k === p.presentation ? 'selected' : ''}>${v}</option>`)
    .join('')}</select></label>
  ${switcher('实时显示资源用量', 'showResourceUsage', '仅设置面板可见时持续采样')}
  <div id="performanceStatus" ${p.showResourceUsage === false ? 'hidden' : ''}><strong id="budgetStatus">当前策略</strong><small id="metrics">正在统计…</small><small id="renderStatus" title="屏幕上限来自当前显示器。窗口回调为动画采样，AppKit 回调为主线程显示时钟采样。两者独立计时，实际显示受系统和负载影响。">${esc(ctx.displayMode?.reason)}</small><small id="cacheStatus"></small></div>
  <header>资源与更新诊断<em></em><button type="button" id="samplePerformance">立即采样</button></header>
  <output id="sampleResult" role="status" hidden></output>
  <header>网页缓存<em></em>${btn('cleanCache', 'Trash2', '清理网页缓存')}</header></div>`
}

let stop
export function stopMeter() {
  stop?.()
  stop = null
  delete document.documentElement.dataset.settings
}
export function startMeter() {
  stopMeter()
  const panel = $('.performance'),
    box = $('#performanceStatus'),
    main = $('main')
  if (!box) return
  document.documentElement.dataset.settings = 'open'
  const releaseWheel = attachWheel(main, () => ctx.hz)
  const change = guard(async (e) => {
    if (e.type === 'change' && e.target.dataset.opt === 'fps') {
      schedule()
      return
    }
    const el = e.target.closest('[data-program],[data-runtime],[data-profile]')
    if (!el || (e.type === 'click') === !!el.dataset.runtime) return
    const key =
      el.dataset.runtime ||
      (el.dataset.profile ? 'profile' : el.dataset.program === 'add' ? 'addProgram' : 'removeProgram')
    const text = el.dataset.name || el.dataset.profile || el.value
    const focused = document.activeElement
    el.disabled = true
    try {
      const runtime = await rpc('runtimeOption', { key, text, flag: el.checked })
      configure({ runtime })
      if (key === 'profile') save()
      // Settings may have been reopened while the file picker or IPC was pending.
      const current = $('.performance')
      if (current) updateRuntimeRows(current, el.dataset.program ? 'programs' : key)
      updateBeat()
    } finally {
      el.disabled = false
      // Confirm the value (or roll back a rejected write) without disturbing
      // another edit on a replacement panel.
      if (el.dataset.runtime) {
        const input = el.isConnected ? el : main.querySelector(`[data-runtime="${CSS.escape(key)}"]`)
        if (input && !input.disabled) {
          if (input.type === 'checkbox') input.checked = !!pref()[key]
          else if (key === 'presentation') input.value = pref().presentation
        }
      }
      if (panel.isConnected) {
        // A late response must not take focus back from another field or dialog.
        if ([focused, el, document.body].includes(document.activeElement) && !$('dialog[open]')) {
          const target = el.dataset.program ? panel.querySelector('[data-program=add]') : el
          target?.focus({ preventScroll: true })
        }
        schedule()
      }
    }
  })
  main.addEventListener('change', change)
  main.addEventListener('click', change)
  let onScreen = false,
    timeout,
    raf,
    disposed = false,
    generation = 0
  let sampling = false,
    lastScreen,
    lastObserved
  const visible = () =>
    !disposed &&
    !document.hidden &&
    ctx.visible !== false &&
    box.isConnected &&
    !ctx.immersive &&
    !document.querySelector('dialog[open]')
  const active = () => visible() && onScreen && pref().showResourceUsage !== false && !sampling
  const sample = $('#samplePerformance'),
    result = $('#sampleResult')
  sample.onclick = async () => {
    if (sampling || !visible()) return
    sampling = sample.disabled = true
    result.hidden = false
    result.textContent = '正在采样…'
    schedule()
    try {
      await rpc('metrics')
      await new Promise((resolve) => setTimeout(resolve, 1000))
      if (!visible()) return
      const snapshot = await rpc('metrics', { flag: true })
      if (visible()) result.textContent = describeSample(snapshot)
    } catch {
      if (visible()) result.textContent = '本次采样暂不可用，请稍后重试'
    } finally {
      if (result.textContent === '正在采样…') result.hidden = true
      sampling = sample.disabled = false
      schedule()
    }
  }
  const measure = async () => {
    if (!active()) return
    const id = ++generation
    let start,
      frames = 0,
      observed
    function tick(t) {
      if (!active() || generation !== id) return
      start ??= t
      if (t - start < 540) {
        frames++
        raf = requestAnimationFrame(tick)
      } else observed = Math.round((1000 * frames) / (t - start))
    }
    raf = requestAnimationFrame(tick)
    try {
      const m = await rpc('metrics')
      if (!active() || generation !== id) return
      configure(m)
      const b = m.budget || {},
        core = m.core,
        up = m.update || {}
      const saving = document.documentElement.classList.contains('energySaver')
      const cap = Math.round(Math.min(m.hz || 60, frameBudget(cfg.fps, b, saving) || Infinity))
      const policy = b.game ? '游戏极省' : b.fast ? '优先流畅' : '均衡'
      $('#budgetStatus').textContent =
        policy + '　·　播放动画目标 ' + cap + ' Hz' + (b.summary ? '　·　' + b.summary : '')
      $('#metrics').textContent =
        `CPU ${Number(m.cpu || 0).toFixed(1)}%　内存 ${m.ram} MB${core ? '　其中音频核心 ' + core.ram + ' MB' : ''}`
      const render = `屏幕上限 ${Math.round(m.hz || 60)} Hz　${m.scale || 1}×　${m.displayMode?.reason || ''}`
      // Keep the last completed sample visible until the new measurement
      // finishes. Never carry it across a display or presentation change.
      const mode = `${render} ${policy} ${cap}`
      if (lastScreen !== mode) lastObserved = undefined
      lastScreen = mode
      const showRate = () => {
        const label =
          render +
          (lastObserved ? '　窗口回调 ' + lastObserved + ' Hz' : '') +
          (m.linkHz ? '　AppKit 回调 ' + m.linkHz + ' Hz' : '')
        const target = $('#renderStatus')
        if (target.textContent !== label) target.textContent = label
      }
      showRate()
      const art = m.pictures
      $('#cacheStatus').textContent =
        `网页 ${m.cache} MB${art ? '　封面 ' + art.count + ' 张 · 命中 ' + art.hitRate + '%' : ''}　${up.channel === 'beta' ? '测试通道' : '稳定通道'} · ${up.failureStage ? (phases[up.failureStage] || '更新') + '失败' : phases[up.phase] || '待检查'}`
      timeout = setTimeout(() => {
        if (active() && generation === id) {
          if (observed) {
            lastObserved = observed
            showRate()
          }
          timeout = setTimeout(measure, 1300)
        }
      }, 750)
    } catch {
      if (active() && id === generation) {
        $('#metrics').textContent = '统计暂不可用'
        timeout = setTimeout(measure, 2500)
      }
    }
  }
  function schedule() {
    generation++
    clearTimeout(timeout)
    cancelAnimationFrame(raf)
    if (active()) timeout = setTimeout(measure, 280)
  }
  const observer = new IntersectionObserver(
    ([entry]) => {
      onScreen = entry.isIntersecting
      schedule()
    },
    { root: main },
  )
  observer.observe(box)
  // Dialogs and the lyrics layer can cover settings without scrolling it
  // out of the viewport. IntersectionObserver alone cannot see that.
  const layers = new MutationObserver((changes) => {
    if (changes.some((c) => c.target.matches('dialog,#shell'))) schedule()
  })
  layers.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open', 'inert'] })
  main.addEventListener('scroll', schedule, { passive: true })
  window.addEventListener('resize', schedule)
  document.addEventListener('visibilitychange', schedule)
  document.addEventListener('activitychange', schedule)
  stop = () => {
    disposed = true
    releaseWheel()
    observer.disconnect()
    layers.disconnect()
    schedule()
    main.removeEventListener('change', change)
    main.removeEventListener('click', change)
    main.removeEventListener('scroll', schedule)
    window.removeEventListener('resize', schedule)
    document.removeEventListener('visibilitychange', schedule)
    document.removeEventListener('activitychange', schedule)
  }
}
