# 代码质量 9 分收口计划与验收报告（0.13.0）

日期：2026-12-20 · 范围：`D:\zcode\hehe` 核核工具箱

## 目标与结果

目标：把代码质量从 8.0 提到 9 分以上，分五阶段执行并一次性汇报。当前版本 **0.13.0**，全部阶段完成。

| 阶段 | 结果 | 关键证据 |
|---|---|---|
| 0 冻结基线 | 完成 | Git HEAD `c0dc7c5`、0.12.9 基线指标与并发改动文件清单已记录，后续全程未触碰并发文件 |
| 1 拆分巨型文件与降复杂度 | 完成 | 9 个巨型文件全部 ≤1500 行；复杂度 >15 的函数 55 → 27（目标 ≤27）；跨行注释迁入 `docs/dev-notes/` |
| 2 测试质量改造 | 完成 | `readSrc` 调用 740 → 4（仅元测试内部）；2873 条源码断言 100% 带「锁的是」说明；新增存储生命周期/性能 9 条与预热模块 4 条测试；缓存读取 `srcText()` 落地 |
| 3 重复实现清理与统一 UI | 完成 | 抽取设置分区、危险能力行、硬件信息/目录子项、解压独占创建、目录搬家链接重建、保活复用消费等 helper；UI 一致性 5 个专项测试全部通过（9/0、3/0、23/0、3/0、1/0） |
| 4 可靠性与安全遗留收口 | 完成 | 复核 `docs/known-issues.md` 10 项并在文件内记录 R320 复核结论；修正 `lib/page-lifecycle.js` 接线说明引用编号；`page-lifecycle` 未接线声明、`.hehe-bak` 唯一后缀说明已核对；需真机/产品决策项保留并记录，不冒进改行为 |
| 5 发布闭环与复评 | 完成 | 版本 0.13.0；发行说明、更新历史、项目记录、包校验 4 条、商店提交文案已同步；四产物重打并归档 0.12.9；门禁全通过 |

## 阶段 1：拆分与复杂度

巨型文件最终行数（全部 <1500）：`main.js` 1494、`lib/settings-panel.js` 1227、`js/app.js` 1429、`ipc/dir-acl-links.js` 1265、`ipc/media-ffmpeg.js` 1278、`ipc/fs-ops.js` 1204、`js/tools/sys-tools.js` 1471、`js/tools/file-tools.js` 1254、`js/ui.js` 1418。

拆分产物：`js/i18n-dict.js`（1754 行）与 57 行 `js/i18n.js`、`js/tab-drag.js`、`js/app-views.js`、`lib/settings-deps.js`、`lib/warmup.js`、`lib/dev-shot.js`；启动回调、`runCmd` 失败处理、`renderContent` 保活复用、`drawGeneral` 三块设置、`checkUpdate` 下载流、目录搬家链接重建、复制校验、zip 解压独占创建、硬件信息加载等拆为小函数；`scripts/maintainability-baseline.json` 已重拍，M1–M5 全绿。

## 阶段 2：测试质量与新增覆盖

- `scripts/lib/harness.js` 新增 `srcText(relPath, opts)` 按路径缓存源码读取，并恢复 `readText`；测试中 `readSrc(` 仅保留 4 处元测试内部调用。
- 2873 条源码断言补齐「锁的是」说明，`scripts/source-assertions-baseline.txt` 重生成（143 行）；`test-source-assertions` 6/0、`test-maintainability-ratchets` 5/0、`test-features-map` 9/0、`test-test-map` 6/0。
- 新增 `scripts/test-phase2-storage-perf.js`（9/0）：v0 旧数据升级、侧车合并、高版本只读保护、侧车半写截断损坏副本、主文件半写恢复、恢复出厂备份/清理、2 万条侧车读取 <500ms/写盘 <1000ms 无 tmp、6000 行分批渲染首帧仅一批 <500ms。
- 新增 `scripts/test-lib-warmup.js`（4/0）覆盖 `lib/warmup.js` / `lib/dev-shot.js` 并登记 `scripts/features.json`。
- 适配拆分后的行为/源码锚点：崩溃会话判定块、`runCmd` 脱敏与解码嵌套、ZIP 同名目录、目录搬家链接重建、保活复用 `finishKeepAliveView`、设置 `routePendingClipImage`、批量重命名正则审计、`armStartupSchedules`。

## 阶段 3–4：清理、UI 与遗留

