'use strict';
/* 启动耗时打点（仅 HEHE_BOOTTIME 设置时启用，不影响正常运行）
   注意：这里必须用 require 现场取 fs，不能引用下面 `const fs = require('fs')`。
   那个 const 还没有初始化（TDZ），bootMark 里 try/catch 会把 ReferenceError
   默默吞掉，导致最靠前的 main-start / electron-loaded 两条打点永远丢失。 */
const bootMarks = require('./lib/boot-marks').create({
  t0: Date.now(),
  file: process.env.HEHE_BOOTTIME || null,
});
const bootMark = bootMarks.mark;
bootMark('main-start');
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, nativeImage, Tray, Menu, screen, globalShortcut, nativeTheme, desktopCapturer, session } = require('electron');
bootMark('electron-loaded');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const AdmZip = require('adm-zip');
const solarlunar = require('solarlunar');
const archiveGuard = require('./lib/archive-guard');
const ClipThumbs = require('./lib/clip-thumbs'); // 剪贴板历史缩略图路径/清扫 // 解压安全预检（路径穿越/ADS/设备名/限额）
/* archiveProcess 不再在 main.js 里用：它的调用点随「7z 压缩包」域搬到了
 * ipc/seven-zip.js（那个模块自己 require）。留在这里会让 ESLint 报
 * no-unused-vars —— 与 lanScanLib / onceSchedule 同理，这是好事，
 * 说明搬运是干净的。 */
const targetSize = require('./lib/target-size');     // 目标体积压缩的多轮逼近算法
const errorInfo = require('./lib/errors');           // 结构化错误（稳定错误码 + 建议操作）
const pathGuard = require('./lib/path-guard');       // 破坏性操作的路径安全网（删/写/覆盖）
const windowSecurity = require('./lib/window-security');
const updateFile = require('./lib/update-file');
const downloadLib = require('./lib/download');
/* startupInventory / restorePoint / diskHealth / timeStamp 不再在 main.js 里用：
 * 它们的调用点随 system 域搬到了 ipc/sys-info.js（那个模块自己 require）。
 * 留在这里会让 ESLint 报 no-unused-vars —— 与下面 lanScanLib 同理，
 * 这是好事，说明搬运是干净的。 */
/* lib/job-id 只在**渲染层一侧**用（js/job-prefixes.js 与它对齐）。
 * 主进程从来不读这张表：事件过滤是渲染层 claimJobId 做的。
 * 这里原先有一行未使用的 require，已删除 —— 留着会让「主进程也参与过滤」
 * 看起来像真的，实际两份数据源靠测试脚本手工对齐，容易长期漂移。 */
const fsOps = require('./lib/fs-ops');               // 唯一名/临时名等文件命名纯逻辑
const fsExists = require('./lib/fs-exists');           // 存在性判定（严格区分不存在与无权访问）
const storeMigrations = require('./lib/store-migrations'); // store 版本号与逐版本迁移（纯函数）
const TrayActions = require('./lib/tray-actions'); // 托盘快捷项清单（主进程/设置页共用）
const TrayMenu = require('./lib/tray-menu'); // 托盘菜单创建（Electron 依赖由调用方注入）
const storeLoad = require('./lib/store-load'); // store 读取 + 损坏副本恢复（纯 Node，可单测）
const bootSnapshot = require('./lib/boot-snapshot'); // 首帧前一次取回设置/数据/高危状态
const WindowShow = require('./lib/window-show');      // 主窗/启动窗显示顺序与测试隐藏策略
const mojibake = require('./lib/mojibake');           // 乱码识别与编码探测（纯逻辑）
/* lanScanLib 不再在 main.js 里用：它所有的调用点都随 network 域
 * 搬到了 ipc/net-lan.js（那个模块自己 require）。留在这里会让
 * ESLint 报 no-unused-vars —— 这是好事，说明搬运是干净的。 */
/* 临时产物命名的**唯一来源**：生成函数与清理白名单在同一个模块里，
 * 避免"新增一种产物忘了登记白名单"（.hehe-7zx-* 那次残留事故的根因）。 */
const tempNames = require('./lib/temp-names');
/* netstat 输出解析：进程详情里的「这个进程开了哪些端口」用它。
 * 抽成纯函数是为了能脱离 Electron 直接测（IPv6、UDP、中英文表头都在测试里覆盖）。 */
/* 任务分级（秒级/分钟级/小时级）：决定「离页是否继续跑」与是否出现在任务指示器。
 * 与渲染层共用同一份实现，避免两边判据分叉。 */
const jobQueue = require('./lib/job-queue');
/* 【自动更新的判据层】为什么单独一个模块：electron-updater 依赖 Electron
 * 的 app/dialog，在纯 node 里 require 就挂，而本项目所有测试都跑在纯 node。
 * 所以把「什么时候该更新 / 该不该提示」抽到 lib/auto-update.js（可测），
 * 这里只留「真正下载和安装」的薄壳。 */
/* onceSchedule 不再在 main.js 里用：它的调用点随「周期任务」域搬到了
 * ipc/scheduler.js（那个模块自己 require）。留在这里会让 ESLint 报
 * no-unused-vars —— 与 lanScanLib / diskHealth 同理，这是好事，
 * 说明搬运是干净的。 */
/* 文件名用的**本地**时间戳。原来几处直接用 toISOString()，那是 UTC ——
 * UTC+8 用户看到的 hosts 备份名会差 8 小时，在「恢复 hosts」列表里挑错备份。
 * 内部诊断用的 .corrupt- 备份仍走 UTC（跨时区比对更方便），不在此列。 */
/* 崩溃日志：打包后的 exe 没有控制台，异常只写 console 等于没记。
 * 这个模块负责脱敏、截断、轮转，主进程这边只提供目录与时机。 */
const crashLog = require('./lib/crash-log');
const ownFiles = require('./lib/own-files');   // 「本应用自己产出的文件」登记表
const CH = require('./lib/channels').CHANNELS;   // IPC 通道名唯一来源（见文件头说明）
/* 【慢查询缓存】autostart/sys-restore/winmgr/tts 这几个通道单次就要秒级，
 * 而它们都是只读查询、结果变化慢 —— 统一用这个模块加 TTL 缓存与并发合并。 */
const { makeCached, warmUp } = require('./lib/query-cache');
/* 【冒烟测试】遍历全部工具页 + 辅助窗口，只在 HEHE_SMOKE=1 时运行。
 * 拆成独立模块是为了不再撑大 main.js（棘轮基线 3970 行）。 */
const { runSmokeTest } = require('./lib/smoke-test');
/* 用户可调偏好的规格表（默认值/区间/类型）。**渲染层与主进程共用同一份** ——
 * 主进程侧只有少数几项要用（标尺最小长度、崩溃日志份数、更新缓存时长），
 * 但区间校验必须与设置页一致，否则"设置页夹到 20，主进程照收 999"。
 * 文件在 js/ 下是因为它主要服务渲染层；这里 require 不会引入 electron 依赖。 */
const prefsSpec = require('./lib/prefs-spec');
const { OwnerJobMap } = require('./lib/job-owner');   // 任务归属（谁发起的、关窗时清账）
const { pickSendTarget } = require('./lib/ipc-route'); // 推送发给谁（三档判据，纯函数）
const toolNames = require('./lib/tool-names');      // 工具 id → 中英文名（独立窗口标题用）
const RegexWorker = require('./lib/regex-worker');  // 正则放进 worker_threads 跑（可超时 terminate）
const searchLines = require('./lib/search-lines');   // 匹配偏移 → 行号/行文本（纯函数）
/* 【任务 5 之后这里少了 5 个 require】rm-lockers / links / dir-move /
 * acl-repair / channels 现在只被 ipc/dir-acl-links.js 使用 —— 那两个域连同
 * handle(dirMoveCh.X.Y, ...) 一起搬过去了，模块自己 require 它们。
 * 留着这些 require 就是「main.js 顶部引了但没人用」，ESLint 的
 * no-unused-vars 会立刻报出来（它确实报了，我才发现的）。 */
bootMark('deps-loaded');

const isMac = process.platform === 'darwin';
const isWin = process.platform === 'win32';
let win = null;
let tray = null;
let isQuitting = false;
let jobSeq = 0;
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
const jobs = new OwnerJobMap(() => {
  const s = currentSender();
  return (s && typeof s.id === 'number') ? s.id : null;
});
let lastCpuSample = null;
let lastProcSnap = null;
/* ---------------- data store ---------------- */
const storeFile = () => path.join(app.getPath('userData'), 'hehe-data.json');
/* 崩溃日志目录。放在 userData 下，与数据文件同一个根 ——
 * 用户要把它发给开发者时只需要知道一个位置（设置页有「打开日志目录」入口）。 */
const crashLogDir = () => path.join(app.getPath('userData'), 'logs');
/* 上次是否异常退出。启动时读一次并清掉标记，之后固定用这个值，
 * 免得中途再打开设置页时又把它当成"本次异常"。 */
let lastSessionCrashed = false;
let storeData = require('./lib/store-defaults').makeDefaultStore(storeMigrations.CURRENT_SCHEMA_VERSION);
// 记录 store 是否加载成功。损坏的 hehe-data.json 会让 loadStore 静默回退默认值，
// 此时 clipHistory 是空的——若照常跑清扫，clip-img 里的所有图片都会被当孤儿删光。
let storeLoadFailed = false;
/* 数据文件来自更高版本时只读打开：保留数据、阻断写盘，避免旧程序把新字段写没。 */
let storeFutureVersion = 0;
/* 加载失败时保存的原始损坏文件副本路径（供界面提示用户「原文件在这里」）。 */
let storeCorruptCopy = null;
let saveTimer = null, factoryResetPending = false;
/* 写盘失败只提示一次（理由见 flushStore 的 catch） */
let storeFailNotified = false;
/* 损坏态下「已停写」只提示一次（理由见 flushStore 开头的写保护） */
let storeWriteBlockedNotified = false;
function loadStore() {
  /* 【读取顺序全部收在 lib/store-load.js】reviver 防原型污染 → 版本迁移 →
   * 结构规整 → 损坏副本。原来这段全在 main.js 里，任何一步顺序错了都可能
   * 把用户数据覆盖成默认值。现在这里只负责把结果写回进程状态。 */
  const r = storeLoad.loadWithRecovery(storeFile(), storeData);
  storeData = r.data;
  if (r.fixed.length) console.error('[store] 数据结构异常，已规整：' + r.fixed.join(', '));
  if (r.loadFailed) {
    storeLoadFailed = true;
    storeFutureVersion = r.futureVersion || 0;
    storeCorruptCopy = r.corruptCopy;
    console.error(r.readOnly
      ? '[store] 数据文件来自更高版本（' + r.futureVersion + '），本次只读打开，已停止写入'
      : '[store] 读取失败，本次禁用依赖 store 的清扫：' + (r.error && r.error.message));
    if (r.corruptCopy) console.error('[store] 原文件已另存为', r.corruptCopy);
    else if (r.error) console.error('[store] 另存损坏文件失败（原文件仍在原位）');
  }
}
function saveStore() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushStore, 200);
}
function flushStore() {
  clearTimeout(saveTimer);
  saveTimer = null; if (factoryResetPending) return;
  /* 【损坏态必须停写，否则第一次变更就把原文件换成空数据】
   * loadStore 解析失败后 storeData 停在默认值，而 storeSet 是**任何**一次变更
   * 都会走的路（拨开关、记一条剪贴板、加一条笔记…），200ms 后这份默认值就会
   * 原子覆盖 hehe-data.json。上面虽然另存了 .corrupt- 副本，但当前数据文件
   * 一旦变成空数据，用户就只剩"手工把副本改回去"这一条路，而界面提示只停 12 秒。
   * 停写之后：用户删掉损坏的数据文件再重启即可恢复写入（ENOENT 走正常分支），
   * 或者把副本改回原名重启 —— 两种都是"用户自己决定"，不再是程序替他决定。 */
  if (storeLoadFailed) {
    if (!storeWriteBlockedNotified) {
      storeWriteBlockedNotified = true;
      console.error(storeFutureVersion
        ? '[store] 数据文件来自更高版本（' + storeFutureVersion + '），已停止写入；请升级程序后再修改数据'
        : '[store] 数据文件损坏，已停止写入：删除损坏的数据文件或用副本覆盖后重启即可恢复');
    }
    return;
  }
  try {
    const tmp = storeFile() + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(storeData, null, 2));
    fs.renameSync(tmp, storeFile()); // 原子替换，避免断电/崩溃截断数据
  } catch (e) {
    console.error('store save failed', e);
    /* 【写盘失败不能只留在控制台】store:set 是「先改内存、200ms 后落盘」，
     * 落盘这一刻的失败发生在 invoke 返回之后，渲染层早已收到 success。
     * 磁盘满 / 文件被占用时，用户设的选项、写的笔记看着都保存了，
     * 重启后全部回到旧值 —— 和 R97-01 的浏览器模式是同一类问题。
     * 每次运行只提示一次，避免 200ms 一次的 flush 把界面刷满。 */
    if (!storeFailNotified) {
      storeFailNotified = true;
      try { send(CH.APP.STORE_FAIL, { message: fmtErr(e) }); } catch (e2) {}
    }
  }
}
function storeGet(key, def) {
  const parts = String(key).split('.');
  let cur = storeData;
  for (const p of parts) { if (cur == null || typeof cur !== 'object') return def; cur = cur[p]; }
  return cur === undefined ? def : cur;
}
function storeSet(key, val) {
  const parts = String(key).split('.');
  let cur = storeData;
  for (let i = 0; i < parts.length - 1; i++) { if (typeof cur[parts[i]] !== 'object' || cur[parts[i]] === null) cur[parts[i]] = {}; cur = cur[parts[i]]; }
  cur[parts[parts.length - 1]] = val;
  saveStore();
  return true;
}

/** 读一项用户偏好（带区间夹取），主进程侧用。
 *
 *  【为什么不像渲染层那样缓存】
 *  主进程用到的地方只有三处（标尺最小长度、崩溃日志份数、更新缓存时长），
 *  都是低频路径（开标尺、写日志、点检查更新）。每次现读 storeData 更简单，
 *  也不会出现"渲染层改了、主进程缓存没更新"的不一致。
 *
 *  @param {string} key SPECS 里的键
 *  @returns {number|boolean} 已夹到合法区间的值；键不存在时返回 undefined
 */
function prefsGet(key) {
  const spec = prefsSpec.SPECS[key];
  if (!spec) return undefined;
  const all = storeGet('settings.prefs', null);
  const raw = (all && typeof all === 'object' && all[key] !== undefined) ? all[key] : spec.def;
  return prefsSpec.normalize(key, raw);
}

/* ---------------- helpers ---------------- */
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
const als = new (require('async_hooks').AsyncLocalStorage)();

/* 当前 handler 调用来自哪个 webContents。没有上下文时返回 null。 */
function currentSender() {
  const st = als.getStore();
  return (st && st.sender) || null;
}

const ipcCtx = require('./ipc/ctx').createIpcCtx({
  getWin: () => win,
  getJobs: () => jobs,
  nextJobSeq: () => ++jobSeq,
  getIsWin: () => isWin,
  getIsMac: () => isMac,
});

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
function send(ev, data) {
  const target = currentSender();
  switch (pickSendTarget(target)) {
    case 'sender':
      /* 【发送失败不能回退主窗】isDestroyed() 与 send() 之间存在竞态：窗口
       * 正好在这两步之间关闭时，sender.send 会抛 "Object has been destroyed"。
       * 旧写法 catch 后掉进下面的 ipcCtx.send —— 把本该丢弃的事件塞给主窗，
       * 正好复现了 lib/ipc-route.js 要消灭的串扰（主窗同页会认领别人的任务）。
       * 发送失败就丢弃，与判据返回 drop 同一语义。 */
      try { target.send(ev, data); return; } catch (e) {
        console.warn('[ipc] 推送失败，已丢弃 ' + ev + '：' + ((e && e.message) || e));
        return;
      }
    case 'drop':
      /* 不静默：排查「进度条不动」时，最想知道的就是"事件到底有没有发出去"。
       * 一行 warn 就能把这条路径与「任务根本没启动」区分开。 */
      console.warn('[ipc] 丢弃推送 ' + ev + '：发起它的窗口已关闭（不回退主窗口，避免串到别人的任务）');
      return;
    default:
      break;
  }
  ipcCtx.send(ev, data);
}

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
function broadcastUiPrefs() {
  const payload = {
    lang: uiLang,
    accent: currentAccent,
    theme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
    /* 取 store 里的实际值，而不是另存一份内存副本 ——
     * 那份副本会因为「谁最后写的」而漂移。 */
    prefs: storeGet('settings.prefs', null),
  };
  const targets = [win, ...toolWindows, ...auxWindows()];
  for (const w of targets) {
    if (!w || w.isDestroyed()) continue;
    try { w.webContents.send(CH.APP.UI_PREFS_CHANGED, payload); } catch (e) { /* 窗口刚销毁，忽略 */ }
  }
}

