import { $, btn, art, esc, icon, modal } from './ui-kit.js'
import { TrackViewport } from './track-viewport.js'
import { TrackSelection } from './track-selection.mjs'

// Patch only the mounted checks. Keep the focused row, decoded artwork,
// scroll position and the pointer-down target intact on a long list.
export function paintChecks(host, selection) {
  for (const entry of host.querySelectorAll('[data-batch-key]')) {
    const checked = selection.has(entry.dataset.batchKey)
    if (entry.classList.contains('checked') === checked) continue
    entry.classList.toggle('checked', checked)
    entry.querySelector('[aria-pressed]').setAttribute('aria-pressed', String(checked))
    entry.querySelector('.checkbox').innerHTML = checked ? icon('Check', 15) : ''
  }
}

export function selectionRow(t, selection, queue = false) {
  const key = esc(t.key),
    checked = selection.has(t.key)
  return `<div class="qrow batch-entry ${checked ? 'checked' : ''}" data-batch-key="${key}" ${queue ? `data-queue="${key}" data-track="${key}"` : ''}>
  <button data-act="${queue ? 'queueCheck' : 'pickCheck'}:${key}" aria-pressed="${checked}">
  <i class="checkbox" aria-hidden="true">${checked ? icon('Check', 15) : ''}</i>
  ${art(t.cover, 'tiny', t.name)}<span><b>${esc(t.name)}</b><small>${esc(t.artists)}</small></span></button></div>`
}

export function updateActions(host, selection) {
  host.querySelector('[role=status]').textContent = '已选 ' + selection.size + ' 首'
  const all = host.querySelector('[data-select-all]')
  all.textContent = selection.all ? '取消全选' : '全选'
  all.disabled = !selection.rows.size
  for (const button of host.querySelectorAll('.batch-tools button')) button.disabled = !selection.size
}

// Picker and preview surfaces have no page-level song table. Keep a snapshot
// of the exact suggestions/three preview songs while the modal is active.
export class BatchPicker {
  constructor(title, tracks, insertAfter) {
    this.title = title
    this.tracks = tracks
    this.query = ''
    this.insertAfter = insertAfter
    this.insert = insertAfter !== undefined
    this.selection = this.insert ? null : new TrackSelection(tracks)
    this.show()
    this.input?.focus({ preventScroll: true })
  }

  show(scroll = 0) {
    const many = this.selection
    this.view?.dispose()
    modal(`<section id="batchPicker"><h2 id="pickTitle">${esc(this.title)}</h2>
      <header>${this.insert ? '<input type="search" id="insertFilter" placeholder="筛选歌名或歌手" aria-label="筛选可插入的歌曲">' : ''}${many ? '<button data-select-all data-act="pickAll"></button><span role="status"></span>' : ''}
      <em></em>${this.insert ? btn('pickMany', 'ListChecks', many ? '取消多选' : '多选') : ''}</header>
      <div class="picker-scroll"><div></div></div>
      ${
        many
          ? `<footer class="batch-tools">
        ${this.insert ? '' : btn('pickPlay', 'Play', '播放所选') + btn('pickTo', 'FolderPlus', '添加到歌单')}
        ${btn('pickAppend', 'ListPlus', this.insertAfter ? '插入所选' : '加入待播', this.insertAfter ? '插入所选' : '加入待播清单', 'accent')}
      </footer>`
          : ''
      }</section>`)
    this.host = $('#batchPicker')
    this.input = this.host.querySelector('#insertFilter')
    if (this.input) {
      this.input.value = this.query
      this.input.oninput = (e) => {
        if (e.isComposing) return
        this.filter()
      }
      this.input.oncompositionend = () => this.filter()
    }
    this.render(scroll)
  }
  filter() {
    if (this.input.value === this.query) return
    this.query = this.input.value
    this.view.dispose()
    this.render(0)
  }
  render(scroll) {
    const many = this.selection
    const q = this.query.trim().toLowerCase()
    const list = q
      ? this.tracks.filter((t) => [t.name, t.artists].some((s) => s?.toLowerCase().includes(q)))
      : this.tracks
    many?.reconcile(list)
    const scroller = this.host.querySelector('.picker-scroll')
    this.view = new TrackViewport(
      scroller.firstElementChild,
      scroller,
      list,
      54,
      (t) =>
        many
          ? selectionRow(t, many)
          : `<div class="qrow"><button data-act="insertSong:${esc(t.key)}">${icon('Plus', 16)}${art(t.cover, 'tiny', t.name)}<span><b>${esc(t.name)}</b><small>${esc(t.artists)}</small></span></button></div>`,
      { scroll },
    )
    if (!list.length) {
      const empty = scroller.firstElementChild
      empty.style.height = ''
      empty.innerHTML = '<p>没有符合条件的歌曲</p>'
    }
    if (many) updateActions(this.host, many)
  }
  multiple() {
    this.selection = this.selection ? null : new TrackSelection(this.tracks)
    this.show(this.view.scroller.scrollTop)
  }
  check(key, shift) {
    const group = this.selection
    if (!group) return
    if (key == null) group.toggleAll()
    else group.toggle(key, shift)
    updateActions(this.host, group)
    paintChecks(this.host, group)
  }
  dispose() {
    this.view.dispose()
  }
}
