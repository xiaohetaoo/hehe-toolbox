# 核核工具箱 (HeHe Toolbox)

> Windows 桌面效率工具箱 · 120 个工具 · 绝大多数工具本地运行

![tech](https://img.shields.io/badge/Electron-43-165DFF) ![license](https://img.shields.io/badge/License-MIT-green)

## 快速开始

```bash
npm ci                      # 按 package-lock.json 安装依赖（已配置 npmmirror 镜像）
node scripts/ensure-electron.js   # Electron 43 没有 postinstall 钩子，补下载二进制（有限重试）
npm start                   # 先编译渲染层 bundle 再启动
```

> 若提示 "Electron failed to install correctly"，优先执行
> `node scripts/ensure-electron.js`（带有限重试并会先清半成品）；
> 需要走镜像时执行
> `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ node scripts/ensure-electron.js`。
> 不要手动执行 `node node_modules/electron/install.js`（缺少重试与版本校验）。

## 功能总览（10 大模块 · 120 个工具）

> 这个数字不是手写的估计值，而是数出来的：递归扫描 `js/tools/**/*.js` 中
> `register({` 的出现次数（当前 **120**）。注意必须**递归**数：只写
> `js/tools/*.js` 会漏掉 `js/tools/media/` 下的 18 个媒体工具。
> `js/registry.js` 的 `ORDER` 表同样有 120 项，`scripts/test-tool-order.js`
> 会校验两者一致；工具源码在 `src-renderer/tools/`（TS），改完要
> `npm run build:ts` 重新编译到 `js/tools/`。增减工具时请一并更新这个数字。

| 模块 | 工具 |
|---|---|
| **系统与硬件** | 硬件信息总览（含电池健康度）、实时状态监控、进程管理、开机自启管理（注册表 Run + 启动文件夹 / 计划任务 / 自启服务的只读汇总 + 按名称的开机加速建议）、**操作记录与撤销**（Hosts、开机自启、右键菜单等改动自动留痕，可一键恢复）、右键菜单管理、Win11 经典右键一键切换、窗口管理（置顶/透明度）、**窗口布局**（把多个窗口一次摆成分屏/四宫格/层叠，可排除自身）、服务与电源计划、定时任务（关机/提醒 + 每日·循环周期任务持久化：定时提醒/自动垃圾清理）、**磁盘空间分析**（分区容量 + 大文件 TOP + 大文件夹逐层下钻，只读）、**垃圾清理**（本应用临时文件 / 浏览器缓存 / 缩略图 / 下载目录安装包 / Windows 更新缓存 / 系统日志 / WER，安装包默认不勾选）、空目录清理、系统快捷操作、**磁盘健康与寿命**（能测的测、测不到的字段明确写「本机取不到」，绝不合成健康百分比）、**系统还原点**（列出 / 创建 / 启用保护 / 删除，删除走独立高危能力） |
|  **文件处理** | 哈希校验（MD5/SHA1/SHA256/SHA512）、批量重命名、批量改后缀、文件加密解密（AES-256-GCM 认证加密，兼容旧版解密）、文件分割合并、重复文件查找、压缩解压（ZIP）、全局文件搜索（Everything 式秒搜：NTFS 索引 / es.exe / 快速扫描）、文件内容搜索（grep 式流式）、**常见格式打开检查**（PDF/Office/图片/音视频/压缩包等 12 类格式是否有可用软件，并说明超级拖拽会直接打开、提示安装、走系统默认还是只能去官网）、7z 压缩包（密码/分卷 + 不解压预览目录/大小/属性）、**文件占用解锁**（Restart Manager 查出是哪个进程占着删不掉的文件/目录）、**权限修复**（诊断缺哪条 ACL + takeown/icacls 取得所有权，需管理员）、**链接体检**（扫描目录联接/符号链接，四类结论，只清僵尸链接）、**目录搬家**（复制→完整校验→改名→建联接→验链接→保留源备份；核对后手动删除备份释放空间） |
| **文本与编码** | Base64、URL 编解码、Unicode、HTML 实体、Hex/ASCII、进制转换（BigInt）、时间戳、文本批量处理、文本统计、大小写转换、简繁转换（OpenCC）、CSV/JSON 互转、本地笔记（Markdown+全文搜索+标签分类+导出 PDF）、文本朗读（本地 TTS，可导出 WAV）、**乱码修复**（粘贴乱码按候选编码还原 + 直接分析文件的真实编码，可选目标编码做无损转码判定） |
| **网络运维** | 网络信息查询（含**网络体检与 DNS 缓存刷新**）、Ping 测试（曲线/丢包率）、路由追踪、端口占用查询（一键结束）、端口连通测试、本机端口扫描、Hosts 编辑（备份还原）、网速测试 、WiFi 密码查看、文件下载（断点续传）、**局域网设备**（ARP + ping 合并扫本网段，多网卡可选，只扫私有网段）|
| **开发调试** | JSON 格式化（树形查看 + JSON/YAML/TOML 互转 + JSONPath 测试）、正则测试、**JWT 调试器**（解析与签名校验）、颜色转换器（HEX/RGB/HSL/HSV/CMYK、WCAG、色板、色盲模拟）、屏幕取色器、屏幕坐标拾取、随机生成器、科学计算器、单位换算、HTTP 客户端、本地静态服务器、**IP / CIDR 子网计算**、**Cron 表达式解析**、二维码生成、二维码识别、**工具链**（把多个文件操作串成流水线，一键批量跑完并出报告）、**开发环境**（Python / Java / Node / MinGW 便携版一键下载，默认加入当前用户环境、可撤销；含已有版本检测与官方安装器入口） |
| **多媒体处理** | 图片批量处理（缩放/旋转/转格式/压缩）、图片水印、长截图拼接、EXIF 查看（含清除）、FFmpeg 环境（一键下载/手动导入）、音视频信息查看、音视频格式转换（H.264/H.265/MP3/GIF，批量队列+进度）、截图 OCR（tesseract 本地识别中英文）、图片压缩（智能/目标体积/指定质量，前后对比）、视频压制（H.264/H.265 预设瘦身）、**视频裁剪**（按时间截取片段，精确到帧 / 快速关键帧两种模式）、屏幕录制（全屏/框选区域、麦克风录入、**摄像头画中画（四角可选·大小可调·实时预览）**、暂停恢复分段拼接、直出 GIF、记住上次设置）、视频截帧、批量图片 OCR、音频剪辑（淡入淡出/增益）、相似图片查找（dHash）、**图片混淆**（用密钥打乱/还原像素，防随手查看；视觉混淆不是加密）、**目标体积压缩**（按 80/50/30/15% 档位或指定 MB，多轮逼近；音视频用两遍编码精确命中）、贴图置顶（Snipaste 式）、**区域截图+标注**（框选/矩形/箭头/画笔/文字/马赛克，一键复制/保存/贴图/OCR） |
| **办公文档** | PDF 合并/拆分/提取页面/旋转、**PDF 页面管理**（删除/重排/旋转/按页合并）、**PDF 提取文字**（并判断是不是扫描件）、**PDF 水印与页码**、**PDF 瘦身**（删元数据/清冗余对象/对象流压缩）、图片转 PDF、PDF 转图片、Word/Excel/PPT ↔ PDF（LibreOffice / Office COM 双引擎）、Markdown 预览、文档对比、**三栏对比**（以基准版本为中心并排看 A / B 改动）、翻译、文档预览（PDF/TXT/MD/Office） |
| **安全与密码** | 密码生成器、密码强度检测、剪贴板历史（文本+图片条目、置顶、搜索） |
| **快捷启动** | 快捷启动栏（软件/文件夹/网址）、命令收藏（CMD/PowerShell）、命令面板（Ctrl+K，搜全部工具与全局动作）、工具收藏 |
| **生活辅助** | 番茄钟/倒计时、日历与农历、便签待办、屏幕标尺 |

顶栏还常驻三个入口：**任务中心**（进行中/最近完成，带进度与取消）、**输入/结果中转站**
（拖文件、粘贴文本或图片，推荐能处理的工具，结果可暂存）和**命令面板**（Ctrl+K）。
设置页提供配置导出/导入（可加密）、剪贴板暂停与退出清空、启动耗时报告与轻量模式，
依赖安装页带环境体检（核心依赖 + PATH 重复/失效目录）和一键补齐。

**外部引擎说明**：FFmpeg（音视频相关工具）支持「FFmpeg 环境」工具一键下载（gyan.dev / BtbN 源）或手动导入 exe；OCR 使用 tesseract.js 本地引擎，语言包首次联网下载后永久离线可用；Office 互转自动检测 LibreOffice 与 Microsoft Office（COM）。设置页「依赖安装」集中检测/安装这些外部软件：核心是 FFmpeg 与 LibreOffice（装了 Microsoft Office 可替代后者），7-Zip、Bandizip、360压缩等压缩软件只影响图形界面查看压缩包，解压本身仍由内置 7za 完成。剩余规划：音视频高级编辑（滤镜/字幕）、插件系统与 CLI 模式、PDF 加密/签名。

## 架构

```
src-node/          Node 侧 TypeScript 源（已全量迁移，无手写运行时 JS）
  main.ts          Electron 主进程入口 → 编译为 main.js
  preload.ts       contextBridge 安全暴露 API → 编译为 preload.js
  lib/             主进程/渲染层共用的纯逻辑与平台封装 → lib/*.js
  ipc/             IPC 能力层（文件系统、哈希/加密、进程、网络、媒体、系统…）→ ipc/*.js
  main/            窗口/托盘/热键/生命周期编排 → main/*.js
  cli/             命令行工具 → cli/*.js
src-renderer/      渲染层 TypeScript 源（全部页面与工具）
  app.ts / ui.ts   外壳（路由/标签页/收藏/最近使用/设置）与组件库
  registry.ts      工具注册表（插件化：新增工具一行注册，自动进导航+搜索）
  tools/*.ts       按模块分组的工具实现；tools/media/ 下是 18 个媒体工具（shared.ts 必须先加载）
  auxwin/          截图/贴图等辅助窗口
  *.ts             双语、意图、快捷启动、超级拖拽、命令面板等
scripts/
  build-ts.js      TS → 运行路径转译（ts.transpileModule；UMD 双用模块见 scripts/ts-umd.json）
  build-renderer.js 合并渲染层 bundle 到 dist-renderer/ 与 index.bundled.html
  test-*.js        459 个测试脚本（458 个会跑 + 1 个静态跳过）
```

- 类型检查由 `npm run typecheck:ts`（`tsconfig.node.json` + `tsconfig.renderer.json`）负责，
  `npm run check:ts-build` 校验仓库里的编译产物与 TS 源逐字节一致 ——
  **改 `src-node/` 或 `src-renderer/` 后必须运行 `npm run build:ts`**，不要直接改生成的 `.js`。
  `npm run check:js-legacy` 是防回流棘轮（基线 0 个文件 / 0 行）。
- `dist-renderer/`（`core.min.js` / `app.min.css` / 词典等）和 `index.bundled.html` /
  `preload.bundle.js` 是提交进仓库的构建产物，由 `npm run check:bundle` 校验新鲜度。

- 配置与数据保存在 `%APPDATA%\核核工具箱\hehe-data.json`（收藏、最近使用、剪贴板历史、便签、快捷项、命令收藏），全部本地存储。
  ⚠️ 目录名是 **`核核工具箱`**（= `package.json` 的 `productName`，Electron 默认按它取 userData），
  不是 `hehe-toolbox`：后者只有 `bin\`（FFmpeg），别按它找数据。
- 所有联网功能（公网 IP、翻译、测速）仅在用户主动点击时发起。
- **踩过的平台坑都记在 [`docs/decisions/`](docs/decisions/)**：一议题一文件，
  每条包含「现象 / 实测方法 / 结论 / 影响到的代码位置」。
  源码里对应的注释末尾会写一行 `详见 docs/decisions/xxx.md`。
  改那附近的代码之前先看一眼——那些结论都是实测出来的，不是推测。
  目前 `docs/decisions/` 已收录 49 个文件（含早期 12-08 的发版决策与其后续演进），
  完整清单和一句话摘要见 [docs/README.md](docs/README.md)（由脚本生成）。

## 开发与质量

```bash
npm run test:lite  # 日常轻量反馈：只跑改动命中的 fast unit，不跑静态门禁
npm run test:quick # 提交前快速集：静态门禁 + IPC 契约 + 改动 fast unit + 启动定向测试
npm test           # 全部会跑的测试（当前 458 个脚本：412 unit + 46 ui；另 1 个 test-ctxmenu.js 静态跳过）
npm run test:fast  # 纯逻辑快速组（排除最慢的一批 unit）
npm run test:unit  # 纯 node 组（当前 412 个脚本）
npm run test:ui    # Electron / 外部命令组（当前 46 个脚本）
npm run test:full  # 完整集：全量回归 + 覆盖率 + 性能预算 + R341；默认不再附带 8 小时浸泡
npm run test:soak  # 需要发版浸泡时单独执行 8 小时；也可加 -- --soak-minutes <分钟> 自定义
npm run test:ci-env # 本地强制英文界面，模拟英文 Windows CI（14 个 UI 测试，默认 2 路并发；HEHE_CI_ENV_JOBS=1 退回串行）
npm run lint       # ESLint 静态检查（退出码 0 = 通过）
npm run typecheck  # tsc -p jsconfig.json（checkJs，不出产物，退出码 0 = 通过）
npm run typecheck:ts # TS 严格类型检查（tsconfig.node.json + tsconfig.renderer.json）
npm run check:ts-build # 校验 TS 编译产物与 src-node/、src-renderer/ 一致（改 TS 后先 npm run build:ts）
```

> `npm test` 在 `CI` 环境变量存在时会自动跳过 `test-ci-env.js`：CI runner 本身就是英文 Windows，同一批 UI 测试已经在英文下跑过，再跑一遍只是重复。本地仍会跑它；也可以随时 `npm run test:ci-env` 单独验证。

> **测试环境要求（E2E 相关）**
> 30 多个脚本要真启 Electron 验渲染层。本仓库在 `scripts/lib/electron-launch.js`
> 里记录了实测踩到的两个环境坑，以及必需的启动参数：
> 1. 部分机器上 Chromium 的进程级沙箱起不来，不加 `--no-sandbox` 时
>    `electron.exe` 会以 `0x80000003` **立即崩溃**且 stdout/stderr 全空 ——
>    测试只能报「没拿到渲染层结果」，与产品回归混在一起看不出来。
> 2. 部分安全软件会拦 **Chromium 子进程**写 `%TEMP%`（`EPERM`），而探针都要
>    把结果落盘再读。所以测试树的 `TEMP`/`TMP` 统一重定向到工作区内的
>    `.tmp-testrun-*`（`run-tests.js` 与 `scripts/lib/harness.js` 两处入口都设，
>    手跑单个脚本也生效），退出时自动删除。
>
> 断言基线 `scripts/assertions-baseline.json` 只允许往上走，改动测试后需
> `node scripts/check-assertion-count.js --write` 重拍；重拍必须在**全量跑绿**时做。

- **分道的判断标准**：脚本若 `require(electron)`、启动 electron 二进制，归 `test:ui`；
  其余归 `test:unit`（个别会调 PowerShell 的脚本仍属 unit，因为不起 Electron）。
  日常改代码跑 `npm run test:fast`（排除最慢的一批 unit）；只改某个功能域时用
  `node scripts/run-tests.js --feature <id>`（只跑该域相关测试，27 个域，`--list-features` 列全部）；
  提交前跑 `npm test`。

- **测试骨架**：所有测试脚本共用 `scripts/lib/harness.js`（`t(name, fn)` + `done()`），
  不要再在单个脚本里自己写一份 `t()`。异步用例直接传 `async` 函数，harness 会等待。
- **测试断言怎么写**：能用行为断言（跑真实现、断言返回值）就不要写源码断言。
  源码断言对字面敏感 —— 历史上 3 次 CI 中断都是「实现对了、字面变了」。
  确实必须写源码断言时，按 `scripts/lib/harness.js` 顶部注释的三点要求写清理由。

- **读源码用哪个入口**（拆文件之后这一点最容易踩）：

  | 你要验的是… | 用 |
  |---|---|
  | 某个文件里确实有这段实现 | `readSrc('路径')` |
  | 「一个逻辑单元拆成了多个文件」的整体 | `readTree('目录')`（媒体工具 → `readTree('js/tools/media')`） |
  | 「主进程里有这个 handler / 函数」 | `readMain()`（main.js + ipc/ 自动拼接） |

  **`readTree` / `readMain` 会破坏「A 出现在 B 之前」这类跨文件顺序断言** ——
  那种情况必须按明确文件读，或者改成行为断言。`scripts/test-round13-fixes.js`
  就因为从 `main.js` 改成 `readMain()` 一次性红了 11 条（`extract()` 的花括号配平
  跨过了文件边界），最后退回只读 main.js。改这类断言前先确认它依赖不依赖单文件连续性。
- **ESLint 存量问题**：`scripts/lint-baseline.md` 登记了本轮不修的既有问题（行级压制，
  不是文件级 disable）。lint 现在是 0 错误 0 警告；**它哪天变红，说明新增了问题**。
  规则集刻意只开能抓真实 bug 形态的那几条（`no-undef` / `no-unused-vars` /
  `no-shadow` / `no-dupe-keys` / `no-unreachable` / `no-async-promise-executor` /
  `eqeqeq` / `no-misleading-character-class`），没开代码风格类规则。
- 想重新生成压制清单：`node scripts/gen-lint-baseline.js`（它会先还原到压制前状态再重新压制）。
  该脚本依赖 `*.lintbak` 备份；**备份不在时它会中止且不写文件** ——
  否则会把基线文档静默重写成「0 处」（源码已是压制态，ESLint 报不出问题，而 `npm run lint` 照样返回 0）。

## 界面语言的边界（第 4 项改造）

现状是**全量双语**：界面外壳与全部工具页正文都跟随语言设置切换：

| 范围 | 中文 | English |
|---|---|---|
| 导航 / 首页 / 模块名与描述 / 设置页 / 状态栏 / 对话框与 toast | ✅ | ✅ |
| 全部 120 个工具页的名称、描述与正文 | ✅ | ✅ |

机制在 `js/tools/i18n.js`：调用点写 `TT('qr', '保存 PNG')`，**以中文原文作键**。
这个方向是刻意反过来的 ——

- 中文模式**直接返回调用点字面量、不查表**，所以「中文下零行为改动」是结构上保证的，
  不依赖表里的中文写得对不对（表里也就不存中文，少一半维护量）；
- 英文模式查表，**漏翻回退中文**。漏一条的表现是「这一条还是中文」，
  而不是空白 / `undefined` / 键名。
- 对比 `T('qr.save')` 键名方案：键名要求每个调用点再想一个名字，
  且中文原文与键名一旦漂移就会出现「文案改了、键没改」的静默错误。
  用中文原文做键，改文案时漏改表会立刻退回中文（**可见**），不会静默错。

新增一个工具的双语：在 `js/tools/i18n.js` 的 `TOOL_TEXT` 里加一个域，
调用点写 `TT('域', '中文原文')`。`scripts/test-tool-i18n.js` 会自动校验
「调用点用到的每一条原文都有英文」与「表里没有孤儿条目」，
`scripts/test-tool-i18n-e2e.js` 则在真实窗口里验证切到英文后已迁移的工具页真的变英文。

## 打包发布

```bash
npm run dist:retry       # 便携版单 exe + 免安装 zip → dist/（推荐）
npm run dist:installer:local # NSIS 安装版 → dist/hehe-toolbox-Setup-<版本>.exe
npm run build:appx       # 商店 MSIX/appx → dist/*.appx
```

- **发布形态**：
  - `hehe-toolbox-Portable-<版本>.exe` —— 单文件，双击即用；每次启动要先把 Electron 解压到临时目录，冷启动 6~16 秒。
  - `hehe-toolbox-<版本>-win-x64.zip` —— 免安装目录版，解压一次后每次启动约 1.1 秒，在意启动速度就用它。
  - `hehe-toolbox-Setup-<版本>.exe` —— NSIS 安装版，支持开始菜单与卸载，也是 electron-updater 自动更新唯一可用形态。
  - `latest.yml`（安装版自动更新元数据）与 `sbom.cdx.json`（CycloneDX 1.5 物料清单）随 Release 一起发布；
    `appx` 不进 GitHub Release，由 Release 工作流作为 artifact 保留供上传微软商店。
- 配置与数据保存在 `%APPDATA%\核核工具箱`，与开发版共享，便携版/安装版/开发版数据互通
- **不要用 `npm run dist` 直接构建**：它会往 `dist/` 写中间产物 `win-unpacked`，而本机文件观察器会长期锁住其中的 `app.asar`（EBUSY）。`dist:retry` 会把中间产物放到工作区外的暂存目录，只把最终产物拷回来。
- 重新构建需设置镜像：`ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ npm run dist:retry`

### 标准发版流程

```bash
node scripts/run-tests.js --changed  # 按改动命中的功能域跑定向测试
npm run release:preflight            # 静态门禁 + 产物/商店就绪 + 历史同步（约 1~2 分钟）
npm run release:gate -- --with-tests # 本地重门禁：preflight / 覆盖率 / 变异并行 + 完整测试 + 可复现构建
git add -A && git commit -m "..." && git push origin main
npm run release:tag                  # 等同 commit CI 全绿 → 打 annotated tag → 推送（失败回退 ssh.github.com:443）→ 等 Release 完成
```

- `release:gate` 默认（不带 `--with-tests`）并行跑 preflight / 覆盖率 / 变异，再串行跑可复现构建；
  完整 UI 回归与像素基线不与重门禁并发，避免 CPU 争抢误报。
- `release:tag --dry-run` 只检查版本、工作区与 tag 状态；`--no-wait-release` 推 tag 后立即返回。
- CI 拆成 5 个并行作业：`static`（`release:verify` 全套静态门禁 + 依赖审计 + SBOM + 版本/工具数 + Electron 冒烟）、
  `tests`（458 个全量测试 + 断言数守卫）、`coverage`（单测覆盖率门禁）、`mutation`（1,209 个安全变异体）、
  `reproducible`（两次渲染层构建逐字节一致）。同一分支新推送会取消旧运行。

## 高危功能开关

有 11 项破坏性能力**默认关闭**，需到「设置 → 高危功能」里逐项开启（开启时会二次确认）：

| 能力 | 影响 |
|---|---|
| 删除文件 | 删除重复文件、空目录、笔记、剪贴板图片等（不进回收站） |
| 垃圾清理 | 清理临时文件、浏览器缓存、缩略图、下载目录安装包与系统日志（安装包默认不勾选） |
| 清空回收站 | 永久清空，不可恢复 |
| 结束进程 | 强制结束任意进程，未保存数据会丢失 |
| 停止系统服务 | 依赖该服务的程序可能异常退出 |
| 关机 / 重启 / 休眠 | 系统电源操作（锁屏与睡眠不受限制） |
| 编辑 Hosts | 写入系统 hosts 并刷新 DNS，影响全机解析 |
| 注册表与右键菜单 | 删除开机自启项、切换 Win11 经典右键菜单 |
| 目录搬家（建链接替身） | 把目录搬到别处并在原位置建目录联接；失败时可能留下坏链接 |
| 取得所有权 / 修复权限 | 改文件所有者并授予完全控制；会放宽该路径（及其子项）的访问权限 |
| 删除系统还原点 | 删除卷影副本（还原点）；不可恢复，且会同时清掉该卷上的其它卷影副本 |

这些工具在界面上用**红色卡片**标出，与普通功能区分。主进程侧有硬门禁 —— 即使渲染层被绕过，未开启的能力也无法执行。

## 自动更新与 CI

- **检查更新**：设置页「关于」一键检查。安装版走 electron-updater（NSIS 全量升级）；便携版查询 GitHub Releases 最新版，检测到新版本后内置下载（进度显示），下载完成可点「🚀 重启并替换」自动覆盖程序文件并拉起新版（配置与数据不受影响）；也可手动打开所在目录自行替换。查询带 **ETag 条件请求 + 6 小时本地缓存**，正常使用几乎不消耗 GitHub 匿名限流配额；缓存过期且网络失败时会明确报错并提示已知最新版本。
- **升级安全**：替换前自动把旧版备份为 `.bak`，并生成 `rollback.ps1` 回滚脚本 —— 新版本若无法启动，运行脚本即可退回。替换失败会自动还原备份。升级成功后自动清理残留下载包（每次升级不再累积 90MB+）。
- **CI**：push / PR 并行跑 5 个作业 —— `static`（语法检查 + `release:verify` 静态门禁全套 + 依赖审计 + SBOM + 版本号 / 工具数守卫 + **冒烟测试**：真启动 Electron 渲染全部工具页）、`tests`（全部 458 个会跑测试 + 断言数守卫）、`coverage`（单测覆盖率门禁）、`mutation`（1,209 个安全判定变异体）、`reproducible`（可复现构建校验）；同分支新推送自动取消旧运行。推送 `v*` 标签后 Release 工作流复用同 commit 的 CI 结果（没有则兜底重跑全量测试），在 Windows 构建便携版 exe、zip、NSIS 安装版、latest.yml、SBOM 与商店 appx artifact，自动创建非草稿 Release 并从 `docs/release-notes/vX.Y.Z.md` 补正文，最后由 `scripts/verify-release.js` 反查「Release 存在 / 非 draft / exe 与 zip 非 0 字节」判定发布成败。
- 托盘右键菜单可直达常用工具：截图标注、贴剪贴板图片、记事、OCR 剪贴板图片等。

## 存储卫生

- 剪贴板历史的图片条目会**连带删除对应 PNG 文件**（清空、单条删除、超出上限淘汰时都会清理），不会再无限堆积。上限默认 200 条（设置里可调 50–1000）。
- 启动时自动清扫 24 小时前的截图临时文件与孤儿录制分段目录；并回收 `clip-img` 中已无引用的图片。
- 录制过程中途崩溃留下的分段目录，下次启动会被清理。

### 已知边界：下载中断的 `.part` 残留

下载器的临时文件名是 `<目标名>.part-<时间戳>-<随机hex>`，而清理白名单
（`lib/temp-names.js` 的 `OWN_TEMP_PATTERNS`）里对应的规则是
`^hehe-.*\.part-\d+-[0-9a-f]+$` —— **只覆盖 `hehe-` 开头的目标名**。

这条边界**不是缺陷**，是刻意的保守设计：

- 取消/失败/重试耗尽时，下载器先释放网络读取器和文件句柄，再重试清理临时文件
  （Windows 上短暂占用可能导致 EPERM）。实测取消
  59MB 的 FFmpeg 下载不再残留。
- 因此只剩下**硬杀进程**（任务管理器结束、断电）这一类理论残留。
- 白名单不敢放宽成 `.*\.part-` 是有意的：`%TEMP%` 是全机器共享目录，
  别的程序的下载器也用 `.part` 后缀，放宽就会误删别人的文件。
  本项目对 `%TEMP%` 的清理原则是「只删能证明是自己产物的」。

如果将来真要覆盖任意目标名，正确做法是给下载临时文件加上
**可识别的前缀**（例如统一改成 `hehe-dl-<目标名>.part-<ts>-<hex>`），
而不是放宽正则。这条留待需要时再做。

本轮导航与 IPC、下载、归档、更新、录屏等 10 项修复及验证边界见
[第二轮审查修复记录](docs/review-round2-fixes.md)。

### 已知边界：结构化错误只接线了两处

`lib/errors.js`（稳定错误码 + 建议操作 + 折叠的技术详情）机制已经完备并有单测，
但**实际调用点只有 2 处** IPC 处理器里的统一错误信封（`toPayload`）。
其余 handler 仍抛纯文本 `Error(中文语句)`，渲染层 toast 原文。

这是「机制先行、待铺开」，不是缺陷 —— 错误码的价值在于让界面能做程序化判断
（例如「磁盘满」时直接建议换目录），而把上百个 handler 逐个改写成结构化抛错
属于行为改动（文案会变），按本轮「不改用户可见行为」的约束没有铺开。
铺开时应当**分批**：先改高频失败路径（下载、压缩、转码、文件占用），
每批都附一条行为断言。

---

## 许可

[MIT](LICENSE) © 2026 hehe

可自由使用、修改、分发、商用与再授权，需保留版权声明与许可声明。
软件按「现状」提供，不附带任何明示或暗示的担保。