function fmtErr(e) { return (e && e.message) || String(e); }
const handle = (ch, fn) => ipcMain.handle(ch, async (e, ...args) => {
  if (!windowSecurity.isTrustedSender(e, __dirname)) {
    return { ok: false, code: 'UNTRUSTED_SENDER', error: '拒绝非应用页面调用桌面功能', advice: '请从应用窗口使用该功能' };
  }
  // 高危能力门禁：未在设置里开启的能力，其 IPC 一律拒绝。
  // 放在统一包装里而不是逐个 handler 里，避免以后新增 handler 时忘了加。
  // sys:power / svc:action 由各自 handler 按 action 精细判定（锁屏、启动服务无害）。
  const cap = CAP_GATED_CHANNELS[ch];
  if (cap && !dangerousEnabled(cap)) {
    /* 【门禁拒绝也要带 code / advice，形状与正常错误分支一致】
     * 下面 catch 分支返回的是 { ok:false, error, code, advice }，
     * 而这里原来只有 error —— 于是 js/api.js 里
     *   if (r && r.code) err.code = r.code;
     *   if (r && r.advice) err.advice = r.advice;
     * 两行全部落空，调用方拿到的 e.code 恒为 undefined，
     * 「按码分支」的逻辑（例如引导用户去设置页开启）根本走不到。
     * 拒绝理由本来就知道（就是没开这个能力），没道理不告诉前端。 */
    return {
      ok: false,
      error: dangerousDenied(cap),
      code: 'CAP_DENIED',
      advice: dangerousDeniedAdvice(cap)
    };
  }
  /* 【把「谁调用的」记进 ALS，供 send() 定向推送】
   * als.run 的作用域必须**包住整个 fn 的执行**，包括它 await 出去的一切、
   * spawn 的子进程 data 回调、以及 setTimeout —— 那些正是发 job:stream 的地方。
   * 已用探针验证 ALS 能穿过 spawn 回调（这是整套路由的前提）。
   *
   * e.sender 指向发起调用的 webContents。它在 handler 返回后可能已被销毁
   * （用户关掉了那个窗口），所以 send() 里每次都要判 isDestroyed，不能缓存。 */
  return als.run({ sender: e && e.sender }, async () => {
    try { return { ok: true, data: await fn(e, ...args) }; }
    catch (err) {
      /* 结构化错误：除了原来给渲染端用的 error 字符串，再附带稳定错误码与建议操作。
         渲染端 window.api.invoke 仍然 throw new Error(error)，旧代码零改动；
         需要更细信息的地方可以读 err.code / err.advice。 */
      const payload = errorInfo.toPayload(err);
      return { ok: false, error: payload.message, code: payload.code, advice: payload.advice };
    }
  });
});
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
/* 【实现搬到 lib/spawn-detached.js】
 * ipc/media-ffmpeg.js 的录制/转码域里有同样形态的 6 处 taskkill，
 * 而那个模块拿不到 main.js 里的局部函数 —— 只在这里修，媒体域照旧裸 spawn，
 * 就成了「修了一半」：测试断言 main.js 已经没有裸 spawn，看起来问题已解决。
 * 搬到 lib/ 之后两边 require 同一份，断言也能按整棵主进程树来写。
 * 这里保留同名绑定，避免动几十处调用点（行为不变）。 */
const { spawnDetached } = require('./lib/spawn-detached');
const { normalizePowerShell } = require('./lib/ps-path');

function runCmd(cmd, args, opts = {}) {
  /* PATH 可能缺 WindowsPowerShell（打包机、被安全软件改过的环境）：
   * 统一把 powershell / powershell.exe 换成绝对路径，其它命令不动。 */
  cmd = normalizePowerShell(cmd);
  const enc = opts.encoding || 'utf8';
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: opts.timeout || 30000, maxBuffer: 32 * 1024 * 1024, cwd: opts.cwd, encoding: enc === 'gbk' ? 'buffer' : enc }, (err, stdout, stderr) => {
      if (enc === 'gbk') {
        const dec = new TextDecoder('gbk');
        stdout = /** @type {any} */ (dec.decode(stdout || Buffer.alloc(0)));
        stderr = /** @type {any} */ (dec.decode(stderr || Buffer.alloc(0)));
      }
      const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
      /* 【超时不能伪装成"命令失败"】execFile 超时后 err.killed=true、err.code 可能是
       * 字符串（'ETIMEDOUT'），落到下面就是 code=1 —— 按退出码判成败的调用方
       * （7z 的"密码错"、reg 的"查不到项"）会把超时误报成另一种原因，用户去查
       * 一个根本不存在的问题。单独标出来，code 也换成稳定的 CMD_TIMEOUT。 */
      const timedOut = !!(err && (err.killed || err.signal === 'SIGTERM'));
      if (opts.throwOnNonZero && err) {
        /* 自定义字段要在类型上显式声明（项目约定见 writeFileAtomic 的 ROLLBACK_FAILED），
         * 否则 checkJs 会把「给原生 Error 加字段」当成缺陷、类型错误计数会涨。 */
        const e0 = /** @type {Error & {code?:string, timedOut?:boolean}} */ (sanitizeCmdError(err, args));
        if (timedOut) { e0.code = 'CMD_TIMEOUT'; e0.timedOut = true; }
        reject(e0);
        return;
      }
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
      if (code !== 0 && !opts.allowNonZero) {
        const e2 = /** @type {Error & {code?:string|number, stdout?:string, stderr?:string, timedOut?:boolean}} */ (sanitizeCmdError(err, args));
        /* 附上输出与退出码：排错时最需要程序自己说了什么 */
        e2.stdout = /** @type {any} */ (stdout) || '';
        e2.stderr = /** @type {any} */ (stderr) || '';
        e2.code = timedOut ? 'CMD_TIMEOUT' : code;
        e2.timedOut = timedOut;
        reject(e2);
        return;
      }
      resolve({ stdout: stdout || '', stderr: stderr || '', code, timedOut });
    });
  });
}
/* 命令行脱敏：execFile 的 err.message 是**完整命令行**。
 * 7z 只支持 -p<密码> 一种传参方式，密码必然会出现在 argv 里，
 * 也就必然出现在 err.message 中。这个 message 会经 handle() 原样返回渲染层，
 * 渲染层再 toast 出来 —— 等于把密码弹在屏幕上。
 * 这里统一把 -p<非空白> 与 password= / token= 之类抹成 ***。 */
function sanitizeCmdError(err, args) {
  const msg = String((err && err.message) || err || '');
  /* 脱敏规则收成一个函数：message 与 stack 都要过一遍。
   * 【为什么 stack 也必须过】execFile 的 err.stack 第一行就是 err.message
   * （实测：`Error: Command failed: ... -pmy secret pass`）。原实现只清理了
   * message，然后把**未清理的** err.stack 原样赋给新错误 ——
   * lib/errors.js 的 toPayload 会把 err.stack 塞进 detail 字段（注释写的是
   * 「可展开技术详情用于排查」）。今天 detail 还没回传到界面，但这是一颗
   * 埋着的雷：谁把 detail 接出去，密码就跟着出去了。既然清理只要一行，就别留。 */
  const mask = (text) => {
    let s = String(text == null ? '' : text);
    /* 【顺序是硬的：先按 args 原文精确替换，再跑正则】
     * 反过来的话，`\s-p\S+` 会先把 `-pmy secret pass` 啃成 `-p*** secret pass`，
     * 之后 `s.includes('-pmy secret pass')` 永远为假 —— 补丁看着写了、实际无效。
     * 实测踩过这个坑（改完仍泄漏后半个密码）。 */
    for (const a of (args || [])) {
      const v = String(a);
      if (v.length <= 2) continue;
      if (/^-p./i.test(v)) {
        if (s.includes(v)) s = s.split(v).join('-p***');
        continue;
      }
      const mPwd = /^(--pass(?:word)?=)(.+)$/i.exec(v);
      if (mPwd && mPwd[2] && s.includes(v)) s = s.split(v).join(mPwd[1] + '***');
    }
    /* 【分离形态：`['--password', 'my secret pass']`】值里有空格，既不匹配
     * `--password=...`，也过不了下面那条「无空格长串」规则，而正则
     * `\s--password[=\s]\S+` 只吃掉第一个词 —— 后半个密码会留在 message/stack 里。
     * 当前全项目没有这种调用点（7z 走 -p<密码> 单参数），属纵深防御。
     * 只在「值紧跟在开关后面」时替换，避免把整条报错里同名的普通词也抹掉。 */
    const SENSITIVE_FLAGS = /^(?:-p|--pass(?:word)?|--token|--secret|--api-?key)$/i;
    const escRe = (x) => String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (let i = 0; i < (args || []).length - 1; i++) {
      const flag = String(args[i]);
      const val = String(args[i + 1]);
      if (!SENSITIVE_FLAGS.test(flag) || !val) continue;
      s = s.replace(new RegExp('(' + escRe(flag) + '\\s+)' + escRe(val), 'g'), '$1***');
    }
    s = s
      .replace(/\s-p\S+/g, ' -p***')                       // 7z 密码
      .replace(/\s--password[=\s]\S+/gi, ' --password=***')
      .replace(/(password|passwd|token|secret|apikey|api_key)\s*[=:]\s*\S+/gi, '$1=***');
    // 参数里若有长字符串（>=6 位）也抹掉，防止未命中上面模式的传递方式
    for (const a of (args || [])) {
      const v = String(a);
      if (v.length >= 6 && /^[A-Za-z0-9!@#$%^&*()_+\-=\[\]{};:'",.<>\/?\\|`~]{6,}$/.test(v) && s.includes(v)) {
        s = s.split(v).join('***');
      }
    }
    return s;
  };
  const clean = mask(msg);
  const e = /** @type {Error & {code?: string|number}} */ (new Error(clean));
  e.code = (err && err.code) || 'CMD_FAILED';
  if (err && err.stack) e.stack = mask(err.stack);
  return e;
}
// Windows PowerShell 输出默认是 OEM 代码页（GBK），强制其以 UTF-8 输出，避免中文乱码
function ps(script, timeout = 30000, cwd) {
  return runCmd('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ' + script], { timeout, encoding: 'utf8', cwd });
}

/* 【容错的 ps：拿不到结果时不抛完整命令行】
 * runCmd 在「非零退出且无 stdout」时会 reject，而 err.message 是**整条命令行**
 * （execFile 的原样拼接）。系统还原点的查询在「没有还原点 / 系统保护未启用」
 * 时就正是这种形态 —— 直接抛出去会把一条几百字符的命令弹到界面上（实测截图
 * 里就是一行 "Command failed: powershell.exe ... Get-ComputerRestorePoint"）。
 * 这里把失败折叠成 failed:true，由调用方给出人话提示。 */
async function psSoft(script, timeout = 30000) {
  try {
    return await ps(script, timeout);
  } catch (err) {
    return { stdout: '', stderr: '', code: -1, failed: true, error: String((err && err.message) || err) };
  }
}
// 异步存在性判断：只有 ENOENT/ENOTDIR 算不存在，权限/占用错误必须抛出。
async function pathExists(p) { return fsExists.lstatExists(fsp, p); }

/* 生成不覆盖的目标路径：已存在则自动加序号。
 * 借鉴 YourCatFileAssistant「已存在的文件不覆盖，按序号生成新名称」的做法，
 * 供目标体积压缩与归档解压共用。
 * relName 来自压缩包条目等外部输入，必须挡住路径穿越（..）和绝对路径。 */
async function uniqueTarget(root, relName) {
  const base = pathGuard.resolveInside(root, relName);
  if (!(await pathExists(base))) return base;
  const dir = path.dirname(base);
  const ext = path.extname(base);
  const stem = path.basename(base, ext);
  for (let i = 1; i < 10000; i++) {
    const cand = path.join(dir, `${stem}(${i})${ext}`);
    if (!(await pathExists(cand))) return cand;
  }
  throw new Error('无法生成不重名的目标路径：' + relName);
}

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
async function moveFile(src, dst) {
  try {
    await fsp.rename(src, dst);
    return { moved: true, copied: false };
  } catch (err) {
    if (err && err.code === 'EXDEV') {
      const st = await fsp.stat(src);
      /* 【copyFile 只能搬文件，搬目录会 EPERM（实测）】
       * env-manager 安装时 moveFile 的源是「解压出来的目录」，一旦
       * HEHE_TEST_DATA/挂载点/符号链接导致跨卷，走旧分支必失败，
       * 回滚那一步同样失败 → 安装半残。目录必须用递归复制。 */
      if (st.isDirectory()) {
        await fsp.cp(src, dst, { recursive: true, force: true });
        const dstSt = await fsp.stat(dst).catch(() => null);
        if (!dstSt || !dstSt.isDirectory()) {
          await fsp.rm(dst, { recursive: true, force: true }).catch(() => {});
          throw new Error('跨盘搬运失败：目录复制后目标不存在');
        }
        /* 【源删不掉不能静默当成功】原来这里 .catch(() => {}) 直接吞掉：
         * 源被占用时调用方拿到 {moved:true}，以为已经搬走，源其实还在（双份）。
         * 不改 moved/copied 语义（打断调用方更糟），但如实带上 srcLeftBehind。 */
        const rmErr = await fsp.rm(src, { recursive: true, force: true }).catch((e) => e);
        if (rmErr) console.warn('[fs] 跨盘搬运：目标已就位但源删除失败，源仍保留：' + src + '（' + (rmErr.code || rmErr.message) + '）');
        return { moved: true, copied: true, srcLeftBehind: !!rmErr };
      }
      await fsp.copyFile(src, dst);
      const dstSt = await fsp.stat(dst).catch(() => null);
      if (!dstSt || dstSt.size !== st.size) {
        // 复制不完整：删掉半成品，源保持不动，让调用方看到真实失败
        await fsp.rm(dst, { force: true }).catch(() => {});
        throw new Error('跨盘搬运失败：复制后大小不符（源 ' + st.size + ' / 目标 ' + (dstSt ? dstSt.size : 0) + '）');
      }
      const rmErr2 = await fsp.rm(src, { force: true }).catch((e) => e);
      if (rmErr2) console.warn('[fs] 跨盘搬运：目标已就位但源删除失败，源仍保留：' + src + '（' + (rmErr2.code || rmErr2.message) + '）');
      return { moved: true, copied: true, srcLeftBehind: !!rmErr2 };
    }
    throw err;
  }
}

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
function isOwnTempName(name) { return tempNames.isOwnTempName(name); }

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
const PS_PATH_BATCH = 60;


/* ---------------- 高危功能开关 ----------------
   高危 = 可能造成数据丢失或系统级不可逆影响（删文件、清空回收站、杀进程、
   改 hosts、重启系统…）。这类能力默认关闭，必须先在「设置 → 高危功能」里
   显式开启才能使用。
   门禁放在主进程而不是渲染层：渲染层的 if 只是界面约束，任何一次误改或
   绕过都可能让删文件的 IPC 直接生效。主进程这里是最后一道闸。 */
/* 【高危能力的名称与描述是双语的，且必须留在主进程】
 * 这些名字会出现在三个地方：
 *   1) 设置页的能力清单（渲染层直接显示 dangerous:list 的结果）
 *   2) 门禁拒绝时的错误文案（dangerousDenied 在主进程生成）
 *   3) 部分锁工具顶部的提示卡（渲染层复述「哪一项被锁」）
 * 早期只有中文，托盘修了、这里没跟上：英文界面下「设置 → 高危功能」
 * 整页中英混排（分区标题是英文，每一项能力名却是中文）。
 * 语言用渲染层通过 app:set-lang 传过来的 uiLang，与托盘同一份。 */
