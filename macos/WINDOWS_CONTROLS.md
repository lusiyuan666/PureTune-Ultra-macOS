# Windows 新增窗口操作对照

Windows [1.2.31 至 1.2.54](https://github.com/lusiyuan666/PureTune-Ultra/compare/ce1bd7c66fbdafdc5ee836fea9922682f9b03e5a...3a90c508419c39bd85d5256dab5c0395162f7b1b) 的 XAML 增加 62 个具名事件处理程序。表中按操作合并，保留 Windows 原名称以便回查。`QqListenWindow` 是上游沿用的名称，1.2.54 只用于网易云。既有入口的行为变化、服务、打包和平台差异见[功能对照](PARITY.md)。

使用本地 Windows Git 仓库，运行 `WINDOWS_REPO=/path/to/PureTune-Ultra node scripts/check-windows.cjs --audit` 核对两次提交中的新增名称、重复项和对应文件。检查仅覆盖直接绑定到 XAML 事件的名称。运行时动态注册的回调、既有事件的实现和界面效果需要结合回归脚本及实机检查。

| Windows 窗口 | 新增处理程序 | Mac 入口和操作 | 源码与回归 |
| --- | --- | --- | --- |
| `DesktopLyricsWindow` | `PinButton_Click` | 从桌面歌词控制条置顶或取消置顶，与设置同步。悬浮条还能切歌、切换样式、调字号和透明度、切换翻译、穿透鼠标或返回主窗口。 | `app/caption.cjs` `app/main.cjs` `tests/captions.cjs` |
| `MainWindow` | `NavDevice_Click DeviceChanged DeviceAction_Click` | 侧栏选本机歌单，切换、创建、重命名、删除、导出、预览与合并备份。 | `app/collections.js` `bridge/DeviceLists.cs` `tests/sync.cjs` |
| `MainWindow` | `DeviceDest_Click RemoveDevice_Click` | 从歌曲或多选菜单添加到本机歌单，移出单曲保留原文件。 | `app/ui.js` `app/collections.js` `tests/cross.cjs` |
| `MainWindow` | `LibraryMenu_Click ManualCover_Click ReplaceLocal_Click` | 本地曲库筛选、监听、重新定位、批量替换路径及本地封面。使用系统文件选择器。 | `app/library-files.cjs` `bridge/LibraryTools.cs` `tests/core.test.cjs` `tests/sync.cjs` |
| `MainWindow` | `LoadNextCloud_Click` | 音乐云盘滚动加载或手动翻页。切换用户会丢弃过时响应。 | `app/ui.js` `bridge/Cloud.cs` `tests/cloud-ui.cjs` |
| `MainWindow` | `RowArtists_Loaded RowArtists_Changed MiniCreditsSlot_SizeChanged` | 行高固定，长歌手名单只占用所在列，播放条根据可用宽度排列和省略。 | `app/sync.css` `app/player.js` `tests/lists.cjs` `tests/quality.cjs` |
| `MainWindow` | `SurfacePressed` | 拖过封面、列表、歌词或待播条目时，核对按下位置和目标再响应。 | `app/ui.js` `tests/lyric-seek.cjs` `tests/cross.cjs` |
| `MainWindow` | `SweepButton_Click SongSweep_Click` | 歌词页可单曲覆盖全局逐字策略，也可恢复跟随全局。 | `app/player.js` `tests/lyric-seek.cjs` |
| `MainWindow` | `MatchQuery_TextChanged` | 修改关键词时清理旧结果、取消请求，回车或点搜索重新查询。 | `app/ui.js` `bridge/Catalog.cs` `tests/lyrics.cjs` `tests/MacPlaylistChecks.cs` |
| `MainWindow` | `QualityHelp_Changed RecordingLock_Click` | 音质菜单按悬停和键盘焦点给出档位提示，开关仅原音源。 | `app/quality.js` `bridge/Playback.cs` `tests/quality.cjs` |
| `MainWindow` | `ResumeLogin_Click ResetSidebarChoices_Click` | 登录启动和自动续播分别设置，侧栏入口可一键重置。 | `app/performance.js` `app/collections.js` `tests/performance.cjs` `tests/sync.cjs` |
| `MainWindow` | `ChooseProfile PerformanceOption_Click PresentationMode_Changed` | 四档性能模式，自动识别全屏，按屏幕和系统能力选择材质。 | `app/runtime-policy.cjs` `app/performance.js` `tests/runtime-policy.test.cjs` |
| `MainWindow` | `AddGame_Click RemoveGame_Click DesktopPreference_Click` | 选择 Mac 应用识别游戏，分别控制置顶、全屏和游戏时显示桌面歌词。 | `app/main.cjs` `bridge/NowPlaying.m` `tests/performance.cjs` |
| `MainWindow` | `NetworkTest_Click AllowDirect_Click DirectOnce_Click` | 手动检查两个站点。代理失败时允许只读重试，可选择仅本次运行。 | `app/media-ui.js` `bridge/NetworkCheck.cs` `tests/online.cjs` `tests/core.test.cjs` |
| `MainWindow` | `Diagnostics_Click BufferFolder_Click` | 设置中查看用量、更新来源和失败阶段，可选下一首预缓冲目录。 | `app/performance.js` `app/library-files.cjs` `tests/performance.cjs` `tests/update.test.cjs` |
| `MainWindow` | `SaveSong_Click SongFolder_Click OpenSongFolder_Click` | 单曲菜单下载或缓存，设置中选取或打开下载目录。核对平台独立权限。 | `app/media-ui.js` `bridge/MediaFiles.cs` `tests/services/SongFileChecks.cs` |
| `MainWindow` | `CacheAll_Click CancelSongTransfer_Click ClearSongCache_Click SongCacheLimit_Click` | 单击缓存当前列表和待播清单，取消任务保留已完成文件。设置缓存容量或清理。 | `app/media-ui.js` `bridge/FreeListening.cs` `tests/grants.cjs` `tests/sync.cjs` |
| `MainWindow` | `ShowOfflineList_Click PlayOffline_Click` | 侧栏和设置均可打开离线歌曲，可从任意一首开始播放，按账号隔离。 | `app/ui.js` `bridge/MediaFiles.cs` `tests/core.test.cjs` `tests/cross.sh` |
| `MainWindow` | `FreeListenSetting_Click FreeListenCountdown_Click AutoCache_Click` | 网易云非会员可选提醒范围、倒计时和普通缓存。权益不明确时不提示。 | `app/media-ui.js` `bridge/MediaFiles.cs` `tests/grants.cjs` |
| `MainWindow` | `FreeSnapshotAuto_Click FreeSnapshotClear_Click FreeSnapshotStart_Click` | 独立的快照开关、容量和清理，支持手动检查可缓存曲目。 | `bridge/FreeListening.cs` `tests/services/FreeSnapshotChecks.cs` `tests/sync.cjs` |
| `MainWindow` | `FreeListenRetry_Click FreeListenDismiss_Click QqAccess_Click` | 提醒可复查或收起。歌曲和音质菜单中按住 Shift 点按耳机按钮，可比较同一首歌的两次检查。 | `app/media-ui.js` `app/quality.js` `tests/recording.cjs` `tests/grants.cjs` |
| `QqListenWindow` | `LoadedWindow ActivatedWindow DeactivatedWindow AgainClick ArmClick` | 打开并初检，手动复查。对试听、短音频和未获授权的结果可设定一次切回复查或 60 秒复查。 | `app/listen-details.js` `bridge/ListenDetails.cs` `tests/recording.cjs` `tests/MacPlaylistChecks.cs` |
| `QqListenWindow` | `CopyClick PhoneClick PlayClick` | 复制脱敏报告、显示官方歌曲页二维码。播放时核对当前账号和临时地址，保留首选音质。 | `bridge/ListenDetails.cs` `app/main.cjs` `tests/MacPlaylistChecks.cs` |
| `QqListenWindow` | `DragTitle KeyDownWindow CloseClick ClosedWindow` | 非模态面板可拖动标题，按 Esc 或点关闭取消检查，过时响应无法重新打开。 | `app/listen-details.js` `tests/recording.cjs` |
