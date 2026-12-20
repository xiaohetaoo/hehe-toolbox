# main.js 设计说明存档

> 从源文件移出的长篇块注释，保留原意便于追溯；代码行为未改变。

### 原第 2-5 行（下方代码：`const bootMarks = require('./lib/boot-marks').create({`）

/* 启动耗时打点（仅 HEHE_BOOTTIME 设置时启用，不影响正常运行）
   注意：这里必须用 require 现场取 fs，不能引用下面 `const fs = require('fs')`。
   那个 const 还没有初始化（TDZ），bootMark 里 try/catch 会把 ReferenceError
   默默吞掉，导致最靠前的 main-start / electron-loaded 两条打点永远丢失。 */

### 原第 24-27 行（下方代码：`const targetSize = require('./lib/target-size');     // 目标体积压缩的多轮逼近算法`）

/* archiveProcess 不再在 main.js 里用：它的调用点随「7z 压缩包」域搬到了
 * ipc/seven-zip.js（那个模块自己 require）。留在这里会让 ESLint 报
 * no-unused-vars —— 与 lanScanLib / onceSchedule 同理，这是好事，
 * 说明搬运是干净的。 */

### 原第 35-38 行（下方代码：`const fsOps = require('./lib/fs-ops');               // 唯一名/临时名等文件命名纯逻辑`）

/* startupInventory / restorePoint / diskHealth / timeStamp 不再在 main.js 里用：
 * 它们的调用点随 system 域搬到了 ipc/sys-info.js（那个模块自己 require）。
 * 留在这里会让 ESLint 报 no-unused-vars —— 与下面 lanScanLib 同理，
 * 这是好事，说明搬运是干净的。 */

### 原第 39-42 行（下方代码：`const fsOps = require('./lib/fs-ops');               // 唯一名/临时名等文件命名纯逻辑`）

/* lib/job-id 只在**渲染层一侧**用（js/job-prefixes.js 与它对齐）。
 * 主进程从来不读这张表：事件过滤是渲染层 claimJobId 做的。
 * 这里原先有一行未使用的 require，已删除 —— 留着会让「主进程也参与过滤」
 * 看起来像真的，实际两份数据源靠测试脚本手工对齐，容易长期漂移。 */

### 原第 52-54 行（下方代码：`const tempNames = require('./lib/temp-names');`）

/* lanScanLib 不再在 main.js 里用：它所有的调用点都随 network 域
 * 搬到了 ipc/net-lan.js（那个模块自己 require）。留在这里会让
 * ESLint 报 no-unused-vars —— 这是好事，说明搬运是干净的。 */

### 原第 55-56 行（下方代码：`const tempNames = require('./lib/temp-names');`）

/* 临时产物命名的**唯一来源**：生成函数与清理白名单在同一个模块里，
 * 避免"新增一种产物忘了登记白名单"（.hehe-7zx-* 那次残留事故的根因）。 */

### 原第 58-59 行（下方代码：`const jobQueue = require('./lib/job-queue');`）

/* netstat 输出解析：进程详情里的「这个进程开了哪些端口」用它。
 * 抽成纯函数是为了能脱离 Electron 直接测（IPv6、UDP、中英文表头都在测试里覆盖）。 */

### 原第 60-61 行（下方代码：`const jobQueue = require('./lib/job-queue');`）

/* 任务分级（秒级/分钟级/小时级）：决定「离页是否继续跑」与是否出现在任务指示器。
 * 与渲染层共用同一份实现，避免两边判据分叉。 */

### 原第 63-66 行（下方代码：`const crashLog = require('./lib/crash-log');`）

/* 【自动更新的判据层】为什么单独一个模块：electron-updater 依赖 Electron
 * 的 app/dialog，在纯 node 里 require 就挂，而本项目所有测试都跑在纯 node。
 * 所以把「什么时候该更新 / 该不该提示」抽到 lib/auto-update.js（可测），
 * 这里只留「真正下载和安装」的薄壳。 */

### 原第 67-70 行（下方代码：`const crashLog = require('./lib/crash-log');`）

/* onceSchedule 不再在 main.js 里用：它的调用点随「周期任务」域搬到了
 * ipc/scheduler.js（那个模块自己 require）。留在这里会让 ESLint 报
 * no-unused-vars —— 与 lanScanLib / diskHealth 同理，这是好事，
 * 说明搬运是干净的。 */

### 原第 71-73 行（下方代码：`const crashLog = require('./lib/crash-log');`）

/* 文件名用的**本地**时间戳。原来几处直接用 toISOString()，那是 UTC ——
 * UTC+8 用户看到的 hosts 备份名会差 8 小时，在「恢复 hosts」列表里挑错备份。
 * 内部诊断用的 .corrupt- 备份仍走 UTC（跨时区比对更方便），不在此列。 */

### 原第 74-75 行（下方代码：`const crashLog = require('./lib/crash-log');`）

/* 崩溃日志：打包后的 exe 没有控制台，异常只写 console 等于没记。
 * 这个模块负责脱敏、截断、轮转，主进程这边只提供目录与时机。 */

### 原第 79-80 行（下方代码：`const { makeCached, warmUp } = require('./lib/query-cache');`）

/* 【慢查询缓存】autostart/sys-restore/winmgr/tts 这几个通道单次就要秒级，
 * 而它们都是只读查询、结果变化慢 —— 统一用这个模块加 TTL 缓存与并发合并。 */

### 原第 82-83 行（下方代码：`const { runSmokeTest } = require('./lib/smoke-test');`）

/* 【冒烟测试】遍历全部工具页 + 辅助窗口，只在 HEHE_SMOKE=1 时运行。
 * 拆成独立模块是为了不再撑大 main.js（棘轮基线 3970 行）。 */

### 原第 85-88 行（下方代码：`const prefsSpec = require('./lib/prefs-spec');`）

/* 用户可调偏好的规格表（默认值/区间/类型）。**渲染层与主进程共用同一份** ——
 * 主进程侧只有少数几项要用（标尺最小长度、崩溃日志份数、更新缓存时长），
 * 但区间校验必须与设置页一致，否则"设置页夹到 20，主进程照收 999"。
 * 文件在 js/ 下是因为它主要服务渲染层；这里 require 不会引入 electron 依赖。 */

### 原第 95-99 行（下方代码：`bootMark('deps-loaded');`）

/* 【任务 5 之后这里少了 5 个 require】rm-lockers / links / dir-move /
 * acl-repair / channels 现在只被 ipc/dir-acl-links.js 使用 —— 那两个域连同
 * handle(dirMoveCh.X.Y, ...) 一起搬过去了，模块自己 require 它们。
 * 留着这些 require 就是「main.js 顶部引了但没人用」，ESLint 的
 * no-unused-vars 会立刻报出来（它确实报了，我才发现的）。 */

### 原第 108-119 行（下方代码：`const jobs = new OwnerJobMap(() => {`）

/* 后台任务表。形状仍是 Map（id → { cancel }），只是多记了一个 ownerWC ——
 * 即「这条任务是哪个窗口发起的」。为什么要记：独立工具窗口关掉之后，
 * 它启动的任务原来会继续跑，并且每条 job:stream 都被 send 的兜底逻辑
 * 甩到主窗口去，冒充成主窗口的任务（详见 lib/job-owner.js 头部）。
 *
 * 【为什么收在这里而不是给 20 多处 jobs.set 逐个补字段】
 * 那种做法漏一处就是一条静默的孤儿任务路径，而以后新写的任务默认又会忘。
 * set() 里统一打标，调用点一处都不用改。
 *
 * 发起者从 ALS 上下文取（currentSender 会读 als）。这里传的是**函数**而不是
 * 当场取到的值：als 在本行之后才声明（TDZ），而箭头体只在 set() 时才执行，
 * 那时 als 早已初始化完毕。 */

### 原第 128-129 行（下方代码：`const crashLogDir = () => path.join(app.getPath('userData'), 'logs');`）

/* 崩溃日志目录。放在 userData 下，与数据文件同一个根 ——
 * 用户要把它发给开发者时只需要知道一个位置（设置页有「打开日志目录」入口）。 */

### 原第 131-132 行（下方代码：`let lastSessionCrashed = false;`）

/* 上次是否异常退出。启动时读一次并清掉标记，之后固定用这个值，
 * 免得中途再打开设置页时又把它当成"本次异常"。 */

### 原第 150-152 行（下方代码：`const r = storeLoad.loadWithRecovery(storeFile(), storeData);`）

  /* 【读取顺序全部收在 lib/store-load.js】reviver 防原型污染 → 版本迁移 →
   * 结构规整 → 损坏副本。原来这段全在 main.js 里，任何一步顺序错了都可能
   * 把用户数据覆盖成默认值。现在这里只负责把结果写回进程状态。 */

### 原第 167-169 行（下方代码：`function reportStoreFail(e) {`）

/* 写盘失败不能只留在控制台：store:set 是「先改内存、稍后落盘」，落盘失败时
 * 渲染层早已收到 success，用户设的选项/笔记看着保存了，重启却回到旧值。
 * 每次运行只提示一次，避免反复失败把界面刷满。 */

### 原第 237-251 行（下方代码：`const als = new (require('async_hooks').AsyncLocalStorage)();`）

/* ============ IPC 域的显式上下文（任务 5 第 1 步）============
 * main.js 是单文件 + 全闭包，任何一段 handler 想搬出去，都得先查清它隐式
 * 依赖了什么 —— 而那种依赖漏一处，`node --check` 完全看不见（语法合法，
 * 运行时才 ReferenceError）。所以这一步不改逻辑，只把依赖收敛成一个显式对象。
 *
 * 访问器**故意都是 getter 语义**：win 会重建、jobSeq 会递增、jobs 表会增删。
 * 做成快照对象的话，搬出去的代码拿到的就是构造那一刻的值 ——
 * 表现是「第一次能用、换窗口就不对」，非常难查。
 *
 * nextJobSeq 与本文件的 ++jobSeq 是**同一份计数**：任务 id 一旦分裂成两套编号，
 * job:stream 的 id 就可能撞车，渲染层按前缀认领（JobPrefix）会认错任务。
 *
 * 【必须在 send 之前声明】send 会调用 ipcCtx.send；const 有暂时性死区，
 * 声明在后的话 send 在首次调用时会 ReferenceError（而 node --check 看不出来）。
 */

### 原第 252-275 行（下方代码：`const als = new (require('async_hooks').AsyncLocalStorage)();`）

/* ============ 多窗口：事件按「发起它的那个窗口」路由 ============
 *
 * 【为什么必须做这件事】
 * 在「标签可以拖出来变独立窗口」之前，全进程只有一个 win，所有推送都发它，
 * 从不出错。有了第二个窗口之后，同一个 IPC 通道会被两个窗口分别调用：
 *   · 主窗打开「视频压制」并开始压制；
 *   · 独立窗打开「磁盘分析」并开始扫描。
 * 两边的 job:stream 都走同一个 send()，于是**两边的进度条互相串**：
 * 主窗的压制进度被扫描进度顶掉，反之亦然。而渲染层按 job id 前缀认领
 * （JobPrefix.subscribe），认领不上的就静默丢弃 —— 表现是"进度条不动"或"跳变"，
 * 很难归因。
 *
 * 【做法】改 send() 的语义，而不是改 50 处调用点：
 *   · ipcMain.handle 的包装层用 AsyncLocalStorage 把**发起调用的 webContents**
 *     记进上下文；
 *   · 该 handler 同步或异步派生的一切（await、spawn 的 data 回调、setTimeout）
 *     都携带这个上下文 —— 已用探针验证 ALS 能穿过 spawn 回调，这是前提；
 *   · send(ev, data) 优先发给上下文里的那个 webContents，
 *     没有上下文（定时任务、托盘、启动期）才退回主窗口/广播。
 *
 * 【为什么用 ALS 而不是给每个 send 加参数】
 * 50 处 send('job:stream', …) 分散在 main.js 与 4 个 ipc 模块里，逐个加参数
 * 要穿透十几层调用（handler → runFfmpeg → 进度回调），改漏一处就是那个工具的
 * 进度串到别的窗口去。ALS 让"谁发起的"自动流动，调用点一个都不用改。 */

### 原第 292-315 行（下方代码：`function send(ev, data) {`）