const CAP_TEXT = {
  zh: {
    'file-delete': ['删除文件', '删除重复文件、空目录、笔记、剪贴板图片等（不进回收站）'],
    'junk-clean': ['垃圾清理', '清理临时文件、浏览器缓存、缩略图、下载目录安装包与系统日志（安装包默认不勾选）'],
    'recycle-empty': ['清空回收站', '永久清空系统回收站，不可恢复'],
    'process-kill': ['结束进程', '强制结束任意进程，未保存数据会丢失'],
    'service-stop': ['停止系统服务', '停止正在运行的 Windows 服务，依赖它的程序可能异常退出'],
    'system-power': ['关机 / 重启 / 休眠', '执行关机、重启、休眠等系统电源操作（锁屏与睡眠不受限制）'],
    'hosts-edit': ['编辑 Hosts', '写入系统 hosts 文件并刷新 DNS，影响全机解析'],
    'registry-edit': ['注册表与右键菜单', '删除开机自启项、切换 Win11 经典右键菜单'],
    /* 目录搬家最坏的结果是「源目录删了、链接是坏的、数据在别处」——
     * 用户会以为文件丢了。中间态（已改名但链接没建成）尤其危险，
     * 所以它必须是独立的高危能力，不能借用 file-delete。 */
    'dir-move': ['目录搬家（建链接替身）', '把目录搬到别处并在原位置建目录联接；失败时可能留下坏链接'],
    'acl-repair': ['取得所有权 / 修复权限', '改文件所有者并授予完全控制；会放宽该路径（及其子项）的访问权限'],
    /* 还原点删除会连带清掉该卷上的其它卷影副本（备份软件、文件历史也可能用），
     * 且不可恢复 —— 所以它是独立能力，不借用 file-delete。 */
    'restore-point-delete': ['删除系统还原点', '删除卷影副本（系统还原点）；不可恢复，且会同时清掉该卷上的其它卷影副本'],
  },
  en: {
    'file-delete': ['Delete files', 'Delete duplicate files, empty folders, notes, clipboard images, etc. (bypassing the Recycle Bin)'],
    'junk-clean': ['Junk cleanup', 'Clean temp files, browser caches, thumbnails, downloaded installers and system logs (installers are unchecked by default)'],
    'recycle-empty': ['Empty Recycle Bin', 'Permanently empty the Recycle Bin; this cannot be undone'],
    'process-kill': ['Kill processes', 'Force-kill any process; unsaved work is lost'],
    'service-stop': ['Stop services', 'Stop running Windows services; programs that depend on them may fail'],
    'system-power': ['Shutdown / restart / hibernate', 'Shut down, restart or hibernate the system (lock and sleep are not restricted)'],
    'hosts-edit': ['Edit hosts', 'Write the system hosts file and flush DNS; affects name resolution machine-wide'],
    'registry-edit': ['Registry and context menu', 'Remove startup entries, switch to the Windows 11 classic context menu'],
    'dir-move': ['Folder move (with link)', 'Move a folder elsewhere and leave a directory junction behind; a failed run may leave a broken link'],
    'acl-repair': ['Take ownership / repair permissions', 'Change the owner and grant full control; widens access for that path and everything under it'],
    'restore-point-delete': ['Delete restore points', 'Delete shadow copies (restore points); cannot be undone and also clears other shadow copies on that volume'],
  },
};
/* 清单顺序即设置页展示顺序（显式列出，不靠对象键顺序）。 */
const DANGEROUS_CAP_IDS = [
  'file-delete', 'junk-clean', 'recycle-empty', 'process-kill', 'service-stop',
  'system-power', 'hosts-edit', 'registry-edit', 'dir-move', 'acl-repair',
  'restore-point-delete',
];
function capText(id) {
  const pack = CAP_TEXT[uiLang] || CAP_TEXT.zh;
  const pair = pack[id] || CAP_TEXT.zh[id] || [id, ''];
  return { name: pair[0], desc: pair[1] };
}
/* 用取值器而不是快照：语言切换后同一处代码（dangerousDenied / dangerous:list）
 * 立刻给出新语言的文案，不需要重建这个对象。 */
const DANGEROUS_CAPS = {};
for (const id of DANGEROUS_CAP_IDS) {
  Object.defineProperty(DANGEROUS_CAPS, id, { get() { return capText(id); }, enumerable: true });
}
// 默认全部关闭；用户在设置里开启的存到 settings.dangerousCaps（数组）
function dangerousEnabled(cap) {
  const list = storeGet('settings.dangerousCaps', []);
  return Array.isArray(list) && list.indexOf(cap) !== -1;
}
// 需要高危权限的 IPC 通道 → 所属能力
const CAP_GATED_CHANNELS = {
  'fs:delete': 'file-delete',
  'fs:delete-empty': 'file-delete',
  /* 【fs:rename 为什么也归到 file-delete】
   * 它是一个「移动文件到任意位置」的原语：可以把自己的文件搬进 Startup 实现自启，
   * 也可以在 overwrite=true 时覆盖目标同名文件（等于删掉了目标那份）。
   * 语义上它就是「删除 + 新建」的组合，而同一批写盘通道
   * （fs:write-text / fs:write-file-b64 / fs:merge-parts / zip:compress）
   * 都走 checkOverwritable 闸门，唯独它既没闸门、也不在门禁表里 ——
   * 等于一个不受任何高位约束的任意外写入口。
   * 现在两者都补上：目标路径过 checkOverwritable，通道归 file-delete 门禁。 */
  'fs:rename': 'file-delete',
  'clip:remove-images': 'file-delete',
  /* 曾经还有一条 'clip:gc-images': 'file-delete'。
   * 那个通道已经删了（孤图清扫改成启动时走 sweepClipImages()），
   * 但门禁表里留了这一行 —— 门禁是「通道名 → 能力」的映射表，
   * 条目指向一个不存在的通道时不会报错，只会永远不被查到。
   * 它不会造成安全漏洞，但会让「表里有多少条、对应多少通道」这种
   * 对账永远差一条，也让后来者以为还有这么个入口可用。
   * 现在由 test-ipc-channels 强制对账（表里每条都必须真注册过），删掉才绿。 */
  'fs:clean-junk': 'junk-clean',
  'sys:recycle-empty': 'recycle-empty',
  'proc:kill': 'process-kill',
  'file:unlock': 'process-kill',
  'svc:action': 'service-stop',
  'hosts:write': 'hosts-edit',
  'hosts:restore': 'hosts-edit',
  'autostart:delete': 'registry-edit',
  'autostart:enable': 'registry-edit',
  'ctxmenu:classic': 'registry-edit',
  // 逐条禁用/启用右键菜单项改的是同一类 HKCR 键，与「Win11 经典菜单」等价，
  // 之前漏在门禁外：没开开关的用户也能直接调它写注册表。
  'ctxmenu:toggle': 'registry-edit',
  /* 清理僵尸链接 = 删除文件系统条目，按删除门禁管 */
  'link:remove': 'file-delete',
  /* 目录搬家会复制/改名/建链接/删备份，最坏情况是「数据在别处、链接是坏的」，
   * 单独一个能力，不能借用 file-delete */
  'dir:move': 'dir-move',
  /* 【权限修复必须走门禁】
   * 早期 DANGEROUS_CAPS 里声明了 acl-repair，但没有任何通道映射到它，
   * TOOL_DANGEROUS_CAPS 里也没有这个工具 —— 结果是设置页的开关拨了不生效、
   * 工具卡片不标红、只要以管理员运行就能直接调 acl:repair。
   * 而「改所有者 + 递归放宽整棵子树的权限」是这批功能里影响面最大的一个
   * （对目录递归就是一次性放开其下所有条目），所以它不能只靠「用户看得见」。 */
  'acl:repair': 'acl-repair',
  /* 删除还原点会连带清掉该卷的其它卷影副本，且不可恢复 —— 单独能力 */
  'sys:restore-delete': 'restore-point-delete'
};
// sys:power 通道里既有危险动作（关机/重启/休眠）也有无害动作（锁屏/睡眠），
// 睡眠只是把内存转成待机状态、不会丢数据，所以不纳入高危门禁。
const DANGEROUS_POWER_ACTIONS = ['hibernate', 'restart', 'shutdown'];
/* 门禁拒绝文案也要双语：它会直接弹在界面上（toast / 错误提示）。
 * 只翻能力名是不够的 —— 整句「…属于高危功能，已默认关闭…」同样是中文。 */
const GATE_TEXT = {
  zh: (name) => `「${name}」属于高危功能，已默认关闭。请到「设置 → 高危功能」中开启后再使用。`,
  en: (name) => `"${name}" is a high-risk feature and is currently off. Enable it under Settings → High-risk features first.`,
};
function dangerousDenied(cap) {
  const pack = GATE_TEXT[uiLang] || GATE_TEXT.zh;
  return pack(DANGEROUS_CAPS[cap].name);
}
/* 门禁拒绝时的「下一步该做什么」。
 * 与 dangerousDenied 分开成两个函数，是因为它们回答的是不同问题：
 *   前者说「为什么被拦」，后者说「怎么才能用」。
 * js/api.js 会把 advice 拼在错误文本后面（errText 里 `msg + '\n建议：' + advice`），
 * 所以这里给一句可直接照做的操作路径，不要重复上面那句。 */
const GATE_ADVICE = {
  zh: (name) => `打开「设置 → 高危功能」，找到「${name}」并打开开关，然后重试。`,
  en: (name) => `Open Settings → High-risk features, turn on "${name}", then try again.`,
};
function dangerousDeniedAdvice(cap) {
  const pack = GATE_ADVICE[uiLang] || GATE_ADVICE.zh;
  return pack(DANGEROUS_CAPS[cap].name);
}
handle(CH.DANGEROUS.LIST, () => ({
  caps: DANGEROUS_CAP_IDS.map(id => ({
    id, name: DANGEROUS_CAPS[id].name, desc: DANGEROUS_CAPS[id].desc, enabled: dangerousEnabled(id)
  })),
  enabled: DANGEROUS_CAP_IDS.filter(dangerousEnabled)
}));
handle(CH.DANGEROUS.SET, (e, cap, on) => {
  if (!DANGEROUS_CAP_IDS.includes(cap)) throw new Error('未知的高危功能项');
  const list = new Set(Array.isArray(storeGet('settings.dangerousCaps', [])) ? storeGet('settings.dangerousCaps', []) : []);
  if (on) list.add(cap); else list.delete(cap);
  storeSet('settings.dangerousCaps', [...list]);
  return { id: cap, enabled: on };
});
// 工具 id → 涉及的高危能力。渲染层据此把工具卡片标红。
// 显式列出而不是从通道名反推：通道前缀（fs:、sys:…）跟工具 id 对不上，
// 反推会把「文件处理」整个模块都标红，失去区分意义。
const TOOL_DANGEROUS_CAPS = {
  'junk-clean': ['junk-clean'],
  'empty-dir-clean': ['file-delete'],
  /* 【批量重命名 / 批量改后缀 也依赖 file-delete】
   * fs:rename 归到 file-delete 门禁之后（见 CAP_GATED_CHANNELS 的说明），
   * 这两个工具就成了"必须开启该能力才能用"的功能。若不在这里登记，
   * 设置页的开关拨了不生效、工具卡片也不标红 —— 用户看到的是
   * 「功能点了没反应」，而不是「需要先开启高危能力」。 */
  'batch-rename': ['file-delete'],
  'batch-ext': ['file-delete'],
  'dedupe': ['file-delete'],
  'local-notes': ['file-delete'],
  'clipboard-history': ['file-delete'],
  'process-manager': ['process-kill'],
  'file-unlock': ['process-kill'],
  'port-occupy': ['process-kill'],
  'services-power': ['service-stop'],
  'quick-ops': ['system-power', 'recycle-empty'],
  'hosts-edit': ['hosts-edit'],
  'autostart': ['registry-edit'],
  'win-classic-menu': ['registry-edit'],
  'dir-move': ['dir-move'],
  'link-doctor': ['file-delete'],
  /* 诊断（acl:diagnose）是只读的，不进这张表；只有真正改权限的 acl:repair 计入 */
  'acl-repair': ['acl-repair'],
  /* 还原点工具里「列出 / 创建 / 启用保护」都是无害的，只有删除要能力；
   * 因此它进 DELETE_ONLY_TOOLS（部分锁定），不整页锁死。 */
  'restore-points': ['restore-point-delete']
};
handle(CH.DANGEROUS.TOOL_CAPS, () => {
  const out = {};
  for (const [tool, caps] of Object.entries(TOOL_DANGEROUS_CAPS)) {
    out[tool] = { caps, enabled: caps.some(c => dangerousEnabled(c)) };
  }
  return out;
});

/* ---------------- window ---------------- */
// 系统主题变化时广播到渲染端（跟随系统模式下同步深浅色）
nativeTheme.on('updated', () => {
  send('settings.theme-changed', nativeTheme.shouldUseDarkColors);
});
/* ---------------- 启动进度窗 ---------------- */
// 两条启动路径的耗时结构完全不同，所以启动窗只对慢的那条启用：
//
// 【便携版单 exe】双击 → NSIS 解压整个 Electron（实测 6~16s）→ 启动应用（~0.85s）→ 主窗
//   解压阶段由打包时的 NSIS splashImage（assets/splash.bmp）显示；
//   但它只覆盖到解压完成，portable.nsi 在 ExecWait 前就 BgImage::Destroy 了，
//   之后到主窗出现还有 ~0.85s 什么都没画。本启动窗接管这一段，让全程都有反馈。
//
// 【zip 免安装目录版】双击 → 启动应用（~0.64s）→ 主窗
//   快到弹启动窗只会「闪一下」，反而更难看，所以不弹。
//
// 判别依据：PORTABLE_EXECUTABLE_FILE 由 portable.nsi 在 ExecWait 前注入环境变量，
// 只有单文件便携版才有。zip 解压出来的 exe 没有这个变量。
//
// 环境变量：HEHE_SPLASH=1 强制显示（调试用）；HEHE_NOSPLASH=1 关闭；自检（SMOKE/SHOT）一律关闭。
let splashWin = null;
let splashVisible = false; // 启动窗是否真的显示过（没显示过就不需要等淡出）
let mainShown = false;
let splashStage = { pct: 8, label: '正在启动…' }; // 记住最新阶段：启动窗还没加载完时消息会丢，就绪后补发

function splashEnabled() {
  if (process.env.HEHE_NOSPLASH || process.env.HEHE_SMOKE || process.env.HEHE_SHOT) return false;
  if (process.env.HEHE_SPLASH) return true;  // 调试：强制显示
  return !!process.env.PORTABLE_EXECUTABLE_FILE; // 只有单文件便携版慢到值得弹
}
/* 自动化测试不把窗口弹到用户桌面：策略在 lib/window-show.js，run-tests 统一注入 HEHE_TEST_HIDDEN=1。 */

function splashSend(ev, data) {
  if (ev === 'splash:step' && data) splashStage = data;
  if (!splashWin || splashWin.isDestroyed()) return;
  try { splashWin.webContents.send(ev, data); } catch (e) {}
}

function destroySplash() {
  if (!splashWin || splashWin.isDestroyed()) { splashWin = null; return; }
  const s = splashWin;
  splashWin = null;
  try { s.destroy(); } catch (e) {}
}

// 启动窗位置：屏幕正中偏上，避免正好压住主窗将来的位置
function centerSplash(self) {
  try {
    const d = screen.getPrimaryDisplay();
    const wa = d.workArea;
    const [w, h] = self.getSize();
    self.setPosition(
      Math.round(wa.x + (wa.width - w) / 2),
      Math.round(wa.y + (wa.height - h) / 2 - Math.round(wa.height * 0.06))
    );
  } catch (e) {}
}

function createSplash() {
  if (!splashEnabled()) return;
  try {
    splashWin = new BrowserWindow({
      width: 396, height: 188,
      frame: false, transparent: true, resizable: false, movable: true,
      minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, alwaysOnTop: true, hasShadow: false,
      show: false, backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false,
        /* 与主窗口/标尺/贴图/截图窗保持一致：preload 的 isDev 完全依赖这个注入，
         * 漏掉就按开发态处理。splash 目前没用 isDev，但这是隐患 ——
         * 一旦 splash.js 以后要按打包态分支，就会静默走错分支。 */
        additionalArguments: ['--hehe-packaged=' + (app.isPackaged ? '1' : '0')]
      }
    });
    hardenWindow(splashWin);
    const self = splashWin;
    // 便携版：NSIS 在 ExecWait 前已经 BgImage::Destroy 拆掉了自己的解压画面，
    // 之后到主窗出现这一段是「什么都没画」的空档，所以启动窗要立刻显示，越早越好。
    // （zip 版不会走到这里，splashEnabled 已按 PORTABLE_EXECUTABLE_FILE 过滤）
    self.setAlwaysOnTop(true, 'screen-saver');
    centerSplash(self);
    self.on('closed', () => { if (splashWin === self) splashWin = null; });
    // 一有内容就显示（用 ready-to-show 而不是固定延时：延时短了会闪空白窗口，长了又拉大空档）
    self.once('ready-to-show', () => {
      if (mainShown || self.isDestroyed()) return;
      splashVisible = true;
      try { self.showInactive(); } catch (e) { try { self.show(); } catch (e2) {} }
      splashSend('splash:step', splashStage); // 补发启动窗加载期间错过的阶段
    });
    self.loadFile('splash.html', {
      query: {
        accent: storeGet('settings.accent', 'polar') || 'polar',
        theme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
        lang: uiLang,
        v: app.getVersion()
      }
    });
    // 兜底：启动窗自身出问题也不允许拖住主界面。
    // 但只能在真实进度还没超过它时才发，否则会把已经跑到的 70% 阶段
    // 反向改写回 55% —— 渲染端 pct 有 Math.max 保护，label 却是无条件覆盖的。
    setTimeout(() => {
      if (mainShown || splashStage.pct >= 55) return;
      splashSend('splash:step', { pct: 55, label: '加载界面…' });
    }, 300);
    // 兜底：万一主窗 ready-to-show 一直不触发（渲染层崩溃等），启动窗也不能永远盖在最前面
    setTimeout(() => {
      if (mainShown) return;
      mainShown = true;
      try { if (win && !win.isDestroyed()) win.show(); } catch (e) {}
      destroySplash();
    }, 30000);
  } catch (e) {
    console.error('splash failed', e.message);
    splashWin = null;
  }
}

