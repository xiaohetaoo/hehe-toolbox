# 给 AI 的任务：把 0.14.9 提交到微软商店

> 生成于 2026-12-23 · 由 `npm run release:preflight -- --write-store-prompt` 自动生成。
> 本轮发版版本 **0.14.9**；商店当前线上版本与文案以 Partner Center 页面为准，不要照抄旧版本数值。

---

## 一、包信息（本地构建产物实际值，上传后逐项核对）

| 项 | 值 |
|---|---|
| 上传文件 | `D:\zcode\hehe\dist\核核工具箱 0.14.9.appx` |
| 注意 | 只上传这一个 `.appx`，**不要**选 `dist` 里的 `.zip`、`.exe` 或 `archive\` 里的旧包 |
| 字节数 | **156,639,778 字节**（约 149.38 MiB，资源管理器/网页可能显示不同单位） |
| 本地修改时间 | 2026-12-23 17:28:10（本地时间） |
| SHA-256 | `4D3C4C399A808098877051F2C2D361A0D02B5F72F9D8FA3A5233927A5460FD94` |
| 应用名 / DisplayName | 核核工具箱 |
| Identity Name | `0E3B96CF.609877AA4824A` |
| Identity Version | `0.14.9.0` |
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

日期：2026-12-23

> 本版聚焦**文件安全、后台任务可靠性与性能治理**：修好事务重命名在极端故障与并发恢复下可能丢映射/覆盖文件的几处漏洞，修正后台任务最后一笔进度被吞掉的问题，让大 ZIP 压缩解压、文件哈希、目录扫描迁入 Worker 线程且失败安全回退，并完成一次大规模模块复杂度与测试覆盖治理。不新增工具，不改界面布局。

## 文件事务重命名与数据安全

- **回滚受阻不再丢日志（P0）**：上一版引入显式状态转移表后，回滚阶段若某个暂存文件被外部程序临时占用（如编辑器锁定），该记录被标记为 `blocked`，但回滚汇总 `unresolved` 时漏掉了 `blocked` 状态，导致 `abort()` 把事务日志写成空数组 `[]`——文件留在 `.hehe-tx-*` 临时名下，重启后无法找回原名。现在 `blocked` 项强制纳入 `unresolved` 写回日志；恢复时新增 `classifyBlocked` 按磁盘实况（暂存名 / 目标名 / 原路径）归位重试，解锁后重启即可自动还原。
- **事务日志互斥锁（P0）**：启动后的自动恢复扫描、打开批量重命名页时的恢复、用户发起的批量重命名原先并发读写同一个 `rename-tx-journal.json`。实测恢复结束时执行 `journal.clear()` 会把**正在执行中的新事务刚写入的日志清成空**，若此刻崩溃则暂存文件彻底失去映射。现在按日志路径维护进程内 Promise 互斥队列，恢复与重命名执行严格串行，不同数据目录之间互不阻塞。
- **部分恢复日志精确收敛与防误挪外部新文件**：部分恢复成功时把剩余未解决项重写回日志，不再把已还原成功的记录留在旧状态里。同时收紧「`staged` 记录但暂存文件不存在」的兜底解释：只有当原路径也空着时才视为旧版崩溃窗口的已提交项，避免二次恢复把用户在目标路径新建的文件误认领为待还原对象。
- **回滚日志写入失败显式上报**：回滚有未解决项但日志写入失败时，返回结果的 `failures` 会额外携带 `FS_TX_JOURNAL_WRITE` 错误提示，不再静默当作已持久化。
- **恢复与文件替换安全**：继续保留 `pending` 记录一律跳过、交换/链式重命名成环时先挪回暂存名断开环再还原、任何还原绝不覆盖已存在的文件、事务日志损坏时返回错误码 `FS_TX_JOURNAL_CORRUPT` 并保留原文件等机制。

## 后台任务与进度可靠性

- **任务正常完成不再吞掉最后一笔进度**：`main.js` 原先对所有终态事件统一调用 `progressCoalescer.drop()`，导致 100ms 合并窗口内尚未发出的最后一笔进度被直接丢弃。而 `dedupe` / `lan` / `ports` / `dirscan` 等任务只靠 `job:progress` 认领任务 id（供「停止」按钮使用）和刷新进度，会出现进度停在旧值或快速任务认领不到 id 的情况。现在进度合并器新增 `finish(id)`：**正常完成（`succeeded`）先把窗口内最后一笔进度发出再封存 id**；取消/失败/超时才走 `drop()` 丢弃未发进度并拒绝迟到旧进度。
- **任务中心历史记录有界保留**：`task-center` 的 `records` 原先只增不减（所有历史终态任务永久驻留内存），现增加 `maxHistory`（默认 500 条）按插入顺序只淘汰已结束任务，运行中与排队中的任务绝不淘汰。

## Worker 线程后台化与安全回退

- **ZIP 压缩/解压迁入 Worker 线程**（R398）：多源压缩、单源目录/文件超过 2MB 的压缩与超过 2MB 的解压在 `worker_threads` 中执行；超大单目录（>1GB）优先走内置 7za；复用主线程同一套路径守卫、排他建文件（`wx`）与失败回滚逻辑。
- **Worker 超时强杀后的磁盘回滚**：原先 worker 解压超时（默认 10 分钟）被 `terminate()` 强杀时，worker 自身的 `catch` 回滚不会执行，实测 `outDir` 会残留数十到上百个半解压文件。现在：
  - `runZipWorker` 在超时时等待 `terminate()` 真正完成（释放文件句柄）后再向上 reject；
  - `extractInWorker` 在解压前记录目标目录快照，捕获超时/异常后按**差集**删除本次新写入的文件并用非递归 `rmdir` 自深向浅清理本次新建的空目录，**绝不触碰解压前已存在的同名文件或外部文件**。
- **Worker 启动失败安全回退**：哈希、目录树扫描、ZIP 处理三处新增「尚未收到任何业务消息即遇到 `ERR_WORKER*` / `MODULE_NOT_FOUND` 等入口加载失败」的判定——这类情况回退到原主线程实现继续工作；而路径穿越、权限不足等业务异常原样抛出，绝不通过重跑掩盖真实错误。已用真实 Electron 探针验证默认 `app.asar` 路径可直接启动 worker_threads，无需额外 `asarUnpack`（避免 unpack 后 require 不到 asar 内依赖）。
- **目录扫描迁 Worker**（R383）与**文件哈希迁 Worker**（R354）：保持进度字段、取消语义与主线程流式回退一致。

## 更新脚本、TypeScript 迁移与代码健康治理

- **更新替换与回滚加固**（R386/R387）：替换脚本新增 `Get-Sha` 摘要助手，当 PowerShell 5.1 找不到 `Get-FileHash`（从 PowerShell 7 继承 `PSModulePath` 时常见）时回退到 .NET `SHA256`；替换后复核大小与 SHA-256，失败恢复备份后再次比对摘要，不一致时明确记录 `restore-hash-mismatch` / `manual-restore-required`；手动回滚脚本复核摘要失败以退出码 1 结束，并把「启动新版」拆到独立 `try/catch`，避免启动失败把已成功回滚误标为失败。脚本生成抽成纯函数模块 `lib/update-scripts.js`。
- **TypeScript 迁移落地**：`src-node/` 下累计 52 个 `.ts` 源文件（含 `fs-tx`、`fs-tx-rename`、`task-center`、`archive-guard`、`path-guard` 等核心模块），由 `scripts/build-ts.js` 编译生成原路径 CommonJS 产物；`tsconfig.node.json` 类型检查与 `check:ts-hygiene`（无 `any` / 无 `@ts-ignore`）纳入 `release:verify`。
- **IPC 与基础设施强化**（R347–R349）：引入端到端 IPC 契约与错误脱敏目录、轻量启动剖析与 `createProbeCache` 探测缓存（FFmpeg 定位接入版本号 + 60s TTL 缓存）、首屏可交互后的空闲切片调度与慢任务耗时观测；新增纯状态机模块 `lib/state-machine.js`。
- **高复杂度函数收敛**：通过拆出语义明确的辅助函数（保持对外导出与行为不变），全仓复杂度 >15 的函数从基线 235 个降至 **10 个**，超标文件从 **118 个降至 21 个**，`code-health-baseline.json` 同步收紧（只减不增）。
- **启动预热错峰与模块加载优化**：FFmpeg 探测缓存化、`file-actions` 右键菜单注册表预热移到首屏可交互后的预热队列，目录扫描等移入 worker 减轻主线程卡顿。

## 无障碍与界面回归

- **工具卡键盘焦点环可见性修复**：透明铺满按钮 `.tc-open` 原先把 `:focus-visible` 焦点环画在自身（`opacity: 0`），键盘 Tab 到工具卡时屏幕上看不到任何焦点提示。改为挂在卡片 `:has(.tc-open:focus-visible)` 上，并用真实 Electron 键盘测试断言卡片 `box-shadow` 生效。
- **虚拟滚动按真实行高计算**：长表格（>300 行）原先按固定 34px 估算行高，遇到路径换行/多行说明的真实行高（53–73px）时，滚到底视口落在占位行里变成白屏、后面的行永远不可达。现在逐行实测 `td` 真实高度并动态估算未渲染行，二分定位窗口与占位行，滚动到底最后一行完整可见；排序/刷新保持滚动位置，窗口未变时不重建 DOM（不丢键盘焦点与文字选择），兼容函数形式的 `rowKey`。

## 性能数据说明

- 静态预算门禁（`test-perf-budget`）、`test-r341-perf`（8 条）、`test-r340-perf`（6 条）均通过。
- 启动基准 `bench-startup` 在本机当前慢盘/高负载环境下 `window-to-ready` 与 `home-rendered` 中位数高于既定预算（R398 已记录：本轮改动前后观测一致，非本轮引入退化），因此本版不宣称达到启动 P90 下降 25% 的目标，该项留作后续专项。

## 验证结果汇总

- 全量测试（`node scripts/run-tests.js`）：**406 个脚本、4859 PASS、0 失败**（7 个环境相关项跳过，耗时 967.1 s），断言基线已刷新至 4859。
- 覆盖率门禁（`coverage-report.js --gate`）：通过（`--unit` 363 脚本 / 4028 PASS 全过，行覆盖率 51.6%，基线 45.3%）。
- 变异测试：`mutation-test.js` 24 个变异体全部杀死（24/0/0，得分 100%）。
- 发布门禁：`release:verify` 全过、`release:check` **11/11**、`release:preflight` **7/7**、`check:store` **0 失败 0 警告**、`verify-appx-icons` 通过、`verify-fixes-in-package`（本版 10 项 10/0）、`check-dist-freshness` 与全量非依赖文件逐字节比对（368 个文件全部一致）通过、`test-packaged-assets` 实测全部通过（不跳过）、`verify-reproducible` 通过。
- 四产物（本地构建、未签名）：
  - Portable：`hehe-toolbox-Portable-0.14.9.exe`（101,299,194 B，SHA-256 `C17CA25648AEA3CC58302CA1AE6D8AD74F8D2AE8DFA683B4B45DC335C5791BF1`）
  - Setup：`hehe-toolbox-Setup-0.14.9.exe`（102,872,244 B，SHA-256 `FF172FA45B6C70308539E4B1100431A043CE42397B5D3649705BC9C99CEAB13D`）
  - zip：`hehe-toolbox-0.14.9-win-x64.zip`（147,072,538 B，SHA-256 `959943C6D6D9AC352791B0C22FDE7AD32AE1A2A203716423F037D1FEB6FE6EEB`）
  - appx：`核核工具箱 0.14.9.appx`（156,639,778 B，SHA-256 `4D3C4C399A808098877051F2C2D361A0D02B5F72F9D8FA3A5233927A5460FD94`）
  - SBOM：`dist/sbom.cdx.json`（123 个生产依赖，SHA-256 `2BDDC5FF5F67FB59C8C4A681DEE7A9630F000393F4B4517FDD026C310E49CF82`）
- 本次仅在本地发版：**未 push、未打 tag、未上传 GitHub Release 或微软商店**（这些动作按项目约定需要单独明确授权）。

## 测试与验证说明

- 本版新增/扩展行为回归：
  - `scripts/test-fs-tx.js` 扩至 18 条：覆盖交换/链式提交失败回滚、pending 崩溃恢复、`blocked` 暂存项写日志与解锁恢复（TX16）、部分恢复不残留已还原记录（TX17）、恢复与重命名事务互斥锁（TX18）等，全部断言真实文件内容。
  - `scripts/test-archive-guard.js` 新增第 45 条：150MB ZIP 在 worker 超时强杀后，本次写入的半成品文件全部清理，解压前已有的同名文件原样保留。
  - `scripts/test-startup-taskcenter.js` 新增 R349-11：验证正常完成 `finish()` 发出最后一笔进度且迟到旧进度仍丢弃、取消仍丢弃未发进度、200 个终态任务后历史记录有界且运行中任务不淘汰。
  - 新增 `scripts/test-vtable-e2e.js`（24 条真实 Electron 几何断言）：400 行变长行表、500 行等高表、排序刷新与焦点保持、360 个长路径批量重命名预览滚到底。
  - `scripts/test-keyboard-a11y.js` 增加工具卡焦点环真实可见性断言；`scripts/test-state-machine.js` 同步扩展 `blocked` 状态合法转移表。
- 变异测试新增 M14g（回滚受阻的 `blocked` 项不写日志的退化必须被测试杀死），`mutation-test.js` 与 `test-mutation-harness.js` 保持 100% 通过。
- 完整全量测试、覆盖率、变异测试与四产物哈希均已实测通过并记录于上方「验证结果汇总」。

---

## 三、提交前核对

1. 在 Partner Center 核对应用、线上版本与商店说明文案（工具数量等若本版有变化，一并更新）。
2. 上传上面的 `.appx`，解析完成后逐项核对第一节表格。
3. 把本版新增功能填入「此版本的新增功能」。
4. 若开发者当轮明确说「只准备、先别提交」，做到提交按钮就绪后停下报告；否则仅在开发者明确允许后点提交认证。登录、验证码、2FA 必须由开发者本人处理。