/* 向「发起这次操作的窗口」推送事件；没有上下文时退回主窗口。
 *
 * 路由优先级：
 *   1) ALS 上下文里的 webContents —— 即本次 IPC 调用来自哪个窗口
 *   2) 主窗口 win —— 定时任务、托盘、启动期这些没有调用者的事件
 *   3) 全都没有：静默丢弃（窗口可能还没建好或已销毁）
 *
 * 【第 1 条是这次改动的全部意义】见上方"多窗口：事件按发起它的那个窗口路由"。
 * 没有它，两个窗口的后台任务进度会互相覆盖 —— 而渲染层按 job id 前缀认领，
 * 认领不上的静默丢弃，表现成"进度条不动"，完全无法归因。
 *
 * 【为什么不广播给所有窗口】广播会让"主窗正在压制、独立窗正在扫描"时，
 * 两边都收到对方的事件。渲染层的 JobPrefix 只认自己认领的那个 id，
 * 多余的事件虽然会被丢弃，但每次都要过一遍 IPC 广播 + 监听器分发；
 * 而且广播会把"哪个窗口该响应"变成渲染层的责任，主进程反而失去控制。
 * 定向发送更准，也更省。
 *
 * 【第三档：调用者已销毁 —— 丢弃，不回退】
 * 「回退主窗口」本是给**没有调用者**的场景准备的兜底（托盘 / 定时 / 启动期）。
 * 用它去处理"调用者已经死了"，结果只会是串扰：独立窗里跑着 ffmpeg，
 * 用户关掉那个窗口，之后每条 job:stream 都甩到主窗；主窗若开着同一个工具页，
 * JobPrefix.subscribe 的「首次匹配即认领」会把它当成自己的任务 ——
 * 进度条乱跳、结束弹「完成」，而用户手里连 jobId 都没有了，无从取消。
 * 判据在 lib/ipc-route.js 里（纯函数，可脱离 Electron 单测）。 */

### 原第 320-324 行（下方代码：`try { target.send(ev, data); return; } catch (e) {`）

      /* 【发送失败不能回退主窗】isDestroyed() 与 send() 之间存在竞态：窗口
       * 正好在这两步之间关闭时，sender.send 会抛 "Object has been destroyed"。
       * 旧写法 catch 后掉进下面的 ipcCtx.send —— 把本该丢弃的事件塞给主窗，
       * 正好复现了 lib/ipc-route.js 要消灭的串扰（主窗同页会认领别人的任务）。
       * 发送失败就丢弃，与判据返回 drop 同一语义。 */

### 原第 330-331 行（下方代码：`console.warn('[ipc] 丢弃推送 ' + ev + '：发起它的窗口已关闭（不回退主窗口，避免串到别人的任务）');`）

      /* 不静默：排查「进度条不动」时，最想知道的就是"事件到底有没有发出去"。
       * 一行 warn 就能把这条路径与「任务根本没启动」区分开。 */

### 原第 340-360 行（下方代码：`function broadcastUiPrefs() {`）

/* 把「全局界面偏好」推给所有窗口：主窗 + 独立工具窗 + 辅助窗口。
 *
 * 【为什么需要广播】语言 / 配色 / 深浅是全应用偏好，但状态所有权在渲染层：
 * i18n.setLang 只作用当前窗口，data-accent / data-theme 写的是当前
 * document 的 documentElement。所以主窗切了英文、换了主色、改了明暗之后，
 * 已经打开的独立工具窗口（以及标尺/贴图/截图标注这些辅助窗口）
 * 会一直停在旧值 —— 三个不同实例，同一个共因。
 *
 * 【theme 为什么传最终结果而不是原始 mode】'system' 要按 nativeTheme 解析，
 * 而各个窗口自己 matchMedia 得到的答案可能因为时机不同而不一致。
 * 主进程这边解析一次，广播的就是确定的 dark / light。
 *
 * ev：{ lang, accent, theme, prefs } —— theme 是 'dark' | 'light'。
 *
 * 【为什么把 prefs 也带上】
 * Prefs 的内存缓存（js/app.js 的 Prefs._v）是**每个渲染进程各一份**。
 * 主窗口改了「图片压缩默认质量」之后，已经开着的独立工具窗口仍然用旧值 ——
 * 用户会认为设置没生效。更糟的是：如果独立窗口也调 Prefs.set，
 * 它会用自己那份陈旧的 _v **整对象**覆盖 store，静默回滚主窗口刚改的值。
 * 带上 prefs 之后，各窗口收到广播就重跑 Prefs.load()，缓存保持一致。
 * （Prefs.set 也同步改成了只写单个键，见 js/app.js —— 双保险。） */

### 原第 366-367 行（下方代码：`prefs: storeGet('settings.prefs', null),`）

    /* 取 store 里的实际值，而不是另存一份内存副本 ——
     * 那份副本会因为「谁最后写的」而漂移。 */

### 原第 387-394 行（下方代码：`return {`）

    /* 【门禁拒绝也要带 code / advice，形状与正常错误分支一致】
     * 下面 catch 分支返回的是 { ok:false, error, code, advice }，
     * 而这里原来只有 error —— 于是 js/api.js 里
     *   if (r && r.code) err.code = r.code;
     *   if (r && r.advice) err.advice = r.advice;
     * 两行全部落空，调用方拿到的 e.code 恒为 undefined，
     * 「按码分支」的逻辑（例如引导用户去设置页开启）根本走不到。
     * 拒绝理由本来就知道（就是没开这个能力），没道理不告诉前端。 */

### 原第 402-408 行（下方代码：`return als.run({ sender: e && e.sender }, async () => {`）

  /* 【把「谁调用的」记进 ALS，供 send() 定向推送】
   * als.run 的作用域必须**包住整个 fn 的执行**，包括它 await 出去的一切、
   * spawn 的子进程 data 回调、以及 setTimeout —— 那些正是发 job:stream 的地方。
   * 已用探针验证 ALS 能穿过 spawn 回调（这是整套路由的前提）。
   *
   * e.sender 指向发起调用的 webContents。它在 handler 返回后可能已被销毁
   * （用户关掉了那个窗口），所以 send() 里每次都要判 isDestroyed，不能缓存。 */

### 原第 412-414 行（下方代码：`const payload = errorInfo.toPayload(err);`）

      /* 结构化错误：除了原来给渲染端用的 error 字符串，再附带稳定错误码与建议操作。
         渲染端 window.api.invoke 仍然 throw new Error(error)，旧代码零改动；
         需要更细信息的地方可以读 err.code / err.advice。 */

### 原第 420-434 行（下方代码：`const { spawnDetached } = require('./lib/spawn-detached');`）

/* 执行外部命令的通用入口。
 *
 * 【退出码语义：默认「非零不抛」，需要抛时必须显式 opts.throwOnNonZero】
 * execFile 的回调里 `err` 同时表示「进程起不来」和「退出码非零」。默认路径
 * 只在 `err && !stdout` 时 reject —— 也就是**有输出的非零退出码会被静默当成成功**，
 * 调用方拿到的是 `{code: 1, stdout:'...'}`，必须自己检查 code。
 *
 * 这个设计有它的理由（很多命令用非零码表达「没查到」，比如 reg query 查一个
 * 不存在的键、tasklist 过滤无结果），全项目几十处调用都依赖它，不能一刀切改成抛。
 * 但它同时也是好几个真实缺陷的根因，因为写调用方的人很容易默认「没抛就是成功」：
 *   · office:status 里 `...; catch{exit 1}` 完全不起作用 → 恒返回 office:true
 *   · ffmpeg:pick 把任意能响应 -version 的 exe 当成 ffmpeg
 * 所以新增 throwOnNonZero：需要「失败必须抛」的地方显式打开，
 * 不用逐个去猜调用点。
 */

### 原第 435-444 行（下方代码：`const { spawnDetached } = require('./lib/spawn-detached');`）

/* 【火后不理的子进程必须挂 error 监听并 unref】
 * 项目里有十余处 `spawn('taskkill', …)` / `spawn('shutdown', …)`，
 * 都是「发出去就不管了」的辅助动作。但 Node 的 ChildProcess 在 spawn 失败时
 * （ENOENT / EACCES / 系统找不到可执行文件）会 emit 'error'；
 * 没有监听器时，这个 error 会升级成主进程的 uncaughtException ——
 * 结果是：一条取消动作没生效，却写进 crash-log、还把下次启动标记成
 * 「上次异常退出」，让用户以为程序崩过。
 * 统一收口到这个助手：挂一个空 error 监听（失败就当没做成，不上升为崩溃），
 * 再 unref 让子进程不拖住主进程退出。返回值仍是 ChildProcess，调用方
 * 若需要 pid 之类可以继续用。 */

### 原第 445-450 行（下方代码：`const { spawnDetached } = require('./lib/spawn-detached');`）

/* 【实现搬到 lib/spawn-detached.js】
 * ipc/media-ffmpeg.js 的录制/转码域里有同样形态的 6 处 taskkill，
 * 而那个模块拿不到 main.js 里的局部函数 —— 只在这里修，媒体域照旧裸 spawn，
 * 就成了「修了一半」：测试断言 main.js 已经没有裸 spawn，看起来问题已解决。
 * 搬到 lib/ 之后两边 require 同一份，断言也能按整棵主进程树来写。
 * 这里保留同名绑定，避免动几十处调用点（行为不变）。 */

### 原第 455-456 行（下方代码：`cmd = normalizePowerShell(cmd);`）

  /* PATH 可能缺 WindowsPowerShell（打包机、被安全软件改过的环境）：
   * 统一把 powershell / powershell.exe 换成绝对路径，其它命令不动。 */

### 原第 467-470 行（下方代码：`const timedOut = !!(err && (err.killed || err.signal === 'SIGTERM'));`）

      /* 【超时不能伪装成"命令失败"】execFile 超时后 err.killed=true、err.code 可能是
       * 字符串（'ETIMEDOUT'），落到下面就是 code=1 —— 按退出码判成败的调用方
       * （7z 的"密码错"、reg 的"查不到项"）会把超时误报成另一种原因，用户去查
       * 一个根本不存在的问题。单独标出来，code 也换成稳定的 CMD_TIMEOUT。 */

### 原第 473-474 行（下方代码：`const e0 = /** @type {Error & {code?:string, timedOut?:boolean}} */ (sanitizeCmdError(err, args));`）

        /* 自定义字段要在类型上显式声明（项目约定见 writeFileAtomic 的 ROLLBACK_FAILED），
         * 否则 checkJs 会把「给原生 Error 加字段」当成缺陷、类型错误计数会涨。 */

### 原第 480-490 行（下方代码：`if (code !== 0 && !opts.allowNonZero) {`）

      /* 【非零退出默认 reject，但**保留 allowNonZero 的老语义**】
       * 原写法 `if (err && !stdout) reject(...); else resolve({code})`：
       * 只要进程打印过东西（哪怕只是"拒绝访问"），非零退出也会 resolve，
       * 调用方 `await runCmd(...)` 就当成功继续 —— 这是"假成功"的通用来源。
       * 但本仓库有 58 处调用，其中一批**依赖**"非零也拿结果"：
       *   · `reg query` 查不到项时退出码非零，但要读 stdout 判断；
       *   · `where es` 未安装时非零，要据此走降级路径；
       *   · `sc.exe query` 服务不存在时同样。
       * 所以不能一刀切。默认改成"看退出码"（安全），这些依赖点
       * 显式传 `allowNonZero: true` 表示"我自己检查 code"。
       * 这样新代码默认安全，老代码的行为被逐一显式承认，不是静默例外。 */

### 原第 505-509 行（下方代码：`const { sanitizeCmdError } = require('./lib/cmd-sanitize');`）

/* 命令行脱敏：execFile 的 err.message 是**完整命令行**。
 * 7z 只支持 -p<密码> 一种传参方式，密码必然会出现在 argv 里，
 * 也就必然出现在 err.message 中。这个 message 会经 handle() 原样返回渲染层，
 * 渲染层再 toast 出来 —— 等于把密码弹在屏幕上。
 * 这里统一把 -p<非空白> 与 password= / token= 之类抹成 ***。 */

### 原第 516-521 行（下方代码：`async function psSoft(script, timeout = 30000) {`）

