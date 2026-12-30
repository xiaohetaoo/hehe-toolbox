# 维护性护栏

这些护栏不是“建议”，是 `npm test` / `release:verify` 会跑的检查。只允许指标变好，变差会红。
（以下基线数值为 2026-12-30 R494 实测；以 `scripts/*-baseline*.json` 为准。）

## 1. 测试断言：少测源码文本，多测行为

- 现状基线：`scripts/maintainability-baseline.json` 的 `sourceAssertions` 记录测试脚本里 `readSrc(` 的出现次数，当前 **4**（已从早期 756 大幅收债，仅剩豁免登记的极少数）。
- 新增测试不要再拿正则去匹配源码；纯逻辑抽到 `src-node/lib/` 直接 `require`，UI 行为用 Electron 冒烟或 DOM 探针。
- 已有断言按域逐步迁移；迁移一条就重拍一次基线，数字必须下降。
- 同理 `cjkSourceAssertions`（当前 **404**）统计「源码断言的匹配串里含中文文案」的条数（M5，只减不增）。状态行改写已改用 `js/status.js` 的语义状态（`S.set(status, 'left', …)`），断言只锁状态实参，不再锁文案原文。

## 2. 源码健康与巨型文件棘轮

主口径已切到 **TypeScript / 手写源码的有效代码行**（剥注释、去空行；见 `docs/decisions/maintainability-metrics-2026-12-29.md`）。`scripts/code-health-baseline.json` 记录 7 个 700 行以上或超标源码文件，默认纯逻辑/渲染模块上限 800 行，`src-node/ipc/*` 装配入口 1600 行，`src-renderer/app.ts` 1500 行，`src-renderer/i18n-dict.ts` 纯词典豁免；当前 0 个超标文件、0 个复杂度 >15 函数。

`scripts/maintainability-baseline.json` 的 `giantFiles` 跟踪 13 个最长/高风险 TS 源文件的有效代码行（`src-renderer/app.ts` 1152、`src-renderer/tools/file-tools.ts` 751、`src-renderer/tools/sys-tools.ts` 714、`src-renderer/tools/sys-extra.ts` 704、`src-renderer/tools/office.ts` 698、`src-node/lib/settings-deps.ts` 598、`src-node/ipc/env-manager.ts` 592、`src-renderer/super-drop.ts` 589、`src-node/ipc/media-ffmpeg.ts` 581、`src-node/lib/settings-panel.ts` 574、`src-renderer/ui-files.ts` 551、`src-renderer/auxwin/snip-2.ts` 502、`src-node/main.ts` 317）。只许通过拆分下降，不允许继续长胖。

> 2026-12-30 R494：`src-renderer/super-drop.ts` 的纯状态/文案辅助抽到 `src-node/lib/super-drop-state.ts`（UMD 全局 `SuperDropState`，排在 dropOps 懒加载组的 super-drop 之前），`super-drop.ts` 有效行 749→589；新增 `test-drop-open.js`（9 条）、`test-clip-actions.js`（9 条）、`test-media-shared.js`（8 条）行为回归、`scripts/bench-stress.js`（`npm run bench:stress`）及 `test-super-drop` SD22/SD23（含风险类型表原型键防护）；并把新增与 9 个既有 vm 测试的脚本路径改为绝对路径以让 V8 覆盖率正确计入行为测试（整体行覆盖 70.0%、分支 53.7%）。

> 2026-12-30 R493：`ipc/media-ffmpeg.ts`、`ipc/env-manager.ts`、`lib/settings-panel.ts`、`lib/settings-deps.ts` 的类型契约移到同目录 `.d.ts` 声明文件，`settings-deps` 的 5 个纯函数拆到 `lib/settings-deps-helpers.ts`（UMD 全局名 `SettingsDepsHelpers`，加入设置懒加载组）；维护性基线收紧为 598/592/581/574 行，`src-node/main.ts` 因启动装配重构降到 317 行（`src-node/main/startup-defer.ts` 负责延迟装配与首页可交互门闩）。

> 2026-12-30 R492：`src-node/ipc/media-ffmpeg.ts` 的转码参数组装拆到 `src-node/ipc/media-convert-args.ts`（753→702 行）；`src-renderer/app.ts` 的剪贴板待处理交接（`fillPendingClipText` / `routePendingClipImage` / `consumePendingClip`）并入 `src-renderer/app-views.ts`（1191→1152 行）。