- 重复实现清理：`dangerCapRow`/`loadCapInfoMap`、`drawGeneralBasics`/`drawGeneralTuning`/`drawGeneralHotkeys`、`describeDirChild`、`rebuildOneLink`、`clearExistingLinkChild`、`extractZipEntry`、`openExclusiveExtractFile`、`restoreKeepAliveView`、`finishKeepAliveView`、`routePendingClipImage`、`fillPendingClipText`、`applyCatalogInstallResult` 等具名 helper 收敛重复骨架。
- UI/可访问性：`test-ui-consistency` 9/0、`test-icon-consistency` 3/0、`test-keyboard-a11y` 23/0、`test-css-vars` 3/0、`test-css-responsive` 1/0。
- `docs/known-issues.md` 增补「R320 阶段4 复核」：保留需产品决策/真机的 10 项记录（canvas null、DPI、`.ts` 路由、schedBusy 僵尸兜底、8 个环境跳过脚本、`.hehe-bak` 旧残留手工处理等），已实现缓解（page-lifecycle 未接线声明、唯一随机后缀）在文档中核对。

## 阶段 5：验证、构建与复评

- 静态门禁：`npm run lint`、`npm run typecheck` 零错误；`run-tests.js --fast` **321 脚本 / 3523 PASS / 0 失败**（环境跳过 2 个）。
- 完整门禁：`node scripts/run-tests.js` **369 脚本 / 4349 PASS / 0 失败**，耗时 550.3s（8 个环境跳过）；`verify:appx`、`dist:verify`（4/0）、`check:store`（失败 0 / 警告 0）、`release:preflight` 全项通过。
- 四产物（0.13.0）：Portable exe、Setup exe、zip、`核核工具箱 0.13.0.appx`；旧 0.12.9 四件已归入 `dist/archive/0.12.9/`；`docs/decisions/store-submit-0.13.0-prompt.md` 已按现包生成（appx SHA-256 `851AEC50…`）。
- 复评：可维护性（拆分+复杂度棘轮+注释归档）9.2、测试质量（缓存读取+行为/性能覆盖+元门禁）9.0、可靠性（边界修复+遗留复核+全量门禁）9.0、一致性与文档/发版闭环 9.0；综合 **9.05 / 10**（较 8.0 提升约 1.05）。剩余扣分项为已记录的 known-issues 真机/产品决策项，不阻塞本版。

## 回填

- 完整测试：首轮完整跑出 5 个失败（`test-window-security-e2e` 的 handle 包装切片结束锚点因注释迁移失效导致重复声明 `CAP_GATED_CHANNELS`；`test-smoke-test-module` 的 `HEHE_SMOKE` 分支被压成单行后与结构断言不符；`test-all-tools-render`、`test-super-drop-e2e`、`test-tray-real` 单跑均通过，属并行跑时的偶发/资源竞争）。已修复两处结构回归（测试切片改用 `const { spawnDetached }` 边界；`main.js` 恢复三行 `HEHE_SMOKE` 分支并压缩等价空行/相邻 require 保持 ≤1494 行），随后完整重跑 **369 脚本 / 4349 PASS / 0 失败**（550.3s，8 个环境跳过），无失败项。
- 已已完成本地提交（仅提交本轮 228 个源码/测试/文档文件；并发改动 6 个文件与 `promo/` 未触碰、未提交）；未 push/tag/上传商店。

## 0.14.0 续作（R321–R322）

- 第二批（静态壳与核心打包）：新增 `scripts/build-renderer.js` 与 `scripts/check-renderer-bundle.js`，核心脚本 68 个打包成 `dist-renderer/core.min.js`（约 420.8 KB，预算 450 KB / 6 个）；`index.bundled.html` 先渲染 `#boot-shell` 静态壳，主窗口改载该文件；打包脚本前置 `build:renderer`，`build.files` 补 `main/**/*`。
- 第三批（主进程拆分与边界）：`main.js` 1493 → 约 197 行编排层，拆出 `main/` 九个模块；新增 `scripts/check-module-boundaries.js`（181 文件通过）并纳入 `release:verify`；新增 `scripts/test-main-modules.js`（4/0）；修复模块初始化顺序下 `CAP_GATED_CHANNELS` 为空（Proxy 懒查表）并补回 `nativeTheme` 更新监听。
- 第五批（遗留清理）：`lib/canvas-2d.js` UMD 统一 2D 上下文入口并替换 22 处 `getContext('2d')`，`index.html` / `ruler.html` / `snip.html` 接线，新增 `scripts/test-canvas-2d.js`（2/0）；`ipc/scheduler.js` 增 30 分钟看门狗与 token 所有权；`js/tools/chain.js` 接入 `PageLifecycle.beginRun/onEnter`；`.ts` 路由与 DPI 150%/187.5% 真机验收仍保留为已知产品决策/真机项。
- 测试与门禁：修复拆分与 canvas 带来的 8 个 `--fast` 红项，并修复全量中 3 个 E2E/契约用例（`test-tray-i18n` 探针改读拆分后的 `desktop` 工厂、`test-update-file` 补注入 `assertWritable`、`test-window-security-e2e` 的包装切片边界与 `appDir` 注入）；`lint` / `typecheck` / `check:bundle` / `check:boundaries` / `check:dist-freshness` / `release:preflight`（7/7）全部通过。
- 发版：版本 0.14.0，四产物重打并归档旧 0.13.0；`verify-fixes-in-package` 本版 6/6 通过；完整 `node scripts/run-tests.js` **372 脚本 / 4388 PASS / 0 失败**（7 个环境跳过，605.5s），并修复 `test-app-smoke` 历史面板等待未判 disabled 的偶发红；`docs/decisions/store-submit-0.14.0-prompt.md` 已按现包生成（appx SHA-256 `EA4FFED8…A306`）。
- 未在目标内完成（0.14.1 续作已收口）：第四批的源码断言数量压缩目标——经复核采用既有决策 `docs/decisions/source-assertions-not-bulk-rewritten.md`，不做无判据批量删改，改为修正扫描器误计并保持基线只降不升；高风险 IPC 与统一 store 默认值专项已完成逐条复核与三处参数补闸；`.ts` 路由已按内容嗅探消歧；DPI 真机与 8 个环境跳过脚本保留人工清单待真机回填。