/* 【容错的 ps：拿不到结果时不抛完整命令行】
 * runCmd 在「非零退出且无 stdout」时会 reject，而 err.message 是**整条命令行**
 * （execFile 的原样拼接）。系统还原点的查询在「没有还原点 / 系统保护未启用」
 * 时就正是这种形态 —— 直接抛出去会把一条几百字符的命令弹到界面上（实测截图
 * 里就是一行 "Command failed: powershell.exe ... Get-ComputerRestorePoint"）。
 * 这里把失败折叠成 failed:true，由调用方给出人话提示。 */

### 原第 532-535 行（下方代码：`async function uniqueTarget(root, relName) {`）

/* 生成不覆盖的目标路径：已存在则自动加序号。
 * 借鉴 YourCatFileAssistant「已存在的文件不覆盖，按序号生成新名称」的做法，
 * 供目标体积压缩与归档解压共用。
 * relName 来自压缩包条目等外部输入，必须挡住路径穿越（..）和绝对路径。 */

### 原第 549-562 行（下方代码：`async function moveFile(src, dst) {`）

/* 把文件「搬」到目标路径，跨卷时自动退回「复制 + 删除源」。
 *
 * 【为什么需要它】Windows 上 fsp.rename 跨卷直接抛 EXDEV（跨设备链接不允许）。
 * 本应用大量流程是「在 %TEMP% 里生成成品 → 提交到用户选的输出目录」，
 * 而输出目录经常在 D:/E:（系统盘之外正是「处理大文件」最需要的地方）。
 * 用裸 rename 的话，这类流程在最后一步、成果已经生成完的时候才失败 ——
 * 既白等了整轮处理，失败路径还常常顺手把临时目录删掉，连成果一起没了。
 *
 * 只在 EXDEV 时复制；其它错误（权限、占用、目标已存在）照旧抛，
 * 不掩盖真正的原因。复制成功后才删源，避免「源删了、目标没写成」。
 *
 * @param {string} src 现有文件
 * @param {string} dst 目标路径（调用方负责保证不覆盖）
 */

### 原第 570-573 行（下方代码：`if (st.isDirectory()) {`）

      /* 【copyFile 只能搬文件，搬目录会 EPERM（实测）】
       * env-manager 安装时 moveFile 的源是「解压出来的目录」，一旦
       * HEHE_TEST_DATA/挂载点/符号链接导致跨卷，走旧分支必失败，
       * 回滚那一步同样失败 → 安装半残。目录必须用递归复制。 */

### 原第 581-583 行（下方代码：`const rmErr = await fsp.rm(src, { recursive: true, force: true }).catch((e) => e);`）

        /* 【源删不掉不能静默当成功】原来这里 .catch(() => {}) 直接吞掉：
         * 源被占用时调用方拿到 {moved:true}，以为已经搬走，源其实还在（双份）。
         * 不改 moved/copied 语义（打断调用方更糟），但如实带上 srcLeftBehind。 */

### 原第 603-613 行（下方代码：`function isOwnTempName(name) { return tempNames.isOwnTempName(name); }`）

/* 本应用在系统临时目录里创建的临时产物（统一 hehe- 前缀）。
   自动清理只允许碰这些文件，绝不能整目录清空——%TEMP% 是全机器共享的，
   里面还有别的程序正在使用的文件，整目录删除会导致它们崩溃或丢数据。

   【白名单已经搬到 lib/temp-names.js —— 不要再往这里加正则】
   原来的问题是：生成临时名的字符串散落在十几处，白名单却靠这里的**手写正则**
   描述 —— 两份独立事实，只能靠人肉同步。真实事故：.hehe-7zx-* 带前导点，
   白名单写成 ^hehe-7zx-（不带点），于是那个暂存目录永远匹配不上，
   7z 解压崩溃后永久残留、而「清理临时文件」扫不到它。
   现在生成函数与白名单在同一个模块里，scripts/test-temp-names.js 会逐个验证
   「每个生成函数产出的名字都能被白名单命中」—— 新增产物忘登记时测试立刻红。 */

### 原第 616-625 行（下方代码：`const PS_PATH_BATCH = 60;`）

/* 批量 PowerShell 查询的分块大小（公共常量，放在文件靠前处）。
 *
 * 【为什么必须分块】把几百个路径拼成一个数组字面量一次传进去会撞上
 * Windows 命令行上限（约 32767 字符），Node 直接抛 spawn ENAMETOOLONG，
 * PowerShell 根本没启动。实测：单路径 91 字符时，500 个就超限。
 * 每块 60 个路径：即便单个路径 200 字符也只占 1.2 万字符，留足余量。
 *
 * 使用者：link:scan（取 LinkType）、linkNatures（判链接性质）、
 * rmQueryLockers（Restart Manager 查占用 —— 这条曾经漏了分块，
 * 200 个深路径直接 ENAMETOOLONG，占用查询整个失效）。 */

### 原第 629-634 行（下方代码：`const CAP_TEXT = {`）

/* ---------------- 高危功能开关 ----------------
   高危 = 可能造成数据丢失或系统级不可逆影响（删文件、清空回收站、杀进程、
   改 hosts、重启系统…）。这类能力默认关闭，必须先在「设置 → 高危功能」里
   显式开启才能使用。
   门禁放在主进程而不是渲染层：渲染层的 if 只是界面约束，任何一次误改或
   绕过都可能让删文件的 IPC 直接生效。主进程这里是最后一道闸。 */

### 原第 635-642 行（下方代码：`const CAP_TEXT = {`）

/* 【高危能力的名称与描述是双语的，且必须留在主进程】
 * 这些名字会出现在三个地方：
 *   1) 设置页的能力清单（渲染层直接显示 dangerous:list 的结果）
 *   2) 门禁拒绝时的错误文案（dangerousDenied 在主进程生成）
 *   3) 部分锁工具顶部的提示卡（渲染层复述「哪一项被锁」）
 * 早期只有中文，托盘修了、这里没跟上：英文界面下「设置 → 高危功能」
 * 整页中英混排（分区标题是英文，每一项能力名却是中文）。
 * 语言用渲染层通过 app:set-lang 传过来的 uiLang，与托盘同一份。 */

### 原第 653-655 行（下方代码：`'dir-move': ['目录搬家（建链接替身）', '把目录搬到别处并在原位置建目录联接；失败时可能留下坏链接'],`）

    /* 目录搬家最坏的结果是「源目录删了、链接是坏的、数据在别处」——
     * 用户会以为文件丢了。中间态（已改名但链接没建成）尤其危险，
     * 所以它必须是独立的高危能力，不能借用 file-delete。 */

### 原第 658-659 行（下方代码：`'restore-point-delete': ['删除系统还原点', '删除卷影副本（系统还原点）；不可恢复，且会同时清掉该卷上的其它卷影副本'],`）

    /* 还原点删除会连带清掉该卷上的其它卷影副本（备份软件、文件历史也可能用），
     * 且不可恢复 —— 所以它是独立能力，不借用 file-delete。 */

### 原第 661-663 行（下方代码：`'shell-command': ['自定义 Shell 命令', '执行自定义 CMD / PowerShell 或任意外部程序（命令收藏页及自定义命令）；工具内置系统命令不受影响'],`）

    /* EXEC.RUN / EXEC.STREAM 只默许工具内置的系统命令（ping/tracert/netstat/
     * taskmgr/shutdown 等，且强制走 System32 绝对路径）；任意 CMD/PowerShell
     * 命令行与第三方程序需要显式开启本能力，避免渲染层一旦被注入即可任意执行。 */

### 原第 692-693 行（下方代码：`const DANGEROUS_CAPS = {};`）

/* 用取值器而不是快照：语言切换后同一处代码（dangerousDenied / dangerous:list）
 * 立刻给出新语言的文案，不需要重建这个对象。 */

### 原第 707-714 行（下方代码：`'fs:rename': 'file-delete',`）

  /* 【fs:rename 为什么也归到 file-delete】
   * 它是一个「移动文件到任意位置」的原语：可以把自己的文件搬进 Startup 实现自启，
   * 也可以在 overwrite=true 时覆盖目标同名文件（等于删掉了目标那份）。
   * 语义上它就是「删除 + 新建」的组合，而同一批写盘通道
   * （fs:write-text / fs:write-file-b64 / fs:merge-parts / zip:compress）
   * 都走 checkOverwritable 闸门，唯独它既没闸门、也不在门禁表里 ——
   * 等于一个不受任何高位约束的任意外写入口。
   * 现在两者都补上：目标路径过 checkOverwritable，通道归 file-delete 门禁。 */

### 原第 717-723 行（下方代码：`'fs:clean-junk': 'junk-clean',`）

  /* 曾经还有一条 'clip:gc-images': 'file-delete'。
   * 那个通道已经删了（孤图清扫改成启动时走 sweepClipImages()），
   * 但门禁表里留了这一行 —— 门禁是「通道名 → 能力」的映射表，
   * 条目指向一个不存在的通道时不会报错，只会永远不被查到。
   * 它不会造成安全漏洞，但会让「表里有多少条、对应多少通道」这种
   * 对账永远差一条，也让后来者以为还有这么个入口可用。
   * 现在由 test-ipc-channels 强制对账（表里每条都必须真注册过），删掉才绿。 */

### 原第 739-740 行（下方代码：`'dir:move': 'dir-move',`）

  /* 目录搬家会复制/改名/建链接/删备份，最坏情况是「数据在别处、链接是坏的」，
   * 单独一个能力，不能借用 file-delete */

### 原第 742-747 行（下方代码：`'acl:repair': 'acl-repair',`）

  /* 【权限修复必须走门禁】
   * 早期 DANGEROUS_CAPS 里声明了 acl-repair，但没有任何通道映射到它，
   * TOOL_DANGEROUS_CAPS 里也没有这个工具 —— 结果是设置页的开关拨了不生效、
   * 工具卡片不标红、只要以管理员运行就能直接调 acl:repair。
   * 而「改所有者 + 递归放宽整棵子树的权限」是这批功能里影响面最大的一个
   * （对目录递归就是一次性放开其下所有条目），所以它不能只靠「用户看得见」。 */

### 原第 755-756 行（下方代码：`const GATE_TEXT = {`）

/* 门禁拒绝文案也要双语：它会直接弹在界面上（toast / 错误提示）。
 * 只翻能力名是不够的 —— 整句「…属于高危功能，已默认关闭…」同样是中文。 */

### 原第 765-769 行（下方代码：`const GATE_ADVICE = {`）

/* 门禁拒绝时的「下一步该做什么」。
 * 与 dangerousDenied 分开成两个函数，是因为它们回答的是不同问题：
 *   前者说「为什么被拦」，后者说「怎么才能用」。
 * js/api.js 会把 advice 拼在错误文本后面（errText 里 `msg + '\n建议：' + advice`），
 * 所以这里给一句可直接照做的操作路径，不要重复上面那句。 */

### 原第 797-801 行（下方代码：`'batch-rename': ['file-delete'],`）

  /* 【批量重命名 / 批量改后缀 也依赖 file-delete】
   * fs:rename 归到 file-delete 门禁之后（见 CAP_GATED_CHANNELS 的说明），
   * 这两个工具就成了"必须开启该能力才能用"的功能。若不在这里登记，
   * 设置页的开关拨了不生效、工具卡片也不标红 —— 用户看到的是
   * 「功能点了没反应」，而不是「需要先开启高危能力」。 */

### 原第 820-821 行（下方代码：`'restore-points': ['restore-point-delete']`）

  /* 还原点工具里「列出 / 创建 / 启用保护」都是无害的，只有删除要能力；
   * 因此它进 DELETE_ONLY_TOOLS（部分锁定），不整页锁死。 */

### 原第 902-904 行（下方代码：`additionalArguments: ['--hehe-packaged=' + (app.isPackaged ? '1' : '0')]`）

        /* 与主窗口/标尺/贴图/截图窗保持一致：preload 的 isDev 完全依赖这个注入，
         * 漏掉就按开发态处理。splash 目前没用 isDev，但这是隐患 ——
         * 一旦 splash.js 以后要按打包态分支，就会静默走错分支。 */

### 原第 952-963 行（下方代码：`const showWindowAfterSplash = WindowShow.createShowWindowAfterSplash({`）