// 主窗显示：先让主窗在启动窗**下面**画好，再让启动窗淡出。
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
const showWindowAfterSplash = WindowShow.createShowWindowAfterSplash({
  isMainShown: () => mainShown,
  setMainShown: (v) => { mainShown = v; },
  getWin: () => win,
  isSplashVisible: () => splashVisible,
  getSplashWin: () => splashWin,
  destroySplash,
  splashSend,
  bootMark,
});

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
function hardenWindow(w) {
  if (!w || w.isDestroyed()) return w;
  try {
    /* ① 一律拒绝新开窗口。需要"点链接开浏览器"的地方走 SHELL.OPEN_URL
     *    （它只允许 http/https，见 ipc/fs-ops.js）。 */
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // Only main-process loadFile/loadURL may replace a document. Local file://
    // links are untrusted too; a new document would inherit this window's preload.
    w.webContents.on('will-navigate', ev => ev.preventDefault());
    w.webContents.on('will-frame-navigate', ev => ev.preventDefault());
    /* ③ 权限：白名单放行，其余拒绝。
     *    · media            —— 录屏要麦克风/摄像头，OCR 要枚举设备 label
     *    · notifications    —— 番茄钟、定时提醒
     *    · clipboard-read   —— 剪贴板历史要读系统剪贴板
     *    · clipboard-sanitized-write —— copyText 走的是渲染层 API，
     *      不需要这条；留注释说明为什么没列它，避免以后乱加。
     *    · fullscreen       —— 截图/贴图窗口进入全屏
     *    其余（geolocation / midi / midiSysex / hid / serial / usb /
     *    background-sync / accelerometer 等）一律拒绝并记一条日志。 */
    const ALLOWED = new Set(['media', 'notifications', 'clipboard-read', 'fullscreen']);
    const ses = w.webContents.session;
    /* 【session 是共享的】主窗与各辅助窗用的是同一个 defaultSession，
     * 所以这两个 handler 只需要装一次；重复装会覆盖，行为仍然一致。
     * 用标记位避免每个窗口都重装一遍（重装本身无害，但会让"到底装了几次"
     * 变得说不清）。 */
    if (!ses.__hehePermBound) {
      ses.__hehePermBound = true;
      ses.setPermissionRequestHandler((wc, permission, callback) => {
        const granted = !!wc && windowSecurity.isTrustedPage(wc.getURL(), __dirname) && ALLOWED.has(permission);
        if (!granted) console.warn('[security] 拒绝权限请求：', permission);
        callback(granted);
      });
      /* 【必须有 checkHandler，而且口径要与 requestHandler 一致】
       * 只装 request 不装 check 会出现"请求被拒但检查通过"的矛盾状态
       * （Chromium 有些路径先问 check 再决定要不要发 request）。 */
      ses.setPermissionCheckHandler((wc, permission) => !!wc && windowSecurity.isTrustedPage(wc.getURL(), __dirname) && ALLOWED.has(permission));
    }
  } catch (e) {
    console.warn('[security] 窗口加固失败：', fmtErr(e));
  }
  return w;
}

/* 崩溃循环保护（见 createWindow 里 render-process-gone 的说明）。
 * 时间戳只在内存里：应用重启即清零，这是对的 —— 每次启动都该有一次自愈机会。 */
const CRASH_LOOP_WINDOW_MS = 2 * 60 * 1000;
const CRASH_LOOP_MAX = 3;
let autoReloadTimes = [];
let crashLoopReported = false;

function createWindow() {
  bootMark('create-window-start');
  mainShown = false; // 窗口可能被销毁后重建（从托盘重新打开），需要重新走一次显示流程
  /* 新窗口 = 新的一次自愈机会。崩溃循环保护把窗口销毁后，
   * 用户从托盘「显示主界面」会走到这里 —— 不重置的话第一次再崩就直接放弃重载，
   * 用户看到的是又一次白屏却没有任何自动恢复。 */
  autoReloadTimes = [];
  crashLoopReported = false;
  /* preload 在渲染进程里拿不到 app（typeof app === 'undefined'，
   * 直接读 app.isPackaged 会抛 TypeError 并被兜底成 isDev=true，
   * 于是打包版也当自己是开发态、测试钩子常驻）。
   * 这里由主进程判断好，通过 additionalArguments 注入给 preload 读。 */
  const packagedArg = '--hehe-packaged=' + (app.isPackaged ? '1' : '0');
  win = new BrowserWindow({
    width: 1000, height: 660, minWidth: 860, minHeight: 580,
    frame: false, show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#202020' : '#F2F3F5',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    title: '核核工具箱',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false,
      additionalArguments: [packagedArg],
      spellcheck: false
    }
  });
  hardenWindow(win);
  Menu.setApplicationMenu(null);
  bootMark('window-created');
  win.loadFile('index.html');
  win.webContents.on('console-message', (...args) => {
    let level, message, source, line;
    if (typeof args[1] === 'number') { level = args[1]; message = args[2]; line = args[3]; source = args[4]; }
    else { const ev = args[0]; level = ev.level; message = ev.message; source = ev.sourceId; line = ev.lineNumber; }
    console.log(`[renderer:${level}]`, message, `(${source}:${line})`);
  });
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
  win.webContents.on('render-process-gone', (e, details) => {
    const reason = details && details.reason;
    const exitCode = details && details.exitCode;
    recordCrash('render-process-gone', {
      detail: crashLog.describeGone(reason, exitCode),
      err: null
    });
    // 用户主动退出（isQuitting）时不重载，否则会拖住退出流程
    if (isQuitting) return;
    // 'killed' 常常是用户在任务管理器里主动结束子进程，也不该自动复活
    if (reason === 'killed' || reason === 'clean-exit') return;
    const now = Date.now();
    autoReloadTimes = autoReloadTimes.filter((t) => now - t < CRASH_LOOP_WINDOW_MS);
    autoReloadTimes.push(now);
    if (autoReloadTimes.length > CRASH_LOOP_MAX) {
      /* 只记一次「触发保护」，不要每轮都写：日志本身也被刷屏就没法看了。 */
      if (!crashLoopReported) {
        crashLoopReported = true;
        recordCrash('renderer-crash-loop', {
          detail: '持续崩溃，已停止自动重载：' + autoReloadTimes.length + ' 次 / '
            + Math.round(CRASH_LOOP_WINDOW_MS / 60000) + ' 分钟'
        });
      }
      /* 【把死窗口关掉，别留一片白给用户】
       * 不销毁的话，托盘「显示主界面」只会把这张白屏窗口再 show() 出来，
       * 用户以为软件坏了。destroy 后 win=null（closed 里会取消它名下的任务），
       * 下一次托盘点击走 createWindow —— 新窗口、计数清零，重新给一次机会。 */
      try { if (win && !win.isDestroyed()) win.destroy(); } catch (err) {}
      return;
    }
    try {
      setTimeout(() => {
        try {
          if (win && !win.isDestroyed()) win.webContents.reload();
        } catch (err) {}
      }, 1200);
    } catch (err) {}
  });
  win.once('ready-to-show', () => { bootMark('ready-to-show'); showWindowAfterSplash(); });
  win.webContents.once('dom-ready', () => splashSend('splash:step', { pct: 72, label: '准备界面…' }));
  win.webContents.once('did-finish-load', () => {
    bootMark('renderer-loaded');
    /* 【首屏加载完就排预热】此时用户刚看到界面、还没开始点东西，
     * 是最适合在后台填缓存的时机。warmUp 内部再延迟 3 秒并串行执行，
     * 不会抢首屏资源（实测首屏本身只需 415ms）。 */
    warmUpNow();
  });
  win.on('maximize', () => send('win:maximized', true));
  win.on('unmaximize', () => send('win:maximized', false));
  win.on('close', (e) => {
    if (!isQuitting && storeGet('settings.closeToTray', true) && tray) {
      e.preventDefault(); win.hide();
    }
  });
  win.on('closed', () => {
    /* 主窗销毁时把它名下的在飞任务一并取消，避免 app.quit 之前
     * 还有 ffmpeg/下载等进程继续跑（R24-19）。 */
    try { jobs.cancelOwnedBy(win.webContents.id); } catch (err) {}
    win = null;
  });
}

const showMainWindow = () => WindowShow.showMainWindow(win, createWindow);

/* ---------------- tray ---------------- */
/* 主进程侧没有 i18n 体系（渲染层的 js/i18n.js 只在窗口里跑）。
 * 托盘菜单和系统通知是主进程自己画的，所以这里放一份**极小的**双语表，
 * 只覆盖托盘与通知用到的几条文案。语言由渲染层通过 app:set-lang 传过来，
 * 切换语言时会重新建菜单 —— 否则英文用户看到的中文托盘菜单永远不跟着变。
 * 新增托盘项时请同时补两套文案，不要只写中文。 */
const TRAY_I18N = {
  zh: { tooltip: '核核工具箱', show: '显示主界面',
        quit: '退出', noClipImg: '剪贴板中没有图片' },
  en: { tooltip: 'HeHe Toolbox', show: 'Show main window',
        quit: 'Quit', noClipImg: 'No image in clipboard' },
};
let uiLang = 'zh';
function trayText(key) {
  const pack = TRAY_I18N[uiLang] || TRAY_I18N.zh;
  return pack[key] != null ? pack[key] : TRAY_I18N.zh[key];
}

const trayError = TrayMenu.errorHandler(showMainWindow, send);
function traySnip() { snipStart('annotate').catch((e) => { showMainWindow(); send('tray:err', e.message); }); }

function createTray() {
  tray = TrayMenu.create({
    Tray, Menu,
    iconPath: path.join(__dirname, 'assets', 'icon32.png'),
    tooltip: trayText('tooltip'),
    TrayActions, stored: storeGet('settings.trayActions', null), lang: uiLang,
    snipStart: traySnip, pinClipboardImage, showMainWindow, send,
    clipboard, fsp, snipTmp, noClipImg: trayText('noClipImg'), onError: trayError,
    showLabel: trayText('show'), quitLabel: trayText('quit'),
    quit: () => { isQuitting = true; app.quit(); },
  });
}

/* 渲染层切换界面语言时通知主进程，让托盘菜单跟着换。
 * 只重建托盘菜单，不动别的状态。语言值不认识时保守回中文。
 *
 * 【写完必须广播】托盘只是主进程自己画的那一半；语言真正的消费者是各窗口的
 * 渲染层。不广播的话，主窗切成英文后，已经打开的独立工具窗口仍是中文 ——
 * 而它是用户刚刚从这里拖出去的，两秒之内就看到两种语言。 */
handle(CH.APP.SET_LANG, (e, lang) => {
  const next = lang === 'en' ? 'en' : 'zh';
  if (next === uiLang && tray) return true; // 没变就不用重建
  uiLang = next;
  if (tray) {
    try { tray.destroy(); } catch (err) {}
    tray = null;
    createTray();
  }
  broadcastUiPrefs();
  return true;
});

/* 设置页保存托盘快捷项后，主进程按同一份 TrayActions 清单重建菜单。
 * 这里只重建托盘，不广播 UI 偏好 —— 快捷项只影响主进程自己的菜单。 */
handle(CH.APP.SET_TRAY_ACTIONS, (e, ids) => {
  const clean = TrayActions.normalize(ids);
  storeSet('settings.trayActions', clean);
  if (tray) {
    try { tray.destroy(); } catch (err) {}
    tray = null;
    createTray();
  }
  return clean;
});

/* ---------------- global hotkey ---------------- */
let currentHotkey = null;
function applyHotkey(acc) {
  if (!acc) {
    try { if (currentHotkey) globalShortcut.unregister(currentHotkey); } catch (e) {}
    currentHotkey = null;
    return true;
  }
  if (acc === currentHotkey) return true;
  let ok = false;
  try { ok = globalShortcut.register(acc, () => { showMainWindow(); send('hotkey:pressed', acc); }); } catch (e) { ok = false; }
  if (!ok) return false; // 新键注册失败时保留旧热键
  try { if (currentHotkey) globalShortcut.unregister(currentHotkey); } catch (e) {}
  currentHotkey = acc;
  return true;
}

/* 逻辑核心数（缓存 60 秒：核数不会变，但 os.cpus() 每次都要构造整张表） */
let _coreCountCache = null, _coreCountAt = 0;
function cpuCoreCount() {
  if (_coreCountCache && Date.now() - _coreCountAt < 60000) return _coreCountCache;
  try { _coreCountCache = os.cpus().length || 1; } catch (e) { _coreCountCache = _coreCountCache || 1; }
  _coreCountAt = Date.now();
  return _coreCountCache;
}

/* ---------------- cpu sampler ----------------
 * 【只枚举一次】原实现每次采样要跑三遍 os.cpus()：
 * sampleCpu() 里一遍、接着 interval 里又两遍 reduce。
 * os.cpus() 会枚举所有逻辑核心并构造对象数组，在 32 核机器上开销不小，
 * 而且每 1.5 秒一次。
 * 现在一次枚举同时算出「当前总量」与「给下次用的基线」。 */
function readCpuTimes() {
  const cpus = os.cpus();
  let idle = 0, total = 0, cores = cpus.length;
  for (const c of cpus) {
    idle += c.times.idle;
    total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
  }
  return { idle, total, cores };
}
setInterval(() => {
  // 窗口不可见（最小化到托盘/隐藏）时不必推送状态，避免无谓唤醒渲染进程
  if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return;
  const cur = readCpuTimes();
  let cpu = 0;
  if (lastCpuSample) {
    const idleD = cur.idle - lastCpuSample.idle, totalD = cur.total - lastCpuSample.total;
    cpu = totalD > 0 ? Math.min(100, Math.max(0, (1 - idleD / totalD) * 100)) : 0;
  }
  lastCpuSample = { idle: cur.idle, total: cur.total };
  const totalMem = os.totalmem(), freeMem = os.freemem();
  /* 【memPct 必须在数据出口夹住】os.totalmem() 极端情况下会返回 0
   * （虚拟化环境 / 受限容器），`1 - 0/0` 是 NaN，Math.round(NaN) 还是 NaN，
   * 一路推到状态栏就是「内存 NaN%」。硬件页（js/tools/sys-tools.js）对同一份
   * 数据早就做了 `memTotal > 0` 的防御 —— 同一个数字两个界面一个防一个不防，
   * 说明防线放在了使用点而不是出口，这里统一收到出口。 */
  const memPct = totalMem > 0 ? Math.round((1 - freeMem / totalMem) * 1000) / 10 : 0;
  send('sys:stats', { cpu: Math.round(cpu * 10) / 10, memUsed: totalMem - freeMem, memTotal: totalMem, memPct });
}, 1500);

/* ================= IPC: app / window / store ================= */
/* 【窗口控制必须作用于「发起调用的那个窗口」】
 * 这三个通道原来直接操作主窗 win。独立工具窗口出现之后，
 * 用户点独立窗上的最小化，被最小化的是**主窗** —— 独立窗纹丝不动，
 * 看起来像按钮坏了；点关闭则关掉主窗，而用户想关的是手上这个。
 *
 * 优先按 ALS 上下文取发起者（BrowserWindow.fromWebContents），
 * 取不到才退回主窗 —— 托盘、快捷键这些没有调用者的路径仍然走主窗。 */
function senderWindow() {
  const wc = currentSender();
  if (wc && !wc.isDestroyed()) {
    try { const w = BrowserWindow.fromWebContents(wc); if (w && !w.isDestroyed()) return w; } catch (e) {}
  }
  return (win && !win.isDestroyed()) ? win : null;
}
handle(CH.WIN.MINIMIZE, () => { const w = senderWindow(); if (w) w.minimize(); });
handle(CH.WIN.MAXIMIZE, () => {
  const w = senderWindow();
  if (!w) return;
  w.isMaximized() ? w.unmaximize() : w.maximize();
});
handle(CH.WIN.CLOSE, () => { const w = senderWindow(); if (w) w.close(); });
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
handle(CH.WIN.THUMBNAIL, async (e, rect) => {
  const w = senderWindow();
  if (!w) return null;
  try {
    const opts = (rect && rect.width > 0 && rect.height > 0)
      ? { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) }
      : undefined;
    const img = await w.webContents.capturePage(opts);
    if (!img || img.isEmpty()) return null;
    /* 缩到 360px 宽：够看清是哪个工具页，又不至于让 IPC 传几百 KB。
     * 高度按比例，不裁剪 —— 预览图长宽比与真实页面一致才像"缩略图"。 */
    const sz = img.getSize();
    const targetW = 360;
    const scaled = sz.width > targetW
      ? img.resize({ width: targetW, height: Math.round(sz.height * targetW / sz.width) })
      : img;
    return scaled.toDataURL();
  } catch (err) {
    return null;
  }
});
/* 让渲染层知道「这次是从默认值起来的」。
 * 不加这条的话，用户只会看到笔记/收藏/剪贴板历史全空了，却不知道
 * 是数据文件损坏、也不知道原文件已被另存到哪 —— 只会以为程序把数据弄丢了。
 * 正常启动时 storeLoadFailed 为 false，界面不受任何影响。 */
