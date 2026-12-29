# 已知未修问题

本文件是审查记录里“暂时不改、但必须记住”的问题清单。新增条目前先确认它真的需要产品决策或真机验证；能用代码修掉的，不要往这里放。

每条格式：现象 → 为什么现在不改 → 可接受条件 / 验收方式。

> 说明（2026-12-29 R488）：以下 R334 及更早条目保留当时审查数字，不逐条改写；最新门禁、覆盖率与发布口径以 `docs/release-verification-status.md`、`docs/quality-99-plan-status.md` 与 `scripts/coverage-baseline.json` 为准。
> 当前实测（v0.15.3 / R490）：代码健康主口径（TS/手写源码有效代码行）404 个文件 / 79,955 行 / 0 个复杂度 >15 函数 / 7 个超标或观察文件（基线 7）；编译产物第二道门禁 390 个 JS 全部通过（`js/i18n-dict.js` 1826 行豁免、`js/app.js` 1697/上限 1900、`js/tools/file-tools.js` 1062/上限 1200）。巨型文件棘轮跟踪 13 个 TS 源文件（最长 `src-renderer/app.ts` 1191、`src-node/lib/settings-deps.ts` 783、`src-node/ipc/media-ffmpeg.ts` 753、`src-renderer/tools/file-tools.ts` 751、`src-renderer/super-drop.ts` 749、`src-renderer/tools/sys-tools.ts` 714、`src-renderer/tools/sys-extra.ts` 704、`src-renderer/tools/office.ts` 698、`src-node/ipc/env-manager.ts` 649、`src-node/lib/settings-panel.ts` 618、`src-renderer/ui-files.ts` 551、`src-renderer/auxwin/snip-2.ts` 502、`src-node/main.ts` 325）；覆盖率 68.9% 行 / 52.2% 分支（总下限 68.7%，358 个文件、0 个零覆盖，413 个 unit 脚本）；维护性棘轮 sourceAssertions 4 / `cjkSourceAssertions` 404 / `unI18nTools` 0；`app-type` 错误 0；手写遗留 JS 0；TS 卫生 392 个源文件 / 87 条 UMD 映射；临时打包 `app.asar` 27.03 MiB（预算 28 MiB）；`bench-startup --runs=10 --gate` 通过（total P50/P90 1326/1343 ms）。

## R334 三个超标文件复杂度收敛（0.14.5 周期，无应用版本变化）

- 已落地：`lib/hash-text.js`、`lib/cmd-sanitize.js`、`lib/net-diagnose.js` 拆分小函数并移出代码健康基线；扫描降为 350 文件 / 86,590 行 / 242 个高复杂度函数 / 125 个超标文件（基线 125）。`npm run release:verify` 与 5 个相关定向测试全过。
- 未完成（如实）：其余 99 分项仍未完成（125 超标文件、242 高复杂度函数、3104 行 CSS、2856 条源码断言、覆盖率、全仓变异、像素/axe/小白验收、PDF.js、事务接线、发布闭环与 7 个环境跳过项）。
## R333 一级视图逐像素截图基线（0.14.5 周期，无应用版本变化）

- 已落地：新增 `scripts/test-ui-pixel-baseline.js`、`scripts/ui-pixel-baseline.json` 与 13 张 1280×800 基线图（首页/收藏/设置 + 9 个模块页）；校验尺寸/非空白/清单一致/逐像素差异（阈值 16、容差 0.5%）。修复隐藏窗口异步渲染竞态后连续复跑 3/3 通过。
- 未完成（如实）：仅 13 个一级视图，不是 120 工具页逐页像素；axe-core、完整小白任务验收、结构拆分、2856 条源码断言行为化、覆盖率 85/90/80、全仓变异、PDF.js 升版、事务引擎接线、签名/回滚/8 小时浸泡/外部审计、7 个环境跳过项仍未完成。
- 验证：`npm run release:verify` 通过；`node scripts/test-ui-pixel-baseline.js` 3/0。本轮未改运行时源码。
## R332 可复现构建、工具页结构基线与事务引擎（0.14.5 周期，无应用版本变化）

