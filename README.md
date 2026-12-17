# PureTune Ultra for macOS

面向 Apple 芯片 Mac 的桌面音乐播放器。支持网易云音乐、QQ 音乐和本地曲库，使用 Electron 构建界面，通过 Core Audio 输出音频。

## 下载与安装

**[下载 PureTune Ultra 1.2.25 · macOS 安装包（DMG）](https://github.com/lusiyuan666/PureTune-Ultra-macOS/releases/download/v1.2.25/PureTune-Ultra-1.2.25-macOS-arm64.dmg)**　[版本说明与校验值](https://github.com/lusiyuan666/PureTune-Ultra-macOS/releases/tag/v1.2.25) · [全部版本](https://github.com/lusiyuan666/PureTune-Ultra-macOS/releases)

适用于 **Apple 芯片（M 系列）和 macOS 13 或更新版本**。打开 DMG，将「PureTune Ultra」拖入「应用程序」。升级前请先按 ⌘Q 退出旧版。安装包已包含运行环境，无需另装开发工具。

**已安装 1.2.13 或更高版本**　打开「设置 → 版本与更新 → 检查更新」，或点菜单栏「PureTune Ultra → 检查更新…」。有新版本时，阅读更新说明后点「一键升级」，应用会下载、校验并重新打开。旧版本用户需先手动安装一次本版。

> 安装包使用本机临时签名，尚未经过 Apple Developer ID 签名和公证。macOS 可能阻止打开。请从本仓库的 Releases 下载，并核对该版本的 SHA-256。

## 项目与致谢

**特别感谢原作者 [@i-han9](https://github.com/i-han9) 开源 [PureTune](https://github.com/i-han9/PureTune)！** 原作的音源接入、歌词解析和播放引擎为这个版本打下了基础。也感谢参与 PureTune 和 Ultra 开发的每一位贡献者。

本项目由 [@lusiyuan666](https://github.com/lusiyuan666) 独立维护，源自 [PureTune Ultra Windows 版](https://github.com/lusiyuan666/PureTune-Ultra)。本仓库只包含 Mac 客户端及其构建所需的公共源码和资源。

[安装与构建](macos/README.md) · [功能与验证范围](macos/PARITY.md) · [更新日志](CHANGELOG.md)

## 界面预览

### 主页

播放歌曲时，侧栏、主页背景和悬浮播放条会随专辑封面变色。

![PureTune Ultra macOS 主页与悬浮播放条](docs/screenshots/ultra-home.png)

### 沉浸歌词

点击播放条的封面进入歌词页。静置 3.5 秒，封面、歌名和歌手会一起下沉，播放控件淡出。移动鼠标即可唤回控件。点击大封面可切换到纯享模式。

![PureTune Ultra macOS 沉浸歌词播放页](docs/screenshots/ultra-lyrics.png)

两张图均为 Mac 客户端实机截图。使用独立的未登录配置，头像和昵称区域已遮挡，未载入个人歌单。画面中的推荐卡片来自平台公开内容。

## 使用

- **外观与字体**　点右上角的衣服图标，分别设置主页和歌词页。可选本地壁纸、封面取色和玻璃效果，也可以保存或导入 Windows 版的搭配。界面、歌词支持系统字体、内置思源黑体和本地字体文件。
- **最近播放**　侧栏可查看本机最近 100 首以及两个平台的云端记录。两个收听同步开关默认关闭。在「设置 → 播放设置」分别开启后，实际使用对应平台音源听满 15 秒才会向该平台提交。暂停和拖动不计时，本地音乐不上报。
- **播放栏**　点封面、歌曲信息或时间展开歌词，右键歌手名查看歌手主页。点「＋」喜欢歌曲或添加到歌单。点扬声器调节音量，悬停音质徽标可查看实际播放档位。

- **跨平台歌单**　在歌曲旁点「添加到歌单」，选择另一个平台的自建歌单。跨平台曲目带有来源标识，可一键筛选。本地歌曲也可以单选或多选加入自建歌单，移除记录时保留原文件。
- **本机歌单备份与恢复**　在设置中导出跨平台曲目和本机排序，选择 JSON 后先核对预览，再补充当前账号已加载的自有歌单。保留已有顺序，自动去重。备份不含音频、文件路径或登录凭据，换机后本地文件需要重新添加。
- **拖动排序**　网易云普通自建歌单会同步该平台的曲目顺序。QQ 歌单和「我喜欢的音乐」的排序仅保存在本机。打开歌单后到「设置 → 播放设置 → 恢复官方歌单顺序」可按官方顺序重新排列本机记录，保留跨平台歌曲。
- **双平台搜索**　按 ⌘F 搜索，在结果页切换平台。智能音源补全默认开启，原曲不可播放时会查找另一平台上有权限播放的同一录音。在播放设置中可以关闭。QQ 副歌标记支持悬停查看时间依据和点击跳转，估算位置仅供参考。

- **播放与整理**　从 Finder 拖入本地文件或文件夹，按歌曲、专辑、歌手浏览。多位歌手同排显示，点击人数展开完整名单。支持列表筛选、多选、插歌、拖动排序和定位当前歌曲。
- **歌词与外观**　支持逐字点亮、错落换行、翻译、音译和单曲校时。点「匹配歌词」可跨平台更换歌词，音频继续播放。桌面歌词可在主窗口最小化时自动显示。配色可跟随封面与系统外观。
- **音频输出**　在设置中指定音频设备或跟随系统默认。默认共享输出，支持 Core Audio 设备独占。实际可用性取决于设备，暂停时释放独占。音频使用设备当前采样率，必要时会重采样。
- **系统集成**　支持原生全屏、Dock、菜单栏和媒体控制。按 ⌘O 导入音乐，⌘F 搜索，⌘L 打开待播，⇧⌘L 切换歌词，⌘, 打开设置。

## 从源码运行

使用 Apple 芯片 Mac、Command Line Tools、.NET 10 SDK、Node.js 24、pnpm 11 和 Python 3。首次构建需要联网。

```bash
git clone https://github.com/lusiyuan666/PureTune-Ultra-macOS.git
cd PureTune-Ultra-macOS/macos
pnpm install --frozen-lockfile --ignore-scripts
pnpm start
```

运行 `pnpm build` 生成应用和磁盘映像。目标系统为 macOS 13 及以上。

## 许可与声明

保留原作者的 [MIT 许可和第三方声明](LICENSE) 及 [QRC 声明](LICENSE.qrc)。BASS、BASSmix、BASSFLAC 遵循 Un4seen 的独立授权，本项目仅供非商业使用。音乐、歌词、专辑封面和平台标识归相关权利人所有。播放权限由音源平台和账号决定。