handle(CH.STORE.HEALTH, () => ({
  ok: !storeLoadFailed,
  corruptCopy: storeCorruptCopy,
  file: storeFile(),
  /* 损坏态下主进程已停写（见 flushStore 开头的写保护）：渲染层据此把提示
   * 从「原文件已另存」升级为「已停止写入，请修复后重启」，否则用户会以为
   * 还能继续用，只是数据空了。 */
  writeBlocked: storeLoadFailed,
  /* 区分「文件损坏」与「文件来自更高版本」：后者不应该建议删除数据。 */
  reason: storeLoadFailed ? (storeFutureVersion ? 'future' : 'corrupt') : '',
  futureVersion: storeFutureVersion || 0,
  schemaVersion: storeMigrations.CURRENT_SCHEMA_VERSION,
}));
require('./ipc/app-health')({ handle, app, bootMarks: () => bootMarks.list(), os, screen });
handle(CH.STORE.GET, (e, key, def) => storeGet(key, def));
handle(CH.BOOT.SNAPSHOT, bootSnapshot.handler({ get: storeGet, capIds: DANGEROUS_CAP_IDS, caps: /** @type {Record<string, any>} */ (DANGEROUS_CAPS), isEnabled: dangerousEnabled, toolCaps: TOOL_DANGEROUS_CAPS }));
handle(CH.STORE.SET, (e, key, val) => {
  storeLoad.assertWritable(storeLoadFailed, storeFutureVersion); // 只读态连 IPC 一起拒绝，不能只靠 flushStore 停写
  const parts = String(key).split('.');
  /* 这些键由主进程状态机维护，页面直接改会绕过对应的校验/确认流程：
   *   envInstalled → ENV.CLEAN/REMOVE 按其中的 dir 做删除
   *   settings.dangerousCaps → 高危通道门禁
   *   settings.ffmpegPath/ffprobePath → 后续 spawn 的二进制路径
   * 页面仍可通过专用通道（dangerous:set、ffmpeg:pick、env:*）修改，
   * 那里有参数校验与 UI 确认；store:set 不再作为旁路。 */
  /* 本集合只比对**第一段**（`MAIN_OWNED.has(parts[0])`），所以只能放单段键；
   * `settings.*` 的子键由下面那条第二条件负责。原来这里混进了三个带点的键
   * （settings.dangerousCaps / ffmpegPath / ffprobePath），它们永远匹配不上 ——
   * 行为没错，但会让人误以为"带点的键也会被这张表拦"。 */
  const MAIN_OWNED = new Set(['updateCache', 'envInstalled', 'envApplied', 'envVarsBackup']);
  const owned = MAIN_OWNED.has(parts[0]) ||
    (parts[0] === 'settings' && ['dangerousCaps', 'ffmpegPath', 'ffprobePath'].includes(parts[1]));
  if (owned || parts.some(part => ['__proto__', 'constructor', 'prototype'].includes(part))) {
    throw new Error('该存储路径由主进程管理，不能从页面修改');
  }
  const r = storeSet(key, val);
  /* 【偏好值改动要广播给所有窗口】
   * 主窗口改 set，独立工具窗口的 Prefs 缓存不会自动更新 —— 用户会认为
   * 「设置没生效」。广播一次，各窗口重跑 Prefs.applyFromStore。
   * 只对 settings.prefs* 这一个命名空间广播：其它 store 键（笔记、
   * 剪贴板历史、缓存）改动极其频繁，全广播会把 UI 打满。 */
  if (typeof key === 'string' && key.startsWith('settings.prefs')) broadcastUiPrefs();
  return r;
});
/* store:remove 已移除：全项目没有任何调用方（渲染层只删收藏/历史时用的是
 * store:set 置空）。js/api.js 的浏览器模拟分支曾保留它，也一并删掉。 */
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
let toolWindows = [];

function openToolWindow(toolId) {
  if (!toolId || typeof toolId !== 'string') throw new Error('缺少工具 id');
  /* 同一个工具已经弹出去过：聚焦那一个，而不是开第二个。
   * 用户拖出去两次通常是不确定"上次成没成"，再开一个反而更乱。 */
  for (const w of toolWindows) {
    if (w && !w.isDestroyed() && w.__heheToolId === toolId) {
      try { if (w.isMinimized()) w.restore(); w.focus(); } catch (e) {}
      return { focused: true, id: w.id };
    }
  }
  const packagedArg = '--hehe-packaged=' + (app.isPackaged ? '1' : '0');
  const w = new BrowserWindow({
    /* 比主窗小一圈：它是"一个工具"，不需要主窗那么大的画布。
     * 宽高给得够放常见的表单 + 结果区。 */
    width: 900, height: 640, minWidth: 560, minHeight: 420,
    frame: false, show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#202020' : '#F2F3F5',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    /* 【标题必须带上工具名】原来所有独立窗口都叫「核核工具箱」：开三个之后，
     * 任务栏与 Alt+Tab 里是三个同名条目，只能靠缩略图辨认哪个是哪个。
     * 名字从 lib/tool-names.js 取 —— 主进程读不到渲染层的注册表（js/tools/*
     * 是浏览器脚本，require 会立刻 TypeError），而给 100 多个工具文件加 UMD
     * 适配只为拿一个名字，不值得。两张表由 scripts/test-tool-window-title.js
     * 守着一致性，新增工具漏登记会直接红。 */
    title: toolNames.toolTitle(toolId, uiLang),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false,
      additionalArguments: [packagedArg],
      spellcheck: false,
    }
  });
  hardenWindow(w);
  /** @type {any} */ (w).__heheToolId = toolId;
  /* 【窗口的 webContents id 要在创建时记下来】'closed' 触发时 webContents
   * 已经销毁，那时 getWebContents() 拿不到 id —— 而没有它就无法判断
   * 「哪些任务是这个窗口发起的」。 */
  let wcId = null;
  try { wcId = w.webContents.id; } catch (e) { wcId = null; }
  w.loadFile('index.html', { query: { tool: toolId, standalone: '1' } });
  WindowShow.showWhenReady(w);
  w.on('closed', () => {
    toolWindows = toolWindows.filter((x) => x !== w);
    /* 【关窗必须连带取消它启动的任务，否则任务变孤儿、事件漏到主窗口】
     * 用户关掉正在跑 ffmpeg 的独立窗口，任务却继续在后台跑：
     *   · 没有任何 UI 能再取消它（jobId 已随窗口消失）；
     *   · 之后每条 job:stream 都会命中 send() 的"调用者已销毁"那一档，
     *     要么被丢弃、要么（在老代码里）漏到主窗口，被主窗同工具页的
     *     JobPrefix 认领成自己的任务 —— 进度条乱跳、结束时弹「完成」。
     * 归属是在 jobs.set 时打上的（见 lib/job-owner.js），这里按 id 清账。 */
    const killed = jobs.cancelOwnedBy(wcId);
    if (killed > 0) console.warn('[job] 独立窗口关闭，已取消它启动的 ' + killed + ' 个任务');
  });
  toolWindows.push(w);
  return { focused: false, id: w.id };
}

handle(CH.APP.OPEN_TOOL_WINDOW, (e, toolId) => openToolWindow(toolId));
/* 主题：nativeTheme 是系统级开关，改完各窗口的 CSS 却不会自动跟着变 ——
 * 它们看的是自己 documentElement 上的 data-theme。所以必须广播。
 * 返回值带上最终明暗，调用方（主窗）不用再猜 'system' 解出来是什么。 */
handle(CH.APP.SET_THEME, (e, mode) => {
  /* nativeTheme.themeSource 只接受 system/light/dark；损坏的 store 或
   * 直接构造的 IPC 传别的值会在 setter 里抛错，把设置页整个打断。 */
  nativeTheme.themeSource = (mode === 'light' || mode === 'dark' || mode === 'system') ? mode : 'system';
  broadcastUiPrefs();
  return nativeTheme.shouldUseDarkColors;
});
handle(CH.APP.SET_AUTOSTART, (e, enable) => {
  if (isWin || isMac) app.setLoginItemSettings({ openAtLogin: !!enable });
  return app.getLoginItemSettings().openAtLogin;
});
handle(CH.APP.GET_AUTOSTART, () => (isWin || isMac) ? app.getLoginItemSettings().openAtLogin : false);
handle(CH.APP.SET_HOTKEY, (e, acc) => applyHotkey(acc));

/* 【跨域共享状态，必须留在 main.js】
 * 「只允许取消最近一个可取消任务」是全局约定：exec / 全局文件搜索 /
 * 文件内容搜索 / 7z 等域都会写它，「取消当前任务」通道读它。
 * 各域通过注入的 setLatestCancelable 写同一份。
 *
 * 【为什么这行需要压制】本文件里它是「只写不读」：各 ipc 模块通过
 * setLatestCancelable 回调写入同一份。静态分析看不到"被闭包写入"，
 * 所以 ESLint 认为它从未被使用。删掉它会让所有回调写到不存在的变量上。
 */
// eslint-disable-next-line no-unused-vars -- 只写不读：各 ipc 模块通过 setLatestCancelable 回调写入，静态分析看不到闭包写入
let latestCancelable = null;

/* ---- 崩溃日志的界面入口 ----
 * 只读为主，不需要门禁（清空也只删 logs/ 下的 crash*.log，不碰用户数据）。
 * 四个通道：
 *   info   上次是否异常退出 + 日志文件列表（设置页显示一行摘要）
 *   read   最近一条日志的尾部（用户点「查看」时按需读，不预热）
 *   reveal 在文件管理器里定位日志目录（用户要发给开发者）
 *   clear  清空已有日志（会话标记是另一套语义，不受影响） */
handle(CH.APP.CRASH_INFO, () => {
  const logs = crashLog.listLogs(crashLogDir());
  return {
    lastSessionCrashed: lastSessionCrashed,
    dir: crashLogDir(),
    count: logs.length,
    totalBytes: logs.reduce((a, b) => a + b.size, 0),
    latest: logs.length ? { name: logs[0].name, size: logs[0].size, mtime: logs[0].mtime } : null
  };
});
handle(CH.APP.CRASH_READ, (e, maxBytes) => {
  // 上限夹一下：渲染层传大值也不能让它把几 MB 文本塞进 IPC
  const n = Math.min(64 * 1024, Math.max(1024, Number(maxBytes) || 16 * 1024));
  return crashLog.tail(crashLogDir(), n);
});
handle(CH.APP.CRASH_REVEAL, async () => {
  const dir = crashLogDir();
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
  // showItemInFolder 需要文件路径；目录直接 openPath 更稳
  try { await shell.openPath(dir); return true; } catch (e) { return false; }
});
handle(CH.APP.CRASH_CLEAR, () => {
  // 清空日志：删除所有 crash*.log。会话标记不动（那是另一套语义）
  const logs = crashLog.listLogs(crashLogDir());
  let n = 0;
  for (const l of logs) {
    try { fs.rmSync(l.path, { force: true }); n++; } catch (e) {}
  }
  return n;
});

/* ================= IPC: dialog ================= */
/* 【对话框必须归属「发起调用的那个窗口」】
 * 原来写死 dialog.showOpenDialog(win, …)：独立工具窗口里点「选择文件/保存文件」
 * 时，对话框挂在主窗上 —— 不居中于发起它的窗口、不是它的模态子窗口，
 * 用户还能继续点独立窗，容易连点出好几个对话框。
 * 这与 WIN.MINIMIZE/MAXIMIZE/CLOSE 的 senderWindow() 修复是同一类问题
 * （窗口控制按发起者路由、dialog 漏了），也与 ipc/media-ffmpeg.js 的
 * ffmpeg:pick 用的 ctx.win getter 同理。
 * 优先按 ALS 上下文取发起窗口；托盘/定时这类无调用者的路径退回主窗。 */
handle(CH.DIALOG.OPEN, async (e, opts = {}) => {
  const r = await dialog.showOpenDialog(senderWindow(), {
    title: opts.title, defaultPath: opts.defaultPath,
    properties: opts.properties || ['openFile'],
    filters: opts.filters
  });
  return r.canceled ? null : r.filePaths;
});
handle(CH.DIALOG.SAVE, async (e, opts = {}) => {
  const r = await dialog.showSaveDialog(senderWindow(), { title: opts.title, defaultPath: opts.defaultPath, filters: opts.filters });
  return r.canceled ? null : r.filePath;
});
/* dialog:message 已移除：全项目无调用方（需要确认时用渲染层的 confirmBox，
 * 需要系统原生提示时走 dialog:save / dialog:open 那条线）。 */

/* ================= IPC: 乱码修复 / 编码探测 =================
 * 中文 Windows 上最常见的三种乱码（锟斤拷、GBK 当 UTF-8 读、
 * UTF-8 当 latin1 读）都在这里处理。核心逻辑在 lib/mojibake.js。
 *
 * 输入有两种形态：
 *   - 用户粘贴的一段乱码文本（字符串）
 *   - 一个文件（原始字节，探测最准）
 * 两者都走同一条分析链，返回排序后的候选 + 每条的分数。
 */
handle(CH.TEXT.DETECT_ENCODING, async (e, input, opts = {}) => {
  const o = opts || {};
  if (!input) throw new Error('没有要分析的内容');

  /* 文件形态：直接读字节，交给编码探测（最准，因为拿的是原始数据） */
  if (o.isFile) {
    const st = await fsp.stat(input).catch(() => null);
    if (!st) throw new Error('文件不存在：' + input);
    if (st.size > 16 * 1024 * 1024) throw new Error('文件过大（>16MB），请改用「文件编码转换」');
    const buf = await fsp.readFile(input);
    const cands = mojibake.detectEncodings(buf);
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
    const shaped = cands.slice(0, 6).map((c) => Object.assign({}, c, {
      from: '原始字节',
      to: c.label || c.encodings || '?',
    }));
    return {
      source: 'file', path: input, size: st.size,
      best: shaped[0] || null,
      candidates: shaped,
      kuen: false,
      note: cands.length ? '' : '这个运行时缺少可用的编码解码器',
    };
  }

  /* 文本形态。
   * 【锟斤拷这类乱码以前只能识别、修不了】
   * 标准解法是「按源编码把字符编回字节 → 按目标编码解」，而 Node 只有
   * UTF 系列的编码器（GBK/Big5 只能解不能编），这条链一直缺着。
   * 现在把主进程的 ps() 注入给 lib：.NET 的 GetEncoding(936) 就是 CP936，
   * 一次 PowerShell 进程算完所有需要的源编码（逐条起进程要好几秒）。
   * 文本过长会撞上命令行长度上限，超过就跳过并如实说明 ——
   * 不能悄悄退回「无候选」，那会让用户以为这条修复路径不存在。 */
  const textIn = String(input);
  const canUsePs = textIn.length <= 6000;
  if (canUsePs) {
    const r = await mojibake.analyzeWithEncoder(textIn, ps);
    return Object.assign({ source: 'text' }, r);
  }
  const r = mojibake.analyzeMojibake(textIn);
  return Object.assign({ source: 'text' }, r, {
    externalTried: false,
    note: (r.note ? r.note + ' ' : '') +
      '（文本较长，未尝试借助系统编码器的 GBK 修复；把内容拆短一些再试。）',
  });
});

/* 把「按某个编码解码后」的文本再按另一个编码编回去 —— 用于「我想换成 GBK
 * 存盘」这类需求。Node 只内置 UTF 系列的编码器，其它编码要靠系统编码器
 * （mojibake.encodeTextMany 那条路，乱码修复已经在用），但「另存为该编码」
 * 这个功能尚未提供 —— 所以这里只给**判定**，不假装能转。
 * 判定本身仍是有用的：含 U+FFFD 的文本任何转码都救不回来。 */
handle(CH.TEXT.CAN_REENCODE, async (e, text, enc) => {
  const target = String(enc || '');
  const lossy = /[\uFFFD]/.test(String(text || ''));
  const supported = ['utf-8', 'utf-16le', 'utf-16be'].indexOf(mojibake.normEnc(target)) !== -1;
  return {
    ok: true, supported, lossy,
    note: lossy
      ? '文本里含替换字符（U+FFFD），说明原始字节已经丢失，任何转码都无法完全还原'
      : (supported
        ? '可以转换'
        : '这个编码要靠系统工具（.NET 编码器）完成 —— 本应用在乱码修复时已经在用；' +
          '但目前不提供「另存为该编码」'),
  };
});
/* 恢复出厂设置：先停掉待写盘的定时器并同步 flush，再封锁后续写盘。
 * 这段顺序是安全边界的一部分，抽成具名函数，避免注册行变成一行难读的长句。 */