/* 【为什么不能「先淡出、等 260ms、再显示主窗」】
 * 原来这里发 splash:done 之后 setTimeout(reveal, 260)，而 reveal 里才 win.show()。
 * 于是那 260ms 里启动窗正在淡出，主窗却还没显示 —— 用户看到的就是
 * 「弹窗没了，中间空一下，主界面才冒出来」。实测用户明确反馈了这个空档。
 *
 * 正确顺序是反过来的：
 * 1) 先 win.show()：主窗渲染层在 ready-to-show 时就已经画好了，
 *    它在启动窗下面，不会打断淡出观感；
 * 2) 再发 splash:done 让启动窗淡出（启动窗是 alwaysOnTop，仍盖在上面）；
 * 3) 淡出结束销毁启动窗 —— 此时它底下已经是完整的主界面。
 * 这样启动窗消失的那一帧，主界面必然已经就位，不存在空白。
 */

### 原第 975-990 行（下方代码：`function hardenWindow(w) {`）

/* ============================================================
 * 窗口安全加固：每个 BrowserWindow 建好后都必须走一遍
 *
 * 【为什么必须有】Electron 的默认行为里有两件事是"全开"的：
 *   ① 权限请求默认批准（官方文档：可以设置 handler 覆盖"默认全部授予"）
 *   ② window.open() 默认新建一个继承 webPreferences 的 BrowserWindow
 *
 * 本项目的页面只加载本地 file://，但**渲染的是大量用户可控文本**
 * （Markdown 预览、笔记、OCR 结果、diff、日志查看）。任何一处漏掉净化
 * 都可能变成：开出一个不受控的新窗口，或者申请到地理位置/MIDI 这类
 * 与本应用毫无关系的权限。
 *
 * 【为什么不逐个手写】主进程有 5 处以上 new BrowserWindow
 * （主窗、独立工具窗、标尺、贴图、截图、离屏 PDF）。逐处写必然漏一处，
 * 而漏的那处不会有任何提示。收成一个函数，新建窗口时照抄一行。
 * ============================================================ */

### 原第 994-995 行（下方代码：`w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));`）

    /* ① 一律拒绝新开窗口。需要"点链接开浏览器"的地方走 SHELL.OPEN_URL
     *    （它只允许 http/https，见 ipc/fs-ops.js）。 */

### 原第 1001-1002 行（下方代码：`const ses = w.webContents.session;`）

    /* ③ 权限：三重最小授权（页面 + 权限类型 + 媒体类型）在 window-security
     *    里统一判定；media 只给主 index.html 的 video，辅助窗和音频一律拒绝。 */

### 原第 1015-1016 行（下方代码：`const CRASH_LOOP_WINDOW_MS = 2 * 60 * 1000;`）

/* 崩溃循环保护（见 createWindow 里 render-process-gone 的说明）。
 * 时间戳只在内存里：应用重启即清零，这是对的 —— 每次启动都该有一次自愈机会。 */

### 原第 1025-1027 行（下方代码：`autoReloadTimes = [];`）

  /* 新窗口 = 新的一次自愈机会。崩溃循环保护把窗口销毁后，
   * 用户从托盘「显示主界面」会走到这里 —— 不重置的话第一次再崩就直接放弃重载，
   * 用户看到的是又一次白屏却没有任何自动恢复。 */

### 原第 1030-1033 行（下方代码：`const packagedArg = '--hehe-packaged=' + (app.isPackaged ? '1' : '0');`）

  /* preload 在渲染进程里拿不到 app（typeof app === 'undefined'，
   * 直接读 app.isPackaged 会抛 TypeError 并被兜底成 isDev=true，
   * 于是打包版也当自己是开发态、测试钩子常驻）。
   * 这里由主进程判断好，通过 additionalArguments 注入给 preload 读。 */

### 原第 1058-1071 行（下方代码：`win.webContents.on('render-process-gone', (e, details) => {`）

  /* 渲染进程崩溃（OOM / 被杀 / asar 被动过）在主进程这边只有一个事件，
   * 界面上表现为「整片白了」或「窗口没了」。这里必须落盘：
   * 渲染进程自己的 console 随进程一起消失，之前什么都留不下。
   *
   * 崩溃后 Electron 会留下一个"死掉"的 webContents。不去 reload 的话，
   * 用户看到的就是一张永久白屏的窗口 —— 那正是最让人困惑的状态。
   * 所以这里记录后主动 reload 一次（只是恢复界面，不重放导致崩溃的操作）。
   *
   * 【必须防崩溃循环】reload 会重新执行整个渲染层。若崩溃是「一加载就崩」
   * （打包后的 asar 损坏、某个注入的脚本必抛、wasm 初始化失败），
   * 1200ms 后重载 → 再崩 → 再重载……窗口无限闪烁、CPU 打满，
   * 而每轮都往崩溃日志里追加一条，用户唯一的线索是日志被刷屏。
   * 2 分钟内自动重载超过 3 次就不再重载：窗口保持崩溃后的状态，
   * 用户可以从「设置 → 崩溃日志」看到原因并重启应用，而不是看着它闪。 */

### 原第 1095-1098 行（下方代码：`try { if (win && !win.isDestroyed()) win.destroy(); } catch (err) {}`）

      /* 【把死窗口关掉，别留一片白给用户】
       * 不销毁的话，托盘「显示主界面」只会把这张白屏窗口再 show() 出来，
       * 用户以为软件坏了。destroy 后 win=null（closed 里会取消它名下的任务），
       * 下一次托盘点击走 createWindow —— 新窗口、计数清零，重新给一次机会。 */

### 原第 1114-1116 行（下方代码：`warmUpNow();`）

    /* 【首屏加载完就排预热】此时用户刚看到界面、还没开始点东西，
     * 是最适合在后台填缓存的时机。warmUp 内部再延迟 3 秒并串行执行，
     * 不会抢首屏资源（实测首屏本身只需 415ms）。 */

### 原第 1127-1128 行（下方代码：`try { jobs.cancelOwnedBy(win.webContents.id); } catch (err) {}`）

    /* 主窗销毁时把它名下的在飞任务一并取消，避免 app.quit 之前
     * 还有 ffmpeg/下载等进程继续跑（R24-19）。 */

### 原第 1137-1141 行（下方代码：`const TRAY_I18N = {`）

/* 主进程侧没有 i18n 体系（渲染层的 js/i18n.js 只在窗口里跑）。
 * 托盘菜单和系统通知是主进程自己画的，所以这里放一份**极小的**双语表，
 * 只覆盖托盘与通知用到的几条文案。语言由渲染层通过 app:set-lang 传过来，
 * 切换语言时会重新建菜单 —— 否则英文用户看到的中文托盘菜单永远不跟着变。
 * 新增托盘项时请同时补两套文案，不要只写中文。 */

### 原第 1170-1175 行（下方代码：`handle(CH.APP.SET_LANG, (e, lang) => {`）

/* 渲染层切换界面语言时通知主进程，让托盘菜单跟着换。
 * 只重建托盘菜单，不动别的状态。语言值不认识时保守回中文。
 *
 * 【写完必须广播】托盘只是主进程自己画的那一半；语言真正的消费者是各窗口的
 * 渲染层。不广播的话，主窗切成英文后，已经打开的独立工具窗口仍是中文 ——
 * 而它是用户刚刚从这里拖出去的，两秒之内就看到两种语言。 */

### 原第 1189-1190 行（下方代码：`handle(CH.APP.SET_TRAY_ACTIONS, (e, ids) => {`）

/* 设置页保存托盘快捷项后，主进程按同一份 TrayActions 清单重建菜单。
 * 这里只重建托盘，不广播 UI 偏好 —— 快捷项只影响主进程自己的菜单。 */

### 原第 1228-1233 行（下方代码：`function readCpuTimes() {`）

/* ---------------- cpu sampler ----------------
 * 【只枚举一次】原实现每次采样要跑三遍 os.cpus()：
 * sampleCpu() 里一遍、接着 interval 里又两遍 reduce。
 * os.cpus() 会枚举所有逻辑核心并构造对象数组，在 32 核机器上开销不小，
 * 而且每 1.5 秒一次。
 * 现在一次枚举同时算出「当前总量」与「给下次用的基线」。 */

### 原第 1254-1258 行（下方代码：`const memPct = totalMem > 0 ? Math.round((1 - freeMem / totalMem) * 1000) / 10 : 0;`）

  /* 【memPct 必须在数据出口夹住】os.totalmem() 极端情况下会返回 0
   * （虚拟化环境 / 受限容器），`1 - 0/0` 是 NaN，Math.round(NaN) 还是 NaN，
   * 一路推到状态栏就是「内存 NaN%」。硬件页（js/tools/sys-tools.js）对同一份
   * 数据早就做了 `memTotal > 0` 的防御 —— 同一个数字两个界面一个防一个不防，
   * 说明防线放在了使用点而不是出口，这里统一收到出口。 */

### 原第 1264-1270 行（下方代码：`function senderWindow() {`）

/* 【窗口控制必须作用于「发起调用的那个窗口」】
 * 这三个通道原来直接操作主窗 win。独立工具窗口出现之后，
 * 用户点独立窗上的最小化，被最小化的是**主窗** —— 独立窗纹丝不动，
 * 看起来像按钮坏了；点关闭则关掉主窗，而用户想关的是手上这个。
 *
 * 优先按 ALS 上下文取发起者（BrowserWindow.fromWebContents），
 * 取不到才退回主窗 —— 托盘、快捷键这些没有调用者的路径仍然走主窗。 */

### 原第 1285-1301 行（下方代码：`handle(CH.WIN.THUMBNAIL, async (e, rect) => {`）

/* 截取调用方窗口的内容区，缩成小图给标签拖拽做跟手预览。
 *
 * 【为什么需要它】浏览器拖标签时会跟着一个页面缩略图，用户立刻明白
 * "我正在搬运这个东西"。只让标签变半透明的话，拖动过程中没有任何
 * 东西跟着鼠标，观感是"拖了一下、松手后别处冒出个窗口"。
 *
 * 【为什么在主进程做，不在渲染层用 html2canvas】
 * 渲染层拿不到自己的像素（contextIsolation + 无 nodeIntegration）。
 * 而 webContents.capturePage 是主进程 API，且**实测很快**：
 * 区域截图预热之后 5ms（全窗口 15ms），缩到 360px 宽后约 14KB 的 data URL。
 * 一次截图的开销远低于拖拽时每帧移位的开销，不会让拖动变卡。
 *
 * @param {{x:number,y:number,width:number,height:number}} [rect]
 *   内容区在窗口内的 DIP 矩形；不传则截整窗。
 * @returns {Promise<string|null>} data:image/png;base64,… ；失败返回 null
 *   （不做成抛错：拖拽预览拿不到图是可以接受的降级，不该打断拖拽本身）
 */

### 原第 1310-1311 行（下方代码：`const sz = img.getSize();`）

    /* 缩到 360px 宽：够看清是哪个工具页，又不至于让 IPC 传几百 KB。
     * 高度按比例，不裁剪 —— 预览图长宽比与真实页面一致才像"缩略图"。 */

### 原第 1322-1325 行（下方代码：`handle(CH.STORE.HEALTH, () => ({`）

/* 让渲染层知道「这次是从默认值起来的」。
 * 不加这条的话，用户只会看到笔记/收藏/剪贴板历史全空了，却不知道
 * 是数据文件损坏、也不知道原文件已被另存到哪 —— 只会以为程序把数据弄丢了。
 * 正常启动时 storeLoadFailed 为 false，界面不受任何影响。 */

### 原第 1330-1332 行（下方代码：`writeBlocked: storeLoadFailed,`）

  /* 损坏态下主进程已停写（见 flushStore 开头的写保护）：渲染层据此把提示
   * 从「原文件已另存」升级为「已停止写入，请修复后重启」，否则用户会以为
   * 还能继续用，只是数据空了。 */

### 原第 1344-1351 行（下方代码：`StoreSchema.writableKeyParts(key);`）

  /* 【白名单，而不是黑名单】见 lib/store-schema.js。
   * 原来这里拦的是几个已知危险键（updateCache / envInstalled / dangerousCaps…），
   * 其余键无论叫什么、写多深都放行 —— 新加主进程专属键时忘了登记就是一条旁路，
   * 页面还能凭空造键把数据文件撑脏。现在反过来：没在白名单登记的一律拒绝，
   * 主进程专属键（envInstalled → ENV.CLEAN/REMOVE 按其中 dir 删文件、
   * settings.dangerousCaps → 高危通道门禁、ffmpegPath/ffprobePath → spawn 路径）
   * 仍走各自的专用通道，那里有参数校验与 UI 确认。
   * 抛错带 code（STORE_KEY_* / STORE_MAIN_OWNED），调用方不必匹配中文文案。 */