- 已落地：新增 `scripts/verify-reproducible.js`（连续两次渲染层构建逐字节一致 + 固定 `SOURCE_DATE_EPOCH` 两次 SBOM 一致，已接入 CI 与 `test-repro-build.js` 4/0）；`test-all-tools-render.js` 新增 120 工具 × 2 视口 = 240 组 DOM 结构签名与 `scripts/tool-layout-baseline.json`（实跑 240 页全部一致）；新增可注入的批量重命名事务引擎 `lib/fs-tx.js` 与故障注入测试 `scripts/test-fs-tx.js`（TX1–TX6，6/0），覆盖交换重命名、预检拒绝、暂存/提交失败回滚、回滚失败保留记录与 `recover()` 四种状态。
- 仍未完成（如实）：事务引擎尚未接入批量重命名/改后缀 UI 与 IPC；128 个代码健康超标文件（25 个 >800 行 JS/CSS）、245 个高复杂度函数、3104 行 `css/app.css`、2856 条源码断言行为化；覆盖率 85%/高危 90%/分支 80%；全仓变异测试；逐页像素截图基线、axe-core、完整小白任务验收；PDF.js 主版本升级；签名证书、升级回滚实机演练、8 小时真实浸泡、独立外部审计；7 个环境跳过项。
- 验证：`npm run release:verify` 通过；完整 `node scripts/run-tests.js` **385 脚本 / 4568 PASS / 0 失败**（7 个环境跳过，611.3s，`reports/full-test-r332.log`）；`test-all-tools-render` 240/0、`test-fs-tx` 6/0、`test-repro-build` 4/0、`verify-reproducible.js` 通过。
- 发布注意：R329/R330/R331 改过运行时代码，R332 新增未接线 `lib/fs-tx.js` 并新增脚本/基线；0.14.5 既有四产物早于这些改动，正式发布前需重打或升版重打。
## R331 变异测试与全工具页界面检查（0.14.5 周期，无应用版本变化）

- 已落地：新增内存注入式 `scripts/mutation-test.js`（7 个安全变异体，7/7 杀死）与 `test-mutation-harness.js`；扩展 `test-all-tools-render.js` 到 2 视口 × 120 工具 = 240 组，逐页检查横向溢出/可访问名称/图片 alt/脏文本；新增 `js/a11y.js` 自动补缺省可访问名称，`js/tools/qr.js` 对二维码返回值做 b64 防御并补图片 alt。首轮查出的 39 页问题已全部修复，复跑 240/0。
- 仍未完成（如实）：128 个代码健康超标文件（含 25 个 >800 行 JS/CSS）、245 个高复杂度函数、3104 行 `css/app.css`、2856 条源码断言行为化；覆盖率 85%/高危 90%/分支 80%；全仓规模变异测试；逐页像素截图基线、axe-core、完整小白任务验收；PDF.js 主版本升级；事务性引擎接线；签名证书、升级回滚、8 小时真实浸泡、独立外部审计；7 个环境跳过项。
- 发布注意：R329/R330/R331 均改过运行时代码，0.14.5 既有四产物早于这些改动，正式发布前需重打或升版重打。

## R329 + R330 质量深化（0.14.5 周期，无应用版本变化）

- 已落地：R329 真 Electron 视觉/无障碍验收（`scripts/test-ui-a11y-visual.js` 8/0，52 组几何基线、234 组对比度 AA、4 视口无横向溢出、设置页缺失可访问名称全部补齐）；R330 严格 CSP（6 个 HTML 全部补 `object-src/base-uri/form-action/frame-src 'none'`）与全通道 IPC 参数契约（214 个 handle 通道全部登记，通用守卫对未登记通道也生效，`scripts/test-ipc-arg-specs.js` 16/0）。
- 仍未完成（如实）：127 个 >800 行 JS 与 245 个高复杂度函数、3104 行 `css/app.css`、2855 条源码断言行为化；全量覆盖率 85%/高危 90%/分支 80%（当前 45.4% 基线）；变异测试；100+ 工具页视觉回归、axe-core 无障碍、完整小白任务验收；PDF.js 主版本升级；事务性文件操作；代码签名证书、可复现构建、升级回滚、8 小时真实浸泡与独立外部审计；7 个环境跳过项需真机/管理员/第二磁盘回填。
- 发布注意：R329/R330 改动运行时代码（设置页标签、CSP、IPC 校验），0.14.5 既有四产物早于这两轮改动；正式发布前需重打或升版重打；`test-packaged-assets` 在本机仍因旧产物跳过。