function beginFactoryReset() {
  clearTimeout(saveTimer);
  saveTimer = null;
  flushStore();
  factoryResetPending = true;
}
function endFactoryReset() {
  factoryResetPending = false;
}
require('./ipc/app-reset')({
  handle, app, session,
  beginReset: beginFactoryReset,
  endReset: endFactoryReset,
});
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
/* 【fs 域专用的一层：写盘成功后登记「这是本应用写的」】
 * 判据与用途见 lib/own-files.js（fs:own-delete / fs:own-rename 只放行登记过的路径）。
 * 只包给 fs 域，不动全局 handle 包装 —— 门禁 / ALS / 结构化错误都在那一层，
 * 混进去会让「所有通道都依赖 fs 域的登记表」。
 * 通道 → 路径是第几个参数。 */
const OWN_WRITE_CHANNELS = { [CH.FS.WRITE_TEXT]: 0, [CH.FS.WRITE_FILE_B64]: 0, [CH.FS.MERGE_PARTS]: 1 };
const handleFs = (ch, fn) => handle(ch, async (e, ...args) => {
  const data = await fn(e, ...args);
  const i = OWN_WRITE_CHANNELS[ch];
  if (i != null && typeof args[i] === 'string') ownFiles.mark(args[i]);
  return data;
});
const fsIpc = require('./ipc/fs-ops')(ipcCtx, {
  handle: handleFs, send, jobs, fmtErr,
  setLatestCancelable: (fn) => { latestCancelable = fn; },
  fs, fsp, path, os, crypto, shell,
  AdmZip, pathGuard, tempNames, fsOps, archiveGuard,
  uniqueTarget, isOwnTempName, zipLarge: require('./lib/zip-large'),
});
/* 从模块取回被其他域共用的实现（见上面那段说明） */
const { writeFileAtomic, dirSizeFast, walkDir, copyTree } = fsIpc;
/* 超级拖拽 IPC：安全边界见 ipc/file-actions.js。 */ require('./ipc/file-actions')({ handle, send, fs, fsp, path, shell, getStore: () => storeData });
/* ================= IPC: 本应用自己产出的文件（不进门禁）================= */
/* fs:own-delete / fs:own-rename 的判据与说明见 ipc/own-files.js 与 lib/own-files.js。 */
require('./ipc/own-files')({
  handle, pathGuard, ownFiles,
  ownFileOpts: () => ({
    tempRoots: [app.getPath('temp'), app.getPath('userData')],
    ownDirs: [path.join(app.getPath('userData'), 'preview-tmp')],
  }),
});

/* schedFire 里的「定时备份」用它 —— 与手动备份走同一份实现，
 * 避免「手动成功、定时失败」这种最难查的分叉。 */
const copyTreeImpl = copyTree;

/* 【PowerShell 单引号转义，全应用只有这一份】
 * 被 env-manager / sys-info / 更新域 / 检查更新入口等多处使用。
 * 写错就是命令注入（值里有单引号时逃逸出去），所以不许各域抄一份。
 * 它原先定义在「检查更新」域内，那个域搬走后 main.js 的使用点全部未定义 ——
 * 启动直接 ReferenceError。这类「基础工具函数」必须留在顶层。
 */
function psSingleQuote(s) { return "'" + String(s).replace(/'/g, "''") + "'"; }

/* ================= IPC: 开发环境（便携运行时） ================= */
/* 与 fs-ops 同一个纪律：门禁/推送/任务表都由 main 注入，模块不自己实现。
 * downloadToFile 是函数声明（文件后面），此处引用靠提升，注册阶段不会真正调用。 */
require('./ipc/env-manager')(ipcCtx, {
  handle, send, jobs,
  nextJobSeq: () => ++jobSeq,
  setLatestCancelable: (fn) => { latestCancelable = fn; },
  downloadToFile,
  userDataDir: () => app.getPath('userData'),
  runCmd, storeGet, storeSet, psSingleQuote, moveFile,
});


/* ================= IPC: exec / process ================= */
/* 本域已搬到 ipc/exec-process.js：运行命令 / 结束进程 / 进程快照 / 电源命令门禁。
 *
 * 【jobSeq / lastProcSnap 为什么用 getter/setter 包装】
 * 它们在 main.js 里是 let 变量，值会变（自增 / 重新赋值）。
 * 直接传值只是拿了一份快照，模块里自增后 main.js 这份不会跟着变 ——
 * 表现是「同一秒内两个任务拿到相同编号」「进程快照缓存永远不更新」。
 * 所以传 {get, inc} / {get, set}，保证两边读写的是同一份状态。
 */
const execIpc = require('./ipc/exec-process')({
  handle, send, runCmd, ps,
  fmtErr, spawnDetached, capText,
  dangerousEnabled, dangerousDenied, GATE_TEXT, isWin, cpuCoreCount,
  als, jobQueue, OwnerJobMap, jobs,
  jobSeqRef: {
    get: () => jobSeq,
    inc: () => ++jobSeq,
  },
  lastProcSnapRef: {
    get: () => lastProcSnap,
    set: (v) => { lastProcSnap = v; },
  },
  flushStore,
});
/* 【反向取回】killProcessChecked 被「文件占用解锁」等其他域共用。
 * 与其复制一份让两份判据分叉（白名单、低 PID 拦截），不如从模块取用 ——
 * 与 fs-ops 导出 writeFileAtomic 的做法一致。 */
const { killProcessChecked } = execIpc;

/* ================= IPC: network（已搬到 ipc/net-lan.js）================= */
require('./ipc/net-lan')({
  handle, runCmd, jobs,
  // 拆分纪律：这些能力必须注入，模块不能自己实现（见 ipc/net-lan.js 头部）
  nextJobSeq: () => ++jobSeq,
  setLatestCancelable: (fn) => { latestCancelable = fn; },
  send,
  ps,
});
/* ================= IPC: 静态文件服务（已搬到 ipc/static-server.js）================= */
require('./ipc/static-server')({
  handle, send,
});

/* 【跨域共享状态，必须留在 main.js 顶层】
 * 截图覆盖窗的实例与它的临时源文件路径。这些地方要读：
 *   · 辅助窗口广播（auxWindows）—— 换主色/语言时通知覆盖窗
 *   · 退出清理 —— 不关会残留在屏幕上（用户以为程序卡住了）
 *   · 贴图功能 —— 判断当前是否处在截图流程中
 *   · 启动清扫 —— 清掉崩溃残留的临时 PNG（读 snipSrcFile）
 * 域实现（ipc/snip.js）通过 snipWinRef / snipSrcFileRef 读写同一份。
 * 直接传值只是快照：关掉的窗口仍会被认为还在。 */
let snipWin = null;
let snipSrcFile = null;


/* 配色主题（accent）广播：主窗口改了配色后，标尺/贴图/截图标注这些辅助窗口
   也要跟着换主色，否则它们会一直显示旧主题的蓝色。 */
const ACCENT_IDS = ['polar', 'mist', 'jade', 'violet', 'rose', 'gold', 'teal', 'sand', 'mono'];
let currentAccent = 'polar';
function auxWindows() {
  const list = [];
  if (rulerWin && !rulerWin.isDestroyed()) list.push(rulerWin);
  for (const bw of pinWins.values()) if (bw && !bw.isDestroyed()) list.push(bw);
  if (snipWin && !snipWin.isDestroyed()) list.push(snipWin);
  return list;
}
function broadcastAccent(id) {
  for (const w of auxWindows()) {
    try { w.webContents.send('aux:accent', id); } catch (e) {}
  }
}
/* 配色要同时发给两类窗口，而且用的通道不一样 —— 这不是重复：
 *   · 辅助窗口（标尺/贴图/截图标注）是独立页面，只认 aux:accent；
 *   · 独立工具窗口跑的是 index.html 渲染层，它靠 UI_PREFS_CHANGED 一起
 *     更新语言/明暗/主色三项。
 * 早先只广播了 auxWindows()，独立工具窗因此一直停在旧主色。 */
handle(CH.APP.SET_ACCENT, (e, id) => {
  const accent = ACCENT_IDS.indexOf(id) !== -1 ? id : 'polar';
  currentAccent = accent;
  broadcastAccent(accent);
  broadcastUiPrefs();
  return accent;
});
/* app:get-accent 已移除：渲染层自己知道当前强调色（它是自己 set 的），
 * 辅助窗口通过 loadFile 的 query 参数拿到，不需要回头问主进程。 */

/* screen ruler floating window */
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
const RULER_MIN_DEFAULT = 160;
/* 标尺的"厚度"（横向标尺的高 / 纵向标尺的宽）是固定值。
 * 见 RULER_RESIZE 的注释：让它参与回读会带来 +1px/次的累积漂移。 */
const RULER_THICK = { h: 56, v: 56 };
/* 标尺当前的几何。**由主进程独占维护**：创建/拖动/拉伸都更新它，
 * 拉伸时以它为基准而不是 getBounds()（回读会被 DPI 取整带偏）。 */
let rulerGeom = null;
let rulerWin = null;
handle(CH.WIN.RULER, (e, dir) => {
  if (rulerWin && !rulerWin.isDestroyed()) rulerWin.close();
  const horizontal = dir !== 'v';
  const w0 = horizontal ? 600 : RULER_THICK.v;
  const h0 = horizontal ? RULER_THICK.h : 600;
  rulerWin = new BrowserWindow({
    width: w0, height: h0,
    frame: false, transparent: true, alwaysOnTop: true, resizable: true,
    skipTaskbar: true, hasShadow: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false,
      additionalArguments: ['--hehe-packaged=' + (app.isPackaged ? '1' : '0')] }
  });
  hardenWindow(rulerWin);
  /* 记录创建时的几何（位置由窗口管理器决定，用回读补齐一次 —— 之后就不再回读）。 */
  try { rulerGeom = rulerWin.getBounds(); } catch (e) { rulerGeom = { x: 0, y: 0, width: w0, height: h0 }; }
  rulerWin.setAlwaysOnTop(true, 'screen-saver');
  /* resizable: true 只是为了 setSize/setBounds 生效；用户抓不到系统边框，
   * 真正的拉伸入口是我们自己画的把手。这里显式关掉最大化/全屏，
   * 避免用户双击标题区（无边框时没有）或快捷键把它变成全屏。 */
  try { rulerWin.setMaximizable(false); } catch (e) {}
  try { rulerWin.setFullScreenable(false); } catch (e) {}
  const self = rulerWin;
  self.on('closed', () => {
    if (rulerWin === self) { rulerWin = null; rulerGeom = null; }
  });
  rulerWin.loadFile('ruler.html', { query: { dir: horizontal ? 'h' : 'v', accent: currentAccent, lang: uiLang } });
  return true;
});
handle(CH.WIN.RULER_CLOSE, () => {
  if (rulerWin && !rulerWin.isDestroyed()) rulerWin.close();
  return true;
});
handle(CH.WIN.RULER_MOVE, (e, x, y) => {
  if (!rulerWin || rulerWin.isDestroyed()) return false;
  const px = Math.round(Number(x) || 0), py = Math.round(Number(y) || 0);
  const disp = screen.getDisplayNearestPoint({ x: px + 20, y: py + 20 });
  const wa = disp.workArea;
  /* eslint-disable-next-line no-unused-vars -- 该标识符在本文件内没有读取点。删除会牵动测试断言或牺牲可读性，属于该由重构解决的一类，故压制告警。 */
  const [bw, bh] = rulerWin.getSize();
  const cx = Math.min(Math.max(px, wa.x - bw + 40), wa.x + wa.width - 40);
  const cy = Math.min(Math.max(py, wa.y), wa.y + wa.height - 40);
  rulerWin.setPosition(cx, cy);
  /* 同步几何缓存：拖动与拉伸改的是同一份状态，漏了这句下次拉伸会跳回旧位置。 */
  if (rulerGeom) { rulerGeom.x = cx; rulerGeom.y = cy; }
  return true;
});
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
handle(CH.WIN.RULER_RESIZE, (e, w, h, anchor) => {
  if (!rulerWin || rulerWin.isDestroyed()) return false;
  const cur = rulerGeom || rulerWin.getBounds();
  const horizontal = cur.width >= cur.height;
  const disp = screen.getDisplayNearestPoint({ x: cur.x + 20, y: cur.y + 20 });
  const wa = disp.workArea;
  const maxLen = horizontal ? wa.width : wa.height;

  /* 厚度取**创建时定下的常量**，不参与计算，也不回读 —— 它是固定值，
   * 一旦让它跟着当前几何走，就会变成上面那个 +1px 的累积漂移。 */
  const thick = horizontal ? RULER_THICK.h : RULER_THICK.v;
  /* 【长度取哪个参数必须跟着方向走】
   * 横向标尺的长度是 width，纵向标尺的长度是 height。
   * 写错会取到"厚度"那一维（57），于是永远被下限夹到 160 —— 真机实测：
   * 纵向请求 800 却得到 161，表现就是"纵向标尺完全拉不动"。 */
  let len = Math.round(horizontal
    ? (Number(w) || cur.width)
    : (Number(h) || cur.height));
  /* 下限可配置：取不到时用规格默认值 160，保证极端时序下不会变成 NaN 夹出怪尺寸。 */
  const minLenRaw = prefsGet('rulerMinLen');
  const minLen = (typeof minLenRaw === 'number' && minLenRaw > 0) ? minLenRaw : RULER_MIN_DEFAULT;
  len = Math.min(Math.max(len, minLen), maxLen);

  const next = horizontal
    ? { x: cur.x, y: cur.y, width: len, height: thick }
    : { x: cur.x, y: cur.y, width: thick, height: len };
  if (anchor === 'start') {
    if (horizontal) next.x = cur.x + cur.width - len;
    else next.y = cur.y + cur.height - len;
  }
  rulerGeom = next;
  rulerWin.setBounds(next);
  return true;
});

/* 屏幕/剪贴板/农历/二维码已拆到 ipc/system-basics.js。 */
require('./ipc/system-basics')({ handle, screen, desktopCapturer, clipboard, nativeImage, solarlunar });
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

const mediaIpc = require('./ipc/media-ffmpeg')(ipcCtx, {
  handle,
  /* 【send 必须传 ALS 版（本文件的 send），不能让它用 ctx.send】
   * ctx.send 只发主窗口；本文件的 send() 是三档路由。这一项漏了，
   * 独立工具窗口里的进度事件就全跑到主窗去（详见 ipc/media-ffmpeg.js 的说明）。 */
  send,
  runCmd,
  pathExists,
  shortErr,
  fmtErr,
  storeGet,
  storeSet,
  moveFile,
  uniqueTarget,
  /* latestCancelable 在本文件里是「只写不读」的（见它的声明处注释：
   * 各长任务仍在装它，将来若要加「一键取消全部」才读）。模块里原来是
   * 直接赋值，搬出去后改成回调，写回的是同一个变量 —— 语义不变。 */
  setLatestCancelable: (fn) => { latestCancelable = fn; },
  /* app.getPath 只能在主进程取；这两个取值与搬走前的调用完全等价。 */
  tempDir: () => app.getPath('temp'),
  userDataDir: () => app.getPath('userData'),
  pathGuard,
  tempNames,
  targetSize,
  AdmZip,
  /* downloadToFile 是通用下载器，net:download 也在用它，所以留在本文件、
   * 由这里注入（它不属于媒体域）。 */
  downloadToFile,
});
/* mediaIpc 目前不需要导出任何东西给 main.js —— 它只注册通道。
 * 用 void 表达式标明"这里确实不用它"，比留个未使用变量干净。 */
void mediaIpc;

/* ================= Office 文档转换（LibreOffice  Office COM 双引擎） ================= */
/* 本域已搬到 ipc/office-convert.js。
 */
require('./ipc/office-convert')({
  handle, runCmd, fmtErr, pathExists, ps,
  tempNames, uniqueTarget, moveFile,
});

/* 右键菜单管理已拆到 ipc/context-menu.js；注册表路径白名单也在该模块内。 */
require('./ipc/context-menu')({ handle, runCmd });
/* ================= IPC: 电池健康度 ================= */
handle(CH.SYS.BATTERY_DETAIL, async () => {
  try {
    const design = await ps(`@(Get-CimInstance -Namespace root\\wmi -ClassName BatteryStaticData | Select-Object DesignedCapacity) | ConvertTo-Json -Compress`, 15000);
    const full = await ps(`@(Get-CimInstance -Namespace root\\wmi -ClassName BatteryFullChargedCapacity | Select-Object FullChargedCapacity) | ConvertTo-Json -Compress`, 15000);
    const d = design.stdout.trim() ? JSON.parse(design.stdout) : null;
    const f = full.stdout.trim() ? JSON.parse(full.stdout) : null;
    const designCap = Array.isArray(d) ? d[0]?.DesignedCapacity : d?.DesignedCapacity;
    const fullCap = Array.isArray(f) ? f[0]?.FullChargedCapacity : f?.FullChargedCapacity;
    if (!designCap || !fullCap) return null;
    /* 【健康度要夹到 100】满充容量偶尔会略高于设计容量（新电池分容、固件
     * 报的是标称值），直接除会显示「103%」这种不存在的读数，而且界面上
     * 那段配色逻辑是按 80/60 分档、根本不会处理 >100 的情况。 */
    return { designCap, fullCap, health: Math.min(100, Math.round(fullCap / designCap * 1000) / 10) };
  } catch (err) { return null; }
});

/* ================= 全局文件搜索（NTFS USN 索引  es.exe  快速扫描） ================= */
/* 本域已搬到 ipc/file-search.js。
 * 【不要写成 `const x = require(...)(...)`】模块内部自己调 handle 注册，
 * 没有返回值可用；赋值只会留下一个永远为 undefined 的变量（no-unused-vars 会红），
 * 还容易让后来人以为这个返回值有什么用途。 */
const fileSearchIpc = require('./ipc/file-search')({
  handle, send, runCmd, ps, spawnDetached, jobs,
  /* 【jobSeq 是 let，必须用 ref】传值只是快照，模块内自增后
   * main.js 这份不会变 —— 表现是「同一秒内两个任务拿到相同编号」。 */
  jobSeqRef: {
    get: () => jobSeq,
    inc: () => ++jobSeq,
  },
  /* 【「只允许取消最近一个任务」是跨域共享状态】定义在 main.js 顶层，
   * 各域通过这个回调写同一份。 */
  setLatestCancelable: (fn) => { latestCancelable = fn; },
});

/* ================= IPC: 屏幕录制 =================
 * rec:* 与 ffmpeg:* / target:* 一起搬到了 ipc/media-ffmpeg.js（任务 6）。
 * 两者放在同一个模块里，是因为录制域直接用 ffmpeg（设备枚举、分段录制、
 * 录完转 GIF 都调 findFfmpeg / runCmd）—— 理由见该文件头部。
 */

/* 文件内容搜索（流式）已拆到 ipc/content-search.js；这里只注入任务表、
 * 发送器、目录遍历和正则 worker。 */
require('./ipc/content-search')({
  handle, jobs, send, walkDir, fsp, RegexWorker, searchLines,
  nextJobSeq: () => ++jobSeq,
  setLatestCancelable: (fn) => { latestCancelable = fn; },
});
/* ================= IPC: 贴图置顶窗口 ================= */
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
const pinKey = (id) => String(id == null ? '' : id);
const pinWins = new Map();
/** 按 id 找贴图窗口：键类型归一，已销毁的一律当作找不到。 */
function pinWinOf(id) {
  const bw = pinWins.get(pinKey(id));
  return (bw && !bw.isDestroyed()) ? bw : null;
}
async function createPinWindow(srcPath) {
  const img = nativeImage.createFromPath(srcPath);
  const size = img.getSize();
  if (!size.width) throw new Error('无法读取图片');
  const wa = screen.getPrimaryDisplay().workAreaSize;
  const scale = Math.min(1, (wa.width * 0.5) / size.width, (wa.height * 0.7) / size.height);
  const bw = new BrowserWindow({
    width: Math.max(80, Math.round(size.width * scale)), height: Math.max(60, Math.round(size.height * scale)),
    frame: false, transparent: true, alwaysOnTop: true, resizable: false, skipTaskbar: true, hasShadow: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false,
      additionalArguments: ['--hehe-packaged=' + (app.isPackaged ? '1' : '0')] }
  });
  hardenWindow(bw);
  bw.setAlwaysOnTop(true, 'screen-saver');
  pinWins.set(pinKey(bw.id), bw);
  bw.on('closed', () => {
    pinWins.delete(pinKey(bw.id));
    /* 贴图源图是我们自己生成的临时 PNG：窗口关了就没有任何引用，
     * 不删就只能等下次启动的 24 小时清扫。只删白名单认可的自有临时名，
     * 用户文件（即使被误传进来）绝不碰。 */
    try {
      if (tempNames.isOwnTempName(path.basename(srcPath))) fs.rmSync(srcPath, { force: true });
    } catch (e) {}
  });
  try {
    await bw.loadFile('pin.html', { query: { id: String(bw.id), src: srcPath, accent: currentAccent, lang: uiLang } });
  } catch (e) {
    /* 加载贴图页失败时这扇窗永远 show 不出来，不销毁就会留一个隐藏的
     * alwaysOnTop 窗口；closed 回调此时才会清 pinWins 和临时图。 */
    try { if (!bw.isDestroyed()) bw.destroy(); } catch (e2) {}
    throw e;
  }
  return { id: bw.id, w: size.width, h: size.height };
}
/* win:pin-image 通道已移除：截图「贴图」与「贴剪贴板图片」都直接调
 * createPinWindow()，没有渲染层调用方。函数本身保留，它是这两条路径的实现。 */