### 原第 1356-1360 行（下方代码：`if (typeof key === 'string' && key.startsWith('settings.prefs')) broadcastUiPrefs();`）

  /* 【偏好值改动要广播给所有窗口】
   * 主窗口改 set，独立工具窗口的 Prefs 缓存不会自动更新 —— 用户会认为
   * 「设置没生效」。广播一次，各窗口重跑 Prefs.applyFromStore。
   * 只对 settings.prefs* 这一个命名空间广播：其它 store 键（笔记、
   * 剪贴板历史、缓存）改动极其频繁，全广播会把 UI 打满。 */

### 原第 1364-1365 行（下方代码：`let toolWindows = [];`）

/* store:remove 已移除：全项目没有任何调用方（渲染层只删收藏/历史时用的是
 * store:set 置空）。js/api.js 的浏览器模拟分支曾保留它，也一并删掉。 */

### 原第 1366-1382 行（下方代码：`let toolWindows = [];`）

/* ============ 独立工具窗口（v0.6.0）============
 * 渲染层把标签拖出标签栏时调用它，把该工具弹成一个独立窗口。
 *
 * 【为什么复用 index.html 而不是另做一个 tool.html】
 * 工具页依赖整套外壳：js/ui.js 的组件、Registry、i18n、channels 常量表、
 * JobPrefix、i18n 工具正文表…… 另做一个页面就要复制这 20 多个 <script>，
 * 两份迟早分叉（改了一条通道常量、独立窗仍是旧的）。复用同一个页面 +
 * 一个 standalone 启动参数，加载的是同一批文件、同一个启动路径。
 *
 * 【用 query 参数而不是 additionalArguments】
 * additionalArguments 在 preload 里读（process.argv），
 * 而"要打开哪个工具"是渲染层的事，preload 不该知道。
 * 用 loadFile 的 query 传 tool / standalone，渲染层启动时读 location.search。
 *
 * 【独立窗口不继承主窗口的标签栏状态】
 * 它就是"一个工具占一个窗口"，没有标签栏、没有侧边栏，只有标题栏 + 工具页。
 * 这样拖出去之后用户得到的是一个干净的专注窗口，而不是一个缩小版主窗。 */

### 原第 1387-1388 行（下方代码：`for (const w of toolWindows) {`）

  /* 同一个工具已经弹出去过：聚焦那一个，而不是开第二个。
   * 用户拖出去两次通常是不确定"上次成没成"，再开一个反而更乱。 */

### 原第 1397-1398 行（下方代码：`width: 900, height: 640, minWidth: 560, minHeight: 420,`）

    /* 比主窗小一圈：它是"一个工具"，不需要主窗那么大的画布。
     * 宽高给得够放常见的表单 + 结果区。 */

### 原第 1403-1408 行（下方代码：`title: toolNames.toolTitle(toolId, uiLang),`）

    /* 【标题必须带上工具名】原来所有独立窗口都叫「核核工具箱」：开三个之后，
     * 任务栏与 Alt+Tab 里是三个同名条目，只能靠缩略图辨认哪个是哪个。
     * 名字从 lib/tool-names.js 取 —— 主进程读不到渲染层的注册表（js/tools/*
     * 是浏览器脚本，require 会立刻 TypeError），而给 100 多个工具文件加 UMD
     * 适配只为拿一个名字，不值得。两张表由 scripts/test-tool-window-title.js
     * 守着一致性，新增工具漏登记会直接红。 */

### 原第 1419-1421 行（下方代码：`let wcId = null;`）

  /* 【窗口的 webContents id 要在创建时记下来】'closed' 触发时 webContents
   * 已经销毁，那时 getWebContents() 拿不到 id —— 而没有它就无法判断
   * 「哪些任务是这个窗口发起的」。 */

### 原第 1428-1434 行（下方代码：`const killed = jobs.cancelOwnedBy(wcId);`）

    /* 【关窗必须连带取消它启动的任务，否则任务变孤儿、事件漏到主窗口】
     * 用户关掉正在跑 ffmpeg 的独立窗口，任务却继续在后台跑：
     *   · 没有任何 UI 能再取消它（jobId 已随窗口消失）；
     *   · 之后每条 job:stream 都会命中 send() 的"调用者已销毁"那一档，
     *     要么被丢弃、要么（在老代码里）漏到主窗口，被主窗同工具页的
     *     JobPrefix 认领成自己的任务 —— 进度条乱跳、结束时弹「完成」。
     * 归属是在 jobs.set 时打上的（见 lib/job-owner.js），这里按 id 清账。 */

### 原第 1443-1445 行（下方代码：`handle(CH.APP.SET_THEME, (e, mode) => {`）

/* 主题：nativeTheme 是系统级开关，改完各窗口的 CSS 却不会自动跟着变 ——
 * 它们看的是自己 documentElement 上的 data-theme。所以必须广播。
 * 返回值带上最终明暗，调用方（主窗）不用再猜 'system' 解出来是什么。 */

### 原第 1447-1448 行（下方代码：`nativeTheme.themeSource = (mode === 'light' || mode === 'dark' || mode === 'system') ? mode : 'system';`）

  /* nativeTheme.themeSource 只接受 system/light/dark；损坏的 store 或
   * 直接构造的 IPC 传别的值会在 setter 里抛错，把设置页整个打断。 */

### 原第 1460-1468 行（下方代码：`let latestCancelable = null;`）

/* 【跨域共享状态，必须留在 main.js】
 * 「只允许取消最近一个可取消任务」是全局约定：exec / 全局文件搜索 /
 * 文件内容搜索 / 7z 等域都会写它，「取消当前任务」通道读它。
 * 各域通过注入的 setLatestCancelable 写同一份。
 *
 * 【为什么这行需要压制】本文件里它是「只写不读」：各 ipc 模块通过
 * setLatestCancelable 回调写入同一份。静态分析看不到"被闭包写入"，
 * 所以 ESLint 认为它从未被使用。删掉它会让所有回调写到不存在的变量上。
 */

### 原第 1472-1478 行（下方代码：`handle(CH.APP.CRASH_INFO, () => {`）

/* ---- 崩溃日志的界面入口 ----
 * 只读为主，不需要门禁（清空也只删 logs/ 下的 crash*.log，不碰用户数据）。
 * 四个通道：
 *   info   上次是否异常退出 + 日志文件列表（设置页显示一行摘要）
 *   read   最近一条日志的尾部（用户点「查看」时按需读，不预热）
 *   reveal 在文件管理器里定位日志目录（用户要发给开发者）
 *   clear  清空已有日志（会话标记是另一套语义，不受影响） */

### 原第 1511-1518 行（下方代码：`handle(CH.DIALOG.OPEN, async (e, opts = {}) => {`）

/* 【对话框必须归属「发起调用的那个窗口」】
 * 原来写死 dialog.showOpenDialog(win, …)：独立工具窗口里点「选择文件/保存文件」
 * 时，对话框挂在主窗上 —— 不居中于发起它的窗口、不是它的模态子窗口，
 * 用户还能继续点独立窗，容易连点出好几个对话框。
 * 这与 WIN.MINIMIZE/MAXIMIZE/CLOSE 的 senderWindow() 修复是同一类问题
 * （窗口控制按发起者路由、dialog 漏了），也与 ipc/media-ffmpeg.js 的
 * ffmpeg:pick 用的 ctx.win getter 同理。
 * 优先按 ALS 上下文取发起窗口；托盘/定时这类无调用者的路径退回主窗。 */

### 原第 1531-1532 行（下方代码：`handle(CH.TEXT.DETECT_ENCODING, async (e, input, opts = {}) => {`）

/* dialog:message 已移除：全项目无调用方（需要确认时用渲染层的 confirmBox，
 * 需要系统原生提示时走 dialog:save / dialog:open 那条线）。 */

### 原第 1534-1542 行（下方代码：`handle(CH.TEXT.DETECT_ENCODING, async (e, input, opts = {}) => {`）

/* ================= IPC: 乱码修复 / 编码探测 =================
 * 中文 Windows 上最常见的三种乱码（锟斤拷、GBK 当 UTF-8 读、
 * UTF-8 当 latin1 读）都在这里处理。核心逻辑在 lib/mojibake.js。
 *
 * 输入有两种形态：
 *   - 用户粘贴的一段乱码文本（字符串）
 *   - 一个文件（原始字节，探测最准）
 * 两者都走同一条分析链，返回排序后的候选 + 每条的分数。
 */

### 原第 1554-1564 行（下方代码：`const shaped = cands.slice(0, 6).map((c) => Object.assign({}, c, {`）

    /* 【把候选统一成 from/to 形状再返回】
     * lib 里 detectEncodings 的字段是 encodings/label/text/score（见
     * lib/mojibake.js 的签名注释；那个字段名叫 encodings 是历史拼写，
     * 有测试与外部引用，不在主进程这边改名）。
     * 而渲染层读的是 from/to —— 早期直接把原始对象透出去，于是文件模式的
     * 「最可能的结果」显示「? → ?」、候选表的「转换」列全是「? → ?」、
     * rowKey 全为空串，真正有用的编码名一个字都没显示出来。
     * 文件模式存在的意义就是告诉用户「这文件其实是 GBK」，所以这里补上：
     *   from = '原始字节'（文件模式没有「从某个编码解过来」这一步，是原始字节换解码器）
     *   to   = label（真正要显示的东西）
     * 同时保留 label / encodings 原字段，外部若有引用不受影响。 */

### 原第 1578-1585 行（下方代码：`const textIn = String(input);`）

  /* 文本形态。
   * 【锟斤拷这类乱码以前只能识别、修不了】
   * 标准解法是「按源编码把字符编回字节 → 按目标编码解」，而 Node 只有
   * UTF 系列的编码器（GBK/Big5 只能解不能编），这条链一直缺着。
   * 现在把主进程的 ps() 注入给 lib：.NET 的 GetEncoding(936) 就是 CP936，
   * 一次 PowerShell 进程算完所有需要的源编码（逐条起进程要好几秒）。
   * 文本过长会撞上命令行长度上限，超过就跳过并如实说明 ——
   * 不能悄悄退回「无候选」，那会让用户以为这条修复路径不存在。 */

### 原第 1600-1604 行（下方代码：`handle(CH.TEXT.CAN_REENCODE, async (e, text, enc) => {`）

/* 把「按某个编码解码后」的文本再按另一个编码编回去 —— 用于「我想换成 GBK
 * 存盘」这类需求。Node 只内置 UTF 系列的编码器，其它编码要靠系统编码器
 * （mojibake.encodeTextMany 那条路，乱码修复已经在用），但「另存为该编码」
 * 这个功能尚未提供 —— 所以这里只给**判定**，不假装能转。
 * 判定本身仍是有用的：含 U+FFFD 的文本任何转码都救不回来。 */

### 原第 1619-1620 行（下方代码：`function beginFactoryReset() {`）

/* 恢复出厂设置：先停掉待写盘的定时器并同步 flush，再封锁后续写盘。
 * 这段顺序是安全边界的一部分，抽成具名函数，避免注册行变成一行难读的长句。 */

### 原第 1633-1642 行（下方代码：`const OWN_WRITE_CHANNELS = { [CH.FS.WRITE_TEXT]: 0, [CH.FS.WRITE_FILE_B64]: 0, [CH.FS.MERGE_PARTS]: 1 };`）

/* ================= IPC: fs / hash / crypt / split / dedupe / zip =================
 * 28 个通道全部搬到了 ipc/fs-ops.js（任务 7）。
 * 搬运方式：整段照抄，只有 ++jobSeq → ctx.nextJobSeq()、latestCancelable = X →
 * setLatestCancelable(X) 这两类机械替换，与 dir-acl-links / media-ffmpeg 同构。
 *
 * 【为什么这几个函数从模块里取回来】writeFileAtomic / dirSizeFast / walkDir /
 * uniqueTarget / isOwnTempName 定义在被搬走的那一段里，但本文件的其他域也在用
 * （例如 hosts 兜底要用 writeFileAtomic、垃圾扫描要用 isOwnTempName）。
 * 与其复制一份回去让两份实现分叉，不如让模块反向导出、这里解构取用。
 */