## R328 工程加固（0.14.5 周期，无应用版本变化）

- 新增并接入门禁：确定性属性/模糊测试（`scripts/test-property-fuzz.js`，8 组）、依赖审计豁免门禁（`scripts/check-dependency-audit.js`，7 项现行告警已显式豁免至 2027-03-31）、CycloneDX 1.5 SBOM 生成（`scripts/generate-sbom.js`，生产依赖 123 个组件）、覆盖率 JSON 摘要与基线门禁（`scripts/coverage-report.js --gate`，当前主进程/Node 侧行覆盖率 45.4%，受保护模块基线写入 `scripts/coverage-baseline.json`）、可配置浸泡测试框架（`scripts/soak-test.js`，默认 8 小时）。
- 已接入 CI 与 Release：CI 增加依赖审计、SBOM、覆盖率门禁；Release 构建生成 SBOM 并作为第五个发布资产。`release:verify` 与新增定向测试通过。
- 仍未完成（如实）：127 个 >800 行 JS 与 245 个高复杂度函数、3104 行 `css/app.css`、2854 条源码断言行为化；全量覆盖率 85%/高危模块 90%/分支 80% 目标（当前整体 45.4%，仅建立只降不升基线）；视觉回归/axe/小白任务验收；PDF.js 主版本升级；全通道 IPC schema、事务性文件操作；8 小时浸泡尚未在本轮实际跑满（仅验证框架与 2 秒 19 轮冒烟）；严格 CSP、代码签名证书、可复现构建、升级回滚与独立外部审计；7 个环境跳过项仍需真机/管理员/第二磁盘回填。

## R326 复核（0.14.4）

- 已修复/加固：主窗口创建时固定 `ownerId`，`closed` 用它取消本窗口任务并校验 `win === self`，旧窗事件不再误清新窗；`showMainWindow` 在重建时返回等待 `did-finish-load` 的 Promise（8 秒超时/失败返回 false），托盘 OCR、快捷工具、托盘错误提示、全局热键与第二实例提示均等页面就绪后再发事件，同步 mock 仍保持原行为；贴图窗创建时固定 `pinId = bw.id`，`closed` 与 `loadFile` 失败共用幂等 `cleanupPin`。
- 截图直达 OCR：临时图控制器抽到 `lib/ocr-guard.js` 的 `createPending`（带归属 token、可取消定时器、离页回槽、替换/失败清理），修复延迟消费期间连续截屏/清空/离页的漏删、旧图回流与临时文件泄漏；当前就在 OCR 保活页时通过 `window.__heheOcrConsume` 消费钩子立即取走新图。
- 交互与数值：点击已激活标签直接返回不再整页重绘；关闭后台保活标签复用 `dropKeptPage` 消费 cleanups 再释放；进度条对非有限值兜底并在 `show` 时复位宽度/采样/ETA；空文件分片收尾进度 1/1 防 0/0；加密/分割进度回调除零守卫；`fs:rename` 校验与 `fsp.rename` 统一使用解析后的绝对路径。
- 测试：`test-round35-fixes` 新增 R173-02 并更新 R173-01/R182-01，`test-temp-and-ocr` 新增 `createPending` 行为测试 OCR3；`release:verify`（含 lint、typecheck、bundle、源码断言、维护性棘轮、代码健康）通过；视觉/无障碍定向测试通过，本版未改 CSS/HTML 布局。
- 保留：第 4 条 DPI 真机缩放与 7 个环境跳过脚本；127 个 >800 行文件、245 个高复杂度函数、3104 行 `css/app.css`、2854 条源码断言、覆盖率/视觉回归/axe/小白任务测试、`pdfjs-dist` 主版本升级、全通道 IPC schema、事务性文件操作、8 小时浸泡、严格 CSP、代码签名/可复现构建/SBOM/升级回滚/独立外部审计仍待后续专项。

## R325 复核（0.14.3）

