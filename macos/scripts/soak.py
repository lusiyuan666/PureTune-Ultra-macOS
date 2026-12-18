"""Run against a private copy of the signed app, writing only aggregate samples."""
from pathlib import Path
import json, os, subprocess, sys, tempfile
from datetime import datetime

def run():
    root=Path(__file__).resolve().parent.parent
    src=Path(sys.argv[1]).resolve(strict=True)
    out=Path(sys.argv[2]).resolve()
    out.mkdir(exist_ok=True,parents=True)
    version=json.loads((src/'Contents/Resources/app/package.json').read_text())['version']
    hours=float(os.environ.get('SOAK_HOURS','8'))
    if not 0<hours<=24: raise ValueError('SOAK_HOURS')
    log=out/'samples.jsonl'
    report=out/'后台播放状态.md'
    rows=[]
    duration = f'{hours:g} 小时' if hours >= 1 else f'{hours*60:g} 分钟'
    def status(phase):
        lines=[f'# PureTune Ultra {version} 后台播放检查','',f'**{phase}**','',
          f'目标为 {duration}。运行的是已签名应用的独立副本，使用独立临时配置和静音 WAV。每分钟检查播放进度、音量、内存、歌词和背景图层。正式用户配置不参与。','']
        if rows:
            lines += [f"最新采样于 {datetime.now().astimezone().isoformat(timespec='seconds')}，进程已运行约 {rows[-1]['elapsedMs']/60000:.1f} 分钟。",'',
              '| 采样 | Electron 工作集总和 | 核心工作集 | 渲染堆 | 歌词节点 | 背景图层 |',
              '| --- | --- | --- | --- | --- | --- |']
            for i,r in enumerate(rows):
                if i%30==0 or i==len(rows)-1:
                    lines += [f"| {r['elapsedMs']/60000:.1f} 分钟 | {r['electronMiB']} MiB | {r['coreMiB']} MiB | {r['heapMiB']} MiB | {r['rows']} | {r['layers']} |"]
        lines+=['','工作集总和包含共享页，不能直接当作应用独占物理内存。若系统休眠或进程被终止，请以最后采样时间为准。只有测试进程正常结束且最后一次检查通过，才会标记通过。']
        tmp=report.with_suffix('.tmp')
        tmp.write_text('\n'.join(lines)+'\n')
        tmp.replace(report)
    with tempfile.TemporaryDirectory(prefix='pt-long-') as tmp,log.open('x') as samples:
        app=Path(tmp)/src.name
        subprocess.run(['ditto','--norsrc','--noextattr',src,app],check=True)
        subprocess.run(['codesign','--verify','--deep','--strict',app],check=True)
        status('正在启动')
        env=dict(os.environ,SOAK_HOURS=str(hours),SWITCHES='0',REVERSALS='0',PURETUNE_EXE=str(app/'Contents/MacOS/PureTune Ultra'))
        passed=False
        with subprocess.Popen(['node','tests/endurance.cjs'],cwd=root,env=env,text=True,stdout=subprocess.PIPE) as proc:
            for line in proc.stdout:
                if line.startswith('PASS '):passed=True
                elif line.startswith('{'):
                    rows.append(json.loads(line))
                    samples.write(line);samples.flush()
                    status('进行中')
        ok=proc.returncode==0 and passed and rows and rows[-1]['phase']=='background' and rows[-1]['elapsedMs']>=hours*3600000
        status('通过' if ok else '未通过或中断')
        return 0 if ok else 1

if __name__=='__main__':
    sys.exit(run())
