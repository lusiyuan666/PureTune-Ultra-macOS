"""Run against a private copy of the signed app, writing only aggregate samples."""
from datetime import datetime
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile


def run():
    root = Path(__file__).resolve().parent.parent
    src = Path(sys.argv[1]).resolve(strict=True)
    out = Path(sys.argv[2]).resolve()
    out.mkdir(exist_ok=True, parents=True)
    version = json.loads((src / 'Contents/Resources/app/package.json').read_text())['version']
    hours = float(os.environ.get('SOAK_HOURS', '8'))
    if not 0 < hours <= 24:
        raise ValueError('SOAK_HOURS')
    log = out / 'samples.jsonl'
    report = out / '后台播放状态.md'
    rows = []
    requested = hours >= 0.52 and os.environ.get('TEST_CACHE_INTERVAL') == '1'
    pin_builtin = os.environ.get('SOAK_PIN_BUILTIN') == '1'
    checked = False
    duration = f'{hours:g} 小时' if hours >= 1 else f'{hours * 60:g} 分钟'

    def status(phase):
        lines = [
            f'# PureTune Ultra {version} 后台播放检查', '', f'**{phase}**', '',
            f'目标为 {duration}。运行的是已签名应用的独立副本，使用独立临时配置和静音 WAV。'
            '每分钟检查播放进度、音量、内存、歌词、背景图层和高刷请求。正式用户配置不参与。', '',
        ]
        if pin_builtin:
            lines += ['临时配置指定内置输出，每次后台采样都检查设备类型和共享状态，系统默认设备保持原设置。', '']
        if requested:
            lines += ['已确认定时清理移除最早的自动缓存，保留手动匹配的歌词。' if checked
                      else '待检查首次定时清理。', '']
        if rows:
            background = [r for r in rows if r['phase'] == 'background']
            if background and pin_builtin:
                held = sum(r.get('builtin') is True for r in background)
                lines += [f'指定内置输出并保持共享的后台采样为 {held} / {len(background)} 次。', '']
            latest = datetime.now().astimezone().isoformat(timespec='seconds')
            lines += [
                f"最新采样于 {latest}，进程已运行约 {rows[-1]['elapsedMs'] / 60000:.1f} 分钟。"
                f"已记录 {len(background)} 次后台采样。", '',
                '| 采样 | Electron 工作集总和 | 核心工作集 | 渲染堆 | 歌词节点 | 背景图层 |',
                '| --- | --- | --- | --- | --- | --- |',
            ]
            for i, row in enumerate(rows):
                if i < 2 or (i - 1) % 30 == 0 or i == len(rows) - 1:
                    lines.append(
                        f"| {row['elapsedMs'] / 60000:.1f} 分钟 | {row['electronMiB']} MiB | "
                        f"{row['coreMiB']} MiB | {row['heapMiB']} MiB | {row['rows']} | {row['layers']} |"
                    )
            if background:
                released = sum(r.get('requestedHz') == [0, 0, 0] for r in background)
                lines += ['', f'主窗口、迷你播放器与桌面歌词均未请求高刷的后台采样为 {released} / {len(background)} 次。']
            offsets = [r['timelineErrorMs'] for r in background if 'timelineErrorMs' in r]
            if offsets:
                errors = sorted(map(abs, offsets))
                p95 = errors[(len(errors) * 95 - 1) // 100]
                tracks = {r['index'] for r in background}
                lines += [
                    '', f'四首测试曲各长 23 秒，已采到其中 {len(tracks)} 首。每次按曲目序号、曲中位置和'
                    f'单调时钟计算相邻样本的播放推进误差，按 92 秒循环折算。绝对误差的第 95 百分位'
                    f'为 {p95} 毫秒，最大为 {errors[-1]} 毫秒。该指标不衡量音频信号本身。', '',
                ]
        lines += [
            '', '工作集总和包含共享页。采样间隔达到 90 秒、后台仍申请高刷、播放停滞、相邻采样的播放时钟偏差达到 2 秒或进程被终止时，本轮不计为通过。'
            '只有测试进程正常结束且所有检查通过，才会标记通过。', '',
        ]
        tmp = report.with_suffix('.tmp')
        tmp.write_text('\n'.join(lines))
        tmp.replace(report)

    with tempfile.TemporaryDirectory(prefix='pt-long-') as tmp, log.open('x') as samples:
        app = Path(tmp) / src.name
        subprocess.run(['ditto', '--norsrc', '--noextattr', src, app], check=True)
        subprocess.run(['codesign', '--verify', '--deep', '--strict', app], check=True)
        status('正在启动')
        env = dict(os.environ, SOAK_HOURS=str(hours), SWITCHES='0', REVERSALS='0',
                   PURETUNE_EXE=str(app / 'Contents/MacOS/PureTune Ultra'))
        passed = False
        with subprocess.Popen(['node', 'tests/endurance.cjs'], cwd=root, env=env, text=True,
                              stdout=subprocess.PIPE) as proc:
            for line in proc.stdout:
                if line.startswith('PASS scheduled cleanup'):
                    checked = True
                    status('进行中')
                elif line.startswith('PASS {'):
                    passed = True
                elif line.startswith('{'):
                    rows.append(json.loads(line))
                    samples.write(line)
                    samples.flush()
                    status('进行中')
        ok = (proc.returncode == 0 and passed and (not requested or checked) and rows and
              rows[-1]['phase'] == 'background' and rows[-1]['elapsedMs'] >= hours * 3600000)
        status('通过' if ok else '未通过或中断')
        return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(run())
