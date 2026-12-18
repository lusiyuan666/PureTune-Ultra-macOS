# PureTune Ultra for macOS

这是 [PureTune Ultra for macOS](https://github.com/lusiyuan666/PureTune-Ultra-macOS) 的应用目录。感谢 [@i-han9](https://github.com/i-han9) 开源 [PureTune](https://github.com/i-han9/PureTune)。原作、Ultra 与社区贡献者的署名和许可说明见[仓库首页](../README.md)。

本地候选版为 1.3.1（Mac 修订 16），Windows 对照基线为 1.2.31。歌单、在线专辑和本地专辑详情页使用自适应封面与右侧标题栏。逐页对照、测试方法和平台差异记录在[功能对照](PARITY.md)。

## 安装与使用

构建目标为 macOS 13 或更新版本、Apple 芯片。将磁盘映像中的 PureTune Ultra 拖入「应用程序」。应用内含 Electron、.NET 和音频库，使用时无需另装开发环境。当前安装包使用临时签名，未做 Apple Developer ID 签名和公证。其他 Mac 的系统安全策略可能阻止启动。

- 左下角切换网易云音乐和 QQ 音乐。点头像进入账号页，扫码后可查看「每日推荐」、云端歌单、收藏专辑和听歌排行。未登录时主页优先展示平台新歌。会员音质和在线曲目能否播放取决于服务端、地区和账号权限。
- 「本地音乐」支持多文件、递归文件夹或直接拖放。移出曲库和清空曲库均保留原文件。本地红心单独保存。支持同名 LRC，匹配在线歌词时会将歌名与歌手发送给音乐平台，自动匹配默认关闭。
- 主页默认跟随正在播放的封面和系统外观。在「设置 → 设计师配色」可选白底或黑底的「流光沉浸」。「玻璃效果强度」控制背景表面的显示强度。无封面时使用默认底色。
- 点击底部封面、歌名、歌手、时间或空白进入沉浸歌词。右键歌手可查看主页，扬声器按钮展开竖向音量条，右键可静音。音质徽标显示所选档位，悬停查看实际播放档位。收起歌词时保留主页和当前歌词，反向切换会从当前透明度继续。仅在歌词页进入全屏时，收起歌词会恢复窗口大小。点击歌词可跳转，滚动浏览后自动回到当前句。译文、音译独立切换，本曲与全局歌词校时步长均为 0.1 秒。逐字信息来自 QRC 或 YRC，缺少逐字时间的歌曲可按行估算。
- 在歌词页点大封面进入纯享模式，再点一次返回。静置 3.5 秒后，播放控制和专辑名淡出，封面、歌名与歌手一起下移 44 像素。移动鼠标即可恢复。可在设置中分别关闭歌词页与纯享封面页的自动隐藏。桌面歌词支持沉浸或经典双行、鼠标穿透和最小化自动显示。
- 侧栏可看当前播放列表和最近播放的 100 首不同歌曲。多选时可用 Shift 连选，⌘A 选中筛选结果。待播清单可以插歌、拖动、移除和指定下一首。歌单编辑会影响真实账号。网易云普通自建歌单在未筛选时可调序，保存前核对原顺序，保存后重新读取。跨歌单移动先确认目标已添加，再移除源歌曲。
- 点「匹配歌词」可搜索两个音源。在线曲目可恢复原版，本地音乐可重新自动匹配。手动搜索时会将查询内容发送给所选音乐平台。
- 本地音乐可加入自建歌单。通过「本机歌单备份与恢复」导出跨平台资料与排序或预览 JSON 再确认恢复。文件路径仅保存在本机。旧备份中漏掉的排序需从保留记录的设备重新导出。
- 设置中的音频设备选择同时适用于共享和独占。设备断开会暂停并提示，续播时回到系统默认。默认共享输出。在播放条、待播清单、歌词页或设置启用独占。只有 Core Audio 授予当前进程设备独占权才会显示「独占 · 开」。暂停淡出后释放设备，显示「待机」，恢复播放时重新申请。申请失败会显示提示并尽量保留共享播放。音频跟随设备当前采样率，必要时重采样。可悬停在「独占」查看音源与输出采样率。
- 关闭窗口后保留播放，可从 Dock 或菜单栏返回。⌘Q 完全退出。登录时后台启动默认关闭。

| 快捷键 | 操作 |
| --- | --- |
| ⌘O、⇧⌘O | 添加音乐文件、添加文件夹 |
| ⌘F、⌘, | 搜索、设置 |
| ⌘[、⌘] | 页面后退、前进 |
| 空格、⌘P | 播放或暂停 |
| ←、→ | 后退或前进 5 秒 |
| ⌘←、⌘→ | 上一首、下一首 |
| ⌘↑、⌘↓ | 调高、调低音量 |
| ⌘L、⇧⌘L、⇧⌘D | 待播、沉浸歌词、桌面歌词 |
| F11、⌃⌘F、Esc | 切换全屏、切换系统全屏、逐层退出 |

- 右上角的衣服图标打开「外观与个性化」。主页、歌词页、玻璃效果和字体可分别调整。「我的搭配」可保存、试用、更新、删除和导入导出 Windows 版 JSON。壁纸和字体文件留在本机。内置思源黑体的许可见 [OFL](app/fonts/LICENSE.txt)。
- 最近播放可查看两个平台的云端记录。在「设置 → 播放设置」分别开启同步，首次默认关闭。使用对应平台音源听满 15 秒才会上报。拖动、暂停和本地音乐不计入平台收听时长。

## 工程结构

- `app/main.cjs` 管理窗口、菜单、Dock、Finder、文件选择器、登录启动项、钥匙串及进程生命周期。渲染器使用沙盒、上下文隔离和有限的 preload 接口，按歌曲标识访问本地封面。
- `app/ui.js`、`app/player.js` 和 CSS 实现桌面交互。`app/lyric-viewport.js` 管理可见歌词行及测量高度，`app/lyric-motion.js` 计算逐字进度、抬升和换行节奏，`app/artwork.cjs` 和 `app/ambient.js` 调用与 Windows 共用的取色和氛围表面算法。图标采用 Lucide 和原仓库音源资源。
- `bridge/PureTuneCore.csproj` 直接编译原仓库中的音源、曲库、歌词、队列和 BASS 混音服务。macOS 适配通过 `PURETUNE_MAC` 与 Windows 输出隔离。播放器通过标准输入输出传递逐行 JSON，不开放控制端口。
- `bridge/Output.c` 使用 Core Audio HAL Output Audio Unit 拉取浮点混音数据。`bridge/BassOutput.cs` 负责设备切换、占用与释放。`bridge/NowPlaying.m` 对接 macOS 媒体中心和播放命令。
- 应用数据位于 `~/Library/Application Support/PureTune Ultra`。登录票据使用 AES-GCM 加密，随机密钥由 Electron safeStorage 保护。不要分享此目录。遇到代理返回的 198.18.0.0/15 合成 DNS 地址时，仅对允许的网易云音频 CDN 主机名向 AliDNS 查询公网地址，保留地址检查。该查询不包含歌曲地址、账号或票据。

## 从源码构建

在 Apple 芯片 Mac 上准备 Command Line Tools、.NET 10 SDK、Node.js 24、pnpm 11 与 Python 3。首次构建需要联网。构建脚本按哈希核对 Electron 45.7.0、Node-API 头文件、BASS、BASSmix 和 BASSFLAC。上游若替换了同名压缩包，请核对版本和来源后再更新哈希。

```bash
git clone https://github.com/lusiyuan666/PureTune-Ultra-macOS.git
cd PureTune-Ultra-macOS/macos
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
```

产物为 `artifacts/PureTune Ultra.app` 和 `artifacts/PureTune-Ultra-1.3.1-macOS-arm64.dmg`。开发运行可执行 `pnpm start`。开发与正式应用默认使用相同数据目录，建议回归测试使用下方独立配置。

## 更新应用

首次从 1.2.12 或更早版本升级时，请手动安装一次最新 DMG。之后在「设置 → 版本与更新」或菜单栏「PureTune Ultra → 检查更新…」中查看更新说明并一键升级。下载可暂停和继续。安装会退出并重新打开播放器，请先完成手头操作。请从可写的本地「应用程序」目录运行。无法替换时可点「手动下载」。

默认选择稳定版。启用自动检查时，启动 3 秒后会向本仓库查询更新，每个通道在 24 小时内最多自动检查一次，手动检查不受此限制。检查只读取公开版本信息，不上传账号、歌曲、歌单或播放记录。测试版通道也会接收较新的稳定版。切换通道不会降级。「稍后提醒」延后一天，「跳过此版本」只对该通道的自动提醒生效。只有点击升级才会下载安装包。

## 维护者发布更新

安装包版本、变更说明和签名清单必须一致。客户端只信任内置 Ed25519 公钥，先验签，再校验 DMG 长度和 SHA-256，核对包标识、版本与代码签名完整性。在同一卷暂存并交换应用。若替换后的进程退出且没有完成启动确认，原生助手会尝试换回原版并重新打开。更新清单签名独立于 Apple Developer ID 和公证。

1. 更新 `package.json`、核心项目版本、构建号和界面版本，在根目录 `CHANGELOG.md` 顶部写入新版本说明。运行 `pnpm build` 并验证产物。
2. 在持有原签名密钥的发布 Mac 上运行下列命令。签名工具从当前用户的钥匙串读取私钥。仅在工具缺失时编译。请保管好原密钥，换用新密钥签名后，已安装的客户端会拒绝清单。

```bash
mkdir -p .build/tools
test -x .build/tools/update-key || swiftc -O scripts/update-key.swift -o .build/tools/update-key
node scripts/release-feed.cjs stable
```

3. 稳定版用 `v<版本号>` 打标签。在 GitHub Releases 附上 `artifacts/` 中的 DMG、同名 `.sha256` 和 `update-macos.json`，设为最新正式版。将签名后的 `updates/stable.json` 提交到主分支作为备用来源。
4. 发布测试版时使用 `x.y.z-beta.N` 版本和 `node scripts/release-feed.cjs beta`。将对应 DMG 和校验文件附在预发布版本中，更新主分支的 `updates/beta.json`，保持稳定版来源不变。没有独立测试版时，测试通道可指向同一稳定包。

## 回归验证

`pnpm verify:cross` 用模拟服务测试歌单归属、跨平台插入、持久化、排序回读和导出，再用隔离窗口验证慢请求、混合多选、筛选、拖动以及来源切换。需要先构建应用。`node tests/online.cjs` 匿名查询两个平台，抽测 QQ 音乐的副歌来源。两项检查都不修改个人平台数据。

```bash
pnpm test
export PURETUNE_EXE="$PWD/artifacts/PureTune Ultra.app/Contents/MacOS/PureTune Ultra"
export CORE="$PWD/artifacts/PureTune Ultra.app/Contents/Resources/core/PureTuneCore"
pnpm verify
pnpm verify:immersive
pnpm verify:headers
node tests/update-rollback.cjs
UPDATE_LIVE=1 pnpm verify:updates
LIVE=1 pnpm verify:pages
COUNT=3000 pnpm verify:lists
LINES=18000 pnpm verify:lyrics
node tests/qr.cjs
```

`UPDATE_LIVE=1 pnpm verify:updates` 使用独立配置检查已发布的两个通道。在发布机上，`pnpm verify:updates` 使用与本地签名清单对应的 DMG 和临时旧版本副本测试下载、暂停续传、应用替换与重启。发布后用 `UPDATE_PUBLIC_UPGRADE=1 pnpm verify:updates` 让临时副本直接从 GitHub 下载。设置 `UPDATE_ORIGINAL=1` 并让 `PURETUNE_EXE` 指向原版 1.2.13 时，直接使用原包的副本，不修改或重签旧程序。`node tests/update-rollback.cjs` 用两个临时应用测试启动失败后恢复旧版。

`pnpm verify:immersive` 在常规窗口、小窗口、纯享封面和原生全屏中测量下沉及复位距离，并检查队列与动画中途唤醒。

`pnpm verify:lists` 生成一首 32 位歌手的合唱和一首超长歌手名的曲目，检查行高、完整名单、滚动、定位以及缩小窗口后的显示。`pnpm preview` 在临时未登录配置中播放平台公开曲目，使用遮挡后的界面生成两张截图，保存到 `.build/previews`。

核心测试生成临时静音音频，不使用私人音乐。仅在设备空闲时用 `CHECK_HOG=1 pnpm test` 做独占测试，核对日志中的实际状态。若设备忙，测试检查回退共享后能否继续播放。窗口测试使用独立配置，截图在 `.build/screens`。可设置 `LIVE=1` 追加在线搜索断言。二维码测试只确认图像能否正常载入。

需要确认实际独占时，选择支持 Hog Mode 且可供测试的默认输出，暂时停止其他声音，再依次运行 `CHECK_HOG=1 STRICT_HOG=1 pnpm test` 与 `LIVE=1 STRICT_HOG=1 pnpm verify:pages`。前者会编译独立 Core Audio 读取程序，比对最初物理设备的持有进程。启用严格模式后，共享回退会使测试失败。测试期间系统可能将其他声音切到不同设备。

需要本人扫码验收时，退出已有实例后运行下列命令。检查项目包括账号、个人歌单、歌单曲目、每日推荐、歌词和静音解码，仅打印各项布尔结果。用 `--check-saved` 可在重启后复查两个已登录的账号。自检不会修改歌单、收藏或当前播放队列。

```bash
"/Applications/PureTune Ultra.app/Contents/MacOS/PureTune Ultra" --check-account
```

## 许可

沿用 [MIT 许可](../LICENSE) 和 [QRC 声明](../LICENSE.qrc)。BASS 系列原生库使用 Un4seen 的独立许可。本项目仅作非商业使用。安装包内的第三方声明在 `Contents/Resources/licenses`。


## Mac 1.3.1 本地候选版

- 主播放栏和沉浸歌词页都可点气泡图标打开评论。用面板右上方的按钮直接切换评论和待播清单。QQ 音乐和网易云音乐支持热门与最新分页，平台评论只读。播放本地文件时不会查询平台评论。
- 打开右上角衣服图标，在「歌词页 → 歌词背景 → 效果」选「经典原版」。选中后显示深色封面与白色高亮，切回浅色时改为封面柔焦。主页的流光、弥散和专辑背景均可调速。
- 「设置 → 性能与缓存 → 游戏与后台省内存」默认开启。主窗口完全遮挡、隐藏或最小化时，音频和桌面歌词继续运行。可关闭深度回收，窗口不可见时仍会暂停渲染。系统媒体信息和 Dock 按当前曲目更新。
- 使用 1.3.1 的更新器升级时，退出前仍在播放的歌曲可在设备未变化时自动续播。暂停、淡出、普通启动、升级回滚和输出设备变化不会触发此功能。

新增的回归入口为 `node tests/comments.cjs`、`node tests/background.cjs` 和 `node tests/upgrade-resume.cjs`。后两项请在未占用音频设备时运行。正常验收使用可交互的桌面。锁屏时可给候选版脚本传入 `TEST_OCCLUSION_FIXTURE=1`，仅在 Playwright 临时配置中替换窗口可见性输入，结果应标为模拟。该模式无法替代原生窗口遮挡验收。

## Mac 1.3.0 本地候选版

- 按 ⌘K 检索歌曲、歌手、专辑、歌单、队列或设置。选择在线平台后才会发起在线搜索。按 ⇧⌘M 打开迷你窗口，按 ⇧⌘T 打开播放工具。
- 在设置中选择经典、沉浸或轻量歌词。沉浸模式支持长音浮动、间奏呼吸和带明确角色标记的对唱。全屏与沉浸是两个独立状态。
- 在音频输出中查看源和设备采样率、独占及重采样状态。十段均衡器和音量均衡按输出选择保存，交叉淡化对所有输出生效。音量均衡会衰减持续响亮的段落。自动匹配采样率、均衡器和交叉淡化初始关闭。共享输出或音量经过调节时不承诺逐位一致。
- “本地音乐”中的 CUE 只索引同一文件夹里的音频，原始音频不会被分割。歌曲菜单中的“编辑标签”预览后另存副本。智能曲库按本机曲库、队列和最近记录筛选，统计自新版本起的播放次数。无损筛选按文件格式和可用音质标记判断。优选只影响当前展示。
- 在歌曲表头左边的省略号中调整密度和歌手、专辑列。设置中的“本机数据与诊断”管理网页、封面和歌词缓存。偏好备份包括应用内配色、快捷键组合、歌词设置、手动匹配与校时。已有手动歌词和校时优先保留。字体、壁纸、账号与音频不随偏好导出。原有歌单备份入口仍单独保留。
- “导出诊断”只在本机保存版本、系统、资源占用与音频格式等信息，无需上传。偏好和歌词备份含个人使用记录，请自行妥善保管。

### 本地构建与检查

运行 `bash scripts/candidate.sh` 完成构建、校验、只读镜像测试和回滚演练。测试均使用临时配置，执行时应避免其他程序抢占同一音频设备。使用 `CHECK_HOG=1 STRICT_HOG=1` 测试当前设备的真实独占。默认要求原生全屏，仅在桌面未激活时用 `TEST_INACTIVE_SPACE=1` 验证简易全屏回退。以 `SOAK_HOURS=8` 加测长时间后台播放。也可在构建后运行 `python3 scripts/soak.py "/Applications/PureTune Ultra.app" "/本机/新的记录目录"`，每分钟将独立副本的汇总采样写入新目录。

指定 `BASE_APP` 为旧版应用路径可生成并重建测试增量包。设置 `SIGN_LOCAL_MANIFEST=1` 使用已有钥匙串密钥签署本地清单并测试更新。该命令不写入公开更新目录。旧客户端仍下载完整镜像。支持增量的客户端只有在起始版本匹配、清单签名有效、增量文件和逐文件校验均通过时才提交候选应用，其他情况回退到完整镜像。

开发者发行另需 `DEVELOPER_ID_APPLICATION`。使用对应身份构建后，由发布人员配置 `NOTARY_PROFILE` 并单独运行 `bash scripts/notarize.sh` 提交 Apple 公证。装订后须对最终镜像重新校验、生成清单，并在干净系统检查安装。默认构建只做本地临时签名。

音频标签通过独立链接的 TagLibSharp 2.3.0 读写，详见 [TagLibSharp 声明](licenses/TagLibSharp.txt) 和 [LGPL 2.1](licenses/TagLibSharp-LGPL.txt)。

### 增量与断点专项复核

- 使用本机临时配置运行 `node tests/checkpoint.cjs`。脚本生成静音音频，在后台无缝切歌后只结束自己启动的临时核心，再读回保存的进度。与独占输出测试分开运行。
- 针对已有的原版 1.3.0，设置 `PURETUNE_EXE` 指向它的可执行文件，`UPDATE_ORIGINAL=1`、`UPDATE_DELTA_FROM=1.3.0` 和两个 `LOCAL_UPDATE_FEED`、`LOCAL_BETA_FEED` 路径后运行 `node tests/updates.cjs`。脚本在临时应用副本中只接受对应的已签名增量，检查暂停、断点续传、原子替换和健康重启。
