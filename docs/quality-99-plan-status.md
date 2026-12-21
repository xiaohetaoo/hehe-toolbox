# 综合质量 99 分方案落地状态（2026-12-21，R328）

> 依据：上一轮给出的 99 分完整方案。本文件只记录事实，防止“做了一部分却被当成全部完成”。
> 本轮无应用版本变化（应用仍为 0.14.5），只新增工程门禁、测试与 CI/Release 接线。

## 本轮已完成并验证

- 确定性属性/模糊测试：`scripts/test-property-fuzz.js`（PF1–PF8，固定 xorshift32 种子，覆盖 `archive-guard`、`path-guard`、`safe-name`、`csv-table`、`net-parse`），已登记 `scripts/features.json` 的 `security` 域。
- 供应链：`scripts/generate-sbom.js` 生成 CycloneDX 1.5 `dist/sbom.cdx.json`（生产依赖 123 个组件，排除 dev，序列号与时间戳可复现）；`scripts/check-dependency-audit.js` + `docs/security/dependency-audit-waivers.json` 对 `npm audit --omit=dev` 做门禁，现行 7 项告警显式豁免至 2027-03-31，新增未豁免高危/严重失败；`scripts/test-sbom-audit.js`（SB1–SB3、AU1–AU5）。
- 覆盖率：`scripts/coverage-report.js` 新增 JSON 摘要、`--json` / `--baseline` / `--gate`、纯函数 `evaluateGate` 与 `unitRunFailed` 判定；`scripts/coverage-baseline.json` 固化只降不升阈值。当前口径：`scripts/run-tests.js --unit` 的 Node 可执行源码 313 个文件，行覆盖 23573/51974 = 45.4%，零覆盖文件 0；受保护模块基线已写入（`archive-guard` 97.2、`csv-table` 91.8、`ipc-schemas` 93.1、`net-parse` 90.0、`ocr-guard` 54.0、`path-guard` 83.6、`safe-name` 91.4、`update-file` 21.5）。注意：整体 85%、高危 90%、分支 80% 的目标尚未达到，本基线只防回退。
- 浸泡框架：`scripts/soak-test.js` 默认 8 小时 / 1 秒间隔，支持 `--seconds/--minutes/--interval/--max-ticks/--max-heap-growth-mb/--out/--quiet`，结束清理临时目录并检查错误数、堆增长与活动句柄增长；2 秒 / 100 ms 冒烟 19 轮、0 错误、堆 +0.36 MB、句柄 +0。8 小时真实浸泡尚未在本轮实际跑满。
- 门禁测试：`scripts/test-coverage-gate.js`（CG1–CG4）、`scripts/test-soak-harness.js`（SH1–SH4）、`scripts/test-property-fuzz.js`（8 条）、`scripts/test-sbom-audit.js`（8 条），全部登记 `features.json` 并在 `source-assertions-baseline.txt` 登记新增脚本的裸读文件理由。
- CI/Release：`.github/workflows/ci.yml` 增加依赖审计门禁、SBOM 生成与结构校验、覆盖率门禁；`.github/workflows/release.yml` 生成 SBOM 并加入 Release 资产（第五个资产）。
- 本轮未改应用运行时代码与 `package.json` 的版本/依赖，既有 0.14.5 四产物无需重打。

## 尚未完成（如实保留）

- 结构/复杂度：127 个 >800 行 JS 文件、245 个复杂度 >15 函数、3104 行 `css/app.css` 尚未批量拆分清理。
- 测试质量：2854 条源码断言尚未按判据行为化迁移；变异测试未落地。
- 可靠性与安全：全通道 IPC schema（当前仅 19+1 个高危通道）、事务性文件操作、严格 CSP、`pdfjs-dist` 主版本升级（当前 3.11.174，升级需跨主版本回归）、代码签名证书、可复现构建、升级回滚、独立外部审计均未完成。
- 体验验证：视觉回归基线、axe 无障碍审计、小白任务式验收未完成；PERF 预算尚未强制化。
- 环境缺口：7 个环境跳过测试仍需真机、管理员权限、第二块物理磁盘等环境回填；完整 `run-tests` 中依赖外部条件的项目无法在本机全部转为必过。

## 复核命令

```bash
npm run release:verify
node scripts/test-property-fuzz.js
node scripts/test-sbom-audit.js
node scripts/test-coverage-gate.js
node scripts/test-soak-harness.js
node scripts/generate-sbom.js
node scripts/check-dependency-audit.js
node scripts/coverage-report.js --gate
node scripts/soak-test.js --seconds 5 --interval 100 --quiet
```