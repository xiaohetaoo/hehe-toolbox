# 综合质量 99 分方案落地状态（2026-12-21，R330）

> 依据：上一轮给出的 99 分完整方案。本文件只记录事实，防止“做了一部分却被当成全部完成”。
> R328–R330 均无应用版本变化（应用仍为 0.14.5）。R329/R330 改动了运行时代码（设置页无障碍标签、CSP、IPC 参数校验），因此 0.14.5 既有四产物**不包含**这两轮改动，正式发布前需要重打或升版重打。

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

## 尚未完成（如实保留）

- 结构/复杂度：127 个 >800 行 JS 文件、245 个复杂度 >15 函数、3104 行 `css/app.css` 尚未批量拆分清理。
- 测试质量：源码匹配断言现有 **2855 条**（R330 为 CSP 新增 1 条配置断言，较 R328 的 2854 条 +1），距 ≤300 目标仍差 2555 条；变异测试尚未落地。
- 覆盖率目标：全量 85% / 高危 90% / 分支 80% 未达到（当前仅建立 45.4% 只降不升基线与 8 个受保护模块下限）；本轮新增文件尚未纳入覆盖率基线重算。
- 体验验证：视觉基线只覆盖主壳/9 模块/设置（52 组），不含 100+ 工具页的逐页几何与像素截图对比；未引入 axe-core，无障碍用自研探针检查名称/alt/对比度；未做完整任务式小白验收；PERF 预算尚未强制化。
- 安全/可靠性：事务性文件操作未完成；`pdfjs-dist` 仍为 `3.11.174`（主版本升级需重写三处渲染层加载与 worker 加载，并做跨主版本回归）；其余辅窗之外的 CSP 已严格化，但无硬性指标监控。
- 发布闭环：代码签名证书、可复现构建验证、升级回滚实机演练、8 小时真实浸泡、独立外部审计均未完成。
- 环境缺口：7 个环境跳过测试（第二磁盘、8.3 短名、打包资产 0.14.5 旧产物、ACL、aux-csp 实时部分、Restart Manager、DPI 真机序列）仍需真机/管理员/第二磁盘回填；其中 `test-packaged-assets` 需重打 0.14.5 之后的新产物才能验证最新源码。

## 复核命令

```bash
npm run release:verify
node scripts/test-ipc-arg-specs.js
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