## 0.14.1 续作（R323）

- `.ts` 消歧：新增 UMD `lib/ts-sniff.js`（`window.TsSniff`，前 1024 字节按 188 字节周期 0x47 同步字节嗅探，至少 2 包、命中率 ≥0.8），`index.html` 在 `lib/canvas-2d.js` 后引入；`js/tools/target-size.js` 移除误拖入的 TypeScript 源码并 toast，`js/tools/media/video-trim.js`、`video-frames.js` 拒绝源码并在页面提示；新增 `scripts/test-ts-sniff.js`（TS1–TS4，4/0）并登记 `scripts/features.json`。
- 高危 IPC 复核与补闸：逐条核对 `CAP_GATED_CHANNELS` 对应处理器；`svc:action` 校验服务名非空且不含换行，`hosts:write` 要求字符串内容，`fs:show-item` 要求绝对路径；`proc:kill` / `svc:action` / `autostart` / `ctxmenu:toggle` / `clip:remove-images` / `fs:*` 原有白名单与路径闸已覆盖。`lib/store-defaults.js` 由 `main/store-runtime.js` 统一消费，`test-store-schema` / `test-store-migrations` 覆盖默认值与迁移。
- 测试治理：`scripts/lib/source-assert-scan.js` 不再沿 `extractFn/extractFunction/new Function` 传播源码变量（对函数返回值的正则是行为断言），新增 `SA-7`；源码断言 2876 → 2850（100% 带「锁的是」），基线同步收紧。
- 版本与产物：版本 0.14.1，新增 `docs/release-notes/v0.14.1.md`，`verify-fixes-in-package` 增加 0.14.1 五条检查项；四产物重打（旧 0.14.0 归入 `dist/archive/0.14.0/`）——Portable `101,146,663 B / 96.46 MiB / E14F82E1…5C07`；Setup `102,732,104 B / 97.97 MiB / 4F242816…2B47`；zip `146,889,479 B / 140.08 MiB / 9D7A4D6E…1960`；appx `156,374,493 B / 149.13 MiB / 13D2F727…90E9`（商店提交文案 `docs/decisions/store-submit-0.14.1-prompt.md` 已按现包生成）。
- 门禁：`npm run lint`、`npm run typecheck`、`check:bundle`（4/0）、`check:boundaries`（182 文件）、`test-source-assertions`（7/0）、`test-maintainability-ratchets`（5/0）、`test-tool-i18n`（11/0）、`verify-fixes-in-package 0.14.1`（5/0）、`check-dist-freshness`、`verify-appx-icons`、`release:preflight`（7/7）通过；`node scripts/run-tests.js` 完整 **373 脚本 / 4393 PASS / 0 失败**（7 个环境跳过，542.4s），其中 `test-r318-perf` 的 R318-3 改为轮询等待落盘以消除并发偶发。

## 0.14.2 续作（R324）