### 原第 1643-1647 行（下方代码：`const OWN_WRITE_CHANNELS = { [CH.FS.WRITE_TEXT]: 0, [CH.FS.WRITE_FILE_B64]: 0, [CH.FS.MERGE_PARTS]: 1 };`）

/* 【fs 域专用的一层：写盘成功后登记「这是本应用写的」】
 * 判据与用途见 lib/own-files.js（fs:own-delete / fs:own-rename 只放行登记过的路径）。
 * 只包给 fs 域，不动全局 handle 包装 —— 门禁 / ALS / 结构化错误都在那一层，
 * 混进去会让「所有通道都依赖 fs 域的登记表」。
 * 通道 → 路径是第几个参数。 */

### 原第 1675-1676 行（下方代码：`const copyTreeImpl = copyTree;`）

/* schedFire 里的「定时备份」用它 —— 与手动备份走同一份实现，
 * 避免「手动成功、定时失败」这种最难查的分叉。 */

### 原第 1679-1684 行（下方代码：`function psSingleQuote(s) { return "'" + String(s).replace(/'/g, "''") + "'"; }`）

/* 【PowerShell 单引号转义，全应用只有这一份】
 * 被 env-manager / sys-info / 更新域 / 检查更新入口等多处使用。
 * 写错就是命令注入（值里有单引号时逃逸出去），所以不许各域抄一份。
 * 它原先定义在「检查更新」域内，那个域搬走后 main.js 的使用点全部未定义 ——
 * 启动直接 ReferenceError。这类「基础工具函数」必须留在顶层。
 */

### 原第 1688-1689 行（下方代码：`require('./ipc/env-manager')(ipcCtx, {`）

/* 与 fs-ops 同一个纪律：门禁/推送/任务表都由 main 注入，模块不自己实现。
 * downloadToFile 是函数声明（文件后面），此处引用靠提升，注册阶段不会真正调用。 */

### 原第 1701-1708 行（下方代码：`const execIpc = require('./ipc/exec-process')({`）

/* 本域已搬到 ipc/exec-process.js：运行命令 / 结束进程 / 进程快照 / 电源命令门禁。
 *
 * 【jobSeq / lastProcSnap 为什么用 getter/setter 包装】
 * 它们在 main.js 里是 let 变量，值会变（自增 / 重新赋值）。
 * 直接传值只是拿了一份快照，模块里自增后 main.js 这份不会跟着变 ——
 * 表现是「同一秒内两个任务拿到相同编号」「进程快照缓存永远不更新」。
 * 所以传 {get, inc} / {get, set}，保证两边读写的是同一份状态。
 */

### 原第 1724-1726 行（下方代码：`const { killProcessChecked } = execIpc;`）

/* 【反向取回】killProcessChecked 被「文件占用解锁」等其他域共用。
 * 与其复制一份让两份判据分叉（白名单、低 PID 拦截），不如从模块取用 ——
 * 与 fs-ops 导出 writeFileAtomic 的做法一致。 */

### 原第 1743-1750 行（下方代码：`let snipWin = null;`）

/* 【跨域共享状态，必须留在 main.js 顶层】
 * 截图覆盖窗的实例与它的临时源文件路径。这些地方要读：
 *   · 辅助窗口广播（auxWindows）—— 换主色/语言时通知覆盖窗
 *   · 退出清理 —— 不关会残留在屏幕上（用户以为程序卡住了）
 *   · 贴图功能 —— 判断当前是否处在截图流程中
 *   · 启动清扫 —— 清掉崩溃残留的临时 PNG（读 snipSrcFile）
 * 域实现（ipc/snip.js）通过 snipWinRef / snipSrcFileRef 读写同一份。
 * 直接传值只是快照：关掉的窗口仍会被认为还在。 */

### 原第 1755-1756 行（下方代码：`const ACCENT_IDS = ['polar', 'mist', 'jade', 'violet', 'rose', 'gold', 'teal', 'sand', 'mono'];`）

/* 配色主题（accent）广播：主窗口改了配色后，标尺/贴图/截图标注这些辅助窗口
   也要跟着换主色，否则它们会一直显示旧主题的蓝色。 */

### 原第 1771-1775 行（下方代码：`handle(CH.APP.SET_ACCENT, (e, id) => {`）

/* 配色要同时发给两类窗口，而且用的通道不一样 —— 这不是重复：
 *   · 辅助窗口（标尺/贴图/截图标注）是独立页面，只认 aux:accent；
 *   · 独立工具窗口跑的是 index.html 渲染层，它靠 UI_PREFS_CHANGED 一起
 *     更新语言/明暗/主色三项。
 * 早先只广播了 auxWindows()，独立工具窗因此一直停在旧主色。 */

### 原第 1783-1784 行（下方代码：`const RULER_MIN_DEFAULT = 160;`）

/* app:get-accent 已移除：渲染层自己知道当前强调色（它是自己 set 的），
 * 辅助窗口通过 loadFile 的 query 参数拿到，不需要回头问主进程。 */

### 原第 1787-1800 行（下方代码：`const RULER_MIN_DEFAULT = 160;`）

/* 【标尺必须能伸长/缩短】
 * 工具页的说明一直写着「拖动边缘可调整长度」，但这个窗口是
 * `resizable: false`、通道表里也只有 RULER / RULER_CLOSE / RULER_MOVE ——
 * 用户拖边缘什么都不会发生，属于**承诺了却没实现**。
 *
 * 为什么不直接把 resizable 改成 true：无边框（frame: false）窗口在
 * Windows 上没有系统边框，resizable: true 并不会给用户可抓的边缘，
 * 只是让程序自己能改尺寸。所以这里自己画把手（见 ruler-2.js），
 * 拖动时通过 RULER_RESIZE 精确设置尺寸。
 *
 * 长度下限：横向至少 160px（再短就只剩两个按钮），纵向同理；
 * 上限取当前显示器工作区，避免拉出屏幕外之后抓不回来。
 * 【下限现在可配置】设置 → 通用 → 标尺最小长度（20~800px）。
 * 每次拖拽现读，改完立刻生效（这是低频路径，现读比加缓存省心）。 */

### 原第 1802-1803 行（下方代码：`const RULER_THICK = { h: 56, v: 56 };`）

/* 标尺的"厚度"（横向标尺的高 / 纵向标尺的宽）是固定值。
 * 见 RULER_RESIZE 的注释：让它参与回读会带来 +1px/次的累积漂移。 */

### 原第 1805-1806 行（下方代码：`let rulerGeom = null;`）

/* 标尺当前的几何。**由主进程独占维护**：创建/拖动/拉伸都更新它，
 * 拉伸时以它为基准而不是 getBounds()（回读会被 DPI 取整带偏）。 */

### 原第 1825-1827 行（下方代码：`try { rulerWin.setMaximizable(false); } catch (e) {}`）

  /* resizable: true 只是为了 setSize/setBounds 生效；用户抓不到系统边框，
   * 真正的拉伸入口是我们自己画的把手。这里显式关掉最大化/全屏，
   * 避免用户双击标题区（无边框时没有）或快捷键把它变成全屏。 */

### 原第 1855-1867 行（下方代码：`handle(CH.WIN.RULER_RESIZE, (e, w, h, anchor) => {`）

/* 拉伸标尺。anchor 说明**哪条边是固定的**：
 *   'end'   —— 左上角不动，往右下拉长（拖右/下边缘）
 *   'start' —— 右下角不动，往左上拉长（拖左/上边缘）
 * 两个方向都要支持，否则用户拖左边会看到整个窗口跟着跑。
 *
 * 【几何必须用「我们上次设进去的值」，不能用 getBounds() 回读】
 * 真机实测（dpr=1.875）踩到的两个漂移：
 *   · 厚度每拉一次 +1px：58 → 59 → 60 → 61。因为 getBounds() 往返一次
 *     会被 DPI 取整，回读值比设进去的大一点，再设回去又大一点，逐次累积。
 *   · start 锚点每拉一次偏 2px：右边缘 1285 → 1283。同上，
 *     cur.x + cur.width 不等于真实右边缘，于是 next.x 一步步跑偏。
 * 只要窗口尺寸只由主进程改，缓存就是精确的 —— 回读只会引入误差。
 * setPosition（拖动）也同步更新缓存，两者是同一份几何。 */

### 原第 1876-1877 行（下方代码：`const thick = horizontal ? RULER_THICK.h : RULER_THICK.v;`）

  /* 厚度取**创建时定下的常量**，不参与计算，也不回读 —— 它是固定值，
   * 一旦让它跟着当前几何走，就会变成上面那个 +1px 的累积漂移。 */

### 原第 1879-1882 行（下方代码：`let len = Math.round(horizontal`）

  /* 【长度取哪个参数必须跟着方向走】
   * 横向标尺的长度是 width，纵向标尺的长度是 height。
   * 写错会取到"厚度"那一维（57），于是永远被下限夹到 160 —— 真机实测：
   * 纵向请求 800 却得到 161，表现就是"纵向标尺完全拉不动"。 */

### 原第 1905-1917 行（下方代码：`const mediaIpc = require('./ipc/media-ffmpeg')(ipcCtx, {`）

/* ================= IPC: ffmpeg 环境与音视频处理 + 屏幕录制 =================
 * ffmpeg:* / target:* / rec:* 三个域的实现都在 ipc/media-ffmpeg.js（任务 6）。
 * 本文件只保留下面这一次 register(ctx, deps) 调用。
 *
 * 【为什么传 deps 而不是让模块自己 require】
 * handle 带着统一的高危门禁与结构化错误包装（CAP_GATED_CHANNELS 在下面的
 * 包装层里执行）。搬出去后必须仍走同一个包装，否则渲染层直接 invoke 就能
 * 绕过门禁 —— 那是这个项目最不能破的一条。runCmd 的「非零不抛」语义、
 * pathExists 的容错分支同理，都不能复制第二份。
 * 模块里的 ++jobSeq 改成 ctx.nextJobSeq()、latestCancelable = X 改成
 * deps.setLatestCancelable(X)、app.getPath(...) 改成 deps.tempDir()/userDataDir()，
 * 三者都委托回本文件的同一个值，语义不变。
 */

### 原第 1921-1923 行（下方代码：`send,`）

  /* 【send 必须传 ALS 版（本文件的 send），不能让它用 ctx.send】
   * ctx.send 只发主窗口；本文件的 send() 是三档路由。这一项漏了，
   * 独立工具窗口里的进度事件就全跑到主窗去（详见 ipc/media-ffmpeg.js 的说明）。 */

### 原第 1933-1935 行（下方代码：`setLatestCancelable: (fn) => { latestCancelable = fn; },`）

  /* latestCancelable 在本文件里是「只写不读」的（见它的声明处注释：
   * 各长任务仍在装它，将来若要加「一键取消全部」才读）。模块里原来是
   * 直接赋值，搬出去后改成回调，写回的是同一个变量 —— 语义不变。 */

### 原第 1944-1945 行（下方代码：`downloadToFile,`）

  /* downloadToFile 是通用下载器，net:download 也在用它，所以留在本文件、
   * 由这里注入（它不属于媒体域）。 */

### 原第 1948-1949 行（下方代码：`void mediaIpc;`）

/* mediaIpc 目前不需要导出任何东西给 main.js —— 它只注册通道。
 * 用 void 表达式标明"这里确实不用它"，比留个未使用变量干净。 */

### 原第 1953-1954 行（下方代码：`require('./ipc/office-convert')({`）

/* 本域已搬到 ipc/office-convert.js。
 */

### 原第 1972-1974 行（下方代码：`return { designCap, fullCap, health: Math.min(100, Math.round(fullCap / designCap * 1000) / 10) };`）

    /* 【健康度要夹到 100】满充容量偶尔会略高于设计容量（新电池分容、固件
     * 报的是标称值），直接除会显示「103%」这种不存在的读数，而且界面上
     * 那段配色逻辑是按 80/60 分档、根本不会处理 >100 的情况。 */

### 原第 1980-1983 行（下方代码：`const fileSearchIpc = require('./ipc/file-search')({`）

/* 本域已搬到 ipc/file-search.js。
 * 【不要写成 `const x = require(...)(...)`】模块内部自己调 handle 注册，
 * 没有返回值可用；赋值只会留下一个永远为 undefined 的变量（no-unused-vars 会红），
 * 还容易让后来人以为这个返回值有什么用途。 */

