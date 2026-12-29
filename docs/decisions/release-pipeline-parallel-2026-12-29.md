# 发版流水线并行化与本地重门禁（2026-12-29，R488）

> 起因：v0.15.2 发版连续经历 3 次 CI 失败重跑，仅最后一次成功 CI 就耗时 27 分 04 秒、Release 又耗时 7 分 43 秒，还不算前三次重跑；用户反馈“发版怎么要这么久”。下面全部数字来自 GitHub Actions API 与本地实测，不是估计。

## 现象与实测

### 上轮成功的 CI（run 52487228494，commit 7f42dd7）

总耗时 **27 分 04 秒**（09:03:27–09:30:31 UTC），单 job 串行：

| 步骤 | 耗时 |
|---|---|
| checkout / setup-node / cache electron | 9s / 7s / 10s |
| npm ci | 58s |
| ensure-electron | 5s |
| Syntax check | 55s |
| Lint / Typecheck / audit / SBOM / code health / boundary / version / tool count | 10s / 6s / 2s / 0s / 2s / 0s / 1s / 1s |
| “Pure-function regression tests”（实际跑完整 `npm test` 457 脚本） | **700s** |
| Coverage gate（`coverage-report.js --gate` 重跑 411 个 unit） | **181s** |
| Mutation smoke（串行 1,209 个变异体） | **553s** |
| Reproducible / assertion guard / Smoke Electron | 1s / 0s / 6s |

### Release 工作流（run 52492385260）

总耗时 **7 分 43 秒**（09:35:09–09:42:52 UTC）：npm ci + ensure-electron 73s、Syntax 55s、Portable exe + zip 163s、NSIS 62s、appx + 校验 51s、upload appx 7s、Publish release 22s。Release 构建本身不算慢。

### 真正拖慢发版的是前 3 次 CI 失败后的全量重跑

| 失败 run | 根因 | 修复 commit | 浪费 |
|---|---|---|---|
| 52475438483 | `test-ui-display-matrix` 在 CI 小屏桌面下 DPI 固定物理宽度断言误报 | fe9bd7f | 一轮 20+ 分钟 |
| 52478199304 | TypeScript 编译展开后覆盖率口径变化：总覆盖 67.4% < 69.7%，`lib/ocr-guard.js` 95.6% < 96% | ac9c726 | 一轮 20+ 分钟 |
| 52483047312 | 变异体 G200 存活 | 7f42dd7 | 一轮 20+ 分钟 |

另：打 tag 时本机 DNS 临时无法解析 github.com，只能改用 `ssh://git@ssh.github.com:443/xiaohetaoo/hehe-toolbox.git` 才推送成功。

## 根因

1. **CI 单 job 串行**：700s + 181s + 553s 全排在一条绳上，任一失败全队重来，且每次失败都要重新等完整条流水线。
2. **本地门禁覆盖缺口**：`release:preflight` 只做静态与产物检查，不跑覆盖率门禁、全量变异和可复现构建；这 3 项只在 CI 暴露，导致同一发版反复推送试错。
3. **CI 与本地静态门禁不同步**：CI 只跑了 `lint` / `typecheck` 等子集，没跑 `release:verify` 里的 TS 类型/产物一致性、源码断言、维护性棘轮、功能域/测试地图、代码健康等；问题只能在本地 `release:verify` 看见。
4. **打 tag 全靠手工**：等 CI 绿、打 tag、推 tag（DNS 失败时无退路）、等 Release、检查非草稿，每一步都可漏。
5. **旧注释过期**：ci.yml 写 Electron 45/7 个变异体/93 个工具页，实际是 43.8.4/1,209/120，误导后续维护。

## 落地改动

### 1. `.github/workflows/ci.yml` 拆 5 个并行 job + concurrency

- `static`：语法检查 → **`npm run release:verify --silent`**（把本地全套静态门禁搬进 CI）→ 依赖审计 → SBOM → 版本格式 → 工具数（递归）→ Electron 冒烟。
- `tests`：完整 `npm test`（当前 458 脚本）+ 断言数守卫。
- `coverage`：`node scripts/coverage-report.js --gate`（V8 单测覆盖率）。
- `mutation`：`node scripts/mutation-test.js`（1,209 变异体）。
- `reproducible`：`node scripts/verify-reproducible.js`。
- 顶层 `concurrency: group: ci-${{ github.ref }}`、`cancel-in-progress: true`：同一 ref 新推送取消旧运行，不再让旧提交占 runner。
- 保留所有已有 workflow 合约（`ensure-electron.js`、electron cache 路径/键、`find lib ipc js scripts` 语法检查、`Get-ChildItem -Recurse` 工具数、`verify-reproducible.js`）。

预期墙钟由最慢的 `tests`（历史 700s + 安装约 70s）决定，约 13–15 分钟；**尚未在 GitHub Actions 实测**，下一次推送 main 触发 CI 后核对实际耗时并回填。

### 2. `scripts/release-gate.js`（`npm run release:gate`）

把 CI 独有的重门禁前置到本地：

