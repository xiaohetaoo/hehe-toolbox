# 轻量化与维护性指标口径调整（2026-12-29）

## 背景

R470–R488 完成运行时与数据 JS 的 TypeScript 迁移后，`lib/`、`ipc/`、`js/` 下绝大多数 JS 已是 `src-node/`、`src-renderer/` 的编译产物。继续用编译后的 JS 行数做代码健康主口径会出现两类失真：其一，TS 编译会展开类型、导出与换行，源码 807 行可能生成 1062 行，巨型文件清单被生成排版放大；其二，注释与空行也计入行数，文档较完整的文件被误判。与此同时，只看源码会失去对生成产物膨胀的约束。

## 决定

1. **主口径切到 TypeScript / 手写源码的有效代码行**：`scripts/lib/code-health-scan.js` 扫描全部 `.ts` 源码与没有 TS 源的手写 JS/CSS/HTML；JS/TS 行数按剥注释、去空行后的有效代码行计；复杂度仍按 1 + 分支点、阈值 15，TypeScript 源先经 `typescript.transpileModule` 再做 AST 统计。`scripts/code-health-baseline.json` 与 `scripts/maintainability-baseline.json` 的 `giantFiles` 都按此口径重拍；维护性棘轮跟踪 13 个最长/高风险 TS 源文件，只许降不许升。
2. **编译产物保留第二道运行时门禁**：`scanRuntime()` 单独扫描由 TS 生成的 JS，按原始行数与复杂度检查。默认运行时上限 1200 行，`ipc/*` 1600 行，渲染入口 `js/app.js` 1900 行，`js/i18n-dict.js` 纯词典豁免；任一编译产物出现复杂度 >15 的函数直接失败。`node scripts/check-code-health.js` 同时输出主口径与运行时 Top 5。
3. **拆分设置页巨型模块**：`src-node/lib/settings-panel.ts` 把更新历史弹窗拆到 `settings-panel-history.ts`（UMD 全局 `SettingsPanelHistory`，懒加载组 `settings` 中先于 `settings-panel.js` 加载）；`src-node/lib/settings-deps.ts` 把固定软件/压缩包备选软件行与格式卡数据整理拆到 `settings-deps-apps.ts`（UMD 全局 `SettingsDepsApps`，先于 `settings-deps.js` 加载）。拆后两者源码有效行分别 618 与 783，复杂度保持 0 个超标。
4. **复杂度清零**：`intent-ui.ts`、`tools/app-library.ts`、`tools/sys-extra.ts`、`tools/target-size.ts`、`lib/settings-extra.ts`、`lib/settings-panel.ts` 的 6 个 >15 函数等价抽出辅助函数，全仓源码与编译产物均 0 个超标函数。
5. **打包瘦身不砍功能**：`package.json` 的 `build.files` 只排除运行时不会加载的重复构建产物、开发文件与已排除 `canvas` 的传递依赖；OCR 三种 LSTM wasm 变体、pdfjs-dist 资源、OpenCC `umd/full.js`、pdf-lib、7zip、Electron 运行时全部保留。`scripts/test-packaged-assets.js` 新增裁剪回流检查、孤儿依赖检查、`app.asar` ≤28 MiB 预算（实测 27.02 MiB，旧包 30.74 MiB）。
6. **首屏不自动预取重型可选库**：`src-renderer/vendor-loader.ts` 移除窗口 `load` 后自动预取 OpenCC（约 1.17 MB）与 jsQR（约 251 KB）的调用，保留 `Vendor.prefetch` 显式接口和 `ensure` 的缓存/并发合并；工具首次使用时按需加载。

## 后果与边界

- 有效代码行指标不再奖励删注释或压缩空行，也不把生成排版算成维护性负担；仍保留 800 行阈值与观察基线（700 行以上进入 `code-health-baseline.json`）。
- 运行时门禁只看编译 JS 的行数上限与复杂度；编译 JS 行数不作为「必须继续拆分」的阻断项，只防无量产级膨胀。
- 本次没有改动版本号、没有重建 `dist`、没有提交或推送；`promo/**` 既有未跟踪素材未触碰。
- 未做 Electron 端到端验证的打包裁剪项依赖 `test-packaged-assets` 的清单与静态检查；真实安装后首次打开各依赖功能的回归需在下次发版前人工抽查。