// Compare a separate Windows checkout without touching its index or worktree.
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const baseline = 'ce1bd7c66fbdafdc5ee836fea9922682f9b03e5a'
const checkout = process.env.WINDOWS_REPO || path.resolve(__dirname, '../../../PureTune-Ultra')
const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim()
const branch = 'PureTune-Ultra'
if (process.argv.includes('--fetch'))
  git('fetch', '--no-tags', 'origin', 'refs/heads/' + branch + ':refs/remotes/origin/' + branch)
const latest = git('rev-parse', '--verify', 'origin/' + branch + '^{commit}')
git('merge-base', '--is-ancestor', baseline, latest)
console.log('Windows', baseline, '→', latest)
const impact = [
  [/Comment/i, '评论', 'comments cross.sh'],
  [/Backdrop|Dither|LiquidGlass|Appearance|Background/i, '外观与后台', 'skin background runtime'],
  [/Lyric|Lrc|Qrc|Karaoke/i, '歌词', 'expressive long lyrics'],
  [/PlayerService|Gapless|Audio|Bass|Wasapi/i, '音频', 'output crossfade tools'],
  [/Playlist|LocalMusic|Recording/i, '曲库', 'cross lists headers cue tags smart'],
  [/Update|Manifest/i, '更新', 'updates update-rollback'],
  [/MainWindow|View|\.xaml$/i, '窗口外观', 'skin headers runtime smoke'],
]
if (latest !== baseline) {
  console.log(git('log', '--format=%h %s', baseline + '..' + latest))
  for (const file of git('diff', '--name-only', baseline, latest).split('\n')) {
    const matches = impact
      .filter(([pattern]) => pattern.test(file))
      .map(([, area, tests]) => area + ' [' + tests + ']')
    console.log(file, '→', matches.join(', ') || '人工核对')
  }
  console.error('有待核对的 Windows 变更。复查 PARITY.md 后再移动基线。')
  process.exitCode = 2
}
