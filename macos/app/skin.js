import {attachWheel} from './wheel-motion.js'
import {prefix} from './ui-kit.js'
import { $, esc, icon, art, rpc } from './ui-kit.js'
import { applyTheme } from './ambient.js'
import {
  applyFonts,
  asConfig,
  classic,
  fontName,
  independent,
  preset,
  presets,
  profile,
} from './appearance.js'
import { cfg, ctx, save, resizeLyrics, captionOptions } from './player.js'

const swatches = ['#FA2D48', '#ED7648', '#FFBF42', '#30B582', '#73D9FF', '#4F75FF', '#A38AFF', '#FF95C6']
const button = (op, title, glyph = '', cls = '') =>
  '<button type="button" data-skin="' +
  op +
  '" class="' +
  cls +
  '" aria-label="' +
  esc(title) +
  '">' +
  (glyph ? icon(glyph, 16) : '') +
  esc(title) +
  '</button>'
const options = (dict, value) =>
  Object.entries(dict)
    .map(
      ([k, v]) =>
        '<option value="' + esc(k) + '" ' + (k === value ? 'selected' : '') + '>' + esc(v) + '</option>',
    )
    .join('')
const group = (heading, body) => '<section><h4>' + heading + '</h4>' + body + '</section>'
const action = (a, b) => '<div class="skinrow"><span>' + a + '</span>' + b + '</div>'
const templates=[
  ['恢复经典',{LyricsBackdrop:'Classic'}],
  ['极简纯白',{Accent:'#335EEA',LyricsMode:'Light',LyricsHighlight:'Black',LyricsBackdrop:'Solid'}],
  ['纯粹极黑',{Mode:'Dark',LyricsBackdrop:'Solid'}],
  ['浅色流光',{Background:'Flow',Motion:true,LyricsMode:'Light',LyricsHighlight:'Black',LyricsBackdrop:'DominantBlur'}],
  ['深色流光',{Mode:'Dark',Background:'Flow',Motion:true,LyricsBackdrop:'DominantBlur'}],
  ['专辑沉浸',{Background:'Artwork',Accent:'Cover',Glass:'High',LyricsBackdrop:'CinematicCover'}]
]
const template=i=>({...preset('RosePaper'),...templates[i][1]})
const tabs = ['主页', '歌词页', '字体', '我的搭配', '玻璃']
export async function openSkin(onApply, initial = 0) {
  if ($('#skin')) return
  const dialog = document.createElement('dialog')
  dialog.id = 'skin'
  dialog.setAttribute('aria-label', '外观与个性化')
  const libraries = [...cfg.imports],
    saved = structuredClone(cfg.savedSkins)
  let p = profile(cfg),
    wall = cfg.wallpaper,
    fonts = { uiFont: cfg.uiFont, lyricFont: cfg.lyricFont }
  let pane = initial,
    compare = false,
    accepted = false,
    name = '',
    families = [],
    frame
  const history = []
  const snapshot = () => JSON.stringify({ p, wall, fonts })
  const remember = () => {
    const state = snapshot()
    if (state !== history.at(-1)) history.push(state)
    if (history.length > 50) history.shift()
  }
  const draft = () => ({ ...asConfig(cfg, p, wall), ...fonts })
  const row = (label, k, dict, value = p[k]) =>
    action(
      label,
      '<select aria-label="' + label + '" data-field="' + k + '">' + options(dict, value) + '</select>',
    )
  const check = (label, k) =>
    action(
      label,
      '<input type="checkbox" aria-label="' +
        label +
        '" role="switch" data-field="' +
        k +
        '" ' +
        (p[k] ? 'checked' : '') +
        '>',
    )
  const range = (title, k, min, max, unit = '%', step = 1) =>
    '<label class="skinrow">' +
    title +
    '<input type="range" min="' +
    min +
    '" max="' +
    max +
    '" step="' +
    step +
    '" data-field="' +
    k +
    '" value="' +
    p[k] +
    '"><output data-unit="' +
    unit +
    '">' +
    p[k] +
    unit +
    '</output></label>'
  const color = (k) => {
    const value = p[k],
      lyric = k === 'LyricsHighlight'
    const paint = lyric ? p.CustomLyricColor : value === 'Cover' ? '#FA2D48' : value
    const key = lyric ? 'CustomLyricColor' : k
    return (
      '<div class="chips">' +
      (lyric ? ['White', 'Black'] : [])
        .concat(swatches)
        .map(
          (c) =>
            '<button data-skin="choose:' +
            k +
            ':' +
            c +
            '" aria-label="' +
            c +
            '" class="chip ' +
            (value === c ? 'on' : '') +
            '" style="background:' +
            c +
            '"></button>',
        )
        .join('') +
      '</div>' +
      '<div class="skinrow">' +
      button('choose:' + k + ':Cover', '跟随封面', 'Disc3', value === 'Cover' ? 'on' : '') +
      '<input aria-label="自选颜色" type="color" data-field="' +
      key +
      '" value="' +
      paint +
      '">' +
      '<input aria-label="十六进制色值" data-hex="' +
      key +
      '" value="' +
      paint +
      '" maxlength="7" spellcheck="false"></div>'
    )
  }
  function content() {
    if (pane === 0)
      return (
        group('预设','<div class="themeTemplates">'+templates.map(([title],i)=>{
          const selected=Object.entries(template(i)).every(([k,v])=>v===p[k])
          return `<button data-skin="template:${i}" aria-pressed="${selected}"><i aria-hidden="true"></i>${title}</button>`
        }).join('')+'</div>')+
        group(
          '底色',
          row('外观', 'Mode', { System: '跟随系统', Light: '浅色', Dark: '深色' }) +
            (p.Mode !== 'Light' ? check('石墨灰', 'Graphite') : '') +
            row('背景', 'Background', {
              Solid: '纯色',
              Diffuse: '封面弥散',
              Flow: '流光',
              Artwork: '专辑图片',
              Image: '本地壁纸',
            }),
        ) +
        (p.Background === 'Solid'
          ? ''
          : group(
              '背景细节',
              (p.Background === 'Image'
                ? action(wall ? '已选本地壁纸' : '尚未选择', button('wall', '选择壁纸', 'Image'))
                : '') +
                range('强度', 'Strength', 0, 100) +
                range('饱和度', 'Saturation', 0, 150) +
                (['Image', 'Artwork'].includes(p.Background)
                  ? range('模糊', 'ImageBlur', 0, 40, ' px') + range('亮度', 'ImageBrightness', 40, 140)
                  : '') +
                check('背景流动', 'Motion') +
                range('流动速度', 'Speed', 25, 200) +
                range('过渡', 'Transition', 300, 2000, ' ms', 10),
            )) +
        group('强调色', color('Accent')) +
        button('reset', '恢复默认外观', 'RotateCcw')
      )
    if (pane === 4)
      return group(
        '液态玻璃',
        row('效果', 'Glass', { Off: '关闭', Standard: '标准', High: '强' }) +
          (p.Glass === 'Off'
            ? ''
            : row('染色', 'Tint', { Neutral: '中性', Cover: '跟随封面', Accent: '强调色' }) +
              range('透明度', 'Transparency', 0, 85) +
              range('模糊', 'Blur', 0, 150) +
              range('边缘高光', 'Rim', 0, 150)),
      )
    if (pane === 1)
      return (
        group(
          '歌词背景',
          row('底色', 'LyricsMode', { Dark: '深色', Light: '浅色' }) +
            row('效果', 'LyricsBackdrop', {
              Classic: '经典原版',
              CinematicCover: '封面柔焦',
              Artwork: '专辑图片模糊',
              DominantBlur: '流光',
              Solid: '纯色',
            }),
        ) +
        group('当前行高亮', color('LyricsHighlight')) +
        action('保留主页、字体和校时', button('classic', '恢复经典歌词', 'RotateCcw'))
      )
    if (pane === 2) {
      const choices = {
        auto: '自动 · 跟随显示器',
        source: '思源黑体 · 内置',
        ...Object.fromEntries(libraries.map((x) => [x.id, x.name + ' · 导入'])),
        ...Object.fromEntries(families.map((x) => ['system:' + x, x])),
      }
      return (
        group(
          '文字',
          '<input id="fontSearch" aria-label="搜索字体" placeholder="搜索字体">' +
            row('界面字体', 'uiFont', { ...choices, auto: 'macOS 默认' }, fonts.uiFont) +
            row('歌词字体', 'lyricFont', { follow: '跟随界面', ...choices }, fonts.lyricFont) +
            '<p>自动模式下，缩放低于 150% 时使用思源黑体。桌面歌词沿用歌词字体。</p>',
        ) +
        group(
          '本地字体',
          action(
            'TTF、OTF、TTC',
            button('resetFonts', '恢复默认') + button('importFont', '导入字体', 'FolderOpen'),
          ) + '<p>导入后可分别选作界面或歌词字体。字体副本仅保存在这台 Mac 上。</p>',
        )
      )
    }
    return (
      group(
        '设计师配色',
        '<div class="presets">' +
          Object.entries(presets)
            .map(([k, v]) => button('preset:' + k, v))
            .join('') +
          '</div>',
      ) +
      group(
        '保存当前搭配',
        '<div class="skinrow"><input id="skinName" value="' +
          esc(name) +
          '" placeholder="搭配名称">' +
          button('save', '保存', 'Plus') +
          '</div>' +
          saved
            .map((s, i) =>
              action(
                esc(s.Name),
                button('load:' + i, '试用') +
                  button('update:' + i, '更新') +
                  button('share:' + i, '导出') +
                  button('delete:' + i, '移除'),
              ),
            )
            .join(''),
      ) +
      group(
        '分享',
        button('open', '导入搭配', 'FolderOpen') +
          button('export', '导出当前搭配', 'ExternalLink') +
          '<p>与 Windows 通用。分享文件不含本地壁纸路径、字体和账号信息。</p>',
      )
    )
  }
  dialog.innerHTML =
    '<header>' +
    icon('Shirt', 20) +
    '<strong>外观与个性化</strong><em></em>' +
    button('undo', '撤销', 'RotateCcw') +
    button('compare', '对比原样') +
    '</header>' +
    '<div class="skinLayout"><div class="skinLeft"><div id="skinHome"><div class="sampleSurface"></div><div class="sampleCard">' +
    art(ctx.state.track?.cover, 'tiny', '', false) +
    '<div><b>正在播放</b><small>PureTune Ultra</small></div>' +
    icon('Play', 17) +
    '</div></div>' +
    '<div id="skinLyric"><div id="skinScene"></div><div class="sampleVerse"><span>音乐响起的瞬间</span><b>让旋律留在此刻</b><span>Every little moment</span></div></div>' +
    '<div class="inkHint">当前高亮 <i></i><code id="inkCode"></code></div></div><div class="skinRight"><nav>' +
    tabs.map((t, i) => button('tab:' + i, t)).join('') +
    '</nav><div id="skinOptions"></div></div></div>' +
    '<footer><small role="status"></small><em></em>' +
    button('cancel', '取消') +
    button('apply', '应用', '', 'primary') +
    '</footer>'
  document.body.append(dialog)
  const box = $('#skinOptions')
  const releaseWheel=attachWheel(box,()=>ctx.hz)
  const message = (t) => (dialog.querySelector('[role=status]').textContent = t)
  const preview = () => {
    cancelAnimationFrame(frame)
    const active = compare ? cfg : draft()
    applyTheme(active, ctx.state.track)
    $('#skinScene').style.backgroundImage = $('#ambient').lastElementChild?.style.backgroundImage || 'none'
    $('.sampleSurface').style.backgroundImage =
      $('#backdrop').lastElementChild?.style.backgroundImage || 'none'
    dialog.querySelector('[data-skin=undo]').disabled = !history.length || compare
  }
  function render(reset = false) {
    const top = box.scrollTop
    dialog.querySelectorAll('nav button').forEach((b, i) => b.classList.toggle('on', i === pane))
    box.innerHTML = content()
    box.scrollTop = reset ? 0 : top
    preview()
  }
  function colorValue(k, value) {
    p[k] = value
    if (k === 'LyricsBackdrop' && value === 'Classic')
      Object.assign(p, { LyricsMode: 'Dark', LyricsHighlight: 'White' })
    if (k === 'LyricsMode' && value === 'Light' && p.LyricsBackdrop === 'Classic')
      p.LyricsBackdrop = 'CinematicCover'
    if (k === 'CustomLyricColor') p.LyricsHighlight = value
    if (k === 'LyricsHighlight' && value.startsWith('#')) p.CustomLyricColor = value
  }
  let dragKey
  box.oninput = (e) => {
    const el = e.target,
      k = el.dataset.field
    if (el.id === 'fontSearch') {
      const query = el.value.toLowerCase().trim()
      for (const option of box.querySelectorAll('option'))
        option.hidden = !option.label.toLowerCase().includes(query)
      return
    }
    if (el.id === 'skinName') {
      name = prefix(el.value,30)
      if(!e.isComposing && name!==el.value)el.value=name
      return
    }
    if (el.type !== 'range' && el.type !== 'color') return
    if (dragKey !== k) remember()
    dragKey = k
    if (el.type === 'range') {
      p[k] = +el.value
      const out = el.nextElementSibling
      out.value = el.value + out.dataset.unit
    } else colorValue(k, el.value.toUpperCase())
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(preview)
  }
  box.onchange = async (e) => {
    const el = e.target,
      k = el.dataset.field
    if (el.type === 'range' || el.type === 'color') {
      dragKey = null
      if (el.type === 'color') render()
      return
    }
    if (el.dataset.hex) {
      let val = el.value.trim().toUpperCase()
      if (!val.startsWith('#')) val = '#' + val
      if (!/^#[A-F0-9]{6}$/.test(val)) {
        message('请输入六位十六进制颜色')
        return
      }
      remember()
      colorValue(el.dataset.hex, val)
    } else if (k) {
      remember()
      if (k in fonts) {
        try {
          await fontName(el.value, k === 'lyricFont')
        } catch {
          message('字体无法载入')
          render()
          return
        }
        if (!dialog.open) return
        fonts[k] = el.value
        applyFonts(draft(), resizeLyrics)
      } else colorValue(k, el.type === 'checkbox' ? el.checked : el.value)
    } else return
    message('')
    render()
    box.querySelector('[data-field="' + k + '"]')?.focus({ preventScroll: true })
  }
  const file = (kind, text) => rpc('skinFile', { kind, text })
  const encoded = () => JSON.stringify({ Format: 1, Theme: { Name: name.trim() || '我的搭配', Profile: p } })
  const validate = async () => JSON.parse(await rpc('skinCodec', { text: encoded() })).Theme
  function addSaved(theme, wallpaper) {
    if (saved.length >= 64) {
      message('已保存 64 套，请先移除不用的搭配')
      return false
    }
    const base = theme.Name
    let n = 2
    while (saved.some((s) => s.Name.toLowerCase() === theme.Name.toLowerCase()))
      theme.Name = prefix(base,30-String(n).length-3) + ' (' + n++ + ')'
    saved.unshift({ ...theme, wallpaper: theme.Profile.Background === 'Image' ? wallpaper : undefined })
    return true
  }
  let confirmKey
  dialog.onclick = async (e) => {
    const key = e.target.closest('[data-skin]')?.dataset.skin
    if (!key) return
    const [op, k, v] = key.split(':')
    if (op === 'cancel') {
      dialog.close()
      return
    }
    message('')
    if ((op === 'update' || op === 'delete') && confirmKey !== key) {
      confirmKey = key
      message('再点一次确认' + (op === 'update' ? '更新' : '移除'))
      return
    }
    confirmKey = ''
    try {
      if (op === 'compare') {
        compare = !compare
        box.inert = compare
        dialog.querySelector('[data-skin=compare]').textContent = compare ? '返回预览' : '对比原样'
        dialog.querySelector('[data-skin=apply]').disabled = compare
        applyFonts(compare ? cfg : draft(), resizeLyrics)
      } else if (op === 'tab') pane = +k
      else if (op === 'undo') {
        if (history.length) ({ p, wall, fonts } = JSON.parse(history.pop()))
        applyFonts(draft(), resizeLyrics)
      } else if (op === 'choose') {
        remember()
        colorValue(k, v)
      } else if (op === 'resetFonts') {
        remember()
        fonts = { uiFont: 'auto', lyricFont: 'auto' }
        applyFonts(draft(), resizeLyrics)
      } else if (op === 'reset') {
        remember()
        p = preset('RosePaper')
        wall = undefined
      } else if (op === 'classic') {
        remember()
        Object.assign(p, classic)
      } else if(op==='template'){
        remember()
        p=template(+k)
      } else if (op === 'preset') {
        remember()
        p = preset(k)
      } else if (op === 'wall') {
        const f = await file('wallpaper')
        if (!f || !dialog.open) return
        remember()
        wall = f.id
        message('已选本机壁纸')
      } else if (op === 'importFont') {
        const f = await file('font')
        if (!f || !dialog.open) return
        const first = f.id + '?face=0'
        await fontName(first, true)
        if (!dialog.open) return
        for (let i = 0; i < f.count; i++) {
          const id = f.id + '?face=' + i
          if (!libraries.some((x) => x.id === id))
            libraries.push({ id, name: f.name + (f.count > 1 ? ' · ' + (i + 1) : '') })
        }
        remember()
        fonts.lyricFont = first
        applyFonts(draft(), resizeLyrics)
        message('已预览导入字体，可在上方更换')
      } else if (op === 'save') {
        const theme = await validate()
        if (!addSaved(theme, wall)) return
        name = theme.Name
        message('点击应用后保存在本机')
      } else if (op === 'delete') saved.splice(+k, 1)
      else if (op === 'update') {
        await validate()
        saved[+k] = {
          Name: saved[+k].Name,
          Profile: { ...p },
          wallpaper: p.Background === 'Image' ? wall : undefined,
        }
        message('已更新，点击应用后保存在本机')
      } else if (op === 'share') {
        const { Name, Profile } = saved[+k]
        if (await file('save', JSON.stringify({ Format: 1, Theme: { Name, Profile } }))) message('已导出搭配')
      } else if (op === 'load' || op === 'open') {
        const data = op === 'open' ? await file('open') : null
        if (!dialog.open || (!data && op === 'open')) return
        const theme = data ? JSON.parse(data).Theme : saved[+k]
        if (data && !addSaved(theme)) return
        remember()
        p = independent(theme.Profile)
        name = theme.Name
        if (p.Background === 'Image') {
          wall = theme.wallpaper
          if (!wall) {
            pane = 0
            message('请为导入的搭配选择本机壁纸')
            render(true)
            return
          }
        }
        message('正在预览「' + name + '」')
      } else if (op === 'export') {
        if (await file('save', encoded())) message('已导出搭配')
      } else if (op === 'apply') {
        if (p.Background === 'Image' && !wall) {
          pane = 0
          render(true)
          message('请先选择本机壁纸')
          return
        }
        await validate()
        if (!dialog.open) return
        Object.assign(cfg, draft(), { imports: libraries, savedSkins: saved })
        save()
        accepted = true
        dialog.close()
        return
      }
      if (dialog.open) render(op === 'tab')
    } catch {
      message('操作失败，请检查文件格式、大小和名称')
    }
  }
  dialog.onkeydown = (e) => {
    if (dialog.open) e.stopPropagation()
  }
  dialog.onclose = () => {
    releaseWheel()
    cancelAnimationFrame(frame)
    dialog.remove()
    applyTheme(cfg, ctx.state.track)
    applyFonts(cfg, resizeLyrics)
    if (accepted) {
      rpc('captionOptions', captionOptions())
      onApply()
    }
  }
  dialog.showModal()
  render()
  rpc('fontFamilies')
    .then((list) => {
      families = list.sort((a, b) => a.localeCompare(b, 'zh-CN'))
      if (dialog.open && pane === 2) render()
    })
    .catch(() => {})
}