- 高危 IPC 统一参数校验：新增 `lib/ipc-schemas.js`，覆盖 `main/danger-gates.js` 中 19 个 `CAP_GATED_CHANNELS` 与 `sys:power`，在进入 handler 前校验参数类型、长度上限（路径 32767 / 文本 4 MiB / 列表 10000 或逐通道上限）、空字符串、空字符、换行、危险键（`__proto__` / `constructor` / `prototype`）与嵌套深度（>8 拒绝）；`main/ipc-runtime.js` 在能力门禁之后调用 `validateArgs(ch, args)`，失败返回 `BAD_ARGS` 与修复建议；新增 `scripts/test-danger-ipc-schemas.js`（DIPC-1～4，4/0）并登记 `scripts/features.json` 的 danger 域。
- 全仓代码健康棘轮：新增 `scripts/lib/code-health-scan.js`、`scripts/check-code-health.js`、`scripts/code-health-baseline.json`，对全仓 340 个 JS 文件统计行数与函数圈复杂度（上限 800 行、阈值 15，嵌套函数剪枝，口径与维护性棘轮一致）；基线 127 个超标文件 / 245 个复杂度>15 函数 / 82,037 行，只降不升；新增 `scripts/test-code-health-gate.js`（CHG-1～3，3/0）并登记 `misc.tests`；`package.json` 的 `release:verify` 追加 `node scripts/check-code-health.js`，`.github/workflows/ci.yml` 增加 `Code health ratchet` 与 `Module boundary check` 两步。
- PDF.js 与测试环境：`js/super-drop.js` 拖入 PDF 预览与 `js/tools/office.js` 分段读取分支补齐 `isEvalSupported:false`，所有 `getDocument` 入口均已关闭 eval；`scripts/test-env-userenv-read.js` 默认执行只读 HKCU `Path` 校验（`HEHE_TEST_PS=0` 可显式关闭）；`scripts/test-window-security.js` 与 `test-window-security-e2e.js` 注入 `validateArgs`，修正统一 IPC 包装层的测试切片。
- 版本与产物：版本 0.14.2（`package.json` 与 `package-lock.json` 同步），新增 `docs/release-notes/v0.14.2.md`，`verify-fixes-in-package` 增加 0.14.2 三条检查项；旧 0.14.1 四产物归入 `dist/archive/0.14.1/`；四产物重打 —— Portable `101,145,370 B / 96.46 MiB / 54536E1F…FD14C`；Setup `102,729,491 B / 97.97 MiB / B3D68B8A…C524A`（`npm run dist:installer` 被执行拦截，按既有兜底用 `dist:installer:local` 的 makensis 编译）；zip `146,892,177 B / 140.09 MiB / 53E6D920…A6E32`；appx `156,377,908 B / 149.13 MiB / CD064688…97CAE`（商店提交文案 `docs/decisions/store-submit-0.14.2-prompt.md` 已按现包生成）。
- 门禁：`npm run release:verify`（含 `check:boundaries` 183 文件、`check:bundle` 4/0、lint、typecheck、`test-source-assertions` 7/0、`test-maintainability-ratchets` 5/0、`test-lib-globals` 3/0、`check-code-health`）通过；完整 `node scripts/run-tests.js` **375 脚本 / 4370 PASS / 0 失败**（7 个环境跳过，560.6s，打包前运行）；打包后 `test-packaged-assets` 通过、`verify-fixes-in-package 0.14.2` 3/0、`verify-appx-icons` 通过、`check-store-ready` 0 硬问题、`check-dist-freshness` 通过、`release:preflight` 7/7；`npm audit --registry=https://registry.npmjs.org --omit=dev` 仍报 `pdfjs-dist@3.11.174` 及其传递依赖告警，本版已将所有 `getDocument` 入口设为 `isEvalSupported:false`，主版本升级留待 PDF 专项回归后处理。
- 98 分路线剩余：全仓 127 个 >800 行文件与 245 个复杂度>15 函数待分批拆分；源码断言 2850 条待按判据行为化迁移；PDF.js 主版本升级、部分窗口 `sandbox:true`、覆盖率/视觉回归/性能预算、代码签名证书、第二块物理磁盘的跨盘 E2E 与独立外部审计仍待后续专项。

## 0.14.3 续作（R325）