handle(CH.WIN.PIN_MOVE, (e, id, x, y) => {
  const bw = pinWinOf(id);
  if (!bw) return false;   // 找不到就如实说没做到，不再假装成功
  bw.setPosition(Math.round(x), Math.round(y));
  return true;
});
handle(CH.WIN.PIN_RESIZE, (e, id, w, h) => {
  const bw = pinWinOf(id);
  if (!bw) return false;
  bw.setSize(Math.max(80, Math.round(w)), Math.max(60, Math.round(h)));
  return true;
});
handle(CH.WIN.PIN_CLOSE, (e, id) => {
  const bw = pinWinOf(id);
  if (!bw) return false;
  bw.close();
  return true;
});

/* 窗口管理（置顶/置底/透明度/摆放）已拆到 ipc/window-manager.js；
 * 这里只注入 PowerShell 执行器与列表缓存工厂。 */
const windowManagerIpc = require('./ipc/window-manager')({ handle, ps, makeCached });
/* 已搬出的文件占用/链接/目录搬家/ACL 设计说明存档在 docs/legacy-main-notes.md；main.js 不再保留无对应实现的死注释。 */

function shortErr(err) {
  const code = String((err && err.code) || '').trim();
  const msg = String((err && err.message) || err || '').replace(/\s+/g, ' ').trim();
  const head = msg.length > 100 ? msg.slice(0, 100) + '…' : msg;
  return code && msg.indexOf(code) === -1 ? code + ' ' + head : head;
}

const sevenIpc = require('./ipc/seven-zip')({
  handle,
  runCmd,
});
/* 取回被其他域共用的实现（见模块头注释） */
const { sevenPwdArg, findSevenFull, sevenZa } = sevenIpc;

/* ================= IPC: WiFi / TTS / 服务与电源（已搬到 ipc/system-tools.js） ================= */
const systemToolsIpc = require('./ipc/system-tools')({
  handle, ps, runCmd, jobs, send, spawn, spawnDetached,
  nextJobSeq: () => ++jobSeq,
  path, fsp, crypto, pathGuard, tempNames, writeFileAtomic, pathExists, makeCached,
  dangerousEnabled, dangerousDenied,
});


/* 断点续传下载器（共享基础设施）。
 * 它同时被 net:download（通用文件下载）与 ipc/media-ffmpeg.js 的
 * ffmpeg:download（下载 ffmpeg 包）使用，所以**留在 main.js**、由 deps 注入。
 * 任务 6 一开始把它整段搬进了媒体域，net:download 立刻变成 ReferenceError ——
 * 语法检查完全看不见（运行时才炸），是 ESLint 的 no-undef 抓到的。 */
function downloadToFile(url, dest, id, ctrl, label) {
  return downloadLib.download(url, dest, id, ctrl, label, { send });
}
/* ================= IPC: 通用文件下载（断点续传） ================= */
handle(CH.NET.DOWNLOAD, async (e, { url, out }) => {
  /* 【下载前必须查覆盖】downloadToFile 最后是 fsp.rename(tmp, dest)，
   * 而 Windows 上 rename 目标已存在会直接覆盖 —— 用户手输的保存路径
   * 一旦撞上已有文件，那个文件会被静默抹掉，界面上只显示「下载完成」。
   * 这里用与其它写文件通道一致的 checkOverwritable 闸门：
   * 命中关键目录或已存在同名文件时抛错，让用户换个路径。 */
  const bad = pathGuard.checkOverwritable(out);
  if (bad) throw pathGuard.err(bad.code, bad.reason, '请换一个保存路径');
  if (fs.existsSync(out)) {
    /* 【唯一的例外：本项目自己的更新包】
     * 更新包目标固定是 <userData>/update/<assetName>。用户下载成功后
     * 没点「确认更新」就切走/关应用，update:cleanup 会按 pendingName 保留
     * 它；下次再检查更新时目标已存在 → 被下面的闸门挡住，而界面此时
     * 既没有下载按钮也没有安装按钮 —— 只能去资源管理器手删（第四轮审查）。
     * 只对「自己目录里的更新包」放行并先删旧件：其它路径一律继续拒绝，
     * 用户文件的保护不被放宽。 */
    if (updateFile.isOwnUpdateArtifact(out, app.getPath('userData'))) {
      try { await fsp.rm(out, { force: true }); } catch (err) {
        throw new Error('旧的更新包无法删除（可能被占用），请关闭杀软后重试：' + out);
      }
    } else {
      throw new Error('目标文件已存在，为避免覆盖已拒绝：' + out);
    }
  }
  const id = 'dlg' + (++jobSeq);
  const ctrl = new AbortController();
  jobs.set(id, { cancel: () => ctrl.abort() });
  latestCancelable = () => ctrl.abort();
  (async () => {
    try {
      await downloadToFile(url, out, id, ctrl, path.basename(out));
      send('job:stream', { id, data: JSON.stringify({ done: true, ok: true, out }) });
    } catch (err) {
      send('job:stream', { id, data: JSON.stringify({ done: true, ok: false, error: err.name === 'AbortError' ? '已取消' : err.message }) });
    } finally { jobs.delete(id); }
  })();
  return { id };
});

/* ================= IPC: 区域截图 + 标注（已搬到 ipc/snip.js）================= */
/* 域实现见 ipc/snip.js（用 AST 精确切分，边界见该文件头注释）。
 * snipWin / snipSrcFile 留在本文件顶层：辅助窗口广播、退出清理、贴图判断都要读。 */
const snipIpc = require('./ipc/snip')({
  handle, send, createPinWindow, hardenWindow,
  snipWinRef: {
    get: () => snipWin,
    set: (v) => { snipWin = v; },
  },
  snipSrcFileRef: {
    get: () => snipSrcFile,
    set: (v) => { snipSrcFile = v; },
  },
  currentAccent: () => currentAccent,
  uiLang: () => uiLang,
  /* 【win 是主窗口】截图保存对话框要拿它当父窗口 ——
   * 否则对话框可能出现在主窗口后面，用户以为没反应。 */
  winRef: { get: () => win },
});
/* 取回被其他域共用的实现（见模块头注释） */
const { snipStart, pinClipboardImage, snipTmp } = snipIpc;

/* ================= 检查更新（GitHub Releases；NSIS 安装版走 electron-updater） ================= */
/* 本域已搬到 ipc/update.js。
 */
const updateIpc = require('./ipc/update')({
  handle, send, prefsGet, psSingleQuote, spawnDetached, storeGet, storeSet, jobs,
  crashLogDir,
  /* 【isQuitting 是 let，必须用 ref】它在 before-quit 里被置 true，
   * 本域读它决定「退出时还检不检查更新」。传值只是快照。 */
  isQuittingRef: {
    get: () => isQuitting,
    set: (v) => { isQuitting = v; },
  },
});
/* 取回被其他域共用的实现（见模块头注释） */
const { updateCheckImpl, autoUpdateMaybeDownload } = updateIpc;

/* ================= 周期任务（主进程持久化调度） ================= */
/* 本域已搬到 ipc/scheduler.js。
 */
const schedulerIpc = require('./ipc/scheduler')({
  handle, send, storeGet, storeSet,
  fmtErr, spawnDetached, isOwnTempName, dirSizeFast, copyTreeImpl,
});
/* 取回被其他域共用的实现（见模块头注释）。
 * schedFire / armSchedule 目前无人直接调用（都被 armAllSchedules 内部覆盖），
 * 不在这里解构 —— 留着会触发 no-unused-vars，而"预留以后用"不是理由。 */
const { armAllSchedules, armOnceAll } = schedulerIpc;

/* ================= IPC: 7z 压缩包内容预览 ================= */
handle(CH.SEVEN.LIST, async (e, { archive, password }) => {
  const bin = findSevenFull() || sevenZa;
  if (!bin) throw new Error('未找到 7z 引擎');
  const args = ['l', '-bd', '-slt'];
  args.push(sevenPwdArg(password));
  args.push(archive);
  const r = await runCmd(bin, args, { timeout: 60000, allowNonZero: true });
  if (r.code !== 0) throw new Error('读取压缩包失败：' + (r.stderr || r.stdout).split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' '));
  const rows = [];
  let cur = null;
  for (const line of (r.stdout || '').split(/\r?\n/)) {
    const m = line.match(/^(Path|Size|Attributes) = (.*)$/);
    if (!m) continue;
    if (m[1] === 'Path') { if (cur) rows.push(cur); cur = { path: m[2], size: 0, attr: '' }; }
    else if (cur && m[1] === 'Size') cur.size = Number(m[2]) || 0;
    else if (cur && m[1] === 'Attributes') cur.attr = m[2];
  }
  if (cur) rows.push(cur);
  return { entries: rows.filter(x => x.path), total: rows.length };
});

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
/* ================= 笔记 PDF / 剪贴板图片 / Win11 右键菜单（已搬到 ipc/system-extra.js） ================= */
require('./ipc/system-extra')({
  handle, app, BrowserWindow, dialog, hardenWindow, senderWindow,
  pathGuard, fs, fsp, path, writeFileAtomic, runCmd, spawnDetached, nativeImage,
});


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
const aclLinks = require('./ipc/dir-acl-links')(ipcCtx, {
  handle,
  /* 同 mediaIpc：必须用 ALS 版 send，否则「目录搬家」的 7 个阶段进度
   * 只会发给主窗口，独立工具窗口里点了没反应。 */
  send,
  ps,
  runCmd,
  pathExists,
  shortErr,
  PS_PATH_BATCH,
  /* 「文件占用解锁」要用同一个结束进程实现 —— 安全判据只此一份。
   * 注入函数而不是让它自己 taskkill：那样白名单与低 PID 拦截会变成两份。 */
  killProc: killProcessChecked,
});
const isRunningAsAdmin = aclLinks.isRunningAsAdmin;


/* ================= IPC: system（系统信息）================= */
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
const sysInfoIpc = require('./ipc/sys-info')({
  handle, runCmd, ps,
  psSoft, psSingleQuote, fmtErr, spawnDetached, pathExists, isRunningAsAdmin,
  storeGet, storeSet,
  dangerousEnabled, dangerousDenied, DANGEROUS_POWER_ACTIONS,
});
/* ================= 启动清扫（临时文件 / 孤儿录制目录 / 孤儿剪贴板图片） ================= */
// 截图临时 PNG 与录制分段是「写一次就丢」的产物；崩溃或强杀会留下残骸。
// 只在启动时清一次，且按 mtime 保留最近的，避免误删正在进行的会话。
// 只处理本应用自己的临时产物（hehe- 前缀白名单），绝不整目录清空。
async function sweepTempFiles(maxAgeMs = 24 * 3600 * 1000) {
  const tmp = app.getPath('temp');
  const now = Date.now();
  let removed = 0;
  const entries = await fsp.readdir(tmp).catch(() => []);
  for (const n of entries) {
    if (!isOwnTempName(n)) continue;
    const full = path.join(tmp, n);
    try {
      const lst = await fsp.lstat(full);
      /* 链接/junction 只清链接本身，绝不递归其目标。否则有人在 %TEMP%
       * 放一个 hehe-xxx 链接指向用户目录，启动清扫就会把目标内容删掉。 */
      if (lst.isSymbolicLink()) {
        if (now - lst.mtimeMs > maxAgeMs) {
          try { await fsp.unlink(full); removed++; } catch (e) {}
        }
        continue;
      }
      if (now - lst.mtimeMs <= maxAgeMs) continue; // 最近的保留
      if (lst.isDirectory()) await fsp.rm(full, { recursive: true, force: true });
      else await fsp.unlink(full);
      removed++;
    } catch (e) {}
  }
  return removed;
}
/* 文档预览的转换产物清扫：doc-preview 每预览一个 Office 文档，
 * 就会在 userData/preview-tmp 下留一份 LibreOffice 转出的 PDF
 * （渲染层 office.js 的 preview() 把 outDir 指到这里，预览完没人删）。
 * 几次预览体积不大，但 PPT/大 Word 转出的 PDF 可能几十 MB，
 * 长期使用会一直堆积。清扫按 mtime 保留 24 小时内的 ——
 * 正在预览的那份不会被误删（刚转换出来的文件 mtime 是新的）。 */