- 已修复：主窗口 / 工具窗 / 截图窗 / 标尺窗 / 贴图窗全部启用 `sandbox:true` 并加载单文件 `preload.bundle.js`（`preload.js` + `lib/channels.js` + `lib/expr-eval.js` 经 esbuild 内联，仅外部依赖 `electron`，39.2 KB）；`test-sandbox-preload` 2 条 + `check-renderer-bundle` B5（新鲜度 / 64 KiB 预算）+ `test-packaged-assets` 包内必需文件覆盖。
- 已修复隐藏缺陷：`ipc/window-manager.js` 从 deps 解构不存在的 `__dirname`（标尺/贴图窗路径为 undefined）改为 `appDir`；`ipc/snip.js` 的 `ipc/preload.js` 错路径改为 `../preload.bundle.js`；6 个真实应用 E2E 的临时目录拷贝清单补 `preload.bundle.js`。
- 门禁：代码健康扫描扩展到 CSS/HTML（`css/app.css` 3104 行 + `index.html`，基线 128 个超标文件 / 346 文件 / 85,778 行）；`test-danger-ipc-schemas` 新增 DIPC-5 校验 `CAP_GATED_CHANNELS` 与 schema 清单不漂移。
- 保留：第 4 条 DPI 真机缩放与 7 个环境跳过脚本（`test-dir-move-e2e`、`test-dir-move-impl`、`test-packaged-assets` 打包前、`test-acl-diagnose-e2e`、`test-aux-csp`、`test-file-unlock-e2e`、`test-ui-dpi-fixes`），其中 `test-packaged-assets` 打包后已通过；`pdfjs-dist` 主版本升级、127 个 >800 行文件与 245 个高复杂度函数、2850 条源码断言、覆盖率/视觉回归/性能基线、代码签名证书、第二块物理磁盘跨盘 E2E 与独立外部审计仍待后续专项。

## R324 复核（0.14.2）

- 已修复/加固：高危 IPC 入口由 `lib/ipc-schemas.js` 统一做类型、长度、空字符、换行、危险键与嵌套深度校验（`main/ipc-runtime.js` 的能力门禁之后），`test-danger-ipc-schemas` 4 条覆盖；`js/super-drop.js` 与 `js/tools/office.js` 分段读取分支补齐 `isEvalSupported:false`；`test-env-userenv-read` 默认执行只读注册表校验。
- 新增门禁：全仓 340 个 JS 文件的行数（≤800）与复杂度（≤15）棘轮接入 `release:verify` 与 CI，基线 127 个超标文件 / 245 个高复杂度函数 / 82,037 行，只降不升。
- 依赖审计：`npm audit --registry=https://registry.npmjs.org --omit=dev` 仍报告 `pdfjs-dist@3.11.174` 及传递依赖 `canvas` / `@mapbox/node-pre-gyp` / `tar` 的 high/critical 告警，官方修复要求主版本升到 `pdfjs-dist@6.5.438`；当前以全部 `getDocument` 入口 `isEvalSupported:false` 缓解 CVE-2024-4367，升级需单独做 PDF 预览、分段读取、转图片、提取文字与产物回归，保留为后续专项。
- 保留：第 4 条 DPI 真机缩放；原有 8 个环境跳过项中 `test-env-userenv-read` 已改为默认启用、`test-packaged-assets` 已在 0.14.2 新包上通过，实际剩 6 个（`test-dir-move-e2e`、`test-dir-move-impl`、`test-acl-diagnose-e2e`、`test-aux-csp`、`test-file-unlock-e2e`、`test-ui-dpi-fixes`）；PDF.js 主版本升级、部分窗口 `sandbox:true` 评估、覆盖率/视觉回归预算、代码签名证书、第二块物理磁盘的跨盘 E2E 与独立外部审计。

## R323 复核（0.14.1）

- 已修复：第 5 条 `.ts` 歧义（`lib/ts-sniff.js` 读前 1024 字节按 188 字节 0x47 同步字节区分 MPEG-TS 与文本源码；目标大小移除误拖入的 `.ts` 源码，视频裁剪/抽帧拒绝并把提示显示在页面内，新增 `test-ts-sniff.js` 4 条）。
- 已修复/加固：第 9 条 `page-lifecycle` 已有生产调用（`js/tools/chain.js` 的 `beginRun/onEnter`，0.14.0）；高危通道逐条复核后为 `svc:action` 补服务名类型/换行校验、`hosts:write` 补文本类型校验、`fs:show-item` 补绝对路径校验；`lib/store-defaults.js` 与 `main/store-runtime.js` 的统一默认值链路复核无漂移（`test-store-schema` / `test-store-migrations` 覆盖）。
- 保留：第 4 条 DPI 真机缩放、第 7 条 8 个环境跳过脚本，需按 `docs/manual-verification.md` 在真机回填；源码断言总数 2850（100% 带「锁的是」，基线只降不升），按 `docs/decisions/source-assertions-not-bulk-rewritten.md` 不再做无判据的批量删改，改为修正扫描器把 `extractFn` 行为断言误计为源码断言的问题并加 SA-7 回归。

