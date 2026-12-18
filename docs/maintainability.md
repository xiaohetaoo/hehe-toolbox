# 维护性护栏

这些护栏不是“建议”，是 `npm test` 会跑的测试。只允许指标变好，变差会红。

## 1. 测试断言：少测源码文本，多测行为

- 现状基线：`scripts/maintainability-baseline.json` 的 `sourceAssertions` 记录测试脚本里 `readSrc(` 的出现次数，当前 **756**。
- 新增测试不要再拿正则去匹配源码；纯逻辑抽到 `lib/` 直接 `require`，UI 行为用 Electron 冒烟或 DOM 探针。
- 已有断言按域逐步迁移；迁移一条就重拍一次基线，数字必须下降。
- 同理 `cjkSourceAssertions`（当前 **414**）统计「源码断言的匹配串里含中文文案」的条数（M5，只减不增）。状态行改写已改用 `js/status.js` 的语义状态（`S.set(status, 'left', …)`），断言只锁状态实参，不再锁文案原文。

## 2. 巨型文件棘轮

基线记录 8 个文件的行数上限：`main.js`、`js/app.js`、`ipc/dir-acl-links.js`、`ipc/media-ffmpeg.js`、`ipc/fs-ops.js`、`js/tools/sys-tools.js`、`js/tools/file-tools.js`、`js/ui.js`。只能通过拆分让数字下降，不能继续长胖。

> 2026-12-07 例外：`ipc/fs-ops.js` 1742→1754（FS.RENAME 同目录守卫），`js/tools/sys-tools.js` 1709→1717、`js/tools/file-tools.js` 1563→1585（四个目录/保存对话框的失败要可见，不能变成未处理拒绝）。这三处都是一次性安全/可用性修复；下一次触碰这些文件必须优先把新增行拆去 `lib/` 或独立页面模块，不能把上限继续往上推。

> 2026-12-11 R209：`js/app.js` 的卡片排序/拖拽接线拆到 `js/card-grid.js` 与 `lib/card-layout.js`，保活策略拆到 `lib/keepalive-policy.js`；`main.js` 的 store 读取/损坏恢复拆到 `lib/store-load.js`，主进程行数降到 **3747**。这三处都是“先拆再改”，不是用注释换行数。`store-load` 同时导出 `assertWritable`，只读态在 `store:set` 入口就拒绝，不再出现“界面改了、重启全丢”。

拆分优先级沿用已经验证过的路径：先做纯函数/数据表，再做 `ipc/*` 的 AST 切分，最后才动页面状态机。每拆一次都要有对应的 `test-*` 守卫。

## 3. 应用层类型检查（渐进）

- `npm run typecheck` 仍只检查 `lib/`、`ipc/`、`scripts/lib/`，保持零错误。
- `npm run typecheck:app` 用 `jsconfig.app.json` 检查 `main.js`、`preload.js`、`js/**/*.js`，当前存量错误基线 **2443** 条（`scripts/app-type-baseline.json`）。
- 新增错误会让测试红；修掉错误可以重拍基线，把水位降下来。目标不是一次清零，而是让每次改动不再增加。

## 4. i18n 棘轮

`scripts/maintainability-baseline.json` 的 `unI18nTools` 记录未标 `i18n: true` 的工具页数量，当前 **33**。新页面必须标；迁移一个就重拍一次，数字只能减少。

## 5. 偶发测试

`scripts/run-tests.js` 只对 `test-download-entity.js` 做一次重试，且第二次仍失败按失败上报；不要扩大成“所有测试都重试”，那会把真实回归也掩盖掉。其余环境跳过项见 `docs/manual-verification.md`。

## 6. 记录分层

新审查记录放 `docs/reviews/round-XX.md`；未修项进 `docs/known-issues.md`；人工点验进 `docs/manual-verification.md`。`docs/review-round35.md` 作为历史合并记录保留，不再追加。