async function sweepPreviewTmp(maxAgeMs = 24 * 3600 * 1000) {
  const dir = path.join(app.getPath('userData'), 'preview-tmp');
  const now = Date.now();
  let removed = 0;
  let entries;
  try { entries = await fsp.readdir(dir); } catch (e) { return 0; }
  for (const n of entries) {
    const full = path.join(dir, n);
    try {
      const st = await fsp.lstat(full);
      if (now - st.mtimeMs <= maxAgeMs) continue;
      /* 【目录必须用 rm(recursive)，unlink 对目录恒失败】
       * office.js 的预览是「每次一个 run-<ts>-<rand> 子目录」（见 js/tools/office.js
       * 的 preview），正常路径在 finally 里整目录删掉；但页面被关掉/进程崩溃时
       * 那个 finally 不会执行，残留的就是**目录**。原来这里只有 unlink，
       * 对目录在 Windows 上抛 EPERM → 被 catch 吞掉 → 永远清不掉，
       * 而每次预览的 PDF 可能有几十 MB。preview-tmp 是应用自己的目录，
       * 里面只有转换产物，递归删除不会碰到用户数据。 */
      if (st.isDirectory()) await fsp.rm(full, { recursive: true, force: true });
      else await fsp.unlink(full);
      removed++;
    } catch (e) {}
  }
  return removed;
}

async function sweepClipImages() {
  // 依赖 store 已加载：删掉 clipHistory 里已无引用的图片文件
  // store 没读出来时 clipHistory 是空数组，used 为空 → 所有图片都被判成孤儿。
  // 这种情况下宁可一个都不删（留点垃圾可以接受，把用户剪贴板历史删光不行）。
  if (storeLoadFailed) { console.warn('[sweep] store 加载失败，跳过孤儿剪贴板图片清扫'); return 0; }
  // JSON 解析成功但缺 clipHistory 字段（手工编辑/旧版本升级）时同样会删光，必须单独判断。
  const hist = storeGet('clipHistory', null);
  if (!Array.isArray(hist)) { console.warn('[sweep] clipHistory 缺失或类型异常，跳过清扫'); return 0; }
  // 历史里一条图片引用都没有、而目录里确实有图片：几乎肯定是数据异常，不清理
  const hasImgRef = hist.some(it => it && it.file);
  try {
    const dir = path.join(app.getPath('userData'), 'clip-img');
    const names = await fsp.readdir(dir);
    const pngs = names.filter(n => /\.(?:png|jpe?g|webp|gif)$/i.test(n));
    if (!hasImgRef && pngs.length > 0) {
      console.warn('[sweep] clipHistory 里没有任何图片引用，但 clip-img 有', pngs.length, '个文件，跳过清扫');
      return 0;
    }
    const used = new Set();
    for (const it of hist) {
      if (it && it.file) used.add(path.resolve(it.file).toLowerCase());
    }
    let removed = 0;
    for (const n of pngs) {
      const full = path.resolve(path.join(dir, n));
      if (used.has(full.toLowerCase())) continue;
      try { await fsp.unlink(full); removed++; } catch (e) {}
    }
    await ClipThumbs.sweepThumbDir(fsp, ClipThumbs.thumbDirOf(dir), used); return removed;
  } catch (e) { return 0; }
}

/* ================= lifecycle ================= */
// 测试隔离：HEHE_TEST_DATA 指定独立的 userData 目录（不影响正式数据与单实例锁）
if (process.env.HEHE_TEST_DATA) app.setPath('userData', process.env.HEHE_TEST_DATA);
/* 【启动后台预热】这几个通道单次实测要 2~4.5 秒（PowerShell / 目录遍历），
 * 而用户点进工具页才触发 —— 第一次进去必然是空白等待。
 * 所以在窗口显示后、界面空闲时先把缓存填好，用户点进去就是秒开。
 * 用 warmUp 串行 + 3 秒延迟，避免抢首屏资源、也避免同时起多个 PowerShell。 */
function warmUpNow() {
  /* 轻量模式：跳过 sys-info / file-search / 窗口管理等预热。
   * 这些预热的收益是"第一次打开相关工具更快"，代价是启动后几秒内
   * 额外占 CPU；低配机/远程桌面用户明确要求先让主界面轻下来时，
   * 跳过它比强行预热更符合预期。 */
  if (storeGet('settings.prefs.liteMode', false) === true) {
    console.log('[warmup] 轻量模式已开启，跳过预热');
    return;
  }
  const tasks = [];
  if (sysInfoIpc && sysInfoIpc.warm) tasks.push({ name: 'sys-info', warm: sysInfoIpc.warm });
  if (fileSearchIpc && fileSearchIpc.warm) tasks.push({ name: 'file-search', warm: fileSearchIpc.warm });
  if (windowManagerIpc && windowManagerIpc.warm) tasks.push({ name: 'winmgr', warm: windowManagerIpc.warm });
  if (systemToolsIpc && systemToolsIpc.warm) tasks.push({ name: 'tts', warm: systemToolsIpc.warm });
  if (!tasks.length) return;
  warmUp(tasks, { startDelayMs: 3000, gapMs: 400, onDone: (r) => {
    console.log('[warmup] 完成 ' + r.done.length + '/' + tasks.length
      + (r.failed.length ? '，失败：' + r.failed.map((x) => x.name).join(',') : ''));
  } });
}
/* 【在这里定义而不是在 ready 里】warmUpNow 被 createWindow 的
 * did-finish-load 回调调用，那是在 whenReady 之前就注册好的 ——
 * 所以它必须是顶层函数（function 声明会提升），不能放在 else 块里。 */

const gotLock = app.requestSingleInstanceLock();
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
if (!gotLock) {
  app.quit();
} else {

  /* 第二个实例被拉起时，主实例收到这个事件：把窗口提到前面 + 说明原因。
   * 注意 whenReady() 之前也可能收到（启动瞬间又被双击一次），此时还没有 win，
   * showMainWindow → createWindow，而 createWindow 依赖 app ready。
   * 所以套一层 ready 判断，没就绪就等就绪后再显示，避免抛异常。 */
  const onSecondInstance = () => {
    if (app.isReady()) {
      showMainWindow();
      // 窗口已经可见时再给一条 toast：用户双击图标至少能看到"有反应"
      send('app:already-running', {});
    } else {
      app.whenReady().then(() => { showMainWindow(); send('app:already-running', {}); }).catch(() => {});
    }
  };
  app.on('second-instance', onSecondInstance);
  app.whenReady().then(() => {
    bootMark('app-ready');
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
    if (!process.env.HEHE_SMOKE) {
      try {
        const prev = crashLog.readMarker(crashLogDir());
        lastSessionCrashed = !!prev;
        if (lastSessionCrashed) {
          recordCrash('previous-session-abnormal-exit', {
            detail: '上次会话没有走完正常退出流程（可能是被系统终止、断电或崩溃）。' +
              '上次启动时间：' + (prev && prev.startedAt ? prev.startedAt : '未知')
          });
        }
        crashLog.writeMarker(crashLogDir(), {
          startedAt: new Date().toISOString(),
          pid: process.pid,
          version: app.getVersion(),
          electron: process.versions.electron
        });
      } catch (e) { /* 标记失败不能挡住启动 */ }
    }
    loadStore();
    bootMark('store-loaded');
    // themeSource 必须在建窗之前设置：主窗的 backgroundColor 和启动窗的明暗
    // 都直接读 nativeTheme.shouldUseDarkColors，设晚了会按系统默认值画一帧再跳变。
    const bootTheme = storeGet('settings.theme', 'system');
    nativeTheme.themeSource = (bootTheme === 'light' || bootTheme === 'dark' || bootTheme === 'system') ? bootTheme : 'system';
    createSplash(); // 配置读完后起启动窗（要用到用户选的配色），页面极小，抢在加载主界面前画出进度
    splashSend('splash:step', { pct: 62, label: '读取配置…' });
    createWindow();
    splashSend('splash:step', { pct: 70, label: '加载界面…' });
    createTray();
    // 启动清扫：延迟执行，不阻塞窗口首帧
    setTimeout(() => {
      Promise.all([sweepTempFiles(), sweepClipImages(), sweepPreviewTmp()])
        /* 【三个清扫都要报数】原来只解构前两个返回值，sweepPreviewTmp 清了多少
         * 既不进日志、也不参与「有没有清到东西」的判断 —— 预览转换产物（几十 MB
         * 一个的 PDF）到底有没有被清掉，从日志里永远看不出来。 */
        .then(([n1, n2, n3]) => { if (n1 || n2 || n3) console.log('[sweep] 清理临时文件', n1, '个，孤儿剪贴板图片', n2, '个，预览转换产物', n3, '个'); })
        .catch(() => {});
    }, 4000);
    applyHotkey(storeGet('settings.hotkey', 'Alt+Shift+H'));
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
    if (win && !win.webContents.isLoading()) {
      armAllSchedules();
    } else if (win) {
      win.webContents.once('did-finish-load', () => { try { armAllSchedules(); } catch (e) {} });
    }
    /* 【一次性定时（睡眠/锁屏）不等渲染层】
     * 它执行的是主进程动作（rundll32），不依赖 toast 订阅 ——
     * 所以立刻武装，包括处理"应用关着的时候到点了"的过期项。 */
    try { armOnceAll(); } catch (e) { console.warn('[sched] 一次性定时恢复失败：', fmtErr(e)); }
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
    if (prefsGet('updateCheckOnStart') === true) {
      setTimeout(() => {
        try {
          updateCheckImpl({ force: false }).then((r) => {
            if (r && r.hasUpdate) send('update:available', r);
            /* 【自动下载】查到有新版且用户开了 autoUpdate 时，后台静默下载。
             * 只下载、不安装 —— 安装永远要用户点一次确认（见
             * lib/auto-update.js 的 canInstall）。 */
            if (r && r.hasUpdate) autoUpdateMaybeDownload(r);
          }).catch((e) => { console.log('[update] 启动自动检查失败（静默）', e && e.message); });
        } catch (e) { /* 不阻塞启动 */ }
      }, 8000);
    }
// 冒烟测试：遍历全部工具页 + 非工具视图，捕获渲染异常 + 校验关键布局。
/* 【为什么搬去 lib/smoke-test.js】这段逻辑原来就写在下面，共 205 行。
 * 而 main.js 有「巨型文件不再变长」的棘轮约束（基线 3970 行）——
 * 修一条断言往里加 36 行就把 CI 的 M3 撞红了。
 * 它只在 HEHE_SMOKE=1 时运行、跑完 app.exit，与主进程其它职责无关，
 * 天然适合独立成模块。拆完 main.js 反而比基线更短。 */
if (process.env.HEHE_SMOKE) {
  runSmokeTest({ win, app, BrowserWindow, hardenWindow });
}

if (process.env.HEHE_SHOT) {
      // 截图输出目录：开发态写到项目根，打包后 asar 内部不可写，改写到 userData
      const shotDir = (() => {
        try {
          if (!app.isPackaged) return __dirname;
          const d = path.join(app.getPath('userData'), 'shots');
          fs.mkdirSync(d, { recursive: true });
          return d;
        } catch (e) { return app.getPath('temp'); }
      })();
      setTimeout(async () => {
        try {
          if (win && !win.isDestroyed()) {
            const img = await win.webContents.capturePage();
            fs.writeFileSync(path.join(shotDir, 'diag-shot.png'), img.toPNG());
            console.log('[shot] saved', path.join(shotDir, 'diag-shot.png'));
          }
        } catch (e) { console.error('[shot] failed:', e.message); }
      }, 8000);
      if (process.env.HEHE_OPEN && win) {
        const ids = process.env.HEHE_OPEN.split(',');
        let i = 0;
        const step = async () => {
          if (!win || win.isDestroyed()) return;
          // 拍完就退出：旧实现走完列表后进程继续挂着，一直占着单实例锁，
          // 下一次截图模式启动会被判「已在运行」直接退出 —— 这正是 0 张截图事故的成因。
          if (i >= ids.length) {
            console.log('[shot] all done, exiting');
            setTimeout(() => app.exit(0), 500);
            return;
          }
          const id = ids[i];
          try {
            if (id === 'theme-toggle') {
              const support = await win.webContents.executeJavaScript(`(() => { document.querySelectorAll('.tb-btn')[0].click(); return typeof document.startViewTransition; })()`);
              console.log('[shot] theme-toggle clicked, startViewTransition:', support);
            } else if (id.startsWith('view:')) {
              // 视图页不是注册工具，用 showView 打开（如 view:settings / view:about / view:home / view:fav）
              // view:settings/about 支持二级子页：view:settings:about
              const parts = id.slice(5).split(':');
              const base = parts[0], sub = parts[1] || null;
              await win.webContents.executeJavaScript(
                `(async () => { window.App.showView({ type: ${JSON.stringify(base)} }); ` +
                (sub ? `await new Promise(r => setTimeout(r, 300)); const it = document.querySelector('.settings-nav-item[data-sid="${sub}"]'); if (it) { it.click(); await new Promise(r => setTimeout(r, 300)); } ` : '') +
                `return 'ok'; })()`, true);
            } else {
              await win.webContents.executeJavaScript(`window.App.openTool('${id}'); 'ok'`);
            }
            await new Promise(r => setTimeout(r, 2500));
            const img = await win.webContents.capturePage();
            // Windows 文件名不允许 : \ / * ? " < > |，view:settings 会变成 NTFS 备用数据流，必须净化
            const safe = String(id).replace(/[^a-zA-Z0-9._-]/g, '-');
            fs.writeFileSync(path.join(shotDir, `shot-${i}-${safe}.png`), img.toPNG());
            console.log('[shot]', id, 'saved', path.join(shotDir, `shot-${i}-${safe}.png`));
          } catch (e) { console.error('[shot]', id, 'failed:', e.message); }
          i++;
          setTimeout(step, 400);
        };
        setTimeout(step, 5500);
      }
    }
  });
  app.on('before-quit', () => { isQuitting = true; destroySplash(); });
  /* 走到 will-quit 说明是**正常退出**（用户点关闭 / 托盘退出 / 自动更新重启）。
   * 此时删掉会话标记，下次启动就不会误报「上次异常退出」。
   *
   * 反过来：如果进程是被强杀的，这个回调不会执行，标记留着 —— 正是我们要的信号。
   * flushStore 放在前面，确保数据先落盘；删标记失败也不影响退出。 */
  app.on('will-quit', () => {
    /* 先清会话标记：app.exit 不会走这里，但正常退出只要进了这个回调就该
     * 立刻清掉；后面的清理即使抛错也不该让下次启动误报「上次异常退出」。 */
    try { crashLog.clearMarker(crashLogDir()); } catch (err) {}
    /* 退出前取消所有在飞任务：detached 子进程不会随主进程自动消失，
     * 不 cancel 会留下孤儿转码/下载（R24-19）。 */
    try {
      for (const [id, job] of Array.from(jobs.entries())) {
        try { if (job && typeof job.cancel === 'function') job.cancel(); } catch (err) {}
        jobs.delete(id);
      }
    } catch (err) {}
    /* 退出时按设置清空剪贴板历史（先删图片文件，再清数组）。 */
    require('./lib/clip-exit').clearHistoryOnExit({ storeGet, storeSet, fs, clipImgDir: path.join(app.getPath('userData'), 'clip-img') });
    flushStore();
    try { globalShortcut.unregisterAll(); } catch (err) {}
  });
  app.on('window-all-closed', () => { app.quit(); });
}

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
function recordCrash(kind, payload) {
  try {
    const entry = crashLog.formatEntry(kind, payload, {
      tempDir: os.tmpdir(),
      user: (() => { try { return os.userInfo().username; } catch (e) { return ''; } })()
    });
    /* 保留份数可配置（设置 → 通用 → 崩溃日志保留份数 1~20）。
   * 【为什么要把它传给 crash-log 而不是让那个模块自己读】
   * lib/crash-log.js 的约定是纯逻辑、不依赖全局状态（见其文件头），
   * 否则测试要先 mock 一个 store 才能验轮转。 */
    const ok = crashLog.append(crashLogDir(), entry, { keepMax: prefsGet('crashLogKeep') });
    // 写盘失败时至少退回 console —— 开发态（npm start）还看得见
    if (!ok) console.error('[crash-log]', kind, payload && payload.err);
    return ok;
  } catch (e) {
    // 记录日志本身失败绝不能再抛出，否则会形成异常循环
    console.error('[crash-log] 写入失败', e && e.message);
    return false;
  }
}

/* ============ 全局崩溃兜底 ============
 * 这两处的唯一职责是**落盘**（recordCrash），不再向渲染层推事件。
 *
 * 【为什么删掉了那段 webContents.send('app:crash-logged')】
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
process.on('uncaughtException', (err) => {
  // 先落盘再决定后续：写日志可能失败，但不能因为失败就丢掉原始错误信息
  recordCrash('uncaughtException', { err: err });
  console.error('uncaught', err);
});

process.on('unhandledRejection', (reason) => {
  recordCrash('unhandledRejection', { err: reason });
  console.error('unhandledRejection', reason);
});
