# PureTune Ultra Mac 功能对照

## Mac 1.3.2 · 修订 17

本轮从 [Windows 1.2.31](https://github.com/lusiyuan666/PureTune-Ultra/commit/ce1bd7c66fbdafdc5ee836fea9922682f9b03e5a) 对照到 [1.2.54](https://github.com/lusiyuan666/PureTune-Ultra/commit/3a90c508419c39bd85d5256dab5c0395162f7b1b)，[差异](https://github.com/lusiyuan666/PureTune-Ultra/compare/ce1bd7c66fbdafdc5ee836fea9922682f9b03e5a...3a90c508419c39bd85d5256dab5c0395162f7b1b)涉及 160 个文件。下表用 [1.2.32 的 54 项核对表](https://github.com/lusiyuan666/PureTune-Ultra/blob/3a90c508419c39bd85d5256dab5c0395162f7b1b/docs/1.2.32.md) 和[后续版本说明](https://github.com/lusiyuan666/PureTune-Ultra/blob/3a90c508419c39bd85d5256dab5c0395162f7b1b/CHANGELOG.md)定位功能。行为有多次调整时，以 1.2.54 的最终行为为准。右栏是 `macos/tests` 下的脚本名，服务检查统一通过 `bash tests/cross.sh` 运行。

[变更文件对照表](WINDOWS_FILES.md)逐一列出上游 160 个改动文件的去向，其中 18 个共用服务保留了相同内容。[新增窗口操作对照表](WINDOWS_CONTROLS.md)列出 62 个 XAML 事件处理程序与对应的 Mac 源码及回归脚本。运行 `node scripts/check-windows.cjs --audit` 可从 Windows 的 Git 记录重新核对。

### Mac 高刷与恢复验证

| 操作 | Mac 行为 | 回归入口 |
| --- | --- | --- |
| 前台播放与滚动 | 按屏幕刷新进度和逐字高亮，支持 120 Hz 以上。保留设置中的手动上限与低功耗模式。切换上限时沿用当前面板，保持焦点，避免重新查询输出设备。拖动列表到边缘时按时间滚动。快速滚动时双向预留更多行，在主列表和两处待播清单检查突然折返时的可见范围。 | lists、rate-switch、high-refresh、idle-refresh、refresh-soak、scroll-refresh、frame-cadence.test、motion.test、performance |
| 画面提交与窗口采集 | macOS 14 及以上用 Chromium 的垂直同步信号安排画面提交，保留启动时指定的功能开关。在独立测试窗口比较同步开启和关闭时的歌词画面，分别统计动画回调、采集帧及歌词区域变化。 | runtime-policy.test、visible-frames、high-refresh |
| 逐字高亮与换行 | 已唱和待唱文字使用各自的实色。渐变只覆盖经过扫色边缘的片段，保留长音的发光和位移。核对跨行长词、组合字符、彩色表情、拖回同一句和完整唱完一句后的颜色。 | lyrics、expressive、visible-frames |
| 本地换歌 | 同一刷新周期内的准备、开始和确认可以合并绘制。时钟、收藏目标和选中项立即更新，慢加载、主动暂停、拖动仍有状态反馈。切歌时暂不测量空歌词，封面取色随绘制更新，预览面板打开时沿用当前图片。对 18,000 行歌词同时记录显示时钟和实际回调间隔。 | quality、skin、lyric-switch、track-change、buffered-clock |
| 打开歌词与待播清单 | 歌词页从下方 36 像素滑入，位移 360 毫秒，淡入 340 毫秒。工具栏、歌词遮罩和逐行动画都以面板打开的帧为起点，避免在两次刷新之间点击时多等一帧。工具栏延迟 20 毫秒，歌词遮罩和首行位移延迟 42 毫秒。收起时在 220 毫秒内下移 48 像素，淡出 190 毫秒。中途折返按当前位置用 260 毫秒滑回、240 毫秒显现。纯享模式用 420 毫秒居中，400 毫秒复位。队列首次只绘制目标范围，重开保留滚动位置。 | lyric-seek、immersive、lists、transition-refresh、visual-refresh |
| 歌词校时与归零 | 先对跨行距离设限，再叠加每一行尚未走完的位移。反向校时也沿用原有位置。相邻长行保留完整距离，时长恰好落在半毫秒时取最近的偶数毫秒。 | motion.test、lyric-seek |
| 退出与反向打开 | 收起时暂停歌词行、跨段跳转与背景色层，隐藏后清理临时行。反向打开时若仍在同一句则从暂停位置继续，已定位到别处时使用新的目标。整页退场时停止队列和纯享的独立切换。保存主页漂移动画的往返进度。高刷屏先激活搜索框和播放栏，第二次绘制回调恢复曲库与歌单。输入、导航、遮挡或开启减少动态效果时提前恢复。 | expressive、lyric-seek、queue-motion、access |
| 歌词页打开队列与评论 | 保持播放控件所在位置与封面布局宽度，封面按 19% 缩放，队列从下方 15 像素滑入。展开 360 毫秒、收起 290 毫秒。中途切换以当前位移和透明度为起点。 | queue-motion、multi-select、comments、visual-refresh |
| 暂停、遮挡、切换屏幕 | 主窗口可见播放时使用对应屏幕的显示时钟，暂停和遮挡后释放。暂停后悬停、键盘操作、收放侧栏、滚动、打开歌词、封面居中或切换队列时短暂申请高刷，最后一次请求后 760 毫秒释放。前台高刷模式在首次有歌曲时利用空闲时段预绘一遍完全透明且不可交互的歌词层，同步准备封面和已开启的流动色层。若从经典切换到沉浸，按需为新增的流动色层补做一次预绘。预绘期间暂停动画，100 毫秒后释放预绘标记。主窗口和迷你播放器同屏时共用一次请求，主窗口关闭时由仍在播放的迷你窗口申请。暂停时迷你控件显隐只申请 300 毫秒。桌面歌词换行或滚动只申请 520 毫秒。 | runtime、expressive、window-wake、mini、captions、move、control-motion |
| 显示通知延迟 | 窗口已可见并获得焦点时，按原生状态恢复刷新。返回时立刻换歌，沿用高刷时的封面与总时长策略。锁屏、最小化和真正被遮挡时继续节能。短暂切窗按失焦时间检查，另测隐藏后立即返回。 | timeline、window-wake、track-change |
| 系统“正在播放” | 首次播放或从暂停恢复时，等待 80 毫秒并取最新进度。切歌等新解码器就绪，最长 120 毫秒。手动暂停、清空和缓冲跳转立即通知。本地跳转先发目标，再发一次确认状态，避免旧消息延迟到达后回拨时钟。网络跳转另行报告缓冲状态。音频服务确认定位后更新系统时间，即使目标与系统推算的进度相近。检查先收到进度、失焦再返回、暂停后拖动和过期的定位请求。主窗口或迷你播放器在高刷屏全速播放时，两个播放窗口都失焦 360 毫秒后默认补发封面，两个窗口都隐藏时补发完整信息，曲名、已播时间、速率、播放控制与 Dock 菜单照常更新。恢复焦点后保留已经发布的字段。可关闭该选项。 | media-state.test、timeline、timeline-refresh、track-change、runtime、visual-refresh |
| 高刷多窗口播放 | 在极致性能和智能自适应模式下，仍有可见的高刷播放窗口时，失焦后先补发封面，等高刷窗口都隐藏后再补发总时长。智能自适应模式失焦后暂停也会补发。切换模式、跳转、关闭延后同步或清空队列可立即生效。迷你播放器被系统隐藏后释放高刷，再次出现时更新播放内容。 | media-state.test、visible-timeline、mini |
| 桌面歌词换行 | 经典淡入、沉浸自动换行和滚轮浏览在第一帧确定起始时间，避免刚打开时重复起始位置。滚轮浏览保留 130 毫秒过渡，3.5 秒后跟回播放位置。主窗口隐藏时也检查第二帧是否移动。 | captions、visual-refresh |
| 关闭系统播放状态同步 | 用户可关闭控制中心同步。停止发送播放状态并清除已发信息，取消排队中的通知。最小化窗口封面、Dock 菜单与应用内控制独立工作。重新启用时发布最新歌曲、进度与播放状态。 | media-sharing、performance、track-change |
| 跨专辑换色 | 背景图片由音频服务的工作线程无损编码。专辑配色仅作用于主页渐变、卡片、歌词、队列和预览等用到颜色的位置。切回同一专辑还原相同颜色。背景 PNG 以二进制传入，渐变最多叠加四层。淡入结束、减少动态效果或清空队列时释放旧图片。 | core.test、track-change、long、covers、skin |
| 在线拖动进度或点歌词 | 缓冲过程中保持最后一次跳转的目标。主进度、迷你窗口、逐字时间和系统媒体速率同时更新。切换音质且原音源仍播放时，继续绘制进度。 | buffered-clock、online-refresh、frame-cadence.test、EarlySeekChecks |
| 检查更新时退出 | 在请求刚创建或清单尚未读完时退出，取消当前请求和等待中的自动检查。暂停下载后保留已写入部分，下次从断点继续。由独立应用进程验证两种退出时机和退出码。 | update-quit、update-cancel.test、update.test |
| 播放服务异常退出 | 只接收当前歌曲的进度，检查原播放状态、队列和输出设备。暂停时重启仍暂停，换设备不自动外放。 | recovery、playback-recovery.test |
| macOS 快捷键 | 原生菜单与窗口内键盘操作分开验证，搜索框输入空格不触发播放暂停。⌘↩ 确认下一首后可立即重新搜索。外观面板开启时不会叠加搜索框，关闭后即时恢复 ⌘K。 | shortcuts、quick、skin |

### 1.2.32 对照

| 原编号 | Mac 功能和操作 | 回归入口 |
| --- | --- | --- |
| 01–03 | 区分登录、网络和可播状态。两平台分别保留搜索与滚动位置。可按曲目锁定原平台，查看首选档位、实际来源及音频格式。 | cross、quality、online |
| 04 | 心动模式使用当前网易云账号的红心歌单和种子。账号、会话、曲目或队列变化时忽略旧结果。 | cross.sh、cloud-ui |
| 05–08 | 云端最近播放显示上次同步时间，离线可查看本机记录。上报按音源计时并可关闭。评论面板关闭时取消请求。可选的只读直连重试默认关闭。 | comments、online、cloud-ui、cross.sh |
| 09–12 | 云盘每页 200 条，滚动或手动翻页，重复页自动停止。原件和平台歌曲保留各自编号。手动歌词优先，自动匹配依次核对标准曲、原件及同录音候选。私人原件按所属账号过滤，禁止跨平台补全和写入平台歌单。 | cloud-ui、cross.sh |
| 13–16 | 新增裸 AAC、Opus 和常见 WMA，支持目录监听、年份与格式筛选、失效及重复检查、单曲重新定位、批量根目录替换和手动封面。跨目录移动后保留曲目引用。 | formats、core.test、sync、covers、tags |
| 17–21 | 本机歌单与平台附加记录分别备份。导入先预览，合并保留现有记录。跨歌单移动先核实目标。歌单页可恢复官方顺序。刷新失败时显示当前账号上次的内容，缺曲时保留可读行并停用改序。 | page-cache、cross、sync、cross.sh |
| 22–24 | 歌曲页、播放列表、抽屉、歌词待播清单、歌手排行榜、每日推荐前三首、新歌速递、搜索建议和插歌选择器可多选。按列表原顺序播放、插入或加入歌单。筛选后只保留可见曲目。待播清单移除前确认，不修改原歌单。批量平台写入可停止后续操作，分别报告平台、本机、跳过和未确认数。保留随机循环、定位和无缝接歌。 | track-selection.test、multi-select、lists、core.test、cross、crossfade、album-fade |
| 25–29 | 自动、仅真实逐字、纯逐行可按全局或单曲设定。来源、估算副歌、翻译和音译可核对。手动换词保留校时。浏览时不自动抢回焦点。点击或拖动会取消过期定位与重连。 | lyric-seek、expressive、lyrics、online、cross.sh |
| 30–34 | 原生全屏、沉浸歌词、纯享封面、播放栏快捷操作、共享与独占、六套外观预设和自定义搭配。全屏过渡期间按 Esc 保持歌词展开。 | pages、immersive、quality、skin、performance、smoke、window-state.test |
| 35–39 | 按实际像素请求缩略图。换图时保留原图和行高，实时玻璃与文字分层。窗口拖动由 AppKit 处理，歌词开合支持反向。 | headers、covers、skin、runtime、lyrics |
| 40–44 | 四档性能、可见性与全屏识别、实时或手动资源采样、更新诊断、缓存与预缓冲目录独立控制。可重取的封面超过 260 张或 128 MiB 后收缩到 180 张和 96 MiB 以内。 | runtime-policy.test、performance、background、covers.test、storage |
| 45–47 | 启动恢复暂停曲目的系统媒体信息。切歌时更新媒体中心与 Dock，清空队列后清除。区分系统登录启动、后台打开、登录后续播和应用升级续播。 | background、track-change、upgrade-resume、runtime-policy.test、performance |
| 48–52 | 独立 DMG 和原生更新助手，稳定和测试通道清单分开验签。检查更新、暂停续传、完整包与增量包、升级健康确认和失败回滚。 | update.test、updates、patch、update-rollback、quit |
| 53–54 | 缓冲和重连时保留最后一次定位和暂停选择。监测后台内存、帧间隔与音频核心。拆分云盘、本机歌单、曲库、音质、封面和场景策略。 | cross.sh、core.test、recovery、endurance |

### 1.2.33 至 1.2.54 的变化

| Windows 版本 | 对应行为 | 回归入口 |
| --- | --- | --- |
| 1.2.33–35 | 自动接歌只做有限次跳过，手动点歌失败保留提示。区分遮挡与最小化。极致性能、智能自适应、均衡、游戏极省四档可选。指定游戏与全屏识别分别设置，仍在副屏可见时继续绘制。 | runtime-policy.test、runtime、background、performance |
| 1.2.36 | 细分标准、较高与高码率音质，按实际音源核对标记。可记忆全局与单曲的逐字模式。曲库和待播列表保留多选及拖放目标，在线只读请求可选直连重试。 | quality、sync、smart、cross、online、cross.sh |
| 1.2.37 | 后台按场景回收封面、闲置图层与核心缓存。AppKit 负责窗口位移，拖动停止后合并显示器信息刷新。回归脚本分别记录列表页、歌词页移动过程中的长帧，避免在拖动时写日志。 | background、runtime、performance、move |
| 1.2.38–40 | 核心、主进程和歌词页之间按每组 256 行传递。逐组解码，收齐后再展示，按需展开逐字信息。切歌会取消旧请求并丢弃迟到的数据。只挂载可见歌词及邻行，提前按实测行高定位。中途进入和折返不重播整段动画。高刷滚动限制偶发长帧，滚动时暂缓资源刷新。 | lyrics、long、lyric-pages.test、performance、lyric-seek、lyric-switch |
| 1.2.41–42 | 音质面板区分首选与实际播放，锁定原音源。面板、校时、歌词匹配和队列确认适配页面明暗。窗口可选系统材质或标准显示，自动模式结合缩放、图形能力与系统无障碍设置。图形能力改变时自动刷新。 | quality、skin、runtime-policy.test、access |
| 1.2.43–44 | 跳转时整列歌词沿目标方向移动并减速，远跳和反向不回弹。换歌单时大封面固定，忽略迟到的旧图。设置与皮肤面板处理高刷新率下的滚轮位移。 | lyric-seek、headers、covers、performance |
| 1.2.45–47 | 播放条按宽度切换单双行，长文本分列省略。侧栏入口可调整。音质图标与当前确认音源一致，开场先显示封面与背景、再错开歌词。原音质重试失败保留原曲。全景声输入仍按立体声输出。 | quality、grants、immersive、headers、long |
| 1.2.48 | 修复 QQ 专辑归属、仅登录 QQ 时的推荐、重复红心、空列表与失败区分、缓存串号、本机歌单并发修改、拖过误点和扫码取消。显示名称按完整字符截取。 | page-cache、cloud-ui、cross、core.test、text-limits.test、qr |
| 1.2.49 | 共用正在加载的播放请求，缓冲时可暂停或改点，定位完成后在暂停状态保存进度。加载与暂停时间不计入断流判定。长按空格不重复触发。 | cross.sh、lyric-seek、quality、checkpoint |
| 1.2.50–51 | 标题与桌面歌词平滑绘制，按所在显示器刷新显示设置。桌面悬浮条支持置顶、切歌、翻译、字号、透明度和两种样式，手动浏览后自动跟回。双击歌词返回主窗口，边角可缩放，分别记住窗口尺寸和字号。网易云署名与逐字行合并时保留翻译和音译，零秒开唱优先唱词。 | performance、captions、caption-bounds.test、pages、lyrics、cross.sh |
| 1.2.52 测试版至 1.2.54 | QQ 测试版的免费听入口、提醒、倒计时与自动快照在 1.2.54 已移除。保留正常播放、会员音质、有独立权限的下载和手动缓存。网易云非会员可选择提醒范围。可在歌曲和音质菜单按住 Shift 核对同一首歌的两次结果，设定切回或定时复查，复制脱敏报告。权益、连续剩余时间和完整播放分别核对。 | grants、recording、sync、core.test、cross.sh |
| 1.2.53 | QQ 臻品母带、臻品音质、臻品全景声分开选择。仅实际 QQ 母带显示金标，网易云超清母带使用黑胶标。支持加载期定位、单曲和列表缓存、按账号隔离的离线回放。 | quality、grants、cross.sh、core.test |
| 1.2.54 | 符合条件的网易云快照独立计量、加密保护，默认限额 10 GB。密钥或存储不可用时仅停用快照。普通缓存默认 2 GB、保留 24 小时。 | grants、sync、cross.sh |

### Windows 设置与队列字段

从 1.2.31 到 1.2.54，Windows 在 `AppSettingsService.cs` 新增 31 个存储字段，修改了两个音质属性。下表按顺序列出对应关系。`node scripts/check-windows.cjs --audit` 读取两次提交中的差异，检查字段覆盖、实现和测试文件。`node tests/settings-restore.cjs` 在临时目录内检查配置恢复与三次音频服务启动，目录选择器使用测试路径。

两处既有入口从复选框变为下拉框，沿用了原有处理程序。`StartupBackground_Changed` 现在提供三种启动方式。Mac 上关闭「登录时启动」对应关闭。开启后，用「登录时在后台打开」选择后台启动或显示窗口。`EstimateLyricSweep_Changed` 的三个选项对应「设置 → 歌词 → 逐字模式」中的自动、仅真实逐字、纯逐行。

| Windows 字段 | Mac 字段 | 行为 | 实现 | 验证 |
| --- | --- | --- | --- | --- |
| `NeteaseFreeListenScope ShowFreeListenCountdown` | `NeteaseFreeListenScope ShowFreeListenCountdown` | 提醒范围、倒计时按设置保存，是否可用另查账号权益 | `bridge/MediaFiles.cs` | `tests/grants.cjs` |
| `NeteaseAutoOfflineCache FreeSnapshotAuto FreeSnapshotLimitMb` | `NeteaseAutoOfflineCache FreeSnapshotAuto FreeSnapshotLimitMb` | 自动缓存与自动快照分开控制，独立保存快照限额 | `bridge/MediaFiles.cs` | `tests/settings-restore.cjs` |
| `SourceLocks` | `SourceLocks` | 原音源锁定按曲目标识保存，云盘原件、本地和离线曲目除外 | `bridge/Playback.cs` | `tests/quality.cjs` |
| `RecentSync` | `RecentSync` | 按平台和账号记录最近同步时间。Mac 存储 Unix 毫秒 | `bridge/Listening.cs` | `tests/ListeningChecks.cs` |
| `ShowAtLogin ResumeAtLogin` | `loginHidden resumeAtLogin` | 「登录时在后台打开」与显示主窗口的含义相反。是否恢复播放单独设置 | `app/runtime-policy.cjs` | `tests/runtime-policy.test.cjs` |
| `DeepSaver PerformanceMode` | `deepSaver profile` | 旧选项用于迁移，新设置采用极致、智能、均衡或游戏极省 | `app/runtime-policy.cjs` | `tests/runtime-policy.test.cjs` |
| `DetectFullscreenGames SwitchForGames RestoreAfterGame` | `detectFullscreen switchForGames restoreAfterGame` | 检测全屏、切换策略和退出恢复分开控制 | `app/runtime-policy.cjs` | `tests/performance.cjs` |
| `ShowResourceUsage GamePrograms` | `showResourceUsage programs` | 显示资源用量，游戏识别保存所选应用的 .app 名称并去重 | `app/runtime-policy.cjs` | `tests/settings-restore.cjs` |
| `WatchedMusicFolder BufferDirectory MusicDownloadDirectory` | `WatchedFolder BufferFolder DownloadFolder` | 分别保存监听、缓冲、下载目录，启动时恢复目录监听 | `bridge/MediaFiles.cs` | `tests/settings-restore.cjs` |
| `SongCacheLimitMb AllowDirectReads` | `SongCacheLimitMb DirectReadRetry` | 保存普通缓存限额和长期网络重试选项。「仅本次」不写入磁盘 | `bridge/MediaFiles.cs` | `tests/core.test.cjs` |
| `HiddenSidebarItems` | `hiddenNav` | 过滤重复或未知的侧栏项目，支持恢复默认 | `app/maintenance.cjs` | `tests/sync.cjs` |
| `LineLyrics SongSweepModes` | `sweep songSweep` | 全局和本曲独立选择逐字策略，纯逐行对应模式 2 | `app/player.js` | `tests/lyric-seek.cjs` |
| `PinDesktopLyrics HideLyricsInGames HideLyricsInFullscreen` | `pinCaptions hideGameCaptions hideFullCaptions` | 桌面歌词的置顶、指定游戏隐藏、全屏隐藏 | `app/runtime-policy.cjs` | `tests/captions.cjs` |
| `WindowPresentation` | `presentation` | 自动、标准窗口或系统材质，尊重系统辅助功能 | `app/runtime-policy.cjs` | `tests/performance.cjs` |
| `Quality QQQuality` | `Quality QQQuality` | 保留两端独立偏好，兼容旧 QQ 高解析音质编号，防止将 QQ 专属编号发给网易云 | `bridge/MediaSettings.cs` | `tests/settings-restore.cjs` |
| `OfflineOnly CloudSongId CloudOwnerId` | `OfflineOnly CloudSongId CloudOwnerId` | 队列恢复时保留离线标识及云盘归属，普通在线版本可单独选择 | `bridge/Playback.cs` | `tests/settings-restore.cjs` |

### macOS 实现与验证边界

- 对 QQ 公开封面和歌手图片，在图片域名连接超时或失败时通过系统网络设置请求另一个 QQ 图片域名。`covers.test` 和 `covers` 覆盖连接挂起、取消、证书错误、镜像过期与头像版本标识。
- AppKit 负责窗口、系统媒体命令和文件选择。系统材质和 Electron 合成替代 WPF 的窗口策略。后台回收针对图片、页面数据与托管堆。性能设置里的 CPU 与内存合计包含音频核心。
- 音频使用 Core Audio 和 BASS。独占测试由单独进程读取实际设备持有者，检查暂停释放、续播、切歌与不同时间间隔的开关。设备回调完成后复核输出，避免默认路由恢复时误判拔出。外接 DAC、蓝牙、AirPlay 的行为另需对应设备验证。
- 公开搜索、歌词、评论和播放可用临时配置联网抽查。歌单编辑、登录切换、特定会员档位、限时权益、异常响应与断网场景使用隔离服务或样本。平台发放权益和所有地区的曲目可用性取决于实际账号。
- 完整验证命令和可选参数见[构建说明](README.md#132-构建与回归)。`scripts/check-windows.cjs --fetch` 可用于下次比较上游变更。

## Mac 1.3.1 · 修订 16

本轮对照 [Windows 1.2.25 到 1.2.31 的 51 个文件](https://github.com/lusiyuan666/PureTune-Ultra/compare/b1f79f1f6b4ad50af1b913a179ed4ef4aad0e837...ce1bd7c66fbdafdc5ee836fea9922682f9b03e5a)。Windows 端的打包脚本、NSIS、WPF 和系统媒体接口由 Mac 自己的镜像、更新助手、Electron 与 AppKit 实现对应行为。

| Windows | Mac 对应行为 | 复核入口 |
| --- | --- | --- |
| 1.2.26 | 更新助手传递单次凭据，退出时记录进度、输出设备与实际播放状态。优先读取 GitHub 正式版签名清单，遵守限流并保留独立备用源。皮肤增加经典原版。 | upgrade-resume、update.test、skin |
| 1.2.27 | 经典背景按 160 像素输入、三轮半径 12 模糊及 512 像素输出计算，浮点调色、暗角与中性抖色。背景层共用运动轨迹，暂停时保留相位。最近播放上移。 | skin、background、cross.sh |
| 1.2.28 | NSWindow 遮挡通知、最小化与隐藏联动。保留字幕、后台计时和断点，回到前台对齐。静态且无律动、频谱时不计算 FFT。同一待播清单复用可见行。 | runtime、background、lists、long |
| 1.2.29 | 两个平台只读评论、热门和最新分页、回复、点赞数、歌曲切换、过时请求取消与本地歌曲保护。收缩封面缓存，滚动条按交互显隐，窄窗口保留播放进度空间。 | comments、cross.sh、skin |
| 1.2.30 | 游戏与后台省内存选项，收缩闲置列表和封面、检查托管堆增长。独立设置项避免重建整页。音质标记居中并保留实际播放详情。 | background、runtime、access、storage |
| 1.2.31 | 媒体中心先更新曲目，按当前曲目更新后台缩略图与 Dock，空队列清除。拖动走原生窗口路径，显示器变化合并处理。后台回收错峰重试。临时预载只接受受信任的地址，超时和 I/O 失败回退流式播放。更新说明随时关闭，无群链接。 | background、cross.sh、quit、updates、update-rollback |

后台预载采用 macOS 文件描述符语义。解码器打开文件后立即移除目录项，解码结束或取消后系统释放最后的引用。预取前预留交叉淡化时长。播放时避免强制压缩托管堆，独占输出期间不执行深度回收。

## 1.3.0 本机候选版与 Windows 基线

Windows 对照分支为 [PureTune-Ultra](https://github.com/lusiyuan666/PureTune-Ultra/tree/PureTune-Ultra)，本次复核提交为 [b1f79f1](https://github.com/lusiyuan666/PureTune-Ultra/commit/b1f79f1f6b4ad50af1b913a179ed4ef4aad0e837)。Mac 的后续版本号独立递增。以 `WINDOWS_REPO=/本机/Windows仓库 node scripts/check-windows.cjs --fetch` 核对提交，移除 `--fetch` 则只读已有远端跟踪分支。脚本列出差异及建议回归范围，功能验收仍需核对实现。

| Mac 修订 | 本机新增或调整 | 可重复检查 |
| --- | --- | --- |
| 10 | 分场景刷新、核心重启恢复、全屏与封面缓存 | runtime、recovery、window-state、endurance |
| 11 | 三种动效、间奏、显式角色与背景 | expressive、lyrics、long、immersive |
| 12 | 输出路径、设备偏好、独占与采样率 | output、core.test |
| 13 | 菜单栏和独立迷你播放器、⌘K、设置搜索 | mini、quick |
| 14 | 定时、A-B、交叉淡化、均衡器、分轨、另存标签 | tools、crossfade、album-fade、dsp、tone、cue、tags |
| 15 | 智能曲库、歌单布局、辅助功能、缓存、偏好备份与增量升级 | smart、headers、lists、cross、access、storage、patch、updates、update-rollback |

[逐项说明](ROADMAP.md) 记录了仍需实际设备、证书和图形桌面才能完成的验证。

## 1.2.18 至 1.2.25

此版本对照 [Windows 1.2.17 至 1.2.25](https://github.com/lusiyuan666/PureTune-Ultra/compare/411a368...b1f79f1) 的变更。Mac 保留修订 8 的歌单和专辑封面比例，继续使用 Core Audio、钥匙串与独立更新助手。

| Windows | Mac 对应功能与取舍 | 验证入口 |
| --- | --- | --- |
| 1.2.18 | 界面、歌词、桌面歌词字体与跨屏重排，思源黑体及 TTF、OTF、TTC。恢复官方歌单顺序仅改本机。 | skin.cjs、cross.sh |
| 1.2.19 | 网络错误时回退至同仓库的签名清单。仅在存在更高版本时容忍测试通道离线。应用包与用户数据目录分离，替换失败回退原包。 | update.test.cjs、updates.cjs、update-rollback.cjs |
| 1.2.20 | 主页播放栏热区、右键歌手、音量卡片、歌词页横向音量和独占状态。主页背景、玻璃、壁纸与搭配库。 | skin.cjs、pages.cjs |
| 1.2.21 至 1.2.23 | 独立歌词背景和高亮色，四种效果，上一行保色淡出与经典恢复。取色和高精度模糊在核心后台计算，固定抖动。 | lyrics.cjs、long.cjs、ListeningChecks.cs |
| 1.2.24 | 本机及双平台最近播放、音质徽标与实际档位、加号菜单、列表像素对齐。 | skin.cjs、lists.cjs、ListeningChecks.cs |
| 1.2.25 | 复用 Windows 的实际播放时钟和两平台上报协议。QQ 最近播放写入与收听时长分别校验。Mac 新增开关默认关闭，须由用户选择同步的平台。 | cross.sh 的隔离请求与回执测试 |

## 前次版本基线

从 [Windows 1.2.15 到 1.2.17 的提交](https://github.com/lusiyuan666/PureTune-Ultra/compare/d84d16a...411a368) 逐项核对。功能代码基于 [906a459](https://github.com/lusiyuan666/PureTune-Ultra/tree/906a45915f3f459072b884ce211e7ce2086cfbf0)，411a368 更新了 Windows 稳定清单。Mac 保留独立的签名清单、安装包和升级助手。

## 1.2.16 与 1.2.17

| 界面与 Windows 行为 | Mac 对应行为 | 核对方法 |
| --- | --- | --- |
| 播放页换行与跟随 | 当前句中心在歌词区高度的 43%。逐行延迟最多 22 毫秒，最多叠加五行。每次动画按相邻句间隔和行高调整，连续切句承接当前位置，远距离跳转限制位移。浏览结束 3.5 秒后跟随 | 对照 LyricFollowMotion 和窗口代码。用独立的双语时间轴核对实际布局、动画曲线、延迟、中断、倒退、跳转与长按 |
| 逐字演唱 | QRC、YRC 有逐字时间时使用真实时轴。未唱部分以约 47% 亮度显示，边缘渐变推进。字词稍后抬升，唱完缓慢回落。当前句放大，远处歌词逐渐虚化。响应「减少动态效果」 | 对照 KaraokeText、LyricWordClock，检查逐字进度、位移和时钟抖动。长歌词只挂载视口附近的行 |
| 歌词匹配 | 两个在线音源和本地文件都支持手动换词。可恢复原版或重跑自动匹配 | 隔离窗口检查选择、进度和恢复。在线查询校验双平台结果 |
| 音频输出 | 用 Core Audio 设备标识保存选择，共享和独占都可选择。指定输出消失时暂停并提示，续播跟随系统默认 | 静音播放切换设备并检查进度。独占权由系统接口单独读取。设备热拔插需按硬件复核 |
| 本地歌曲入单 | 支持自建歌单、多选、筛选、拖放、排序和移除，仅在本机保存引用 | 用测试文件、模拟平台和隔离账号核对批量操作与写入边界 |
| 歌单备份 | 包含只有本机排序的歌单。选择文件后先预览，确认时复核账号和目标。仅补缺、去重，保留已有本地引用，跳过无法还原的路径 | 复用 Windows 的数据与测试用例，增加 Mac 文件替换失败、取消、重复导入及账号切换验证 |
| 窗口、文字与安装 | 任务切换使用 macOS 原生窗口预览，播放控制放在 Dock 和系统媒体控件。小字和开合动画由 Chromium 按屏幕像素比绘制，无 WPF 位图缓存。升级校验 Mac 独立签名、版本和摘要 | 保留原生窗口和系统缩放。跨显示器及低分辨率外屏的观感需在对应硬件上确认 |

## 1.2.15 新增与调整

| 入口 | Mac 上的操作 | 验证范围 |
| --- | --- | --- |
| 添加到歌单 | 在同一窗口切换网易云音乐和 QQ 音乐。混选时优先显示当前歌单所属平台，跨平台歌曲仅在本机保存。列表可按来源筛选 | 隔离窗口切换 80 次，检查尺寸、位置、慢请求、默认目标和多选。模拟服务验证账号隔离、去重和并发 |
| 排序和备份 | 拖动调整位置。在「设置 → 播放设置」恢复当前歌单的平台顺序，或导出跨平台歌曲资料及位置。QQ 歌单和「我喜欢的音乐」的排序保存在本机 | 检查网易云普通自建歌单仅发送原平台 ID，回读不符时报告失败。模拟移动、恢复、导出与账号切换，未改动真实云端歌单 |
| 搜索结果 | 搜索一次后可切换两个平台。切换结果保留侧栏的账号和音源 | 匿名在线查询两平台。模拟延迟、切回旧结果与独立缓存 |
| 智能音源补全 | 原曲不可用时从另一平台尝试匹配，要求曲名、歌手、版本与时长相符。可在播放设置中关闭 | 检查版本差异、匹配、偏好保存及清空队列时丢弃过期请求。实际可播放范围由平台授权决定 |
| QQ 音乐副歌 | 将鼠标放在标记上查看依据，点击跳转。先匹配同一录音，再尝试重复歌词估算 | 在线抽查 5 首有标记的歌曲。模拟点击定位、清空标记。估算可能有误差 |
| 外观和侧栏 | 黑底和白底流光可分别选择。原「暖纸素白」迁移到白底流光。本地音乐位于我喜欢的音乐上方 | 隔离配置切换两种外观，检查主题和列表高度 |
| 登录和网络 | 区分登录失效与歌曲权限，限制重复探测，改进本机代理环境的播放 | 模拟会话失效、权限和代理地址选择，未穷举第三方代理 |

## 逐页对照

下表汇总历次 Mac 实机检查与本轮回归。Windows 以代码和交互规则为对照，未对两台设备做逐帧录像比较。

| 页面或入口 | 对照和改动 | 验证范围 |
| --- | --- | --- |
| 主页 | 每日推荐或新歌横幅、播放与单曲入口、推荐与精选、换一批、排行、新歌速递。点击横幅空白可打开歌曲列表 | 两个平台匿名在线打开主页和横幅，播放后取色。登录态的每日推荐由自检读取 |
| 侧栏与返回 | 折叠搜索、紧凑歌单封面、选中动画、恢复筛选与滚动位置。增加 ⌘[ 和 ⌘]、鼠标前进后退 | 自动切换侧栏和前进后退。带侧键鼠标、私人歌单折叠只做代码检查 |
| 搜索 | 输入联想、方向键、回车、歌曲与歌手入口。请求带版本判断 | 网易云音乐和 QQ 音乐均检查联想、提交和歌手跳转。平台返回种类有差异 |
| 歌手与专辑 | 歌手简介、热门曲目、代表专辑、全部专辑、多歌手跳转，网易云专辑收藏入口 | 两个平台均进入歌手、简介与专辑。未写入真实关注或收藏 |
| 账号和资料库 | 平台切换、个人歌单、每日推荐、我喜欢、云盘、收藏专辑、听歌排行、网易云周榜、歌曲漫游 | 未登录入口和平台切换有界面测试。登录自检查账号、歌单、歌单曲目、每日推荐、歌词与静音解码。含好友数据的统计、云盘、漫游结果未逐条人工比对 |
| 推荐歌单 | 网易云可匿名打开。QQ 曲目明细要求账号时，页面提供扫码入口 | 在线检查网易云曲目及 QQ 未登录提示。已登录时另查个人歌单明细 |
| 本地曲库 | 文件与文件夹、歌曲/专辑/歌手、筛选、去重、喜欢、移出不删文件 | 临时目录、中文与特殊字符、独立配置和真实解码。未遍历用户私人曲库 |
| 歌曲列表 | 56 像素固定行高、多歌手展开、随机播放、Shift 范围选择、多选加入队列、定位当前、右键菜单 | 用合成的大歌单检查滚动、长名字、筛选、定位和窗口缩放，用本地音频检查多选和播放。云端移动、增删、调序使用模拟服务验证 |
| 播放队列 | 侧栏完整列表、最近播放、右侧抽屉、歌词页嵌入队列、下一首、插歌、删除、清空 | 覆盖播放顺序、切歌、预取、拖动对应的核心调序操作、冷启动恢复。保留最近 100 首去重记录 |
| 迷你播放条 | 音量、静音、进度、音质、独占状态、可用时显示副歌标记 | 检查本地及在线播放。会员等级、付费音质、特定曲目是否有副歌数据依平台而定 |
| 封面和背景 | 共用 `ColorExtractor` 与 `LiquidGlassService`，从当前封面生成主色、副色、强调色和背景。350 毫秒表面交叉淡入，460 毫秒颜色变化 | 两种高反差封面、缺图、快速切换、两平台在线封面、浅色和深色。默认跟随封面和系统外观，另保留 Windows 六个配色选项 |
| 沉浸歌词 | 可见行绘制、逐字进度、景深、翻译和音译、校时、拖动与滚动浏览、跳转、滚动结束后回到当前行 | QRC/YRC 核心检查、LRC 快速换行压力测试、滚动回中与定位。低频网络故障及所有语言的换行未穷举 |
| 动画与全屏 | 保留主界面与歌词层完成交叉淡化。过渡中再次操作可反向。封面纯享、频谱与律动，静置 3.5 秒后隐藏控制和专辑名。封面、标题、歌手用 600 毫秒共同下移 44 像素，唤醒用 320 毫秒复位 | 快速开合、原窗口和原生全屏间返回、纯享封面、闲置与唤醒、歌词内队列。系统减少动态效果时缩短或关闭部分动画 |
| 桌面歌词 | 独立置顶窗口、沉浸或经典双行、字号与透明度、鼠标穿透、位置记忆、最小化联动 | 检查开关、歌词内容与穿透控制，未穷举多屏和空间组合 |
| 版本与更新 | 设置顶部和应用菜单入口、稳定版和测试版、自动检查、跳过和稍后提醒、同窗口一键升级、暂停续传 | 检查切换时控件的位置、签名和内容校验。用 1.2.13 的隔离副本验证升级，另测启动失败回滚 |
| 设置与系统 | 设计师配色、玻璃、动效、淡出、歌词时序、显示器刷新率、缓存、快捷键、更新内容和数据目录 | 对多项设置实际切换。登录启动、实体媒体键、快捷键冲突和清理用户缓存未在个人配置执行 |
| 音频输出 | Core Audio AUHAL，播放中原地申请独占。跟踪被独占的物理设备，暂停淡出后释放，恢复时重新申请 | 严格测试用另一进程读回原设备的 `kAudioDevicePropertyHogMode`，比对核心进程，重复三轮。播放条、队列、歌词页与设置都有界面测试 |

## 平台差异

- 保留 macOS 窗口按钮、菜单栏、Dock、Finder 和原生全屏。Win32 窗口代码、WASAPI、Windows 工作集清理没有直接移植。更新使用独立的 Mac 发布源和原生应用替换助手。资源面板显示 Electron 与音频核心的用量。网络诊断分别检查两站点，代理异常时只读直连重试可选择仅本次或持续开启。网页、封面、歌词和离线音频可分别管理。
- 不要求手工粘贴 Cookie。扫码后由 macOS 钥匙串保护本机登录密钥。本地歌词自动在线匹配默认关闭，可自行启用。
- 设备独占与采样率是两件事。独占使用设备当前采样率，需要时由 BASSmix 重采样。不同蓝牙、AirPlay、虚拟或外接设备的独占能力需由 Core Audio 实际授予。未验证外接 DAC 和拔插。
- 开发与验证命令见 [README](README.md)。`tests/immersive.cjs`、`tests/lists.cjs`、`tests/smoke.cjs`、`tests/pages.cjs` 和 `tests/long.cjs` 使用隔离的临时配置。长歌词测试统计约 4.8 秒内的动画回调间隔，用于同机回归比较，不能推算所有屏幕的实际呈现帧率。