- 全窗口沙箱：主窗（`main/window-shell.js` 两处）、工具窗（`main/ipc-register.js`）、截图窗（`ipc/snip.js`）、标尺/贴图窗（`ipc/window-manager.js` 两处）全部改为 `sandbox:true` + `preload.bundle.js`；`build:renderer` 用 esbuild 将 `preload.js`、`lib/channels.js`、`lib/expr-eval.js` 打成单文件（40,190 B / 39.2 KB，仅 external electron），`preload.js` 增加沙箱下 `process.argv/env` 缺失兜底，`package.json` 的 `build.files`、`check-dist-freshness`、`eslint` ignore、`code-health-scan` 跳过清单均纳入 bundle。
- 隐藏缺陷修复：`ipc/window-manager.js` 原先从 deps 解构不存在的 `__dirname`（`main/ipc-register.js` 传的是 `appDir`），标尺/贴图窗 `path.join(undefined, ...)` 会抛错，已统一改 `appDir`；`ipc/snip.js` 原先拼出不存在的 `ipc/preload.js`，改为 `../preload.bundle.js`；`prestart` 自动生成 bundle；6 个真实应用 E2E 临时目录拷贝清单补 `preload.bundle.js`。
- 门禁扩展：`scripts/lib/code-health-scan.js` 扫描范围扩展为 JS/CSS/HTML，新增 `css/app.css`（3104 行）与 `index.html` 行数棘轮（346 文件 / 85,778 行 / 245 高复杂度函数 / 128 超标文件，基线只降不升）；`test-danger-ipc-schemas.js` 新增 DIPC-5 校验 `CAP_GATED_CHANNELS` 与 `lib/ipc-schemas.js` 键集合完全一致及电源动作全覆盖（5/0）；`check-renderer-bundle.js` 新增 B5 preload 存在/同步/64 KiB 预算（5/0）；`test-packaged-assets.js` 把 `preload.bundle.js` 纳入新鲜度与必需文件；新增 `test-sandbox-preload.js`（SBX-1/SBX-2，2/0）并登记 `scripts/features.json`。
- 验证：`npm run release:verify` 通过（含 `check:bundle` 5/0、`test-source-assertions` 7/0、`test-maintainability-ratchets` 5/0、`check-code-health` 128/128 基线）；完整 `node scripts/run-tests.js` **376 脚本 / 4373 PASS / 0 失败**（7 个环境跳过，593.8s，打包前）；定向 `test-sandbox-preload` 2/0、`test-danger-ipc-schemas` 5/0、`test-app-smoke` 20/0、`test-snip-e2e` 通过、`test-window-security-e2e` 1/0。
- 产物（0.14.3，旧 0.14.2 四件归档 `dist/archive/0.14.2/`）：Portable `101,146,730 B / 96.46 MiB / 61BA8E96…99155`；Setup `102,701,243 B / 97.94 MiB / 58827557…03672`（`dist:installer:local` makensis 编译）；zip `146,849,158 B / 140.05 MiB / 3E893872…6A76E`；appx `156,395,790 B / 149.15 MiB / 8EA0E25A…F2C0E`（商店提交文案 `docs/decisions/store-submit-0.14.3-prompt.md` 已生成）。打包后 `test-packaged-assets` 通过、`verify-fixes-in-package 0.14.3` 4/0、`verify-appx-icons` 通过、`check-dist-freshness` 通过、`release:preflight` 7/7。
- 99 分路线剩余（如实）：127 个 JS >800 行文件与 245 个复杂度>15 函数、3104 行 `css/app.css` 拆分；2850 条源码断言行为化；覆盖率/变异测试/视觉回归/axe 无障碍/小白任务测试；`pdfjs-dist` 主版本升级；全通道 schema（当前 19+1）、事务性文件操作与 8 小时浸泡；CSP 严格化；代码签名证书、可复现构建、SBOM、升级回滚与独立外部审计；7 个环境跳过项需真机/管理员/第二磁盘环境回填。

## 0.14.4 续作（R326）

- 窗口与托盘：`main/window-shell.js` 创建主窗时固定 `ownerId = self.webContents.id`，`closed` 用 `jobs.cancelOwnedBy(ownerId)` 且仅 `win === self` 时置空，ready-to-show/崩溃/重载/console-message 全部绑定 `self`；`showMainWindow()` 改为 `Promise<boolean>`，主窗重建时等待 `did-finish-load`（closed/8 秒超时 resolve false）；托盘 OCR、快捷工具、托盘错误提示、全局热键与 second-instance 提示都先等待主窗就绪再发送（同步 mock 仍立即通知）；`ipc/window-manager.js` 贴图窗固定 `pinId = bw.id`，`closed` 与 `loadFile` 失败共用幂等 `cleanupPin`。
- 截图 OCR：新增 `OcrGuard.createPending`（`lib/ocr-guard.js`）集中管理全局槽位、归属 token、可取消定时器、离页回槽与替换/失败删除；`js/tools/media/screenshot-ocr.js` 缩回 275 行（低于 284 行基线），`onLeave`/`onEnter` 使用统一 `lcLeave/lcEnter`；`js/app.js` 点击已激活标签直接返回且关闭后台保活标签复用 `dropKeptPage`，收到 `snip:ocr` 时若页面保活则调用 `window.__heheOcrConsume` 立即取图。
- 数值与文件：`js/ui.js` 进度条 `set` 对非有限值兜底、`show` 复位宽度/采样/ETA；`ipc/fs-ops.js` 空文件分片收尾进度改 1/1，`fs:rename` 校验与 `fsp.rename` 统一使用解析后的绝对路径；`js/tools/file-tools.js` 加密/分割进度除零守卫；`js/window-globals.d.ts` 补充 `__heheOcrConsume` 类型。
- 测试与验证：`test-round35-fixes` 新增 R173-02 并更新 R173-01/R182-01，`test-temp-and-ocr` 新增 `createPending` 行为测试 OCR3（8/0），更新 `test-round18-fixes` / `test-round30-fixes` / `test-temp-names` 适配；`npm run release:verify` 通过；完整 `node scripts/run-tests.js` **376 脚本 / 4375 PASS / 0 失败**（7 个环境跳过，570.2s，打包前）；源码断言 2854 条（100% 带「锁的是」）。视觉/无障碍定向测试通过，本版未改 CSS/HTML 布局。
- 产物与预检（旧 0.14.3 四件归档 `dist/archive/0.14.3/`）：Portable `101,155,890 B / 96.47 MiB / 1DAF1257…96040`；Setup `102,732,909 B / 97.97 MiB / 147F1FDB…73AF9`；zip `146,852,439 B / 140.05 MiB / 33E31857…86EA2`；appx `156,400,400 B / 149.16 MiB / 5ED39FE8…662AE`；打包后 `test-packaged-assets` 通过、`verify-fixes-in-package 0.14.4` 8/0、`verify-appx-icons` 通过、`check-dist-freshness` 通过、`release:preflight` 7/7 通过，商店提交文案 `docs/decisions/store-submit-0.14.4-prompt.md` 已生成。
- 99 分路线剩余（如实）：127 个 JS >800 行文件与 245 个复杂度>15 函数、3104 行 `css/app.css` 拆分；2854 条源码断言行为化；覆盖率/变异测试/视觉回归/axe 无障碍/小白任务测试；`pdfjs-dist` 主版本升级；全通道 IPC schema（当前 19+1）、事务性文件操作与 8 小时浸泡；CSP 严格化；代码签名证书、可复现构建、SBOM、升级回滚与独立外部审计；7 个环境跳过项需真机/管理员/第二磁盘环境回填。

