const lucide = require('lucide'),
  fs = require('fs')
const names =
  'MessageCircle Pin Shirt LockKeyhole AudioWaveform Palette Image Compass CalendarDays Infinity Heart FolderClosed PanelLeft ArrowLeft Settings Power Search Plus ChevronDown ChevronUp ChevronRight ChevronLeft Headphones RefreshCw Repeat Repeat1 Shuffle Rewind FastForward Play Pause Volume2 VolumeX Volume1 FolderPlus ListMusic ListEnd ListPlus ListStart ListX X Check UserRound Cloud Music2 FileMusic Music Disc3 AudioLines LocateFixed Ellipsis Clock3 Maximize Minimize Languages ArrowRight Trash2 CheckCheck ExternalLink CircleUserRound CirclePlay CirclePause Monitor Speaker LogOut ScanLine ListChecks ArrowUpDown AlignCenter Sun Moon Laptop FolderOpen MoveRight SlidersHorizontal Radio Library ListFilter RotateCcw Minus Mic2 LogIn CircleAlert ArrowDownToLine LibraryBig ListVideo ListOrdered Bookmark HeartPulse WifiOff SkipBack SkipForward SquarePen GripVertical Dot BookOpen ZoomIn LoaderCircle'.split(
    ' ',
  )
const entries = names.map((name) => {
  const svg = lucide[name]
    .map(
      ([type, attrs]) =>
        '<' +
        type +
        ' ' +
        Object.entries(attrs)
          .map(([k, v]) => k + '="' + v + '"')
          .join(' ') +
        '/>',
    )
    .join('')
  return [name, svg]
})
fs.mkdirSync('app/generated', { recursive: true })
fs.writeFileSync('app/generated/icons.js', 'export default ' + JSON.stringify(Object.fromEntries(entries)))
for (const source of ['qq', 'netease'])
  fs.copyFileSync('../CloudLitePlayer/Assets/' + source + '_icon.png', 'app/generated/' + source + '.png')