## R321–R322 复核（0.14.0）

- 已修复：canvas `getContext('2d')` 统一入口（第 3 条）、`schedBusy` 超时与 token 所有权（第 8 条）、`chain.js` 页面生命周期接线（`lcchain.beginRun` / `onEnter`）；`.ts` 扩展名歧义、DPI 150%/187.5% 真机缩放与 8 个环境跳过脚本仍保留，需产品决策或真机验收。

## R320 阶段4 复核（2026-12-20）

- 本轮复核上述工程项：`lib/page-lifecycle.js` 文件头已明确标注 `beginRun/trackJob/killJobs` 仅测试调用（并修正条目编号为第 9 条）；`.hehe-bak-*` 已由 R205 唯一随机后缀避免重名，旧残留清理仍需用户确认后手工处理；canvas null 判断、`schedBusy` 僵尸兜底、`.ts` 路由、DPI 真机与 8 个环境跳过脚本仍需后续专项处理，本轮不冒进改动行为。

## 需要产品决策

1. ~~**33 个工具页未做 i18n 迁移**~~（R293 已完成：剩余 31 页全部迁移，`unI18nTools` 降至 0，工具页双语覆盖 100%）。

2. **`power-gate` 的 `^` 拼接形态（已由 R36c 覆盖，待产品确认是否移出）**
   现象：`cmd` 里用 `^` 转义/续行拼接的命令，权限分级可能漏判。
   现状：`scripts/test-powergate.js` 的 36c 已覆盖 `shut^down`、`s^hutdown`、`shutdown^` 三种写法；PowerShell 的续行符是反引号，若仍担心该形态，应另立条目。
   验收：`^` 转义的关机命令与单行形式保持同一分级。

3. ~~**canvas `getContext('2d')` 有 18 处不判 null**~~（0.14.0 已完成：统一走 `lib/canvas-2d.js` 的 `window.Canvas2d.get()`，创建失败给出中文可读错误，并新增 `test-canvas-2d.js`）。

4. **窗口布局坐标口径需真机 150% 缩放验证**
   现象：DIP 与物理像素在非整数缩放下的取整误差只能实测确认。
   不改原因：属于环境相关，静态代码无法证明。
   验收：150% / 187.5% 缩放各跑一遍截图覆盖、标尺、贴图。

5. ~~**`.ts` 同时是 MPEG-TS 与 TypeScript**~~（0.14.1 已修复：按内容嗅探消歧，TypeScript 源码从视频输入移除并提示，不能识别的仍按原路由放行）。

## 工程/测试

6. **`test-download-entity.js` 高负载偶发红**
   现象：全量并发时偶发 1–2 条 `fetch failed`，单跑恢复。
   不改原因：属于测试环境网络抖动；已在 `scripts/run-tests.js` 对已知偶发项做一次重试。
   验收：连续 10 次全量门禁无该脚本红；若仍红，按真实缺陷处理。

7. **8 个环境跳过脚本长期未验证**
   现象：跨盘搬家、文件解锁、aux-csp、DPI 真机等脚本在本机跳过。
   不改原因：需要第二块盘、真实注册表或交互桌面。
   验收：按 `docs/manual-verification.md` 的清单人工点验，结果回填。

8. ~~**`ipc/scheduler.js` 的 `schedBusy` 仍没有超时/僵尸兜底（可见化已补）**~~（0.14.0 已完成：新增 30 分钟看门狗与本轮 token 所有权，超时释放占用并发送 `timeout:true` 提示，旧轮迟到 finally 不会误清新占用；`test-schedule.js` 覆盖）。
   验收：超时后除了提示，还能按明确策略终止/放行；在此之前保留可见化提示。