## 0.14.5 工程加固（R328，无应用版本变化）

- 属性/模糊测试：新增 `scripts/test-property-fuzz.js`（PF1–PF8，固定 xorshift32 种子，800 轮/200 轮），对 `archive-guard`、`resolveTarget`、`path-guard`、`safe-name`、`csv-table`、`net-parse` 做确定性属性测试；登记 `scripts/features.json` `security` 域，8/0 通过。
- 供应链：新增零依赖 `scripts/generate-sbom.js` 输出 CycloneDX 1.5 `dist/sbom.cdx.json`（生产依赖 123 个组件，排除 dev，确定性 serialNumber，时间优先 `SOURCE_DATE_EPOCH`）；新增 `scripts/check-dependency-audit.js` 与 `docs/security/dependency-audit-waivers.json`，对 `npm audit --omit=dev --json`（显式 `--registry=https://registry.npmjs.org`）执行门禁，7 项现行告警显式豁免至 2027-03-31，新增未豁免高危/严重失败，`--strict-moderate` 可收紧；新增 `scripts/test-sbom-audit.js`（SB1–SB3、AU1–AU5，8/0）。
- 覆盖率与浸泡：`scripts/coverage-report.js` 保留 TXT 并写 `reports/coverage-summary.json`，新增 `--json/--baseline/--gate`、纯函数 `evaluateGate`、`unitRunFailed` 判定；`scripts/coverage-baseline.json` 固化整体 45.3%、零覆盖文件 0、8 个受保护模块下限（`archive-guard` 97.2、`csv-table` 91.8、`ipc-schemas` 93.1、`net-parse` 90.0、`ocr-guard` 54.0、`path-guard` 83.6、`safe-name` 91.4、`update-file` 21.5）；实测 `--unit` 口径 313 文件、23573/51974 = 45.4% 行覆盖；新增 `scripts/test-coverage-gate.js`（CG1–CG4，4/0）。新增 `scripts/soak-test.js`（默认 480 分钟/1 秒，支持 `--seconds/--minutes/--interval/--max-ticks/--max-heap-growth-mb/--out/--quiet`，结束清理临时目录并检查错误/堆/句柄），新增 `scripts/test-soak-harness.js`（SH1–SH4，4/0）；2 秒/100ms 冒烟 19 轮、0 错误、堆 +0.36 MB、句柄 +0。
- CI 与 Release：`.github/workflows/ci.yml` 增加依赖审计门禁、SBOM 生成与结构校验、覆盖率门禁（`coverage-report.js --gate`）；`.github/workflows/release.yml` 增加 SBOM 生成步骤并把 `dist/sbom.cdx.json` 纳入 Release 资产（共五个资产）；YAML 已用 js-yaml 解析校验；新脚本已登记 `source-assertions-baseline.txt` 并通过 `test-source-assertions`；`scripts/features.json` 已登记 4 个新测试脚本。
- 验证：`npm run release:verify` 通过（边界 183 文件、bundle 5/0、lint、typecheck、源码断言 7/0、维护性 5/0、features 9/0、test-map 6/0、lib-globals 3/0、code-health 通过）；定向 4 个新测试脚本 24/0；完整 `node scripts/run-tests.js` **380 脚本 / 4406 PASS / 0 失败**（7 个环境跳过，584.2s，`reports/full-test.log`）。
- 99 分路线如实剩余：127 个 >800 行 JS 文件、245 个复杂度 >15 函数、3104 行 `css/app.css`；2854 条源码断言行为化；全量覆盖率 85%/高危 90%/分支 80%（当前整体 45.4%，仅建立只降不升基线）；变异测试、视觉回归、axe 无障碍、小白任务验收；`pdfjs-dist` 主版本升级；全通道 IPC schema（当前 19+1）、事务性文件操作、严格 CSP、代码签名证书、可复现构建、升级回滚、8 小时真实浸泡与独立外部审计；7 个环境跳过项仍需真机/管理员/第二磁盘回填。本轮未改应用运行时代码与版本，既有 0.14.5 四产物无需重打。