- 阶段一并行：`release-preflight`（静态门禁 + 产物新鲜度 + 商店就绪 + 历史同步）、`coverage-report --gate`、`mutation-test`。
- 阶段二串行：`verify-reproducible.js`（它会重建 `dist-renderer`，因此不能与 preflight 的产物新鲜度检查并发）。
- 可选 `--with-tests` 在重门禁前串行跑完整 `npm test`；默认不并发跑 UI 像素基线，避免 CPU 争抢导致 0.5% 容差抖动误报。
- 支持 `--no-preflight`、`--help`；全部通过后清理覆盖率临时产物（`reports/coverage-*`、`.tmp-coverage-raw`），保持 `reports/` 仅留说明文件；有失败项时保留覆盖率日志并在终端打印失败用例行，方便定位。
- 并行门禁实测暴露并修复两处干扰：`coverage-report.js` 以前在本机跑 `--unit` 会包含 `test-ci-env.js`，进而起 14 个 Electron UI 测试（本地覆盖率因此比 CI 慢 2–3 倍，还会与 preflight 并发抢资源）；现固定传 `CI=1` 跳过它，本地与 CI 口径一致。`code-health-scan.js` 以前会把测试并发生成的 `.tmp-testrun-*` 仓库副本当成项目源码扫描并误报工具页超标；现跳过 `.tmp-*` 临时目录并补 CHG-4 回归测试。

### 3. `scripts/release-tag.js`（`npm run release:tag`）

一键收口手工步骤：

- 校验 `package.json` 与 `package-lock.json` 版本一致、工作区干净（只容忍未跟踪 `promo/`）、本地 tag 不存在或已指向 HEAD。
- 非演练时先跑 `release-preflight --docs-only`，并校验当前 HEAD 已推送到本地记录的上游分支（否则提示先 push，避免白等 CI 40 分钟）。
- 用 `gh run list --workflow ci.yml --commit <HEAD>` 轮询同一 commit 的 CI，只有 `success` 才继续；`failure` 或超时（默认 40 分钟）明确失败且不打 tag。
- 打 annotated tag 并推送到 `origin`；若失败且 origin 是 GitHub 仓库，自动回退 `ssh://git@ssh.github.com:443/<owner>/<repo>.git` 重试 3 次（针对本次 DNS 故障）。
- 轮询 `release.yml` 同 commit push 运行直到完成，再用 `gh release view` 校验非草稿、非预发布并输出 URL。
- 支持 `--dry-run` / `--no-wait-release` / `--wait-min N` / `--poll-sec N`。
- 纯逻辑（版本→tag、remote 解析含 443 回退、脏树过滤、HEAD 已推上游判定、CI/Release 状态收敛、同 databaseId 轮询快照刷新）已由 `scripts/test-release-flow.js` RF1–RF11 覆盖。

### 4. 文档对账

`README.md`、`CONTRIBUTING.md`、`docs/maintainability.md`、`docs/known-issues.md`、`docs/manual-verification.md`、`docs/quality-99-plan-status.md`、`docs/decisions/release-flow-optimization.md`、`docs/store-submission.md`、`docs/reviews/README.md`、`docs/README.md`（改 `gen-docs-index.js` 递归列子目录并去掉硬编码 `D:/zcode/hehe`）统一到 0.15.2/R488 口径；历史文档保留原貌并加历史说明，不重写已发布的 release notes 与法务材料。

## 否决/未做的方案

- **合并或并行 Release 的 Portable / NSIS / appx 构建**：Release 共 7 分 43 秒，其中构建步骤有 electron-builder 输出目录与 `dist/` 共享写冲突风险；当前收益不足以抵消构建产物串包的代价，本轮不动。
- **本地用多进程并发跑完整 UI 测试**：像素基线容差 0.5%，CPU 争抢下历史出现过 0.57% 抖动误报；`release:gate --with-tests` 选择串行。
- **允许 `release:tag` 跳过 CI 直接打 tag**：保留 `FORCE_RELEASE_TESTS=1` 仓库变量给 Release 兜底重跑；本地脚本不提供绕过 CI 的开关，宁慢勿错。
- **把 appx 上传微软商店自动化**：需要 Partner Center 凭据和人工审核，仍保持人工操作，只保留 Actions artifact。

## 代价与边界

- 并行后 GitHub Actions 同时占用 5 个 Windows runner（分钟数约为原来的 1.4–1.5 倍，节点数多但墙钟更短），对私有仓库计费/公开仓库并发配额需留意；公开仓库免费额度足够。
- 本地 `release:gate` 仍受完整测试约 18 分钟与变异约 9–15 分钟（本机历史实测：mutation 单跑 9 分 13 秒、coverage 4 分 48 秒；加入门禁后本机实测见验证记录）影响；它解决的是“必须推到 CI 才知道红”，不是把重门禁变没。另：R488 实测发现 `release:preflight` 的 `tag 与 package.json 一致` 在已发版后又提交 docs 的 HEAD（版本未 bump、旧 tag 指向上一提交）会按设计失败，健康检查应使用 `release:gate --no-preflight` 或等 bump 版本后再跑完整门禁。
- 新增的 `test-release-flow.js` 使会跑测试数由 457 变为 458；本轮不改运行时业务代码、不 bump 版本、不重建 dist，未提交/推送需用户授权。
- 下一次真实发版（或普通 push main）时需核对：并行 CI 实际总耗时、5 个 job 均绿、Release 复用 CI 结果是否仍生效；本轮未做线上验证。
