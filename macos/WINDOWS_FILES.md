# Windows 1.2.54 改动文件与 Mac 1.3.2 实现

[Windows 差异](https://github.com/lusiyuan666/PureTune-Ultra/compare/ce1bd7c66fbdafdc5ee836fea9922682f9b03e5a...3a90c508419c39bd85d5256dab5c0395162f7b1b)共 160 个文件。应用目录占 103 个，其余为构建、测试、说明、截图和更新清单。功能行为见[版本对照](PARITY.md)，窗口操作见[入口对照](WINDOWS_CONTROLS.md)。

在 Mac 的 `macos` 目录执行 `WINDOWS_REPO=/path/to/PureTune-Ultra node scripts/check-windows.cjs --fetch --audit` 可逐项复核。脚本检查每个变更文件是否有唯一归属、每条列出的 Mac 源码或测试路径是否存在，并逐字节对照 18 个共用服务文件。功能仍需执行对应测试。Windows 路径按组省略目录前缀，Mac 路径相对于 `macos`。

## 共用服务

这组保留相同实现。每项的 Mac 文件都在 `../CloudLitePlayer/Services/` 下，文件名与 Windows 一致。

| Windows `CloudLitePlayer/Services/` | 用途 | 回归入口 |
| --- | --- | --- |
| `CloudLyrics.cs` `LrcParser.Netease.cs` `LrcParser.cs` `LyricSweep.cs` | 云盘歌词、署名与时间轴、逐字模式 | `tests/cross.sh` `tests/services/LyricCreditChecks.cs` |
| `FreeListenClock.cs` `FreeListenReminder.cs` `ListenProbe.cs` `NeteaseFreeSnapshot.cs` `NeteaseListenProbe.cs` | 剩余时间、提醒、原曲判定、快照资格 | `tests/services/NeteaseListeningChecks.cs` `tests/services/FreeSnapshotChecks.cs` |
| `LocalArtwork.cs` `LocalMusicMetadataReader.Streams.cs` | 本地封面与码流信息 | `tests/covers.cjs` `tests/formats.cjs` |
| `PlaybackPreparation.cs` `QqMediaCheck.cs` `ReadFallback.cs` | 开流准备、音质核验、可选只读直连重试 | `tests/services/QQQualityChecks.cs` `tests/services/EarlySeekChecks.cs` `tests/cross.sh` |
| `SongCacheBatch.cs` `SongFileStore.Catalog.cs` `SongFileStore.cs` | 批量缓存和文件目录 | `tests/services/SongFileChecks.cs` `tests/grants.cjs` |
| `TextLimits.cs` | 显示名长度 | `tests/text-limits.test.cjs` `tests/headers.cjs` |

## 音频、数据与系统服务

| Windows `CloudLitePlayer/` | Mac 实现 | 回归入口 |
| --- | --- | --- |
| `Models/MusicModels.cs` `Services/AppSettingsService.cs` | `../CloudLitePlayer/Models/MusicModels.cs` `app/runtime-policy.cjs` `bridge/MediaSettings.cs` `app/maintenance.cjs` | `tests/storage.cjs` `tests/performance.cjs` |
| `Services/AudioPlayerService.cs` `Services/BassGaplessEngine.cs` `Services/BackgroundAudioBuffer.cs` | `../CloudLitePlayer/Services/AudioPlayerService.cs` `../CloudLitePlayer/Services/BassGaplessEngine.cs` `../CloudLitePlayer/Services/BackgroundAudioBuffer.cs` `bridge/BassOutput.cs` `bridge/Output.c` | `tests/core.test.cjs` `tests/ownership.c` `tests/crossfade.cjs` `tests/album-fade.cjs` |
| `Services/NeteaseApiClient.cs` `Services/QQMusicApiClient.cs` | `../CloudLitePlayer/Services/NeteaseApiClient.cs` `../CloudLitePlayer/Services/QQMusicApiClient.cs` `bridge/MacNetwork.cs` | `tests/online.cjs` `tests/qr.cjs` `tests/cross.sh` |
| `Services/DevicePlaylistStore.cs` `Services/LocalLocations.cs` | `../CloudLitePlayer/Services/DevicePlaylistStore.cs` `../CloudLitePlayer/Services/LocalLocations.cs` `bridge/DeviceLists.cs` | `tests/sync.cjs` `tests/MacPlaylistChecks.cs` |
| `Services/FreeSnapshotStore.cs` `Services/PublicSongFile.cs` | `../CloudLitePlayer/Services/FreeSnapshotStore.cs` `../CloudLitePlayer/Services/PublicSongFile.cs` `bridge/FreeListening.cs` `bridge/MediaFiles.cs` | `tests/services/FreeSnapshotChecks.cs` `tests/services/SongFileChecks.cs` |
| `Services/LocalLyricsMatcher.cs` `Services/LocalMusicLibraryService.cs` `Services/LocalMusicMetadataReader.cs` | `../CloudLitePlayer/Services/LocalLyricsMatcher.cs` `../CloudLitePlayer/Services/LocalMusicLibraryService.cs` `../CloudLitePlayer/Services/LocalMusicMetadataReader.cs` `bridge/LibraryTools.cs` | `tests/tags.cjs` `tests/cue.cjs` `tests/core.test.cjs` |
| `Services/DisplayRenderGuard.cs` `Services/PerformancePolicy.cs` `Services/PlayerFonts.cs` | `app/runtime-policy.cjs` `app/performance.js` `app/lyrics.css` `bridge/NowPlaying.m` | `tests/runtime-policy.test.cjs` `tests/move.cjs` `tests/performance.cjs` |
| `Services/ImageCacheService.cs` `Services/LocalCacheService.cs` `Helpers/AsyncImage.cs` | `app/cover-cache.cjs` `app/cover-source.mjs` `app/artwork.cjs` `app/maintenance.cjs` `bridge/Thumbnail.c` | `tests/covers.test.cjs` `tests/covers.cjs` `tests/storage.cjs` |
| `Services/SmtcService.cs` `Services/TrayIconService.cs` | `bridge/NowPlaying.m` `app/main.cjs`，使用系统媒体中心、菜单栏和 Dock | `tests/background.cjs` `tests/mini.cjs` |
| `Services/UpdateConfig.cs` `Services/UpdateFeed.cs` | `app/update-feed.cjs` `app/update-manager.cjs` | `tests/update.test.cjs` `tests/updates.cjs` |
| `Helpers/LyricFollowMotion.cs` `Helpers/LyricItems.cs` `Helpers/LyricWordClock.cs` | `app/lyric-motion.js` `app/lyric-viewport.js` `app/player.js` `app/lyric-pages.mjs` `bridge/LyricPages.cs` | `tests/lyric-pages.test.cjs` `tests/motion.test.cjs` `tests/lyric-seek.cjs` `tests/long.cjs` |
| `Helpers/PanningScrollPresenter.cs` `Helpers/WheelScrollMotion.cs` `Helpers/PlayerCreditsPanel.cs` | `app/wheel-motion.js` `app/list-layout.js` `app/styles.css` | `tests/performance.cjs` `tests/lists.cjs` `tests/quality.cjs` |

## 窗口和交互

| Windows `CloudLitePlayer/` | Mac 实现 | 回归入口 |
| --- | --- | --- |
| `App.xaml` `App.xaml.cs` `CloudLitePlayer.csproj` | `app/main.cjs` `package.json` `bridge/PureTuneCore.csproj` | `scripts/candidate.sh` `tests/quit.cjs` |
| `DesktopLyricsWindow.xaml` `DesktopLyricsWindow.xaml.cs` | `app/caption.html` `app/caption.cjs` `app/main.cjs` | `tests/captions.cjs` `tests/pages.cjs` |
| `MainWindow.xaml` `MainWindow.xaml.cs` | `app/index.html` `app/ui.js` `app/player.js` `app/main.cjs` | `tests/smoke.cjs` `tests/window-state.test.cjs` `tests/pages.cjs` |
| `MainWindow.Appearance.cs` `MainWindow.AppearanceRenderer.cs` `MainWindow.SidebarGlass.cs` `MainWindow.Skins.cs` | `app/appearance.js` `app/skin.js` `app/ambient.js` `bridge/AlbumBackdrops.cs` | `tests/skin.cjs` `tests/headers.cjs` |
| `MainWindow.AudioSettings.cs` `MainWindow.PlayerControls.cs` `MainWindow.AutoAdvance.cs` | `app/player.js` `bridge/Playback.cs` `bridge/AudioSources.cs` `bridge/BassOutput.cs` | `tests/output.cjs` `tests/quality.cjs` `tests/core.test.cjs` |
| `MainWindow.CloudDisk.cs` `MainWindow.Listening.cs` `MainWindow.Recent.cs` | `bridge/Cloud.cs` `bridge/Listening.cs` `app/ui.js` | `tests/cloud-ui.cjs` `tests/page-cache.cjs` `tests/cross.sh` |
| `MainWindow.CreatePlaylist.cs` `MainWindow.CrossPlaylists.cs` `MainWindow.PlaylistEditing.cs` `MainWindow.RowOrdering.cs` | `bridge/Playlists.cs` `app/collections.js` `app/ui.js` | `tests/cross.cjs` `tests/CrossChecks.cs` `tests/page-cache.cjs` |
| `MainWindow.DeviceLists.cs` `MainWindow.LibraryTools.cs` `MainWindow.LocalCatalog.cs` `MainWindow.LocalMusic.cs` | `bridge/DeviceLists.cs` `bridge/Catalog.cs` `bridge/LibraryTools.cs` `app/library.js` `app/library-files.cjs` | `tests/sync.cjs` `tests/smart.cjs` `tests/headers.cjs` |
| `MainWindow.FreeListening.cs` `MainWindow.FreeSnapshots.cs` `MainWindow.QqListening.cs` | `bridge/FreeListening.cs` `bridge/ListenDetails.cs` `app/media-ui.js` | `tests/grants.cjs` `tests/recording.cjs` |
| `MainWindow.Fonts.cs` `MainWindow.LocalLyrics.cs` `MainWindow.LyricsAppearance.cs` `MainWindow.LyricsTiming.cs` | `app/lyrics.css` `app/player.js` `app/lyric-viewport.js` `bridge/Catalog.cs` | `tests/lyrics.cjs` `tests/expressive.cjs` `tests/immersive.cjs` |
| `MainWindow.GameIdle.cs` `MainWindow.Performance.cs` `MainWindow.Presentation.cs` `MainWindow.ViewWarmup.cs` | `app/main.cjs` `app/performance.js` `app/runtime-policy.cjs` `bridge/Background.cs` | `tests/runtime.cjs` `tests/move.cjs` `tests/endurance.cjs` |
| `MainWindow.ImmersiveQueue.cs` `MainWindow.MultiSelect.cs` `MainWindow.QueueEditing.cs` `MainWindow.TrackLocator.cs` | `app/player.js` `app/ui.js` `app/track-viewport.js` `bridge/Playback.cs` | `tests/lists.cjs` `tests/pages.cjs` `tests/cross.cjs` |
| `MainWindow.Network.cs` `MainWindow.ResourceOptions.cs` | `bridge/NetworkCheck.cs` `app/performance.js` `app/storage-panel.js` | `tests/online.cjs` `tests/storage.cjs` |
| `MainWindow.OfflineCache.cs` `MainWindow.SongFiles.cs` | `app/media-ui.js` `bridge/MediaFiles.cs` | `tests/grants.cjs` `tests/services/SongFileChecks.cs` |
| `Assets/QualityMarks.xaml` `MainWindow.QualityControls.cs` | `app/quality.js` `app/sync.css` `bridge/AudioSources.cs` | `tests/quality.cjs` `tests/services/QQQualityChecks.cs` |
| `Views/QqListenWindow.xaml` `Views/QqListenWindow.xaml.cs` | `app/listen-details.js` `bridge/ListenDetails.cs`，按上游最终行为仅对网易云提供原曲核对 | `tests/recording.cjs` |
| `MainWindow.Updates.cs` `Views/UpdateWindow.xaml` `Views/UpdateWindow.xaml.cs` | `app/updates.js` `app/update-manager.cjs` `app/update-install.cjs` | `tests/updates.cjs` `tests/upgrade-resume.cjs` |
| `Views/InstallerWindow.xaml` `Views/InstallerWindow.xaml.cs` | `scripts/dmg.sh` `bridge/UpdateHelper.swift`，手动拖入应用程序或使用应用内升级 | `tests/update-rollback.cjs` `tests/patch.cjs` |
| `Native/bassopus.dll` `Native/bassopus.txt` | `scripts/vendor.sh` `scripts/core.sh` `scripts/bundle.py`，使用 macOS 版动态库 | `tests/formats.cjs` |

## 构建、说明与测试资料

| Windows 仓库根目录 | 处理方式 | Mac 文件 |
| --- | --- | --- |
| `README.md` `CHANGELOG.md` `docs/1.2.32.md` `docs/FreeSnapshotCache.md` | 记录功能差异、快照策略和操作入口 | `../README.md` `../CHANGELOG.md` `PARITY.md` `WINDOWS_CONTROLS.md` |
| `docs/screenshots/preview/*.jpg` `docs/screenshots/ultra-*.jpg` `docs/screenshots/ultra-*.png` | 从匿名 Mac 客户端另行截图，隐藏账号区域 | `tests/preview.cjs` `../docs/screenshots/ultra-home.png` `../docs/screenshots/ultra-lyrics.png` |
| `build.ps1` `installer/README.md` `installer/TESTS.md` | Mac 构建、安装及回滚验证 | `scripts/package.sh` `scripts/candidate.sh` `README.md` |
| `update.json` `update.json.sig` `update-beta.json` `update-beta.json.sig` | 平台分别签名。Mac 清单按 Mac 的发行版本生成 | `scripts/release-feed.cjs` `app/update-feed.cjs` `tests/update.test.cjs` |
| `tests/Appearance/AppearanceChecks.cs` `tests/TextRendering/LargeTypeChecks.cs` | 主题、字号、桌面歌词和窄窗检查 | `tests/skin.cjs` `tests/captions.cjs` `tests/headers.cjs` |
| `tests/Background/BackgroundChecks.cs` `tests/Background/SmokeChecks.cs` `tests/Background/BackgroundChecks.targets` `tests/Background/Test-Background.ps1` `tests/Measure-Player.ps1` | 后台策略、播放和内存 | `tests/BackgroundChecks.cs` `tests/background.cjs` `tests/smoke.cjs` `scripts/soak.py` |
| `tests/BackupWindowChecks.cs` `tests/Test-Decoders.ps1` | 备份、导入和真实解码 | `tests/storage.cjs` `tests/sync.cjs` `tests/formats.cjs` |
| `tests/MotionChecks/MotionChecks.csproj` `tests/MotionChecks/Program.cs` | 逐帧和跳转 | `tests/lyrics.cjs` `tests/motion.test.cjs` `tests/lyric-seek.cjs` |
| `tests/QqListenLab/EarlySeekChecks.cs` `tests/QqListenLab/FreeListenUiChecks.cs` `tests/QqListenLab/QqLabWindowChecks.cs` `tests/QqListenLab/QqListenLab.targets` `tests/QqListenLab/Test-QqListenLab.ps1` | 加载期定位与收听面板 | `tests/services/EarlySeekChecks.cs` `tests/recording.cjs` `tests/grants.cjs` |
| `tests/QueueChecks/CrossChecks.cs` `tests/QueueChecks/LocalMusicChecks.cs` `tests/QueueChecks/Program.cs` `tests/QueueChecks/UltraChecks.cs` | 跨平台歌单、本地文件、队列 | `tests/CrossChecks.cs` `tests/MacPlaylistChecks.cs` `tests/services/UltraChecks.cs` `tests/cross.sh` |
| `tests/QueueChecks/FreeSnapshotChecks.cs` `tests/QueueChecks/LyricCreditChecks.cs` `tests/QueueChecks/SongFileChecks.cs` | 快照、歌词署名和歌曲文件 | `tests/services/FreeSnapshotChecks.cs` `tests/services/LyricCreditChecks.cs` `tests/services/SongFileChecks.cs` |
| `tests/QueueChecks/NeteaseListeningChecks.cs` `tests/QueueChecks/QQQualityChecks.cs` `tests/QueueChecks/QqListenChecks.cs` | 两平台权限与音质 | `tests/services/NeteaseListeningChecks.cs` `tests/services/QQQualityChecks.cs` `tests/ListeningChecks.cs` |