> 2026-12-29 R489：`lib/settings-panel.js` 的更新历史弹窗拆到 `lib/settings-panel-history.js`，`lib/settings-deps.js` 的格式卡整理与备选软件行拆到 `lib/settings-deps-apps.js`；`intent-ui`、`app-library`、`sys-extra`、`target-size`、`settings-extra`、`settings-panel` 六个复杂度超标函数等价抽出辅助函数。编译产物（`js/*.js` 等）另由 `scripts/check-code-health.js` 的运行时第二道门禁检查：默认上限 1200 行、`ipc/*` 1600 行、`js/app.js` 1900 行、`js/i18n-dict.js` 豁免，编译 JS 内复杂度 >15 也直接失败。旧口径按编译 JS 行数统计，`js/tools/file-tools.js` 的 1062 行等数字主要来自 TS 编译展开；现主口径下这些文件源码有效行均低于 800。

拆分优先级沿用已经验证过的路径：先做纯函数/数据表，再做 `ipc/*` 的 AST 切分，最后才动页面状态机。每拆一次都要有对应的 `test-*` 守卫。

## 3. 类型检查（TS 全链路）

- `npm run typecheck` 仍只检查 `lib/`、`ipc/`、`scripts/lib/`（`jsconfig.json`），保持零错误。
- `npm run typecheck:ts` 分别检查 `tsconfig.node.json` 与 `tsconfig.renderer.json`，覆盖 `src-node/` 与 `src-renderer/` 全部 TS 源；`check:ts-build` 校验编译产物与源码一致（当前 227 个 Node 模块 + 167 个渲染层模块）；`check:ts-hygiene` 要求 0 个 any / 豁免（当前 400 个 TS 文件、89 条 UMD）。
- `npm run typecheck:app` 用 `jsconfig.app.json` 检查编译后的 `main.js`、`preload.js`、`js/**/*.js`，当前存量错误基线 **0** 条（`scripts/app-type-baseline.json`）；`check:js-legacy` 基线为 0 个手写运行时 JS 文件 / 0 行。

## 4. i18n 棘轮

`scripts/maintainability-baseline.json` 的 `unI18nTools` 记录未标 `i18n: true` 的工具页数量，当前 **0**。新页面必须标；迁移一个就重拍一次，数字只能减少。

## 5. 偶发测试

`scripts/run-tests.js` 默认并行（`--jobs N`，默认 `min(4, cpus-1)`，`--jobs 1` 串行），每个子进程分配独立 `TEMP`/`TMP`，输出仍按固定列表顺序打印，避免并行输出交错；只对 `test-download-entity.js` 做一次重试，且第二次仍失败按失败上报；不要扩大成“所有测试都重试”，那会把真实回归也掩盖掉。其余环境跳过项见 `docs/manual-verification.md`。

## 6. 记录分层

新审查记录放 `docs/reviews/round-XX.md`；未修项进 `docs/known-issues.md`；人工点验进 `docs/manual-verification.md`。历史长文（第 2 轮至第 45 轮）已归档到 `docs/archive/reviews/` 并保留逐篇索引与 `docs/README.md` 链接，不再追加。

## 7. 打包体积与懒加载守卫

`package.json` 的 `build.files` 只排除运行时不会加载的重复构建产物、开发文件与已排除 `canvas` 的传递依赖（不删功能入口与格式支持）；`scripts/test-packaged-assets.js` 在解包目录上校验裁剪文件不得回流、孤儿依赖目录不存在、`app.asar` 不超过 28 MiB（临时构建实测 27.02 MiB，旧包 30.74 MiB）。OCR 三种 LSTM wasm 变体、pdfjs cmaps/standard_fonts、OpenCC `umd/full.js`、pdf-lib、7zip 与 Electron 运行时均在保留清单中。

`src-renderer/vendor-loader.ts` 不再在窗口 `load` 后自动预取 OpenCC/jsQR，保留 `Vendor.prefetch` 显式接口与 `ensure` 按需加载；首次打开相关工具时再由 `ensure` 加载。