9. ~~**`lib/page-lifecycle.js` 的 `beginRun`/`trackJob`/`killJobs` 全仓无生产调用**~~（0.14.0 已接线：`js/tools/chain.js` 使用 `beginRun/onEnter`，旧轮结果按 token 丢弃；其余页面仍沿用各自 token 状态机，后续按页迁移）。

10. **全量备份的临时目录 `.hehe-bak-<时间戳>` 可能残留**
    现象：上次全量复制失败后若删除临时目录被占用/强杀，同名临时目录会留在目标位置。R194+ 后 `copyTree` 会先 `lstat`，发现同名条目直接拒绝，不再复用它，因此陈年文件不会混进正式备份；代价是该时间戳对应的重试会提示“临时备份目录已存在”，需要用户手动删除。
    现状：R205 已给 `tmpDir` 加唯一随机后缀，残留目录不会再与新任务撞名；旧残留的自动清理仍缺，仍需要用户手动删除（删除前必须确认目录内只有上次复制产物，不能凭前缀误删）。
    验收：给 `tmpDir` 加唯一随机后缀，或在确认目录内只有上次复制产物后清理；用测试覆盖“残留临时目录不进入正式备份”。

## 安全审计残留与已修复（2026-12-18，0.12.6）

### 已修复并移出

- PDF.js 高危机载：`js/tools/office.js`、`js/tools/pdf-plus.js` 的 `getDocument` 全部显式 `isEvalSupported:false`；CSP 仍无 `'unsafe-eval'`，`test-csp-wasm.js` 真机验证 `new Function` 被拒。
- 依赖告警：`dompurify` 升至 `^3.5.1`；`electron-updater` 的传递依赖 `semver` 通过 `overrides` 固定到 `^7.8.6`（以实际 `npm audit` 结果为准）。
- Electron 权限边界：`lib/window-security.js` 集中维护 `PERMISSION_ALLOWED`（media/notifications/fullscreen），仅主应用 `index.html` 可申请，`media` 只允许 `video` 且 `requestingUrl` 必须仍是主页面，辅助窗/其他页面一律拒绝。
- preload / IPC 边界：`preload.js` 按页面角色白名单放行通道与事件（pin/ruler/snip/splash/aux 各自最小集），未知页面 fail-closed；`currentPageName()` 每次调用懒解析，避免顶层缓存绕过。
- 命令执行边界：`ipc/exec-process.js` 新增 `shell-command` 高危能力；内置 ping/tracert/taskmgr/netstat/shutdown 走 System32 绝对路径白名单，其余命令与自定义 shellType 必须开启 `shell-command`。
- FFmpeg 安装供应链：三个下载源固定版本 URL 与实测 SHA-256；下载后先流式校验摘要再解压/执行；gz 解压限 300MB 并校验 MZ 头，zip 限 5000 条目/单条 300MB/累计 1GB、拒绝路径穿越与重复同名 exe；拆分到 `lib/ffmpeg-integrity.js` 以守住巨型文件棘轮。
- 静态服务器：`ipc/static-server.js` 校验 Host/Origin（DNS rebinding 与跨站请求 403），仅 GET/HEAD，响应带 `X-Content-Type-Options: nosniff`，增加请求与连接超时。
- 更新与下载：`lib/update-file.js` 强制提供并严格匹配 64 位 SHA-256 digest，缺失即拒绝；`lib/download.js` 导出 `assertHttpUrl`，入口与重定向最终 URL 都只允许 http/https。
- 截图与缩略图：`ipc/snip.js` 的 `SNIP.SAVE` 严格校验 PNG data URL、PNG 魔数与 32MB 上限；`WIN.THUMBNAIL` 的 rect 统一夹取，完全在内容区外直接判 invalid。
- 配置导入与超级拖拽：`lib/config-bundle.js` / `lib/super-drop-prefs.js` 归一化 `superDropApps`，`store:set` 整表校验并拒绝子路径写入；导入预览逐条显示自定义程序路径并附警告/确认文案。
- 低风险项：CSP 移除主进程网速测试并不需要的 `speed.cloudflare.com`；`ipc/fs-ops.js` 旧 `HEHEENC1` CBC 解密分支标记弃用并输出告警，新加密继续使用 GCM。

