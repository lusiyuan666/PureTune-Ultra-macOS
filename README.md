# PureTune Ultra for macOS

面向 Apple 芯片 Mac 的桌面音乐播放器。支持网易云音乐、QQ 音乐和本地曲库，使用 Electron 构建界面，通过 Core Audio 输出音频。

**特别感谢原作者 [@i-han9](https://github.com/i-han9) 开源 [PureTune](https://github.com/i-han9/PureTune)！** 原作的音源接入、歌词解析和播放引擎为这个版本打下了基础。也感谢参与 PureTune 和 Ultra 开发的每一位贡献者。

本项目由 [@lusiyuan666](https://github.com/lusiyuan666) 独立维护，源自 [PureTune Ultra Windows 版](https://github.com/lusiyuan666/PureTune-Ultra)。本仓库只包含 Mac 客户端及其构建所需的公共源码和资源。

[安装与构建](macos/README.md) · [功能与验证范围](macos/PARITY.md) · [更新日志](CHANGELOG.md)

## 界面预览

### 主页

播放歌曲时，侧栏、主页背景和悬浮播放条会随专辑封面变色。

![PureTune Ultra macOS 主页与悬浮播放条](docs/screenshots/ultra-home.png)

### 沉浸歌词

点击封面进入歌词页。可以逐字跟唱、滚动浏览、点击歌词跳转，也可以再点大封面进入纯享模式。

![PureTune Ultra macOS 沉浸歌词播放页](docs/screenshots/ultra-lyrics.png)

两张图均为 Mac 客户端实机截图。使用独立的未登录配置，头像和昵称区域已遮挡，未载入个人歌单。画面中的推荐卡片来自平台公开内容。

## 使用

- **播放与整理**　从 Finder 拖入本地文件或文件夹，按歌曲、专辑、歌手浏览。多位歌手同排显示，点击人数展开完整名单。支持列表筛选、多选、插歌、拖动排序和定位当前歌曲。
- **歌词与外观**　支持原文、翻译、音译、逐字时间轴和单曲校时。桌面歌词可在主窗口最小化时自动显示。配色可跟随封面与系统外观。
- **音频输出**　默认共享输出，支持 Core Audio 设备独占。实际可用性取决于设备，暂停时释放独占。音频使用设备当前采样率，必要时会重采样。
- **系统集成**　支持原生全屏、Dock、菜单栏和媒体控制。按 ⌘O 导入音乐，⌘F 搜索，⌘L 打开待播，⇧⌘L 切换歌词，⌘, 打开设置。

## 从源码运行

使用 Apple 芯片 Mac、Command Line Tools、.NET 10 SDK、Node.js 24、pnpm 11 和 Python 3。首次构建需要联网。

```bash
git clone https://github.com/lusiyuan666/PureTune-Ultra-macOS.git
cd PureTune-Ultra-macOS/macos
pnpm install --frozen-lockfile --ignore-scripts
pnpm start
```

运行 `pnpm build` 生成应用和磁盘映像。目标系统为 macOS 13 及以上。当前构建使用本机临时签名，未通过 Apple Developer ID 签名和公证。

## 许可与声明

保留原作者的 [MIT 许可和第三方声明](LICENSE) 及 [QRC 声明](LICENSE.qrc)。BASS、BASSmix、BASSFLAC 遵循 Un4seen 的独立授权，本项目仅供非商业使用。音乐、歌词、专辑封面和平台标识归相关权利人所有。播放权限由音源平台和账号决定。
