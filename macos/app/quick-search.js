import { $, esc, icon, guard, modal, rpc, toast } from './ui-kit.js'
import { ctx, cfg, remember } from './player.js'
const normalize = (s) =>
  String(s || '')
    .normalize('NFKC')
    .toLocaleLowerCase()
    .trim()
export function settingsSearch(main) {
  const input = $('#settingSearch')
  const headers = [...main.querySelectorAll(':scope > h3')]
  if (!input) return
  input.oninput = () => {
    const query = normalize(input.value)
    for (const h of headers) {
      const panels=[]
      for(let node=h.nextElementSibling;node && node.tagName!=='H3';node=node.nextElementSibling)
        panels.push(node)
      const keep = !query || normalize([h,...panels].map(n=>n.textContent).join(' ')).includes(query)
      h.hidden=!keep
      for(const panel of panels)panel.hidden=!keep
    }
  }
}
export function quickSearch({ action, go, pages }) {
  // A native menu shortcut can bypass the active dialog's key handler.
  if ($('dialog[open]')) return
  const dialog = $('dialog')
  modal(
    '<section id="quick"><header>' +
      icon('Search', 21) +
      '<input aria-label="快速搜索" placeholder="搜音乐、歌手、专辑、歌单或设置" role="combobox" aria-expanded="true" aria-controls="quickItems" autocomplete="off" maxlength="120"></header><div id="quickItems" role="listbox"></div><footer>↑ ↓ 选择　↵ 打开　⌘ ↵ 下一首播放<button id="clearQuick">清除历史</button></footer></section>',
  )
  const input = $('#quick input'),
    list = $('#quickItems')
  let selected = 0,
    items = [],
    revision = 0,
    local = [],
    remote = []
  let history = []
  try {
    history = JSON.parse(localStorage.getItem('quickHistory'))
      .filter((x) => typeof x === 'string')
      .slice(0, 8)
  } catch {}
  const buttons = () => list.querySelectorAll('[role="option"]')
  function choose(n) {
    if (!items.length) return
    selected = (n + items.length) % items.length
    const all = buttons()
    all.forEach((el, i) => el.setAttribute('aria-selected', String(i === selected)))
    input.setAttribute('aria-activedescendant', all[selected].id)
    all[selected].scrollIntoView({ block: 'nearest' })
  }
  async function play(item, next) {
    if (!item || (next && !item.track)) return
    if (item.more) {
      const rev = ++revision
      const text = input.value.trim()
      const response = await rpc('suggest', { text, source: item.source })
      if (rev !== revision || !input.isConnected || !dialog.open) return
      remote = [{ ...response, source: item.source }]
      items = []
      selected = 0
      remember(response?.songs || [])
      paint()
      if (!response?.songs?.length && !response?.artists?.length) toast('没有找到相关音乐')
      return
    }
    if (item.history) {
      input.value = item.name
      input.focus()
      return changed()
    }
    const text = input.value.trim()
    if (text)
      try {
        localStorage.setItem(
          'quickHistory',
          JSON.stringify([text, ...history.filter((h) => h !== text)].slice(0, 8)),
        )
      } catch {}
    revision++
    dialog.close()
    if (item.track) {
      if (next) return rpc('soon', { key: item.track.key }).then(() => toast('已设为下一首'))
      if (ctx.queue.some((t) => t.key === item.track.key)) return action('playQ:' + item.track.key)
      const keys = items.filter((t) => t.track).map((t) => t.track.key)
      return rpc('select', { key: item.track.key, keys })
    }
    return item.run()
  }
  function paint() {
    if (!input.isConnected || !dialog.open) return
    const query = normalize(input.value),
      matches = (text) => normalize(text).includes(query)
    const previous = items[selected]?.id
    items = []
    const seen = new Set()
    function add(id, name, sub, ico, run, options = {}) {
      if (!name || seen.has(id)) return
      seen.add(id)
      items.push({ id, name, sub, ico, run, ...options })
    }
    if (!query) history.forEach((t) => add('history:' + t, t, '最近搜索', 'Clock3', null, { history: true }))
    if (query) {
      const sources = [...remote.flatMap((r) => r.songs || []), ...ctx.queue, ...local, ...ctx.songs]
      const artists = new Set(),
        albums = new Set()
      let songs = 0
      for (const t of sources) {
        if (!matches(t.name + ' ' + t.artists + ' ' + t.album) && !remote.some((r) => r.songs?.includes(t)))
          continue
        const key = t.key
        if (!seen.has(key) && songs++ < 30)
          add(
            key,
            t.name,
            t.artists + ' · ' + ctx.sourceNames[t.source],
            t.source === 2 ? 'FileMusic' : 'Music2',
            null,
            { track: t },
          )
        if (t.artists && matches(t.artists) && artists.size < 5 && !artists.has(t.artists)) {
          artists.add(t.artists)
          add('artist:' + key, t.artists, '歌手', 'UserRound', () => action('artist:' + key))
        }
        if (t.album && matches(t.album) && albums.size < 5 && !albums.has(t.album)) {
          albums.add(t.album)
          add('album:' + key, t.album, '专辑 · ' + t.artists, 'Disc3', () => action('album:' + key))
        }
      }
      for (const result of remote)
        for (const a of result.artists || [])
          add(a.key, a.name, '歌手 · ' + ctx.sourceNames[result.source], 'UserRound', () =>
            go({ id: 'artist', key: a.key, title: a.name }),
          )
      for (const p of ctx.mine || [])
        if (matches(p.name)) add(p.key, p.name, '我的歌单', 'ListMusic', () => action('card:' + p.key))
    }
    for (const [id, ic, name] of pages)
      if (matches(name)) add(id, name, '资料库', ic, () => action('nav:' + id))
    for (const [op, name, ic] of [
      ['settings', '设置', 'Settings'],
      ['miniPlayer', '迷你播放器', 'Monitor'],
      ['audioDetails', '音频输出详情', 'Headphones'],
      ['skins', '外观与个性化', 'Shirt'],
    ])
      if (matches(name)) add(op, name, '快捷操作', ic, () => action(op))
    if (query) {
      const text = input.value.trim()
      add('setting', '在设置中查找「' + text + '」', '偏好设置', 'SlidersHorizontal', async () => {
        await action('settings')
        const q = $('#settingSearch')
        if (!q) return
        q.value = text
        q.dispatchEvent(new Event('input', { bubbles: true }))
        q.focus()
      })
      for (const source of [cfg.source, 1 - cfg.source]) {
        const full = remote.some((r) => r.source === source)
        add(
          'source:' + source,
          ctx.sourceNames[source] + (full ? ' · 全部结果' : ' · 搜索「' + text + '」'),
          '在线',
          'Search',
          () => go({ id: 'search', text, searchSource: source, title: '搜索「' + text + '」' }),
          { more: !full, source },
        )
      }
    }
    list.innerHTML = items
      .map(
        (item, i) =>
          '<button id="quick-' +
          i +
          '" role="option" data-index="' +
          i +
          '" tabindex="-1">' +
          icon(item.ico, 18) +
          '<span>' +
          esc(item.name) +
          '</span><small>' +
          esc(item.sub) +
          '</small></button>',
      )
      .join('')
    const index = items.findIndex((t) => t.id === previous)
    choose(Math.max(0, index))
    $('#clearQuick').hidden = !history.length
  }
  function changed() {
    ++revision
    selected = 0
    items = []
    remote = []
    paint()
  }
  input.oninput = (e) => {
    if (!e.isComposing) changed()
  }
  input.oncompositionend = changed
  input.onkeydown = guard(async (e) => {
    // A closed dialog can retain input focus until its queued close event.
    // Let a new shortcut reach the window, without playing the stale result.
    if (!dialog.open || !input.isConnected || e.isComposing) return
    e.stopPropagation()
    if (e.key === 'Enter') {
      e.preventDefault()
      await play(items[selected], e.metaKey)
    } else if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault()
      choose(selected + (e.key === 'ArrowDown' ? 1 : -1))
    }
  })
  list.onclick = guard(async (e) => {
    const option = e.target.closest('[data-index]')
    if (option) await play(items[+option.dataset.index], e.metaKey)
  })
  $('#clearQuick').onclick = () => {
    history = []
    localStorage.removeItem('quickHistory')
    paint()
    input.focus()
  }
  input.focus()
  paint()
  rpc('local')
    .then((r) => {
      if (dialog.open && input.isConnected) {
        local = remember(r.songs)
        paint()
      }
    })
    .catch(() => {})
}
