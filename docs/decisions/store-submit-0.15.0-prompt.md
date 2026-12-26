# 给 AI 的任务：把 0.15.0 提交到微软商店

> 生成于 2026-12-26 · 由 `npm run release:preflight -- --write-store-prompt` 自动生成。
> 本轮发版版本 **0.15.0**；商店当前线上版本与文案以 Partner Center 页面为准，不要照抄旧版本数值。

---

## 一、包信息（本地构建产物实际值，上传后逐项核对）

| 项 | 值 |
|---|---|
| 上传文件 | `D:\zcode\hehe\dist\核核工具箱 0.15.0.appx` |
| 注意 | 只上传这一个 `.appx`，**不要**选 `dist` 里的 `.zip`、`.exe` 或 `archive\` 里的旧包 |
| 字节数 | **156,654,173 字节**（约 149.40 MiB，资源管理器/网页可能显示不同单位） |
| 本地修改时间 | 2026-12-26 14:16:57（本地时间） |
| SHA-256 | `477AF7E0D439B53AB32AF8328C0CBDF62AA26EB485D337ABD4FE9F9641A81FF4` |
| 应用名 / DisplayName | 核核工具箱 |
| Identity Name | `0E3B96CF.609877AA4824A` |
| Identity Version | `0.15.0.0` |
| Publisher | `CN=0E67E93B-4CC4-43FA-B144-173855F4BBFC` |
| PublisherDisplayName | 小核桃 |
| 预期包族名称（PFN） | `0E3B96CF.609877AA4824A_7hd8jtxp6zvpr`（以解包 Manifest / Partner Center 为准） |
| 架构 | x64 |
| 设备族 / 最低系统版本 | Windows.Desktop，MinVersion `10.0.17763.0`（Windows 10 1809） |
| 语言声明 | zh-Hans（中文简体）+ en-US（英语美国） |
| 受限能力 | `runFullTrust`（Electron 桌面应用必需，预期有黄色审批警告） |
| 签名 | 未签名（Windows Store 提交包，由商店重新签名，正常） |

**上传并解析后，只要版本号、Identity、包族名称、架构、MinVersion 任何一项与此处不符，立刻停止并报告开发者**，不要继续保存或提交。

---

## 二、本次版本变更（来自发行说明）

日期：2026-12-26

> 本版是 **0.14.9 之后的启动、可靠性与测试质量收口版本**：主窗先创建再并行装配 IPC 与预热，首屏快照合并语言与存储健康检查，缩短首屏等待；五条高风险链路统一接入显式状态机，修复目录搬家后消失文件遗留空目录的清理缺陷；继续拆分 `fs-ops` 与 `media-ffmpeg` 巨型模块，Node 侧 TypeScript 源文件达到 85 个；核心模块行为测试、覆盖率与变异门禁大幅补强。不新增工具，不改界面布局。

## 启动与首屏响应

- **主窗先建，IPC 后置并行装配**：`main.js` 原先在 `whenReady` 之前同步装配 200+ 个 IPC handler（约 110 ms）再创建主窗；现在先创建主窗，让渲染进程启动与 IPC 注册并行，再通过 `finishMainSetup()` 完成 IPC 注册、清扫与预热。同时把测试/基准用的 `userData` 路径切换提前到进程启动早期，避免 `whenReady` 阶段重新初始化 Chromium profile。
- **首屏快照合并串行 IPC**：`boot:snapshot` 直接带回 `settings.lang` 与存储健康结果，渲染首屏完成后不再串行请求 `STORE.HEALTH` 与 `settings.lang` 两次 IPC；旧主进程缺少字段时仍自动回退原通道。
- **性能实测**：本机隐藏窗口 10 轮启动基准 `home-interactive` P50/P90 为 **1281 / 1353 ms**（0.14.9 基线 1491 / 1508 ms，P90 下降 10.3%，达到阶段目标）；可见窗口首屏点击 P75/P95 为 4.1/6 ms，长任务 0，TBT 0，首屏后事件循环最大延迟 15 ms（`scripts/bench-responsiveness.js` 实测）。

## 状态机与可靠性

- **五条高风险链路统一规格**：新增 `lib/flow-state.js`，为卡片拖拽、文件事务、目录搬家、归档解压、自动更新维护统一状态转移规格与非法转移日志格式；`test-flow-state-machines.js` 对照运行表防止规格漂移。
- **实际运行路径接入**：卡片拖拽（`js/card-drag.js`）改用显式状态机拒绝重复按下、未拿起就放下等乱序事件；目录搬家（`ipc/dir-acl-links.js`）与 7z/ZIP 解压（`ipc/seven-zip.js`）接入 `withFlow()`，抛错时自动补记失败转移；自动更新对非法状态转移输出拒绝日志。
- **目录搬家空目录残留修复**：`dir-acl-links-helpers` 的 `cleanGoneDir` 在源侧消失文件留下空目录时缺少 `recursive: true`，导致目标目录残留空文件夹；TS 源码与编译产物同步修复并纳入行为测试。
- **ZIP 重名编号独立成模块**：`makeUniqueZipEntryName` 拆到 `lib/zip-entry-names.js`，`ipc/fs-ops.js` 从 1534 行降到 632 行。

## 模块拆分与 TypeScript

- **`ipc/media-ffmpeg.ts` 拆分**：拆出 `media-encode-tools.ts`（裁剪/截帧/抽音频/压制，生成 428 行）与 `media-rec.ts`（录制与 GIF，生成 383 行），主文件生成 775 行，三个模块均低于 800 行。
- **`ipc/fs-ops.ts` 拆分**：按子系统拆出 `fs-ops-junk.ts`（218 行）、`fs-ops-crypt.ts`（161 行）、`fs-ops-split.ts`（381 行）、`fs-ops-dedupe.ts`（155 行），主文件生成 632 行，五个模块均低于 800 行，行为与依赖注入保持不变。
- **TypeScript 覆盖面**：`src-node/` 下累计 **85 个 `.ts` 源文件**，继续通过 `build-ts.js` 编译生成原路径 CommonJS 产物，`typecheck:ts`、`check:ts-hygiene`、`check:ts-build` 纳入 `release:verify`。

## 测试、覆盖率与变异门禁

- **干净全量测试**：438 个脚本、**5150 条通过**、7 项环境跳过、0 失败（1166.1 秒，R455 干净全量重跑）。
- **覆盖率门禁**：整体行覆盖 **69.9%**（43035/61587）、分支 **50.6%**（2932/5799），350 个文件 0 个未覆盖；总体下限收紧到 69.7%，30 个核心模块纳入行保护、29 项分支保护。`env-manager` 行 98.81%（664/672）/分支 98.15%（53/54），`media-ffmpeg` 行 94.67%/分支 96.55%，`dir-acl-links` 行 96.1%/分支 92.9%，`dir-acl-links-helpers` 行 97.76%/分支 98.15%，`window-manager` 行 99.16%/分支 96.43%。
- **定向变异测试**：新增 ENVM、MEDF、DIRH、DACL、WMAN、MFM、SYSI、NETL、UPD、FSRCH、SNIP、SCHED、CRYPT、DEDUPE、SPLIT 等行为变异体，核心模块 31 个、总变异体 **1209 个全部击杀（1209 killed / 0 survived / 0 error）**。
- **新增专属行为测试**：`test-env-manager-module`、`test-media-ffmpeg-module`、`test-window-manager-module`、`test-dir-acl-links-module`、`test-dir-acl-links-helpers-module`、`test-sys-info-module`、`test-file-search-module`、`test-update-module`、`test-net-lan-module`、`test-snip-main`、`test-scheduler-module`、`test-file-crypt-module`、`test-file-dedupe`、`test-file-junk`、`test-file-split-module`、`test-media-encode-tools`、`test-flow-state-machines`、`test-fs-tx-fault-matrix`、`test-responsiveness-budget`、`test-update-scripts-unit`、`test-tools-render-unit` 等。
- **性能与稳定性基线**：新增 `bench-responsiveness.js`、`test-responsiveness-budget.js`；启动基线更新为 schema v2（含噪声容差与阶段目标）；1500 轮浸泡 23.2 秒通过，堆增长 0.55 MB、堆/句柄/资源斜率 0 或负、监听泄漏 0。
- **UI 无障碍**：保留 16 个视图（13 浅色 + 3 深色）严格像素基线、125%/150%/200% 缩放与减少动画、键盘焦点与 9 配色对比度检查。

## 验证结果汇总

- 版本与发布门禁：发版前 `version:check`、`release:verify`、`release:check`（11/11）、`release:preflight` 全过；发布后本地复验 `check-dist-freshness`、`verify-appx-icons`、`verify-reproducible`、docs-only `release:preflight`（4/4）、`test-packaged-assets` 通过，完整 `release:check` 10/11 仅「tag 与 HEAD 一致」因发布后文档提交按预期不满足。
- 四产物（本地构建、未签名）：
  - Portable：`hehe-toolbox-Portable-0.15.0.exe`（101,312,089 字节，SHA-256 `43d0befc0a9f3855c4ab677bf715de516e4f1add233821154a2079e5efcbd335`）
  - Setup：`hehe-toolbox-Setup-0.15.0.exe`（112,792,675 字节，SHA-256 `3c2b47fa41818d84069ec2b6d0bfe61a822b20be7e4ae7e6199f9f26920a87b8`）
  - zip：`hehe-toolbox-0.15.0-win-x64.zip`（147,147,611 字节，SHA-256 `02441891d08c09ed285bca2cecff3cd166ecf24dec5b1f37761b3c341c1c3ab0`）
  - appx：`核核工具箱 0.15.0.appx`（156,654,173 字节，SHA-256 `477af7e0d439b53ab32af8328c0cbdf62aa26eb485d337abd4fe9f9641a81ff4`）
  - SBOM：`dist/sbom.cdx.json`（94,720 字节，123 个组件，SHA-256 `9a81f129d15e72ea5027b35975ab90ef260340ce41adabea427a7ad2d7d4ddd5`）；`latest.yml` 记录 Setup 的 sha512 与 112,792,675 字节大小。
- 本地哈希对应本地预构建产物；推送 tag 后由 GitHub Actions Release workflow 在干净环境重新构建并上传 Portable、zip、Setup、latest.yml 与 SBOM，发布资产以 Release 页面为准。

## 已知边界

- 启动 P90 下降 25% 的长期目标本版未宣称完成；本版达到阶段目标（P90 较 0.14.9 基线下降 10.3%）。
- 微软商店上传与人工审核需在 Partner Center 另行操作，本版只在本地产出未签名 appx；商店分发由商店重新签名并发放代码签名证书。
- 多显示器、高 DPI 物理屏、macOS/Linux 真机回归、真实安装版覆盖升级/回滚演练仍属外部环境阻塞项，仅完成结构断言与脚本级验证。
- PDF.js 升级与依赖豁免复查留待后续版本，本轮未改 PDF.js 版本。

---

## 三、提交前核对

1. 在 Partner Center 核对应用、线上版本与商店说明文案（工具数量等若本版有变化，一并更新）。
2. 上传上面的 `.appx`，解析完成后逐项核对第一节表格。
3. 把本版新增功能填入「此版本的新增功能」。
4. 若开发者当轮明确说「只准备、先别提交」，做到提交按钮就绪后停下报告；否则仅在开发者明确允许后点提交认证。登录、验证码、2FA 必须由开发者本人处理。