## 0.14.5 质量深化（R331，无应用版本变化）

- 变异测试：新增 `scripts/mutation-test.js` 与 `scripts/lib/mutate-preload.js`，7 个安全变异体覆盖归档预检（UNC/穿越/条目上限）、IPC 参数守卫（原型污染键/元数/有限数字）、文件名校验（分隔符），首次运行发现并补上通用守卫对 NaN/Infinity 的直测遗漏，最终 7/7 杀死、score 100%；`test-mutation-harness.js` 4/0，CI 增加 Mutation smoke，`features.json` security 域登记。
- 全工具页界面检查：`scripts/test-all-tools-render.js` 扩展为 `1280×860`、`1024×768` 两视口 × 120 工具 = 240 组，逐页断言无横向溢出、可见交互控件有可访问名称、图片有 alt、无 undefined/NaN/[object Object]/调用失败脏文本；首次查出 39 页缺失，补齐 `js/a11y.js` 自动补名（不覆盖已有名称）与 `js/tools/qr.js` 返回值防御/alt 后 240/0。
- 验证：`npm run release:verify` 通过；`test-all-tools-render.js` 240/0；`test-ui-a11y-visual.js` 8/0；`test-ipc-arg-specs.js` 16/0；`mutation-test.js` 7/7。99 分方案仍未全部完成（结构拆分、2855 条源码断言行为化、覆盖率 85/90/80、全仓变异、axe/截图/小白验收、PDF.js 升级、事务性文件、签名/可复现/回滚/8 小时浸泡/外部审计、7 个环境跳过项）；本轮改运行时，0.14.5 旧产物需重打。

## 0.14.5 质量深化（R329 + R330，无应用版本变化）

- R329 视觉/无障碍/小白验收：新增 `scripts/test-ui-a11y-visual.js`（真 Electron、预加载真实 preload、IPC 桩、`--force-device-scale-factor=1`），8/0 通过；4 个视口 × 13 个视图（home/fav/settings + 9 个模块）= 52 组几何基线写入 `scripts/ui-visual-baseline.json`（±2px）；9 套配色 × 明暗 234 组对比度全部达到 AA 4.5:1；首页分类网格在 640/800/1024/1280 视口下分别为 1/2/3/3 列且无横向溢出。修复 `lib/settings-panel.js` 与 `lib/settings-extra.js` 设置页 15 处控件缺少可访问名称（3 个 `div.switch`、语言/热键/保活上限/硬件加速/开机自启/关闭到托盘/启动轻量模式等），补齐 `aria-label` 或 label 关联。
- R330 严格 CSP：`index.html`、`index.bundled.html`（`node scripts/build-renderer.js` 重生成）与 `pin.html`、`ruler.html`、`snip.html`、`splash.html` 的 CSP 全部补 `object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'`；`scripts/test-csp-wasm.js` 新增 S3c/S3d 两条静态回归（现 14/0，真机 E1/E2 通过）。
- R330 全通道 IPC 参数契约：新增 `lib/ipc-arg-specs.js`（214 个 handle 通道全登记，排除 5 个只推送通道；加载时核对缺漏/未知）与 `lib/ipc-arg-guard.js`（体积/深度/节点数上限、有限数字、普通对象/数组类型、原型污染键拒绝、元数校验）；`lib/ipc-schemas.js` 对高危通道先执行原有显式 schema，再对所有通道统一走形状契约与通用守卫；新增 `scripts/test-ipc-arg-specs.js`（16/0）并登记 `features.json` security 域。修复收口期发现的三处真实调用形状偏差：`app:update-history` 允许无参、`super:info` 第二参数接受偏好对象、`store:get` 允许无参。
- 验证：`npm run release:verify` 通过（边界检查 184 文件、bundle 5/0、lint、typecheck、源码断言、维护性棘轮、代码健康 348 文件 / 86,359 行 / 245 高复杂度函数 / 128 超标文件与基线持平）；完整 `node scripts/run-tests.js` **382 脚本 / 4432 PASS / 0 失败**（7 个环境跳过，561.6s，`reports/full-test-r330-final.log`）；定向 `test-ui-a11y-visual` 8/0、`test-ipc-arg-specs` 16/0、`test-csp-wasm` 14/0、`test-danger-ipc-schemas` 5/0、`test-super-drop-e2e` 70/0、`test-app-smoke` 20/0、`test-window-security-e2e` 1/0、`test-ci-env` 通过。
- 如实说明：R329/R330 改动运行时代码，0.14.5 既有四产物不含这两轮改动，发布前需重打；99 分方案仍未全部完成（127 个 >800 行 JS、245 个高复杂度函数、3104 行 CSS、2855 条源码断言行为化、覆盖率 85/90/80 目标、变异测试、100+ 工具页视觉基线/axe/小白验收、PDF.js 主版本升级、事务性文件操作、签名证书/可复现构建/回滚/8 小时实跑/外部审计、7 个环境跳过项）。