### 原第 1986-1987 行（下方代码：`jobSeqRef: {`）

  /* 【jobSeq 是 let，必须用 ref】传值只是快照，模块内自增后
   * main.js 这份不会变 —— 表现是「同一秒内两个任务拿到相同编号」。 */

### 原第 1992-1993 行（下方代码：`setLatestCancelable: (fn) => { latestCancelable = fn; },`）

  /* 【「只允许取消最近一个任务」是跨域共享状态】定义在 main.js 顶层，
   * 各域通过这个回调写同一份。 */

### 原第 1997-2001 行（下方代码：`require('./ipc/content-search')({`）

/* ================= IPC: 屏幕录制 =================
 * rec:* 与 ffmpeg:* / target:* 一起搬到了 ipc/media-ffmpeg.js（任务 6）。
 * 两者放在同一个模块里，是因为录制域直接用 ffmpeg（设备枚举、分段录制、
 * 录完转 GIF 都调 findFfmpeg / runCmd）—— 理由见该文件头部。
 */

### 原第 2003-2004 行（下方代码：`require('./ipc/content-search')({`）

/* 文件内容搜索（流式）已拆到 ipc/content-search.js；这里只注入任务表、
 * 发送器、目录遍历和正则 worker。 */

### 原第 2011-2023 行（下方代码：`const pinKey = (id) => String(id == null ? '' : id);`）

/* 【Map 键必须是**字符串**，且读写两侧都要归一】
 * 原来写的是 `pinWins.set(bw.id, bw)` —— bw.id 是数字。但窗口 URL 里传的是
 * `String(bw.id)`，渲染层用 URLSearchParams.get() 读回来必然是字符串，
 * 又原样经 IPC 发回来。于是 `get('12')` 与 `get(12)` 是两个不同的键，
 * 三个 handler 全都取不到窗口；而它们都写成 `if (bw && ...) return true`，
 * 取不到照样返回成功 —— 表现就是**拖动、滚轮缩放、双击/Esc 关闭三件事
 * 全部静默失效**，不报错、不提示。
 * （关闭"看起来能用"是假象：closePin() 里还有一句 window.close() 兜底，
 *   走的是 Electron 自己的关闭，根本没经过这三个 handler。）
 *
 * 修法双保险：登记与删除统一转 String，handler 侧再用 pinKey() 归一，
 * 将来谁传数字也不会坏。取不到窗口时返回 false 而不是假装成功，
 * 让"没生效"这件事对调用方可观测。 */

### 原第 2048-2050 行（下方代码：`try {`）

    /* 贴图源图是我们自己生成的临时 PNG：窗口关了就没有任何引用，
     * 不删就只能等下次启动的 24 小时清扫。只删白名单认可的自有临时名，
     * 用户文件（即使被误传进来）绝不碰。 */

### 原第 2058-2059 行（下方代码：`try { if (!bw.isDestroyed()) bw.destroy(); } catch (e2) {}`）

    /* 加载贴图页失败时这扇窗永远 show 不出来，不销毁就会留一个隐藏的
     * alwaysOnTop 窗口；closed 回调此时才会清 pinWins 和临时图。 */

### 原第 2065-2066 行（下方代码：`handle(CH.WIN.PIN_MOVE, (e, id, x, y) => {`）

/* win:pin-image 通道已移除：截图「贴图」与「贴剪贴板图片」都直接调
 * createPinWindow()，没有渲染层调用方。函数本身保留，它是这两条路径的实现。 */

### 原第 2086-2087 行（下方代码：`const windowManagerIpc = require('./ipc/window-manager')({ handle, ps, makeCached });`）

/* 窗口管理（置顶/置底/透明度/摆放）已拆到 ipc/window-manager.js；
 * 这里只注入 PowerShell 执行器与列表缓存工厂。 */

### 原第 2114-2118 行（下方代码：`function downloadToFile(url, dest, id, ctrl, label) {`）

/* 断点续传下载器（共享基础设施）。
 * 它同时被 net:download（通用文件下载）与 ipc/media-ffmpeg.js 的
 * ffmpeg:download（下载 ffmpeg 包）使用，所以**留在 main.js**、由 deps 注入。
 * 任务 6 一开始把它整段搬进了媒体域，net:download 立刻变成 ReferenceError ——
 * 语法检查完全看不见（运行时才炸），是 ESLint 的 no-undef 抓到的。 */

### 原第 2124-2125 行（下方代码：`downloadLib.assertHttpUrl(url);`）

  /* 协议白名单放在路径检查之前：file:/data: 等协议在 fetch 层也能读到内容，
   * 提前拒绝，不进入覆盖检查与任务登记。 */

### 原第 2127-2131 行（下方代码：`const bad = pathGuard.checkOverwritable(out);`）

  /* 【下载前必须查覆盖】downloadToFile 最后是 fsp.rename(tmp, dest)，
   * 而 Windows 上 rename 目标已存在会直接覆盖 —— 用户手输的保存路径
   * 一旦撞上已有文件，那个文件会被静默抹掉，界面上只显示「下载完成」。
   * 这里用与其它写文件通道一致的 checkOverwritable 闸门：
   * 命中关键目录或已存在同名文件时抛错，让用户换个路径。 */

### 原第 2135-2141 行（下方代码：`if (updateFile.isOwnUpdateArtifact(out, app.getPath('userData'))) {`）

    /* 【唯一的例外：本项目自己的更新包】
     * 更新包目标固定是 <userData>/update/<assetName>。用户下载成功后
     * 没点「确认更新」就切走/关应用，update:cleanup 会按 pendingName 保留
     * 它；下次再检查更新时目标已存在 → 被下面的闸门挡住，而界面此时
     * 既没有下载按钮也没有安装按钮 —— 只能去资源管理器手删（第四轮审查）。
     * 只对「自己目录里的更新包」放行并先删旧件：其它路径一律继续拒绝，
     * 用户文件的保护不被放宽。 */

### 原第 2166-2167 行（下方代码：`const snipIpc = require('./ipc/snip')({`）

/* 域实现见 ipc/snip.js（用 AST 精确切分，边界见该文件头注释）。
 * snipWin / snipSrcFile 留在本文件顶层：辅助窗口广播、退出清理、贴图判断都要读。 */

### 原第 2180-2181 行（下方代码：`winRef: { get: () => win },`）

  /* 【win 是主窗口】截图保存对话框要拿它当父窗口 ——
   * 否则对话框可能出现在主窗口后面，用户以为没反应。 */

### 原第 2188-2189 行（下方代码：`const updateIpc = require('./ipc/update')({`）

/* 本域已搬到 ipc/update.js。
 */

### 原第 2193-2194 行（下方代码：`isQuittingRef: {`）

  /* 【isQuitting 是 let，必须用 ref】它在 before-quit 里被置 true，
   * 本域读它决定「退出时还检不检查更新」。传值只是快照。 */

### 原第 2204-2205 行（下方代码：`const schedulerIpc = require('./ipc/scheduler')({`）

/* 本域已搬到 ipc/scheduler.js。
 */

### 原第 2210-2212 行（下方代码：`const { armAllSchedules, armOnceAll } = schedulerIpc;`）

/* 取回被其他域共用的实现（见模块头注释）。
 * schedFire / armSchedule 目前无人直接调用（都被 armAllSchedules 内部覆盖），
 * 不在这里解构 —— 留着会触发 no-unused-vars，而"预留以后用"不是理由。 */

### 原第 2237-2247 行（下方代码：`require('./ipc/system-extra')({`）

/* ================= IPC: 笔记导出 PDF（离屏渲染 printToPDF） =================
 *
 * 【三个必须处理的点】
 * ① 离屏窗口要关掉 JS。它渲染的是用户笔记正文，不该执行脚本；
 *    printToPDF 本身不需要 JS（布局是纯 CSS）。
 * ② 不能靠固定 300ms 等"渲染完成"。笔记里带本地图片时，300ms 内图片
 *    可能还没解码完，导出的 PDF 里图片是空白 —— 慢机器更容易命中。
 *    改成等 did-finish-load + 所有 <img> 解码完成，再设一个硬超时兜底。
 * ③ 原始 html 直接拼进 data: URL 等于让任意脚本进入这个文档。
 *    净化放在主进程：剥掉 <script>、事件属性、javascript: 协议。
 *    不能假设上游（渲染层）一定净化过 —— 那是另一个进程的承诺。 */

### 原第 2255-2267 行（下方代码：`const aclLinks = require('./ipc/dir-acl-links')(ipcCtx, {`）

/* ============ 目录搬家 + 权限/链接 两个域（任务 5 搬到 ipc/dir-acl-links.js）============
 * dir:move 的实现也在那个模块里（历史原因见该文件头部）。
 * 这两个域原来在这里占 1561 行。搬走之后 main.js 只留这一处注册调用。
 *
 * 【为什么传 deps 而不是让模块自己 require】
 * handle 带着统一的高危门禁与结构化错误包装，ps / runCmd / pathExists 是
 * main.js 的通用实现（runCmd 的「非零不抛」语义被几十处依赖）。让模块
 * 自己再写一份必然分叉 —— 所以显式传入。
 *
 * 【返回值只取 isRunningAsAdmin】sys:disk-health 留在 main.js（它与
 * disk-health 缓存、硬件面板耦合更紧），但需要管理员判定。
 * 其余 20 个函数搬走后 main.js 已无调用方，不导出（导出越多越容易被顺手引用，
 * 又把耦合接回去）。 */

### 原第 2270-2271 行（下方代码：`send,`）

  /* 同 mediaIpc：必须用 ALS 版 send，否则「目录搬家」的 7 个阶段进度
   * 只会发给主窗口，独立工具窗口里点了没反应。 */

### 原第 2278-2279 行（下方代码：`killProc: killProcessChecked,`）

  /* 「文件占用解锁」要用同一个结束进程实现 —— 安全判据只此一份。
   * 注入函数而不是让它自己 taskkill：那样白名单与低 PID 拦截会变成两份。 */

### 原第 2286-2296 行（下方代码：`const sysInfoIpc = require('./ipc/sys-info')({`）

/* 【为什么这段注册放在这里，而不是原 system 域的位置】
 * 它需要 isRunningAsAdmin，而那一行是 const isRunningAsAdmin =
 * aclLinks.isRunningAsAdmin，定义在文件后部。
 * JS 的 const 不提升：在定义之前访问会抛
 *   ReferenceError: Cannot access ... before initialization
 * 启动时表现为弹「A JavaScript error occurred in the main process」。
 * 这个坑真的踩过。所以注册调用必须排在 isRunningAsAdmin 之后。
 *
 * 域实现已搬到 ipc/sys-info.js：磁盘健康 / 硬件总览 / 电源 /
 * 系统还原点 / 启动项 / hosts 编辑。
 */

### 原第 2317-2318 行（下方代码：`if (lst.isSymbolicLink()) {`）

      /* 链接/junction 只清链接本身，绝不递归其目标。否则有人在 %TEMP%
       * 放一个 hehe-xxx 链接指向用户目录，启动清扫就会把目标内容删掉。 */

### 原第 2333-2338 行（下方代码：`async function sweepPreviewTmp(maxAgeMs = 24 * 3600 * 1000) {`）

/* 文档预览的转换产物清扫：doc-preview 每预览一个 Office 文档，
 * 就会在 userData/preview-tmp 下留一份 LibreOffice 转出的 PDF
 * （渲染层 office.js 的 preview() 把 outDir 指到这里，预览完没人删）。
 * 几次预览体积不大，但 PPT/大 Word 转出的 PDF 可能几十 MB，
 * 长期使用会一直堆积。清扫按 mtime 保留 24 小时内的 ——
 * 正在预览的那份不会被误删（刚转换出来的文件 mtime 是新的）。 */

### 原第 2350-2356 行（下方代码：`if (st.isDirectory()) await fsp.rm(full, { recursive: true, force: true });`）

      /* 【目录必须用 rm(recursive)，unlink 对目录恒失败】
       * office.js 的预览是「每次一个 run-<ts>-<rand> 子目录」（见 js/tools/office.js
       * 的 preview），正常路径在 finally 里整目录删掉；但页面被关掉/进程崩溃时
       * 那个 finally 不会执行，残留的就是**目录**。原来这里只有 unlink，
       * 对目录在 Windows 上抛 EPERM → 被 catch 吞掉 → 永远清不掉，
       * 而每次预览的 PDF 可能有几十 MB。preview-tmp 是应用自己的目录，
       * 里面只有转换产物，递归删除不会碰到用户数据。 */