### 残余风险（保留并说明）

1. **`pdfjs-dist` 仍为 3.11.174**
   现象：`npm audit --omit=dev` 仍报 7 项（`pdfjs-dist` 直接 high，及其可选 `canvas` 分支的 `@mapbox/node-pre-gyp`/`canvas`/`tar`/`glob`/`rimraf`，以及 `semver` moderate）；`npm ls` 显示实际安装树未装入 `canvas`/`tar`（只在可选或开发依赖元数据中）。
   不改原因：`pdfjs-dist@4.x` 为 ESM-only（无 UMD 构建），直接升级需要改 `vendor-loader.js`、worker 与打包配置并做 PDF 全链路回归；本轮以 `isEvalSupported:false` + CSP 无 `'unsafe-eval'` 缓解，风险可控但未清零。
   验收：单独一轮评估升级 pdfjs 4.x（同步打包与离线 worker）或移除可选 canvas 分支，使 `npm audit --omit=dev` 清零。

2. ~~**Electron 窗口仍保留 `sandbox:false`**~~（R325 已修复：全部生产窗口启用 `sandbox:true` 并加载 `preload.bundle.js`，主窗/工具窗/截图窗/标尺窗/贴图窗逐项有静态与行为测试覆盖）
   现象：主窗与辅助窗的 `webPreferences` 均为 `contextIsolation:true, nodeIntegration:false, sandbox:false`。
   不改原因：现有 preload 与部分渲染层依赖非沙箱 preload 能力（诊断、路径与 Electron API 桥接），直接开启会导致功能回归。
   现状：已通过角色化 preload 白名单、权限白名单与输入校验收窄边界；渲染层仍按受信任本地代码对待，不加载远程页面。
   验收：逐窗验证沙箱兼容后开启 `sandbox:true`（或引入 utilityProcess 承接高权限能力）。

3. **CSP 的 `connect-src` 保留 `cdn.jsdelivr.net` 与 `api.mymemory.translated.net`**
   不改原因：翻译与部分按需资源仍依赖这两个域名；已移除主进程网速测试实际不用的 `speed.cloudflare.com`。
   验收：把翻译请求迁到主进程或自建代理后，把 `connect-src` 收回到 `'self' blob:`。

4. **更新完整性依赖 Release 附带的 digest**
   现象：`lib/update-file.js` 现在强制 `assetSha256` 且必须匹配下载文件，但 digest 本身来自更新元数据；元数据通道被劫持时无法提供独立签名保证。
   验收：若 GitHub Release 流程允许，增加对更新元数据的签名校验或固定发布者公钥。

5. **旧 `HEHEENC1` CBC 密文仅保留兼容读取**
   现象：`ipc/fs-ops.js` 仍能解开旧 CBC 格式，只是输出弃用告警；CBC 不提供 GCM 级别完整性保证。
   现状：新加密一律 GCM；旧文件需用户重新保存/迁移后才会升级格式。
   验收：统计旧格式文件并提供一次性迁移/重新加密入口，确认无用户数据后移除兼容分支。

6. **静态服务器仅面向本机回环**
   现状：只监听 `127.0.0.1` 并通过 Host/Origin 白名单；若后续需求要局域网共享，需要单独设计访问控制与鉴权，不能直接放开监听地址。

## 本轮已修复并移出（2026-12-18，0.12.5）

- 大 PDF 预览整读/逐页堆 canvas：改为 `fs:read-range` 分片读取 + 单页翻页，离页销毁 pdf.js 文档并清理临时目录。
- 媒体三页离页即杀：接入后台续跑、顶栏任务中心与重建认领。
- 剪贴板历史图片原图渲染：改为主进程缩略图缓存并随删除/清扫回收。
- 13 个纯粘贴工具不支持拖放：统一接入 `js/paste-drop.js`。
- 正则 ReDoS 隔离：批量重命名与正则替换接入 Worker 超时与终止。
- 批量 OCR 无法终止 worker：显式持有 worker，停止/离页立即终止。
- CSV 导出公式注入：`lib/csv-table.js` 统一中和 `= + - @` 等前缀。
- 笔记 `toCSV`：当前笔记页仅保留 PDF 导出，原“界面闭包 toCSV”问题已不再适用。