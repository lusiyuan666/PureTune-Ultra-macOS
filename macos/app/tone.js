import { $, rpc, modal, guard } from './ui-kit.js'
const presets = {
  平直: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  低频: [4, 4, 3, 1, 0, 0, 0, 0, 0, 0],
  人声: [-2, -2, -1, 0, 1, 3, 3, 1, 0, -1],
  柔和: [0, 0, 1, 1, 0, 0, -1, -2, -2, -3],
}
export async function equalizer() {
  const { device, tone, crossfade } = await rpc('tone')
  const labels = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k']
  modal(
    '<section id="tone"><h2>音频调节</h2><header><label><input type="checkbox" id="eqOn">十段均衡器</label><select aria-label="均衡器预设"><option>自定</option>' +
      Object.keys(presets)
        .map((title) => '<option>' + title + '</option>')
        .join('') +
      '</select></header><div class="bands">' +
      labels
        .map(
          (hz, i) =>
            '<label><output>' +
            tone.gains[i] +
            '</output><input aria-label="' +
            hz +
            ' Hz" type="range" min="-12" max="12" step="1" value="' +
            tone.gains[i] +
            '"><small>' +
            hz +
            '</small></label>',
        )
        .join('') +
      '</div><label><input type="checkbox" id="autoLevel">音量均衡</label><p>调节响亮段落的音量，保留安静部分。正增益会预留峰值余量。</p><label>交叉淡化 <select id="crossfade"><option value="0">关闭</option>' +
      Array.from(
        { length: 12 },
        (_, i) => '<option value="' + (i + 1) + '">' + (i + 1) + ' 秒</option>',
      ).join('') +
      '</select></label><p>所有设备共用。相同专辑、短曲和未预载的曲目保留原有衔接。</p><small role="status">设置随当前输出保存</small></section>',
  )
  const root = $('#tone'),
    ranges = [...root.querySelectorAll('input[type=range]')]
  const toggle = $('#eqOn'),
    level = $('#autoLevel'),
    menu = root.querySelector('select'),
    notice = root.querySelector('[role=status]')
  const fade = $('#crossfade')
  fade.value = String(crossfade)
  toggle.checked = tone.enabled
  level.checked = tone.level
  menu.value = Object.keys(presets).find((name) => String(tone.gains) === String(presets[name])) || '自定'
  root.oninput = (e) => {
    if (e.target.type === 'range') {
      e.target.previousElementSibling.value = e.target.value
      menu.value = '自定'
      toggle.checked = true
    }
  }
  let revision = 0
  root.onchange = guard(async (e) => {
    if (e.target === menu && presets[menu.value]) {
      ranges.forEach((el, i) => (el.previousElementSibling.value = el.value = presets[menu.value][i]))
      toggle.checked = true
    }
    const rev = ++revision
    notice.textContent = '正在应用…'
    try {
      if (e.target === fade) {
        await rpc('crossfade', { value: Number(fade.value) })
        if (rev === revision) notice.textContent = '已保存交叉淡化时长'
        return
      }
      await rpc('setTone', {
        key: device,
        flag: toggle.checked,
        value: level.checked ? 1 : 0,
        keys: ranges.map((el) => el.value),
      })
      if (rev === revision) notice.textContent = '已保存至当前输出'
    } catch {
      notice.textContent = '未保存，请重新打开均衡器检查设备'
    }
  })
}
