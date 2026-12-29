# 给 AI 的任务：把 0.15.2 提交到微软商店

> 生成于 2026-12-29 · 由 `npm run release:preflight -- --write-store-prompt` 自动生成。
> 本轮发版版本 **0.15.2**；商店当前线上版本与文案以 Partner Center 页面为准，不要照抄旧版本数值。

---

## 一、包信息（本地构建产物实际值，上传后逐项核对）

| 项 | 值 |
|---|---|
| 上传文件 | `D:\zcode\hehe\dist\核核工具箱 0.15.2.appx` |
| 注意 | 只上传这一个 `.appx`，**不要**选 `dist` 里的 `.zip`、`.exe` 或 `archive\` 里的旧包 |
| 字节数 | **156,544,253 字节**（约 149.29 MiB，资源管理器/网页可能显示不同单位） |
| 本地修改时间 | 2026-12-29 15:39:27（本地时间） |
| SHA-256 | `44DB10824C896453B3C50D3574FD6406BE28DCFDCA03EF6E72DDA8604A885B66` |
| 应用名 / DisplayName | 核核工具箱 |
| Identity Name | `0E3B96CF.609877AA4824A` |
| Identity Version | `0.15.2.0` |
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

日期：2026-12-29

> 本版是 **0.15.1 之后的体验优化、超级拖拽格式扩展、需求词软件推荐与工程收口版本**：超级拖拽可识别格式扩展到 41 类、916 个扩展名；首页搜索/命令面板/软件库支持把「人声分离」「语音生成」「视频剪辑」等需求词映射到外部软件并打开官方页面或进入目录内安装流程；文本转换公共双栏、科学计算器、时间戳、单位换算等一批细节得到完善；同时完成运行时 JavaScript 到 TypeScript 的全链路收口，首屏核心包继续减重，测试流程支持轻量快速模式。**不新增内置工具，工具数仍为 120**，界面布局仅在既有控件旁补充提示与按钮。

## 超级拖拽格式大扩展

- **覆盖范围**：`src-node/lib/file-kind.ts` 从 19 类扩展到 41 类，扩展名从 276 个扩展到 916 个，新增 QQ 音乐/网易云/酷狗/酷我加密音频、版权保护音频、加密视频、播放列表、字幕、设计源文件、图表、数据科研、BT 种子，以及 OFD 版式文档、CAJ/PDG 文献、OneNote、Outlook 邮件、Flash、G-code、备份、旧帮助、证书密钥等类型。
- **取舍与边界**：加密音频和加密视频只做识别、用途说明与官方客户端引导，**不做解密或绕过版权保护**；`.m4r`、`.ris`、`.gcode` 等少量可安全预览的格式分别路由到音频/文本工具，其余新增类型保持零候选，避免误改写文件。设置页同步增加到 39 张格式卡并保持原有拖拽选择功能折叠保留。

## 需求词推荐外部软件与安装闭环

- **需求词目录**：新增 14 个需求意图、2 个家族（如人声分离 → UVR、文字转语音 → Balabolka、AI 配音/声音克隆 → GPT-SoVITS/CosyVoice/IndexTTS、语音转字幕 → Buzz+剪映、视频剪辑 → 剪映、直播录屏 → OBS、U 盘启动盘 → Rufus、PDF 编辑/OCR → PDF24、图片超分 → Upscayl、电子书 → Calibre、虚拟机 → VirtualBox、同步备份 → FreeFileSync、误删恢复 → Recuva），`lib/app-catalog.js` 扩充到 37 个软件条目。
- **推荐与安装**：首页搜索、命令面板和软件库共用 `js/intent-ui.js` 推荐卡，支持推荐条目、纯指南和歧义提示；目录内安装支持 winget 优先与官方直下兜底，官方直下限制 HTTPS 443、域名白名单、`.exe/.msi`、固定版本、≤4 GB、SHA-256 校验、重定向校验、取消/并发占用与 24 小时临时目录清理。
- **尚未实测的边界**：11 个新增软件未在本机逐一真实安装，官方直下未实际联网下载，winget 安装与安装后路径探测属于外部环境依赖项，仅完成逻辑、隔离桩与 Electron UI 回归验证。

## 体验细节与缺陷修复

- **文本转换统一交互**：`convertLayout` 增加示例、粘贴（光标/选区插入）、清空并聚焦、字符数统计、空结果禁用复制、另存为与 `Ctrl/Meta+Enter` 提交；Base64、URL、Unicode、HTML 实体、Hex/ASCII 统一走 `onConvert`，打开 18 个纯文本安全工具后自动聚焦首个可编辑输入。
- **计算器/单位/时间戳**：科学计算器历史落盘 `calcHistory`（过滤坏数据、去重、最多 30 条、并发合并、保存失败只提示一次），新增清空历史、复制结果与按光标插入；单位换算支持复制完整公式；时间戳新增「现在」按钮并标注本地时间 UTC 偏移。
- **首屏与响应**：中文词典拆为首屏 159 键 + 懒加载 717 键分片，英文启动跳过中文补充包；`ui-files`、`result-actions`、`a11y`、任务指示器、参数记忆等移出首屏；`core.min.js` 从 0.15.1 进一步降到约 210 KB；启动快照由预加载提前拉取，`shell-to-snapshot` 中位约 1 ms；修复隐藏窗口 rAF 节流下虚拟表格高度估算错误。
- **缺陷修复**：修复 `focusToolInput` 在部分工具页缺失导致的报错与独立窗切语言后任务指示器消失；修复首页最近使用按钮嵌套交互的无障碍问题延续；转换/文本/提示词条在 18 个工具页中英文回归通过。

## 工程化与维护性收口

- **TypeScript 全链路**：运行时与数据文件的 TS 源覆盖到 `js`、`lib`、`ipc`、`main`、`cli`、根 `main.js`/`preload.js` 共 388 个 JS 文件，遗留手写运行时 JS 棘轮基线为 **0 个文件 / 0 行**；`check-ts-build` 覆盖 221 个 Node 模块 + 167 个渲染层模块，`check-ts-hygiene` 通过（390 个源文件、0 个 `any`/豁免）。
- **词典与清单迁移**：`js/i18n-dict.js` 与 `js/tool-manifest.js` 均由 TypeScript 源编译生成；`gen-tool-manifest` 同步生成 TS 源、编译产物与 `types/tool-ids.d.ts`，`build-ts` 对清单做紧凑 JSON 输出以守住 46 KB 性能预算；`build-renderer` 的 `splitI18nSource` 改为空白容忍匹配，兼容 TS 编译缩进。
- **测试轻量化**：`run-test-suite.js` 新增 `lite` 模式（`npm run test:lite`，约 13 秒跑改动命中的快速单元）与 `test:soak` 独立浸泡入口；`features.js` 增加 TS 源到编译产物的功能域映射；`--update-baseline` 更新工具页像素基线时保留目录说明文件。
- **收益与代价**：TS 全量迁移与类型门禁显著降低了逻辑/状态类缺陷的回归概率，但引入了 `build:ts` 构建步骤与更严格的源码卫生检查；所有 `.js` 运行时改动今后必须改对应 `.ts` 源再编译，不能直接改编译产物。

## 验证结果汇总

- 全量 `npm test`：**457 个脚本、5,348 条通过、0 失败、7 项环境跳过，耗时约 1,068 秒**；`npm run release:verify` 退出码 0（lint、JS/TS typecheck、bundle、边界、特性/测试映射、代码健康与各类棘轮全部通过）。
- 关键定向验证：`test-ui-tool-pixel-baseline` 120 工具页通过（容差 0.5%）；`test-axe-a11y` 13 个一级视图 + 带最近记录的首页 + 120 个工具页 critical/serious/moderate/minor 均为 0；`test-super-drop` 21/0、`test-drop-route` 10/0、`test-super-drop-e2e` 70/0；`test-intent-catalog` 6/0、`test-app-installer` 10/0、`test-catalog-install-flow` 5/0、`test-intent-ui` 6/0、`test-app-library-e2e` 20/0；`test-convert-layout-behavior` 22/0、`test-text-codec-behavior` 5/0。
- 构建与发布门禁：`version:check` 通过；本地构建四产物（Portable exe、Setup exe、win-x64 zip、Store appx）与 `latest.yml`、`sbom.cdx.json` 经 `verify-fixes-in-package`、`verify-dist-round3`、`verify-dist-round4`、`test-packaged-assets`、`check-dist-freshness`、`check:store` 校验（具体字节数与哈希见本文件末尾发布记录与 `docs/release-verification-status.md`）。
- 已知的像素基线抖动：`test-ui-tool-pixel-baseline` 在并发负载下偶发个别页面略超 0.5% 阈值，单独重跑 120 页全过，属采样抖动而非产品回归。

## 已知边界与仍然没做

- 启动 P90 下降 25% 的长期目标未宣称完成；CSS 拆包、首屏更细粒度入口拆分、统一任务调度器与 CPU 限速基准仍在待办。
- 覆盖率目标（行 85% / 分支 80% / 高危 90%）与变异门禁目标（50 模块 / 1,800 变异体）尚未达成，当前仍沿用覆盖率下限与 31 个核心模块变异基线。
- `pdfjs-dist` 6.x 升级未做，保留 3.11.174 与对应 UMD 加载方案；`.js` 与源码断言减债仍需后续版本继续。
- 多显示器、高 DPI 物理屏、macOS/Linux 真机回归、旧安装版覆盖升级/回滚演练、真实安装包写入后卸载残留验证仍属外部环境阻塞项；微软商店上传与人工审核需在 Partner Center 另行操作，本版只在本地产出未签名 appx。
- 11 个新增外部软件未逐一真实安装，官方直下与 winget 安装未做真实联网实测；加密音视频格式只识别与说明，不做解密。

## 本地构建与线上发布记录

- 本地四产物（未签名，2026-12-29 构建）：
  - Portable：`hehe-toolbox-Portable-0.15.2.exe`（101,231,457 字节，SHA-256 `ead9d8ff655d4b5e8c605231d243ffe3d08332e8069385276c58e86f4ae00498`）
  - Setup：`hehe-toolbox-Setup-0.15.2.exe`（102,770,620 字节，SHA-256 `aa82374dc247072b8a0f69baa895f4c4ba8b3e64baca8917358be58d427ca0f8`）——本机 electron-builder nsis 仍受中间安装器执行限制，改用项目自带 `scripts/build-nsis-local.js`（makensis 编译 `installer/installer.nsi`）生成，`dist/win-unpacked/resources/app-update.yml` 由 nsis 前置步骤生成。
  - zip：`hehe-toolbox-0.15.2-win-x64.zip`（146,986,843 字节，SHA-256 `d55949827d86dbf46062d346cf9a0ff08b3ddb0ddcf625a0801c2c98113380de`）——appx 构建与可复现验证后重打一次 zip，确保 `test-packaged-assets` 不因 mtime 误判过期。
  - appx：`核核工具箱 0.15.2.appx`（156,544,253 字节，约 149.29 MiB，SHA-256 `44db10824c896453b3c50d3574fd6406be28dcfdca03ef6e72dda8604a885b66`，Identity `0E3B96CF.609877AA4824A`，Version `0.15.2.0`，x64，Windows.Desktop MinVersion 10.0.17763.0，zh-Hans + en-US，runFullTrust）。
- 辅助产物：`dist/latest.yml`（356 字节，SHA-256 `045b90c25672682d99d8d42531e8c6a3f449c4acd61e66a77eddd02c7e6e265e`，记录 Setup 的 sha512 与 102,770,620 字节）；`dist/sbom.cdx.json`（94,720 字节，123 个生产组件，SHA-256 `52b01a1c886fa97ddd0711f3129778471faaf84dd385bf69ac89cdcd4596a7d1`）；`reproducible-build.json` 通过 `verify-reproducible`（渲染层 `a727b35fb1ce`，SBOM `ef7aa46b2886`）。
- 本地校验：`verify-appx-icons`、`check-store-ready`、`check-dist-freshness`、`verify-dist-round3`（35/0）、`verify-dist-round4`（19/0）、`verify-fixes-in-package`（0.15.2 共 9 项 9/0）、`test-packaged-assets` 全部通过；`npm run release:preflight -- --write-store-prompt` 8/8 通过，商店提交提示词 `docs/decisions/store-submit-0.15.2-prompt.md` 已按现包哈希生成。
- 0.15.1 四产物与 `latest.yml`、`sbom.cdx.json`、`reproducible-build.json` 已归档到 `dist/archive/0.15.1-final/`；`dist` 根目录已清理旧版本残留。
- 发布前 CI 与发布校验：GitHub Actions CI run `52487228494`（commit `7f42dd7`）全绿，含覆盖率门禁（TS 展开后行覆盖 50,526/74,967=67.4%，基线校准为 67.3%；`lib/ocr-guard.js` 98.5%）、变异冒烟（1,209/1,209 击杀，修复 G200 后通过）、可复现构建、断言计数守卫与 Electron 启动冒烟；Release 工作流 run `52492385260` 在 tag `v0.15.2` 上成功重建并发布。
- 线上发布信息（GitHub Actions 从 tag 在干净环境重建，哈希与本地不同）：GitHub Release id `502161277`，URL `https://github.com/xiaohetaoo/hehe-toolbox/releases/tag/v0.15.2`，非草稿、非预发布、已设为 Latest：
  - `hehe-toolbox-Portable-0.15.2.exe`：101,059,406 字节，SHA-256 `a7d2eadd08aa8286daef39dbc16c4b6f41a9cce025d9fdc6cd2a840f2ab34b55`
  - `hehe-toolbox-Setup-0.15.2.exe`：112,488,582 字节，SHA-256 `7a60564a873db71594e251cf420f7e219dbf7bb3988311cbcf2d0609badf3df8`
  - `hehe-toolbox-Setup-0.15.2.exe.blockmap`：117,990 字节，SHA-256 `ed41e2d26e4b7256351d5a5fa79a9a5c9a40a70fa2ffcee7ba3bb5c4a20d7a60`
  - `hehe-toolbox-0.15.2-win-x64.zip`：146,789,112 字节，SHA-256 `85cc2b02dec88e5677223edbc2c40beda4a4d18995ec6f6cad525f88c66098bb`
  - `latest.yml`：356 字节，SHA-256 `48ede205124a6e2a79f1d56cddeaee4fd5d6538339eaa942c245f69891e56170`
  - `sbom.cdx.json`：94,720 字节，SHA-256 `edf3f4154e7de5af9510d59a63966709c1c1af7e764c27575ef54ffe5138a0ff`
  - Actions 工件 `appx-for-store`（id `18132523847`）：156,033,113 字节，sha256 `3607d7eb51bfeb3f24a46395b82314aaae5dc3499b65b9a024261c1185cddebd`，未过期，到期时间 2027-01-28 09:42:17 UTC，保留 30 天供商店上传。

---

## 三、提交前核对

1. 在 Partner Center 核对应用、线上版本与商店说明文案（工具数量等若本版有变化，一并更新）。
2. 上传上面的 `.appx`，解析完成后逐项核对第一节表格。
3. 把本版新增功能填入「此版本的新增功能」。
4. 若开发者当轮明确说「只准备、先别提交」，做到提交按钮就绪后停下报告；否则仅在开发者明确允许后点提交认证。登录、验证码、2FA 必须由开发者本人处理。