### 原第 2400-2403 行（下方代码：`function warmUpNow() {`）

/* 【启动后台预热】这几个通道单次实测要 2~4.5 秒（PowerShell / 目录遍历），
 * 而用户点进工具页才触发 —— 第一次进去必然是空白等待。
 * 所以在窗口显示后、界面空闲时先把缓存填好，用户点进去就是秒开。
 * 用 warmUp 串行 + 3 秒延迟，避免抢首屏资源、也避免同时起多个 PowerShell。 */

### 原第 2405-2408 行（下方代码：`if (storeGet('settings.prefs.liteMode', false) === true) {`）

  /* 轻量模式：跳过 sys-info / file-search / 窗口管理等预热。
   * 这些预热的收益是"第一次打开相关工具更快"，代价是启动后几秒内
   * 额外占 CPU；低配机/远程桌面用户明确要求先让主界面轻下来时，
   * 跳过它比强行预热更符合预期。 */

### 原第 2424-2426 行（下方代码：`const gotLock = app.requestSingleInstanceLock();`）

/* 【在这里定义而不是在 ready 里】warmUpNow 被 createWindow 的
 * did-finish-load 回调调用，那是在 whenReady 之前就注册好的 ——
 * 所以它必须是顶层函数（function 声明会提升），不能放在 else 块里。 */

### 原第 2429-2442 行（下方代码：`if (!gotLock) {`）

/* 拿不到锁 = 已经有一个实例在跑（用户重复点了图标 / 双击了多次）。
 *
 * 【踩过的坑】原来这里直接 `app.quit()` 静默退出，用户看到的现象就是
 * 「双击了没反应、打不开了」—— 应用其实一直在后台好好跑着，只是新进程悄悄退了。
 *
 * 【为什么不在这个分支弹对话框】实测：拿不到锁时 **app.whenReady() 不会 resolve**
 * （没有窗口、没有挂起句柄，进程直接自然退出，退出码 0）。
 * 所以 dialog.showMessageBoxSync / whenReady().then(...) 全都执行不到，
 * 加了等于没加。已验证：加框前后行为完全一样，都是一瞬间静默退出。
 *
 * 【正确做法】反馈交给**主实例**做 —— 它有窗口、有渲染层，能真正把界面亮出来：
 *   主实例收到 second-instance → 还原/显示窗口 → 再给一条 toast 说明。
 * 第二个进程只负责把事件转发出去然后退出，这是 Electron 的标准模式。
 */

### 原第 2447-2450 行（下方代码：`const onSecondInstance = () => {`）

  /* 第二个实例被拉起时，主实例收到这个事件：把窗口提到前面 + 说明原因。
   * 注意 whenReady() 之前也可能收到（启动瞬间又被双击一次），此时还没有 win，
   * showMainWindow → createWindow，而 createWindow 依赖 app ready。
   * 所以套一层 ready 判断，没就绪就等就绪后再显示，避免抛异常。 */

### 原第 2463-2472 行（下方代码：`if (!process.env.HEHE_SMOKE) {`）

    /* ---- 会话标记：判断上次是不是异常退出 ----
     * 顺序很关键：**先读旧标记、再写新标记**。
     * 反过来的话会读到刚写的那份，永远判定"正常"。
     *
     * 判断依据是「标记存在」而不是「日志非空」：进程被系统强杀时
     * 异常处理器来不及执行，日志里是空的，但标记一定还在。
     * 用户最常报的「它自己关了」正好属于这一类。
     *
     * 冒烟测试（HEHE_SMOKE）与多次启动并存时不写标记：
     * 测试进程是脚本杀死的，会污染下次真实启动的判定。 */

### 原第 2505-2507 行（下方代码：`.then(([n1, n2, n3]) => { if (n1 || n2 || n3) console.log('[sweep] 清理临时文件', n1, '个，孤儿剪贴板图片', n2, '个，预览转换产物', n3, '个'); }`）

        /* 【三个清扫都要报数】原来只解构前两个返回值，sweepPreviewTmp 清了多少
         * 既不进日志、也不参与「有没有清到东西」的判断 —— 预览转换产物（几十 MB
         * 一个的 PDF）到底有没有被清掉，从日志里永远看不出来。 */

### 原第 2512-2521 行（下方代码：`if (win && !win.webContents.isLoading()) {`）

    /* 周期任务（每日提醒/循环提醒/自动清理）。
     * 【必须等渲染层加载完再武装 loop 任务】
     * armSchedule(s, false) 会对 loop 类型立即 schedFire(s) 一次，作为
     * 「设置生效了」的确认提示；而 schedFire → send('sched:fire', …) 只检查
     * win 是否存在，不检查页面是否已加载完。
     * 这里被调用时 createWindow() 里的 loadFile 还在异步进行 —— 那条确认提示
     * 发出去时渲染层还没有订阅 sched:fire，用户永远看不到。
     * 表现为「添加了循环提醒，重启后没有任何反馈」，像是没生效。
     * 改成等 did-finish-load 之后再武装；若已经加载完（从托盘重建窗口等），
     * 直接武装。 */

### 原第 2527-2529 行（下方代码：`try { armOnceAll(); } catch (e) { console.warn('[sched] 一次性定时恢复失败：', fmtErr(e)); }`）

    /* 【一次性定时（睡眠/锁屏）不等渲染层】
     * 它执行的是主进程动作（rundll32），不依赖 toast 订阅 ——
     * 所以立刻武装，包括处理"应用关着的时候到点了"的过期项。 */

### 原第 2531-2542 行（下方代码：`if (prefsGet('updateCheckOnStart') === true) {`）

    /* 启动时自动检查更新（设置 → 通用 → 启动时自动检查更新，**默认关**）。
     *
     * 【为什么默认关】本项目一直把「检查更新」做成手动（设置→关于→检查更新）。
     * 改成默认开会给所有用户增加一次后台网络请求，属于行为变更 ——
     * 按本项目的规矩，行为变更要用户明确要求。所以做成开关，默认保持原样。
     *
     * 【为什么延迟 8 秒】启动瞬间窗口还在建、首帧还没画完。
     * 这时候发网络请求会和 UI 抢资源；而且检查结果要推给渲染层，
     * 渲染层此时可能还没订阅。8 秒足够首帧完成，用户也感觉不到延迟。
     *
     * 【静默失败】自动检查失败不弹任何提示 —— 用户没主动点，不该被打扰。
     * 只在控制台留一行，排障时能查到。 */

### 原第 2548-2550 行（下方代码：`if (r && r.hasUpdate) autoUpdateMaybeDownload(r);`）

            /* 【自动下载】查到有新版且用户开了 autoUpdate 时，后台静默下载。
             * 只下载、不安装 —— 安装永远要用户点一次确认（见
             * lib/auto-update.js 的 canInstall）。 */

### 原第 2557-2561 行（下方代码：`if (process.env.HEHE_SMOKE) {`）

/* 【为什么搬去 lib/smoke-test.js】这段逻辑原来就写在下面，共 205 行。
 * 而 main.js 有「巨型文件不再变长」的棘轮约束（基线 3970 行）——
 * 修一条断言往里加 36 行就把 CI 的 M3 撞红了。
 * 它只在 HEHE_SMOKE=1 时运行、跑完 app.exit，与主进程其它职责无关，
 * 天然适合独立成模块。拆完 main.js 反而比基线更短。 */

### 原第 2629-2633 行（下方代码：`app.on('will-quit', () => {`）

  /* 走到 will-quit 说明是**正常退出**（用户点关闭 / 托盘退出 / 自动更新重启）。
   * 此时删掉会话标记，下次启动就不会误报「上次异常退出」。
   *
   * 反过来：如果进程是被强杀的，这个回调不会执行，标记留着 —— 正是我们要的信号。
   * flushStore 放在前面，确保数据先落盘；删标记失败也不影响退出。 */

### 原第 2635-2636 行（下方代码：`try { crashLog.clearMarker(crashLogDir()); } catch (err) {}`）

    /* 先清会话标记：app.exit 不会走这里，但正常退出只要进了这个回调就该
     * 立刻清掉；后面的清理即使抛错也不该让下次启动误报「上次异常退出」。 */

### 原第 2638-2639 行（下方代码：`try {`）

    /* 退出前取消所有在飞任务：detached 子进程不会随主进程自动消失，
     * 不 cancel 会留下孤儿转码/下载（R24-19）。 */

### 原第 2654-2677 行（下方代码：`function recordCrash(kind, payload) {`）

/* ================= 崩溃日志 =================
 *
 * 【原来这里只有一行】
 *     process.on('uncaughtException', (err) => console.error('uncaught', err));
 * 打包后的 exe 是**没有控制台**的（`console.error` 写进一个不存在的终端），
 * 所以主进程出异常时：用户看到「点了没反应」或「窗口自己没了」，
 * 而现场一个字节都没留下 —— 既没有文件，也没有界面入口，完全无法排查。
 *
 * 现在三类事件都落盘到 userData/logs/：
 *   1) 主进程未捕获异常 / 未处理的 Promise 拒绝
 *   2) 渲染进程崩溃（OOM、被杀、asar 被动过）
 *   3) 上次会话异常退出（靠 session.lock 标记，见下）
 *
 * 【为什么 uncaughtException 不能直接 app.quit()】
 * 主进程的异常大多来自**单个 IPC handler**（例如某个工具读文件失败抛了错）。
 * 立刻退出等于把 99 个正常工具一起关掉，用户会认为整个软件崩了。
 * 所以这里的策略是「记录 + 保持运行」：写日志、通知界面可查，
 * 进程继续跑。真正无法恢复的状态（渲染进程没了）由 Electron 自己处理。
 *
 * 【marker 的用途】
 * 进程被系统强杀（OOM killer / 断电 / 任务管理器）时，异常处理器
 * 根本来不及执行，日志里什么都不会有。而用户最常报的恰恰是「它自己关了」。
 * 所以启动时写一个标记、正常退出时删掉：
 * 下次启动发现标记还在 = 上次没走完退出流程 → 界面上提醒一次。 */

### 原第 2684-2687 行（下方代码：`const ok = crashLog.append(crashLogDir(), entry, { keepMax: prefsGet('crashLogKeep') });`）

    /* 保留份数可配置（设置 → 通用 → 崩溃日志保留份数 1~20）。
   * 【为什么要把它传给 crash-log 而不是让那个模块自己读】
   * lib/crash-log.js 的约定是纯逻辑、不依赖全局状态（见其文件头），
   * 否则测试要先 mock 一个 store 才能验轮转。 */

### 原第 2699-2719 行（下方代码：`process.on('uncaughtException', (err) => {`）

/* ============ 全局崩溃兜底 ============
 * 这两处的唯一职责是**落盘**（recordCrash），不再向渲染层推事件。
 *
 * 【为什么删掉了那段 webContents 推送（app:crash-logged）】
 * 它推了整整两个版本，而渲染层从来没有任何地方订阅这个事件 ——
 * 全项目 0 个监听器。也就是说那段代码的作用是：判窗口是否还活着、
 * 拼消息、跨进程发一条没人收的消息，然后被 try/catch 吞掉。
 *
 * 危害不是"白跑几行"。它让这段兜底逻辑看起来**已经通知了用户**，
 * 于是没人再去想"用户到底怎么知道刚才崩了"。事实是：
 * 界面上唯一能看到崩溃的入口是「设置 → 崩溃日志」，
 * 那里读的是 recordCrash 写下的标记文件（见 crashLog 模块），
 * 与这个 IPC 推送毫无关系。真正在起作用的链路一直只有落盘这一条。
 *
 * 【死推送为什么难发现】
 * 推送和订阅分居两个进程，删掉一边不会有任何报错：
 * ipcRenderer.on 一个从不发的事件 = 静默无操作；
 * 发一个没人监听的事件 = 静默丢弃。两边都不会抛，
 * 也都不影响任何一条行为测试。所以由 scripts/test-ipc-channels.js
 * 做静态对账：主进程 send 的每个事件名，渲染层必须有对应订阅。
 */