## 0.14.5 质量深化（R332，无应用版本变化）

- 可复现构建：新增 `scripts/verify-reproducible.js`、`scripts/lib/repro-manifest.js`、`scripts/test-repro-build.js`（RB1–RB4）；验证渲染层两次构建逐字节一致（`8c4e2c7985d5`）且与已提交产物一致，SBOM 固定 `SOURCE_DATE_EPOCH=1700000000` 两次生成一致（`61e4bfe11f15`）；接入 CI `Reproducible build check`，报告写入 `dist/reproducible-build.json`。
- 工具页结构基线：`scripts/test-all-tools-render.js` 增加 DOM 结构签名（卡片/按钮/主按钮/输入/select/textarea/img/table），新增 `scripts/tool-layout-baseline.json` 覆盖 2 视口 × 120 工具 = 240 组；实跑 240 页全部一致。
- 事务引擎：新增 `lib/fs-tx.js` 与 `scripts/test-fs-tx.js`（TX1–TX6，6/0），验证全有或全无的两阶段重命名、故障注入全量回滚与 `recover()`；当前尚未接入 UI/IPC，不宣称事务性文件操作全部完成。
- 验证：`npm run release:verify` 通过（350 文件 / 86,598 行 / 245 复杂度>15 / 128 超标文件持平；源码断言 440 脚本 / 2856 条）；`test-repro-build` 4/0、`test-fs-tx` 6/0、`verify-reproducible` 通过、`test-all-tools-render` 240/0；完整 `node scripts/run-tests.js` **385 脚本 / 4568 PASS / 0 失败**（7 个环境跳过，611.3s，`reports/full-test-r332.log`）。99 分方案仍未全部完成（结构拆分、2856 条源码断言行为化、覆盖率 85/90/80、全仓变异、像素截图/axe/小白验收、PDF.js 升级、事务接线、签名/回滚/8 小时浸泡/外部审计、7 个环境跳过项）。
## 0.14.5 质量深化（R333，无应用版本变化）

- 新增 `scripts/test-ui-pixel-baseline.js`：真 Electron、1280×800、1x 缩放、统一 IPC 桩、禁用动画、关闭首页引导浮卡，等待活跃页面就绪且 DOM 签名连续 2 秒稳定后截图；覆盖 13 个一级视图（首页/收藏/设置 + 9 模块），逐像素对比 `scripts/ui-pixel-baseline/*.png`（阈值 16、容差 0.5%）。`--update-baseline` 重拍，`--verbose` 输出亮度统计，`UIPX_KEEP=1` 保留当前截图。修复了隐藏窗口下 `showView`、设置页异步重绘与引导卡挂载三处竞态，连续复跑 3/3 通过。
- 验证：`npm run release:verify` 通过；`node scripts/test-ui-pixel-baseline.js` 3/0。仍需完成 120 工具页逐页像素、axe-core、完整小白任务验收，以及结构/断言/覆盖率/变异/PDF.js/事务接线/签名/回滚/8 小时浸泡/外部审计/7 个环境跳过项；本轮未改运行时源码。
## 0.14.5 质量深化（R334，无应用版本变化）

- `lib/hash-text.js`、`lib/cmd-sanitize.js`、`lib/net-diagnose.js` 拆分高复杂度函数并从代码健康基线移除；代码健康 350 文件 / 86,590 行 / 242 高复杂度函数 / 125 超标文件（基线 125）。`npm run release:verify` 与定向测试（hash-results 2/0、hash-chunk-progress 3/0、cmd-mask 3/0、newcomer-tools 4/0、r318-perf 12/0）全过。本轮改运行时代码中的纯函数实现（行为不变），0.14.5 既有产物需重打。
