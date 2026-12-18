import { $, esc, btn, modal } from './ui-kit.js'
import { selectSongs } from './smart-rules.mjs'
import { cfg, save, ctx } from './player.js'
const presets = [
  ['全部', {}],
  ['已喜欢', { liked: true }],
  ['最近播放', { recent: true }],
  ['无损格式', { lossless: true }],
  ['疑似重复', { mode: 'duplicates' }],
  ['优选版本', { mode: 'best' }],
]
function rules() {
  return presets.concat((cfg.rules || []).map((r) => [r.name, r]))
}
export function smartLibrary(page, songs) {
  const pick = rules()[page.rule || 0] || presets[0]
  const data = songs.map((t) => ({ ...t, recent: t.lastPlayed > 0, liked: t.liked || ctx.likes.has(t.key) }))
  page.smartSongs = data
  const top =
    '<div class="smart-bar"><select aria-label="智能筛选" id="smartPick">' +
    rules()
      .map(
        ([name], i) =>
          '<option value="' +
          i +
          '" ' +
          (i === (page.rule || 0) ? 'selected' : '') +
          '>' +
          esc(name) +
          '</option>',
      )
      .join('') +
    '</select>' +
    btn('rules', 'ListChecks', '自定规则') +
    (page.rule >= presets.length ? btn('dropRule', 'Trash2', '', '删除此规则') : '') +
    '<small>本地曲库、最近与队列 · 仅筛选本机记录</small></div>'
  return { songs: selectSongs(data, pick[1]), top }
}
export function dropRule(i) {
  if (i >= presets.length) {
    cfg.rules.splice(i - presets.length, 1)
    save()
  }
}
export function editRule(page, apply) {
  const opts = (items) =>
    '<option value="">不限</option>' +
    items.map(([value, name]) => '<option value="' + esc(value) + '">' + esc(name) + '</option>').join('')
  const field = (title, name, content) =>
    '<label>' + title + '<select name="' + name + '">' + opts(content) + '</select></label>'
  const numeric = (title, name) =>
    '<label>' +
    title +
    '<input type="number" name="' +
    name +
    '" min="0" max="100000" placeholder="不限"></label>'
  const formats = [...new Set(page.smartSongs.map((t) => t.format).filter(Boolean))].sort()
  modal(
    '<h2>智能曲库规则</h2><form id="rules"><label>规则名称<input name="name" maxlength="24" required></label><label>歌手<input name="artist" maxlength="96"></label><label>专辑<input name="album" maxlength="96"></label>' +
      field(
        '来源',
        'source',
        ctx.sourceNames.map((n, i) => [i, n]),
      ) +
      field(
        '本地格式',
        'format',
        formats.map((v) => [v, v]),
      ) +
      field('录音版本', 'mode', [
        ['best', '优选无损与本地'],
        ['duplicates', '仅看疑似重复'],
      ]) +
      numeric('最近播放（天）', 'days') +
      numeric('至少播放（次）', 'plays') +
      numeric('最短（分）', 'min') +
      numeric('最长（分）', 'max') +
      '<label><input type="checkbox" name="liked">仅喜欢</label><label><input type="checkbox" name="lossless">仅无损格式</label><small>按已知格式或最近音质筛选。播放次数从此版本起在本机记录。优选只改变显示，不移除歌曲。</small><output aria-live="polite"></output><button class="accent">保存并使用</button></form>',
  )
  const form = $('#rules'),
    rule = rules()[page.rule || 0]?.[1] || {}
  for (const [key, value] of Object.entries(rule)) {
    const el = form.elements.namedItem(key)
    if (!el) continue
    if (el.type === 'checkbox') el.checked = !!value
    else el.value = value
  }
  const values = () => Object.fromEntries(new FormData(form))
  let timer
  const preview = () => {
    form.querySelector('output').textContent = '匹配 ' + selectSongs(page.smartSongs, values()).length + ' 首'
  }
  form.oninput = () => {
    clearTimeout(timer)
    timer = setTimeout(preview, 140)
  }
  preview()
  form.onsubmit = (e) => {
    e.preventDefault()
    const rule = values()
    rule.name = rule.name.trim()
    if (!rule.name || (rule.min && rule.max && +rule.min > +rule.max)) {
      form.querySelector('output').textContent = '请检查名称和时长'
      return
    }
    cfg.rules = cfg.rules || []
    let index = page.rule - presets.length
    if (!(index >= 0)) index = cfg.rules.length
    cfg.rules[index] = rule
    save()
    $('dialog').close()
    apply(index + presets.length)
  }
}
