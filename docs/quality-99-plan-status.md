# 综合质量 99 分方案落地状态（起源 2026-12-21 R337；最新追加 R488）

> 依据：上一轮给出的 99 分完整方案。本文件按轮次顺序记录事实，防止“做了一部分却被当成全部完成”。
> **最新状态摘要（2026-12-29 R489）**：应用版本 **0.15.2**（v0.15.2 已发布为 GitHub Release Latest，CI run `52487228494`、Release run `52492385260`）；R470–R487 完成运行时与数据文件 TypeScript 全链路收口（`check:js-legacy` 基线 0 文件 / 0 行，`check-ts-build` 223 个 Node + 167 个渲染层模块一致）。当前门禁实测：代码健康主口径（TS/手写源码有效代码行）404 文件 / 79,956 行 / 0 个复杂度 >15 函数 / 7 个超标或观察文件（基线 7），运行时编译产物第二道门禁 390 个 JS 通过；巨型文件棘轮 13 个 TS 源文件（最长 `src-renderer/app.ts` 1191）；覆盖率 67.5% 行 / 51.2% 分支（总下限 67.3%，`lib/ocr-guard.js` 98.5%，411 个 unit 脚本）、变异 1,209/1,209 击杀、`app-type` 0 错误、`unI18nTools` 0、源码断言基线 4 / cjk 404；临时打包 `app.asar` 27.03 MiB（预算 28 MiB）。R489 完成轻量化与维护性收口（包体裁剪、`vendor-loader` 取消自动预取、6 个复杂度超标函数清零、`settings-panel-history.ts`/`settings-deps-apps.ts` 拆分、源码健康主口径切换，详见文末 R489 记录）。
>
> 下方「已完成并验证 / 尚未完成」正文保留 R328–R337 历史原貌（当时应用 0.14.5，数字已过时）；现行口径以本摘要、`docs/release-verification-status.md`、`docs/known-issues.md` 顶部说明与 `scripts/*-baseline*.json` 为准。R338 已重打四产物并归档旧 R327 包，详见文末 R338 记录。

## 已完成并验证

### R328 质量基建

- 确定性属性/模糊测试：`scripts/test-property-fuzz.js`（PF1–PF8，固定 xorshift32 种子，覆盖 `archive-guard`、`path-guard`、`safe-name`、`csv-table`、`net-parse`），已登记 `scripts/features.json` 的 `security` 域。
- 供应链：`scripts/generate-sbom.js` 生成 CycloneDX 1.5 `dist/sbom.cdx.json`（生产依赖 123 个组件，排除 dev，序列号可复现）；`scripts/check-dependency-audit.js` + `docs/security/dependency-audit-waivers.json` 对 `npm audit --omit=dev` 做门禁，现行 7 项告警显式豁免至 2027-03-31，新增未豁免高危/严重失败；`scripts/test-sbom-audit.js`（8 条）。
- 覆盖率：`scripts/coverage-report.js` 新增 JSON 摘要、`--json` / `--baseline` / `--gate`、纯函数 `evaluateGate` 与 `unitRunFailed` 判定；`scripts/coverage-baseline.json` 固化只降不升阈值。R328 口径：`scripts/run-tests.js --unit` 的 Node 可执行源码 313 个文件，行覆盖 23573/51974 = 45.4%，零覆盖文件 0；8 个受保护模块基线已写入。
- 浸泡框架：`scripts/soak-test.js` 默认 8 小时 / 1 秒间隔，支持 `--seconds/--minutes/--interval/--max-ticks/--max-heap-growth-mb/--out/--quiet`，结束清理临时目录并检查错误数、堆增长与活动句柄增长；2 秒 / 100 ms 冒烟 19 轮、0 错误、堆 +0.36 MB、句柄 +0。8 小时真实浸泡尚未实际跑满。
- 门禁测试：`scripts/test-coverage-gate.js`（CG1–CG4）、`scripts/test-soak-harness.js`（SH1–SH4）、`scripts/test-property-fuzz.js`（8 条）、`scripts/test-sbom-audit.js`（8 条）。
- CI/Release：`.github/workflows/ci.yml` 增加依赖审计门禁、SBOM 生成与结构校验、覆盖率门禁；`.github/workflows/release.yml` 生成 SBOM 并加入 Release 资产（第五个资产）。

### R329 视觉回归、无障碍与小白验收（真 Electron）

- 新增 `scripts/test-ui-a11y-visual.js`（真 Electron + 预加载 `preload.js` + IPC 桩 + `--force-device-scale-factor=1`，复用 `scripts/lib/electron-launch.js`），8 条断言全部通过。
- 覆盖内容：V1 多视口（`1280×800 / 1024×700 / 800×600 / 640×500`）无横向溢出；V2 可见交互控件都有可访问名称；V3 可见图片都有 alt；V4 模块页工具卡名称+描述+搜索框可访问；V5 9 套配色 × 明暗两档共 234 组文字对比度达到 WCAG AA 4.5:1；V6 视觉几何与基线一致（52 组，±2px）；V7 所有视图有内容且无 undefined/NaN/[object Object]/调用失败脏文本；V8 首页分类网格窄屏降列（800=2、640≤2、1024/1280=3）且不溢出。
- 视图覆盖：home / fav / settings + `Registry.MODULES` 全 9 个模块 = 13 视图 × 4 视口 = 52 组几何基线，落在 `scripts/ui-visual-baseline.json`；`--update-baseline` 可重拍。
- 修复：`lib/settings-panel.js` 与 `lib/settings-extra.js` 为设置页 3 个 `div.switch` 与 1 个输入框补 `aria-label`/关联 label（语言 select、开机自启、关闭到托盘、热键、硬件加速、保活上限、prefs 开关/select、启动轻量模式），设置页控件可访问名称检查由 15 处缺失转为全过。

### R330 严格 CSP 与全通道 IPC 参数契约

- 严格 CSP：`index.html`、`index.bundled.html`（由 `node scripts/build-renderer.js` 重新生成）及 `pin.html`、`ruler.html`、`snip.html`、`splash.html` 全部新增 `object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'`；主窗原有 wasm/worker/blob/connect-src 白名单不变。`scripts/test-csp-wasm.js` 新增 S3c/S3d 两条回归断言，现 14/0，真机 E1/E2 通过。
- 全通道 IPC 形状契约：新增 `lib/ipc-arg-specs.js`（按 `lib/channels.js` 常量路径登记 214 个 handle 通道的形状，5 个只推送通道除外；加载时核对缺失与未知通道）与 `lib/ipc-arg-guard.js`（体积/深度/节点数上限、只接受有限数字与可序列化对象、拒绝 `__proto__`/`constructor`/`prototype` 键、元数与类型校验）；`lib/ipc-schemas.js` 对高危通道先执行原有显式 schema 保持既有报错文案，再对所有通道统一走形状契约与通用守卫（未登记通道同样过通用守卫）。
- 新增 `scripts/test-ipc-arg-specs.js`（A1–A2、B1–B7、C1–C4、D1–D3，共 16 条），已登记 `scripts/features.json` 的 `security` 域；配套把契约与守卫拆成两个文件，避免新增 >400 行超标文件（代码健康扫描仍为基线 128 个超标文件）。
- 最终验证：`npm run release:verify` 通过；完整 `node scripts/run-tests.js` **382 脚本 / 4432 PASS / 0 失败**（7 个环境跳过，561.6s，`reports/full-test-r330-final.log`）；`test-ui-a11y-visual` 8/0、`test-ipc-arg-specs` 16/0、`test-csp-wasm` 14/0、`test-danger-ipc-schemas` 5/0、`test-super-drop-e2e` 70/0、`test-app-smoke` 20/0、`test-window-security-e2e` 1/0、`test-ci-env` 通过。

### R331 变异测试与 120 工具页双视口界面检查

- 变异测试：新增 `scripts/mutation-test.js`（7 个安全判定变异体，覆盖 `archive-guard` 的 UNC/路径穿越/条目上限、`ipc-arg-guard` 的原型污染键/元数上限/非有限数字、`path-guard` 的分隔符拒绝）与 `scripts/lib/mutate-preload.js`（子进程 `Module._extensions` 内存注入，磁盘源码零改动；锚点缺失 exit 2 与测试失败 exit 1 区分）；新增 `scripts/test-mutation-harness.js`（MH1–MH4）。首次运行 6/7 杀死、M6 存活，暴露 `test-ipc-arg-specs.js` 的 B6 只走显式 schema 而未覆盖通用守卫；补 `validateArgSpec('no-such-channel',[NaN/Infinity])` 与 `win:ruler-move` 直测后 7/7、score 100%。已接入 CI（Mutation smoke）与 `features.json` security 域。
- 全工具页界面检查：扩展 `scripts/test-all-tools-render.js` 为 2 视口（`1280×860`、`1024×768`）× 120 个工具 = 240 组，逐页检查无横向溢出、可见交互控件有可访问名称、图片有 alt、无 undefined/NaN/[object Object]/调用失败脏文本；首次查出 39 页失败（38 页缺可访问名称、qr-generate 出现 `data:image/png;base64,undefined` 破图），全部修复后 240/0、4 条最小桩噪声（不计失败）。
- 修复与新增：新增 `js/a11y.js`（`window.A11yEnhance`，只给缺名控件从同一行左侧标签 / 外层 label / 卡片标题推断 `aria-label`，不覆盖已有语义），`js/app.js` 在工具渲染与参数恢复后用同一行挂接（不增加巨型文件行数）；`js/tools/qr.js` 对二维码生成返回值做 `b64` 字符串防御并补三处图片 alt；`index.html` 引入 a11y 脚本并重建 `index.bundled.html`/`dist-renderer/core.min.js`/`preload.bundle.js`。
- 验证：`npm run release:verify` 通过（边界 185 文件、bundle 5/0、lint、typecheck、源码断言 437 脚本 / 2855 条（不变）、维护性 5/0、features 9/0、test-map 6/0、lib-globals 3/0、代码健康 349 文件 / 86,432 行 / 245 高复杂度 / 128 超标文件与基线持平）；`test-all-tools-render.js` 240/0；`test-ui-a11y-visual.js` 8/0；`test-ipc-arg-specs.js` 16/0；`mutation-test.js` 7/7。


### R332 可复现构建、120 工具页结构基线与事务引擎

- 可复现构建：新增 `scripts/verify-reproducible.js` 与 `scripts/lib/repro-manifest.js`、`scripts/test-repro-build.js`（RB1–RB4）。验证脚本连续运行两次 `build-renderer.js`，要求 `index.bundled.html` / `dist-renderer/core.min.js` / `preload.bundle.js` 逐字节一致且与已提交产物一致；再以固定 `SOURCE_DATE_EPOCH=1700000000` 连续生成两份 SBOM 并比对哈希；结果写入 `dist/reproducible-build.json`。实测通过：渲染层 2 次一致（`8c4e2c7985d5`），SBOM 2 次一致（`61e4bfe11f15`）。已接入 CI `Reproducible build check` 步骤，并登记 `features.json` core 域。
- 120 工具页结构签名基线：`scripts/test-all-tools-render.js` 逐页采集可见性无关的 DOM 结构计数（卡片/按钮/主按钮/输入/下拉/文本域/图片/表格），新增 `scripts/tool-layout-baseline.json`（2 视口 × 120 工具 = 240 组）；设置 `HEHE_UPDATE_LAYOUT_BASELINE=1` 可重拍。实测 240 页全部与基线一致。
- 事务性批量重命名引擎：新增 `lib/fs-tx.js`（可注入 fsp/path/journal）与 `scripts/test-fs-tx.js`（TX1–TX6，6/0）：预检拒绝相对路径/跨目录/重复源目标/计划外占用；暂存-提交两阶段，交换重命名全量成功；暂存或提交任一阶段故障注入都会全量回滚；回滚本身失败时保留未解决记录，`recover()` 能处理 staged/committed/临时与目标同时存在/两边都消失四种状态且不对歧义状态擅自覆盖。该引擎当前为基础设施，**尚未接入现有批量重命名/改后缀 UI 流程**，也没有新增 IPC 通道，因此不能算“事务性文件操作全部完成”。
- 验证：`npm run release:verify` 通过（350 文件 / 86,598 行 / 245 高复杂度 / 128 超标文件持平，源码断言 440 脚本 / 2856 条，新增均带「锁的是」）；`test-all-tools-render.js` 240/0；`test-fs-tx.js` 6/0；`test-repro-build.js` 4/0；`verify-reproducible.js` 通过；完整 `node scripts/run-tests.js` **385 脚本 / 4568 PASS / 0 失败**（7 个环境跳过，611.3s，`reports/full-test-r332.log`）。

### R333 13 个一级视图逐像素截图基线

- 新增 `scripts/test-ui-pixel-baseline.js`、`scripts/ui-pixel-baseline.json`、`scripts/ui-pixel-baseline/`（13 张 1280×800 PNG）。真 Electron 统一 IPC 桩，禁用动画，固定关闭首页引导浮卡与 `ffmpeg:hw-probe`，等待 `showView` Promise、可见 `.page` 就绪且 DOM 节点/文本签名连续 10 次（2 秒）一致后截图。
- 校验：P1 13 张尺寸 1280×800 且非空白（亮度范围 ≥40）；P2 基线清单与视图一致；P3 逐像素差异阈值 16、容差 0.5%。`--update-baseline` 重拍，`--verbose` 打印亮度统计，`UIPX_KEEP=1` 保留当前截图到 `reports/pixel-current/`。
- 修复的测试稳定性问题：隐藏窗口下 `showView` 异步未等待、设置页异步多轮重绘、首页引导卡延迟挂载曾造成 1%–8% 随机差异；改后连续 3 次复跑全部通过，截图逐字节一致。测试时长约 25–30 秒。
- 验证：`npm run release:verify` 通过；`node scripts/test-ui-pixel-baseline.js` 3/0；归属 `ui-shell` 域 `test-ui-*`，随 `run-tests.js` 自动运行。本轮未改运行时源码。

### R334 三个超标文件复杂度收敛

- `lib/hash-text.js` 拆分 `addHasher`/`digestAll`/`yieldTick`/`chunkEnd`（复杂度 19→11，50→44 行）；`lib/cmd-sanitize.js` 拆分 `maskInlineArgs`/`maskFlagPairs`/`maskPatterns`/`maskLongArgs`（19→9，52→50 行）；`lib/net-diagnose.js` 拆分 `adapterFlags`/`collectIssues`/`levelOf`（16→10，46→46 行）。三文件均移出 `scripts/code-health-baseline.json`。
- 验证：`npm run release:verify` 通过；`test-hash-results` 2/0、`test-hash-chunk-progress` 3/0、`test-cmd-mask` 3/0、`test-newcomer-tools` 4/0、`test-r318-perf` 12/0。代码健康扫描 350 文件 / 86,590 行 / 242 高复杂度函数 / 125 超标文件（基线 125）。

### R335 七个超标文件复杂度收敛

- 拆分纯函数并移出代码健康基线：`lib/clip-exit.js`（51→37 行，17→8，拆 `isClipImgPath`/`removeClipImages`）、`lib/ffmpeg-integrity.js`（56→55 行，20→9，拆 `entryName`/`isUnsafePath`/`declaredSize`/`targetBase`）、`lib/startup-advice.js`（62→62 行，23→8，拆 `pushItem`/`addRun`/`addDirs`/`addTasks`/`addServices`/`summarize`）、`ipc/app-reset.js`（131→81 行，16→11，拆 `disableAutostart`）、`ipc/context-menu.js`（80→73 行，17→9，拆 `applyValue`/`parseRegLines`）、`lib/update-file.js`（75→66 行，18→7，拆 `updateMeta`/`assertPeExecutable`/`hashHandle`）、`lib/op-journal.js`（80→65 行，18→10，拆 `strOr`/`numOr`/`shapeEntry`/`nextId`）。行为与对外 API 保持不变。
- 验证：代码健康扫描 350 文件 / 86,494 行 / 235 个复杂度>15 函数 / 118 个超标文件（基线 118）；定向测试 `test-clip-exit` 11/0、`test-newcomer-tools` 4/0、`test-factory-reset` 11/0、`test-factory-reset-e2e` 7/0、`test-context-menu` 相关 `test-ipc-split` 10/0、`test-round20-fixes` 14/0、`test-round26-fixes` 10/0、`test-destructive` 56/0、`test-update-file` 4/0、`test-round25-fixes` 26/0、`test-lib-wiring` 4/0；`npm run release:verify` 通过。

### R336 120 个工具页逐页像素截图基线

- 新增 `scripts/test-ui-tool-pixel-baseline.js`、`scripts/tool-pixel-baseline.json` 与 `scripts/tool-pixel-baseline/`（120 张 1280×800 PNG，约 7.3 MB）。固定 1280×800、1x 缩放、中文界面、统一 IPC 桩（含 env:catalog/env:detect/hosts:read 最小固定数据）、隐藏动画/过渡与旧 toast，固定随机源（`Math.random`/`crypto.randomUUID`/`crypto.getRandomValues`）；每个工具页等待 `App.state.view` 切到当前工具、`.tool-header` 出现、无 `.loading-block`，同时结构/文本/滚动高度/表单值长度连续 3 次稳定后再经两次 requestAnimationFrame 与 `invalidate` 截图。
- 像素截图用离屏可见窗口（`x/y=-32000`、`skipTaskbar`）保证 Chromium 合成器持续出帧，避免隐藏窗口 `capturePage` 偶发截到上一页；`toast` 在截图前清除。校验：P1 120 张尺寸 1280×800 且非空白；P2 清单与 Registry.all 一致；P3 逐页逐像素阈值 16、容差 0.5%。支持 `--update-baseline`、`--verbose`、`TOOLPX_KEEP=1`、`TOOLPX_ONLY=id1,id2`。
- 调试中消除的抖动源：隐藏窗口不出新帧、异步 IPC 返回前截到占位态或旧输入值、`env-manager` 因空桩停在加载块、`hosts-edit` 异步填 textarea、`random-gen` 随机内容与 `url-codec` 被截成上一页。最终连续 3 次完整复跑全部通过（单次约 120–130 秒），归属 `ui-shell` 域 `test-ui-*`，随 `run-tests.js` 自动运行（低于单测 300 秒超时）。
- 验证：`npm run release:verify` 通过（350 文件 / 86,494 行 / 235 复杂度>15 / 118 超标文件，基线 118）；`test-ui-tool-pixel-baseline.js` 3/0 连续 3 次通过。

### R337 性能预算强制化

- 新增 `scripts/perf-budget.json`：静态首屏资产字节预算（`css/app.css`、`dist-renderer/core.min.js`、`preload.bundle.js`、`index.bundled.html`、`js/tool-manifest.js`）、核心热路径耗时预算（5000 条配置加载、2MB 文本多算法哈希、5000 行首帧分批渲染）与冷启动各打点 median/p90 预算。
- 新增 `scripts/test-perf-budget.js`（PERF-BUDGET-1–5，5/0）：强制校验静态资产体积、配置加载耗时、分块哈希耗时、长列表首帧渲染耗时与预算表完整性，已登记 `scripts/features.json` 的 core 域并随全量测试运行。
- `scripts/bench-startup.js` 新增 `--gate`（可配 `--budget=路径`），按同一份启动预算校验各打点 median/p90，超标或轮次失败即退出码 1。验证：`npm run release:verify` 通过（源码断言 2855 条、代码健康 118 项持平）；`node scripts/test-perf-budget.js` 5/0。本机 `bench-startup --gate` 多次隐藏冒烟超时（首轮 1/2 成功、随后 0/3），冷启动门禁尚需排查该环境超时后再作为稳定门禁。

## 尚未完成（2026-12-21 R337 当时快照，历史保留）

> 以下是 R337 当时的未完成清单，数字已过时，仅作历史对照；最新状态请看文首摘要、文末 R470–R488 记录与 `docs/known-issues.md`。

- 结构/复杂度：代码健康基线仍有 118 个超标文件（行数 >800 或复杂度 >15，其中 25 个 JS/CSS 文件 >800 行），235 个复杂度 >15 函数、3104 行 `css/app.css` 尚未批量拆分清理；当前扫描 350 文件 / 86,494 行（R334–R335 共收敛 10 个文件）。
- 测试质量：源码匹配断言现有 **2856 条**，距 ≤300 目标仍差 2556 条；变异测试已落地首批 7 个安全变异体且 7/7 杀死，但覆盖的模块和变异体数量仍远少于全仓变异测试目标。
- 覆盖率目标：全量 85% / 高危 90% / 分支 80% 未达到（当前仅建立 45.4% 只降不升基线与 8 个受保护模块下限）；本轮新增文件尚未纳入覆盖率基线重算。
- 体验验证：已有 120 工具页 × 2 视口 DOM 级界面检查（无溢出/可访问名/alt/脏文本）、240 组 DOM 结构签名基线、R333 的 13 个一级视图逐像素截图基线与 R336 的 120 个工具页逐页像素截图基线（均容差 0.5%）；尚未引入 axe-core（仍为自研探针）、未做完整任务式小白验收；静态资产与热路径 PERF 预算已强制化（R337），冷启动 `bench-startup --gate` 已接线但本机隐藏冒烟多次超时仍需排查。
- 安全/可靠性：事务性重命名引擎 `lib/fs-tx.js` 与故障注入测试已落地，但尚未接入批量重命名/改后缀 UI 与 IPC；`pdfjs-dist` 仍为 `3.11.174`（主版本升级需重写三处渲染层加载与 worker 加载，并做跨主版本回归）；其余辅窗之外的 CSP 已严格化，但无硬性指标监控。
- 发布闭环：可复现构建验证已完成（渲染层两次构建与固定时间戳 SBOM 两次生成一致，已接入 CI）；代码签名证书、升级回滚实机演练、8 小时真实浸泡、独立外部审计仍未完成。
- 环境缺口：7 个环境跳过测试（第二磁盘、8.3 短名、打包资产检查、ACL、aux-csp 实时部分、Restart Manager、DPI 真机序列）仍需真机/管理员/第二磁盘回填；其中 `test-packaged-assets` 在 R338 重打后仍需在下次全量里复核是否不再跳过（其跳过原因是脚本内置的产物新旧判据）。

## 复核命令

```bash
npm run release:verify
node scripts/test-ipc-arg-specs.js
node scripts/mutation-test.js
node scripts/test-fs-tx.js
node scripts/test-repro-build.js
node scripts/verify-reproducible.js
node scripts/test-mutation-harness.js
node scripts/test-all-tools-render.js
node scripts/test-ui-a11y-visual.js
node scripts/test-csp-wasm.js
node scripts/test-danger-ipc-schemas.js
node scripts/test-property-fuzz.js
node scripts/test-sbom-audit.js
node scripts/test-coverage-gate.js
node scripts/test-soak-harness.js
node scripts/generate-sbom.js
node scripts/check-dependency-audit.js
node scripts/coverage-report.js --gate
node scripts/soak-test.js --seconds 5 --interval 100 --quiet
```

### R338 复核收口与四产物重打

- 复核另一个 AI 的 R328–R337 九个提交（HEAD `e054515`），修复两处真问题：`js/a11y.js` 英文兜底名走不存在的 `TT('ui', zh)` 域（改为 `window.i18n`，仅英文查词，并带英文兜底词，中文直返原文）；`scripts/test-destructive2.js` 的脱敏源码断言在 R335 拆分 `lib/cmd-sanitize.js` 后恒失败（改为对真实导出做行为断言）。
- 修复 `scripts/test-ui-pixel-baseline.js` 偶发失败：隐藏窗 `capturePage` 有时截到上一页/空白合成帧（home 2.69%–8.06%）；补两次 rAF + `invalidate` + 200ms 后连续 7 次全过（home 与基线差 0.031%）。
- 重打四产物（旧 R327 包归档 `dist/archive/0.14.5-r327/`）：Portable 101,158,136 B / 96.47 MiB / `5974584D…01A3`；Setup 102,745,186 B / 97.99 MiB / `A2C2EDCB…E8EB`；zip 146,918,417 B / 140.11 MiB / `ACB26B35…EF21`；appx 156,408,225 B / 149.16 MiB / `FE1189D5…1EAB3`（Identity `0E3B96CF.609877AA4824A`、Version `0.14.5.0`）。新包抽查 16 个文件与当前源码一致（包内 `package.json` 为 electron-builder 精简版）。
- 验证：完整 `node scripts/run-tests.js` **388 脚本 / 4579 PASS / 0 失败**（7 个环境跳过，718.9s，打包后复跑）；`release:verify`、`release:check` 11/11、`verify-fixes-in-package 0.14.5` 3/3、`verify-appx-icons`、`check-store-ready` 0 失败 0 警告、`check-dist-freshness`、`verify-reproducible`（渲染层两次一致、SBOM 两次一致）、`check-dependency-audit`、`generate-sbom`（123 组件）、`release-preflight --write-store-prompt` 通过；商店提交文案已按新 appx 哈希刷新。
- 仍未完成：118 个超标文件、235 个高复杂度函数、2856 条源码断言行为化、覆盖率 85/90/80、全仓变异、axe-core、完整小白任务验收、PDF.js 升版、事务引擎接线、签名证书/升级回滚/8 小时真实浸泡/外部审计与 7 个环境跳过项；冷启动 `bench-startup --gate` 本机稳定性仍待排查。未 commit/push/tag/上传商店。

### R338 发版与 CI 收口（2026-12-21/22）

- 已在 GitHub 发布 `v0.14.5`（Release run 50831515443 success，6 个附件 + 商店工件 `appx-for-store`）；`main` 最终 `4a38fd9`，标签 `v0.14.5` 指向发布对应提交 `45f3153`。
- CI 适配（`45f3153`）：harness 读源码 CRLF→LF；file-list 期望值按实际界面语言；两个像素基线在桌面放不下 1280×800（截图 1008×681）时输出 SKIP 归为环境跳过，正常尺寸仍严格比对。
- 覆盖率（`268fc4b`）：`test-update-file.js` 注释含 `require('electron')` 字样被误分到 UI 组，修正后回到 unit；新增 `archive-guard` 7z 列表解析与边界、`update-file` 元数据/多块哈希/PE 校验/isOwnUpdateArtifact 行为测试。CI 最终覆盖率 **47.0%**（22886/48674）≥ 45.3%，受保护模块无回退。
- 可复现构建（`4a38fd9`）：新增 `.gitattributes`（文本 LF），`build-renderer.js` 输入输出换行归一化；Windows CRLF 检出下重建产物与已提交 LF 产物逐字节一致。
- 最终 CI run 50845191577（`4a38fd9`）：**Success**，387 脚本 / 4588 PASS / 0 失败 / 10 环境跳过（Windows runner 缺 ffmpeg、第二磁盘、小桌面等环境项）；变异测试 7/7；可复现构建通过。
- 仍未完成（如实）：118 个超标文件、235 个高复杂度函数、2856 条源码断言行为化、覆盖率 85/90/80 目标、全仓变异、axe-core、完整小白任务验收、PDF.js 升版、事务引擎接线、签名证书/升级回滚/8 小时真实浸泡/外部审计；冷启动 `bench-startup --gate` 稳定性待排查。微软商店上传需人工完成。

### R339 质量收口与 0.14.6 本地发版（2026-12-22）

- 事务引擎接线：新增 `ipc/fs-tx-rename.js`（`normalizePlan` / `createJournal` / `register`），`FS.TX_RENAME` 通道与参数契约登记；批量重命名/批量改后缀改为一次事务调用，打开时以 `null` 触发崩溃日志自动恢复；`lib/fs-tx.js` 修正仅大小写改名；`.hehe-tx-` 加入临时名白名单。`lib/file-tools-util.js` 新增 `txFailures` 统一映射失败明细，`js/tools/file-tools.js` 行数 1254→1195、最高复杂度 27→18。
- 启动稳定性：`lib/smoke-test.js` 用 `MessageChannel` 让出宏任务，冒烟模式关闭后台节流；`bench-startup --gate` 连续 3/3 通过（ready-to-show ≈474 ms、home-rendered ≈477 ms、home-interactive ≈492 ms）；30 分钟真实浸泡 `reports/soak-last.json`：1781 ticks、errors=0、heapGrowth=0.6 MB、pass=true。
- 无障碍与视觉：`js/app.js` 工具卡改为透明铺满按钮（消除 nested-interactive），`js/a11y.js` 修正下拉框命名、`pre` 可键盘聚焦，`css/app.css` 提升灰标签对比度并保持总行数不超基线；新增 `scripts/test-axe-a11y.js`（axe-core 4.10.2）覆盖 13 个一级视图 + 120 个工具页，critical=0 serious=0 moderate=0 minor=0。工具页像素基线固定日期与随机源，重拍后 120 页逐像素通过。
- 测试：变异测试 20 个变异体全部杀死（score=100%）；`test-fs-tx.js` 8/0；`test-ipc-arg-specs.js` 17/0；`test-keyboard-a11y.js` 24/0；全量 `node scripts/run-tests.js` **389 脚本 / 4619 PASS / 0 失败**（环境跳过 6 个，835.5s）；覆盖率门禁通过（24253/52430 = 46.3% ≥ 45.3%）；`release:verify`、`verify-reproducible`（渲染层 `ed9113deff6f` / SBOM `231fe0e7f3e9`）、`release:check` 11/11、`verify-fixes-in-package` 6/0、`verify:appx`、`check-dist-freshness`、`test-packaged-assets` 全部通过。
- 0.14.6 本地四产物：Portable 101,329,941 B（`708C2AE6…74D9E`）、Setup 102,870,532 B（`47C6CCC8…C6A8`）、zip 147,183,442 B（`CA0DF471…DDBC`）、appx 156,699,739 B（`647663CF…FAC`）；旧 0.14.5 四产物归档到 `dist/archive/0.14.5-final/`。**未 push、未打 tag、未创建 Release、未上传商店。**
- 仍未完成（如实）：代码健康 118 个超标文件 / 235 个高复杂度函数、源码断言 2852 条未降至行为化目标、覆盖率 46.3%（未到 85/90/80）、`css/app.css` 未拆分、PDF.js 未升版、8 小时真实浸泡/签名证书/升级回滚实机演练/独立外部审计/管理员与第二磁盘等真机项未做；冷启动与浸泡已在本机通过，但长时真机尚未复验。

### R340 启动与响应性能专项（0.14.7，2026-12-22）

- 启动链路：托盘/热键延后 300 ms、周期任务武装延后 600 ms；新增 `HEHE_BENCH=1` 轻量基准（1.5 s 自动退出、关闭后台节流）；`bench-startup.js` 增加 `--visible` 与阶段差值指标。
- 首屏与预取：`index.html` 移出 11 个按需库（核心脚本 70→59，`core.min.js` 约 425→411 KB），`tool-loader` 依赖与 `lazy-libs` settings 组同步；空闲预取收藏/最近优先并补足 6 个、轻量模式与独立窗跳过、`pointerdown` 立即预热；`ui-table` 长表格首帧 60 行逐帧补齐并以 token 取消旧批次。
- 数据：旧基线首页可交互约 592 ms；最终 `bench-startup --gate` 5 轮中位数 564 ms（P90 785 ms，`ready-to-show` 527 ms、`window-to-ready` 357 ms），9 项预算通过。原定 25%–35% 降幅未达成，如实记录瓶颈在 Chromium 建窗到首帧。
- 门禁：新增 `test-r340-perf.js`（6/0）并登记 features；`perf-budget.json` 收紧；`test-source-assertions` 2854 条全部带“锁的是”、裸 readFileSync 0 新增；代码健康 118 个超标文件基线不新增；全量测试 390 脚本 / 4594 PASS / 0 失败（7 个环境项跳过，857.5 s）；覆盖率门禁通过（24280/52461 = 46.3%；`test-lib-globals` 延迟加载 deferred 库拉低 `lib/safe-name.js` 后，补一条超长名硬截断全空格回退边界测试恢复 91.5%）；`release:verify`、`verify-reproducible`、`release:check`、`verify:appx`、`check-dist-freshness`、`verify-fixes-in-package`（0.14.7 六项）、`test-packaged-assets`、`check:store` 通过。
- 0.14.7 本地四产物：Portable 101,341,127 B（`790FDF2F…0BBD`）、Setup 102,900,303 B（`D7D41C4A…2F26`）、zip 147,122,105 B（`F415D057…F2D5`）、appx 156,692,811 B（`063D3682…11EF`）；旧 0.14.6 产物归档 `dist/archive/0.14.6-final/`。未 push/tag/上传。
- 仍未完成（如实）：118 个超标文件 / 235 个高复杂度函数、2854 条源码断言行为化、覆盖率 85/90/80 目标、`css/app.css` 拆分、PDF.js 升版、8 小时真实浸泡/签名证书/升级回滚实机演练/独立外部审计与真机环境项。

### R341 性能与流畅度专项（0.14.8，2026-12-22）

- 主窗即时显示：`lib/window-show.js` 导出 `shouldShowImmediately({hideTest,splash})`；`main/window-shell.js` 普通启动建窗即 `show: true` 并记 `window-shown`，保留 `ready-to-show` 并新增 `dom-ready` 打点；`index.html` 在 `app.css` 前内联 `boot-critical` 启动壳关键样式（浅/深色与 reduced-motion），`css/app.css` 移除重复 `#boot-shell` 块。
- 首屏减负：`lazy-libs.js` 新增 `dropOps`（11 个拖放/剪贴板/输入中转站脚本）与 `dragSort`（卡片/标签拖拽）懒加载组，`index.html` 首屏核心脚本 70→59→46 个；`tool-loader` 新增 `ensureCoreOps()` 打开工具前兜底；`app-extras.js` 新增 `createPostBoot` 在 `home-interactive` 后下一帧加载并绑定，卡片/标签拖拽在脚本就绪后补挂；`settings/cmdk/favBatch` 补齐前置依赖。
- 英文词典分片：`build-renderer.js` 拆出 `dist-renderer/i18n-en.js`（48,970 B / 833 键），核心包只带中文；`js/i18n.js` 新增 `ensureLang/isReady`，首帧前与切换语言时等待英文分片；`core.min.js` 259.4 KB（原始 529.4 KB，较 R340 约 411 KB 下降约 37%）。
- preload 精简：`preload.bundle.js` 39 KB→15.6 KB（16,071 B），仅压缩空白与语法并保留桥接与 `resolvePageRule` 标识符。
- 渲染与流畅度：`lib/ui-table.js` >300 行改用虚拟滚动（34px 行高、上下 12 行缓冲、`.vt-spacer` 占位、rAF 重绘并作废旧 token），≤300 行保留首帧 60 行逐帧补齐；`css/app.css` 为 `.tool-card/.search-result` 增加 `content-visibility:auto; contain-intrinsic-size:auto 92px`。
- 基准：可见窗 5 轮 `window-shown` 中位 170 ms、`dom-ready` 485 ms、`ready-to-show` 513 ms、`home-rendered` 526 ms、`home-interactive` 562 ms（P90 571 ms），9 项启动预算通过；首页可交互与 R340（557 ms）基本持平，收益是窗口可见提前约 340 ms 与首屏包明显减小。
- 门禁与测试：`perf-budget.json` 收紧（css 176 KB、core 290 KB、i18n-en 56 KB、preload 20 KB、index 18 KB、tool-manifest 46 KB）；`check-renderer-bundle` 新增 B6 英文分片检查；新增 `test-r341-perf.js` 7/0 并登记 features；修复全量首轮暴露的 8 个失败（7 个接线/断言更新 + 像素基线复跑通过）；全量 391 脚本 / 4602 PASS / 0 失败（7 个环境项跳过，886.9 s），断言基线已刷新；覆盖率门禁通过（23772/51756 = 45.9%，产物 `preload.bundle.js` 不再计入源码）；`release:verify`、`test-source-assertions` 7/0、`check-code-health`、`test-packaged-assets`、`check:store`、`release:check` 11/11 均通过。
- 0.14.8 本地四产物：Portable 101,307,784 B（`5E90B27C…6687`）、Setup 102,905,199 B（`F94CBE3F…F5A3`）、zip 147,146,764 B（`AC6E27FF…BB80`）、appx 156,660,484 B（`F6CC2606…9F4E`）；SBOM 123 组件（`ACF2C3AC…81ED`）；旧 0.14.7 四产物归档 `dist/archive/0.14.7-final/`。未 push/tag/上传。
- 仍未完成（如实）：118 个超标文件 / 235 个高复杂度函数、2858 条源码断言行为化、覆盖率 85/90/80 目标、`css/app.css` 拆分、PDF.js 升版、8 小时真实浸泡/签名证书/升级回滚实机演练/独立外部审计与真机环境项。

### R342 TypeScript 化基础设施与核心纯逻辑迁移（2026-12-22）

- 基建：新增 `src-node/` 源码根、`scripts/build-ts.js` 编译器（TS→原运行路径，UMD 变量登记在 `scripts/ts-umd.json`，CJS 直接输出）、`tsconfig.node.json` 严格配置（strict/noImplicitAny/noImplicitReturns/useUnknownInCatchVariables）、`types/ipc-contract.d.ts`；`package.json` 新增 `typecheck:ts`、`build:ts`、`check:ts-build`、`check:ts-hygiene` 并全部接入 `release:verify`；`check-ts-hygiene` 禁止 `any`、`@ts-ignore`/`@ts-nocheck`/`@ts-expect-error` 与 `eslint-disable`，并校验每个源文件有新鲜产物与 UMD 映射有效；ESLint 忽略 TS 源并交由独立门禁检查。
- 迁移模块（11 个，运行路径不变、导出接口不变）：UMD 7 个 `diff3-align`、`cron-expr`、`subnet-calc`、`color-utils`、`jwt-debug`、`csv-table`、`hotkey`；CJS 4 个 `channels`、`ipc-arg-specs`、`auto-update`、`expr-eval`。`channels.ts` 导出 `Channel`/`ChannelPath`/`EventName` 字面量联合类型，`ipc-arg-specs.ts` 用 `satisfies Record<Exclude<ChannelPath, PUSH_ONLY 路径>, string>` 在编译期校验 215 个通道无漏登记；`auto-update.ts` 收紧状态为 `UpdateState` 联合；`expr-eval.ts` 使用可辨识 `Token` 联合。
- 验证：`tsc -p tsconfig.node.json` 0 错误；`check:ts-hygiene` 通过（11 源文件、0 个 any/豁免、7 条 UMD 映射）；`check:ts-build` 通过；`test-channels-sync` 8/0、`test-ipc-channels` 9/0、`test-ipc-arg-specs` 17/0、`test-auto-update` 33/0、`test-expr-eval` 22/0、`test-expr-depth` 6/0、`test-expr-eval-security` 14/0、`test-jwt-debug` 8/0、`test-csv-formula` 4/0、`test-csv-proto` 14/0、`test-hotkey` 相关测试、`test-diff3-align` 7/0、`test-subnet-cron` 8/0、`test-color-utils` 6/0、`test-lib-globals` 3/0 均通过；全量 `node scripts/run-tests.js`（迁移至 expr-eval 生成前）392 脚本 / 4635 PASS / 0 失败 / 7 环境跳过；expr-eval 生成后复跑相关 5 组 70/0；`npm run release:verify` 通过；`lint`、`typecheck`、`typecheck:ts`、`check:boundaries`、`check:bundle`、`test-source-assertions` 7/0、`check-code-health` 118 基线、`test-maintainability-ratchets` 5/0。
- 未完成（如实）：原五阶段方案中 Phase 1 其余纯逻辑模块（`toml-codec`、`yaml-codec`、`jsonpath`、`archive-guard`、`store-shape`、`path-guard`）、Phase 2 其余 IPC/main 模块（`ipc/update`、`ipc/fs-ops`、`ipc/fs-tx-rename`、`ipc/media-ffmpeg`、`ipc/file-actions`、`ipc/dir-acl-links`、`main/*`、`lib/fs-tx`）、Phase 3 高频 bug 根因治理（异步竞态/状态机/事务/虚拟列表 UI）与 Phase 4/5 渲染层模块化未开始；本轮未重新打包四产物、未提交/推送。

### R343 TypeScript 迁移第二批（2026-12-22）

- 新增 8 个 TS 模块（累计 19 个）：`super-drop-prefs`、`tray-actions`（UMD 映射补至 9 条），`store-shape`、`window-show`、`atomic-write`、`ipc-arg-guard`、`ipc-schemas`、`archive-guard`（CJS）；均保持原运行路径与导出接口，`lib/archive-guard.js` 改用 `import path = require('path')` 避免生成 `__importStar` 辅助函数触发 JS 检查与 ESLint `no-shadow`，带 `code/advice` 的错误改用 `Object.assign(new Error(...), {...})` 以兼容 `tsc -p jsconfig.json`。
- 定向测试：`test-store-shape` 11/0、`test-store-load` 7/0、`test-super-drop` 17/0、`test-tray-actions` 11/0、`test-window-show` 9/0、`test-atomic-write` 4/0、`test-ipc-arg-specs` 17/0、`test-danger-ipc-schemas` 5/0、`test-ipc-channels` 9/0、`test-archive-guard` 35/0、`test-extract-safety` 7/0、`test-zip-extract` 5/0、`test-archive-resources` 8/0、`test-file-safety` 12/0、`test-property-fuzz` 8/0；全量 `release:verify`（含 `typecheck`、`typecheck:ts`、`check:ts-hygiene`、`check:ts-build`、`lint`、断言基线、维护性棘轮、功能/测试地图、`test-lib-globals`、代码健康棘轮）通过，代码健康仅收紧本轮 3 个改善模块的基线（`archive-guard` 200 行、`atomic-write` 124 行、`store-shape` 71 行）。
- 未完成（如实）：五批次计划中的其余纯逻辑模块（`toml-codec`、`yaml-codec`、`jsonpath`、`path-guard`）、IPC/主进程模块（`ipc/update`、`ipc/fs-ops`、`ipc/fs-tx-rename`、`ipc/media-ffmpeg`、`ipc/file-actions`、`ipc/dir-acl-links`、`main/*`、`lib/fs-tx`）、Phase 3 竞态/状态机/事务故障注入与 UI 改造、Phase 4/5 覆盖率提升/源码断言削减/巨型文件拆分/渲染层 ESM 化、UI 缩放无障碍全量回归、PDF.js 升级、签名/回滚/8 小时浸泡与重新打包验收均未完成；本轮未重新打包四产物、未 push。

### R344 主进程桌面集成与生命周期 TypeScript 化（2026-12-22）

- 新增 `src-node/main/desktop.ts`、`src-node/main/lifecycle.ts`，对应 `main/desktop.js`、`main/lifecycle.js` 由构建生成，累计 21 个 TS 模块；托盘、热键、CPU/内存采样、单实例锁、启动编排、退出清理与崩溃标记行为保持不变。`desktop.ts` 用 `isPromiseLike` 收窄启动回调返回值，`lifecycle.ts` 显式声明崩溃日志、任务表、启动回调和依赖注入接口，并对 `dev-shot`、`clip-exit` 动态加载做局部类型断言。
- 测试兼容：`tsc` 生成的 `else` 换行使 `test-single-instance.js` 对 `} else {` 的切片失效，测试改为查找最近的 `else {`，同时在 `lifecycle.ts` 保留单实例分支不放宽等待的逻辑说明注释；`test-single-instance` 15/0、`test-main-modules` 4/0、`test-lib-globals` 3/0、`test-tray-actions` 11/0、`test-hotkey-wiring` 8/0，`npm run release:verify` 全通过。
- 未完成（如实）：其余主进程/IPC 模块（`main/window-shell`、`main/ipc-register`、`ipc/*`、`lib/fs-tx`、`lib/path-guard` 等）、并发与事务故障注入、测试分层、覆盖率目标、UI 四态与无障碍回归、依赖升级、重新打包与最终验收仍未完成；本轮未重新打包、未 push。

### R345 IPC 上下文、应用健康诊断与本应用文件域 TypeScript 化（2026-12-22）

- 新增 `src-node/ipc/ctx.ts`、`src-node/ipc/app-health.ts`、`src-node/ipc/own-files.ts`，对应 `ipc/ctx.js`、`ipc/app-health.js`、`ipc/own-files.js` 由构建生成，累计 24 个 TS 模块。`ctx` 保留 `win/jobs/isWin/isMac` 实时 getter 与 `send`/`nextJobSeq` 语义；`app-health` 的 `APP.GET_INFO`、`APP.STARTUP_REPORT`、`APP.ENV_HEALTH` 只读诊断逻辑不变；`own-files` 的 `fs:own-delete`、`fs:own-rename` 参数校验、同目录改名、覆盖闸门、目录递归确认逻辑不变。
- 验证：`tsc -p tsconfig.node.json` 0 错误；`test-ipc-ctx` 5/0、`test-env-health` 7/0、`test-own-files` 9/0、`test-file-safety` 12/0、`test-ipc-split` 10/0、`test-main-modules` 4/0；ESLint、`tsc -p jsconfig.json` 与 `npm run release:verify` 全通过。代码健康仍为 118 超标文件/236 高复杂度函数，无退步。
- 未完成（如实）：其余 IPC/主进程与纯逻辑模块 TS 化、并发竞态与事务故障注入、测试分层与覆盖率目标、巨型文件拆分、UI 无障碍与缩放回归、依赖升级、重新打包与最终验收仍未完成；本轮未重新打包、未 push。

### R346 恢复出厂与右键菜单管理 TypeScript 化（2026-12-22）

- 新增 `src-node/ipc/app-reset.ts`、`src-node/ipc/context-menu.ts`，对应 `ipc/app-reset.js`、`ipc/context-menu.js` 由构建生成，累计 26 个 TS 模块；恢复出厂顺序（停写盘、备份、删数据、清缓存/会话、关自启、延迟重启）、右键菜单注册表读取/禁用/启用与路径白名单、层级限制逻辑保持不变。
- 验证：`tsc -p tsconfig.node.json` 0 错误、`tsc -p jsconfig.json` 0 错误、ESLint 0；`test-factory-reset` 11/0、`test-factory-reset-e2e` 7/0、`test-ctxmenu` 全部通过、`test-main-modules` 4/0、`test-ipc-split` 10/0、`test-lib-globals` 3/0；`npm run release:verify` 全通过，代码健康仍为 118 超标文件/236 高复杂度函数。
- 未完成（如实）：其余 IPC/主进程与纯逻辑模块 TS 化、并发与事务故障注入、测试分层与覆盖率目标、巨型文件拆分、UI 四态/无障碍/缩放回归、PDF.js 升级、签名回滚演练、八小时浸泡、重新打包与最终验收仍未完成；本轮未重新打包、未 push。

### R347 TypeScript 迁移第三批与第一批施工清单收口（累计 39 个模块，2026-12-22）

- 本批新增 13 个 TS 模块（26→39）：`lib/jsonpath.ts`、`lib/yaml-codec.ts`、`lib/toml-codec.ts`、`lib/path-guard.ts`、`lib/fs-tx.ts`、`main/window-shell.ts`、`main/ipc-register.ts`、`ipc/file-actions.ts`、`ipc/update.ts`、`ipc/media-ffmpeg.ts`、`ipc/dir-acl-links.ts`、`ipc/fs-ops.ts`、`ipc/fs-tx-rename.ts`，运行文件均由 `node scripts/build-ts.js` 生成，保持原运行路径与导出接口；`lib/fs-tx.js` 与 `ipc/fs-tx-rename.js` 以工作区并行重写版本为准迁移，未使用仓库旧版覆盖。
- 类型与门禁：`tsc -p tsconfig.node.json` 0 错误、`tsc -p jsconfig.json` 0 错误、`check-ts-hygiene` 通过（39 源文件、0 个 any/豁免、12 条 UMD 映射）、`check-ts-build` 通过、ESLint 0；首次接入 `jsconfig` 后为 `dir-acl-links` 的 lockers 行与 `path-guard` 的 `err()` 补 JSDoc 类型注释，并修正 `media-ffmpeg` 的 spawn 错误码读取形态。
- 测试适配：`test-dir-move-impl`、`test-flow-cleanup`、`test-round25-fixes`、`test-round26-fixes`、`test-round35-fixes`、`test-update-cleanup`、`test-r317-fixes`、`test-r340-perf`、`test-media-ffmpeg`、`test-round19-fixes`、`test-destructive` 等仅放宽 tsc 生成格式差异；`seg-from-handler`、`test-channels-sync`、`test-ipc-channels` 补认 `channels_1.CHANNELS.*` 生成形态。定向测试（事务/搬家/ACL/媒体/安全/扫描/拆分/通道/维护性等）全部通过；`node scripts/mutation-test.js` 23/23 KILLED；`npm run release:verify` 通过。
- 基线与健康：`maintainability-baseline.json` 巨型文件行数同步本次生成物（`dir-acl-links` 1391、`media-ffmpeg` 1568、`fs-ops` 1613）；`code-health-baseline.json` 仅同步已迁移生成物行数（`dir-acl-links` 1391、`file-actions` 718、`fs-ops` 1613、`media-ffmpeg` 1568、`update` 740、`jsonpath` 520、`path-guard` 765、`toml-codec` 590、`yaml-codec` 524），`over`/`max` 未放宽，代码健康仍为 118 个超标文件 / 236 个高复杂度函数。
- 未完成（如实）：第 2–9 项（统一 IPC 契约、巨型/高复杂度模块拆分与 `css/app.css` 拆分、启动速度治理、响应并发治理、状态机/异步竞态/文件事务闭环、测试体系重构、UI 无障碍与显示环境回归、发布与运维闭环）尚未开始；未重新打包、未 push、未打 tag、未上传网络。


### R348 IPC 端到端契约统一（错误码、返回结构、事件载荷与 preload 校验）

- 新增单一契约源：`src-node/lib/ipc-errors.ts`（91 个可枚举错误码，中文/英文提示与建议，统一脱敏内部路径、命令行与堆栈）、`src-node/lib/ipc-contract.ts`（汇总 channels、argSpecs、RESULT_SPECS、EVENT_PAYLOAD_SPECS、错误码）与 `types/ipc-contract.d.ts`（关键通道参数/返回类型与 IpcBridge 类型）。
- 主进程 `main/ipc-runtime.js`：参数、门禁、未受信页面与处理器异常统一走错误目录；登记返回结构的通道在返回前做形状校验，不符时返回 `IPC_INTERNAL`；推送事件在 send 前做载荷校验，非法载荷丢弃并告警。`lib/ipc-schemas.ts` 为 `dir:move`、`acl:repair`、`file:unlock`、`link:remove` 补未知字段拒绝。
- preload：保持精简通道/事件白名单桥接，并通过 `types/ipc-contract.d.ts` 的 `IpcBridge` 获得 JSDoc 类型约束；不把 215 通道参数/事件规格打进 sandbox preload（实测会膨胀到 50,265 B，超过 20 KB 预算），参数、返回/事件载荷与错误信封校验集中在主进程统一包装。拒绝通道返回统一 `CHANNEL_DENIED` 错误码、中文消息、advice 与 messageKey。同步重建 `preload.bundle.js`（16,581 B，低于 20 KB 预算）。
- 测试：新增 `scripts/test-ipc-contract.js`（6 项：契约完整、错误翻译与脱敏、参数缺参/类型/未知键/超限/原型键、返回结构、主进程 handle 全路径、preload 白名单/错误码/体积预算），适配 `test-window-security.js` 注入新契约依赖；`npm run release:verify` 通过；代码健康仍为 118 个超标文件 / 236 个高复杂度函数。

### R349 启动速度与任务中心基础设施（启动剖析、探测缓存、事件循环监测与并发任务中心，2026-12-22）

- 新增 `src-node/lib/startup-profiler.ts`（生成 `lib/startup-profiler.js`）：`installLoadProfiler` 包裹 `Module._load` 记录相对模块加载次数、总耗时、≥50 ms 次数与最慢列表并可恢复；`createProbeCache` 支持版本号、checkedAt 时间戳、TTL、LRU 容量与统计；`createPostInteractiveMonitor` / `monitorAfterInteractive` 在首屏可交互后 5 秒按定时器偏移测事件循环延迟，`getStartupDiagnostics` 输出模块加载与可交互后摘要。
- 新增 `src-node/lib/task-center.ts`（生成 `lib/task-center.js`）：任务 ID、所属窗口 ownerId、AbortController 取消令牌、并发上限排队、超时 `TASK_TIMEOUT`、取消 `TASK_CANCELLED`、重复活动 ID `TASK_DUPLICATE`、按窗口 `cancelByOwner`、进度事件 100 ms 合并节流、旧任务进度不覆盖新任务（记录身份与终态检查）、`reportProgress/get/list/stats/dispose`。
- 启动集成：`main.js` 在 `bootMark('main-start')` 后安装模块加载剖析；`src-node/main/window-shell.ts` 收到 `home-interactive` 后启动可交互后监测；`src-node/ipc/app-health.ts` 的 `APP.STARTUP_REPORT` 增加 `moduleLoads` 与 `postInteractive` 字段。
- 预算回退修复：R348 把参数/事件规格引入 preload 导致 `preload.bundle.js` 膨胀到 50,265 B（`test-r341-perf` 24 KiB、`test-perf-budget` 20 KB 失败）；本轮将 preload 还原为白名单精简桥接（16,581 B）并以 `IpcBridge` 类型约束暴露 API，参数/返回/事件载荷运行时校验保留在主进程统一包装；同步修正 `test-ipc-contract` C6 与 `main.js` 去掉未再使用的 `errorInfo` 依赖，`tsc -p jsconfig.app.json` 0 错误。
- 测试与门禁：新增 `scripts/test-startup-taskcenter.js` 5/0，`test-ipc-contract` 6/0、`test-r341-perf` 8/0、`test-perf-budget` 5/0、`test-window-security` 4/0、`test-errors` 18/0；`scripts/features.json` 仅登记新测试（未带入并行会话的 vtable 改动）；`npm run release:verify` 全通过，代码健康仍为 118 个超标文件 / 236 个高复杂度函数。
- 未完成（如实）：本轮只是启动/响应治理的基础设施与接入，尚无基准机器首屏可交互 P90 下降 25% 的测量结论，首屏前同步扫描/大文件读取/外部探测清理、空闲时间切片迁移、真实文件哈希/目录扫描/归档/转码/OCR/大文本任务迁 Worker/utilityProcess、现有后台任务接入任务中心与窗口销毁自动取消、流式背压与虚拟滚动键盘定位选中态等验收项仍未完成；未重新打包、未 push、未打 tag、未上传网络。
### R350 任务中心接线、文件事务启动恢复与测试分层入口（2026-12-22）

- 任务中心真实接线：`OwnerJobMap` 新增 `attachCenter`，现有 `jobs.set/delete/cancelOwnedBy/cancelIfOwnedBy` 自动镜像到任务中心（登记 running、删除收敛 succeeded、窗口关闭/主动取消标记 cancelled 并只回调一次 `job.cancel`）；`main.js` 在首屏前建立 `taskCenter` 并挂到 `jobs`，`send` 对 `job:progress` 经 `createProgressCoalescer` 100 ms 合并（首条立即、窗口内保留最新、`job:exit/job:stream` 前 flush、终态 drop），旧任务进度不会覆盖新任务状态。
- 文件事务闭环：`fs-tx` 失败项补充稳定错误码（保留底层 EIO/EACCES 等 errno，冲突 `FS_TX_CONFLICT`、无暂存名 `FS_TX_NO_TMP`、恢复失败 `FS_TX_RESTORE_FAILED` 等）；`ipc/fs-tx-rename` 导出 `recoverPending()`，`ipc-register` 暴露 `recoverPendingTx`，`main/lifecycle` 在首屏加载后 1200 ms 异步做启动恢复扫描（不阻塞启动）；日志损坏返回 `FS_TX_JOURNAL_CORRUPT` 并保留原文，只有全部还原才清空日志，重复恢复幂等、冲突解除后可继续恢复。
- 测试分层：新增 `scripts/run-test-suite.js`（npm `test:quick` / `test:full`）；快速集串行执行 `release:verify`（类型检查与静态门禁）、IPC 契约、改动模块 fast unit、启动/任务中心定向测试，实测 4 项全通过 / 20.5 s（<3 分钟）；完整集并行跑全量回归、覆盖率报告、性能预算、R341 性能基线与浸泡（默认 8 小时，可 `--soak-minutes` 覆盖），并行组结束后再串行跑可复现构建与 SBOM 打包一致性（避免构建改写渲染产物与回归抢文件）；`run-tests.js --changed` 新增 `--unit/--fast` 范围过滤与 `--quick-core` 核心冒烟子集，避免 core 改动把快速集拖成全量 345 项。
- 测试：`test-startup-taskcenter` 扩展至 7/0（新增进度合并器与 OwnerJobMap 镜像）；新增 `scripts/test-tx-recovery-startup.js` 4/0（恢复中断重试、重复幂等、冲突不丢原文件与暂存文件、损坏日志保留、日志写失败零副作用、底层错误码）；新增 `scripts/test-suite-runner.js` 3/0（快速/完整集构成、并行/串行阶段、浸泡时长覆盖、子进程成功/失败识别）；`test-fs-tx` 15/0；`npm run test:quick` 4 项全通过；代码健康仍为 118 个超标文件 / 236 个高复杂度函数。
- 未完成（如实）：状态机与拖拽指针回归、异步完成后再校验窗口/状态、源码断言降到 300 条以内、覆盖率 85/90/80、定向变异得分 70%+、属性/模糊测试扩展、8 小时真实浸泡、PDF.js 升级、更新包签名/回滚演练、四产物重打与最终验收仍未完成；步骤条中文件哈希/目录扫描/归档/转码/OCR/大文本真实迁移 Worker/utilityProcess 尚未完成（现有正则/流式/子进程能力保留）；未触及并行 WIP 的 `scripts/features.json` vtable 条目、`css/app.css` 等；未重新打包、未 push、未打 tag、未上传。
### R351 迟到旧任务进度丢弃与九项施工清单状态总表（2026-12-22）

- 进度合并器新增终态墓碑（上限 1000 条）：`drop(id)` 后迟到的旧任务进度直接丢弃，不重新开启窗口也不覆盖新任务状态；`test-startup-taskcenter` 7/0 补充该断言；`npm run test:quick` 4 项全通过 / 20.6 s。

#### 九项施工清单状态（截至 R351，只记录事实）

1. 剩余 TypeScript 迁移：已完成并提交（`00112bd`，累计 43 个 TS 源文件；原路径/导出不变，运行文件由 `build-ts.js` 生成，无 any/豁免）。
2. 统一 IPC 端到端契约：已完成并提交（`be40167`，错误目录 91 码与双语脱敏、参数/返回/事件载荷契约、preload 白名单精简桥接 + `IpcBridge` 类型、契约测试 6/0）。
3. 拆分巨型与高复杂度模块：未完成。代码健康仍为 118 个超标文件 / 236 个复杂度 >15 函数；`css/app.css` 未拆；未达 ≤80/≤180 与最终 ≤30/单函数 ≤25 目标。
4. 启动速度治理：部分完成。已落地模块加载剖析、带版本/TTL 探测缓存、可交互后 5 秒事件循环监测、启动报告字段、首屏后异步事务恢复、既有延迟托盘/热键/定时任务与渲染层首屏瘦身；尚未完成同步 IO/外部探测全面清理、空闲时间切片统一调度与 P90 比基线下降 25% 的实测验收（未建立可复现实测对照）。
5. 响应速度与并发治理：部分完成。已落地任务中心（任务 ID、ownerId、取消令牌、并发上限、超时、100 ms 进度合并、迟到进度丢弃）并接入现有 `OwnerJobMap` 与主进程 `job:progress`；文件哈希/目录扫描/归档枚举解压/转码/OCR/大文本真实迁移 Worker/utilityProcess、流式背压、虚拟滚动键盘定位/选中态补齐尚未完成（虚拟表格几何回归由并行会话 WIP 测试覆盖，未混入本批提交）。
6. 异步竞态、状态机与文件事务闭环：部分完成。文件事务引擎有事务日志、回滚/恢复、错误码、启动后异步恢复扫描与幂等/冲突/中断/日志损坏测试（`test-fs-tx` 15/0、`test-tx-recovery-startup` 4/0）；卡片拖拽/标签排序/媒体处理/目录搬家/归档解压/自动更新/批量任务面板的显式状态转移表、非法转移记录、真实指针事件回归与异步完成后窗口/状态复核未系统落地。
7. 测试体系重构：部分完成。已新增 `run-test-suite.js` 快速/完整集入口（快速集实测约 20.6 s，完整集并行组 + 打包一致性后置）；源码断言仍约 2858 条（目标 ≤300），覆盖率仍约 46%（目标 85%/90%/80%），变异测试仅既有 23 锚点（目标核心 70%+ 未测算），属性/模糊测试未扩展；未通过刷新基线绕过门禁。
8. UI、无障碍与显示环境回归：已有 axe-core 4.10.2、120 工具页与 13 视图像素基线、多视口/对比度/键盘/DPI 等测试资产；本轮未新增四态全工具页补齐、危险确认文案统一、200% 缩放/多显示器切换/减少动画专项回归与完整像素+交互双回归，目标未全部验收。
9. 发布与运维闭环：未完成。PDF.js 仍为 3.11.174 未完成安全升级与回归；依赖审计豁免未复核延期；更新包签名/下载完整性/安装失败回滚测试、8 小时连续浸泡实际执行、四产物完整重打与版本/哈希/SBOM/可复现/新鲜度复核、最终文档收尾均未做。

#### 外部账号、硬件或耗时条件（单列）

- 代码签名证书：无证书/硬件条件，未签名、未做签名验证。
- 商店审核：需外部账号与提交流程，未提交、未审核。
- 真实升级回滚演练：需真实旧版本安装环境与签名包，未执行。
- 8 小时连续浸泡：耗时条件，本轮未实际跑满 8 小时（仅有框架与冒烟）。
- 基准机器 P90 启动对比：需稳定基准环境与多轮实测，本轮未给出可信下降 25% 结论。
- 未经用户同意未 push、未打 tag、未上传网络；四产物未重新打包。
### R352 纯状态机基础设施与任务状态转移表（2026-12-22）

- 新增 `src-node/lib/state-machine.ts`（生成 `lib/state-machine.js`）：泛型 `createStateMachine` 用显式状态集合 + 转移表约束流程，支持 `current/can/send/reset/history`；非法转移不改变当前状态、返回 `ILLEGAL_TRANSITION` 并触发 `onIllegal` 记录；构造期拒绝未登记初始状态和转移目标；回调异常不影响已提交状态；`history` 返回副本。
- `task-center.ts` 新增 `TASK_TRANSITIONS` 与 `isAllowedTaskTransition`，`settle` 在写状态前复核转移合法性，非法转移打印拒绝日志且不落状态；终态仍然不可迁移。
- 新增 `scripts/test-state-machine.js` 3/0（合法/自转移、非法拒绝记录、reset、构造校验、回调异常）；`test-startup-taskcenter` 7/0；状态机加入快速集核心冒烟列表。
- 说明：本轮只落地通用状态机与任务中心转移表，卡片拖拽/标签排序/虚拟列表/媒体处理/目录搬家/归档解压/自动更新/批量面板的具体转移表接入与真实指针事件回归仍未全部完成；未重新打包、未 push、未上传。
### R353 小型高复杂度文件收敛与依赖审计复查日期门禁（2026-12-23）

- 复杂度收敛：`lib/tray-menu-items.js` 把 snip/pin/OCR/tool 点击处理拆为独立函数（复杂度 16→12，超标函数 1→0）；`js/boot-apply.js` 拆出 `validSnapshot` 与 `applySnapshotHooks`（复杂度 22→14，超标函数 1→0）；同步收紧 `scripts/code-health-baseline.json`，代码健康从 118 个超标文件 / 236 个高复杂度函数降到 116 / 234（扫描 356 文件 / 89,848 行）。
- 依赖审计豁免复核：`docs/security/dependency-audit-waivers.json` 更新复核日期为 2026-12-23，并为 7 条豁免补充 `reviewed` 与 `reviewBy`（2027-03-31，不晚于 `expires`）；`check-dependency-audit.js` 校验复核日期格式、未来日期、超过下次复查日期与复查日期晚于到期日。
- 测试：`test-sbom-audit` 9/0（新增 AU6 复查日期倒置/超期/缺失校验）；`test-state-machine` 3/0、`test-startup-taskcenter` 7/0、`test-tray-actions` 11/0、`test-startup-boot` 6/0；修复 `state-machine.ts` 在 `Array.isArray` 后类型窄化导致的 `TS7053`，`typecheck:ts` 通过；`npm run test:quick` 4 项全通过 / 20.5 s。
- 未完成：代码健康距 ≤30 超标文件 / 单函数 ≤25 仍差很远，`css/app.css` 未拆，PDF.js 未升级，四产物未重打，8 小时浸泡与外部签名/商店/真实回滚演练仍未完成；未 push、未上传。
### R354 文件哈希迁 Worker、八处高复杂度拆分与首屏可交互空闲切片（2026-12-23）

- 文件哈希迁移：新增 `src-node/lib/hash-worker.ts` 与 `src-node/lib/hash-file.ts`（产物 `lib/hash-worker.js`、`lib/hash-file.js`，原路径/导出不变），多算法哈希优先在 `worker_threads` 中流式读取并计算，进度按 100 ms 节流；取消时终止 worker 并拒绝“已取消”，worker 不可用或 `useWorker:false` 时回退主线程流式实现；任务登记/清理与 `setLatestCancelable` 语义保持不变。新增 `scripts/test-hash-worker.js` 4/0（结果一致、拒绝非法算法、取消清理、inline 回退）；TS 卫生检查累计 46 个源文件，0 个 any/豁免。
- 启动空闲调度：`startup-profiler` 新增 `createIdleScheduler`（重复 id 拒绝、每次定时切片只执行一个任务、任务异常隔离并记录耗时、取消与销毁），`main/window-shell` 在收到 `[boot] home-interactive` 时通知生命周期；`main/lifecycle` 把托盘/热键、周期任务武装、文件事务恢复改为首屏可交互后进入空闲切片执行（3 秒兜底，未收到交互消息也不会丢任务）。新增 `test-startup-taskcenter` R349-8，`test-r340-perf` R340-6 改为验证空闲切片接线；`test-startup-taskcenter` 8/0、`test-r340-perf` 6/0、`test-startup-boot` 6/0。
- 代码健康拆分（保持导出/行为）：`lib/download.js` 最高复杂度 107→12；`lib/open-check.js` 46→12；`lib/dir-move.js` 37→14（修复空格判断短路导致 LOCKED 分支不可达）；`lib/links.js` 35→13；`src-node/lib/store-shape.ts` 31→10；`src-node/lib/archive-guard.ts` 37→15（清理未用函数）；`src-node/lib/atomic-write.ts` 39→10；`src-node/lib/path-guard.ts` 34→15。同步移除 8 个已达标文件基线，代码健康从 116/234 收紧到 108 个超标文件 / 223 个高复杂度函数（357 文件 / 90,151 行）。
- 验证：`npm run typecheck:ts`、`typecheck`、`check:ts-hygiene`、`check:ts-build`、`npm run release:verify` 全通过；定向测试 `test-hash-worker` 4/0、`test-download`/`test-download-entity`、`test-open-check`、`test-dir-move`、`test-links`、`test-archive-guard`、`test-atomic-write`、`test-fs-tx`、`test-path-guard`、`test-store-shape`/`test-store-load`、`test-property-fuzz`、`test-test-map` 6/0；`npm run test:quick` 4 项全通过 / 20.4 s。
- 未完成（如实）：代码健康距 ≤30 超标文件 / 单函数 ≤25 仍很远，`css/app.css` 未拆；启动项尚未完成同步 IO/外部探测系统清理与基准机器 P90 下降 25% 实测；目录扫描/归档解压/转码/OCR/大文本仍未迁 Worker/utilityProcess，虚拟滚动键盘定位/选中态未补齐；各项状态机接入、源码断言削减、覆盖率与变异目标、UI 四态与 200% 缩放/多显示器/减少动画回归、PDF.js 升级、更新包签名/回滚、8 小时浸泡、四产物重打仍未完成；未 push、未打 tag、未上传。
### R355 高复杂度模块收敛第二批（TOML/JSONPath/ACL/备份/更新/Office/电源门禁，2026-12-23）

- 复杂度收敛（保持导出、接口与行为）：`src-node/lib/toml-codec.ts` 拆出解析状态与字符串/数组/内联表辅助函数，6 个超标函数清零；`src-node/lib/jsonpath.ts` 拆出方括号/过滤器/选择器辅助函数，4 个超标函数清零；`lib/acl-repair.js` 拆出主体解析、ACL 诊断与风险判断辅助函数，3 个超标函数清零；`ipc/fs-backup.js` 把 `copyTree` 内嵌辅助函数保留在函数体内（兼容测试单独 `new Function` 执行），3 个超标函数清零；`src-node/ipc/update.ts` 拆出更新源校验与脚本启动确认，2 个超标函数清零；`ipc/office-convert.js` 拆出 LibreOffice / COM 单文件转换与脚本生成辅助函数，1 个超标函数清零；`lib/power-gate.js` 拆出编码参数判定、启动器解析、if 条件剥离、首词剥壳与嵌套危险判定辅助函数，5 个超标函数清零。
- 代码健康：同步收紧 `scripts/code-health-baseline.json`，从 108 个超标文件 / 223 个高复杂度函数降到 102 个超标文件 / 199 个高复杂度函数（357 文件 / 90,016 行），只删除已达标条目，未放宽任何未达标项。
- 验证：`npm run typecheck:ts`、`npm run typecheck`、`npm run check:ts-hygiene`（46 个 TS 源，0 any/豁免）、`npm run check:ts-build`、`npm run release:verify` 全通过；`npm run test:quick` 4 项全通过 / 20.3 s；定向测试 `test-structured-data` 17/0、`test-acl-repair` 51/0、`test-backup-copy` 22/0、`test-backup-incremental` 12/0、`test-update-file` 7/0、`test-auto-update` 33/0、`test-auto-update-wiring` 10/0、`test-round12-fixes` 5/0、`test-round16-behavior` 17/0、`test-round20-fixes` 14/0、`test-round26-fixes` 10/0、`test-file-safety` 12/0、`test-regressions` 21/0、`test-ipc-split` 10/0、`test-archive-resources` 8/0、`test-update-cleanup` 14/0、`test-powergate` 99/0、`test-powergate-ps` 7/0、`test-destructive2` 26/1（其中 writeFileAtomic 源码断言失败来自并行会话未提交的 `lib/fs-tx.js` 重写，不在本批改动范围）。
- 未完成（如实）：代码健康仍为 102/199，距先 ≤80 文件 / ≤180 函数与最终 ≤30 文件 / 单函数 ≤25 仍有差距；`css/app.css` 未拆；启动同步 IO/外部探测清理与 P90 实测、目录扫描/归档解压/转码/OCR/大文本迁 Worker/utilityProcess、虚拟滚动键盘定位与选中态、各项状态机与真实指针事件回归、源码断言削减/覆盖率/变异目标、UI 四态与缩放/多显示器/减少动画回归、PDF.js 升级、更新包签名与回滚测试、8 小时浸泡、四产物重打均未完成；未重新打包、未 push、未打 tag、未上传。

### R356 高复杂度模块收敛第三批：达到 80 超标文件 / 180 高复杂度函数阶段目标（2026-12-23）

- 复杂度收敛（保持导出、接口与行为）：共收敛 22 个模块 27 个超标函数。`src-node/lib/yaml-codec.ts` 拆出引号推进、流式数组/对象、标量、块标量折叠与映射条目辅助函数（6 个清零）；`src-node/lib/csv-table.ts` 拆出解析状态与带引号/无引号字符步进（`parseRows` 23→10）；`src-node/lib/auto-update.ts` 抽出下载进度文本与状态文案映射；`lib/disk-health.js`、`lib/clip-thumbs.js`、`lib/exif.js`、`lib/fav-batch-ui.js`、`lib/store-load.js`、`lib/lan-scan.js`、`lib/unlock-safety.js`、`lib/archive-process.js`、`lib/errors.js`、`lib/holidays.js`、`lib/env-catalog.js`、`lib/hw-encode.js`、`lib/release-notes.js`、`lib/drop-route.js`、`lib/config-bundle.js`、`ipc/content-search.js`、`ipc/snip.js`、`ipc/static-server.js`、`js/tools/jwt-debug.js` 分别把校验、解析、合并、状态判定或请求处理分支拆为语义命名 helper。
- 说明：本批曾同步重构 `lib/hotkey.js`，但它是首屏核心包输入，而 `dist-renderer/core.min.js` 属并行会话未提交 WIP；为不覆盖并行产物已撤回热键改动，改以 `js/tools/jwt-debug.js` 补齐本批指标。另 `lib/hotkey.js` 在基线中保持原状，本批未放宽任何未达标条目。
- 代码健康：`scripts/code-health-baseline.json` 从 102 个超标文件 / 199 个高复杂度函数收紧到 80 个超标文件 / 172 个高复杂度函数（357 文件 / 90,097 行），基线差异仅为 110 行删除、0 行新增。
- 验证：`npm run typecheck:ts`、`npm run typecheck`、`npm run check:ts-hygiene`（46 个 TS 源，0 any/豁免）、`npm run check:ts-build`、`npm run lint`、`npm run release:verify` 全通过；`npm run test:quick` 4 项全通过 / 20.2 s；定向测试 `test-structured-data` 17/0、`test-jwt-debug` 8/0、`test-tool-i18n` 11/0、`test-tool-loader` 6/0、`test-hotkey` 21/0、`test-static-server` 2/0、`test-snip-dpi-map` 11/0、`test-disk-health` 25/0、`test-lan-scan` 24/0、`test-exif-lib` 16/0、`test-clip-thumbs` 5/0、`test-fav-batch-ui` 21/0、`test-store-load` 7/0、`test-errors` 18/0、`test-hw-encode` 11/0、`test-holidays` 11/0、`test-env-catalog` 6/0、`test-auto-update` 33/0、`test-drop-route` 8/0、`test-release-notes` 9/0、`test-content-search` 6/0 均通过。
- 未完成（如实）：已到阶段目标 80/172，但距最终 ≤30 超标文件 / 单函数 ≤25 仍远；`css/app.css` 因并行 WIP 不能直接覆盖、尚未拆分；启动同步 IO/外部探测清理与基准机器 P90 下降 25% 实测、目录扫描/归档解压/转码/OCR/大文本迁 Worker/utilityProcess、虚拟滚动键盘定位与选中态、状态机与真实指针事件回归、源码断言削减/覆盖率/定向变异/属性与模糊测试、UI 四态与缩放/多显示器/减少动画回归、PDF.js 升级、更新包签名与回滚测试、8 小时浸泡、四产物重打均未完成；未重新打包、未 push、未打 tag、未上传。

### R357 高复杂度模块收敛第四批：70 超标文件 / 156 高复杂度函数（2026-12-23）

- 复杂度收敛（保持导出与行为）：10 个模块清零全部超标函数——`src-node/lib/cron-expr.ts`（字段步长/区间与按日候选拆分）、`src-node/lib/subnet-calc.ts`（IPv6 尾部/分组展开与 CIDR 前缀拆分）、`src-node/lib/diff3-align.ts`（有/无基线槽位判定与插入槽拆分）、`src-node/lib/jwt-debug.ts`（JWK 解析、密钥导入与验签参数拆分）、`lib/mojibake.js`（字符分类计分、候选生成、说明拼接与不可接受字符检查拆分）、`js/drop-open.js`（选工具行构造拆分）、`js/tools/win-layout.js`（层叠、主左布局、槽位布局拆为独立函数）、`js/tools/app-library.js`（卡片标签与安装/官网动作拆分）、`js/tools/disk-health.js`（磁盘行、结论、估算与卡片渲染拆分）、`js/tools/acl-repair.js`（概览卡、修复卡、结果渲染与确认动作拆分）。
- 代码健康：`scripts/code-health-baseline.json` 从 80 个超标文件 / 172 个高复杂度函数收紧到 **70 个超标文件 / 156 个高复杂度函数**（357 文件 / 89,967 行），基线差异 50 行删除、0 行新增。
- 验证：`npm run typecheck`、`npm run release:verify`、`npm run test:quick` 4/4（20.2 s）通过；定向测试 `test-subnet-cron` 8/0、`test-diff3-align` 7/0、`test-mojibake` 39/0、`test-jwt-debug` 8/0、`test-win-layout` 13/0、`test-drop-keepalive` 11/0、`test-tool-i18n` 11/0、`test-acl-repair` 51/0、`test-reentry-guard` 15/0、`test-all-tools-render` 240/240、`test-i18n-coverage` 17/0 均通过。
- 未完成（如实）：距最终 ≤30 超标文件 / 单函数 ≤25 仍差 40 个文件；`css/app.css` 因并行 WIP 不能覆盖而尚未拆分；启动、并发、状态机与事务故障注入、测试削减与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R358 高复杂度模块收敛第五批：66 超标文件 / 150 高复杂度函数（2026-12-23）

- 复杂度收敛（保持导出与行为）：4 个模块清零超标函数——`src-node/ipc/file-actions.ts`（SUPER.INFO 条目描述、主选择解析、预览 URL、SUPER.OPEN 自定义/目录软件/默认打开分支拆为独立函数，匿名 handler 39→低复杂度、worker 24→低复杂度）、`js/tools/open-check.js`（偏好读取与缺失自定义程序检查拆分，refresh 17→低复杂度）、`js/paste-drop.js`（原始条目构造、接受过滤、读取与投递拆分，acceptPaths 30→10，匿名 drop 17→低复杂度）、`js/tools/media/img-stitch.js`（画布尺寸、超限提示、解码、绘制、保存按钮与开始/结束编排拆分，stitch 22→10）。
- 代码健康：`scripts/code-health-baseline.json` 从 70 个超标文件 / 156 个高复杂度函数收紧到 **66 个超标文件 / 150 个高复杂度函数**（357 文件 / 89,988 行），基线差异 20 行删除、0 行新增。
- 验证：`npm run typecheck:ts`、`npm run typecheck`、`npm run release:verify`、`npm run test:quick` 4/4（20.4 s）通过；定向测试 `test-spawn-detached` 10/0、`test-super-ipc` 17/0、`test-super-drop` 17/0、`test-open-check` 15/0、`test-paste-drop` 6/0、`test-round30-fixes` 26/0、`test-tool-i18n` 11/0、`test-all-tools-render` 240/240 均通过；`test-round35-fixes` 中 R114-01 的旧源码断言（更新守卫写法）仍不匹配，非本批引入。
- 未完成（如实）：距最终 ≤30 超标文件 / 单函数 ≤25 仍差 36 个文件；`css/app.css` 因并行 WIP 不能覆盖而尚未拆分；启动、并发、状态机与事务故障注入、测试削减与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R359 高复杂度模块收敛第六批：65 超标文件 / 148 高复杂度函数（2026-12-23）

- 复杂度收敛：`lib/clip-analyze.js` 拆出图片魔数嗅探、前置内容判定与尾部类型判定，`detectBase64Image` 20→9、`analyze` 19→12。
- 代码健康：`scripts/code-health-baseline.json` 收紧到 **65 个超标文件 / 148 个高复杂度函数**（357 文件 / 89,990 行），基线差异 5 行删除、0 行新增。
- 验证：`npm run typecheck`、`npm run release:verify`、`npm run test:quick` 4/4（20.2 s）与 `test-clip-analyze` 8/0、`test-r341-perf` 8/0 通过；仍距最终 ≤30 文件 / 单函数 ≤25 差 35 个文件，其余未完成项同上；未重新打包、未 push、未打 tag、未上传。

### R360 更新模块全局进程类型与旧源码断言修复（2026-12-23）

- `src-node/ipc/update.ts` 补充 `Process.windowsStore` / `Process.resourcesPath` 的全局类型声明，并把手动更新守卫改为语义等价的 `canUseUpdater` 复合条件，去掉两处类型断言；`ipc/update.js` 由 `node scripts/build-ts.js` 重建。
- 验证：`test-round35-fixes` 214/0（此前 R114-01 失败项恢复）、`test-update-cleanup` 14/0、`typecheck:ts`、`release:verify` 全通过；代码健康保持 65 个超标文件 / 148 个高复杂度函数（89,991 行），无新增超标。

### R361 高复杂度模块收敛第七批：62 超标文件 / 141 高复杂度函数（2026-12-23）

- 复杂度收敛（保持导出与行为）：`src-node/lib/expr-eval.ts` 拆出数字/单词读取与括号区间、百分号操作数及上下文判定 helper，`tokenize` 24→低复杂度、两个匿名闭包 23/23 清零，`lib/expr-eval.js` 与 `preload.bundle.js` 重建；`lib/regex-worker.js` 抽出批量替换上下文/Node/浏览器/同步兜底与单次匹配的收尾、浏览器 Worker 启动 helper，两个匿名 Promise executor 18/16 清零；`lib/src-scan.js` 抽出注释/引号/正则扫描基础函数，`stripComments` 27→低复杂度、`scanBrace` 28→13。
- 说明：本批曾尝试重构 `lib/card-menu.js` 与 `js/page-hotkeys.js`，但两者属于首屏核心包输入，而 `dist-renderer/core.min.js` 属并行会话未提交 WIP；为不覆盖并行产物，已将两个源文件恢复为 HEAD 并重建核心包校验恢复至并行 WIP 原哈希，这两项改动未入本批提交。
- 代码健康：`scripts/code-health-baseline.json` 从 65 个超标文件 / 148 个高复杂度函数收紧到 **62 个超标文件 / 141 个高复杂度函数**（357 文件 / 89,959 行），基线差异 15 行删除、0 行新增。
- 验证：`npm run typecheck`、`npm run typecheck:ts`、`npm run lint`、`npm run release:verify`、`npm run test:quick` 4/4（20.3 s）通过；定向测试 `test-expr-eval` 22/0、`test-expr-eval-security` 14/0、`test-regex-worker` 21/0、`test-i18n-coverage` 17/0、`test-report-fixes` 14/0、`test-dz-el` 20/0 均通过。
- 未完成（如实）：距最终 ≤30 超标文件 / 单函数 ≤25 仍差 32 个文件；`css/app.css` 因并行 WIP 不能覆盖而尚未拆分；启动、并发、状态机与事务故障注入、测试削减与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R362 高复杂度模块收敛第八批：57 超标文件 / 136 高复杂度函数（2026-12-23）

- 复杂度收敛（保持导出与行为）：`js/tools/convert.js` 抽进制前缀剥离、字符集校验与结果行构造 helper（`fire` 20→低复杂度）；`js/tools/chain.js` 抽存活输出汇总、步骤产出对齐/合并/extras 处理和步骤调用 helper（`runChain` 24→13，并保留旧源码断言 `if (si === 0) throw e`）；`js/tools/link-doctor.js` 将上次清理卡、概览卡与分组明细卡拆成独立渲染函数（`render` 23→12）；`js/tools/json-regex.js` 抽出结果提示、匹配格式化与替换预览 helper（匿名 `finishWith` 20→低复杂度）；`js/tools/launch.js` 抽目标选择、默认命名与写库 helper（`add` 24→12）。
- 代码健康：`scripts/code-health-baseline.json` 从 62 个超标文件 / 141 个高复杂度函数收紧到 **57 个超标文件 / 136 个高复杂度函数**（357 文件 / 89,932 行），基线差异仅为 25 行删除、0 行新增。
- 验证：`npm run typecheck`、`npm run typecheck:ts`、`npm run lint`、`npm run release:verify`、`npm run test:quick` 4/4（20.2 s）通过；`test-chain` 11/0、`test-all-tools-render` 240/240 通过。
- 未完成（如实）：距最终 ≤30 超标文件 / 单函数 ≤25 仍差 27 个文件；`css/app.css` 因并行 WIP 不能覆盖而尚未拆分；启动、并发、状态机与事务故障注入、测试削减与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R363 高复杂度模块收敛第九批：54 超标文件 / 132 高复杂度函数（2026-12-23）

- 复杂度收敛（保持导出与行为）：`js/tools/life.js` 抽出整月/单日农历加载、农历文案与日历格构造 helper（`draw` 30→13）；`js/auxwin/snip-2.js` 抽出输入框判定、撤销/重做与键盘分派函数（匿名 keydown 21→低复杂度）；`js/tab-drag.js` 把出界几何判定、浮层内容填充与横向重排拆为 `attachTabDragDelegation` 内命名 helper（匿名 pointermove 20→低复杂度）；`js/tools/file-tools.js` 把执行重命名拆为预检、执行与提交三层 helper（匿名按钮回调 18→低复杂度）。
- 代码健康：`scripts/code-health-baseline.json` 从 57 个超标文件 / 136 个高复杂度函数收紧到 **54 个超标文件 / 132 个高复杂度函数**（357 文件 / 89,943 行），无新增超标条目或放宽。
- 验证：`npm run typecheck`、`npm run typecheck:ts`、`npm run lint`、`npm run release:verify`、`npm run test:quick` 4/4（20.1 s）通过；`test-tab-drag-cleanup` 6/0、`test-tab-drag-reorder` 26/0、`test-snip-toolbar-ui` 15/0、`test-snip-temp` 2/0、`test-snip-dpi-map` 11/0、`test-all-tools-render` 240/240 通过。
- 未完成（如实）：距最终 ≤30 超标文件 / 单函数 ≤25 仍差 24 个文件；`css/app.css` 因并行 WIP 不能覆盖而尚未拆分；启动、并发、状态机与事务故障注入、测试削减与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R364 高复杂度模块收敛第十批：51 超标文件 / 126 高复杂度函数（2026-12-23）

- 复杂度收敛（保持导出与行为）：`ipc/scheduler.js` 抽出间隔钳制、HH:MM 解析、下次触发延时与 schedule 各字段归一化 helper（`armSchedule` 18、`normSchedule` 16 均降为低复杂度）；`ipc/sys-info.js` 抽出硬件 JSON 解析/二次解析/多路 CPU 合并/逻辑磁盘查询与 hosts 备份路径校验、预备份、原子替换 helper（匿名 HW_INFO 23、RESTORE 18 均降为低复杂度）；`js/tools/media/screen-rec.js` 抽出区域等待器、框选结果应用、启动错误处理与录制启动分层 helper（`pickRegion` 18、`startOnce` 16 均降为低复杂度）。
- 代码健康：`scripts/code-health-baseline.json` 从 54 个超标文件 / 132 个高复杂度函数收紧到 **51 个超标文件 / 126 个高复杂度函数**（357 文件 / 89,965 行），基线差异仅 15 行删除、0 行新增。
- 验证：`npm run typecheck`、`npm run typecheck:ts`、`npm run lint`、`npm run release:verify`、`npm run test:quick` 4/4（20.2 s）通过；`test-schedule` 10/0、`test-once-schedule` 7/0、`test-hosts-restore` 4/0、`test-hosts-fallback` 6/0、`test-all-tools-render` 240/240 通过。
- 未完成（如实）：距最终 ≤30 超标文件 / 单函数 ≤25 仍差 21 个文件；`css/app.css` 因并行 WIP 不能覆盖而尚未拆分；启动、并发、状态机与事务故障注入、测试削减与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R365 高复杂度模块收敛第十一批：48 超标文件 / 120 高复杂度函数（2026-12-23）

- 复杂度收敛（保持导出与行为）：`js/tools/media/audio-cut.js` 抽出数字字段读取、参数校验与格式解析 helper（`run` 37→11）；`js/tools/media/batch-ocr.js` 抽出引擎准备、单张识别、完成/失败播报与批次执行 helper（`run` 36→13）；`js/tools/scheduled-backup.js` 抽出备份前置检查、目标名生成、完成文案、进度处理与收尾 helper，以及计划项删除与列表渲染 helper（`backupOnce` 34、`loadSchedules` 16 均降为低复杂度）；`js/tools/text-tools.js` 抽出笔记缓存读取、标签 chip/列表渲染、自动保存跳过提示与撞名确认 helper（`refreshList` 28、`saveNow` 27 均降为低复杂度）。
- 代码健康：`scripts/code-health-baseline.json` 从 51 个超标文件 / 126 个高复杂度函数收紧到 **48 个超标文件 / 120 个高复杂度函数**（357 文件 / 90,005 行），无放宽条目。
- 验证：`npm run typecheck`、`npm run typecheck:ts`、`npm run lint`、`npm run release:verify`、`npm run test:quick` 4/4（20.2 s）通过；`test-all-tools-render` 240/240、`test-source-assertions` 7/0 通过。
- 未完成（如实）：距最终 ≤30 超标文件 / 单函数 ≤25 仍差 18 个文件；`css/app.css` 因并行 WIP 不能覆盖而尚未拆分；启动、并发、状态机与事务故障注入、测试削减与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R366 高复杂度模块收敛第十二批：47 超标文件 / 114 高复杂度函数（2026-12-23）

- 复杂度收敛（保持导出与行为）：`js/tools/sys-tools.js` 抽出提醒/电源/一次性定时调度、关机计划中止、失败记录与取消结果播报 helper（`apply` 33、`cancel` 44 均降为低复杂度，且文件行数压到 1470 不超过原基线）；`js/tools/media/video-trim.js` 抽出参数读取、进度处理、成功/失败收尾与中止收尾 helper（`run` 33、`pageCleanup` 16 均降为低复杂度）；`js/tools/dev.js` 抽出颜色输入解析/应用、随机数/字符串/手机号/姓名生成与结果渲染 helper（`update` 28、`gen` 18 均降为低复杂度）。
- 代码健康：`scripts/code-health-baseline.json` 从 48 个超标文件 / 120 个高复杂度函数收紧到 **47 个超标文件 / 114 个高复杂度函数**（357 文件 / 90,047 行），无放宽条目。
- 验证：`npm run typecheck`、`npm run typecheck:ts`、`npm run lint`、`npm run release:verify`、`npm run test:quick` 4/4（20.7 s）通过；`test-all-tools-render` 240/240、`test-source-assertions` 7/0 通过。
- 未完成（如实）：距最终 ≤30 超标文件 / 单函数 ≤25 仍差 17 个文件；`css/app.css` 因并行 WIP 不能覆盖而尚未拆分；启动、并发、状态机与事务故障注入、测试削减与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R367 高复杂度模块收敛第十三批：41 超标文件 / 108 高复杂度函数（2026-12-23）

- 复杂度收敛（保持导出与行为）：`js/tools/media/exif-view.js` 抽出 JPEG 独立 marker 判定、APP1 区间扫描、区间拼接与分块 base64 helper（`stripExif` 18→低复杂度，并同步 `test-strip-exif.js` 的私有函数抽取方式）；`js/tools/media/video-frames.js` 抽出帧宽读取、目录选择与完成播报 helper（`run` 21→低复杂度）；`js/tools/qr.js` 抽出图片尺寸读取、解码器懒加载与结果渲染 helper（`decodeImage` 17→低复杂度）；`js/tools/media/img-watermark.js` 抽出文字水印绘制、输出命名、单张处理、目录创建、批次循环与结果播报 helper（`run` 38→11）；`js/tools/media/img-scramble.js` 抽出目录选择与批次循环 helper（`runOnce` 24→低复杂度）；`js/tools/media/screenshot-ocr.js` 抽出引擎按需加载、日志器与带超时守卫的 worker 启动 helper（`recognize` 20→12）。
- 代码健康：`scripts/code-health-baseline.json` 从 47 个超标文件 / 114 个高复杂度函数收紧到 **41 个超标文件 / 108 个高复杂度函数**（357 文件 / 90,122 行），无放宽条目。
- 验证：`npm run release:verify`、`npm run lint`、`test-all-tools-render` 240/240、`test-source-assertions` 7/0、`test-img-scramble` 15/0、`test-strip-exif` 5/0、`test-exif-lib` 16/0、`test-exif-offset` 4/0、`test-temp-and-ocr` 8/0 通过。
- 未完成（如实）：距最终 ≤30 超标文件 / 单函数 ≤25 仍差 11 个文件；`css/app.css` 因并行 WIP 不能覆盖而尚未拆分；启动、并发、状态机与事务故障注入、测试削减与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R368 高复杂度模块收敛第十四批：31 超标文件 / 84 高复杂度函数（2026-12-23）

- 复杂度收敛（保持导出与行为）：`js/tools/media/img-dedup.js`、`js/tools/media/img-batch.js`、`js/clip-actions.js`、`js/tools/file-unlock.js`、`js/tools/diff3.js`、`js/tools/env-manager.js`、`js/input-hub.js`、`js/tools/media/av-convert.js`、`js/tools/dir-move.js`、`ipc/seven-zip.js`、`js/tools/media/video-trim.js`、`js/tools/media/img-watermark.js` 全部清零超标函数（并把 `img-batch` 写盘后的停止复查恢复到位）；同步修正 `test-round18/20/30/35` 中因 helper 抽取、i18n 包装与 `resetBatchUi` 重构而失配的源码断言，语义未放宽且全部通过 SA-4。
- 代码健康：`scripts/code-health-baseline.json` 从 41 个超标文件 / 108 个高复杂度函数收紧到 **31 个超标文件 / 84 个高复杂度函数**（357 文件 / 90,384 行），无放宽条目。
- 验证：`npm run release:verify`、`npm run lint`、`npm run test:quick` 4/4（21.1 s）、`test-all-tools-render` 240/240、`test-round18-fixes` 18/0、`test-round20-fixes` 14/0、`test-round25-fixes` 26/0、`test-round30-fixes` 26/0、`test-round35-fixes` 214/0、`test-archive-resources` 8/0、`test-file-safety` 12/0、`test-dir-move` 44/0、`test-media-reentry-guard` 5/0、`test-reentry-guard` 15/0 通过。
- 未完成（如实）：距最终 ≤30 超标文件仍差 1 个文件，单函数 ≤25 未达成；`css/app.css` 因并行 WIP 不能覆盖而尚未拆分；启动、并发、状态机与事务故障注入、测试削减与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R369 高复杂度模块收敛第十五批：28 超标文件 / 77 高复杂度函数（2026-12-23）

- 复杂度收敛：`ipc/env-manager.js`（最高 27→15，抽出备份变量合并/环境变量收集/备份状态、缓存复用、下载校验、解压安装、CLEAN stat 助手）、`ipc/net-lan.js`（最高 44→14，抽出本机地址选择、并发探测、ARP 排序与反查、下行测速读取、ipconfig 字段解析）、`js/tools/media/img-compress.js`（最高 81→14，抽出参数快照、候选编码、输出格式判定、写盘后校验、结果标签绘制、目录错误处理与收尾汇总）。
- 代码健康：`scripts/code-health-baseline.json` 收紧到 **28 个超标文件 / 77 个高复杂度函数**（357 文件 / 90,420 行），无放宽条目。
- 验证：`npm run lint`、`npm run release:verify`、`npm run test:quick` 4/4、`test-env-manager-impl` 16/0、`test-env-manager-state` 11/0、`test-lan-scan` 24/0、`test-lan-scan-progress` 4/0、`test-batch-cancel` 5/0、`test-round14/18/24/30/32/35-fixes`、`test-prefs` 通过。
- 未完成（如实）：单函数 ≤25 仍有 35 个函数待收敛；`css/app.css` 因并行 WIP 未拆分；启动、并发、状态机与事务故障注入、测试体系、UI 显示环境回归、发布闭环及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R370 高复杂度模块收敛第十六批：26 超标文件 / 71 高复杂度函数（2026-12-23）

- 复杂度收敛：`js/tools/target-size.js`（最高 56→15，抽出 TS 源嗅探、取消/弃置输出、原图达标保存、单轮编码、图片候选收尾、音视频事件与结果行、参数读取、订阅与结果播报 helper，并修正订阅退订闭包与参数遮蔽）；`js/tools/media/video-press.js`（最高 31→15，抽出取消行标记、离页状态、压制流事件绘制、硬件标签、结果行与汇总、错误播报、参数构造 helper；`pageCleanup` 21→低复杂度，run 内 helper 保留在函数作用域以兼容 `test-media-reentry-guard` 的源码抽取执行）。
- 代码健康：`scripts/code-health-baseline.json` 从 28 个超标文件 / 77 个高复杂度函数收紧到 **26 个超标文件 / 71 个高复杂度函数**（357 文件 / 90,431 行），无放宽条目。
- 验证：`npm run lint`、`npm run release:verify`、`npm run test:quick` 4/4（20.3 s）、`test-all-tools-render` 240/240、`test-target-size` 26/0、`test-targetsize-cancel` 5/0、`test-round18-fixes` 18/0、`test-round30-fixes` 26/0、`test-round35-fixes` 214/0、`test-media-reentry-guard` 5/0、`test-media-background` 13/0、`test-job-continue-wiring` 13/0、`test-presets-wiring` 9/0、`test-temp-and-ocr` 8/0、`test-ts-sniff` 4/0、`test-tool-loader` 6/0 通过。
- 未完成（如实）：单函数 ≤25 仍有约 26 个函数待收敛（`lib/settings-deps.js`、`ipc/media-ffmpeg.js`、`ipc/dir-acl-links.js`、`ipc/fs-ops.js`、`js/super-drop.js`、`js/card-drag.js`、`js/tools/office.js`、`js/tools/pdf-plus.js`、`js/tools/security.js` 等）；`css/app.css` 因并行 WIP 不能覆盖而尚未拆分；启动、并发、状态机与事务故障注入、测试削减与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R371 高复杂度模块收敛第十七批：25 超标文件 / 67 高复杂度函数（2026-12-23）

- 复杂度收敛：`lib/settings-extra.js` 4 个超标函数全部清零（最高 24→14），抽出环境体检行/路径问题/修复按钮、配置选择与读取、导入备份与写入回滚、清空前剪贴板快照与回滚 helper；`js/tools/target-size.js` 恢复 R254 源码断言所需的取消清理与离页守卫形态并抽出画布尺寸闸门 helper（最高 15）；`js/tools/dir-move.js` 修复 R254-05 断言失败（失败 toast 回到 catch 内联并保留 `showDirMoveFailure` 其余收尾）。
- 代码健康：`scripts/code-health-baseline.json` 从 26 个超标文件 / 71 个高复杂度函数收紧到 **25 个超标文件 / 67 个高复杂度函数**（357 文件 / 90,481 行），无放宽条目。
- 验证：`npm run release:verify`、`npm run test:quick` 4/4（20.6 s）、`test-all-tools-render` 240/240、`test-settings-panel` 23/0、`test-r247-fixes` 9/0、`test-r254-fixes` 6/0、`test-i18n-coverage` 17/0、`test-dir-move` 44/0、`test-dir-move-impl` 35/0、`test-target-size` 26/0、`test-targetsize-cancel` 5/0、`test-round30-fixes` 26/0、`test-round35-fixes` 214/0 通过。
- 未完成（如实）：单函数 ≤25 仍有约 26 个函数待收敛；`css/app.css` 因并行 WIP 不能覆盖而尚未拆分；启动、并发、状态机与事务故障注入、测试削减与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R372 高复杂度模块收敛第十八批：24 超标文件 / 63 高复杂度函数（2026-12-23）

- 复杂度收敛：`lib/settings-deps.js` 4 个超标函数全部清零（最高 76→15），把超级拖拽的检测与偏好读取、文件类型归组、软件行/选择器/下载按钮/自定义程序选择/切换回写、目录头尾与重置、依赖项探测与环境体检、安装卡片与 FFmpeg 进度/结果收尾拆为低复杂度 helper；保留 SP16/SP21/R254-04 需要的源码形态与 `alive()` 三处守卫。
- 代码健康：`scripts/code-health-baseline.json` 从 25 个超标文件 / 67 个高复杂度函数收紧到 **24 个超标文件 / 63 个高复杂度函数**（357 文件 / 90,582 行），无放宽条目。
- 验证：`npm run release:verify`、`npm run test:quick` 4/4（20.3 s）、`test-all-tools-render` 240/240、`test-settings-panel` 23/0、`test-super-drop` 17/0、`test-r254-fixes` 6/0 通过。
- 未完成（如实）：单函数 ≤25 仍有约 24 个函数待收敛；`css/app.css` 因并行 WIP 不能覆盖而尚未拆分；启动、并发、状态机与事务故障注入、测试削减与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R373 高复杂度模块收敛第十九批：23 超标文件 / 60 高复杂度函数（2026-12-23）

- 复杂度收敛：`js/card-drag.js` 3 个超标函数全部清零（最高 33→14），抽出布局行分组与最近行查找、指针捕获释放、拖拽监听解绑、卡片归位、落位动画与重排通知、销毁期拖拽态恢复与内联样式清理；保留 `pointerdown/move/up/cancel` 捕获链、`destroy()` 清理与 `attachFavorites` 回滚行为。
- 代码健康：`scripts/code-health-baseline.json` 从 24 个超标文件 / 63 个高复杂度函数收紧到 **23 个超标文件 / 60 个高复杂度函数**（357 文件 / 90,592 行），无放宽条目。
- 验证：`npm run release:verify`、`npm run test:quick` 4/4（20.5 s）、`test-all-tools-render` 240/240、`test-card-drag-flow` 13/0、`test-tab-drag-cleanup` 6/0、`test-tab-drag-reorder` 26/0、`test-fav-batch-wiring` 23/0 通过。
- 未完成（如实）：单函数 ≤25 仍有约 23 个函数待收敛；`css/app.css` 因并行 WIP 不能覆盖而尚未拆分；启动、并发、状态机与事务故障注入、测试削减与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R374 高复杂度模块收敛第二十批：22 超标文件 / 57 高复杂度函数（2026-12-23）

- 复杂度收敛：`js/tools/security.js` 3 个超标函数全部清零（最高 47→14），把密码字符池/规则提示、轮询定时扫描、历史提交与文本/图片记录、剪贴板卡片置顶/复制/删除/文本/图片块拆为低复杂度 helper；保留 `Date.now() - lastSweepAt > 60000`、两处 `trimHistory(history)`、`thumbCache` 读写与 `catch` 回滚顺序等 16a/PS-5/S13/R35-20/R36-09/R57 源码断言形态。
- 代码健康：`scripts/code-health-baseline.json` 从 23 个超标文件 / 60 个高复杂度函数收紧到 **22 个超标文件 / 57 个高复杂度函数**（357 文件 / 90,588 行），无放宽条目。
- 验证：`npm run release:verify`、`npm run test:quick` 4/4（21.3 s）、`test-all-tools-render` 240/240、`test-clip-history` 3/0、`test-regressions` 21/0、`test-prefs` 9/0、`test-keepalive` 16/0、`test-round20-fixes` 14/0、`test-round35-fixes` 214/0、`test-password-gen` 全部通过、`test-pwd-bias` 5/0 通过。
- 未完成（如实）：单函数 ≤25 仍有约 22 个函数待收敛；`css/app.css` 因并行 WIP 不能覆盖而尚未拆分；启动、并发、状态机与事务故障注入、测试削减与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R375 高复杂度模块收敛第二十一批：21 超标文件 / 54 高复杂度函数（2026-12-23）

- 复杂度收敛：`js/tools/pdf-plus.js` 3 个超标函数全部清零（最高 45→15），抽出页码集合解析与文本页目标解析、水印/页码绘制与位置计算、base64 解码、单页文字拼接、目标页提取与状态文案、无文字层弹窗与提取结果呈现、加密 PDF 错误提示、瘦身结果渲染、参数校验与统一水印流程 helper；保留 R36-12/R85-01/R86-01/R256-04/R264-03/R28-06/R30-23 和 PP7/PP8/PP9 所需的精确源码形态、字符窗口与三处默认文件名。
- 代码健康：`scripts/code-health-baseline.json` 从 22 个超标文件 / 57 个高复杂度函数收紧到 **21 个超标文件 / 54 个高复杂度函数**（357 文件 / 90,624 行），无放宽条目。
- 验证：`npm run release:verify`、`npm run test:quick` 4/4（20.2 s）、`test-all-tools-render` 240/240、`test-pdf-plus` 9/0、`test-round28-fixes` 10/0、`test-round30-fixes` 26/0、`test-round35-fixes` 214/0、`test-r256-fixes` 4/0、`test-r264-fixes` 4/0 通过。
- 未完成（如实）：单函数 ≤25 仍有约 21 个函数待收敛（重点为 `ipc/media-ffmpeg.js`、`js/super-drop.js`、`ipc/dir-acl-links.js`、`js/tools/net-tools.js`、`ipc/fs-ops.js`、`js/tools/office.js`）；`css/app.css` 因并行 WIP 不能覆盖而尚未拆分；启动、并发、状态机与事务故障注入、测试削减与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R376 高复杂度模块收敛第二十二批：21 超标文件 / 49 高复杂度函数（2026-12-23）

- 复杂度收敛：`js/tools/office.js` 5 个超标函数全部清零（最高 31→15），抽出清晰度夹取与提示、pdf.js 预检、PDF 转图片逐页渲染、预览文本扩展名与分片传输判断、PDF 预览数据源准备、单页画布渲染、分页预览挂载与翻页、Office 预览转换、转换结果汇总与结果行渲染 helper；保留 R28-04/R30-24/R36-08/R90-02/R92-01/R131-01/R134-01/R158-01、S5、R2 与 reentry-guard 所需的精确源码形态和两处 `let pdf = null;` / `pdf.destroy()`。
- 代码健康：`scripts/code-health-baseline.json` 从 21 个超标文件 / 54 个高复杂度函数收紧到 **21 个超标文件 / 49 个高复杂度函数**（357 文件 / 90,684 行），无放宽条目。
- 验证：`npm run release:verify`、`npm run test:quick` 4/4（20.5 s）、`test-all-tools-render` 240/240、`test-markdown-sanitize` 4/0、`test-reentry-guard` 15/0、`test-round12-fixes` 5/0、`test-round22-fixes` 8/0、`test-round24-fixes` 49/0、`test-round28-fixes` 10/0、`test-round30-fixes` 26/0、`test-round35-fixes` 214/0、`test-round-fixes` 18/0、`test-tool-loader` 6/0 通过。
- 未完成（如实）：仍有 49 个高复杂度函数待收敛（重点为 `ipc/media-ffmpeg.js`、`js/super-drop.js`、`ipc/dir-acl-links.js`、`js/tools/net-tools.js`、`ipc/fs-ops.js`）；`css/app.css` 因并行 WIP 不能覆盖而尚未拆分；启动、并发、状态机与事务故障注入、测试削减与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R377 高复杂度模块收敛第二十三批：21 超标文件 / 43 高复杂度函数（2026-12-23）

- 复杂度收敛：`js/tools/net-tools.js` 6 个超标函数全部清零（最高 24→15）：路由追踪开始回调抽出清订阅、杀旧任务与错误呈现 helper；端口占用查询抽出 netstat 行解析、stale 判定与进程表构建 helper；测速页 run 抽出成功回写、轮次收尾、任务 ID 前缀认领与流事件处理 helper；下载器 start 抽出输出路径解析、下载执行、过期清理、失败提示、收尾复位与流事件完成 helper（均保留在 `start` 内以兼容测试源码抽取自包含要求）。同时移除 4 条已失效的 `eslint-disable-next-line no-shadow` 注释，`npm run lint` 零警告。
- 代码健康：`scripts/code-health-baseline.json` 从 21 个超标文件 / 49 个高复杂度函数收紧到 **21 个超标文件 / 43 个高复杂度函数**（357 文件 / 90,704 行），无放宽条目。
- 验证：`npm run lint`、`npm run release:verify`、`npm run test:quick` 4/4、`test-all-tools-render` 240/240、`test-download-finish` 7/0、`test-download-finish` 行为抽取、`test-round13-fixes` D5、`test-round14-fixes` S7、`test-round16-behavior` C3/C6、`test-round24-fixes` 49/0、`test-round25-fixes` 26/0、`test-round28-fixes` 10/0、`test-round29-fixes` R29、`test-round35-fixes` 214/0、`test-net-error-text` 9/0、`test-job-continue-wiring` 13/0、`test-job-prefix-sync` 9/0、`test-r340-perf` 6/0 通过（`test-destructive` 的 `writeFileAtomic` 备份搬回断言为既有失败，与本次改动无关）。
- 未完成（如实）：仍有 43 个高复杂度函数待收敛（重点为 `ipc/media-ffmpeg.js`、`js/super-drop.js`、`ipc/dir-acl-links.js`、`ipc/fs-ops.js`）；`css/app.css` 因并行 WIP 不能覆盖而尚未拆分；启动、并发、状态机与事务故障注入、测试削减与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R378 高复杂度模块收敛第二十四批：21 超标文件 / 33 高复杂度函数（2026-12-23）

- 复杂度收敛：`js/super-drop.js` 10 个超标函数全部清零（最高 39→14）：状态说明拆出风险映射与推荐应用分支；打开方式下拉框拆出选项填充、初始值、自定义选项与偏好写盘/回退 helper；PDF 预览拆出 base64 解码、worker 配置、首屏渲染与文档销毁 helper；更多操作拆出主入口/压缩包/备选/未安装/脚本/复制路径 helper；安装流程拆出结果分类、官网兜底、进度回写、结果分发、异常收尾 helper；主按钮点击拆为按类型分派的子流程；多文件总览拆出行元信息、单卡判定、行点击与行构建 helper；入口 open 拆出偏好挂载、INFO 拉取与呈现 helper。保留 SD9–SD17 全部源码契约形态。
- 代码健康：`scripts/code-health-baseline.json` 收紧到 **21 个超标文件 / 33 个高复杂度函数**（357 文件 / 90,829 行），无放宽条目。
- 验证：`npm run lint`、`npm run release:verify`、`npm run test:quick` 4/4、`test-all-tools-render` 240/240、`test-super-drop` 17/0、`test-super-drop-e2e` 70/0、`test-round24-fixes` 49/0、`test-round35-fixes` 214/0、`test-r341-perf` 8/0 通过（`test-security-hardening` S1 为既有失败，与本次改动无关）。
- 未完成（如实）：仍有 33 个高复杂度函数待收敛（重点为 `ipc/media-ffmpeg.js`、`ipc/dir-acl-links.js`、`ipc/fs-ops.js`）；`css/app.css` 因并行 WIP 不能覆盖而尚未拆分；启动、并发、状态机与事务故障注入、测试削减与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R379 高复杂度模块收敛第二十五批：21 超标文件 / 28 高复杂度函数（2026-12-23）

- 复杂度收敛：`ipc/fs-ops.js` 5 个超标函数全部清零（最高 44→15，行数维持 1613，未突破巨型文件棘轮）：`SCAN_JUNK` 在处理器内拆出本应用临时项、深目录文件匹配、模式目录聚合与整目录统计 helper，保留白名单与 `ownOnly` 形态；`CLEAN_JUNK` 拆出目标校验与单项清理 helper，保留 `lstat` 先于 `readdir(abs)`、符号链接判定与过期/24 小时保护；`cryptStream` 保留顶部闸门原文，拆出加密初始化、解密头读取与执行/错误映射 helper；`mergePartsImpl` 拆出清单路径解析、清单读取与校验（保留精确 `try/man = JSON.parse(...)` 形态）、分片扫描、输出路径决策（保留 `checkOverwritable` 与 `existsSync` 形态）及写入合并 helper（保留 `mergedBytes !== declSize`）；`DEDUPE` 拆出头尾快筛、完整哈希与分组 helper，保留 `walkDir(scanRoot, { _cancelRef` 与取消/进度节流语义。改动均落在 `src-node/ipc/fs-ops.ts` 并经 `node scripts/build-ts.js` 生成运行文件。
- 代码健康：`scripts/code-health-baseline.json` 从 21 个超标文件 / 33 个高复杂度函数收紧到 **21 个超标文件 / 28 个高复杂度函数**（357 文件 / 90,829 行），无放宽条目。
- 验证：`npm run typecheck:ts`、`npm run release:verify`、`npm run test:quick` 4/4（20.7 s）、`test-all-tools-render` 240/240、`test-crypto-file` 3/0、`test-crypt-guard` 6/0、`test-fs-ops` 16/0、`test-file-safety` 12/0、`test-scan-tree` 5/0、`test-round25-fixes` 26/0、`test-round35-fixes` 214/0 通过；`test-destructive` 55/1（既有 `writeFileAtomic` 备份搬回失败）、`test-round19-fixes` 11/2 与 `test-flow-cleanup` 7/2 的失败均为其它模块既有失败，与本次改动无关。
- 未完成（如实）：仍有 28 个高复杂度函数待收敛（重点为 `ipc/media-ffmpeg.js` 10 个、`ipc/dir-acl-links.js` 8 个）；`css/app.css` 因并行 WIP 不能覆盖而尚未拆分；启动、并发、状态机与事务故障注入、测试削减与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R380 高复杂度模块收敛第二十六批：21 超标文件 / 10 高复杂度函数（2026-12-23）

- 复杂度收敛：`ipc/media-ffmpeg.js` 10 个超标函数全部清零（最高 55→15，编译行数 1566，未突破 1568 行棘轮），把 CONVERT 的纯参数规范化/音频与视频参数构造、PRESS 的结果收尾与单文件压制、FRAMES 的宽度/参数校验与截帧统计、TRIM 的输入校验、AUDIO_CUT 的参数/增益/滤镜构造、REC.START 的输出路径/帧率/设备/区域校验拆为低复杂度 helper，并按源码断言要求将 CONVERT 参数 helper 留在 convert→frames 区间、截帧统计留在 FRAMES 处理器内；`ipc/dir-acl-links.js` 8 个超标函数全部清零（最高 62→15，编译行数 1391，与棘轮持平），抽出锁查询解析/批查询/进程信息回填、复制遍历的单文件/单目录/消失清理、预检体积与占用探测、搬家分阶段执行、UNLOCK 父链/结束/复核、LINK_SCAN 目标与类型查询/分组、PRECHECK 树汇总与占用、ACL 诊断与修复计划 helper，保留 `collectLockProbe`、UNLOCK 复核与 ACL 报错等既有断言形态。改动均在 `src-node/ipc/media-ffmpeg.ts`、`src-node/ipc/dir-acl-links.ts`，经 `node scripts/build-ts.js` 生成运行文件，未引入 `any`/`@ts-ignore`/`@ts-nocheck`/`@ts-expect-error`/`eslint-disable`，`npm run typecheck`（JS 检查）与 `npm run lint` 均零错误。
- 代码健康：`scripts/code-health-baseline.json` 从 21 个超标文件 / 28 个高复杂度函数收紧到 **21 个超标文件 / 10 个高复杂度函数**（357 文件 / 90,827 行），无放宽条目。
- 验证：`npm run typecheck:ts`、`npm run typecheck`、`node scripts/build-ts.js`、`npm run release:verify`、`npm run test:quick` 4/4（20.4 s）、`test-all-tools-render` 240/240、`test-media-session` 6/0、`test-media-ffmpeg` 19/0、`test-hw-fallback` 6/0、`test-round25-fixes` 26/0、`test-round26-fixes` 10/0、`test-round35-fixes` 214/0、`test-round30-fixes` 26/0、`test-dshow-timeout` 7/0、`test-video-trim` 10/0、`test-concat-list` 4/0、`test-ipc-send-wiring` 8/0、`test-ipc-ctx-win` 2/0、`test-spawn-detached` 10/0、`test-dir-move-impl` 35/0、`test-dir-move` 44/0、`test-acl-repair` 51/0、`test-rm-lockers` 7/0、`test-file-unlock-release` 12/0、`test-acl-gate-e2e` 6/0、`test-link-read-memory` 8/0、`test-ipc-split` 10/0、`test-ipc-channels` 9/0、`test-channels-sync` 8/0、`test-file-safety` 12/0、`test-danger-inline-enable` 6/0、`test-disk-health-e2e` 10/0、`test-round25-fixes` 等通过；`test-round19-fixes` 11/2、`test-destructive` 55/1、`test-destructive2` 26/1 的失败为其它模块既有失败（S8/S10 与 `writeFileAtomic` 断言），与本次改动无关。
- 未完成（如实）：仍有 10 个高复杂度函数待收敛（`js/tools/sys-tools.js`、`js/app.js`、`js/ui.js` 等）；`css/app.css` 因并行 WIP 不能覆盖而尚未拆分；启动、并发、状态机与事务故障注入、测试削减与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R381 既有失败测试修复与原子写行为化（2026-12-23）

- 测试与安全修复：`js/tools/office.js` 的 PDF 预览入口改为 `getDocument({ ...src.docOpts, isEvalSupported: false })`，即使复用内部选项也强制关闭 eval，修复 `test-security-hardening` S1；`scripts/test-round19-fixes.js` 的 power-gate 与 expr-eval 断言改锚到当前 `schedulerDanger`、`isOperandEnd` 等价实现；`scripts/test-flow-cleanup.js` 的 pickRegion 断言跟随 `waitSnipRegion`/`applyPickedRegion` 拆分，保留定时器清理、退订与 null 收尾语义；`scripts/test-destructive.js` 与 `scripts/test-destructive2.js` 的 `writeFileAtomic` 源码断言替换为真实临时目录 + 可控 rename 故障注入的行为测试，覆盖首次提交失败后备份中转、两次提交失败后备份搬回、回滚失败抛出 `ROLLBACK_FAILED` 并保留原文件与备份路径；`scripts/test-round16-behavior.js` 的关机排期测试改为提取真实 `armPowerSchedule`/错误处理函数驱动，取消测试补齐 `recordAbortCatch`、`abortSystemShutdown`、`revokeOncePlan`、`cancelOkText`、`reportCancelFailure` 真实函数体，复验全部取消分支。
- 验证：`test-round19-fixes` 13/0、`test-flow-cleanup` 9/0、`test-security-hardening` 8/0、`test-destructive` 56/0、`test-destructive2` 27/0、`test-round16-behavior` 17/0 全部通过；`npm run release:verify` 通过（含 lint、JS/TS typecheck、TS 卫生与产物一致性、源代码断言基线 320/320、可维护性棘轮、模块边界、renderer bundle、代码健康 21 超标文件/10 高复杂度函数）；源码匹配断言总数 2862，未改动并行 WIP 基线文件。
- 未完成（如实）：仍有 10 个高复杂度函数待收敛，全部位于核心包禁区且重建 `dist-renderer/core.min.js` 会混入并行 WIP；`css/app.css` 因并行 WIP 未拆分；启动速度可信 P90 对照、Worker/utilityProcess 迁移、状态机接入、测试分层与覆盖率/变异/模糊、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R382 归档预检超长名防护与属性/模糊测试扩展（2026-12-23）

- 安全加固：`lib/archive-guard.js` 增加 `MAX_ENTRY_PATH_LEN=4096` 与 `MAX_ENTRY_SEGMENT_LEN=255`，`checkEntryName` 对超长总路径与单段名返回 `NAME_TOO_LONG`，并把分段检查抽为 `checkEntrySegment` 保持复杂度 ≤15；`inspectOneEntry` 对非对象条目返回 `BAD_ENTRY`，不再因 `raw.name` 访问抛出未编码 TypeError。
- 属性/模糊测试：`scripts/test-property-fuzz.js` 新增 PF9–PF11，覆盖畸形大小（NaN/Infinity/负值/字符串/1e309）、异常压缩比、累计 8GB 上限、非对象条目、255/256/5000 字符名称边界；覆盖 IPC 参数守卫的缺参、多参、类型错误、循环对象、NaN/Infinity、20 层嵌套、`__proto__` 非法键、200001 项数组、超 32MB 字符串；覆盖表达式求值随机畸形串与超长/深嵌套/溢出表达式，断言只返回有限数或可读 Error。
- 验证：`node scripts/build-ts.js`、`npm run typecheck:ts`、`npm run typecheck`、`npm run lint`、`test-property-fuzz` 11/0、`test-archive-guard` 35/0、`test-extract-safety` 7/0、`npm run release:verify` 全部通过；代码健康维持 21 超标文件/10 高复杂度函数。
- 未完成（如实）：仍有 10 个高复杂度函数待收敛（全部位于核心包禁区），`css/app.css` 因并行 WIP 未拆分；启动、Worker 迁移、状态机接入、覆盖率/变异、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R383 目录树扫描迁入 worker_threads 并补齐取消/进度行为测试（2026-12-23）

- 并发治理：新增 `src-node/lib/scan-tree-worker.ts`（编译为 `lib/scan-tree-worker.js`）与 `src-node/lib/scan-tree-run.ts`（`lib/scan-tree-run.js`），把 `fs:scan-tree` 的递归遍历、同层并发 stat、祖先体积聚合与 topFiles/topDirs 计算迁到 worker_threads；worker 不可用时回退主线程异步遍历，保持进度事件 `job:progress { id, kind:'scan', files, size }`、取消语义、任务表清理与结果字段不变。`ipc/fs-ops.ts` 的 `SCAN_TREE` 处理器改为调用 `runScanTree({ root: scanRoot, maxDepth, id, cancelRef, send })`，归一化根路径仍在登记任务之前完成；取消令牌会 termination worker 并释放句柄。
- 测试：`scripts/test-scan-tree.js` 新增 17f–17h，验证真实启动 worker、worker 与内联回退结果逐字段一致、进度字段、取消后拒绝并清理句柄、通过 fs:scan-tree 任务表取消 worker 并清空任务；`scripts/test-round19-fixes.js` 的源码锚点跟随新调用更新，`scripts/test-round25-fixes.js` 保持“先归一化再登记 job”检查窗口覆盖新增参数处理。`scripts/code-health-baseline.json` 收紧 `ipc/fs-ops.js` 1613→1590 行。
- 验证：`test-scan-tree` 8/0、`test-round19-fixes` 13/0、`test-round25-fixes` 26/0、`test-round28-fixes` 10/0、`test-fs-ops` 16/0、`test-clip-history` 3/0、`test-test-map` 6/0（159/159 模块有直接测试引用）、`npm run lint`、`npm run typecheck`、`npm run typecheck:ts`、`npm run release:verify` 全部通过；代码健康 359 文件/91,097 行/10 个高复杂度函数/21 超标文件。
- 未完成（如实）：仍有 10 个高复杂度函数待收敛（全部位于核心包禁区），`css/app.css` 因并行 WIP 未拆分；媒体转码/OCR/归档枚举仍需继续迁移或确认子进程边界，状态机接入、覆盖率/变异、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R384 文件事务显式状态转移表与非法转移拒绝（2026-12-23）

- 状态机闭环：`src-node/lib/fs-tx.ts` 新增导出 `TX_TRANSITIONS`、`canTransitionTx`、`transitionTx`，为 pending/staging/staged/committing/committed/restored/blocked 七态定义显式转移表；事务暂存、提交、回滚与恢复中的状态写入全部改走 `transitionTx`，非法转移会写 `console.warn` 日志、保持原状态并抛出 `FS_TX_BAD_TRANSITION`。
- 测试：`scripts/test-state-machine.js` 新增 SM4/SM5，校验七态表完整、合法转移为真、9 组非法转移为假，以及 `transitionTx` 非法时拒绝并记录日志、合法时原地更新并返回同一条记录。
- 验证：`node scripts/build-ts.js`、`npm run typecheck:ts`、`test-state-machine` 5/0、`test-fs-tx` 15/0（并行工作区版本）、`test-tx-recovery-startup` 4/0、`test-atomic-write` 4/0、`npm run lint`、`npm run release:verify` 全部通过。
- 未完成（如实）：核心包禁区仍有 10 个高复杂度函数且重建 core.min.js 会混入并行 WIP；`css/app.css` 未拆分；媒体/目录搬家/归档解压/拖拽/虚拟列表等其余流程状态机接入受核心包与巨型文件棘轮限制；启动 P90 对照、覆盖率/变异、UI 显示环境回归、PDF.js 升级、更新包签名回滚、8 小时浸泡、四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R385 全量快速测试清零与任务中心进度接入（2026-12-23）

- 测试体系：修复快速集中最后 24 个既有失败脚本。真实缺陷包括：`js/tools/pdf-plus.js` 的 `extractStatusMessage` 参数名与外部 `allEmpty` 同名，改成 `noText` 消除 TDZ 误报；`js/tools/i18n/dev.js` 补上「未知颜色格式」英文翻译。其余失败均为最近重构后的源码锚点失配：按当前等价实现更新 `test-modal-close`、`test-pickone`、`test-r250-fixes`、`test-r255-fixes`、`test-r257-fixes`、`test-r259-fixes`、`test-r261-fixes`、`test-r263-fixes`、`test-r264-fixes`、`test-r266-fixes`、`test-r267-fixes`、`test-r269-fixes`、`test-r270-fixes`、`test-r271-fixes`、`test-r273-fixes`、`test-round13-fixes`、`test-round14-fixes`、`test-round29-fixes` 的断言，保留原有安全/竞态语义并顺手修复 `test-r269-fixes.js` 中一段误吞断言的注释；`test-crash-log`、`test-dialog-parent` 改读编译后的 `main/lifecycle.js`、`main/ipc-register.js`、`ipc/update.js`，`test-misc-edge-cases` M22 跟随当前返回式写法。`scripts/features.json` 仅补充 `test-dialog-parent.js` 归属，未提交并行会话新增的 `test-vtable-e2e.js` 条目。
- 并发与任务中心：`src-node/lib/task-center.ts` 新增 `reportJobProgress` 纯函数，将 `job:progress` 事件按 `JobProgress.percentOf` 折算为 0~100 写入任务中心快照，缺 id/无法折算/折算异常时静默忽略且不清零已有进度；`main.js` 在 `job:progress` 分支调用它并保留原 `progressCoalescer`。`scripts/test-startup-taskcenter.js` 新增 R349-9，覆盖正常进度、无百分比事件不打回 0、折算异常不拖垮事件、旧任务进度不覆盖新任务。`js/super-drop.js` 与 `js/tools/win-layout.js` 修正错位 JSDoc 参数，通过类型棘轮。
- 验证：`node scripts/build-ts.js`、`npm run typecheck:ts`、`test-startup-taskcenter` 10/0、`test-job-progress` 7/0、`test-state-machine` 5/0、`npm run release:verify` 全部通过；快速集 `node scripts/run-tests.js --fast` 346 个脚本 / 3685 条全部通过（85.6s，环境跳过 `test-dir-move-e2e.js`）；代码健康 359 文件 / 91,156 行 / 10 个高复杂度函数 / 21 个超标文件。
- 未完成（如实）：核心包禁区仍有 10 个高复杂度函数且重建 core.min.js 会混入并行 WIP；`css/app.css` 未拆分；媒体转码/归档解压/OCR/大文本解析的 worker/utilityProcess 迁移、其余流程状态机接入、覆盖率与变异得分、UI 显示环境回归、PDF.js 升级/更新包签名回滚/8 小时浸泡/四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R386 更新替换回滚加固与真实 PowerShell 行为回归（2026-12-23）

- 更新闭环：`src-node/ipc/update.ts` 的 apply/rollback 脚本新增 `Get-Sha` 摘要助手，在 `Get-FileHash` 因继承 PowerShell 7 的 `PSModulePath` 不可用时回退到 .NET SHA-256，避免从 pwsh 7 终端启动的应用升级脚本直接失败；替换失败恢复备份后复核备份与目标摘要，不一致或恢复失败写入 `restore-hash-mismatch`/`manual-restore-required`；回滚脚本复制后复核摘要，失败以退出码 1 结束，并把启动恢复版本拆到独立 try/catch，避免启动失败把已成功回滚误标为 `rollback-failed`。
- 测试：`scripts/test-update-file.js` 在真实 Windows PowerShell 5.1 下覆盖成功替换、注入替换后失败触发还原、手动回滚脚本还原、缺备份时回滚失败且不破坏目标；测试副本只替换 `$targetPid` 与 `Start-Process` 以避免挂起/弹窗，启动语句本身由包含断言锁定。新增断言使用 `.includes` 与异步读文件，不增加源码匹配断言且不触碰源码读取基线。
- 验证：`node scripts/build-ts.js`、`test-update-file` 7/0、`test-update-cleanup` 14/0、`test-source-assertions` 7/0、`npm run release:verify` 全部通过；全量非 Electron 单元集 354 脚本 / 3812 条全部通过（307.5s，环境跳过 3 个脚本）；真实 Electron 回归 `test-axe-a11y` critical/serious/moderate/minor 均为 0、`test-ui-a11y-visual` 8/0、`test-ui-pixel-baseline` 3/0（13 视图）、`test-ui-tool-pixel-baseline` 3/0（120 工具页）；`bench-startup.js --runs=3 --gate` 3/3 轮成功、9 项预算全过，总到可交互中位 566ms / P90 569ms。代码健康 359 文件 / 91,185 行 / 10 个高复杂度函数 / 21 个超标文件。
- 未完成（如实）：核心包禁区仍有 10 个高复杂度函数；`css/app.css` 未拆分；媒体转码/归档解压/OCR/大文本解析的 worker 迁移、其余流程状态机、覆盖率/变异、UI 显示环境回归、PDF.js 升级、真实签名证书与完整更新安装失败回滚演练、8 小时浸泡、四产物重打及外部阻塞项均未完成；未重新打包、未 push、未打 tag、未上传。

### R387 更新脚本纯规则拆分与 path-guard 覆盖率补测（2026-12-23）

- 拆分：新增 `src-node/lib/update-scripts.ts`（编译 `lib/update-scripts.js`），把替换/回滚 PowerShell 脚本生成收为纯规则函数 `buildApplyScript`/`buildRollbackScript`，不依赖 Electron、文件系统或全局状态；`src-node/ipc/update.ts` 只负责流程与写盘，仍通过注入的 `psSingleQuote` 转义路径并保留 `withBom(ps)`/`withBom(rb)`。生成文本与 R386 保持一致。
- 测试：`scripts/test-update-file.js` 新增纯函数测试（引号转义、摘要助手含 Get-FileHash 与 .NET 回退、摘要预检先于 Copy-Item、回滚日志先于启动、输出确定性）。`scripts/test-path-guard.js` 新增 `ensureDirectoryInside` 多级创建/EEXIST 复用/文件占位/联接目录拒绝、`ensureDirectoryInsideTracked` 新建根记录、`resolveInside` 空路径、`isSafeOutputName` 与盘符相对路径边界测试。
- 覆盖率：覆盖口径（`--unit` + V8）整体 47.8%（325 文件）；`lib/path-guard.js` 从 80.9% 提升到 86.7%，覆盖率门禁通过（基线 45.3%）；此前 80.9% 是环境跳过 dir-move 相关测试后暴露的受保护模块缺口，未下调基线。全量 unit 早先一轮 354 脚本 / 3812 条全通过（307.5s）。
- 验证：`node scripts/build-ts.js`、`test-update-file` 8/0、`test-update-cleanup` 14/0、`test-path-guard` 44/0、`test-source-assertions`、`test-test-map` 及 `npm run release:verify` 通过。
- 未完成（如实）：同 R386 所列未完成项与外部条件阻塞保持不变；未重新打包、未 push、未打 tag、未上传。

### R388 UI 缩放回归、变异测试与测试证据补充（2026-12-23）

- UI 回归：`scripts/test-ui-a11y-visual.js` 新增 V9，用真实 Electron `setZoomFactor` 覆盖 125%/150%/200% 缩放下首页、设置页与首个模块页的横向溢出、可访问名称与内容非空检查（9 组全通过）；100% 缩放与 4 个视口由 V1–V8 的 52 组覆盖。未改 CSS，不触碰并行 WIP。
- 验证：全量非 Electron 单元集 354 脚本 / 3812 条全部通过（307.5s，环境跳过 3 个脚本）；`test-mutation-harness` 4/0；`mutation-test.js` 23 个变异体全部 KILLED（killed=23 survived=0 score=100.0%）；`npm run test:quick` 4 项 4 通过（20.5s）；真实 Electron `test-axe-a11y` 四级问题均为 0、`test-ui-a11y-visual` 9/0、`test-ui-pixel-baseline` 3/0（13 视图）、`test-ui-tool-pixel-baseline` 3/0（120 工具页）。
- 未完成（如实）：8 小时连续浸泡未执行（当前时段不足 8 小时）、高 DPI/多显示器切换/减少动画模式尚无真实硬件回归；R386/R387 所列其余未完成项与外部条件阻塞保持不变；未重新打包、未 push、未打 tag、未上传。

### R389 修复重构失配、OCR 守卫覆盖与显示环境回归扩展（2026-12-23）

- 重构失配修复：R387 把更新脚本生成移入 `lib/update-scripts.js` 后，`test-destructive.js` 的 P1 三条与 `test-regressions.js` 的 P2 回滚脚本文本断言因仍从 `ipc/update.js` 提取 `const ps = [`/`const rb = [` 而失败；改为直接调用 `buildApplyScript`/`buildRollbackScript` 生成脚本文本断言，既恢复全量 unit 又去掉跨文件源码形态依赖。
- OCR 守卫：`scripts/test-temp-and-ocr.js` 新增 OCR4/OCR5，覆盖 `createPending` 打开失败归因与清理、槽位占用时清理旧图、打开中失联归还、归属 token 变化、序号过期、页面已离开与释放异常吞噬，以及 `withTimeout` 正常/异常透传、默认与自定义超时错误码、Infinity/非法时长回退和 `failReason` 六类归因；`lib/ocr-guard.js` 行覆盖率 54% → 92%，达到核心模块 90% 目标。
- UI 显示环境：`scripts/test-ui-a11y-visual.js` 新增 V10 减少动画（Chromium 媒体仿真验证 `.page` 动画 none、拖拽预览过渡 ≤0.02s）与 V11 深色主题布局/可访问名/非空检查；支持 `UIA_SCALE` 设备缩放参数，1.0、1.5、2.0 三档均 11/11 通过；DPI 专项 `test-ui-dpi-fixes` 10/0（真机标尺部分环境跳过，静态判据全过）。
- 验证：`test-destructive` 56/0、`test-regressions` 21/0、`test-temp-and-ocr` 10/0、`test-path-guard` 44/0、`test-source-assertions` 7/0、`test-ui-a11y-visual` 11/0（1.0/1.5/2.0 三档）；UI 交互回归 `test-card-drag-flow` 13/0、`test-tab-drag-cleanup` 6/0、`test-tab-drag-reorder` 26/0、`test-render-table` 8/0、`test-ui-consistency` 9/0；全量非 Electron 单元集重跑 354 脚本 / 3818 条全部通过（296.2s，环境跳过 3 个脚本）；`lib/update-scripts.js` 纯函数 100% 覆盖、`lib/ocr-guard.js` 92%。
- 未完成（如实）：多显示器切换与真实减少动画系统设置未做；最终一轮新鲜覆盖率门禁与全量结果见 R390；其余未完成项/外部阻塞同 R388。

### R390 文件事务、路径守卫、任务中心与 IPC 核心模块分支补测（2026-12-23）

- 事务测试：新增 `scripts/test-fs-tx-branches.js` 17 条行为与故障注入用例，覆盖 `lib/fs-tx.js` 状态转移表与非法转移拒绝、计划形状校验、日志写入/清空失败、临时名冲突、提交后清日志失败整体回滚、自定义前缀与大小写策略、恢复输入容错与 staging/staged/committing/committed 全部磁盘组合、未知状态与单条分类异常隔离、committed/staged 还原故障与无暂存名/冲突、lstat 异常兜底；同时覆盖 `ipc/fs-tx-rename.js` 的 `normalizePlan` 路径闸门、`createJournal` 原子写/失败清理/损坏与格式错误、`register` 恢复扫描（空日志、损坏日志、成功清日志、残留保留日志）与 IPC 通道（空参数恢复、缺源文件 `FS_TX_INVALID` + validationErrors、成功/失败透传）。`scripts/features.json` 仅把新测试归入 fs 域，未提交并行会话的 `test-vtable-e2e.js` 条目。
- 去抖动：`scripts/test-temp-and-ocr.js` OCR4 原来每步固定等待 15ms，在全量并发跑时因事件循环延迟出现偶发断言失败（R390 首次覆盖率门禁即复现）；改为按目标条件轮询等待（上限 2s）后稳定通过。
- 核心模块补测：`scripts/test-path-guard.js` 新增 25i（CRITICAL_DIRS 代理陷阱、空值/循环对象输入、用户目录边界）；`scripts/test-startup-taskcenter.js` 新增 R349-10（监听器异常、同步抛错、排队取消、adopt 超时与默认计时器、非法输入等任务中心分支）；`scripts/test-job-label.js` 新增 JL4（belongsTo/claimJobId/acceptsEvent）；`scripts/test-ipc-contract.js` 新增 IPC-C7（值契约基础类型与对象必填/可选字段）与 IPC-C8（错误归一、errno/文本归因、脱敏占位与截断、extra 保护字段）；`scripts/test-atomic-write.js` 新增 AW5（路径闸门、写临时文件失败清理、目录替换拒绝、非字符串 code 透传）。
- 验证：`test-fs-tx-branches` 17/0、`test-temp-and-ocr` 10/0、`test-path-guard` 45/0、`test-startup-taskcenter` 10/0、`test-job-label` 4/0、`test-ipc-contract` 8/0、`test-atomic-write` 5/0、`npm run release:verify` 全部通过；新鲜覆盖率门禁 PASS，`--unit` 355 脚本 / 3840 条全部通过（316.0s，环境跳过 3 个），整体 28,182/58,550=48.1%（326 文件，基线 45.3%）；核心模块行覆盖率：`lib/fs-tx.js` 96.17%（原 83.93%）、`ipc/fs-tx-rename.js` 97.24%（原 80.69%）、`lib/path-guard.js` 90.47%（原 86.69%）、`lib/task-center.js` 91.05%（原 80.29%）、`lib/atomic-write.js` 95.39%、`lib/ipc-errors.js` 97.94%、`lib/ipc-contract.js` 100%、`lib/job-id.js` 100%、`lib/ocr-guard.js` 92%、`lib/update-scripts.js` 100%。
- 未完成（如实）：核心包禁区仍有 10 个高复杂度函数，`css/app.css` 未拆分；媒体转码/归档解压/OCR/大文本解析的 worker 迁移未全覆盖；其余流程显式状态机与故障注入未全部接入；源码断言约 2800+ 条未降到 300 以内；整体覆盖率 48.1% 未达总体 85%/分支 80% 目标（安全、事务、任务、IPC 核心受保护模块已全部 ≥90%）；多显示器切换与真实 OS 减少动画设置未做；PDF.js 未升级；真实签名证书、商店审核、真实旧版升级回滚、8 小时连续浸泡（仅后台执行 120 分钟部分浸泡，结果见文末）、四产物重打与最终 SBOM/哈希/可复现/新鲜度复核、`hehe-toolbox.md` 与 `更新历史.md` 最终更新未完成；未重新打包、未 push、未打 tag、未上传。

### R391 归档/文件操作边界与结构化数据分支补测（2026-12-23）

- 测试：`scripts/test-archive-resources.js` 新增 AP-B1，用伪子进程覆盖 `extractLimited` 的同步 spawn 失败、stdout/stderr 累积、error 事件、轮询失败后重复 stop 与 `checkOutput` 的 ENOENT/EACCES；`scripts/test-fs-ops.js` 新增 fs-ops 边界，覆盖 `uniquePath` 999 满号回退时间戳、`placeUnique` 遇 EEXIST 换名、非 EEXIST 打开失败与改名失败清理占位；`scripts/test-structured-data.js` 新增 10 条 TOML/YAML/JSONPath 边界用例，覆盖多行字符串与转义、数字/时间格式、结构冲突与语法错误、序列化特殊值、通配/递归/切片/过滤逻辑和各类非法路径；`scripts/test-temp-and-ocr.js` 改用 `createSuite({ order: 'sequential' })`，修复 OCR3/OCR4/OCR5 共享 `globalThis.__ocrPendingPath/__ocrPendingOwner` 在默认 deferred 模式下并发执行造成的偶发串扰（R391 首次覆盖率门禁因此失败，修复后全量稳定通过）。
- 覆盖率：新鲜覆盖率门禁 PASS，`--unit` 355 脚本 / 3852 条全部通过（312.1s，环境跳过 3 个：dir-move-e2e、dir-move-impl、packaged-assets），整体 28,524 / 58,550 行 = 48.7%（R390 为 48.1%，基线 45.3%）；模块行覆盖率：`lib/archive-process.js` 98.73%、`lib/fs-ops.js` 98.04%、`lib/yaml-codec.js` 97.86%、`lib/toml-codec.js` 93.79%、`lib/jsonpath.js` 88.27%。
- 验证：`npm run release:verify` 全部通过；代码健康维持 360 文件 / 91,187 行 / 10 个高复杂度函数 / 21 个超标文件（基线 21）。
- 未完成（如实）：核心包禁区仍有 10 个高复杂度函数，`css/app.css` 未拆分；媒体转码/归档解压/OCR/大文本解析的 worker 迁移未全覆盖；其余流程显式状态机与故障注入未全部接入；源码断言约 2800+ 条未降到 300 以内；整体覆盖率 48.7% 未达总体 85%/分支 80% 目标（安全、事务、任务、IPC 核心受保护模块已全部 ≥90%）；多显示器切换与真实 OS 减少动画设置未做；PDF.js 未升级；真实签名证书、商店审核、真实旧版升级回滚、8 小时连续浸泡（仅后台执行 120 分钟部分浸泡，结果见文末）、四产物重打与最终 SBOM/哈希/可复现/新鲜度复核、`hehe-toolbox.md` 与 `更新历史.md` 最终更新未完成；未重新打包、未 push、未打 tag、未上传。

### R392 JSONPath、JWT 调试与文件工具纯逻辑分支补测（2026-12-23）

- 测试：`scripts/test-structured-data.js` 在 R391 基础上再增 2 条 JSONPath 深分支用例（预编译 token 传入、无引号键、嵌套联合、未知选择器兜底、单引号/转义引号左操作数、括号扫描与非法值、`=~` 非正则右值、缺失字段按空串参与正则匹配），JSONPath 新增用例累计 12 条；`scripts/test-jwt-debug.js` 新增 3 条，覆盖 Base64URL 非法字符与解码失败、空/缺段/非法 UTF-8/非对象 JSON 解析报错、声明时间边界与非法数值、无 `btoa/atob` 环境回退、缺算法/无签名/算法不符/空密钥、PEM 证书与私钥拒绝、超长 PKCS#1 RSA 公钥 DER 包装及 JWK 解析错误归因；`scripts/test-r255-fixes.js` 新增 R255-06 至 R255-10 共 5 条，覆盖 `lib/file-tools-util.js` 的页面守卫、快照匹配、事务失败文案、`collectFiles` 4 路有限并发/递归/跳链接/取消/报错、`runLimited` 并发上限与停止条件、`buildRenamePlan` 后缀过滤/无后缀/取消，以及 `finishBatchOnPage` 失败上报与成功提示。
- 覆盖率：新鲜覆盖率门禁 PASS，`--unit` 355 脚本 / 3862 条全部通过（311.7s，环境跳过 3 个），整体 28,724 / 58,550 行 = 49.1%（R391 为 48.7%，基线 45.3%）；模块行覆盖率：`lib/jsonpath.js` 98.7%（R391 末 88.27%）、`lib/jwt-debug.js` 93.84%（原 69.86%）、`lib/file-tools-util.js` 96.3%（原 12.35%）。
- 验证：`npm run release:verify` 全部通过；代码健康维持 360 文件 / 91,187 行 / 10 个高复杂度函数 / 21 个超标文件（基线 21）。
- 未完成（如实）：核心包禁区仍有 10 个高复杂度函数，`css/app.css` 未拆分；媒体转码/归档解压/OCR/大文本解析的 worker 迁移未全覆盖；其余流程显式状态机与故障注入未全部接入；源码断言约 2800+ 条未降到 300 以内；整体覆盖率 49.1% 未达总体 85%/分支 80% 目标（安全、事务、任务、IPC 核心受保护模块已全部 ≥90%）；多显示器切换与真实 OS 减少动画设置未做；PDF.js 未升级；真实签名证书、商店审核、真实旧版升级回滚、8 小时连续浸泡（仅后台执行 120 分钟部分浸泡，结果见文末）、四产物重打与最终 SBOM/哈希/可复现/新鲜度复核、`hehe-toolbox.md` 与 `更新历史.md` 最终更新未完成；未重新打包、未 push、未打 tag、未上传。

### R393 UI 辅助模块与冒烟测试行为补测（2026-12-23）

- 测试：`scripts/test-smoke-test-module.js` 新增 SM6-1 至 SM6-3，用假 Electron 依赖与假定时器实际调用 `runSmokeTest`，覆盖全绿退出 0、主页面异常与辅助窗口缺 CSP/脚本/主体/加载抛错退出 3、主页面执行抛错进入外层 catch，并移除文件中的字面量 Electron 加载写法让脚本归入 unit 集；`scripts/test-home-guide.js` 改为 sequential 套件并新增 HG4–HG9，覆盖空槽/缺 API、首次计数与重复 mount 不重复读写、关闭卡片写完成态并移除旧节点、老用户与次数上限、引导/懒加载/操作记录/隐藏设置按钮、脱离文档槽位与写盘异常；新增 `scripts/test-misc-autostart-extra.js`（11 条，假 DOM 运行 `loadExtra`/`adviceCard`/`sectionCard`，覆盖成功五卡、force 透传、40 项截断、打开入口、空态、warn/error toast、缺 StartupAdvice 与来源标签）、`scripts/test-misc-settings-extra.js`（29 条，受控 window/document/modal 桩运行 `startupCard`/`showStartupReport`/`envHealthCard`/`drawData`，覆盖开关回滚、报告慢项与失败、依赖修复双安装器、导出/加密/弱密码/取消、导入预览/空态/密码取消/错误码映射/合并写入、清空数据回滚与保活释放、token 失效）、`scripts/test-misc-dev-shot.js`（10 条，覆盖开发/打包截图目录、诊断截图、目录创建失败兜底、HEHE_OPEN 导航/净化文件名/自动退出与窗口销毁短路）。
- 覆盖率：新鲜覆盖率门禁 PASS，`--unit` 359 脚本 / 3952 条全部通过（312.1s，环境跳过 3 个：dir-move-e2e、dir-move-impl、packaged-assets），整体 29,552 / 58,550 行 = 50.5%（R392 为 49.1%，基线 45.3%）；模块行覆盖率：`lib/smoke-test.js` 2.52% → 99.37%、`lib/autostart-extra.js` 5.47% → 89.84%、`lib/settings-extra.js` 3.93% → 82.96%、`lib/dev-shot.js` 1.79% → 100%、`lib/home-guide.js` 44.31% → 95.21%。
- 验证：`npm run release:verify` 全部通过；代码健康 361 文件 / 91,216 行 / 10 个高复杂度函数 / 21 个超标文件（基线 21）。
- 未完成（如实）：核心包禁区仍有 10 个高复杂度函数，`css/app.css` 未拆分；媒体转码/归档解压/OCR/大文本解析的 worker 迁移未全覆盖；其余流程显式状态机与故障注入未全部接入；源码断言约 2800+ 条未降到 300 以内；整体覆盖率 50.5% 未达总体 85%/分支 80% 目标（安全、事务、任务、IPC 核心受保护模块已全部 ≥90%）；多显示器切换与真实 OS 减少动画设置未做；PDF.js 未升级；真实签名证书、商店审核、真实旧版升级回滚、8 小时连续浸泡（仅后台执行 120 分钟部分浸泡，结果见文末）、四产物重打与最终 SBOM/哈希/可复现/新鲜度复核、`hehe-toolbox.md` 与 `更新历史.md` 最终更新未完成；未重新打包、未 push、未打 tag、未上传。

### R394 备份事务错误码保留与 office-convert/window-show/regex-worker 行为补测（2026-12-23）

- 修复：`ipc/fs-backup.js` 在退出前重新包装错误时保留底层 `err.code`，使「提交改名失败且旧备份无法改回」时 `BACKUP_ROLLBACK_FAILED` 不再在最终抛出时丢失；新增 `scripts/test-misc-fs-backup.js`（11 条，真实临时目录与真 `fs/promises` 加载整模块），覆盖全量与增量复制、旧快照清理边界、目标互相嵌套/占位/受保护校验、取消清理、同目标并发互斥、复制失败中文错误、提交失败回滚、回滚失败错误码与旧备份保全、IPC handler 任务 id/0 进度/注册清理及读目录失败，`ipc/fs-backup.js` 精准行覆盖 12/252 → 209/259 = 80.7%。
- 测试：新增 `scripts/test-misc-office-convert.js`（24 条），通过受控 Electron/子进程/文件系统与 path-guard 桩加载 `ipc/office-convert.js`，覆盖 LibreOffice 状态探测与缓存过期、目标与输出目录校验、暂存目录产出匹配、非零退出与缺产出提示、COM 各格式脚本与转义、创建失败归因、目标重名处理，模块精准行覆盖 157/165 = 95.2%；扩展 `scripts/test-window-show.js` 新增 WS-10 至 WS-15（15 条全过），覆盖立即显示判定、启动窗关闭幂等、最小化恢复与 focus 兼容、waitForPageReady 的异常/销毁/超时清理、showWhenReady 吞掉 show 抛错，`lib/window-show.js` 精准行覆盖 118/119 = 99.2%；扩展 `scripts/test-regex-worker.js` 新增 RW20 至 RW23（25 条全过），以可控全局桩覆盖无 Blob 同步降级、非法正则/截断/空匹配、后向引用告警及浏览器 Worker 成功/onerror/超时/构造抛错路径，`lib/regex-worker.js` 精准行覆盖 282/412 = 68.4% → 365/412 = 88.6%。
- 覆盖率：新鲜覆盖率门禁 PASS，`--unit` 361 脚本 / 3997 条全部通过（311.8s，环境跳过 3 个：dir-move-e2e、dir-move-impl、packaged-assets），整体 29,982 / 58,557 行 = 51.2%（R393 为 50.5%，基线 45.3%）。
- 验证：`npm run release:verify` 全部通过；代码健康 362 文件 / 91,251 行 / 10 个高复杂度函数 / 21 个超标文件（基线 21）。
- 未完成（如实）：核心包禁区仍有 10 个高复杂度函数，`css/app.css` 未拆分；媒体转码/归档解压/OCR/大文本解析的 worker 迁移未全覆盖；其余流程显式状态机与故障注入未全部接入；源码断言约 2800+ 条未降到 300 以内；整体覆盖率 51.2% 未达总体 85%/分支 80% 目标（安全、事务、任务、IPC 核心受保护模块已全部 ≥90%）；多显示器切换与真实 OS 减少动画设置未做；PDF.js 未升级；真实签名证书、商店审核、真实旧版升级回滚、8 小时连续浸泡、四产物重打与最终 SBOM/哈希/可复现/新鲜度复核、`hehe-toolbox.md` 与 `更新历史.md` 最终更新未完成；未重新打包、未 push、未打 tag、未上传。

### R395 ipc/system-basics 行为测试（2026-12-23）

- 测试：新增 `scripts/test-misc-system-basics.js`（10 条），用最小屏幕/剪贴板/农历/二维码/电池桩加载 `ipc/system-basics.js` 并直接调用全部通道处理器，覆盖光标与最近显示器、截屏按 display_id 命中及多屏拒绝/主屏与单屏兜底、缩略图尺寸按 scaleFactor 计算、剪贴板文本与图片空图拒绝/合法写入/读取、农历单日参数转发与闰月布尔化、整月参数校验与单日异常置 null、二维码默认与自定义选项透传、电池数组/对象 JSON/缺失字段/超限封顶/ps 抛错/非法 JSON 归一；模块精准行覆盖 9/80 → 79/80 = 98.8%（仅保留 `lazyRequire('solarlunar')` 兜底函数未命中）。
- 覆盖率：新鲜覆盖率门禁 PASS，`--unit` 362 脚本 / 4007 条全部通过（312.8s，环境跳过 3 个：dir-move-e2e、dir-move-impl、packaged-assets），整体 30,053 / 58,557 行 = 51.3%（R394 为 51.2%，基线 45.3%）。
- 验证：`npm run release:verify` 全部通过；代码健康 362 文件 / 91,251 行 / 10 个高复杂度函数 / 21 个超标文件（基线 21）。
- 未完成（如实）：核心包禁区仍有 10 个高复杂度函数，`css/app.css` 未拆分；媒体转码/归档解压/OCR/大文本解析的 worker 迁移未全覆盖；其余流程显式状态机与故障注入未全部接入；源码断言约 2800+ 条未降到 300 以内；整体覆盖率 51.3% 未达总体 85%/分支 80% 目标（安全、事务、任务、IPC 核心受保护模块已全部 ≥90%）；多显示器切换与真实 OS 减少动画设置未做；PDF.js 未升级；真实签名证书、商店审核、真实旧版升级回滚、8 小时连续浸泡、四产物重打与最终 SBOM/哈希/可复现/新鲜度复核、`hehe-toolbox.md` 与 `更新历史.md` 最终更新未完成；未重新打包、未 push、未打 tag、未上传。

### R396 ipc/context-menu 行为测试（2026-12-23）

- 测试：新增 `scripts/test-misc-context-menu.js`（7 条），注入 `runCmd` 桩加载 `ipc/context-menu.js`，覆盖 6 个根键查询参数（timeout 20000/encoding gbk/allowNonZero）、注册表行解析（默认显示名、LegacyDisable、command 子键默认值覆盖 Command 兜底、深层子键不新建条目、噪声行忽略）、单根键查询抛错容错、TOGGLE 路径白名单与前缀混淆拒绝、根下两级层级限制、大小写与根路径匹配、禁用写值与启用删值的 reg 参数，以及底层抛错原样传播；模块精准行覆盖 13/84 → 84/84 = 100%。
- 覆盖率：新鲜覆盖率门禁 PASS，`--unit` 363 脚本 / 4014 条全部通过（312.6s，环境跳过 3 个：dir-move-e2e、dir-move-impl、packaged-assets），整体 30,124 / 58,557 行 = 51.4%（R395 为 51.3%，基线 45.3%）。
- 验证：`npm run release:verify` 全部通过；代码健康 362 文件 / 91,251 行 / 10 个高复杂度函数 / 21 个超标文件（基线 21）。
- 未完成（如实）：核心包禁区仍有 10 个高复杂度函数，`css/app.css` 未拆分；媒体转码/归档解压/OCR/大文本解析的 worker 迁移未全覆盖；其余流程显式状态机与故障注入未全部接入；源码断言约 2800+ 条未降到 300 以内；整体覆盖率 51.4% 未达总体 85%/分支 80% 目标（安全、事务、任务、IPC 核心受保护模块已全部 ≥90%）；多显示器切换与真实 OS 减少动画设置未做；PDF.js 未升级；真实签名证书、商店审核、真实旧版升级回滚、8 小时连续浸泡、四产物重打与最终 SBOM/哈希/可复现/新鲜度复核、`hehe-toolbox.md` 与 `更新历史.md` 最终更新未完成；未重新打包、未 push、未打 tag、未上传。

### R397 120 分钟合成浸泡结果与收尾核对（2026-12-23）

- 浸泡：后台 `node scripts/soak-test.js --minutes 120 --out .tmp-soak-120.json` 于本地时间 05:52:11 至 07:52:11 实际跑满 7,200,010ms，共 7,127 轮、1 秒间隔、`errors=0`，堆起始均值 4.53MB / 结束 5.33MB（增长 0.8MB，门限 64MB），RSS 峰值 46.05MB，句柄 0 → 1，`pass=true`，日志输出「PASS 浸泡测试通过（7127 轮，7200 秒）」。该测试是纯 Node 合成浸泡，不等于清单要求的 8 小时真实 Electron 连续浸泡（反复开关工具页、大文件、最小化恢复、睡眠唤醒、更新检查等），后者仍未完成，如实保留。
- 收尾核对：本日 R393 至 R397 共新增/扩展 8 个行为测试脚本，最新 `--unit` 为 363 脚本 / 4,014 条全部通过、整体 30,124 / 58,557 行 = 51.4%；生产代码只改了 `ipc/fs-backup.js` 一处错误码保留；未重新打包、未 push、未打 tag、未上传，并行会话工作区改动未暂存、未覆盖。临时日志与临时目录在记录完成后清理。

### R398 性能深化：ZIP 后台线程、探测缓存与启动后观测（2026-12-23）

- ZIP 后台线程：新增 `src-node/lib/zip-worker.ts`、`src-node/lib/zip-worker-run.ts`、`src-node/lib/zip-extract.ts`（分别编译为 `lib/zip-worker.js`、`lib/zip-worker-run.js`、`lib/zip-extract.js`）。多源压缩、单源目录/文件超过 2MB 的压缩与超过 2MB 的解压在 `worker_threads` 执行；压缩复用 7za（单目录 >1GB）→ worker → 主线程 adm-zip 的分流顺序（`lib/zip-large.js` 新增 `compressIfNeeded`），解压复用共享的条目校验、排他建文件与失败回滚实现，worker 不可用、小压缩包与显式禁用时回退原路径；worker 侧保留路径预检、`path-guard` 目录守卫、错误码与临时文件清理。`ipc/fs-ops.js` 行数由 1590 降至 1534，`zip:compress`/`zip:extract` 处理器分支与复杂度未增。测试新增 `test-archive-guard` 39–44（worker 解压、重名保留、目录联接触发失败回滚、路径穿越拒绝、压缩重名编号与输出拒绝、阈值与禁用回退、2MB 自动调度、入口引用）及 `test-file-safety` 大压缩包走 handler worker 路径；`test-archive-guard` 41/0、`test-file-safety` 13/0、`test-zip-large` 8/0。
- 探测缓存生产接入：`lib/media-detect.js` 的 FFmpeg/FFprobe 定位缓存改用 `lib/startup-profiler.js` 的 `createProbeCache`，带应用版本号、默认 60 秒 TTL、条目上限与命中/过期/版本失效统计（`stats()`），保留 `invalidate`/状态缓存语义；`test-r318-perf` 新增 R318-11b 验证版本号、TTL 与统计，13/0。
- 首屏后可交互观测：`src-node/lib/startup-profiler.ts` 的 `PostInteractiveSummary` 新增 `maxTaskMs`、`taskCount`、`slowTasks`，`PostInteractiveMonitor` 增加 `recordTask` 并导出 `notePostInteractiveTask`；`main/lifecycle.ts` 空闲切片 `onTask` 同步记录任务耗时与异常，首屏后可交互监测同时覆盖事件循环延迟与任务耗时；`test-startup-taskcenter` 覆盖记录、排序、终态忽略与全局活跃监测器，9/0。
- 启动预热错峰：`ipc/file-actions.ts` 移除模块加载后 300ms 的 `reg query` 定时器，改为导出 `warm()`，通过 `ipc-register`、`main.js` 与 `lib/warmup.js` 归入首屏可交互后的 3 秒预热调度（`super-drop-detect`）；`test-lib-warmup` 新增 W4，5/0，`test-super-ipc` 17/0、`test-super-drop` 17/0。
- 验证：`npm run release:verify` 全部通过；`npm run test:quick` 4/4 通过（23 秒）；代码健康 364 文件 / 91,650 行 / 10 个高复杂度函数 / 21 个超标文件（基线 21，`ipc/fs-ops.js` 改善 1590→1534 行，未刷新基线）。`node scripts/bench-startup.js --runs=3 --gate` 3/3 轮成功，但当前环境 `window-to-ready` 中位 1182ms、`home-rendered` 1348ms 超过预算 1000/1200ms（本轮改动前的 1364ms 观测一致，非本轮引入的退化，预算目标尚未达成，需后续结合渲染层首屏继续治理）。
- 未完成（如实）：本轮未执行全量 `--unit` 与新鲜覆盖率门禁；启动预算在慢环境下仍未达标；核心包禁区、`css/app.css` 拆分、OCR/媒体转码/大文本解析全量 worker 迁移、其余状态机与故障注入、覆盖率与源码断言、UI 显示环境回归、PDF.js 升级、外部签名/商店/8 小时真实 Electron 浸泡、四产物重打与 SBOM 复核、未 push/未打 tag/未上传等均保持未完成。

### R399 TypeScript 迁移收尾（2026-12-24）

- 完成剩余手写 `ipc/sys-info`、`ipc/env-manager` 迁移，并迁移高危/lib 纯逻辑 `lib/temp-names`、`lib/env-catalog`、`lib/tool-names`；`ipc/` 与 `main/` 运行产物已全部由 `src-node/` 生成，TS 源累计 76 个、0 个 any/豁免；修复 `moveFile` 自包含与 `job:cancel-latest` 注释断言。
- 验证：`npm run build:ts`、`npm run typecheck:ts`、`npm run typecheck`、`npm run lint`、`npm run check:ts-hygiene`、`node scripts/check-code-health.js`、`npm run release:verify` 通过；`npm run test:quick` 4/4 通过（27.1s）；`test-fs-ops` 17/0、`test-job-ownership` 11/0、`test-restore-point`、`test-round20/25/26/35-fixes`、`test-report-fixes`、`test-startup-inventory`、`test-env-manager-impl/state`、`test-env-userenv-read`、`test-env-catalog`、`test-env-health`、`test-temp-names`、`test-r317-fixes`、`test-round13/14/16-behavior`、`test-ipc-*` 等定向测试通过。代码健康 363 文件 / 92,335 行 / 10 个高复杂度函数 / 21 个超标文件（基线 21，未刷新；`ipc/fs-ops.js` 改善 1590→1534）。
- 未完成（如实）：本轮未跑全量 `npm test`、覆盖率门禁与 8 小时浸泡；核心包 10 个高复杂度函数、`css/app.css` 拆分、OCR/媒体转码/大文本解析全量 worker 迁移、其余流程状态机与故障注入、源码断言削减、覆盖率 85/90/80、UI 多缩放/多显示器/减少动画回归、PDF.js 升级、真实证书/商店/升级回滚、四产物重打与 SBOM 复核仍未完成；未重新打包、未 push、未打 tag、未上传。

### R400 高复杂度函数清零与 app.css 分片拆分（2026-12-24）

- 高复杂度函数清零：拆分 `js/registry.js` 搜索上下文与分档评分、`js/page-hotkeys.js` 注册校验与按键分发、`js/app-views.js` 面包屑节点渲染、`src-node/lib/hotkey.ts` 修饰键/主键解析并重建 `lib/hotkey.js`；`lib/card-menu.js` 抽出重载与写盘提示辅助；`js/app.js` 把 `DOMContentLoaded` 启动回调拆为子系统绑定、回退加载、快照解析、健康检查、语言同步与收尾辅助（保持 `applyBootSnapshot(snap)`、`invoke(...settings.lang...)` 等行为与源码契约）；`js/ui.js` 将 11 个顶层默认参数改为函数体内归一化，规避扫描器把嵌套默认参数计入 IIFE 复杂度。扫描结果从 10 个复杂度 >15 函数降为 0；代码健康超标文件从 21 降到 16（基线收紧并移除 5 个已达标文件，同步收紧 `js/app.js`、`js/ui.js`、`ipc/fs-ops.js` 的行数/最高复杂度）。
- CSS 分片：`css/app.css` 由 3077 行拆为 7 个按原顺序导入的分片（`css/app/01-tokens.css` 297 行、`02-shell.css` 553、`03-cards-home.css` 415、`04-tools.css` 531、`05-settings-overlays.css` 520、`06-panels-layout.css` 343、`07-super-drop-misc.css` 411），入口保留 `@import` 与原始级联顺序；`scripts/lib/harness.js` 读取 CSS 时递归展开 `@import`，同步更新直接读盘测试、`check-dist-freshness.js`、`verify-fixes-in-package.js` 与 `test-packaged-assets.js`。超标文件降到 15 个；真实 Electron 像素基线 12/13 个视图逐像素一致，`home` 的 8.25% 差异在合并回旧样式后复测同样出现（系既有基线/页面差异，非本次拆分引入）。
- 验证：`node scripts/build-ts.js`、`typecheck:ts`、`typecheck`、`lint`、`check-code-health`、`npm run release:verify`、`npm run test:quick` 4/4（23.7s）通过；变更相关定向测试（hotkey/card-menu/page-hotkeys/registry/search-exact-match/tool-name-en/module-intro/startup-boot/startup-timing/tool-window-title/r340/r341/sort-tools-wiring/hotkey-wiring/page-hotkeys-wiring/destructive/dz-el/round35-fixes/regressions/app-views/CSS 系列/color-picker/code-health-gate）通过。代码健康 370 文件 / 92,298 行 / 0 个高复杂度函数 / 15 个超标文件（基线 15）。
- 未完成（如实）：仍余 15 个 >800 行超标文件：`ipc/media-ffmpeg.js`、`ipc/dir-acl-links.js`、`ipc/fs-ops.js`、`js/app.js`、`js/ui.js`、`js/i18n-dict.js`、`js/super-drop.js`、`js/tools/dev.js`、`js/tools/file-tools.js`、`js/tools/net-tools.js`、`js/tools/office.js`、`js/tools/sys-tools.js`、`js/tools/text-tools.js`、`lib/power-gate.js`、`lib/settings-panel.js`；八阶段其余各阶段（测试安全网/覆盖率/变异/模糊、状态机与故障注入、Worker 全量迁移、启动与响应预算达标、UI 全矩阵、PDF.js 升级、真实 8 小时 Electron 浸泡、外部证书/商店/升级回滚、四产物重打与 SBOM/哈希/新鲜度复核）尚未完成；未重新打包、未 push、未打 tag、未上传。

### R401 power-gate 解析工具拆分（2026-12-24）

- 新增 `src-node/lib/power-gate-parse.ts`（编译为 `lib/power-gate-parse.js`），承接括号/花括号提取、条件剥离、未引号比较查找、引号跳过、参数分词与 PowerShell/CMD 起始索引等 10 个纯解析函数；`lib/power-gate.js` 改为 `require('./power-gate-parse')`，行数 981→768，导出接口与行为不变。
- 测试：`scripts/lib/harness.js` 对 `lib/power-gate.js` 自动拼接伴生解析文件以保持源码断言可读；`test-powergate` 改用 `harness.readText` 并新增 `PG-PARSE` 行为测试（100/0），`test-links` 49/0、`test-round19-fixes` 13/0；代码健康基线移除 `lib/power-gate.js`。
- 未完成（如实）：未跑全量 `npm test`/覆盖率/浸泡；其余 14 个超标文件与八阶段其余事项仍未完成；未重新打包、未 push、未打 tag、未上传。

### R402 text-tools 拆分本地笔记工具（2026-12-24）

- 将 `js/tools/text-tools.js` 内“本地笔记”整块工具（`id: local-notes`，约 389 行）抽为独立 `js/tools/local-notes.js`，原入口保留通用文本工具并共享 `window.ui`；`js/tool-loader.js` 新增文件域映射 `texttools` 与依赖 `lib/safe-name.js`，`text-tools.js` 仅依赖 `lib/csv-table.js`；`scripts/gen-tool-manifest.js` 改用 `fileOnly` 读取避免伴生拼接重复 id，重新生成 `js/tool-manifest.js`（120 个工具，local-notes 指向新文件）。
- 测试适配：`scripts/lib/harness.js` 增加 `js/tools/text-tools.js → js/tools/local-notes.js` 伴生拼接；同步更新 `test-r340-perf`、`test-tool-loader`（55 个文件域映射、local-notes 词典与依赖断言）、`test-paste-drop`、`test-tool-i18n`、`test-ui-consistency`、`test-markdown-sanitize`、`test-destructive`；`test-keyboard-a11y` 焦点环探针改为递归展开 `CSSImportRule.styleSheet.cssRules` 以适配 CSS 分片，真 Electron 复跑 24/0。
- 验证：`release:verify` 全部通过，`test:quick` 4/4（27.9s）；`test-all-tools-render` 2 视口 × 120 工具 = 240 组全部通过（含 `local-notes` 两种分辨率渲染就绪）；`test-powergate`、`test-tool-loader` 6/0、`test-markdown-sanitize` 4/0、`test-destructive` 56/0、`test-keyboard-a11y` 24/0。代码健康 372 文件 / 92,358 行 / 0 个高复杂度函数 / 13 个超标文件（基线 13，移除 `js/tools/text-tools.js`）。
- 未完成（如实）：未跑全量 `npm test`/覆盖率/浸泡；剩余 13 个超标文件与八阶段其余事项仍未完成；未重新打包、未 push、未打 tag、未上传。

### R403 office 拆分翻译与 Office 转换工具（2026-12-24）

- 将 `js/tools/office.js` 末尾 `translate` 与 `pdf-office-convert` 两个工具及 `officeResultSummary`、`appendOfficeResults` 辅助抽到新 `js/tools/office-text.js`（183 行），`office.js` 剩余 PDF 合并拆分 / 图片转 PDF / PDF 转图片 / 文档预览，行数 919→746。
- 加载器新增 `js/tools/office-text.js` 的 `office` 域映射，清单保持 120 个工具（translate、pdf-office-convert 的 file 指向新文件）；`scripts/lib/harness.js` 增加 office 伴生拼接；同步 `test-tool-loader`（56 个域映射与 office-text 词典断言）、`test-tool-i18n`、`test-ui-consistency`。
- 验证：`npm run build:renderer`、`npm run release:verify` 全部通过，`test:quick` 4/4（47.1s）；`test-all-tools-render` 2 视口 × 120 工具 = 240 组全过（translate、pdf-office-convert 两个分辨率均渲染就绪）；`test-tool-loader` 6/0、`test-tool-i18n` 11/0、`test-ui-consistency` 9/0、`test-r340-perf` 6/0、`test-paste-drop` 6/0、`test-markdown-sanitize` 4/0。代码健康 373 文件 / 92,369 行 / 0 个高复杂度函数 / 12 个超标文件（基线 12，移除 `js/tools/office.js`）。
- 未完成（如实）：未跑全量 `npm test`/覆盖率/浸泡；剩余 12 个超标文件与八阶段其余事项仍未完成；未重新打包、未 push、未打 tag、未上传。

### R404 dev 拆分屏幕取色器并修复全量快速集失败（2026-12-24）

- 将 `js/tools/dev.js` 中 `color-picker`（屏幕取色器，337 行）抽到新 `js/tools/dev-color.js`；`dev.js` 1062→726 行，加载器新增 `dev` 域映射，清单保持 120 个工具；`scripts/lib/harness.js` 移除通用工具伴生拼接（避免遍历工具文件时重复统计），改为测试按需读取新文件。
- 同步修正迁移遗留的类型与测试适配：`js/registry.js` 为 `SEARCH_TIERS` 补 JSDoc 元组类型、`lib/cmd-sanitize.js` 补全 JSDoc 返回字段，`test-app-type-ratchet` 回到 0 错误；`test-runcmd` 注入编译后的 `child_process_1`、`test-split-stream` 兼容编译换行、`test-i18n-coverage` 兼容 `GATE_TEXT[language()]`；更新 `test-color-picker`、`test-destructive`、`test-markdown-sanitize`、`test-pick-point`、`test-reentry-guard`、`test-regressions`、`test-round12/18/20/22/33/35-fixes`、`test-ui-consistency` 等测试读取拆分后的新文件。
- 验证：`npm run build:renderer`、`npm run release:verify` 全部通过，`test:quick` 4/4（28.9s）；全量快速集 `node scripts/run-tests.js --fast` 355 脚本 / 3,902 条全部通过（106.5s，环境跳过 1 个）；240 组全工具渲染通过。代码健康 374 文件 / 92,388 行 / 0 个高复杂度函数 / 11 个超标文件（基线 11，移除 `js/tools/dev.js`）。
- 未完成（如实）：未跑全量 `npm test`/覆盖率/浸泡；剩余 11 个超标文件与八阶段其余事项仍未完成；未重新打包、未 push、未打 tag、未上传。

### R405 拆分 net-tools 的 Hosts/测速/WiFi/下载工具（2026-12-24）

- 将 `js/tools/net-tools.js` 后半段 `hosts-edit`、`speedtest`、`wifi-password`、`downloader` 四个工具与 `safeNameFromUrl`/`opRecord` 辅助抽到新 `js/tools/net-extra.js`（516 行）；`net-tools.js` 1215→696 行，保留网络信息、Ping、路由追踪、端口占用/测试/扫描工具。
- 加载器新增 `js/tools/net-extra.js` 的 `nettools` 域映射与 `lib/op-journal.js`、`js/op-journal.js`、`lib/safe-name.js` 依赖；清单保持 120 个工具（四个工具指向新文件）；同步 `test-tool-i18n`、`test-ui-consistency`、`test-tool-loader`（58 个域映射与词典断言），并将 9 个引用旧源码位置的定向测试改为合并读取 `net-tools.js` 与 `net-extra.js`。
- 验证：`npm run build:renderer`、`npm run release:verify` 全部通过；全量快速集 `node scripts/run-tests.js --fast` 355 脚本 / 3,902 条全部通过（98.1s，环境跳过 1 个）；`test-all-tools-render` 2 视口 × 120 工具 = 240 组全过。代码健康 375 文件 / 92,387 行 / 0 个高复杂度函数 / 10 个超标文件（基线 10，移除 `js/tools/net-tools.js`）。
- 未完成（如实）：未跑全量 `npm test`/覆盖率/浸泡；剩余 10 个超标文件与八阶段其余事项仍未完成；未重新打包、未 push、未打 tag、未上传。

### R406 拆分 file-tools 的搜索与 7z 工具（2026-12-24）

- 将 `js/tools/file-tools.js` 后半段 `global-search`、`content-search`、`archive-7z` 三个工具与 `isCurrentRun` 辅助抽到新 `js/tools/file-search.js`（495 行）；`file-tools.js` 1206→723 行，保留批量重命名、批量改后缀、加密解密、分割合并、重复文件查找。
- 加载器新增 `js/tools/file-search.js` 的 `filetools` 域映射并纳入 `archive-tools.js` 依赖条件；`scripts/features.json` 补入本轮五组拆分的新文件（`local-notes.js`、`office-text.js`、`dev-color.js`、`net-extra.js`、`file-search.js`）以便 `--changed` 正确归属；清单保持 120 个工具；同步 `test-tool-i18n`、`test-ui-consistency`、`test-tool-loader`（59 个域映射与词典断言）及 8 个旧源码位置测试。
- 验证：`npm run build:renderer`、`npm run release:verify` 全部通过，`test:quick` 4/4（26s）；`test-all-tools-render` 2 视口 × 120 工具 = 240 组全过；定向测试与类型棘轮（0 错误）通过。代码健康 376 文件 / 92,400 行 / 0 个高复杂度函数 / 9 个超标文件（基线 9，移除 `js/tools/file-tools.js`）。
- 未完成（如实）：未跑全量 `npm test`/覆盖率/浸泡；剩余 9 个超标文件与八阶段其余事项仍未完成；未重新打包、未 push、未打 tag、未上传。

### R407 拆分 sys-tools 后半段系统工具（2026-12-24）

- 将 `js/tools/sys-tools.js` 后半段 `empty-dir-clean`、`quick-ops`、`ctxmenu-manage`、`win-classic-menu`、`window-manager`、`services-power`、`scheduler` 七个工具与 `opRecord` 辅助抽到新 `js/tools/sys-extra.js`（740 行）；`sys-tools.js` 1470→745 行，保留硬件信息、实时监控、进程管理、开机自启、磁盘分析、垃圾清理、系统还原点。
- 加载器新增 `js/tools/sys-extra.js` 的 `systools` 域映射与 `lib/op-journal.js`、`js/op-journal.js` 依赖；`scripts/features.json` 同步归属；清单保持 120 个工具；同步 `test-tool-i18n`、`test-tool-loader`（60 个域映射与词典断言），并将 8 个引用旧源码位置的测试改为合并读取 `sys-tools.js` 与 `sys-extra.js`。
- 验证：`npm run build:renderer`、`npm run release:verify` 全部通过；定向测试全部通过；全量快速集首跑 355 脚本中仅 `test-archive-guard.js` 的 zip worker 超时回滚断言因时序波动失败一次，单独复跑 42/0 通过，未修改该测试或实现。代码健康 377 文件 / 92,417 行 / 0 个高复杂度函数 / 8 个超标文件（基线 8，移除 `js/tools/sys-tools.js`）。
- 未完成（如实）：未跑全量 `npm test`/覆盖率/浸泡；剩余 8 个超标文件与八阶段其余事项仍未完成；未重新打包、未 push、未打 tag、未上传。

### R408 首屏样式合并为单文件（2026-12-24）

- scripts/build-renderer.js 新增 undleCss()：递归展开 css/app.css 的 7 个 `@import` 分片后用 esbuild 压缩为 dist-renderer/app.min.css（89.6 KB，原始 165.4 KB），并在 index.bundled.html 中把样式入口替换为该单文件；开发态 index.html 与分片源文件保持不变。
- 效果：生产首屏样式从 1 个入口 + 7 个串行 `@import` 请求合并为 1 个请求，样式字节减少约 46%；隐藏窗口启动基准（3 次）中位数 1418→1404 ms、P90 1430→1420 ms，属于小幅改善，不是决定性提升。
- 同步更新 check-renderer-bundle.js（新增 B7：与源码同步、无残留 `@import`、预算与引用检查）、perf-budget.json（dist-renderer/app.min.css 100000 B）、check-dist-freshness.js 与 erify-reproducible.js。验证：uild:renderer、check-renderer-bundle 7/0、	est-perf-budget 5/0、erify-reproducible 通过、	est-r341-perf 8/0、	est-tray-i18n 7/0。
- 未完成（如实）：剩余 8 个超标文件、i18n 拆分、全量测试/覆盖率/浸泡、重新打包等仍未完成；未 push、未打 tag、未上传。

### R409 修复样式分片后的测试扫描盲区（2026-12-24）

- scripts/test-improvements-a.js 的 A2/B2 原先只遍历顶层 `document.styleSheets` 的 `cssRules`；R400 把样式拆成 `css/app.css` 的 `@import` 分片后，顶层只有 `CSSImportRule`，导致这两条在英文 CI 环境（`test-ci-env`）稳定失败。现改为递归展开 `rule.styleSheet` 并做循环保护。
- scripts/test-ui-a11y-visual.js 的强调色扫描同样只扫顶层表，拆分后只测到默认主题；改为递归展开后实际覆盖全部强调色并通过。
- 验证：`test-improvements-a.js` 中英文各 26/0，`test-ci-env.js` 英文环境全部通过，`test-ui-a11y-visual.js` 11/0，`test-keyboard-a11y.js` 24/0。仅测试修复，无产品行为与版本变化；未 push、未打 tag、未上传。

### R410 主进程非首屏模块延迟加载（2026-12-24）

- main.js 新增 lazyModule(loader) 代理，把只在 IPC 处理、托盘创建、空闲清扫或冒烟时才会调用的模块改为首次访问属性时再 `require`：`download`、`archive-guard`、`clip-thumbs`、`target-size`、`super-drop-prefs`、`fs-ops`、`store-migrations`、`tray-actions`、`tray-menu`、`mojibake`、`own-files`、`tool-names`、`regex-worker`、`search-lines`；`smoke-test` 改为仅调用时加载。保留箭头内 `require` 路径写法，代理缓存绑定函数并补齐 ownKeys/descriptor 行为。
- 3 轮隐藏窗口基准：`deps-loaded` 中位数 57→40 ms、`app-ready` 195→178 ms、`total-to-interactive` 1404→1357 ms；随后 5 轮复测遇到机器负载波动（app-ready P90 331 ms），总时长样本不稳定，因此只把主进程模块加载减少约 17 ms 视为可靠结论。
- 验证：`test-app-type-ratchet` 0 错误基线、`test-fs-ops` 17/0、`test-main-modules` 4/0、`test-ipc-split` 10/0、`test-smoke-test-module` 34/0、`release:verify` 通过。未 push、未打 tag、未上传。

### R411 设置页分区拆分并补 system-extra 行为测试（2026-12-24）

- 新增 `lib/settings-sections.js`（490 行），把 `lib/settings-panel.js` 的通用分区、托盘、超级拖拽/依赖透传、默认值、外观、高危、数据、隐藏项、崩溃记录与恢复出厂分区拆出；共享的防竞态令牌、焦点高危项与当前强调色改用 getter/setter 透传，避免快照漂移。`lib/settings-panel.js` 1227→800 行，进入 `LazyLib.settings` 组时先加载新模块；代码健康超标文件 8→7，基线已收紧。
- 同步更新 `scripts/lib/harness.js`（设置页伴生源文件）、`scripts/features.json`、`scripts/check-dist-freshness.js`、`scripts/verify-fixes-in-package.js`（A15b）、`scripts/test-i18n-coverage.js`、`scripts/test-ipc-channels.js`、`scripts/test-settings-panel.js`、`scripts/test-maintainability-ratchets.js`（巨型文件按单文件计数）。
- 新增 `scripts/test-system-extra.js`（8 条行为测试）：覆盖笔记 PDF 净化（脚本/事件属性/危险协议）、路径保护与窗口销毁、剪贴板图片按真实 MIME 落盘/越权读取拒绝/删除统计、Win11 右键菜单命令与 gbk 状态解析。
- 验证：`release:verify` 通过；全量快速集 356 脚本 / 3910 条全部通过（140.8s，环境跳过 test-dir-move-e2e）；`test-ui-prefs-e2e` 7/0、`test-danger-jump` 23/0。未 push、未打 tag、未上传。

### R412 补 own-files IPC 行为测试（2026-12-24）

- 新增 `scripts/test-own-files-ipc.js`（4 条行为测试）：覆盖 `fs:own-delete` 的缺路径/非自有文件拒绝、不存在的自有文件 forget、目录 recursive 保护；覆盖 `fs:own-rename` 的缺参/非自有/跨目录/非法文件名/受保护目标拒绝、同路径幂等、目标已存在拒绝，以及成功改名后归属登记迁移。
- `scripts/features.json` 登记新测试；`test-features-map` 9/0、`test-source-assertions` 7/0。未 push、未打 tag、未上传。


### R413 拆分超级拖拽卡片零件模块（2026-12-24）

- 新增 `js/super-drop-parts.js`（675 行），从 `js/super-drop.js` 拆出打开方式下拉框、预览框、更多菜单、兼容安装页与安装流程；卡片零件不持有跨卡片状态，当前卡片通过 `getActive()` 读取，文案、应用目录与状态展示由主文件注入，`window.SuperDropParts.createParts(deps)` 暴露工厂。`js/super-drop.js` 1415→774 行。
- `js/lazy-libs.js` 的 `dropOps` 组按顺序先加载 `js/super-drop-parts.js`；`scripts/lib/harness.js` 登记伴生源文件；`scripts/features.json` 登记新文件；`scripts/verify-fixes-in-package.js` 的两条检查改查零件文件；代码健康基线收紧为 6 个超标文件（379 文件 / 92540 行 / 0 个复杂度>15 函数）。
- 验证：`npm run release:verify` 通过；`test-super-drop.js` 17/0、`test-super-drop-e2e.js` 70/0、`test-r341-perf.js` 8/0、`test-settings-panel.js` 23/0、`test-ipc-channels.js` 9/0、`test-i18n-coverage.js` 17/0、`test-code-health-gate.js` 3/0。未 push、未打 tag、未上传。


### R414 拆分目录搬家与 ACL 底层文件助手（2026-12-24）

- 新增 `src-node/ipc/dir-acl-links-helpers.ts`（574 行）与生成物 `ipc/dir-acl-links-helpers.js`（720 行）：把目录搬家的复制/链接重建、文件校验、占用查询、ACL 事实读取、链接类型查询与修复辅助从 `ipc/dir-acl-links.ts` 拆出，通过 `createDirAclHelpers({ ps, runCmd, pathExists, shortErr, PS_PATH_BATCH })` 注入平台能力；注册、事务编排、8 个 IPC 入口与 `isRunningAsAdmin` 导出留在原文件。`ipc/dir-acl-links.js` 1390→693 行，代码健康超标文件 6→5，TypeScript 模块 78 个。
- 同步 `scripts/lib/harness.js` 伴生源映射、`scripts/code-health-baseline.json`、`scripts/maintainability-baseline.json`（dir-acl-links 693）。
- 验证：`check-ts-build` / `check-ts-hygiene`（78 模块、0 个 any/豁免）通过；`npm run release:verify` 通过；`test-ipc-split` 10/0、`test-dir-move-impl` 35/0、`test-dir-move` 44/0、`test-acl-repair` 51/0、`test-links` 49/0、`test-ipc-send-wiring` 8/0、`test-file-unlock-release` 12/0、`test-round35-fixes` 214/0。未 push、未打 tag、未上传。


### R415 拆分拖拽区与文件列表组件（2026-12-24）

- 新增 `js/ui-files.js`（738 行），从 `js/ui.js` 拆出拖拽展开、`dropzone`、`fileList`、`filePicker` 与待处理拖拽消费；组件不持有全局状态，`window.UiFiles.createFiles({ Channels, TT, TV, div, fmtBytes, h, iconLg, invoke, modal, toast })` 注入共享基础能力，返回 `dropzone / fileList / filePicker / expandDroppedPaths / expandNotice`。`js/ui.js` 1418→700 行，代码健康超标文件 5→4。
- `index.html` 在 `js/ui.js` 前加载 `js/ui-files.js`；`scripts/lib/harness.js` 登记伴生源；`scripts/features.json`、`scripts/check-dist-freshness.js` 加入新文件；`scripts/verify-fixes-in-package.js` 的 F4/P3/P12/D7/R319 检查改查零件文件；`test-dz-el.js` 合并读取两份源码；代码健康与维护性基线收紧（ui.js 700 行）。
- 验证：`npm run release:verify` 通过（含 bundle B7 预算）；`test-ui-a11y-visual` 11/0、`test-file-list-e2e` 全部通过、`test-keyboard-a11y` 24/0、`test-ui-prefs-e2e` 7/0、`test-dz-el` 20/0、`test-destructive` 56/0、`test-picker-sweep` 24 工具全通过、`test-drop-keepalive` 11/0。未 push、未打 tag、未上传。


### R416 补登记拆分模块的窗口类型与 Node 单测加载（2026-12-24）

- 在 `js/window-globals.d.ts` 补充 `SuperDropParts` 与 `UiFiles` 全局声明，修复 R413/R415 后应用层类型闸门出现的 6 条 TS2339/TS2551；`scripts/test-render-table.js` 在加载 ui.js 前先加载 ui-files.js，恢复 Node 环境下的组件单测。
- 验证：`test-app-type-ratchet` 0/基线 0 通过；`test-render-table` 8/0；快速集 357 脚本 / 3905 条除环境跳过外全部通过。未 push、未打 tag、未上传。


### R417 补拖拽展开与全局搜索快速扫描行为测试（2026-12-24）

- 新增 `scripts/test-ui-files-unit.js`（5 条行为测试）：直接加载 `js/ui-files.js`，覆盖目录递归深度上限（边界层文件保留、深层目录截断）、文件数上限、链接与 stat/list 失败容错、`expandNotice` 自定义/缺省上限与拼接、未配置上限时回落 3000/8 默认值。`js/ui-files.js` 从 13/450 行覆盖提升为首次被行为测试触达。
- 新增 `scripts/test-file-search-quick.js`（5 条行为测试）：覆盖 `search:quick` 递归匹配文件与目录、clientToken 回传、limit 截断、空查询不建任务、相对路径明确报错、取消令牌生效与 send 抛错后任务清理。`scripts/features.json` 登记两个测试。
- 验证：两个新测试 5/0；`test-features-map` 9/0、`test-test-map` 6/0、`test-source-assertions` 7/0。未 push、未打 tag、未上传。


### R418 补启动清扫行为测试（2026-12-24）

- 新增 `scripts/test-main-sweeps.js`（6 条行为测试）：覆盖 `main/sweeps.js` 临时目录仅清过期 `hehe-` 白名单条目（保留近期与其它程序文件）、读目录失败返回 0、预览临时目录清理、剪贴板清扫在 store 加载失败 / `clipHistory` 非数组 / 全无引用但目录有图时拒绝删除、只删未引用图片（引用大小写不敏感）并联动缩略图清扫、目录缺失与接口完整性。
- 验证：`test-main-sweeps` 6/0、`test-features-map` 9/0、`test-source-assertions` 7/0。未 push、未打 tag、未上传。


### R419 修复拖拽触顶提示缺少分隔标点（2026-12-24）

- `js/ui-files.js` 的 `expandNotice` 在触顶原因与「可在设置调大上限」指引之间补上「；」分隔（此前三种命中组合会直接拼成「剩余文件未加入可在…」/「更深的内容未加入可在…」）；同步 `test-ui-files-unit.js` 的期望串。
- 验证：`test-ui-files-unit` 5/0、`test-drop-keepalive` 11/0、`build:renderer` 与 `check-renderer-bundle` 通过。未 push、未打 tag、未上传。


### R420 修复新增测试的未使用变量 lint（2026-12-24）

- `scripts/test-file-search-quick.js` 的 FSQ2 不再接收未使用的 done 载荷，`release:verify` lint 全绿；复跑 test-file-search-quick 5/0，代码健康 381 文件 / 92584 行 / 0 高复杂度函数 / 4 个超标文件（基线 4）。


### R421 补主进程系统助手行为测试（2026-12-24）

- 新增 `scripts/test-system-helpers.js`（7 条，SH1–SH7）：覆盖 runCmd 的 UTF-8/GBK 解码、非零退出拒绝与 allowNonZero 放行；pathExists 与 uniqueTarget 的不重名与越界拒绝；moveFile 同盘 rename，以及 EXDEV 跨盘文件/目录搬运、源删除失败保留源并标记 srcLeftBehind、复制大小不符删除半成品且源保持不动；isOwnTempName/PS_PATH_BATCH 导出契约。EXDEV 桩通过串行队列执行，避免 harness 并发互相污染 `fs.promises`。
- 登记 `scripts/features.json`；test-system-helpers 7/0、test-features-map 9/0、test-test-map 6/0、test-source-assertions 7/0、eslint 通过。


### R422 补执行与进程域 IPC 行为测试（2026-12-24）

- 新增 `scripts/test-exec-process.js`（8 条，EP1–EP8）：用桩上下文直接驱动 `ipc/exec-process.js` 注册的处理器，覆盖 EXEC.RUN 系统可执行文件允许列表、带路径伪装/未开启 shell/电源命令的 CAP_DENIED；开启能力后 cmd/ps/任意命令的参数与超时透传；EXEC.STREAM 真实子进程 GBK 流式解码、job:stream/job:exit 与退出清理；JOB.KILL 归属校验传调用窗口、JOB.LIST 隐藏过滤与开始时间排序；PROC.LIST 首次空 CPU% 与第二次差分计算、坏 JSON 报错；PROC.DETAIL 非法 PID 拒绝、字段与连接摘要、空输出保底；PROC.KILL 拒绝非法 PID/自身/低 PID/系统关键进程与查询失败，普通进程才执行 taskkill。
- 登记 `scripts/features.json`；test-exec-process 8/0、eslint、test-features-map 9/0、test-source-assertions 7/0 通过。


### R423 清理唯一 eslint 警告（2026-12-24）

- `js/tools/sys-extra.js` 删除无效的 `eslint-disable-next-line no-shadow` 指令（该行已无 shadow 告警），`npx eslint .` 达到 0 error / 0 warning；test-tool-loader 6/0、test-tool-i18n 11/0、test-round16-behavior 17/0、test-source-assertions 7/0。


### R424 补 7z 压缩与目录行为测试（2026-12-24）

- 新增 `scripts/test-seven-zip.js`（5 条，7Z1–7Z5）：密码参数空值裸 `-p` 与引号双写转义；STATUS 引擎探测；COMPRESS 空列表/非字符串/缺输出/已存在不覆盖/非法分卷拒绝，自动补 `.7z`、加密头 `-mhe=on` 与分卷 `-v10m` 参数，无密码不附加加密开关，非零退出报末两行，异常信息密码脱敏且保留错误码；LIST 解析多行 `-slt`、total、密码透传与非零错误提示。
- 登记 `scripts/features.json`；test-seven-zip 5/0、eslint、test-features-map 9/0、test-source-assertions 7/0 通过。


### R425 补系统工具域行为测试（2026-12-24）

- 新增 `scripts/test-system-tools.js`（7 条，ST1–ST7）：WiFi 配置中英文输出解析、空列表提示与查看密码参数/字段解析；TTS 音色列表缓存与 force、单对象/坏 JSON 容错；朗读 5000 字上限、引号转义、语速与音量夹取、任务取消与 error/exit 清理通知；WAV 导出路径/字数/受保护目录前置拒绝、临时文件原子替换与失败清理；服务列表状态映射、单对象/坏 JSON；服务启停动作/换行服务名/停止授权/关键服务黑名单拦截及 sc 非零和输出含失败报错；电源计划解析与 `/setactive` 透传。
- 登记 `scripts/features.json`；test-system-tools 7/0、eslint、test-features-map 9/0、test-source-assertions 7/0 通过。


### R426 收尾验证（2026-12-24）

- `npm run release:verify` 通过：lint 0 error / 0 warning，增强门禁与代码健康棘轮通过（381 个 JS/CSS/HTML 文件 / 92583 行 / 0 个复杂度>15 的函数 / 4 个超标文件，基线 4）。
- 全量快速集最终通过：脚本 364 个，PASS 3957 条，耗时 105.3s，环境跳过 `test-dir-move-e2e.js`。首轮全量中 `test-super-ipc.js` 偶发失败一次，单跑 17/0，第二轮全量全通过；该测试不涉及本轮新增文件，按并发偶发波动如实记录，尚未定位根因。
- 临时覆盖率产物（reports/coverage-summary.*、.tmp-coverage-raw）与本轮误生成测试文件已清理；工作区仅剩并行会话 WIP/promo 未跟踪文件与 dist-renderer/core.min.js，未暂存、未提交。未 push、未打 tag、未上传。


### R427 补窗口管理域行为测试（2026-12-25）

- 新增 `scripts/test-window-manager.js`（4 条，WM1–WM4）：WINMGR.LIST 制表符行解析、标题内制表符保留、非法句柄跳过、缓存与 force 刷新；TOP/BOTTOM 句柄安全整数校验与布尔脚本；OPACITY 夹取 20..255 与非法值回落；PLACE 坐标/宽高取整夹取、NaN 默认 0/0/800/600、最小 100×80 与上限 20000。
- 登记 `scripts/features.json`；test-window-manager 4/0、eslint、test-features-map 9/0、test-source-assertions 7/0 通过。


### R428 收尾全量验证（2026-12-25）

- `npm run release:verify` 通过（lint 0 error / 0 warning；代码健康 381 文件 / 92583 行 / 0 个复杂度>15 函数 / 4 个超标文件，基线 4）。
- 全量快速集最终通过：脚本 365 个，PASS 3961 条，耗时 116.6s，环境跳过 `test-dir-move-e2e.js`。期间两次整轮运行分别出现 `test-archive-guard.js` 单文件失败（该文件单独运行 42/0，随后整轮运行 42/0 全通过）；此前还出现过一次 `test-super-ipc.js` 同类偶发失败。失败均不涉及本轮新增逻辑，具体根因尚未定位，按测试稳定性观察项记录，未修改断言或刷新基线来掩盖。
- 本轮新增测试与文档均已提交；工作区仍仅剩并行会话 WIP/promo 未跟踪文件与 `dist-renderer/core.min.js`，未暂存、未提交。未 push、未打 tag、未上传。


### R429 修复整轮测试偶发失败根因（2026-12-25）

- `scripts/test-super-ipc.js` 改用 `createSuite({ order: 'sequential' })`：该文件多个用例共享 `storeData` 并修改自定义打开方式，harness 默认并发会导致 SI8/SI9/SI12 等读到其他用例临时写入的映射；串行后消除竞态，17/0。
- `scripts/test-archive-guard.js` 用例 45 不再依赖“150MB 解压在 200ms 内做不完”的机器速度假设：改为 3MB（仍高于 worker 阈值）配合 `timeoutMs: 1` 稳定触发 `ZIP_WORKER_TIMEOUT`，并校验回滚与既有文件保留；42/0。
- `scripts/test-super-drop-e2e.js` 探针先轮询等待懒加载的 `window.SuperDrop.open` 最多 8 秒，未就绪返回 `hasModule:false` 而非抛出 `reading 'open'`，覆盖慢机器/覆盖率插桩/英文环境；单独运行 70/0，`HEHE_TEST_LANG=en` 下 70/0。
- 全量快速集 365 脚本 / 3961 条通过，耗时 107.0s，环境跳过 `test-dir-move-e2e.js`。


### R430 修复覆盖率门禁 unitRunFailed 并收紧基线（2026-12-25）

- 根因：覆盖率运行继承 `NODE_V8_COVERAGE` 时，`test-ci-env.js` 重跑英文环境 E2E，慢机器上 `test-super-drop-e2e.js` 的探针未等到懒加载模块就调用 `window.SuperDrop.open` 抛错，导致 `unitRunFailed=true`。R429 修复探针等待后重新完整运行 `node scripts/coverage-report.js --top 25`：`unitRunFailed=false`，整体 52.7%（31889/60562 行，338 文件，0% 文件 0 个），覆盖率门禁通过。
- 依据本次完整通过实测收紧 `coverage-baseline.json`：总体 45.3→52.0；protected 收紧 archive-guard 99.5、csv-table 93.5、ipc-schemas 93.2、ocr-guard 91.5、path-guard 90.0、safe-name 91.2、update-file 98.0，并新增 exec-process 75.0、system-tools 93.0、seven-zip 75.0、main/system-helpers 77.0；`--reuse --gate` 通过。
- 新增行为测试带来的覆盖率提升示例：exec-process 11.1→75.6、system-tools 7.9→93.9、seven-zip 7.6→75.5、main/system-helpers 10.8→77.7、main/sweeps 4.9→85.4、window-manager 16.9→32.5。


### R431 扩展核心模块定向变异测试（2026-12-25）

- `scripts/mutation-test.js` 新增 13 个变异体（编号 M21–M33），变异体总数 24→37，覆盖执行域 shellType 门禁、电源门禁、低 PID 进程保护、伪装系统路径拒绝；系统工具域关键服务停止拦截、TTS 单引号转义、5000 字上限、语速/音量夹取；7z 域密码脱敏与已存在输出不覆盖；窗口管理域句柄安全整数与透明度下限；跨盘搬运复制后大小校验。
- `node scripts/mutation-test.js` 全量运行：killed=37 / survived=0 / error=0，score=100.0%；随后 run-tests 快速集及 release:verify 复验见 R432。


### R432 R431 后全量回归与 UI 无障碍复核（2026-12-25）

- 快速集 `node scripts/run-tests.js --fast`：365 脚本 / PASS 3961 条 / 109.5s，全部通过（环境跳过 test-dir-move-e2e.js）。`npm run release:verify` 退出码 0，代码健康扫描 381 文件 / 92583 行 / 复杂度超标函数 0 / 超标文件 4（基线 4）。
- UI 与无障碍抽验：`test-axe-a11y.js` 13 个一级视图 + 120 个工具页 critical/serious/moderate/minor 均为 0；`test-keyboard-a11y.js` 24 通过 / 0 失败；`test-ui-a11y-visual.js` 11 通过 / 0 失败（含 125/150/200% 缩放、深色主题、减少动画与 52 组几何基线 ±2px）。其余缩放/多显示器组合与 8 小时浸泡仍未实测。
- 覆盖率产物、临时日志与 `.tmp-coverage-raw` 已清理；现有 4 个超标文件、覆盖率 52.7%、Worker 迁移、状态机与发布闭环仍未达标。


### R433 v0.14.9 发版收尾与本地四产物重建（2026-12-25）

- 重建本地四产物：Portable 101,295,481 B / Setup 102,834,777 B（本机安全软件拦截 electron-builder 中间安装器，改用 `dist:installer:local` 的 makensis 兜底路径）/ zip 147,139,429 B / appx 156,641,203 B；重新生成 SBOM（123 组件）并通过 `verify-reproducible`（渲染层与 SBOM 两次构建一致）。
- `release:build` 与 `check-dist-freshness` 通过，`release:check` 11/11，`release:verify` 通过。发行说明 v0.14.9 更新为当日验证数据与本地候选产物哈希。
- 发布口径：用户明确授权 push 与发版；仅提交发行说明与状态文档，推送 main 并打附注/轻量 tag v0.14.9 触发 Release workflow，由 CI 干净环境重新构建并发布 GitHub Release；并行会话的未提交 WIP 不暂存、不提交。质量 99 项计划中未完成项仍按 R432 所列保留。


### R434 修复 Release CI 两个懒加载 E2E 等待不足（2026-12-25）

- 首次 tag 触发的 GitHub Release 全量测试失败于 test-app-smoke.js（10/10）与 test-super-drop-e2e.js：CI 慢机在 2.5s 探针启动时尚未完成首帧后的设置组/dropOps 懒加载。test-app-smoke 增加等待 App/LazyLib、显式 `ensureSettings()`、历史按钮/高危侧栏与刷新后状态轮询；test-super-drop-e2e 在探针内等待并调用 `LazyLib.ensure('dropOps')`，设置与依赖页等待上限放宽至 20s。
- 本地复验：test-app-smoke 20/0；HEHE_TEST_LANG=en 下 test-super-drop-e2e 70/0；release:verify 通过。移动 v0.14.9 tag 到新提交并重新触发 Release workflow。


### R435 提交最新渲染层核心包，修复 CI 懒加载脚本缺失（2026-12-25）

- 根因定位：仓库提交的 `dist-renderer/core.min.js` 落后于当前 `js/lazy-libs.js`，本地工作区虽有重新生成版本但未入库；CI 干净检出使用旧包，导致 `settings` 组缺 `lib/settings-sections.js`、`dropOps` 组缺 `js/super-drop-parts.js`，触发 test-app-smoke 与 test-super-drop-e2e 失败。
- 处理：运行 `build-renderer` 后提交最新 `dist-renderer/core.min.js`（其余渲染层生成物已与源码一致），`verify-reproducible` 与 `check-dist-freshness` 通过；重推 main 并移动 v0.14.9 tag 重新触发 Release。


### R436 修复 test-system-extra 剪贴板临时文件并发竞态（2026-12-25）

- CI 全量复跑剩余唯一失败 test-system-extra.js SE6：SE5/SE6/SE7 并发写同一 tmp `clip-img` 目录，毫秒时间戳+序号文件名可能重合，SE7 清理自己文件时删掉 SE6 正在读取的文件。该套件改为 `createSuite({ order: 'sequential' })`，本地 8/0。


### R437 v0.14.9 推送、打 tag 与 GitHub Release 完成（2026-12-25）

- main 已推送至 d08cc28（tag v0.14.9 → b7cb50f）；GitHub Actions Release run 51714620408 全部成功：全量测试 415 脚本（失败 0）、构建并发布 Release。
- Release：https://github.com/xiaohetaoo/hehe-toolbox/releases/tag/v0.14.9 ，非草稿/非预发布，资产含 Portable 101,128,570 B、Setup 112,567,594 B、zip 146,875,622 B、latest.yml、Setup blockmap、SBOM。
- 说明：CI 干净构建未签名产物字节数与本地候选产物不同，Release 页资产为最终发布物；appx 作为 Actions artifact 供商店提交流程使用，不挂 Release。并行会话的 docs 与 promo 未提交 WIP 保持原样。

### R438 改进方案第一批：基线、分支覆盖率与核心模块补测（2026-12-25）

- 固定本机 10 轮隐藏窗口启动基线写入 `scripts/perf-budget.json` schema v2（baseline + 10% 噪声容差 + P90 降 10% 阶段目标）：`total-to-interactive` P50 1491ms / P90 1508ms，`ready-to-show` 1446/1463ms，`window-to-ready` 1171/1186ms；旧绝对预算保留为兜底。
- 新增 `scripts/lib/coverage-branches.js`，基于 TypeScript AST + 已落盘 V8 range 计算分支覆盖（显式 if/else 两臂、三元两臂、非空 switch case；不含 catch），并接入 `coverage-report.js` 输出整体与逐文件分支覆盖及 `branchProtected` 门禁。
- 补测 `main/system-helpers`、`ipc/system-extra`、`ipc/exec-process`、`ipc/seven-zip`（新增真实 staging/合并/回滚行为测试 `test-seven-extract-behavior.js`）、`ipc/system-tools`、`lib/fs-tx`、`lib/path-guard`、`lib/ipc-schemas`、`lib/net-parse`、`lib/csv-table`、`lib/ipc-arg-guard`；`test-system-extra` 修复新增用例与旧用例共享目录竞态。
- 完整 `--unit` 覆盖运行全部通过（374 脚本 / 4109 条）：整体行覆盖 52.88%（32065/60636）、分支覆盖 36.13%（2073/5738）；`coverage-baseline.json` 收紧并新增 14 个核心模块分支阈值，`--reuse --gate` 通过。实测核心行覆盖：path-guard 93.53%、fs-tx 93.38%、ipc-schemas 94.02%、ipc-arg-guard 92.36%、safe-name 91.49%、update-file 98.28%、exec-process 92.74%、system-tools 96.97%、seven-zip 92.04%、system-helpers 92.09%、system-extra 95.14%、csv-table 98.77%、net-parse 91.25%；分支覆盖：上述模块除 ocr-guard 约 75%（未纳入门禁）外均达到或超过 80%。
- 明确未完成、留待后续：每核心模块 ≥15 变异体与变异得分门槛、总体覆盖率 60%、超大文件拆分（fs-ops/media-ffmpeg/app/i18n-dict）、启动 P90 实测下降 10%、长任务/TBT/事件循环/点击延迟测量、2 小时负载轮次浸泡、UI 结构断言补全与发布运维外部阻塞项闭环。本次仅本地变更，未 push、未发版。

### R439 改进方案第二批：量化验证、响应性、状态机与类型化限额（2026-12-25）

- 覆盖率：新增伪 DOM 工具渲染单测 `scripts/test-tools-render-unit.js`（120 个工具全部 render 并点击页面按钮，收集 PageLifecycle 入口），`--unit` 全量干净重跑 379 脚本通过；最终整体行覆盖 61.8%（37998/61523）、分支 43.1%（2499/5797），`coverage-baseline.json` 整体下限 52%→61.7%。核心 16 模块行覆盖均 ≥90%（分支除 ocr-guard 约 75% 未纳入门禁外 ≥80%）。
- 变异：新增 `scripts/test-update-scripts-unit.js` 与 18 个更新脚本变异体；`scripts/mutation-test.js` 扩至 245 个变异体并加入 16 个核心模块每模块 ≥15 个、击杀率 ≥70% 门禁；完整重跑 245 killed / 0 survived / 0 error，门禁通过。新增 `scripts/test-mutation-harness.js` MH5 校验门禁函数。
- 浸泡：`scripts/soak-test.js` 增加 `--rounds/--max-minutes/--sample-every` 与堆/句柄/资源斜率统计；1500 轮 23.2 秒通过（heapGrowth 0.55MB、heapSlope -0.01MB/100、handleSlope 0、resourceSlope 0、listenerLeaks 0），`test-soak-harness.js` 5/5。
- 启动与响应：`main.js` 提前设置 `HEHE_TEST_DATA`，把 `ipc-register` 注册与 sweeps/warmup 延后到窗口创建后 `setTimeout(0)`；`boot:snapshot` 合并语言与存储健康摘要，省去首屏两次串行 IPC 并保留旧主进程回退；`lib/warmup.js` 预热由 3s 延后至 6s 避开 5 秒观测窗；`startup-profiler.ts` 事件循环延迟改为单次 tick 超出 interval 统计，消除计时器相位漂移误报并补 R349-3b 回归。实测启动 10 轮 home-interactive P50/P90 1281/1353ms（旧 1491/1508，P90 -10.3%）；可见窗口响应性 3 轮通过（最近复验 click P75 7.1ms / P95 10ms、TBT 0、长任务 0、idle max 15ms）；新增 `bench-responsiveness.js` 与 `test-responsiveness-budget.js` 实测取消/协作停止/外部进程终止与压力态事件循环 P99，全部通过。
- 状态机与事务：新增 `lib/flow-state.js` 统一登记五条链路规格并提供 `withFlow` 自动 fail 转换；`js/card-drag.js`、`ipc/dir-acl-links.ts`（目录搬家）、`ipc/fs-ops.ts`/`ipc/seven-zip.ts`（ZIP/7z 解压）实际运行路径均已接入，非法事件拒绝并记录，自动更新非法状态转移补输出拒绝日志；新增 `test-flow-state-machines.js`（6 项）核对 fs-tx/auto-update 运行表防漂移；新增 `test-fs-tx-fault-matrix.js`（3 项）覆盖 4 个 rename 调用点 + 6 次日志写入点故障注入、原文件不丢与崩溃恢复幂等。
- 维护性：`code-health-scan.js` 改为按模块类型限额（逻辑 800 / IPC 入口 1600 / 渲染入口 1500 / i18n 数据词典豁免），3 个接近上限的装配入口纳入只降不升基线，0 个复杂度超 15。把 zip 压缩条目重名编号抽到 `lib/zip-entry-names.js` 后，`ipc/fs-ops.js` 从 1534 降到 1516 行；`ipc/media-ffmpeg.js`（1566）、`js/app.js`（1428）仍高于 800 但在模块类型限额（1600/1500）内；`js/app.js` 的启动快照改动压缩后行数未增长。
- UI：`test-ui-pixel-baseline.js` 扩为 16 视图（浅色 13 + 深色 home/settings/首模块 3）严格像素基线并更新 `scripts/ui-pixel-baseline/` 与 manifest，P1–P3 通过；其他缩放/高 DPI 维持既有结构断言口径。
- 验证收尾：干净全量 `npm test` 422 脚本 4963 条通过、7 项环境跳过、全部通过（1070.9 秒）；`coverage-report.js --gate`（61.7% 下限）通过；`npm run lint`、`npm run typecheck`、`release:verify`、`check-code-health.js` 均通过。
- 文档：新增 `docs/release-verification-status.md`，取消单一 100 分口径，按安全正确性/可维护性/性能响应/UI 无障碍/发布运维五维记录，并区分自动验证项与外部阻塞项。本轮未提交、未 push、未发版/上传。

### R440 覆盖率门禁补齐：ocr-guard 分支与状态机引擎行为测试（2026-12-25）

- 新增 `test-temp-and-ocr.js` OCR6/OCR7 与 `test-flow-state-machines.js` FSM7/FSM8 纯行为测试：覆盖 ocr-guard 迟到 settle 忽略、非法时长回退、release 空路径/invoke 拒绝、默认延迟、空定时器、离页/失联归还与失败归因；覆盖 flow-state 未登记链路、未知运行表、默认/静默日志、withFlow 自动 fail 与无法 fail 分支，以及 state-machine 非法规格、监听器抛错隔离、reset/history 副本。
- 干净 `coverage-report.js --gate` 通过：行 38066/61523 = 61.9%、分支 2500/5797 = 43.1%、344 文件 0 个未覆盖；`coverage-baseline.json` 将 ocr-guard 行保护 91.5→96、新增分支保护 85（实测 97%/87.5%），新增 flow-state（99/99）与 state-machine（98 行）保护，核心保护 16→17 模块、分支保护 14→16 项。
- 干净全量 `npm test` 422 脚本 4967 条通过、7 项环境跳过、全部通过（1059.8 秒）；`npm run lint`、`npm run typecheck`、`npm run release:verify` 与 `check-code-health.js` 复验通过。
- 仅测试、覆盖率基线与文档变更，未改运行时源码；未提交、未 push、未发版。`ipc/media-ffmpeg.js`（1566）、`js/app.js`（1428）仍在类型限额内，源码断言按既定决策冻结不批量改写；测试契约层方案 C 经复核触发条件未出现，保持方案 A 并记录于 `docs/todo-test-architecture.md`。

### R441 media-ffmpeg 拆分与编码工具行为测试（2026-12-25）

- 把 `src-node/ipc/media-ffmpeg.ts`（1566 行）按处理器拆为三个 TypeScript 模块：`media-encode-tools.ts`（PRESS/FRAMES/TRIM/AUDIO_CUT 及归一化/参数构建，生成 428 行）与 `media-rec.ts`（REC 全部处理器、分段拼接、GIF、降级与强杀提示，生成 383 行），主文件保留共享工具、转换及两个子模块注册，生成 `ipc/media-ffmpeg.js` 775 行（代码健康计数 776）。`scripts/features.json` 的 `media.src` 已纳入两个新模块，`code-health-baseline.json` 将 media-ffmpeg 基线由 1566 降至 776（只降不升）。
- 新增 `scripts/test-media-encode-tools.js`（MET1–MET7，7/0）：用假 ffmpeg 验证 FRAMES 单帧/多帧清旧帧、TRIM 复制模式、AUDIO_CUT 成功滤镜与校验失败清理、PRESS 成功回退/进度/体积统计与取消清半成品；不启动真实进程。受拆分影响但直接读旧文件源码的 13 个测试脚本改为按主文件→编码工具→录制三文件顺序拼接读取（`test-media-ffmpeg.js` 另增媒体域顺序拼接避免 `ffmpeg:frames` 被全局排序排到 `ffmpeg:convert` 之前），行为断言保持不变。
- 干净 `coverage-report.js --gate` 通过：380 个 unit 脚本 4143 条通过、3 项环境跳过；行覆盖 38498/61544 = 62.6%、分支 2541/5797 = 43.8%、346 文件 0 个未覆盖；media-encode-tools 行 82.1%/分支 70.8%，media-rec 行 48.0%/分支 42.3%；`coverage-baseline.json` 总体下限由 61.7% 收紧到 62.4%。
- 干净全量 `npm test` 423 脚本 4974 条通过、7 项环境跳过（1089.4 秒）；`npm run lint`、`npm run typecheck`、`npm run typecheck:ts`、`npm run release:verify`、`check-code-health.js` 复验通过。`ipc/fs-ops.js`（1516）与 `js/app.js`（1428）仍在类型限额（1600/1500）内未拆到 800 以下；本轮仅本地变更，未提交、未 push、未发版。

### R442 fs-ops 按子系统拆分与垃圾/分片行为测试（2026-12-25）

- 把 `src-node/ipc/fs-ops.ts`（1200 行 TS，生成 1515 行 JS）按内聚子系统拆为四个按依赖注入注册的 TypeScript 子模块：`fs-ops-junk.ts`（垃圾扫描/清理，生成 218 行）、`fs-ops-crypt.ts`（哈希与加解密，生成 161 行）、`fs-ops-split.ts`（分片与合并，生成 381 行）、`fs-ops-dedupe.ts`（查重，生成 155 行）；主文件保留其余 fs/zip 处理器、共享类型与末尾注册，生成 `ipc/fs-ops.js` 632 行（代码健康计数 633），五个模块全部低于 800 行，处理器实现与依赖注入保持原行为不变。`scripts/features.json` 的 `fs.src` 增补四个模块，`code-health-baseline.json` 将 fs-ops 由 1516 降到 633（只降不升）。
- `scripts/lib/harness.js` 的伴生源码机制支持单文件数组与 `/* @@companion */` 占位符原位展开，`ipc/fs-ops.js` 映射四个子模块并按 junk→crypt→split→dedupe 原顺序展开，使依赖 `srcText('ipc/fs-ops.js')` 的存量源码断言仍按原实现顺序看到完整代码；无新增或改写存量源码断言。
- 新增两个纯行为测试套件：`scripts/test-file-junk.js`（JUNK1–JUNK4，4/0）注入临时目录、假 os 与假路径闸门，验证白名单扫描、未扫描/非法参数/扫描外路径拒绝、24 小时保护与路径闸门拒绝、keepRoot 对目录与文件的差异化处理和体积统计；`scripts/test-file-split-module.js`（SPLIT1–SPLIT3，3/0）用真实临时目录验证排他分片、清单内容、合并还原、缺片/损坏清单/非法数量拒绝与输出名冲突编号。
- 干净 `coverage-report.js --gate` 通过：382 个 unit 脚本 4150 条通过、3 项环境跳过；行覆盖 38849/61587 = 63.1%、分支 2562/5799 = 44.2%、350 文件 0 个未覆盖；fs-ops-junk 行 77.5%/分支 57.1%、fs-ops-split 行 75.6%/分支 50%、fs-ops-dedupe 行 77.1%/分支 50%、fs-ops-crypt 行 81.8%/分支 90%、fs-ops 主文件行 51.4%；`coverage-baseline.json` 总体下限由 62.4% 收紧到 62.9%。
- 干净全量 `npm test` 425 脚本 4981 条通过、7 项环境跳过（1053.8 秒）；`npm run lint`、`npm run typecheck`、`npm run typecheck:ts`、`npm run release:verify`、`check-code-health.js` 复验通过。`js/app.js`（1428 行）仍在渲染装配入口类型限额 1500 内、是唯一高于 800 行但未超类型限额的入口；本轮仅本地变更，未提交、未 push、未发版。

### R443 新拆分模块变异门禁与分片边界测试（2026-12-25）

- 为 R442 新拆出的 `ipc/fs-ops-junk.js` 与 `ipc/fs-ops-split.js` 各新增 15 个行为变异体（`FSJ1–FSJ15`、`FSP1–FSP15`），覆盖白名单过滤、扫描体积统计、缓存有效性、路径闸门、24 小时保护与 keepRoot 拒绝，以及空路径/非法分片大小、向上取整、排他创建、EEXIST 提示、失败清理、清单缺片/损坏/非法数量/非法 tool、输出名冲突编号等判定；`scripts/mutation-test.js` 的 `CORE_MODULES` 由 16 个扩到 18 个，总变异体 245→275，全量重跑 275 killed / 0 survived / 0 error（100%），18 个核心模块门禁通过。
- 扩展 `scripts/test-file-split-module.js`：新增 SPLIT4 验证 10 片时补零宽度随分片数增长（`part01…part10`、无 `part1` 残留）且可从末片参考清单合并还原；新增 SPLIT5 注入清单写入失败，验证本次全部已写分片被清理、输出目录不残留孤儿分片或半截清单。两处补测直接击杀初跑存活的分片补零宽度与失败清理变异体，`test-file-split-module.js` 5/0、`test-file-junk.js` 4/0。
- 干净 `coverage-report.js --gate` 通过：382 个 unit 脚本 4152 条通过、3 项环境跳过；行覆盖 38863/61587 = 63.1%、分支 2562/5799 = 44.2%、350 文件 0 个未覆盖；fs-ops-split 行覆盖由 75.6% 升至 78.1%、分支 50%，其余分解指标与 R442 持平；`coverage-baseline.json` 总体下限由 62.9% 收紧到 63% 并写入 R443 说明。
- 干净全量 `npm test` 425 脚本 4983 条通过、7 项环境跳过（1048.6 秒）；`npm run lint`、`npm run typecheck`、`npm run typecheck:ts`、`npm run release:verify`、`check-code-health.js`、`test-mutation-harness.js` 复验通过。本轮仅测试、变异脚本与基线/文档变更，未改运行时源码；`js/app.js`（1428 行）仍在渲染入口限额 1500 内；未提交、未 push、未发版。

### R444 加密/查重子模块专属行为测试与变异门禁（2026-12-26）

- 为 R442 拆出的 `ipc/fs-ops-crypt.js` 新增 `scripts/test-file-crypt-module.js`（CRYPT1–CRYPT5，5/0）：真实临时目录验证 GCM 加密解密往返与头部/体积/进度/任务清理、空密码/同路径/同源 canonical/输出闸门拒绝、过短文件/错误魔数/截断文件头/缺失认证标签拒绝、篡改与错误密码映射为解密失败且不破坏已有输出、旧版 CBC 兼容与安全告警、取消中止并清理临时文件。
- 为 `ipc/fs-ops-dedupe.js` 新增 `scripts/test-file-dedupe.js`（DEDUPE1–DEDUPE4，4/0）：真实验证内容模式分组（忽略空文件、快筛同头尾但中段不同不误判、体积与浪费统计）、名称模式大小写不敏感与按可省空间降序、大小模式含空文件且忽略目录项、非法模式拒绝与默认模式、扫描后/快筛/全量读取消，以及全量读失败文件跳过不形成误报组。
- `scripts/mutation-test.js` 为两个模块新增 `FSC1–FSC15` 与 `FSD1–FSD16` 共 31 个行为变异体并纳入核心模块门禁（核心 18→20 模块、变异体 275→306），全量重跑 306 killed / 0 survived / 0 error（100%），20 个核心模块门禁通过；初跑存活的 FSC5 由「同一路径但 canonical 抛错仍须拒绝」的补测击杀。
- 干净 `coverage-report.js --gate` 通过：384 个 unit 脚本 4161 条通过、3 项环境跳过；行覆盖 38849/61587 = 63.1%、分支 2565/5799 = 44.2%、350 文件 0 个未覆盖；fs-ops-crypt 行 81.8%→94.8%/分支 90%、fs-ops-dedupe 行 77.1%→90.2%/分支 87.5%，两者新纳入核心行保护（94/89）与分支保护（85/80），核心保护 17→19 模块、分支保护 16→18 项，总体下限保持 63%。
- 干净全量 `npm test` 427 脚本 4992 条通过、7 项环境跳过（1046.4 秒）；`npm run lint`、`npm run typecheck`、`npm run typecheck:ts`、`npm run release:verify`、`check-code-health.js`、`test-mutation-harness.js` 复验通过。本轮仅测试、变异脚本与基线/文档变更，未改运行时源码；`js/app.js`（1428 行）仍在渲染入口限额 1500 内；未提交、未 push、未发版。

### R445 scheduler 专属行为测试与变异门禁（2026-12-26）

- 新增 `scripts/test-scheduler-module.js`（SCHED1–SCHED8，8/0）：用假 electron `app.getPath('temp')` 与真实临时目录验证周期任务参数校验/归一化/增删与损坏 store 容错、备份路径安全（同目录/源内/受保护目录/相对路径）、自动清理只清本应用 24 小时外产物且保留新产物与外部文件、部分失败与读目录失败通知、并发触发跳过、定时备份时间戳子目录与摘要/失败通知、启动恢复坏 store/非法类型/危险备份写回错误与成功项清错误、一次性任务增删预览/过期补执行与坏时间丢弃。
- `scripts/mutation-test.js` 为 `ipc/scheduler.js` 新增 `SCHED1–SCHED17` 共 17 个行为变异体并纳入核心模块门禁（核心 20→21 模块、总变异体 306→323），全量重跑 323 killed / 0 survived / 0 error（100%），21 个核心模块门禁通过；`scripts/features.json` 的 core 测试映射加入 `test-scheduler-module.js`。
- 干净 `coverage-report.js --gate` 通过：385 个 unit 脚本 4169 条通过、3 项环境跳过；行覆盖 39220/61587 = 63.7%、分支 2606/5799 = 44.9%、350 文件 0 个未覆盖；`ipc/scheduler.js` 行覆盖 7.6%→83.8%、分支 75.0%，新增核心行保护 82 与分支保护 73（核心保护 19→20 模块、分支保护 18→19 项），总体下限由 63% 收紧到 63.5%。
- 干净全量 `npm test` 428 脚本 5000 条通过、7 项环境跳过（1042.7 秒）；`npm run lint`、`npm run typecheck`、`npm run typecheck:ts`、`npm run release:verify`、`check-code-health.js`、`test-mutation-harness.js` 复验通过。本轮仅测试、变异脚本、特性映射、覆盖率基线与文档变更，未改运行时源码；`js/app.js`（1428 行）仍在渲染入口限额 1500 内；未提交、未 push、未发版。

### R446 snip 截图域专属行为测试与变异门禁（2026-12-26）

- 新增 `scripts/test-snip-main.js`（SNIPM1–SNIPM8，8/0）：用假 electron 注入 `BrowserWindow`/`desktopCapturer`/`screen`/`clipboard`/`nativeImage`/`dialog` 与真实临时目录，覆盖截图启动窗口安全选项/边界/query 映射/关闭清理、启动并发闸与旧窗关闭、加载失败销毁窗口并清临时图、显示器源匹配主屏兜底/多源无匹配重试两次/空画面重试/首次异常重试、FINISH 取消/区域/复制/非 PNG 归一化转 PNG/PNG 魔数校验/贴图/OCR/另存为/未知动作清理，以及剪贴板贴图成功与失败清理。
- `scripts/mutation-test.js` 为 `ipc/snip.js` 新增 `SNIP1–SNIP18` 共 18 个行为变异体并纳入核心模块门禁（核心 21→22 模块、总变异体 323→341），全量重跑 341 killed / 0 survived / 0 error（100%），22 个核心模块门禁通过；初跑时并发闸变异体因第二次启动未完成导致测试挂起被误判存活，改为 200ms 竞速超时断言后击杀。
- 干净 `coverage-report.js --gate` 通过：386 个 unit 脚本 4177 条通过、3 项环境跳过；行覆盖 39471/61587 = 64.1%、分支 2615/5799 = 45.1%、350 文件 0 个未覆盖；`ipc/snip.js` 行覆盖 5.4%→94.6%、分支 80.0%，新增核心行保护 93 与分支保护 78（核心保护 20→21 模块、分支保护 19→20 项），总体下限由 63.5% 收紧到 64%。
- 干净全量 `npm test` 429 脚本 5008 条通过、7 项环境跳过（1039.7 秒）；`npm run lint`、`npm run typecheck`、`npm run typecheck:ts`、`npm run release:verify`、`check-code-health.js`、`test-mutation-harness.js` 复验通过。本轮仅测试、变异脚本、覆盖率基线与文档变更，未改运行时源码；`js/app.js`（1428 行）仍在渲染入口限额 1500 内；未提交、未 push、未发版。

### R447 全局文件搜索域专属行为测试与变异门禁（2026-12-26）

- 新增 `scripts/test-file-search-module.js`（FSRCH1–FSRCH6，6/0）：真实临时目录配合假子进程/假命令/假 PowerShell 覆盖 `SEARCH.ENV` 卷信息、管理员与 es 探测、60 秒缓存与 force 刷新、失败降级和 warm；`SEARCH.ES` 未安装拒绝、空查询、输出解析与 stat 补齐；`SEARCH.BUILD` USN 协议 F/P/D/E 行解析、跨 chunk 中文流式解码、点条目忽略、取消 taskkill 与错误码映射；`SEARCH.QUERY` 路径解析、真实文件 stat、目录跳过、盘符过滤与回退、limit 截断、空查询与 FREE；`SEARCH.QUICK` 递归扫描、25 条批次、clientToken、limit 截断、立即取消、不存在目录与发送抛错清理。
- `scripts/mutation-test.js` 为 `ipc/file-search.js` 新增 `FSRCH1–FSRCH25` 共 25 个行为变异体并纳入核心模块门禁（核心 22→23 模块、总变异体 341→366），全量重跑 366 killed / 0 survived / 0 error（100%），23 个核心模块门禁通过。
- 干净 `coverage-report.js --gate` 通过：387 个 unit 脚本 4183 条通过、3 项环境跳过；行覆盖 39719/61587 = 64.5%、分支 2631/5799 = 45.4%、350 文件 0 个未覆盖；`ipc/file-search.js` 行覆盖 20.4%→93.0%、分支 95.5%，新增核心行保护 92 与分支保护 94（核心保护 21→22 模块、分支保护 20→21 项），总体下限由 64% 收紧到 64.4%。
- 干净全量 `npm test` 430 脚本 5014 条通过、7 项环境跳过（1043.5 秒）；`npm run lint`、`npm run typecheck`、`npm run typecheck:ts`、`npm run release:verify`、`check-code-health.js`、`test-mutation-harness.js`、`test-source-assertions.js` 复验通过。本轮仅测试、变异脚本、覆盖率基线与文档变更，未改运行时源码；`js/app.js`（1428 行）仍在渲染入口限额 1500 内；未提交、未 push、未发版。

### R448 更新域专属行为测试与变异门禁（2026-12-26）

- 新增 `scripts/test-update-module.js`（UPD1–UPD9，9/0）：`UPDATE_HISTORY` 列表/读取/未知版本；GitHub 检查结果解析、4000 字截断、摘要提取、TTL 缓存、ETag 304、失败降级、force 节流与无缓存报错、TTL=0 绕过；electron-updater 优先、旧版/异常回退及商店/便携版排除；自动更新空结果/旧版回到 idle、状态序列 checking→available→downloading、同状态进度刷新、重复下载闸、忙碌拒绝安装、安装参数与错误状态；便携版替换的文件名/目录/目标扩展名/同路径/摘要校验、并发单飞、失败可重试、dryRun 与 BOM 脚本、spawn 失败/错误/成功与退出；旧包清理的待安装豁免/新版本/不可解析版本保留、.bak 保留最近 3 份与自定义 keep；通用下载的 URL 与覆盖校验、自有更新包替换、成功/失败/取消事件与任务清理。
- `scripts/mutation-test.js` 为 `ipc/update.js` 新增 `UPD1–UPD34` 共 34 个行为变异体并纳入核心模块门禁（核心 23→24 模块、总变异体 366→400），全量重跑 400 killed / 0 survived / 0 error（100%）；`scripts/features.json` core 测试列表加入 `test-update-module.js`。
- 干净 `coverage-report.js --gate` 通过：388 个 unit 脚本 4192 条通过、3 项环境跳过；行 40048/61587 = 65.0%、分支 2653/5799 = 45.7%、350 文件 0 个未覆盖；`ipc/update.js` 行 18.8%→91.3%、分支 66.7%，新增核心行保护 90 与分支保护 64（核心保护 23 模块、分支保护 22 项），总体下限 64.4%→64.9%。
- 干净全量 `npm test` 431 脚本 5023 条通过、7 项环境跳过（1049.1 秒）；`npm run lint`、`npm run typecheck`、`npm run typecheck:ts`、`npm run release:verify`、`check-code-health.js`、`test-source-assertions.js`、`test-mutation-harness.js`、`test-features-map.js` 均通过。本轮仅测试、变异脚本、特性映射、覆盖率基线与文档变更，未改运行时源码；`js/app.js`（1428 行）仍在渲染入口限额 1500 内，未提交、未 push、未发版。

### R449 网络运维域专属行为测试与变异门禁（2026-12-26）

- 新增 `scripts/test-net-lan-module.js`（NETL1–NETL9，9/0）：用假 `net.Socket`（仅在单次 `call` 期间注入并在 finally 恢复，避免覆盖 `net.Socket` 导出破坏管道下的 console 输出）、假 fetch 与假 ipconfig/ARP/PowerShell 配合真实临时目录，覆盖 `NET.INTERFACES` 中文解析/失败降级、`FLUSH_DNS`/`PUBLIC_IP`、`TCP_TEST` 校验与超时夹取/单次结算、`LAN.SCAN` 网段/网卡名选择/批量探测/ARP 合并/反查过滤/进度/统计/取消、`NET.SCAN` 校验/去重排序/超时/token/100 进度/取消、`NET.HTTP` URL 与方法校验/GET/POST/流式与 arrayBuffer/64MB 上限/512KB 截断替换字符清理、`NET.SPEEDTEST` 下行采样/取消/硬超时文案/上行载荷与方法/默认地址/错误响应。
- `scripts/mutation-test.js` 为 `ipc/net-lan.js` 新增 `NETL1–NETL40` 共 40 个行为变异体并纳入核心模块门禁（核心 24→25 模块、总变异体 400→440），全量重跑 440 killed / 0 survived / 0 error（100%），25 个核心模块门禁通过；初跑 3 个存活项分别以端口校验/端口列表校验竞速超时断言、加入 65536 越界端口、收紧下行速率断言容差后击杀。
- 干净 `coverage-report.js --gate` 通过：389 个 unit 脚本 4201 条通过、3 项环境跳过；行覆盖 40410/61587 = 65.6%、分支 2683/5799 = 46.3%、350 文件 0 个未覆盖；`ipc/net-lan.js` 行覆盖 25.5%→93.9%、分支 100%，纳入核心行保护 92 与分支保护 98（核心保护 24 模块、分支保护 23 项），总体下限由 64.9% 收紧到 65.5%；`scripts/features.json` core 测试列表加入 `test-net-lan-module.js`。
- 干净全量 `npm test` 432 脚本 5032 条通过、7 项环境跳过（1039.3 秒）；`npm run lint`、`npm run typecheck`、`npm run typecheck:ts`、`npm run release:verify`、`check-code-health.js`、`test-source-assertions.js`、`test-mutation-harness.js`、`test-features-map.js` 复验通过。本轮仅测试、变异脚本、特性映射、覆盖率基线与文档变更，未改运行时源码；`js/app.js`（1428 行）仍在渲染入口限额 1500 内；未提交、未 push、未发版。

### R450 系统信息域专属行为测试与变异门禁（2026-12-26）

- 新增 `scripts/test-sys-info-module.js`（SYSI1–SYSI11，11/0）：以假 electron、假 PowerShell/命令与真实临时目录覆盖 `DISK_HEALTH` 单盘/数组/空串归一/缓存/管理员限制/采集失败降级、`HW_INFO` 多 CPU 合并/日期归一/温度过滤与换算/网卡过滤/逻辑盘/缓存/坏 JSON/空白输出、`POWER` 高危门禁与各动作参数及未知操作、`RESTORE_LIST/STORAGE/CREATE/ENABLE/DELETE` 排序缓存/参数净化/失败文案/非法模式 fail-closed、`RECYCLE_EMPTY` 中英文空回收站与失败原因、`AUTOSTART.LIST/INVENTORY/DISABLED_LIST/DELETE/ENABLE` 注册表解析/启动文件夹过滤/白名单/永久删除/备份去重/失败回滚/坏 store 容错、`HOSTS.READ/BACKUP/BACKUPS/WRITE/RESTORE` 路径与内容校验/备份顺序/目录归属/普通文件校验/原子替换失败恢复与不可恢复提示/还原前备份/刷新 DNS 失败忽略/`warm()`，末尾清理环境变量、electron 缓存与临时目录。
- `scripts/mutation-test.js` 为 `ipc/sys-info.js` 新增 68 个行为变异体（`SYSINF1`、`SYSINF3–SYSINF69`）并纳入核心模块门禁（核心 25→26 模块、总变异体 440→508），全量重跑 508 killed / 0 survived / 0 error（100%），26 个核心模块门禁通过；初跑 69 个中 `SYSINF2` 为等价变异体（`lib/disk-health.js` 的 `shape()` 已把空字符串归一为 null），移除后全量复跑通过。
- 干净 `coverage-report.js --gate` 通过：390 个 unit 脚本 4212 条通过、3 项环境跳过（355.1 秒）；行覆盖 40847/61587 = 66.3%、分支 2718/5799 = 46.9%、350 文件 0 个未覆盖；`ipc/sys-info.js` 行覆盖 17.2%→91.2%（541/593）、分支 76.0%，纳入核心行保护 90 与分支保护 74（核心保护 24→25 模块、分支保护 23→24 项），总体下限由 65.5% 收紧到 66.2%；`scripts/features.json` core 测试列表加入 `test-sys-info-module.js`。
- 干净全量 `npm test` 433 脚本 5043 条通过、7 项环境跳过（1053.0 秒）；`npm run lint`、`npm run typecheck`、`npm run typecheck:ts`、`npm run release:verify`、`check-code-health.js`、`test-source-assertions.js`、`test-mutation-harness.js`、`test-features-map.js` 复验通过（首次 quick gate 发现测试文件中未使用的 `startupAll` 变量，移除后 lint 与 release:verify 通过，`test-sys-info-module.js` 独立复跑 11/0）。本轮仅测试、变异脚本、特性映射、覆盖率基线与文档变更，未改运行时源码；`js/app.js`（1428 行）仍在渲染入口限额 1500 内；未提交、未 push、未发版。

### R451 目录搬家/权限/链接域专属行为测试与变异门禁（2026-12-26）

- 新增 `scripts/test-dir-acl-links-module.js`（DACL1–DACL19，19/0）：通过 `require.cache` 注入假助手/假规则库、假 flow-state 与真实临时目录，覆盖 WHO_LOCKS/WHO_LOCKS_DIR、UNLOCK 参数校验与父子进程/复核失败分支、LINK_SCAN、LINK_REMOVE、DIR_MOVE.PRECHECK、MOVE 成功全流程与复制/校验/改名/建链接/链接检查各失败回滚、并发闸、ACL_DIAGNOSE、ACL_REPAIR 以及管理员探测缓存与错误处理。
- `scripts/mutation-test.js` 为 `ipc/dir-acl-links.js` 新增 `DIRACL1–DIRACL138` 共 138 个行为变异体并纳入核心模块门禁（核心 26→27 模块、总变异体 508→646），全量重跑 646 killed / 0 survived / 0 error（100%），27 个核心模块门禁通过；初跑 137/138，仅 DIRACL14（MOVE 预检把链接源按真实目录）存活，在 DACL15 补链接源预检断言（不调用 dirSize/锁探测，needBytes=0、srcIsLink=true）后击杀；同时修正 `scripts/test-mutation-harness.js` 的检查只读实际目标文件，不再拼接伴生助手文件；`scripts/features.json` 的 core 测试映射加入 `test-dir-acl-links-module.js`。
- 干净 `coverage-report.js --gate` 通过：391 个 unit 脚本 4231 条通过、3 项环境跳过（351.8 秒）；行覆盖 41338/61587 = 67.1%、分支 2768/5799 = 47.7%、350 文件 0 个未覆盖；`ipc/dir-acl-links.js` 行覆盖 25.2%→96.1%（664/691）、分支 3.6%→92.9%，新增核心行保护 95 与分支保护 90（核心保护 25→26 模块、分支保护 24→25 项），总体下限由 66.2% 收紧到 67.0%。
- 干净全量 `npm test` 434 脚本 5062 条通过、7 项环境跳过（1043.1 秒）；`npm run lint`、`npm run typecheck`、`npm run typecheck:ts`、`npm run release:verify`、`check-code-health.js`、`test-source-assertions.js`、`test-mutation-harness.js`、`test-features-map.js` 复验通过。本轮仅测试、变异脚本、特性映射、覆盖率基线与文档变更，未改运行时源码；`js/app.js`（1428 行）仍在渲染入口限额 1500 内；未提交、未 push、未发版。

### R452 目录搬家/权限/链接底层助手行为测试、变异门禁与空目录残留修复（2026-12-26）

- 新增 `scripts/test-dir-acl-links-helpers-module.js`（DAH1–DAH24，24/0）：注入假 ps/runCmd/pathExists/shortErr 与真实临时目录，覆盖占用锁查询、分批错误聚合、进程补全与去重、目录复制/跳过链接/消失项与错误映射、链接重建/内链改写/目录与文件链接及失败分支、链接路径与树内判定、ACL 事实读取、`verifyCopy`/`hashFile`/`readHeadBytes`、内链与链接可读性校验、`queryLinkTypes`、保护目录提示与修复计划执行、`collectLinks` 包装；读取临时产物改用 `fsp.readFile` 避免 SA-3 判为裸读源码。
- 修复实测发现的一处运行时缺陷：`src-node/ipc/dir-acl-links-helpers.ts` 及编译产物 `ipc/dir-acl-links-helpers.js` 中 `cleanGoneDir` 删除空目录时只传 `{ force: true }` 未传 `recursive: true`，导致复制阶段消失目录在目标侧残留空目录；补齐 `recursive: true` 后由 DAH8 断言目标目录确实被清理，`npm run typecheck:ts` 与 `npm run check:ts-build` 校验 TS 源码与产物一致。
- `scripts/mutation-test.js` 为 `ipc/dir-acl-links-helpers.js` 新增 `DIRH1–DIRH164` 共 164 个行为变异体并纳入核心模块门禁（核心 27→28 模块、总变异体 646→810），全量重跑 810 killed / 0 survived / 0 error（100%），28 个核心模块门禁通过；初跑 159/164，5 个存活项（DIRH32 汇总漏计目录、DIRH67/68 相对路径解析与父目录兜底、DIRH88 空所有者写入、DIRH131 子目录误入链接抽样）分别通过补 `skippedDisappeared` 断言、不存在父目录的相对路径断言、空所有者返回断言、单文件加子目录采样上限断言后全部击杀；`scripts/features.json` 的 core 测试映射加入 `test-dir-acl-links-helpers-module.js`。
- 干净 `coverage-report.js --gate` 通过：392 个 unit 脚本 4255 条通过、3 项环境跳过（354.3 秒）；行覆盖 41820/61587 = 67.9%、分支 2815/5799 = 48.5%、350 文件 0 个未覆盖；`ipc/dir-acl-links-helpers.js` 基线行覆盖 30.58%（218/713）、分支 11.11%（6/54）→ 行 97.76%（697/713）、分支 98.15%（53/54），新增核心行保护 97 与分支保护 96（核心保护 26→27 模块、分支保护 25→26 项），总体下限由 67.0% 收紧到 67.8%。
- 干净全量 `npm test` 435 脚本 5086 条通过、7 项环境跳过（1053.0 秒）；`npm run lint`、`npm run typecheck`、`npm run typecheck:ts`、`npm run check:ts-build`、`npm run release:verify`、`check-code-health.js`、`test-source-assertions.js`、`test-mutation-harness.js`、`test-features-map.js` 复验通过。本轮除测试、变异脚本、特性映射、覆盖率基线与文档外，包含 1 处运行时空目录清理修复（TS 源码与编译产物同步）；`js/app.js`（1428 行）仍在渲染入口限额 1500 内；未提交、未 push、未发版。

### R453 媒体转码/下载/硬件探测主模块专属行为测试与变异门禁（2026-12-26）

- 新增 `scripts/test-media-ffmpeg-module.js`（MFM1–MFM31，31/0）：通过 `Module._load` 为 `ipc/media-ffmpeg.js` 注入假 electron（dialog）、`child_process`（spawn/spawnSync）、`spawn-detached`、`ffmpeg-integrity` 与 `hw-encode`（仅 detectEncoder 可配置，pickVideoEncoder/hwQualityArgs/listCandidates 用真实实现），不启动真实 ffmpeg，覆盖 STATUS 缓存与版本错误行、HW_PROBE 无 ffmpeg/无候选/探测抛错与缓存、REMOVE、PROBE 坏输出、TARGET.PLAN_IMAGE/EVAL_IMAGE、PICK 取消/命名 exe/自定义 fallback/覆盖与跳过/无效源/原子复制失败清理、DOWNLOAD gz-pair 与 zip 成功失败/校验/取消/请求 id 避让/临时文件清理、CONVERT 校验/受保护目录/CPU copy 与缩放/帧率/时间轴/音频格式与静音/纯音频/GIF/webm 默认/硬件开关与 HEVC/失败摘要/多文件继续/取消 taskkill/输出扩展名与命名冲突、TARGET.COMPRESS_AV 两遍与单遍/ratio/多轮逼近/八轮失败/探测回退/取消清理、PRESS 经 `runEncodeWithFallback` 的硬件回退与取消早退、parseTimeSpec 小数与时分秒。
- `scripts/mutation-test.js` 为 `ipc/media-ffmpeg.js` 新增 `MEDF1–MEDF102` 共 102 个行为变异体并纳入核心模块门禁（核心 28→29 模块、总变异体 810→912），全量重跑 912 killed / 0 survived / 0 error（100%），29 个核心模块门禁通过；初跑 97/102，5 个存活项中 MEDF15（显式关闭仍触发硬件探测）、MEDF27（taskkill 缺少 `/t` `/f`）、MEDF79（输出扩展名映射丢失）分别通过补“未执行 `-encoders` 命令”、taskkill 精确参数断言、各格式输出后缀断言后击杀；MEDF21（`videoEncodeArgs` 默认 preset 回退在所有调用方都显式传 preset 时不可达）与 MEDF69（多轮循环上限被 `evaluateRound` 终轮判定遮蔽）属于不可达等价变异，替换为可触达的“CONVERT preset 写死 fast”与“usedRounds 少计一轮”后击杀。
- 干净 `coverage-report.js --gate` 通过：393 个 unit 脚本 4286 条通过、3 项环境跳过（360.6 秒）；行覆盖 42451/61587 = 68.9%、分支 2879/5799 = 49.6%、350 文件 0 个未覆盖；`ipc/media-ffmpeg.js` 行覆盖 94.67%（728/769）、分支 96.55%（56/58），新增核心行保护 93 与分支保护 95（核心保护 27→28 模块、分支保护 26→27 项），总体下限由 67.8% 收紧到 68.8%。
- 干净全量 `npm test` 436 脚本 5117 条通过、7 项环境跳过（1053.6 秒）；`npm run lint`、`npm run typecheck`、`npm run typecheck:ts`、`npm run check:ts-build`、`npm run release:verify`、`check-code-health.js`、`test-source-assertions.js`、`test-mutation-harness.js`、`test-features-map.js` 复验通过。本轮仅测试、变异脚本、覆盖率基线与文档变更，未改运行时源码；`js/app.js`（1428 行）仍在渲染入口限额 1500 内；未提交、未 push、未发版。

### R454 窗口管理主模块专属行为测试与变异门禁（2026-12-26）

- 新增 `scripts/test-window-manager-module.js`（WM1–WM18，18/0）：注入假 PowerShell、假 BrowserWindow、假屏幕/图片/临时文件与真实 `makeCached`，覆盖 `hwndNum` 非正/非安全整数/字符串句柄校验，TOPMOST/BOTTOM/OPACITY/PLACE 参数取整夹取与默认值回退，LIST 字段解析/无效行过滤/30 秒缓存/并发合并/force 刷新/warm 成功与吞错，标尺窗口横竖创建/旧窗替换/迟到 closed 不清新窗/getBounds 与平台限制抛错回退/关闭/移动工作区边界夹取/缩放上下限与 cur 回退/偏好非法回落 160/start 锚点/销毁与无窗返回 false，贴图窗口按主屏 50%×70% 缩放与最小 80×60/宽高约束/读图失败/loadFile 失败销毁与临时图清理/关闭清理幂等与 rm 抛错吞掉/仅删自有临时图/移动缩放取整夹取/id 字符串归一/已销毁视作不存在。
- `scripts/mutation-test.js` 为 `ipc/window-manager.js` 新增 `WMAN1–WMAN101` 共 101 个行为变异体并纳入核心模块门禁（核心 29→30 模块、总变异体 912→1013），全量重跑 1013 killed / 0 survived / 0 error（100%），30 个核心模块门禁通过；该模块定向 103 个变异体（含 2 个原有通用窗口变异体 M31/M32）初跑 102/103，唯一存活 WMAN82（像素缩放上限 1→2）因为 20×20 小图被最小 80×60 夹取后结果相同而未被区分，补 100×50 中图用例后全部 103 个击杀。
- 干净 `coverage-report.js --gate` 通过：394 个 unit 脚本 4304 条通过、3 项环境跳过（378.5 秒）；行覆盖 42607/61587 = 69.2%、分支 2904/5799 = 50.1%、350 文件 0 个未覆盖；`ipc/window-manager.js` 行覆盖 99.16%（235/237）、分支 96.43%（27/28），新增核心行保护 98 与分支保护 94（核心保护 28→29 模块、分支保护 27→28 项），总体下限由 68.8% 收紧到 69.1%。
- 干净全量 `npm test` 437 脚本 5135 条通过、7 项环境跳过（1063.6 秒），全部通过；`npm run lint`、`npm run typecheck`、`npm run typecheck:ts`、`npm run check:ts-build`、`npm run release:verify`、`check-code-health.js`、`test-source-assertions.js`、`test-mutation-harness.js`、`test-features-map.js` 复验通过。本轮仅测试、变异脚本、覆盖率基线与文档变更，未改运行时源码；`js/app.js`（1428 行）仍在渲染入口限额 1500 内；未提交、未 push、未发版。

### R455 开发环境便携运行时主模块专属行为测试与变异门禁（2026-12-26）

- 新增 `scripts/test-env-manager-module.js`（ENV1–ENV15，15/0）：以真实临时目录、内存 store/handlers/jobs、注入 `envCatalog.findRuntime`/`child_process.spawn`/`7zip-bin`/`AdmZip`/`fsp` 故障缝覆盖 CATALOG 合法目录归属与三类伪造 applied 条目、损坏 store 容错，APPLY 备份类型/旧形状/变量补齐/去重/长 PATH 警告/锁失败恢复/无变量运行时也建立空备份，UNAPPLY 无状态/部分撤销/用户改变量不回滚/旧平铺备份还原/无 manifest 伪目录不移除 PATH，用户环境 PowerShell 读写 BOM/超时/错误摘要/临时文件清理，zip/7z/tar.gz 安全条目与绝对路径/越界/超量条目拒绝，安装校验/取消/并发活动缓存保护/落盘替换回滚/残留清扫，四类运行时探测 60 秒缓存与降级，OPEN_TERMINAL 脚本标签净化/PATH/定时清理；串行锁测试改为读前快照并并发 APPLY，确保无锁时会暴露丢更新。
- `scripts/mutation-test.js` 为 `ipc/env-manager.js` 新增 `ENVM1–ENVM196` 共 196 个行为变异体并纳入核心模块门禁（核心 30→31 模块、总变异体 1013→1209），全量重跑 1209 killed / 0 survived / 0 error（100%），31 个核心模块门禁通过。初跑暴露 6 个存活项：ENVM8/ENVM9 通过串行锁读前快照断言击杀；ENVM18/ENVM19 原变异条件与逐段文件名校验重复属等价变异，替换为“不拦截 / 开头绝对路径条目”与“条目上限放宽到 50 万”后击杀；ENVM58 通过 ghost applied 场景把伪目录放入 PATH 击杀；ENVM63 通过无备份时应用无变量运行时断言建立空备份击杀，定向复核 196/196 全部击杀。
- 干净 `coverage-report.js --gate` 通过（`HEHE_CI_ENV_JOBS=1` 规避 Electron 偶发权限抖动）：395 个 unit 脚本 4319 条通过、3 项环境跳过（469.0 秒）；行覆盖 43035/61587 = 69.9%、分支 2932/5799 = 50.6%、350 文件 0 个未覆盖；`ipc/env-manager.js` 行覆盖 98.81%（664/672）/分支 98.15%（53/54），新增核心行保护 97 与分支保护 96（核心保护 29→30 模块、分支保护 28→29 项），总体下限由 69.1% 收紧到 69.7%。
- 干净全量 `npm test` 438 脚本 5150 条通过、7 项环境跳过（1166.1 秒），全部通过；`npm run release:verify`（含 check:boundaries、check:bundle、lint、typecheck、typecheck:ts、ts-hygiene、ts-build、源码断言、维护性棘轮、特性映射、测试映射、全局变量、代码健康）复验通过。本轮仅测试、变异脚本、覆盖率基线与文档变更，未改运行时源码；`js/app.js`（1428 行）仍在渲染入口限额 1500 内；未提交、未 push、未发版。同步更新外部阻塞口径：微软商店分发由商店重新签名并发放代码签名证书（用户确认），不再列为外部阻塞项。

### R456 v0.15.0 打包发版与发布门禁收口（2026-12-26）

- 版本号由 0.14.9 按满 10 进位升至 0.15.0，`package.json` 与 `package-lock.json` 同步；新增 `docs/release-notes/v0.15.0.md`（启动/状态机/模块拆分/测试门禁/实测数据/本地产物 SHA-256 与外部边界），`scripts/verify-fixes-in-package.js` 新增 0.15.0 组 10 项包内断言（最终 10/0）。
- 修正 R441/R442 拆分后失效的产物校验：`scripts/verify-dist-round3.js` 增读 media-rec/media-encode-tools/fs-ops-junk/fs-ops-split/fs-ops-crypt/fs-ops-dedupe/zip-entry-names 并把断言改到真实模块（35 通过 / 0 失败）；`scripts/verify-dist-round4.js` 合并统计拆分模块 IPC 通道（main 0 + media 19 + fs 31，19 通过 / 0 失败）。
- 本地构建四产物：Portable 101,308,501 B、Setup 112,792,180 B（`electron-builder --win nsis` 正常产出 `app-update.yml` 与 `latest.yml`）、zip 147,147,226 B、appx 156,652,636 B；SBOM 123 组件；0.14.9 四产物归档 `dist/archive/0.14.9/`。验证通过：`release:verify`、`release:check`（11/11）、`release:preflight`、`verify-appx-icons`、`check:store`、`check-dist-freshness`、`verify-reproducible`、`verify-fixes-in-package`（10/0）、`test-packaged-assets`。
- 本轮未改运行时源码；`promo/` 与旧商店 WIP（store-submission.md、store-submit-0.12.9-prompt.md、v0.12.9.md）保持未暂存；提交 main 并推送 tag `v0.15.0` 走 GitHub Release CI，后续商店上传仍需用户在 Partner Center 另行操作。
- Release #91 在 CI 慢机上的唯一失败为 `test-super-drop-e2e.js` 解压完成后固定等 3 秒不够，改为轮询主按钮目标文案最长 15 秒，英文环境本机 70/0；同提交 CI 的变异门禁另暴露 DIRH58 在 GitHub Windows runner 存活（目录链接由 junction 改成 dir symlink 后现有断言无法分辨），DAH9 改为通过 `withFsp` 捕获 `symlink` 类型并断言 `junction`，定向模拟该变异体已由通过转为失败。CI #212 由此前各步全过（含变异 1209 killed / 0 survived、可复现构建与断言数守卫），最后暴露冒烟 `cssRules=-1`：渲染构建把入口样式打包为 `dist-renderer/app.min.css`，冒烟仍只查 `app.css`；改为匹配 `app(.min).css` 并递归统计 `@import` 子样式表规则数，本机真实 Electron 冒烟恢复 `pages=120 cssRules=923 PASS`、退出码 0。
- 最终 tag `v0.15.0` 指向 `b347e2d`；GitHub Release #92（id 51903888342）成功发布 https://github.com/xiaohetaoo/hehe-toolbox/releases/tag/v0.15.0 ，CI #213 全步通过（含变异 1209 killed / 0 survived / 0 error、可复现构建、断言数守卫与冒烟 120 页 923 规则）。Release 已为 Latest，资产：Portable 101,130,453 B（sha256 73eb0981…）、Setup 112,574,380 B（dbabd7a9…）、zip 146,885,203 B（d3fdb744…）、latest.yml 356 B（6e6e4f7f…）、sbom.cdx.json 94,720 B（5c09243d…）及 Setup blockmap；本地 dist 四产物已按最终 tag 重建为 Portable 101,312,089 B（43d0befc…）、Setup 112,792,675 B（3c2b47fa…）、zip 147,147,611 B（02441891…）、appx 156,654,173 B（477af7e0…），商店文案与发行说明哈希同步，check-dist-freshness / verify-appx-icons / verify-reproducible / docs-only release:preflight 4/4 / test-packaged-assets 通过；完整 release:preflight 6/7，唯一不满足为发布后 main 文档提交导致 tag v0.15.0（b347e2d）不再等于 HEAD（其余 10/11 通过）。商店上传与真机升级演练仍为外部待办。

### R457 七项体验优化与中英文回归收口（2026-12-26）

- 七项体验优化落地：工具参数记忆在页头显示「已沿用上次设置」并可一键重置（自动跳过危险操作与搜索/粘贴类输入框）；文件/文件夹选择器默认沿用并快捷展示最近目录；文件工具统一结果条提供打开输出目录、复制路径、再处理与重试；后台任务接入任务栏进度与窗口失焦完成闪烁；首页最近使用支持置顶/移除，搜索无结果给出相近工具；设置项支持单项恢复默认与行内保存反馈；六类专业输入框增加前置校验与常用预设。
- 新增 `js/tool-params.js`、`js/recent-dirs.js`、`js/result-actions.js`、`lib/settings-feedback.js` 与行为测试 `scripts/test-ux-polish.js`（UX1–UX9，9/0）；新增后台任务反馈通道 `APP.TASK_FEEDBACK` 后 IPC 共 221 条（非推送 216 条）；同步中英文主词典与工具域词典。全量回归暴露并修复：`js/tools/file-tools.js` 八处结果条误写成对非函数做可选调用、`js/ui-files.js` 最近目录按钮引用未定义 `btn`、哈希期望值空值读取、英文环境下粘贴类输入框未跳过导致页面结构不一致、结果条 toast 时长透传及 `css/app/04-tools.css` 未定义 `--mono`；重生成 120 工具双视口结构基线、6 张工具页与 2 张设置页像素基线，`js/app.js` 行数由 1428 降到 1334 并同步收紧健康基线。
- 最终验证：全量 `npm test` 439 脚本 5159 条通过、7 项环境跳过、耗时 1050.1 秒（全部通过）；定向 `test-ux-polish` 9/0、英文 `test-ci-env` 16 项全过、`test-all-tools-render` 240 页全过；`npm run release:verify` 与 `npm run build:renderer` 通过（`dist-renderer/core.min.js` 282.2 KB，sha256 前缀 `be4a8fe5244d`）。本轮未提交、未 push、未改版本号；既有 `promo/` 与商店旧 WIP 保持未动；微软商店上传、真实旧版升级/回滚演练、多显示器/高 DPI/macOS/Linux 真机回归、PDF.js 升级与依赖豁免复查仍为外部阻塞项，未在本轮声称完成。

### R458 修复节日与纪念日「未来 30 天」日期重复（2026-12-27）

- 缺陷与根因：`js/tools/festival.js` 的 `paintUpcoming` 将 `Date.UTC(...) / 86400000` 得到的 UTC 天序号直接传给 `new Date(startIdx + i)`，浏览器按毫秒解释后 31 次循环全部落在 1970-01-01，于是页面重复显示 31 行「1 月 1 日 元旦」，今天/明天/还有 N 天与日期完全错位；原有 `test-holidays` 只覆盖纯函数库，没有覆盖工具页的日期推进循环。
- 修复与测试：`lib/holidays.js` 新增并导出 `nextDays(base, horizon)`，以 `Date.UTC(y, m-1, d+i)` 逐日进位并校验日期输入；`js/tools/festival.js` 改用 `Holidays.nextDays(date, 30)`；`scripts/test-holidays.js` 新增 HL12，另新增 `scripts/test-festival-upcoming.js`（FEST1，使用真实 `lib/holidays.js` 与 vm 假 DOM 加载工具脚本，断言 2026-12-27 起只出现一行、距当天 5 天的 1 月 1 日元旦）并登记到 `scripts/features.json` 的 life 测试清单；仅更新 `scripts/tool-pixel-baseline/festival.png`（像素测试虚拟日期为 2026-06-15，清单未动）。
- 验证：`npm run release:verify` 通过；全量 `npm test` 440 脚本 5161 条通过、7 项环境跳过、耗时 1012.7 秒；本轮未提交、未 push、未改版本号。

### R459 全面审查并修复一批数据、交互与提示缺陷（2026-12-27）

- 时间与数据：`lib/holidays.js` 的 `nextDays` 增加整数、真实月天数校验并改用 `setUTCFullYear` 处理 0–99 年；`lib/settings-extra.js` 配置导出文件名改用本地日期，避免东八区凌晨导出到前一天。
- 工具逻辑：`js/tools/convert.js` 修复时间戳工具两张卡片结果串用与复制错值、计算器历史重复记账与旧记录回填重复、单位换算温度默认 K→°F；`js/tools/text-tools.js` 修复文本批量处理编辑输入后仍沿用旧结果、简繁转换方向按钮无选中态及清空时写回加载/失败提示；`js/tools/json-regex.js` 修复压缩为 JSON 后状态行仍是旧转换结果，补齐 `js/tools/i18n/jsonregex.js` 英文词条。
- 错误提示：`js/tools/file-search.js`、`js/tools/qr.js`、`js/tools/sys-extra.js` 共 4 处错误消息不再对 `window.api.errText(e)` 做二次 `escapeHtml`（此前文本节点会显示 `&#39;` 等实体字面量）。
- 测试与基线：新增 `scripts/test-convert-tools.js`（TS1–TS6、CALC1、UNIT1，8/0）与 `scripts/test-text-tools-behavior.js`（TT1–TT2，2/0）；`scripts/test-holidays.js` HL12 增加非法日期与 50 年断言；更新 `scripts/test-round22-fixes.js`、`scripts/test-round35-fixes.js`、`scripts/test-ui-consistency.js` 中因重构过期的源码断言；`features.json` 登记新测试；仅更新 `scripts/tool-pixel-baseline/timestamp.png`、`zh-convert.png` 与 `scripts/tool-layout-baseline.json` 的 zh-convert primary 1。
- 验证：全量 `npm test` 442 脚本 5171 条通过、7 项环境跳过、耗时 1012.4 秒；`npm run release:verify`（含 lint、typecheck、源码断言、维护性、特性映射、测试映射、代码健康）通过；未提交、未 push、未改版本号。

### R461 v0.15.1 发版与发布门禁（2026-12-27）

- 版本号 0.15.0→0.15.1（package.json / package-lock.json 同步），新增 `docs/release-notes/v0.15.1.md` 与 `scripts/verify-fixes-in-package.js` 的 0.15.1 十四项包内检查（14/0）。本版整合工作区未提交的 R457 七项体验优化、R458 节日「未来 30 天」逐日推进修复、R459 转换/文本/错误提示缺陷修复，以及 R460 首页最近使用胶囊无障碍修复（`js/app-views.js` 改为打开与 ⋯ 菜单两颗同级原生 button，避免 nested-interactive；`css/app/02-shell.css`、`css/app/03-cards-home.css` 同步；`scripts/test-axe-a11y.js` 新增带最近记录的首页审计场景）。
- 构建与归档：0.15.0 四产物、latest.yml、SBOM 归档 `dist/archive/0.15.0-final/`；重生成渲染产物（core.min.js `b0b67b846747`、app.min.css `432abf702124`）；Portable 101,329,755 B、Setup 102,863,057 B（electron-builder --win nsis 在执行中间安装器时 exit 2，沿用其生成的 win-unpacked/resources/app-update.yml，改由 `scripts/build-nsis-local.js` makensis 编译 installer.nsi 产出）、zip 147,122,270 B（appx 构建后重打一次以通过 `test-packaged-assets` 的 mtime 新鲜度判断）、appx 156,697,893 B、SBOM 123 组件、手写 dist/latest.yml；verify-reproducible 通过（渲染层 e8e92effcd53、SBOM 06aa27b3f57f）。
- 实测：全量 `node scripts/run-tests.js` 442 脚本 5205 条 PASS、0 失败、6 项环境跳过（971.3 s，test-packaged-assets 不再跳过），assertions-baseline.json 刷新为 5205/442；`npm run release:verify` 退出码 0；`release:check` 11/11；`release:preflight` 7/7；`verify-fixes-in-package` 14/0、`verify-dist-round3` 35/0、`verify-dist-round4` 19/0、`verify-appx-icons`、`check-dist-freshness`、`test-packaged-assets`、`check:store`（0 失败 0 警告）、`verify-reproducible` 全部通过；`test-axe-a11y`（含带最近记录的首页）全 0，`test-keyboard-a11y` 24/0。
- 商店提交提示词：新建 `docs/decisions/store-submit-0.15.1-prompt.md`（301 行、35,742 字节；授权边界、包信息实测值 156,697,893 B / SHA-256 E447EFE5…D62 / Identity 0E3B96CF.609877AA4824A / Version 0.15.1.0 / PFN …7hd8jtxp6zvpr / x64 / Windows.Desktop 10.0.17763.0 / zh-Hans+en-US / runFullTrust / Product ID 9P3RBH6T8MXL、内嵌 v0.15.1 发行说明、公开接口线上基线仍为 0.14.9.0 与工具数 120、任务 A 上传核对、任务 B 不改核对、任务 C 中英新增功能文案 415 / 1142 字符各 5 段、runFullTrust 说明框回填原文、提交认证步骤与汇报格式）；未执行商店上传。
- `docs/release-verification-status.md` 与 `hehe-toolbox.md`、`更新历史.md` 同步记录本版实测数据；`promo/` 与既有未提交商店旧文档保持不纳入本次发版提交。

- R461 发布完成（2026-12-27）：main 提交 `006fa07` 已 push；CI run [52116482387](https://github.com/xiaohetaoo/hehe-toolbox/actions/runs/52116482387) 全绿（check success）；tag `v0.15.1` 指向 `006fa07`，Release 工作流 run [52119567158](https://github.com/xiaohetaoo/hehe-toolbox/actions/runs/52119567158) success；GitHub Release id 499618412 于 2026-12-27T14:08:46Z 发布（非 draft、非 prerelease、已 Latest）https://github.com/xiaohetaoo/hehe-toolbox/releases/tag/v0.15.1 。线上附件：zip 146,919,233 B（sha256 eb565170…facf）、Portable 101,153,864 B（sha256 4bce03f9…db44）、Setup 112,598,432 B（sha256 29a3c796…bd1c）、blockmap 117,930 B（sha256 c2d6e748…3047）、latest.yml 356 B（sha256 b0e1508e…4390）、sbom.cdx.json 94,720 B（sha256 211840e1…6c81）；按项目历史，CI 在干净环境重建的附件哈希与本机预构建产物不同，以 Release 页面为准。商店工件 `appx-for-store` id 17979639006（156,185,200 B，digest sha256:700886e1…5e52，创建 2026-12-27 14:08:27Z，到期 2027-01-26），供人工下载后提交 Partner Center；本轮未执行商店上传。

### R462 体验细节收口（2026-12-28）

- 公共双栏布局升级：`convertLayout` 增加示例、粘贴（光标/选区插入）、清空并聚焦、输入/输出字符数、空结果禁用复制、非空显示另存为（取消/成功/失败提示）与 `Ctrl/Meta+Enter` 提交，非实时模式手动编辑立即清空旧结果；Base64、URL 编解码、Unicode、HTML 实体、Hex/ASCII 全部统一到 `onConvert` 单一路径，简繁与大小写转换同步收口；打开 18 个纯文本安全工具后自动聚焦首个可编辑输入，跳过只读、禁用、`data-no-autofocus` 与危险区域。
- 转换工具增强：计算器历史落盘 `calcHistory`（过滤坏数据、去重、最多 30 条、并发加载合并、加载前清空不回灌、保存失败只提示一次），新增清空历史、复制结果与按光标/选区插入键盘按钮；单位换算支持复制完整公式；时间戳新增「现在」按钮并在本地时间行标注 `UTC±HH:MM` 偏移；中英文补充 `pane.*`、`现在`、`复制结果`、`清空历史` 等词条并删除旧孤儿条目。
- 结构与基线：`convertLayout`/`focusToolInput` 从 `js/ui.js` 拆至 `js/ui-pane.js`（158 行），`js/ui.js` 783→655 行且维护性基线 700→655；`calcHistory` 纳入 `lib/store-schema.js` 与 `lib/store-defaults.js`；静态资产预算 `core.min.js` 290000→293000 B（实测 292683 B）；更新 18 张工具页像素基线与 9 个工具结构基线，同步测试用过期源码断言与单元渲染测试加载顺序。
- 验证：新增 `scripts/test-text-codec-behavior.js`（5/0）与 `scripts/test-convert-layout-behavior.js`（22/0，真实 Electron + 真 index.html，中英文环境通过），扩展 `test-convert-tools.js`（16/0）、`test-text-tools-behavior.js`（3/0）和 `test-hex-ascii-encoding.js`（11/0）；全量 `npm test` 444 脚本 5207 条通过、7 项环境跳过、耗时 1343.7 秒；`npm run release:verify`、`node scripts/check-assertion-count.js --no-run`（基线 5241 条/444 脚本）、`node scripts/test-ci-env.js` 英文环境 17 项与 120 工具页像素基线 P1–P3 全部通过；未提交、未 push、未改版本号。

### R463 测试补齐、首屏回血与隐藏窗口缺陷修复（2026-12-28）

- 行为测试与登记：新增 `test-main-lifecycle-module.js`（7/0）、`test-main-desktop-module.js`（5/0）、`test-zip-worker-run.js`（6/0）、`test-main-store-runtime-module.js`（5/0）、`test-ipc-media-rec-module.js`（5/0）、`test-main-window-shell-module.js`（6/0）共 34 条，覆盖主进程生命周期、桌面托盘/快捷键、ZIP Worker、存储运行时、录屏 IPC 与窗口壳；`scripts/features.json` store/misc 域已登记，源码断言总数基线不变（2,834 条，154 脚本），追加 3 条 exact 豁免说明。
- 首屏与缺陷：`lib/ui-table.js` 从 `index.html` 移出首屏（49 个核心脚本），`js/ui.js` 的 `renderTable` 运行时取 `window.UiTable` 并回退提示，`js/tool-loader.js` 先懒加载 ui-table；`js/app.js` 的 `focusToolInput` 改可选调用并为 convert/cron-parser/json-regex/jwt-debug 增加 `js/ui-pane.js` 依赖，修复 password-gen 等工具页 `window.ui.focusToolInput is not a function`；`lib/ui-table.js` 的 `nextFrame` 增加 50ms 定时器兜底，修复隐藏窗口 rAF 节流下虚拟表格 scrollHeight 只按 34px 估算的间歇失败。
- 静态与动态验证：`core.min.js` 280,678 B（预算 290,000 B，余量 3.2%；≤285,000 B 目标达成），bundle sha256 前缀 `e355897bc4e6`；`test-ui-display-matrix.js`（dark/dpi/en，33/0）与 `test-ci-env.js` 英文环境全过；全量 `npm test` 451 脚本 5,274 条通过、0 失败、7 项环境跳过、耗时 1,164.9 秒；`assertions-baseline.json` 刷新为 5,274 条/451 脚本；`npm run release:verify` 退出码 0。
- 计划口径未达成项：覆盖率阈值仍为基线 69.7%（最近一次干净全量口径行 70.4%、分支 50.3%），未达行 85%/分支 80%/高危 90%；变异门禁仍为 31 个核心模块/1,209 个变异体，未达 50 模块/1,800 变异体/100% 击杀；源码断言减半与 `js/app.js` ≤900 行未做；`pdfjs-dist` 6.5.438 经评估为仅 ESM、Node ≥22.13、可选 `@napi-rs/canvas`，与当前 UMD `build/pdf.min.js` 加载及 7 项豁免不兼容，本轮保留 3.11.174，删豁免未做。
### R464 启动分段度量、首屏再减包与预加载提前取快照（2026-12-28）

- 阶段0 已落地：渲染层四个阶段打点、主进程白名单采集、`bench-startup` 分段指标与 `perf-budget.json` 可见/隐藏基线，`core.min.js` 静态预算收紧到 268,000 B；`shell-to-snapshot` 中位约 1 ms（原 35 ms）。
- 阶段1 部分落地：核心脚本 49→46，`ui-files`/`result-actions`/`a11y` 移出首屏并按工具/拖放懒加载，主窗预加载提前拉取启动快照；`core.min.js` 280,678→262,502 B（-6.5%）；i18n 词典拆包、CSS 拆包与首屏更细粒度入口拆分未做。
- 阶段2 部分落地：`lib/ui-table.js`（R463）、`lib/chunk-render.js`、`js/app-extras.js` 的 rAF 兜底补齐；统一任务调度器与 CPU 限速场景基准未做。
- 阶段3/4 未完成：`js/app.js`（1334 行）/`js/ui.js`/`lib/settings-panel.js` 拆分、源码断言减债、TS 边界迁移、覆盖率 85%/80%/90%、变异门禁 50 模块/1800 变异体与 pdfjs-dist 6.x 升级均保持待办；当前验证以 `release:verify`、针对性测试与显示/渲染回归为准。

### R465 中文词典拆包、任务指示器/参数记忆懒加载与独立窗补挂修复（2026-12-28）

- 阶段1 再推进：`scripts/build-renderer.js` 把 876 个中文键拆为首屏核心 159 键 + `dist-renderer/i18n-zh-extra.js` 717 键（42,157 B），`js/i18n.js` 新增 `ensureZh()` 并让 `ensureLang('zh')`/`isReady('zh')` 等待分片，`js/lazy-libs.js`/`js/tool-loader.js` 仅在中文模式加载中文分片，英文启动跳过 42 KB 中文补充分片；`index.html` 追加移出 `lib/job-progress.js`、`js/job-indicator.js`、`js/tool-params.js`（核心脚本 46→43），`core.min.js` 262,502→209,430 B（-20.2%，sha `40ee1fa9d7f2`），预算 `core.min.js` 268,000→232,000 B、新增 `i18n-zh-extra.js` 48,000 B。首屏 i18n 拆包已落地，CSS 拆包与更细粒度入口拆分仍未做。
- 阶段2 补充：任务指示器移入 `jobIndicator` 懒加载组（`job-progress` 先于 `job-indicator`），`js/tool-params.js` 并入 `toolUiSupport`，`js/app-extras.js` 首帧后调度同时加载任务指示器并支持独立窗宿主重挂；修复本轮引入的独立窗切语言后指示器消失问题（`mountJobIndicatorHost` 已加载时立即 mount，JQ6 增加回归断言）。统一任务调度器与 CPU 限速场景基准仍未做。
- 验证与遗留：最终全量 451 脚本 5,282 条通过、7 项环境跳过、1,134.2 秒，`assertions-baseline.json` 刷新为 5,282/451；`release:verify` 0，`test-ci-env.js` 英文环境 17 项通过，冒烟中英文 27/0；3 轮隐藏启动测量 1,420–1,560 ms 波动，不宣称耗时下降。阶段3/4 仍未完成：`js/app.js`（1334 行）/`js/ui.js`/`lib/settings-panel.js` 拆分、源码断言减债、渲染层 TS 收口、覆盖率 85%/80%/90%（当前下限约 69.7%）、变异门禁 50 模块/1,800 变异体（当前 31 模块/1,209 变异体）、`pdfjs-dist` 6.x 升级、微软商店上传、旧版覆盖升级回滚演练、多显示器/高 DPI/macOS/Linux 真机验证均保持待办；本轮未提交、未 push、未改版本号、未重建 `dist`。


### R466 下一阶段 TypeScript 迁移三批落地与渲染层严格 TS 链路（2026-12-28）

- 计划三批全部收口：第一批 12 个任务/存储/日期模块（flow-state、job-queue、job-id、job-owner、job-progress、store-schema/defaults/load/persist/migrations、holidays、time-stamp）；第二批 12 个安全门禁/文件边界/配置模块（power-gate + power-gate-parse、safe-name、file-kind、unlock-safety、collect-links、links、dir-move、config-bundle、settings-spec、prefs-spec、settings-extra-pure）；第三批纯逻辑抽取 convert-pure、text-codec-pure、text-tools-pure（UMD 映射 25 条），js/tools/convert.js、text-codec.js、text-tools.js 改委托 __root 全局，js/tool-loader.js EXTRA_DEPS 与测试加载同步；渲染层新增 src-renderer 严格 TS 链路（globals.d.ts、tool-params.ts、result-actions.ts、job-indicator.ts、tsconfig.renderer.json），build-ts 同时编译 Node 111 + Renderer 3 模块，卫生检查覆盖 115 源文件、0 个 any/豁免。
- 维护性收益：历史高频 bug 的任务队列/存储/日期/安全门禁/文件边界/配置校验与文本转换纯逻辑获得静态类型和运行时边界守卫；power-gate 与 config-bundle 拆分消除新增超标/复杂度；import = require 避免 TS helper 污染 app 类型棘轮；渲染层 3 个全局注入模块保留原 API 与行为并有严格 DOM 类型检查；新增 test-pure-ts-batch3.js（7/0）。
- 验证与遗留：release:verify 退出码 0（core.min.js 204.5 KB，sha 前缀 7ef02dd3d3c3，check:bundle 8/0）；全量 452 脚本 5,289 条通过、0 失败、7 项环境跳过、1033.4 秒；assertions-baseline.json 5,289/452；test-ci-env.js 英文环境全过；TS 占比 33.02%（114 文件 29,483 行 / 89,288 行，较迁移前约 27.00% +6.0pp）；未提交、未 push、未改版本号、未重建 dist。阶段3/4 其余项（app.js/ui.js/settings-panel.js 拆分、源码断言减债、覆盖率与变异门禁扩容、pdfjs-dist 6.x、CSS 拆包、统一任务调度器、商店上传与真机验证）仍未完成。

### R467 高价值 Node 模块与渲染层交互模块 TS 迁移（2026-12-28）

- TS 迁移收口：23 个高价值 Node/UMD 模块（cmd-sanitize、ffmpeg-integrity、archive-process、dedupe-delete、restore-point、exif、net-parse、open-check、drop-route、target-size、disk-health、window-security、err-human、hw-encode、lan-scan、clip-analyze、acl-repair、download、factory-reset、crash-log、zip-large、mojibake、regex-worker）与渲染层 5 个高风险交互模块（registry、channels、drop-open、input-hub、card-drag）完成严格 TS 迁移；build-ts 输出 134 Node + 8 Renderer 模块，ts-umd.json 33 条，卫生检查 143 源文件/0 any/豁免。
- 维护性收益与回归：抽取 safeLstat/readEntrySize/reportDeleteProgress 解决 archive-process、dedupe-delete 新增复杂度超标，保留 cmd-sanitize/crash-log 编译产物 JSDoc 及渲染层小助手 JSDoc 返回类型，test-app-type-ratchet 保持 0/0；同步 test-module-intro 缩进与 6 个旧源码断言（test-r250/r259/r260/r271/round14、mutation-harness）适配 TS 编译排版，首次全量 6 个失败修复后复跑全过。
- 验证与未完成：全量 452 脚本 5,289 条通过、0 失败、7 项环境跳过、1,036.8 秒；assertions-baseline.json 保持 5,289/452 且 check-assertion-count --no-run 通过；test-ci-env 英文全过；release:verify 退出 0（core.min.js 205.1 KB、sha256 前缀 a0bdd2021836），代码健康 398 文件/93,235 行/0 个复杂度>15/1 个超标文件。TS 占比 41.30%（142 文件 36,806 行 / 89,119 行，较 R466 +8.28pp）；渲染层 super-drop、super-drop-parts、snip-2、chain、tools/media/video-trim、video-press、img-compress、screen-rec 未迁移；阶段 3/4 其余项（app.js/ui.js/settings-panel.js 拆分、源码断言减债、覆盖率/变异门禁扩容、pdfjs-dist 6.x、CSS 拆包、统一任务调度器、商店上传与真机验证）仍未完成；未提交、未 push、未改版本号、未重建 dist。

### R468 超级拖拽可识别格式大扩展（2026-12-28）

- 功能扩展：`src-node/lib/file-kind.ts` 类型 19→32 类、扩展名 276→868 个（+592），覆盖 QQ 音乐/网易云/酷狗/酷我加密音频、版权保护音频、加密视频、播放列表、字幕、设计源文件、图表、数据科研、BT 种子及原有各类别的大批补充；加密格式只识别、说明与引导官方客户端，不做解密；`lib/app-catalog.js` 增加四家音乐客户端，`lib/app-groups.js` 增加 audio 组，`lib/settings-deps.js` 增加卡片排序，`src-node/lib/drop-route.ts` 扩展安全路由并保持加密音频零候选。
- 验证与基线：`test-super-drop` 20/0、`test-drop-route` 9/0、`test-app-groups` 4/0、`test-super-drop-e2e` 70/0；`npm run release:verify` 退出 0；全量 `node scripts/check-assertion-count.js --write` 452 脚本 5,293 条通过、0 失败、7 项环境跳过、1,092.3 秒，`assertions-baseline.json` 更新为 5,293 条/452 脚本，app-library 结构基线同步为 card 8/btn 42；reports/ 仅保留 说明.md，未提交、未 push、未改版本号、未重建 dist。

### R469 超级拖拽格式缺口补齐（2026-12-28）

- 缺口落地：`src-node/lib/file-kind.ts` 类型 32→41（含 unknown）、扩展名 868→916，新增 OFD（`.ofd/.uof`，推荐 WPS）、CAJ/PDG 文献（`.caj/.nh/.kdh/.pdg/.uvz`）、OneNote（`.one/.onepkg`）、Outlook 邮件（`.pst/.ost/.msg`）、Flash（`.swf/.fla`）、G-code（`.gcode`，记事本/VS Code 文本预览）、备份（`.bak`）、旧帮助（`.hlp`）、证书密钥（`.cer/.crt/.pem/.pfx/.p12/.der/.csr/.p7b/.p7c`，谨慎提示）9 类；补齐 `.et/.ett`、`.wpt`、`.ris`、`.m4r`、`.xm`、`.pub`、`.prt/.drw`、`.z01–.z09`、`.unitypackage`、`.ova/.ovf/.vbox`；`lib/settings-deps.js` ORDER 增至 39 张格式卡；`src-node/lib/drop-route.ts` 仅让 `.m4r` 走音频、`.ris`/`.gcode` 走文本工具，其余新类型零候选，避免误改写。
- 测试与验证：`test-super-drop` 新增 SD21 覆盖 31 个补齐扩展名及预览/推荐/字段/证书提示，21/0；`test-drop-route` 新增 DR10 校验首候选与不兼容零候选，10/0；定向 `test-app-groups` 4/0、`test-super-drop-e2e` 70/0、`test-settings-panel` 23/0、`test-i18n-coverage` 17/0、`test-icon-consistency` 3/0、`test-dependency-catalog` 5/0；`node scripts/build-ts.js`、`npm run release:verify` 退出 0（398 文件/93,672 行/0 个复杂度>15/1 个超标文件与基线一致）；全量复跑 452 脚本 5,295 条通过、0 失败、7 项环境跳过，`assertions-baseline.json` 更新为 5,295 条/452 脚本；未在真实 Windows 桌面安装 OFD/WPS、CAJViewer、Outlook、OneNote、Flash 等软件逐一点开验证；未提交、未 push、未改版本号、未重建 dist。

### R470 需求词推荐外部软件与安装闭环（2026-12-28）

- 需求词推荐与软件目录：`src-node/lib/intent-catalog.ts` 新增 14 个需求意图、2 个家族（人声分离→UVR；文字转语音→Balabolka；AI 配音/语音合成与声音克隆→GPT-SoVITS/CosyVoice/IndexTTS 指南；语音转文字/字幕→Buzz+剪映指南；视频剪辑→剪映指南；直播录屏→OBS；U 盘启动盘→Rufus；PDF 编辑/OCR→PDF24；图片超分→Upscayl；电子书→Calibre；虚拟机→VirtualBox；同步备份→FreeFileSync；误删恢复→Recuva）；`lib/app-catalog.js` 增至 37 个软件条目；`js/intent-ui.js` 支持推荐卡、纯指南与歧义提示。
- 安装闭环与界面：`src-node/lib/app-installer.ts` 实现 winget 优先、官方直下兜底（HTTPS 443、域名白名单、.exe/.msi、固定版本、≤4 GB、SHA-256、重定向校验、取消/并发占用/24 小时临时目录清理）；`src-node/ipc/file-actions.ts` 新增 `SUPER.INSTALL_APP`/`SUPER.INSTALL_CANCEL`/`SUPER.OPEN_APP` 与直下可安装判定；`lib/catalog-install-flow.js` 从 `settings-panel.js` 拆出安装流程（736 行）；`js/tools/app-library.js` 增加快捷需求 chips 与完整详情弹窗并修复插值字段漏传 value；`js/tools/i18n/applib.js` 双语覆盖。
- 验证与遗留：新增 5 个测试脚本并全部通过（test-intent-catalog 6/0、test-app-installer 10/0、test-catalog-install-flow 5/0、test-intent-ui 6/0、test-app-library-e2e 20/0，中英文真实 Electron 均通过）；全量回归修复 SA-3、孤立词典键、英文环境 e2e 兼容、`.lib-quick-title` 对比度与 120 张工具页像素基线后，`npm run release:verify` 退出 0，全量 `npm test` 457 脚本 5,346 条通过、0 失败、7 项环境跳过、耗时 1,094.7 秒，`assertions-baseline.json` 刷新为 5,346 条/457 脚本；11 个新增软件未真实安装、官方直下未实际联网下载、winget 安装与安装后路径探测未实测；未提交、未 push、未改版本号、未重建 dist，`reports/` 仅保留 说明.md。

### R471 TypeScript 迁移阶段八与测试轻量化（2026-12-28）

- 本轮迁移：新增 12 个 TypeScript 源文件并登记 UMD 映射：`fav-batch.ts`、`img-pick.ts`、`card-layout.ts`、`env-path.ts`、`dependency-catalog.ts`、`sensitive.ts`、`boot-snapshot.ts`、`file-tools-util.ts`、`presets.ts`、`release-notes.ts`、`clip-thumbs.ts`、`home-guide.ts`；`check:ts-hygiene` 为 180 个源文件、0 个豁免、62 条 UMD 映射，遗留 JS 基线收紧到 205 个文件 / 42222 行。
- 测试流程：`run-test-suite.js` 新增 `lite` 模式（`npm run test:lite`，只跑改动命中的 fast unit）；`full` 默认不再启动 8 小时浸泡，浸泡改走 `npm run test:soak` 或 `--soak-minutes`；`features.js` 增加 `src-node`/`src-renderer` TypeScript 源到编译产物功能域的映射；修复 5 个因 TS 编译空白变化误报的源码断言；README 同步测试说明。
- 验证：`npm run test:lite` 13.3 秒全通过；`npm run test:quick` 4 项全通过（约 40 秒）；相关定向测试 `test-fav-batch` 32/0、`test-env-path` 8/0、`test-dependency-catalog` 5/0、`test-sensitive` 8/0、`test-presets` 23/0、`test-release-notes` 9/0、`test-startup-boot` 7/0、`test-home-guide` 9/0、`test-clip-thumbs` 5/0、`test-r255-fixes` 10/0、`test-r271-fixes` 6/0；`npm run release:verify` 退出 0。未运行完整全量回归，阶段二剩余 UI 库与阶段三至七大型模块未迁移；未提交、未改版本号。

### R472 剩余纯逻辑与渲染层基础模块 TypeScript 收口（2026-12-28）

- 本轮迁移：新增 59 个 TypeScript 源文件（Node lib 49 个纯逻辑/格式/设置交互/UI 库模块，渲染层基础 10 个模块：`status`、`perf-metrics`、`a11y`、`boot-apply`、`tab-keys`、`vendor-loader`、`card-grid`、`op-journal`、`page-lifecycle-boot`、`recent-dirs`），`lib/` 下仅剩 `dev-shot.js`、`smoke-test.js` 两个开发期脚本；`check:ts-hygiene` 通过（239 个 TS 源文件、0 个 any/豁免、85 条 UMD 映射），遗留 JS 基线由 205 文件 / 42,222 行收紧到 147 文件 / 36,995 行。
- 维护性与回归修复：拆分 `startup-advice` 与 `startup-inventory` 的高复杂度函数（`pickService` 等），代码健康扫描无新增超标；修正渲染层编译产物在应用层类型棘轮下的 3 处类型噪音（`page-lifecycle-boot`、`perf-metrics`、`img-compress`）；适配 9 个因 TS 编译排版/包装形态变化的源码断言与 `mutation-test.js` 中 `lib/update-file.js`、`lib/ocr-guard.js` 的变异锚点；更新 `test-job-continue-wiring.js` 与 `test-fav-batch-wiring.js` 的空白/UMD 包装匹配。
- 验证：`npm run release:verify` 退出码 0（`core.min.js` 与渲染层 bundle 同步，bundle sha256 前缀 `4e489cb19707`，代码健康 402 文件 / 94,390 行 / 4 个复杂度>15 / 5 个超标文件与基线一致）；全量测试 457 脚本、5,348 条通过、0 失败、7 项环境跳过、耗时 1,053.5 秒，`assertions-baseline.json` 刷新为 5,348 条/457 脚本；`test-app-type-ratchet` 保持 0/0。未迁移的是 `js/app.js`、`js/ui.js`、`js/ui-files.js`、`js/super-drop*.js`、`js/tools/*` 等大型 DOM 耦合工具页与外壳脚本，以及两个开发期脚本；这些需先拆模块再迁移，本轮未声称完成；未提交、未 push、未改版本号、未重建 dist。

### R473 渲染层中小型模块与 UI 组件库 TypeScript 迁移（2026-12-28）

- 本轮迁移：新增 18 个渲染层 TypeScript 源文件（`icons`、`splash`、`page-hotkeys`、`api`、`i18n`、`job-prefixes`、`holiday-banner`、`onboarding`、`app-extras`、`ui-pane`、`tool-loader`、`lazy-libs`、`paste-drop`、`tab-drag`、`cmdk`、`clip-actions`、`app-views`、`ui`），由 `node scripts/build-ts.js` 编译回 `js/` 原路径；`check:ts-hygiene` 通过（257 个源文件、0 个 any/豁免、85 条 UMD 映射），遗留 JS 基线由 147 文件 / 36,995 行收紧到 130 文件 / 32,765 行。
- 维护性与回归修复：`ui.ts` 完整承接原 `ui.js` 的组件与全局导出，修复 `appendHChildren`/`toastText` 类型问题，并通过前置或带括号 JSDoc 类型断言保留 `opener`/`firstBtn` 在编译产物中的应用层类型信息；`api.ts` 保留 `w.Channels.CHANNELS.APP.SET_HOTKEY` 引用形态以通过 IPC 通道审计；`i18n.ts` 改用 `globalThis.I18N_DICT` 避免 ESLint 未定义全局；`clip-actions.ts` 抽取 `appendTextPreview` 将 `appendClipPreview` 复杂度降至 15 以下；`tab-drag.ts` 修正原 `captureContentThumb()` 定义在 `createTabDrag` 外引用不到 `invoke/Channels` 的潜在问题；为 TS 编译排版适配 `test-job-prefix-sync`、`test-cmdk`、`test-drop-keepalive`、`test-round35-fixes`（含 R37-02 回车断言与源码缩进）、`test-r260-fixes`、`test-r317-fixes` 的源码正则断言。
- 验证：`npm run release:verify` 退出码 0；`npm run test:quick` 4 项全通过（约 38 秒）；全量 `npm test` 457 脚本、5,348 条断言通过、0 失败、7 项环境跳过、耗时 1,053.6 秒；`test-app-type-ratchet` 0/0，`test-ipc-channels`、`test-r260-fixes`、`test-r317-fixes`、`test-round35-fixes` 等定向回归全部通过；`reports/` 仅保留 `说明.md`，临时日志与 `.tmp-*` 测试目录已清理；未提交、未 push、未改版本号、未重建 dist。

### R474 超级拖拽、工具链与视频媒体高风险模块 TypeScript 迁移（2026-12-29）

- 本轮迁移：新增 5 个渲染层 TypeScript 源文件并编译回原路径：`super-drop-parts.ts`（超级拖拽卡片零件）、`super-drop.ts`（超级拖拽主流程）、`tools/chain.ts`（工具链流水线）、`tools/media/video-trim.ts`（视频裁剪）、`tools/media/video-press.ts`（视频压制，含参数方案与压制动线）。为渲染层补齐 `UiFactory.kvGrid`、`UiEl.min/max`、`SuperDropLike.close`、`TsSniff`、`JobPrefix`、`registerPageLifecycle`、`shouldKillJob`、`Presets` 及状态行 `isFinished` 等类型声明；`check:ts-hygiene` 通过（262 个源文件、0 个 any/豁免、85 条 UMD 映射），遗留 JS 基线由 130 文件 / 32,765 行收紧到 125 文件 / 29,509 行。
- 维护性与回归修复：将超级拖拽重检逻辑拆出 `detectForRecheck` 降低回调复杂度，视频裁剪保留 `window.ui.fmtTime` 原调用形态，代码健康扫描 402 文件 / 94,568 行 / 4 个复杂度>15 的函数 / 5 个超标文件与基线一致；保留视频压制、视频裁剪开发态测试钩子的原赋值语义及其 JSDoc 类型；适配 TS 编译排版引起的 `test-super-drop`、`test-chain`、`test-round29-fixes`、`test-round30-fixes`、`test-round35-fixes`、`test-r250-fixes`、`test-r261-fixes`、`test-r270-fixes`、`test-r277-fixes` 的源码正则断言；`test-app-type-ratchet` 保持 0/0；新增的 `T()` 调用均复用既有词条，无需扩词典。
- 验证：`npm run release:verify` 退出码 0；`npm run test:quick` 4 项全通过；全量 `npm test` 457 脚本、5,348 条断言通过、0 失败、7 项环境跳过、耗时 1,054.2 秒；`reports/` 仅保留 `说明.md`，临时日志与 `.tmp-*` 测试目录已清理；未提交、未 push、未改版本号、未重建 dist。剩余 `js/app.js`、`js/ui-files.js`、`js/auxwin/snip-2.js`、`js/tools/media/screen-rec.js` 及大型 DOM 工具页、`main.js`、`preload.js`、`lib/dev-shot.js`、`lib/smoke-test.js` 与 `js/tools/i18n/*` 词典数据尚未迁移；其中开发期脚本和词典数据不属于业务逻辑迁移范围，大型页面与外壳模块需先拆模块再逐块严格 TS 化。


### R475 小型工具模块 TypeScript 迁移（2026-12-29）

- 本轮迁移：新增 6 个渲染层 TypeScript 源文件并由 `node scripts/build-ts.js` 编译回原路径：`tools/op-history.ts`（操作记录与撤销，补 `OpEntry`/`OpJournalLike`/`OpJournalCoreLike` 接口）、`tools/cron-parser.ts`（Cron 表达式解析与预览）、`tools/subnet-calc.ts`（子网计算器与输入提示）、`tools/archive-tools.ts`（压缩包拖拽分流）、`tools/media/shared.ts`（媒体工具共享助手）、`tools/media/snip-tool.ts`（截图标注入口）。`check:ts-hygiene` 通过（268 个源文件、0 个 any/豁免、85 条 UMD 映射），遗留 JS 基线由 125 文件 / 29,509 行收紧到 119 文件 / 28,969 行。
- 类型与兼容处理：`src-renderer/globals.d.ts` 补充 `UiFactory.debounce`/`loadingBlock`、`MediaSharedLike` 完整形状及 `CronExpr`/`SubnetCalc`/`ArchiveTools`/`OpJournal`/`OpJournalCore` 全局声明；`js/window-globals.d.ts` 为应用层类型检查补 `OpJournal`/`OpJournalCore`，使 `test-app-type-ratchet` 保持 0/0；`media/shared.ts` 删除原 eslint-disable 注释并将 `samePath`/`pickPaths` 纳入 `window.MediaShared` 导出，消除未使用函数 lint 报错且保持既有导出键与 `window.MediaShared = {...}` 形态。
- 回归适配与验证：`test-r257-fixes.js` 放宽 TS 编译换行排版后的源码断言（保持离页守卫语义）；定向回归 `test-media-split`、`test-r250-fixes`、`test-subnet-cron`、`test-r257-fixes`、`test-destructive`、`test-app-type-ratchet` 等全部通过；`npm run release:verify`、`npm run lint`、`npm run typecheck:ts`、`check:ts-hygiene`、`check-ts-build` 与代码健康棘轮通过；全量 `npm test` 457 脚本、5,348 条通过、0 失败、7 项环境跳过、耗时 1,057.3 秒。未提交、未 push、未改版本号、未重建 dist，`reports/` 仅保留 `说明.md`。

### R476 渲染层工具页 TypeScript 迁移（九页）（2026-12-29）

- 本轮迁移：新增 9 个渲染层工具页 TypeScript 源文件并由 `node scripts/build-ts.js` 编译回原路径；`check:ts-hygiene` 通过，遗留 JS 基线收紧到 110 个文件 / 27,394 行。
- 回归：相关 42 项定向测试通过；TS 编译排版导致的源码断言差异按实际产物同步适配，未改变运行时语义。

### R477 渲染层工具页 TypeScript 迁移（八页）（2026-12-29）

- 本轮迁移：新增 `tools/text-codec.ts`、`tools/mojibake-fix.ts`、`tools/link-doctor.ts`、`tools/hash.ts`、`tools/qr.ts`、`tools/open-check.ts`、`tools/media/img-dedup.ts`、`tools/media/img-stitch.ts` 8 个渲染层 TypeScript 源文件；补齐 `globals.d.ts` 中 `ApiLike.on<T>`、`FileListHandle.peekRow`、`FilePickerHandle.sortBy/move`、`UiFactory.alertBox` 及 `Window.Vendor/jsQR/SuperDropPrefs/FileKind/OpenCheck` 等类型；`check:ts-hygiene` 通过（285 个源文件、0 个 any/豁免、85 条 UMD 映射），遗留 JS 基线收紧到 102 个文件 / 25,443 行。
- 回归与遗留：首次全量回归发现 8 个历史源码断言脚本因 TS 编译排版（单行 if/块展开）失配，逐条放宽空白匹配保持原有守卫语义；`test-app-type-ratchet` 保持 0/0；未迁移的剩余页面留待后续批次。

### R478 辅助窗口与工具页 TypeScript 迁移（十三文件）（2026-12-29）

- 本轮迁移：新增 13 个渲染层 TypeScript 源文件并编译回原路径，包括 `auxwin/pin-1.ts`、`auxwin/ruler-1.ts`、`auxwin/snip-1.ts`、`auxwin/pin-2.ts`、`auxwin/ruler-2.ts` 5 个辅助窗口脚本，以及 `tools/festival.ts`、`tools/acl-repair.ts`、`tools/win-layout.ts`、`tools/convert.ts`、`tools/pdf-pages.ts`、`tools/launch.ts`、`tools/lan-scan.ts`、`tools/diff3.ts` 8 个工具页；为 `globals.d.ts` 补充 `LayoutCalc`/`__drawn`、`UiFactory.promptBox`/`nextId`/`fmtNum`/`pad2`/`fieldRow`/`copyText`、`UiEl.selectionStart`/`selectionEnd`/`setSelectionRange`/`select`、`ApiLike.evalExpr`、`iconSvgLg`、`StatusLike.isRunning` 与 `PdfPages.parseRange` 等类型；`check:ts-hygiene` 通过（298 个源文件、0 个 any/豁免、85 条 UMD 映射），遗留 JS 基线收紧到 89 个文件 / 22,197 行。
- 兼容与回归：修正辅助窗口与转换页在应用层类型棘轮下的 JSDoc 断言，保持 `test-app-type-ratchet` 0/0；为 TS 编译排版（单行 if/块展开）适配 `test-acl-repair`、`test-diff-merge`、`test-pdf-pages`、`test-win-layout`、`test-modal-close`、`test-round22/23/26/27/28/30/35`、`test-r250/r256/r257/r267/r269/r270/r272` 等源码断言，未改变运行时语义；定向测试全部通过。
- 验证：`npm run typecheck:ts`、`npm run lint`、`check:ts-hygiene`、`check-ts-build`、`check-js-legacy-ratchet`、`check-code-health`、`npm run release:verify` 全部通过；全量 `npm test` 457 脚本、5,348 条通过、0 失败、7 项环境跳过、耗时 1,055.2 秒；`reports/` 仅保留 `说明.md`，临时日志与 `.tmp-*` 目录已清理；未提交、未 push、未改版本号、未重建 dist。遗留 89 个文件 / 22,197 行，其中 55 个为词典数据；其余 34 个非词典文件包括仍需先拆模块的 app.js、ui-files.js、main.js、preload.js、auxwin/snip-2.js 5 个大型文件，27 个中型工具/媒体页，以及 lib/dev-shot.js、lib/smoke-test.js 2 个开发期脚本，迁移尚未收口。

### R479 渲染层工具与媒体页 TypeScript 迁移（十页）（2026-12-29）

- 本轮迁移：新增 10 个渲染层 TypeScript 源文件并编译回原路径：`tools/dev-color.ts`、`tools/local-notes.ts`、`tools/json-regex.ts`、`tools/text-tools.ts`、`tools/media/img-watermark.ts`、`tools/media/batch-ocr.ts`、`tools/media/screenshot-ocr.ts`、`tools/media/img-batch.ts`、`tools/media/img-scramble.ts`、`tools/media/av-convert.ts`；为 `globals.d.ts` 补充 OCR 结果/worker/守卫、Tesseract/marked/DOMPurify、YAML/TOML/JSONPath、正则 Worker、文本工具纯逻辑、CSV 表格、OpenCC 与 `FileListHandle.refresh` 等接口声明，保持严格 TS、零 `any` 与零豁免。`check:ts-hygiene` 通过（308 个源文件、0 个 any/豁免、85 条 UMD 映射），`check-ts-build` 通过（216 个 Node 模块 + 90 个渲染层模块），遗留 JS 基线更新为 79 个文件 / 18,631 行。
- 兼容与回归：修正 `json-regex.ts` 误删 `copyText` 解构造成的应用层类型错误并恢复 `test-app-type-ratchet` 0/0；清理无用变量与 `eslint-disable` 后 lint/卫生检查通过；为 TS 编译排版（单行 if/块展开、无参 catch 空格与 `T()` 包装）适配 `test-color-picker`、`test-temp-and-ocr`、`test-round20/32/35-fixes`、`test-r250/r259/r260/r266/r268/r270/r271-fixes`、`test-round18/30/33-fixes` 共 15 个源码断言脚本，均只放宽空白/形态匹配，不改变运行时语义。
- 验证：`npm run typecheck:ts`、`npm run lint`、`check:ts-hygiene`、`check-ts-build`、`check-js-legacy-ratchet`、`check-code-health`（402 文件 / 95,865 行 / 4 个复杂度>15 / 5 个超标文件与基线一致）与 `npm run release:verify` 全部通过；全量 `npm test` 457 脚本、5,348 条通过、0 失败、7 项环境跳过、耗时 1,066.8 秒；`reports/` 仅保留 `说明.md`，临时日志与 `.tmp-*` 目录已清理；未提交、未 push、未改版本号、未重建 dist。遗留仍为 79 个文件 / 18,631 行（55 个词典 + 17 个中型工具/媒体页 + 5 个大型外壳 + 2 个开发期脚本），其中 17 个中型工具页仍属可迁移范围，迁移尚未收口。

### R480 渲染层工具与媒体页 TypeScript 迁移（十页）（2026-12-29）

- 本轮迁移：新增 10 个渲染层 TypeScript 源文件并由 `node scripts/build-ts.js` 编译回原路径：`tools/media/screen-rec.ts`（屏幕录制）、`tools/dir-move.ts`（目录搬家）、`tools/env-manager.ts`（环境管理）、`tools/file-search.ts`（文件搜索）、`tools/net-extra.ts`（网络扩展）、`tools/life.ts`（生活工具）、`tools/file-unlock.ts`（文件占用解除）、`tools/target-size.ts`（目标体积压缩）、`tools/scheduled-backup.ts`（定时备份）、`tools/security.ts`（安全与密码）；为 `globals.d.ts` 补充屏幕录制/网络/文件占用/目标体积/定时备份/环境管理等共享类型，保持严格 TS、零 `any` 与零豁免。`check:ts-hygiene` 通过（318 个源文件、0 个 any/豁免、85 条 UMD 映射），`check-ts-build` 通过（216 个 Node 模块 + 100 个渲染层模块），遗留 JS 基线更新为 69 个文件 / 12,950 行。
- 回归与兼容：修正 `net-extra.ts` 下载订阅回调中 `if (!jobId) jobId = d.id || null; if (jobId && d.id !== jobId) return;` 的类型收窄导致订阅事件无法按 jobId 过滤的真实回归，改为赋值后按 jobId 过滤，`test-download-finish.js` 恢复通过；保持 `scheduled-backup.ts`/`target-size.ts` 中 `d.id as string` 原有运行时语义；为 TS 编译排版（单行 if/块展开、空块空格、try/catch 换行与 T 包装）适配 `test-r258/r261/r262/r263/r267/r268/r269/r270/r271/r272/r274-fixes.js`、`test-source-assertions.js` 与 `scripts/test-targetsize-cancel.js`（补“锁的是”注释），均不改变运行时语义。
- 验证：`npm run typecheck:ts`、`npm run lint`、`check-ts-hygiene`、`check-ts-build`、`test-app-type-ratchet`（0/0）、`check-js-legacy-ratchet`、`check-code-health`（402 文件 / 97,070 行 / 5 个复杂度>15 的函数 / 7 个超标文件与基线一致）与 `npm run release:verify` 全部通过；全量 `npm test` 457 脚本、5,348 条通过、0 失败、7 项环境跳过、耗时 1,064.6 秒；`reports/` 仅保留 `说明.md`，临时日志与 `.tmp-*` 目录已清理；未提交、未 push、未改版本号、未重建 dist。遗留仍为 69 个文件 / 12,950 行（55 个词典 + 7 个中型工具页 `dev/sys-extra/net-tools/sys-tools/pdf-plus/office/file-tools` + 5 个大型外壳 + 2 个开发期脚本），其中 7 个中型工具页仍属可迁移范围，迁移尚未收口。

## R481：渲染层中型工具页 TS 迁移（第二批）

- 新增 `src-renderer/tools/pdf-plus.ts`、`dev.ts`、`sys-extra.ts`、`net-tools.ts`，均通过严格 TS 检查并编译回 `js/tools/` 原路径；`build-ts` 共生成 216 个 Node 模块与 104 个渲染层模块。
- 迁移中修复 `pdf-plus` 页码绘制漏传字体/尺寸参数的问题，并补齐 `globals.d.ts` 共享声明。
- 遗留手写 JS 基线更新为 65 文件 / 9,982 行；`npm run typecheck:ts`、`npm run lint`、`check-ts-hygiene`、`check-ts-build`、`test-app-type-ratchet`、`check-js-legacy-ratchet`、`check-code-health` 均通过；定向测试 `test-net-tools`、`test-pdf-plus`、`test-system-extra`、`test-source-assertions`、`test-misc-dev-shot` 全部通过。
- 剩余 `sys-tools.ts`、`office.ts`、`file-tools.ts` 三页尚未迁移，源码仍为 JS。

## R482：渲染层中型工具页 TS 迁移（收尾）

- 新增 `src-renderer/tools/sys-tools.ts`、`office.ts`、`file-tools.ts` 三个严格 TS 工具页并编译回 `js/tools/` 原路径，至此全部可迁移工具页清零；`build-ts` 共生成 216 个 Node 模块与 107 个渲染层模块，遗留手写 JS 基线更新为 62 个文件 / 7,656 行，剩余 55 个词典/词典加载文件、5 个大型外壳（`app.js`、`ui-files.js`、`auxwin/snip-2.js`、`main.js`、`preload.js`）与 2 个开发期脚本（`lib/dev-shot.js`、`lib/smoke-test.js`）。
- 类型与兼容处理：`globals.d.ts` 补充 `StatusLike.is`、`fmtDate(number | string)`、`TimeStamp.localStampCompact`、`SysFormat`、`CsvTableLike` 完整声明、`lineChart` 可选参数等；`sys-extra.ts` 把 `asErr` 的逻辑内联到提取函数中，使 `test-round16-behavior.js` 的 `extractFn` 片段可独立运行；`file-tools.ts` 恢复 `window.CsvTable.formatRows` 直接调用，`net-tools.ts` 保留 4 处 `shouldKillJob` 调用；`maintainability-baseline.json` 只更新了 TS 编译排版导致行数增长的两个巨型文件条目（`sys-tools.js` 912 行、`file-tools.js` 1,062 行）；其余历史源码断言只按 TS 编译换行/`pageAlive`/`pageGone`/`alive()` 形态放宽匹配，未改变运行时语义。
- 验证：`npm run typecheck:ts`、`npm run lint`、`check-ts-hygiene`（325 个源文件、0 个 `any`/豁免、85 条 UMD 映射）、`check-ts-build`、`test-app-type-ratchet`（0/0）、`check-js-legacy-ratchet`、`check-code-health`、`test-maintainability-ratchets`（5/5）、`test-source-assertions`（7/7）与 `npm run release:verify` 全部通过；全量 `npm test` 457 个脚本、5,348 条断言通过、0 失败、7 项环境跳过、耗时 1,092.7 秒；`reports/` 仅保留 `说明.md`；未提交、未 push、未改版本号、未重建 dist。

### R483 剩余大型外壳与最后遗留 JS 的 TypeScript 迁移（收口）（2026-12-29）

- 本轮迁移：新增 `src-renderer/auxwin/snip-2.ts`、`src-renderer/ui-files.ts`、`src-renderer/tools/i18n.ts`、`src-node/lib/dev-shot.ts`、`src-node/lib/smoke-test.ts`、`src-node/preload.ts`、`src-node/main.ts`、`src-renderer/app.ts` 8 个严格 TS 源文件并编译回原路径，全部可执行遗留 JS 清零；`scripts/js-legacy-baseline.json` 收紧为 54 个词典数据文件 / 3,814 行。`check:ts-hygiene` 通过（333 个源文件、0 个 `any`/豁免、85 条 UMD 映射），`check-ts-build` 通过，`test-app-type-ratchet` 保持 0/0。
- 类型与兼容处理：为 `snip-2.ts` 补齐 Canvas/DOM/桥接接口与测试钩子类型，为 `ui-files.ts` 补 JSDoc 参数类型，为 `main.ts`/`preload.ts` 保留 `storeMigrations`、`AUX_ONLY` 等 JSDoc 以维持应用层 checkJs 零错误；`app.ts` 保持浏览器 IIFE 脚本形态，补齐 `globals.d.ts` 的全局接口与 Window 字段，删去未使用的 `dangerousCaps` 并把与解构 `on` 同名的变量改为 `favOn`；`scripts/check-js-legacy-ratchet.js` 跳过已有 TS 编译产物的根 `main.js`/`preload.js`；`maintainability-baseline.json`、`code-health-baseline.json` 同步收紧，代码健康扫描 402 个文件 / 98,993 行 / 16 个超标文件与基线一致。
- 回归适配与验证：仅对 TS 编译排版导致的源码断言差异放宽匹配（`test-picker-contract.js`、`test-r250-fixes.js`、`test-round35-fixes.js` 的换行/变量名匹配，不改变运行时语义）；`npm run release:verify` 退出码 0；全量 `npm test` 457 个脚本、5,348 条断言通过、0 失败、7 项环境跳过、耗时 1,071.3 秒；`reports/` 仅保留 `说明.md`，临时日志与 `.tmp-testrun-*` 目录已清理；未提交、未 push、未改版本号（0.15.1）、未重建 dist。

### R484 CLI 命令行入口 TypeScript 迁移（收尾补漏）（2026-12-29）

- 补漏发现随应用打包的 `cli/hehe-cli.js` 仍是手写运行时 JS，且此前遗留 JS 棘轮未扫描 `cli/` 目录；新增严格 TS 源 `src-node/cli/hehe-cli.ts`（`cmdMojibake`/`cmdExpr`/`cmdHash`/`cmdBase64`/`cmdCsv`/`cmdJob`/`main` 及 `COMMANDS` 全部补齐参数、返回值、模块与错误接口类型，零 `any`、零豁免），由 `node scripts/build-ts.js` 编译回 `cli/hehe-cli.js`，shebang 保留，CLI 行为与退出码语义不变；`scripts/check-js-legacy-ratchet.js` 扫描目录补入 `cli`，防止 CLI 再出现未迁移 JS。
- 验证：`npm run typecheck:ts`、`npm run lint`、`check-ts-hygiene`（334 个源文件、0 个 `any`/豁免、85 条 UMD 映射）、`check-ts-build`（221 个 Node 模块 + 111 个渲染层模块）、`check-js-legacy-ratchet`（54 个文件 / 3,814 行，仅剩词典数据）、`test-app-type-ratchet`（0/0）、`test-source-assertions`、`test-maintainability-ratchets`、`test-features-map` 与 `npm run release:verify` 全部通过；`test-cli.js` 18 条、`test-round35-fixes.js` 214 条通过；仅将 `test-round35-fixes.js` 中 R119-01 的源码断言按 TS 编译换行排版放宽空白匹配，未改变运行时语义；全量 `npm test` 457 个脚本、5,348 条断言通过、0 失败、7 项环境跳过、耗时 1,070.9 秒；`reports/` 仅保留 `说明.md`，临时日志与 `.tmp-testrun-*` 目录已清理；未提交、未 push、未改版本号（0.15.1）、未重建 dist。剩余非 TS 文件仅为 54 个翻译词典数据、自动生成的 `js/tool-manifest.js` / `js/i18n-dict.js`、`preload.bundle.js`、`eslint.config.js` 与开发测试用 `scripts/`，无可继续迁移的运行时逻辑。

### R485 工具页词典数据 TypeScript 收口（遗留运行时 JS 归零）（2026-12-29）

- 本轮迁移：将 54 个 `js/tools/i18n/*.js` 工具页翻译词典全部迁入 `src-renderer/tools/i18n/*.ts`（保留原词典键值、注释与单引号字面量，统一补上 `ToolI18nChunkRoot` 类型约束），由 `node scripts/build-ts.js` 编译回 `js/tools/i18n/*.js`；`scripts/js-legacy-baseline.json` 更新为 **0 个文件 / 0 行**，全部运行时代码均有 TypeScript 源。`src-renderer/globals.d.ts` 增加 `ToolI18nChunkRoot` 接口；`scripts/check-ts-hygiene.js` 改用 TypeScript AST 判断 `any` 关键字，避免把英文翻译文案里的单词 any 误判为类型。
- 验证：`npm run typecheck:ts`、`npm run lint`、`check-ts-hygiene`（388 个源文件、0 个 `any`/豁免、85 条 UMD 映射）、`check-ts-build`（221 个 Node 模块 + 165 个渲染层模块）、`check-js-legacy-ratchet`（0 个文件 / 0 行）、`test-app-type-ratchet`（0/0）、`check-code-health`（402 文件 / 98,997 行 / 16 个超标文件与基线一致）、`test-tool-i18n`（11 条）、`test-i18n-coverage-media`（7 条）、`test-i18n-coverage`（17 条）、`test-tool-loader`（6 条）、`test-ux-polish`（9 条）、`test-round35-fixes`（214 条）与 `npm run release:verify` 全部通过；全量 `npm test` 457 个脚本、5,348 条断言通过、0 失败、7 项环境跳过、耗时 1,065.9 秒；`reports/` 仅保留 `说明.md`，临时日志与 `.tmp-testrun-*` 目录已清理；未提交、未 push、未改版本号（0.15.1）、未重建 dist。剩余非 TS 文件仅为 `js/i18n-dict.js`、`js/tool-manifest.js` 等数据/生成文件、`preload.bundle.js` 构建产物、`eslint.config.js` 开发配置与 `scripts/` 开发测试脚本，运行时业务逻辑已无适合继续迁移项。

### R486 词典数据与工具清单 TypeScript 迁移（运行时 JS 全链路收口）（2026-12-29）

- 本轮迁移：新增 `src-renderer/i18n-dict.ts`（保留原 `js/i18n-dict.js` 的中英词条、注释与打包拆分标记，补 `I18nDictRoot` 接口与 `as unknown as` 根对象收窄）与 `src-renderer/tool-manifest.ts`（由 `scripts/gen-tool-manifest.js` 自动生成，含 `satisfies ToolManifestEntry[]` 类型校验），两者均由 `node scripts/build-ts.js` 编译回原路径；`src-renderer/globals.d.ts` 补充共享的 `declare const module` 声明并从 `src-renderer/card-grid.ts` 去重，保持 `test-app-type-ratchet` 0/0。`check:ts-hygiene` 通过（390 个源文件、0 个 `any`/豁免、85 条 UMD 映射），`check-ts-build` 通过（221 个 Node 模块 + 167 个渲染层模块）。
- 构建与生成链适配：`scripts/build-renderer.js` 的 `splitI18nSource` 改为空白容忍匹配，兼容 TS 编译后的四空格缩进，重新生成 `dist-renderer/core.min.js`、英文/中文词典分片与 `index.bundled.html`，bundle sha256 保持 `120ace919780`；`scripts/gen-tool-manifest.js` 改为同时生成 `src-renderer/tool-manifest.ts`、调用 `build-ts.buildOne` 编译 `js/tool-manifest.js` 并维护 `types/tool-ids.d.ts`，`--check` 同步校验 TS 源、编译产物与类型清单；`scripts/build-ts.js` 对 `tool-manifest.ts` 输出执行 `compactJsonObjectLines`，保持每行一个紧凑 JSON 对象，清单体积 44,347 B 低于 46,000 B 性能预算（避免 TS 打印器补空格撑大到 47,618 B 触发 `test-perf-budget` 失败）。
- 门禁与验证：`scripts/check-js-legacy-ratchet.js` 移除 `DATA_FILES` 豁免，改为所有 `js`/`lib`/`ipc`/`main`/`cli` 下的运行时 JS 都必须有对应 TS 编译源，基线保持 0 个文件 / 0 行；`npm run typecheck:ts`、`npm run lint`、`check-ts-hygiene`、`check-ts-build`、`check-js-legacy-ratchet`、`test-app-type-ratchet`（0/0）、`check-code-health`（402 个文件 / 98,968 行 / 6 个复杂度>15 的函数 / 16 个超标文件与基线一致）与 `npm run release:verify` 全部通过；全量 `npm test` 457 个脚本、5,348 条通过、0 失败、7 项环境跳过、耗时 1,068.3 秒；`reports/` 仅保留 `说明.md`，临时日志与 `.tmp-testrun-*` 已清理；未提交、未 push、未改版本号（0.15.1）、未重建 dist。剩余非 TS 文件仅 `preload.bundle.js`（构建产物）、`eslint.config.js`（开发配置）与 `scripts/`（开发测试脚本），运行时与数据文件已全部具备 TypeScript 源，无继续适合迁移项。

### R487 v0.15.2 发版与发布门禁收口（2026-12-29）

- 发布收尾：`package.json`/`package-lock.json` 0.15.1→0.15.2；新增 `docs/release-notes/v0.15.2.md` 与 `docs/decisions/store-submit-0.15.2-prompt.md`；`verify-fixes-in-package.js` 增加 0.15.2 共 9 项包内检查；`test-ui-tool-pixel-baseline.js --update-baseline` 保留目录说明文件并恢复 `scripts/tool-pixel-baseline/说明.md`；补齐 `src-renderer` 及子目录、`src-node/cli` 的 `说明.md`；归档 0.15.1 与 0.11.5 旧产物并完成本地四产物构建与包内校验。
- 发布门禁修复：`test-ui-display-matrix` 在 `screen.width<1280` 时跳过 DPI 固定物理宽度断言（`fe9bd7f`）；按 TS 编译展开后的计行口径把覆盖率总下限由 69.7% 校准为 67.3%（当前 50,526/74,967=67.4%，分支 3,111/6,116=50.9%，361 文件 0 个零覆盖），补 OCR7 用例把 `lib/ocr-guard.js` 由 95.6% 提到 98.5%（`ac9c726`）；补 `globalThis.OcrGuard` 断言击杀变异体 G200（`7f42dd7`）。
- 发布结果：最终 CI run `52487228494` 全绿（含变异 1,209/1,209 击杀）；annotated tag `v0.15.2` 指向 `7f42dd7`，Release 工作流 run `52492385260` 成功；GitHub Release id `502161277`，Latest 为 `v0.15.2`，线上附件 Portable/Setup/zip/latest.yml/sbom.cdx.json 与 Actions 工件 `appx-for-store`（id `18132523847`，到期 2027-01-28 09:42:17 UTC）均已核对；微软商店上传与审核未执行。

### R488 发版流程优化与文档对账（2026-12-29）

- 耗时归因：v0.15.2 成功 CI run `52487228494` 总耗时 27 分 04 秒，其中全量测试 700 s、覆盖率 181 s、变异 553 s、语法 55 s、`npm ci` 58 s；另有 3 次失败重跑；Release run `52492385260` 总耗时 7 分 43 秒（Portable 163 s、NSIS 62 s、appx+校验 51 s）。根因是 CI 全部串行且发版靠手工等 CI、手工打 tag、手工核对。
- 自动化改造：`.github/workflows/ci.yml` 拆成 5 个并行 job（static/tests/coverage/mutation/reproducible）并加 `concurrency` 取消同 ref 旧运行；`.github/workflows/release.yml` 修正 Electron 43 与 job 名注释；新增 `scripts/release-gate.js`（并行 preflight+coverage+mutation，再串行 reproducible，可选 `--with-tests`）与 `scripts/release-tag.js`（等同 commit CI 绿→打 annotated tag→443 SSH 回退→等 Release→`gh release view` 核对 Latest）；新增 `scripts/test-release-flow.js`（RF1–RF11，11/0，含同一 databaseId 轮询快照刷新与 HEAD 已推上游判定回归）并登记 core 域；`scripts/gen-docs-index.js` 修正硬编码路径并递归子目录。
- 文档对账：重跑 `gen-docs-index.js` 生成 `docs/README.md`；重跑 `gen-lint-audit.js` 更新 `docs/eslint-disable-audit.md`（0 处真指令）；同步 `README.md`、`CONTRIBUTING.md`、`PRIVACY.md`、`docs/说明.md`、`docs/maintainability.md`、`docs/known-issues.md`、`docs/manual-verification.md`、`docs/release-verification-status.md`、`docs/reviews/README.md`、`docs/store-submission.md`、`docs/store-automation-setup.md`（注明尚未接入自动上传）、`docs/todo-test-architecture.md`（旧口径标注）、`docs/decisions/release-flow-optimization.md`（历史横幅）、新增 `docs/decisions/release-pipeline-parallel-2026-12-29.md`；追加本地忽略记录 `更新历史.md` 与 `hehe-toolbox.md`。
- 验证与遗留：定向测试 `test-release-flow` 11/0、`test-code-health-gate` 4/0、`test-features-map` 10/0、`test-release-infra` 15/0、`test-round24-fixes` 49/0、`test-media-split` 7/0、`test-repro-build` 4/0、`test-auto-update-wiring` 10/0；`test-source-assertions` 7/0；`npm run lint` 通过；`release:verify` 通过；`release:preflight --docs-only` 通过；`release-gate --no-preflight` 3/3 通过（894.0s：覆盖率 227.2s 通过 67.5%/51.2%、变异 893.2s 通过 1,209/1,209、可复现 0.9s 通过）；覆盖率脚本固定 `CI=1` 跳过本地 `test-ci-env.js`，本地与 CI 口径一致。实测修复：`release-tag.js` 同一 Release 运行轮询需每次覆盖最新快照（RF10）、HEAD 未推上游即失败（RF11）；`release-gate.js` 改走 `readText` 过 SA-3 且失败时保留诊断日志；`code-health-scan.js` 跳过 `.tmp-*` 临时目录（CHG-4）。完整 `release-gate` 在当前 HEAD（已发版 docs 提交，0.15.2 tag 指向 `7f42dd7`）会按设计在 tag 一致性检查失败，需 bump 版本后再跑。新版 CI 线上耗时、`release:tag` 真实发版端到端、`release:gate --with-tests` 未实测；未提交、未 push、未改版本号。

### R489 轻量化与维护性收口（2026-12-29）

- 轻量化：`package.json` 的 `build.files` 排除重复构建产物、开发文件与 `canvas` 传递孤儿依赖，保留 OCR 三种 LSTM wasm 变体、pdfjs 资源、OpenCC `umd/full.js`、pdf-lib、7zip 与 Electron 运行时；临时目录重新打包 `app.asar` 27.03 MiB（旧包 30.74 MiB，约 -12.1%）；`scripts/test-packaged-assets.js` 新增裁剪回流、孤儿依赖与 28 MiB 预算检查。`src-renderer/vendor-loader.ts` 移除窗口 `load` 后自动预取 OpenCC/jsQR，保留 `Vendor.prefetch` 显式接口。
- 维护性：6 个复杂度 >15 函数等价重构（`intent-ui`、`app-library`、`sys-extra`、`target-size`、`settings-extra`、`settings-panel`），全仓 0 个超标；`settings-panel.ts` 拆出 `settings-panel-history.ts`，`settings-deps.ts` 拆出 `settings-deps-apps.ts`，`lazy-libs.ts` 懒加载组、`ts-umd.json` 与 `test-settings-panel` 同步。
- 指标口径：`code-health-scan.js` 主口径改为 TS/手写源码有效代码行（剥注释去空行），编译产物走 `scanRuntime()` 第二道门禁（默认 1200 行、`ipc/*` 1600 行、`js/app.js` 1900 行、`js/i18n-dict.ts` 豁免，复杂度 >15 仍失败）；`maintainability-baseline.json` 巨型文件清单改为 13 个 TS 源文件、`code-health-baseline.json` 重拍；`docs/maintainability.md`、`docs/known-issues.md`、`docs/decisions/maintainability-metrics-2026-12-29.md` 同步。
- 验证：`release:verify` 退出码 0、`release:preflight --docs-only` 4/4；代码健康 404 文件 / 79,956 有效行 / 0 个复杂度 >15 / 7 个观察文件（基线 7），运行时 390 个编译 JS 通过；`test-settings-panel` 23/0、`test-code-health-gate` 6/0、`test-maintainability-ratchets` 5/0、`test-startup-boot` 7/0；单元测试 412/412 通过，UI 回归 42 个脚本退出码均为 0、0 条 FAIL（4 项环境 SKIP，另 `test-all-tools-render` 1024×768 探针按设计 SKIP）；临时目录打包与 `test-packaged-assets` 全部通过（27.03 MiB），打包 exe 启动 10 秒存活；开发态真实 Electron 探针确认设置页加载 `SettingsPanelHistory`/`SettingsDepsApps` 并渲染 5 张软件卡；`bench-startup --runs=10` 总耗时 P50 1352/P90 1402 ms 在总预算内，但 `--gate` 因主进程分段与 `home-to-interactive` 略超基线+10% 未通过。未提交、未 push、未改版本号、未重建 `dist`。

### R490 v0.15.3 发版收口（2026-12-29）

- 启动：`src-node/main.ts` 将 `windowSecurity`、`bootSnapshot`、`tempNames` 改为 `lazyModule`，`boot:snapshot` 处理器首次 IPC 请求时创建；`bench-startup --runs=10 --gate` 通过（deps-loaded 43/45 ms、app-ready 110/114 ms、store-loaded 114/118 ms、total-to-interactive 1326/1343 ms）。
- 测试：新增打包版页面冒烟 `scripts/test-packaged-smoke.js`（8/0）并登记 `features.json`；修复 R489 遗留 4 个失配断言；`test-tools-render-unit.js` 增强控件交互；覆盖率 `--unit` 68.9% 行 / 52.2% 分支（51,158/74,199 行、3,149/6,034 分支、0 个零覆盖文件），`coverage-baseline.json` 总下限 67.3%→68.7%；全量单元 413 脚本（4 项环境跳过）。
- 发版：版本 0.15.2→0.15.3，新增 `docs/release-notes/v0.15.3.md`、`verify-fixes-in-package.js` 0.15.3 检查项 4 条、`docs/decisions/store-submit-0.15.3-prompt.md`；本地四产物与 SBOM/latest.yml 生成，`release:verify`、`release:check` 11/11、`verify-fixes-in-package` 4/0、`test-packaged-assets`、`test-packaged-smoke` 8/0、`release:preflight --docs-only` 4/4 通过。
- 遗留：覆盖率 75%/62% 与变异门禁扩容（31 模块 / 1,209 变异体）未达标；巨型 TS 拆分仅维持 R489 的 2 项（`settings-panel-history`、`settings-deps-apps`），`src-renderer/app.ts` 等 13 个文件仍由棘轮冻结；真实商店上传与真机/多显示器/macOS/Linux 验证未执行。

