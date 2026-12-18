'use strict';
/* 媒体与 FFmpeg 的两个 IPC 域：
 *   · ffmpeg:* / target:*  —— FFmpeg 环境检测与下载、音视频转码压缩
 *   · rec:*                —— 屏幕录制（gdigrab，区域/声音/暂停分段/GIF）
 *
 * ============ 为什么这两个域放在同一个文件里 ============
 * 录制域**直接用 ffmpeg**：listDshowDevices / recSpawnSeg / recStartSeg 都调
 * findFfmpeg()，录完转 GIF 走同一套 runCmd 与参数拼装。
 * 拆成 ipc/ffmpeg.js + ipc/rec.js 的话，每一次录制调用都要跨模块取 ffmpeg
 * 路径查找，把「录制依赖 ffmpeg」这条本来很清楚的依赖变成两处维护。
 * 所以按**真实依赖**组织，与 ipc/dir-acl-links.js 的处理方式一致。
 *
 * ============ 搬迁原则：逐字搬，只改依赖表达方式 ============
 * 函数体与 handler 体原样来自 main.js（任务 6，947 行），**没有改任何语义**。
 * 只做了三类机械替换 + 注入：
 *   · `++jobSeq`            → `ctx.nextJobSeq()`
 *     （原来靠闭包自增 main.js 的计数器；ctx 的那一项委托回同一个变量，
 *      所以序号序列与搬走前完全一致）
 *   · `latestCancelable = X` → `setLatestCancelable(X)`
 *     （该变量只写不读，main.js 保留它并在注释里说明将来可能加「一键取消全部」）
 *   · `app.getPath('temp' | 'userData')` → `tempDir()` / `userDataDir()`
 *     （app 只能在 Electron 主进程里取，由 main.js 注入）
 * 其余一律靠 deps 注入，见下方形参说明。
 *
 * 【为什么 deps 有这么多项，而不是让模块自己 require】
 * handle 带着统一的高危门禁与结构化错误包装（CAP_GATED_CHANNELS 在 main.js
 * 的包装层里执行）。搬出去后必须仍走同一个包装 —— 否则渲染层可以直接
 * invoke 绕过门禁，而那正是这个项目最不能破的一条。
 * runCmd 的「非零不抛」语义被几十处依赖，pathExists 的容错分支也一样，
 * 都不能复制第二份。
 *
 * ============ 搬完之后 main.js 里留下了什么 ============
 * 只留下 register(ctx, deps) 这一次调用（与 dir-acl-links 同一形态）。
 * scripts/test-ipc-split.js 守着「搬出去的代码不直接引用 win / send / jobSeq」
 * 这条不变量；scripts/test-ipc-channels.js 守着通道总数。
 */

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const zlib = require('zlib');
const { spawn, spawnSync } = require('child_process');
const { verifyDownloadedSha256, collectZipTargets } = require('../lib/ffmpeg-integrity');
/* 火后不理的 taskkill 必须挂 error 监听：见 lib/spawn-detached.js 顶部说明。
 * 这个域原来有 6 处裸 spawn('taskkill', …)，与 main.js 里已修的那批同款 ——
 * 但这里拿不到 main.js 的局部助手，于是「修了一半」。 */
const { spawnDetached } = require('../lib/spawn-detached');
/* dialog 只在 ffmpeg:pick 里用（选 ffmpeg.exe / ffprobe.exe）。
 * 它是 Electron 主进程 API，必须在主进程侧 require。 */
const { dialog } = require('electron');
const CH = require('../lib/channels').CHANNELS;   // IPC 通道名唯一来源
/* 硬件编码：探测本机可用的编码器并把 crf 换算成 cq。
 * 全部逻辑在 lib/ 里（纯函数，可单测），这里只负责「探测一次 + 缓存 + 拼参数」。 */
const hwEncode = require('../lib/hw-encode');
/* concat 清单行的转义（单引号路径）：纯函数，与测试共享同一份。 */
const { concatFileLine } = require('../lib/fs-ops');

/**
 * @param {object} ctx  见 ipc/ctx.js（win / jobs / isWin / send / nextJobSeq）
 * @param {object} deps 由 main.js 注入
 * @param {Function} deps.handle         带门禁与错误包装的 ipcMain.handle 包装
 * @param {Function} deps.send           向发起调用的窗口推送（ALS 三档路由版；
 *   不能用 ctx.send —— 那个只发主窗，独立工具窗口的进度会全部跑到主窗去）
 * @param {Function} deps.runCmd         跑命令（非零不抛）
 * @param {Function} deps.pathExists
 * @param {Function} deps.fmtErr
 * @param {Function} deps.storeGet
 * @param {Function} deps.storeSet
 * @param {Function} deps.moveFile
 * @param {Function} deps.uniqueTarget
 * @param {Function} deps.setLatestCancelable  等价于搬走前的 `latestCancelable = X`
 * @param {Function} deps.tempDir        等价于 app.getPath('temp')
 * @param {Function} deps.userDataDir    等价于 app.getPath('userData')
 * @param {object}   deps.pathGuard      lib/path-guard
 * @param {object}   deps.tempNames      lib/temp-names
 * @param {object}   deps.targetSize     lib/target-size
 * @param {new (p?: string) => {getEntries: Function, extractEntryTo: Function}} deps.AdmZip
 *                                      adm-zip 的构造函数（用 new 调用）
 * @param {Function} deps.downloadToFile  通用断点续传下载器（定义在 main.js，
 *                                       net:download 与 ffmpeg:download 共用）
 * @returns {void} 全部 IPC 都在这里就地注册，没有返回值
 */
/**
 * 解析界面里的时间输入：`30`、`00:30`、`01:02:03.5` 都接受。
 * 旧实现直接 `Number(opts.ss)` —— 输入框占位符写的是 `00:00`，
 * 用户按提示填 `00:30` 会被判成「开始时间必须是非负数字（秒）」。
 * 这里同时兼容秒数与 ffmpeg 常用的 mm:ss / hh:mm:ss。
 *
 * 【2026-12-10：别把 Number() 原本接受的写法也一起挡掉】
 * 第一版用 `/^\d+(?:\.\d+)?$/`，于是 `.5`（半秒）、`30.` 这类
 * Number() 认的写法被判成「格式无效」—— 用户原来能填的现在填不了。
 * 这里放宽成「数字 + 可选小数部分 / 纯小数」，但仍然拒绝
 * `1e3` / `0x10`（那是科学计数法与十六进制，不是时间写法）。
 */
const DECIMAL_RE = /^(?:\d+(?:\.\d*)?|\.\d+)$/;
function parseTimeSpec(v, label) {
  const s = v == null ? '' : String(v).trim();
  if (!s) return 0;
  if (DECIMAL_RE.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) return n;
  }
  const parts = s.split(':');
  if (parts.length === 2 || parts.length === 3) {
    /* 每一段都必须是十进制数：Number('0x10') 会得到 16，
     * 不校验的话 `00:0x10` 会被当成 16 秒「成功」解析。 */
    if (parts.every((p) => DECIMAL_RE.test(p.trim()))) {
      const nums = parts.map((p) => Number(p));
      if (nums.every((n) => Number.isFinite(n) && n >= 0)) {
        return nums.reduce((total, n) => total * 60 + n, 0);
      }
    }
  }
  throw new Error(label + '格式无效，请填秒数或 mm:ss（如 00:30）');
}

module.exports = function register(ctx, deps) {
  const {
    handle, runCmd, pathExists, fmtErr, send,
    storeGet, storeSet, moveFile, uniqueTarget, setLatestCancelable,
    tempDir, userDataDir, pathGuard, tempNames, targetSize, AdmZip, downloadToFile,
  } = deps;

  const { jobs, isWin } = ctx;

  /* 批量媒体工具的输出目录一律先过系统位置闸门。
   * 这些 handler 会用 fsp.mkdir(outDir,{recursive:true}) 并在里面写成品；
   * 只靠渲染层的目录选择器不够 —— IPC 通道本身可被直接调用/
   * 被脚本误用，不能让 outDir 指到 C:\\Windows 或别的用户家目录。 */
  function assertOutDir(dir, label = '输出目录') {
    if (typeof dir !== 'string' || !dir.trim()) throw new Error(label + '不能为空');
    const prot = pathGuard.isProtectedForModify(dir);
    if (prot.protected || pathGuard.isCriticalPath(dir)) {
      throw new Error(label + '位于受保护位置，已拒绝：' + (prot.reason || dir));
    }
    return dir;
  }

  /* ============ 硬件编码：探测一次，缓存到进程内存 ============
   *
   * 【为什么缓存在模块级变量而不是每次现探】
   * 探测要真跑一次编码（实测 961ms：3 个编码器各跑 321ms）。转码一个批次
   * 可能是几十个文件，每次现探等于把「加速」的收益吃掉。
   *
   * 【为什么缓存要跟着 ffmpeg 路径失效】
   * 用户可能在设置里换一个 ffmpeg（比如从 essentials 换成 full build，
   * 后者才有 QSV）。缓存里存了当时的 ffmpeg 路径，路径变了就重探。
   *
   * 【为什么用"已 promise"而不是"已结果"】
   * 两个转码任务并发的场景下，第二个会在第一个探测完成前到达。
   * 存 promise 让第二个直接 await 同一个探测，而不是再跑一遍 961ms。
   */
  let hwCache = { ffmpeg: null, promise: null };

  /**
   * 取硬件编码探测结果（带缓存）。
   * @returns {Promise<{available:boolean,family:string|null,name:string|null,encoders:object}>}
   */
  function getHwProbe() {
    const ffmpeg = findFfmpeg();
    if (!ffmpeg) return Promise.resolve({ available: false, family: null, name: null, encoders: {}, probed: [] });
    if (hwCache.ffmpeg === ffmpeg && hwCache.promise) return hwCache.promise;
    const p = (async () => {
      try {
        const r = await runCmd(ffmpeg, ['-hide_banner', '-encoders'], { timeout: 15000 });
        const cands = hwEncode.listCandidates(r.stdout);
        if (!cands.length) return { available: false, family: null, name: null, encoders: {}, probed: [] };
        return hwEncode.detectEncoder(ffmpeg, cands);
      } catch (e) {
        /* 【探测失败必须降级成「无硬件」，不能把异常抛给调用方】
         * 探测只是个优化路径：它失败时转码应该退回 CPU 正常跑，
         * 而不是让「转码」这个功能整个不可用。 */
        console.error('[hw-encode] 探测失败，回退 CPU：', e && e.message);
        return { available: false, family: null, name: null, encoders: {}, probed: [] };
      }
    })();
    hwCache = { ffmpeg, promise: p };
    return p;
  }

  /* CRF 0 是 x264/x265/VP9 的合法无损档，不能被 `|| 23` 当成"没填"。
   * 空值/非数字才回退；显式 0 必须原样保留。 */
  function crfOrDefault(v, fallback) {
    if (v == null || String(v).trim() === '') return fallback;
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  /**
   * 组装视频编码参数（CPU 或硬件）。
   *
   * 【这个函数是「为什么用户觉得加速没生效」的唯一答案】
   * 三条回退路径都在这里显式返回 hw:false，调用方据此在进度里如实告知：
   *   ① 用户没开开关            → 用 CPU
   *   ② 本机没有可用硬件        → 用 CPU
   *   ③ 探测到的是 h264 但用户要 hevc → 用 CPU（两个能力位独立）
   *
   * @param {object} o
   * @param {string} o.vcodec 界面选的 vcodec（'' / 'libx265' / 'copy'）
   * @param {number} o.crf
   * @param {string} o.preset CPU preset（硬件走自己的 preset）
   * @returns {Promise<{args:string[], hw:boolean, encoder:string, family:string|null}>}
   */
  async function videoEncodeArgs(o) {
    const want = o && o.vcodec === 'libx265' ? 'hevc' : 'h264';
    /* 【设置缺省值 = null 而不是 false，这个区别很重要】
     * 用户的要求是「检测到可用硬件就默认开启」，所以"没设置过"要落到
     * "探测完再定"，而不是直接 false：
     *   · null（从没设置过）→ 探测到可用硬件就自动开
     *   · true / false       → 用户显式选过，尊重它
     * 如果这里写成 storeGet(..., false)，那台有 N 卡的机器永远默认走 CPU，
     * 「默认开启」就形同虚设。 */
    let pref = null;
    try { pref = await storeGet('settings.hwAccel', null); } catch (e) { pref = null; }
    let enabled;
    let probe = { available: false, encoders: {} };
    if (pref === null || pref === undefined) {
      /* 没设置过：先探一次，能探到就默认用硬件（这就是用户要的"默认开启"） */
      probe = await getHwProbe();
      enabled = !!probe.available;
    } else {
      enabled = pref === true;
      if (enabled) probe = await getHwProbe();
    }
    const pick = hwEncode.pickVideoEncoder({ enabled, probe, codec: want });
    if (pick.hw) {
      return {
        args: ['-c:v', pick.name, ...hwEncode.hwQualityArgs(pick.family, o.crf)],
        hw: true, encoder: pick.name, family: pick.family,
      };
    }
    const name = want === 'hevc' ? 'libx265' : 'libx264';
    return { args: ['-c:v', name, '-crf', String(crfOrDefault(o.crf, 23)), '-preset', String(o.preset || 'veryfast')], hw: false, encoder: name, family: null };
  }

  /* ============ 硬件编码失败后自动退回 CPU ============
   *
   * 【为什么必须有这一层】
   * 探测通过只说明"这一刻"能跑。实际用起来还有几种会让硬件编码失败的情况，
   * 而它们发生时代价很大 —— 整批转码到了一个文件就停住，用户看到「转换失败」：
   *   · 驱动在会话中途更新/重置（笔记本切换独显直连时最常见）
   *   · 显卡被另一个程序吃满显存（游戏、另一个转码任务）
   *   · 睡眠唤醒后 CUDA 上下文失效
   *   · 某些奇特的分辨率/像素格式硬件不接（例如 4096 宽、10bit 源）
   *
   * 【为什么是"重跑一次"而不是"预检"】
   * 上述情况无法在开始前可靠预测。唯一可靠的判据是"跑一遍看结果"。
   * 代价是失败时要多花一次时间，但那只发生在少数情况下；
   * 而"直接失败"是每次都会发生的用户体验灾难。
   *
   * 【为什么只回退一次】
   * 回退到 CPU 后再失败，就是真失败了（源文件损坏、磁盘满等），
   * 再重试只会让用户多等一遍。用 triedCpu 标志挡住二次回退。
   *
   * @param {object} o
   * @param {string[]} o.args 已拼好的参数（含硬件编码参数）
   * @param {boolean} o.hw 这批是不是走硬件
   * @param {Function} o.rebuildCpu 硬件失败时，用它重建一份纯 CPU 的参数
   * @returns {Promise<{code:number, errOut:string, usedHw:boolean, fellBack:boolean}>}
   */
  async function runEncodeWithFallback(o) {
    const once = (args) => new Promise((resolve) => {
      const proc = spawn(findFfmpeg(), args, { windowsHide: true });
      o.onProc && o.onProc(proc);
      let errOut = '', progBuf = '';
      proc.stdout.on('data', (d) => {
        progBuf += String(d);
        const lines = progBuf.split('\n');
        progBuf = lines.pop() || '';
        for (const line of lines) o.onLine && o.onLine(line);
      });
      proc.stderr.on('data', (d) => { errOut += String(d); if (errOut.length > 20000) errOut = errOut.slice(-8000); });
      proc.on('exit', (code) => resolve({ code, errOut }));
      proc.on('error', (err) => resolve({ code: -1, errOut: err.message }));
    });

    const first = await once(o.args);
    if (first.code === 0 || !o.hw) return { ...first, usedHw: !!o.hw, fellBack: false };
    /* 【取消时不回退】
     * 用户主动点了取消，这时不该"贴心地"再用 CPU 跑一遍 ——
     * 那会让他点了取消却看到 CPU 风扇转起来。 */
    if (o.isCancelled && o.isCancelled()) return { ...first, usedHw: true, fellBack: false };
    try { await fsp.rm(o.out, { force: true }); } catch (e) {}
    const cpuArgs = typeof o.rebuildCpu === 'function' ? o.rebuildCpu() : null;
    if (!cpuArgs) return { ...first, usedHw: true, fellBack: false };
    /* 告诉界面"硬件没成，正在改用 CPU" —— 否则用户会以为软件卡住了 */
    if (o.notify) o.notify();
    const second = await once(cpuArgs);
    return { ...second, usedHw: false, fellBack: true };
  }

  /* ============ ffmpeg 进程树的统一收尾 ============
   *
   * 【为什么要有这个函数】
   * 本文件此前有 5 处几乎一样的「杀 ffmpeg」内联代码：
   *     try { state.proc && state.proc.kill && state.proc.kill(); } catch (err) {}
   *     if (isWin && state.proc && state.proc.pid) spawnDetached('taskkill', [...'/t','/f']);
   * 每次新增一条需要取消的通道，就得把这四行再抄一遍 —— 漏抄 'taskkill' 那行，
   * proc.kill() 在 Windows 上只杀得掉 ffmpeg 自己，它 fork 出去的编码子进程会留下，
   * 表现是「点了取消，CPU 还满载」。抽出成函数后调用点只需一行。
   *
   * 【为什么先 proc.kill() 再 taskkill】
   * proc.kill() 是同步的、立刻发出；taskkill 要起一个进程，慢一拍。
   * 两个都做是刻意的冗余：proc.kill() 处理「进程还活着、信号能送达」的常见情况，
   * taskkill /t /f 处理它已经僵死或还有子进程的情况。顺序反过来会让
   * 「紧接着读进程状态」的调用方看到还没死的旧状态。
   *
   * @param {import('child_process').ChildProcess|null} proc
 */
  function killFfmpegTree(proc) {
    if (!proc) return;
    try { if (typeof proc.kill === 'function') proc.kill(); } catch (err) { /* 已退出 */ }
    if (isWin && proc.pid) {
      /* 火后不理：spawnDetached 内部已挂 error 监听，起不来也不会变成 uncaughtException。 */
      try { spawnDetached('taskkill', ['/pid', String(proc.pid), '/t', '/f']); } catch (err) { /* 进程可能刚好自己退了 */ }
    }
  }
  /* 【win 不能解构 —— 那会把 getter 当场求值成常量】
   * `const { win } = ctx` 在**解构那一刻**就求值了 getter，而本模块的
   * register 在 main.js 顶层执行、远早于 createWindow()，所以拿到的恒是 null；
   * 此后主窗建好、甚至关闭重建，这个值都不会变。
   * ipc/ctx.js 头部专门写了"用快照会『第一次能用、换窗口就不对』，所以做成
   * getter"—— 机制写对了，用法又错回去了。
   *
   * 后果：dialog.showOpenDialog(null, …) 合法但退化成**无父窗口**的对话框：
   * 不居中、不是主窗的模态子窗口，用户开着对话框还能继续点主窗
   * （容易连点出好几个）；在独立工具窗里点「选择 ffmpeg.exe」时也不归属那个窗口。
   *
   * 所以下面一律用 `ctx.win`（每次读都走 getter，拿的是当前值）。
   * jobs 返回同一个 Map、isWin 是布尔，都不变，可以安全解构。 */

  /* 【send 必须来自 deps，不能从 ctx 取】
   * ctx.send 是 v0.6.0 之前那版「只发主窗口」的实现；v0.6.0 起 main.js 的
   * send() 升级成三档路由（ALS 里的 sender / 无调用者回退主窗 / 调用者已销毁丢弃，
   * 判据在 lib/ipc-route.js）。本模块从 ctx 取 send，等于把整个域的多窗口路由
   * 关掉了：独立工具窗口里跑视频压制/目标体积/FFmpeg 安装时，进度事件全发到主窗口 ——
   *   · 发起窗口的进度条完全不动，取消按钮拿不到 runJobId（它是从 job:stream 里取的），
   *     点了没反应；
   *   · 主窗口若开着同一个工具页，JobPrefix 的「首次匹配前缀就认领」会把这个
   *     不属于它的任务认领走 —— 进度条乱跳、结束时弹「完成」。
   * 这正好抵消了 v0.6.4 修的孤儿任务防串扰。
   * fs-ops / net-lan 早就是从 deps 取 send 的，本模块照同一形态改。 */

  /* ======================= 以下为逐字搬来的实现 ======================= */

/* ================= IPC: ffmpeg 环境与音视频处理 ================= */
function binDir() { return path.join(userDataDir(), 'bin'); }
function findFfmpeg() {
  const custom = storeGet('settings.ffmpegPath', null);
  if (custom && fs.existsSync(custom)) return custom;
  if (fs.existsSync(path.join(binDir(), 'ffmpeg.exe'))) return path.join(binDir(), 'ffmpeg.exe');
  try {
    const r = spawnSync('where', ['ffmpeg'], { windowsHide: true, timeout: 5000, encoding: 'utf8' });
    const p = (r.stdout || '').split(/\r?\n/).find(l => l.trim().toLowerCase().endsWith('ffmpeg.exe'));
    if (p) return p.trim();
  } catch (e) {}
  return null;
}
function findFfprobe() {
  const custom = storeGet('settings.ffprobePath', null);
  if (custom && fs.existsSync(custom)) return custom;
  const ff = findFfmpeg(); // 只探测一次，避免 PATH-only 环境下重复 where
  const sameDir = ff && path.join(path.dirname(ff), 'ffprobe.exe');
  if (sameDir && fs.existsSync(sameDir)) return sameDir;
  if (fs.existsSync(path.join(binDir(), 'ffprobe.exe'))) return path.join(binDir(), 'ffprobe.exe');
  try {
    const r = spawnSync('where', ['ffprobe'], { windowsHide: true, timeout: 5000, encoding: 'utf8' });
    const p = (r.stdout || '').split(/\r?\n/).find(l => l.trim().toLowerCase().endsWith('ffprobe.exe'));
    if (p) return p.trim();
  } catch (e) {}
  return null;
}
/* 读容器的总时长（秒）；取不到就返回 0，调用方一律把它当「未知」。
 *
 * 【为什么抽出来】视频转码、视频压缩、视频截取回读、音频淡出共四处
 * 各写过一遍同样的 8 行：findFfprobe → runCmd(-show_entries format=duration)
 * → parseFloat(...duration)。四处里只要有一处改探测参数（超时、字段名、
 * JSON 兜底），另外三处就悄悄分叉了 —— 而分叉不会报错，只会让某个工具
 * 的「实际时长」突然变成 0。 */
async function probeDurationSec(input) {
  try {
    const ffprobe = findFfprobe();
    if (!ffprobe) return 0;
    const r = await runCmd(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', input], { timeout: 15000 });
    return parseFloat((JSON.parse(r.stdout).format || {}).duration) || 0;
  } catch (err) {
    return 0;
  }
}

handle(CH.FFMPEG.STATUS, async () => {
  const ffmpeg = findFfmpeg(), ffprobe = findFfprobe();
  let version = null;
  if (ffmpeg) {
    try { version = ((await runCmd(ffmpeg, ['-version'], { timeout: 8000 })).stdout || '').split(/\r?\n/)[0]; } catch (e) {}
  }
  return { ffmpeg, ffprobe, binDir: binDir(), version };
});

/* ============ 硬件编码能力探测 ============
 * 设置页用它显示「你的机器能用什么」，转码页用它显示「这次会走哪个编码器」。
 * 结果是真实跑出来的，不是读显卡型号猜的 —— 见 lib/hw-encode.js 顶部说明。 */
handle(CH.FFMPEG.HW_PROBE, async () => {
  const ffmpeg = findFfmpeg();
  /* 【没有 ffmpeg 时不要报错】
   * 「FFmpeg 环境」页在没装 ffmpeg 时也要能正常打开，设置页同理。
   * 返回 available:false + 一句原因，界面按「未安装」展示即可。 */
  if (!ffmpeg) return { available: false, family: null, name: null, encoders: {}, probed: [], reason: 'NO_FFMPEG' };
  const probe = await getHwProbe();
  let enabled = false;
  try { enabled = (await storeGet('settings.hwAccel', false)) === true; } catch (e) {}
  return { ...probe, enabled, ffmpeg };
});
handle(CH.FFMPEG.PICK, async (e) => {
  /* ctx.win 是 getter，每次读都是当前主窗（见上方解构处的说明） */
  const picked = await dialog.showOpenDialog(ctx.win || null, {
    title: '选择 ffmpeg.exe（可多选，同时选上 ffprobe.exe）',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: '可执行文件', extensions: ['exe'] }]
  });
  if (picked.canceled || !picked.filePaths.length) return { picked: [] };
  await fsp.mkdir(binDir(), { recursive: true });
  const copied = [];
  for (const src of picked.filePaths) {
    const name = path.basename(src).toLowerCase();
    if (name === 'ffmpeg.exe' || name === 'ffprobe.exe') {
      /* 同上面 gz 分支：先临时名再改名，避免复制中断留下半截 exe */
      const dest = path.join(binDir(), name);
      const tmp = tempNames.writeTmp(dest, 'ffpick' + process.pid + '-' + Date.now());
      try {
        await fsp.copyFile(src, tmp);
        await fsp.rename(tmp, dest);
      } catch (err) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw err;
      }
      copied.push(name);
    }
  }
  if (!copied.includes('ffmpeg.exe')) {
    /* 用户可能把 ffmpeg 存成了别的名字（如 ffmpeg-6.1.exe）。
     * 【判据必须是「输出里真的有 ffmpeg version」，不能只看进程能不能跑】
     * 原实现是 `await runCmd(first, ['-version'])` —— runCmd 默认对非零退出码
     * 不抛异常，而且任何程序响应 -version 都能"成功"，于是用户在同一个对话框里
     * 先选了 ffprobe.exe（或随便一个会打印版本号的 exe）且没有任何一项 basename
     * 恰好是 ffmpeg.exe 时，那个文件会被复制成 bin/ffmpeg.exe，
     * **覆盖掉原本可用的 ffmpeg**。之后所有转码全部失败，且用户不知道是这一步造成的。
     * 现在：① 要求退出码为 0；② 要求 stdout/stderr 里出现 'ffmpeg version'；
     * ③ 已经在 bin 里有可用 ffmpeg 时不覆盖，只提示。 */
    const first = picked.filePaths[0];
    try {
      const r = await runCmd(first, ['-version'], { timeout: 8000, throwOnNonZero: true });
      const ver = String(r.stdout || '') + String(r.stderr || '');
      if (!/ffmpeg version/i.test(ver)) throw new Error('输出里没有 ffmpeg version，不是 ffmpeg');
      const dest = path.join(binDir(), 'ffmpeg.exe');
      if (fs.existsSync(dest)) {
        const old = await runCmd(dest, ['-version'], { timeout: 8000 }).catch(() => null);
        if (old && /ffmpeg version/i.test(String(old.stdout || ''))) {
          // 已有可用的 ffmpeg，不覆盖：静默替换是破坏性的，且用户没要求
          return { picked: copied, binDir: binDir(), skipped: '已有可用的 ffmpeg，未覆盖' };
        }
      }
      const tmp2 = tempNames.writeTmp(dest, 'ffpick2-' + process.pid + '-' + Date.now());
      try {
        await fsp.copyFile(first, tmp2);
        await fsp.rename(tmp2, dest);
      } catch (e) {
        await fsp.rm(tmp2, { force: true }).catch(() => {});
        throw e;
      }
      copied.push('ffmpeg.exe');    } catch (err) { /* 不是 ffmpeg：保持原状，不复制 */ }
  }
  return { picked: copied, binDir: binDir() };
});
/* 下载源固定版本并带实测 SHA-256：下载后先校验摘要，匹配才允许解压执行（升级时同步 URL 与 sha256）。 */
const FFMPEG_SOURCES = {
  npmmirror: { name: 'npmmirror 国内镜像（推荐，约 59MB，含 ffprobe）', type: 'gz-pair', items: [
    { url: 'https://registry.npmmirror.com/-/binary/ffmpeg-static/b6.1.1/ffmpeg-win32-x64.gz', exe: 'ffmpeg.exe', sha256: '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77' },
    { url: 'https://registry.npmmirror.com/-/binary/ffmpeg-static/b6.1.1/ffprobe-win32-x64.gz', exe: 'ffprobe.exe', sha256: 'f309e6223ad89d2fe54bccd420a7709b66fd27540674e92309578ed491a43c8d' } ] },
  gyan: { name: 'gyan.dev 官方 9.0.2 整合包（约 109MB，含 ffprobe）', type: 'zip',
    url: 'https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.0.2-essentials_build.zip', sha256: '60f467265b1e312373dbcd92200c2618a74850f98d3d078e94296bb3fa2047ba' },
  btbn: { name: 'BtbN 固定构建（约 196MB，含 ffprobe）', type: 'zip',
    url: 'https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-12-17-12-44/ffmpeg-N-130109-g56e11dfd4e-win64-gpl.zip', sha256: 'd2dc94a644b9f9fbaa443c6eae7672af47ed34c7dfd4d2ec5f1889d83c7a614b' },
};
handle(CH.FFMPEG.DOWNLOAD, async (e, sourceId, requestId) => {
  const src = FFMPEG_SOURCES[sourceId] || FFMPEG_SOURCES.npmmirror;
  /* 【允许渲染层预先指定 id】下载按钮点击时就生成 job id，用户在上传/下载
   * 真正开始前的空窗里切页，cleanup 也能按这个 id KILL。只接受纯数字，
   * 保持 dl<数字> 的 JobPrefix 约定；非法/缺省时退回主进程序列。 */
  const reqId = String(requestId || '');
  let id = /^\d{1,18}$/.test(reqId) ? 'dl' + reqId : 'dl' + (ctx.nextJobSeq());
  /* 【id 必须查重，否则会覆盖正在跑的任务】
   * 渲染层的 reqId = Date.now(13) + 2 位序号 + 2 位随机，两个窗口同毫秒点击时
   * 只有随机数不同（1/100 撞）。而下面 jobs.set 是**覆盖**语义：
   * 后到的会顶掉先到那条的 cancel 回调 —— 先到那个就再也杀不掉，
   * 两个下载并行往同一个安装目录写。R31-6 加的 claimId 只解决"订阅认领谁"，
   * 没解决"两个任务共用一个 id"。
   * 这里撞了就换一个主进程序列 id：仍以 dl 开头（JobPrefix 不变），
   * 但保证不与已存在的任务重号。 */
  if (jobs.has(id)) {
    let n = 0;
    do {
      n++;
      id = 'dl' + reqId + '.' + n;
    } while (jobs.has(id) && n < 1000);
    if (jobs.has(id)) id = 'dl' + (ctx.nextJobSeq());
  }
  const ctrl = new AbortController();
  /* 【先同步校验/创建安装目录，再登记任务】既保证非法目录不会留下幽灵
   * 任务，又让 jobs.set 之后没有 await 空窗：cleanup 的 job:kill 一定能
   * 找到刚点下下载的任务。 */
  const bin = assertOutDir(binDir(), '安装目录');
  fs.mkdirSync(bin, { recursive: true });
  jobs.set(id, { cancel: () => ctrl.abort() });
  setLatestCancelable(() => ctrl.abort());
  try {
    if (src.type === 'gz-pair') {
      const files = src.items || [];
      let idx = 0;
      for (const item of files) {
        idx++;
        const exeName = item.exe;
        const gzName = String(item.url || '').split('/').pop();
        /* 临时名必须带 job id/随机串：两个窗口同时点下载时，固定
         * %TEMP%/hehe-ffmpeg-win32-x64.gz 会互相覆盖，线程 A 还没 gunzip
         * 完，线程 B 已把文件截断成自己的半成品。 */
        const tmp = tempNames.tempPathFor(path.join(tempDir(), gzName), 'ffdl' + id);
        const emitLabel = () => send('job:stream', { id, data: JSON.stringify({ stage: 'label', label: `文件 ${idx}/2：${exeName}` }) });
        emitLabel();
        await downloadToFile(item.url, tmp, id, ctrl, `文件 ${idx}/2：${exeName}`);
        send('job:stream', { id, data: JSON.stringify({ stage: 'verify', label: `校验 ${exeName} 完整性` }) });
        /* 【解压失败的临时 gz 必须清掉】
         * 原来 gunzip 抛错（下载被截断 / 镜像给了 HTML 错误页）时直接
         * 冒到 handler 的 catch，而 fs.rmSync(tmp) 写在成功路径末尾 ——
         * 几十 MB 的 .gz 永远留在 %TEMP%。现在用 try/finally 收口。 */
        try {
          await verifyDownloadedSha256(tmp, item.sha256, exeName);
          send('job:stream', { id, data: JSON.stringify({ stage: 'extract', label: `解压 ${exeName}` }) });
          /* 同步读写 30MB gz（解出 ~80MB）会冻住主进程几百毫秒：改异步读 + 线程池解压 + 异步写 */
          const gz = await fsp.readFile(tmp);
          const MAX_EXE_BYTES = 300 * 1024 * 1024;
          const out = await new Promise((res, rej) => zlib.gunzip(gz, { maxOutputLength: MAX_EXE_BYTES }, (e, d) => (e ? rej(e) : res(d))));
          if (!out || out.length < 64 || out[0] !== 0x4d || out[1] !== 0x5a) {
            throw new Error(exeName + ' 解压结果不是有效的 Windows 可执行文件，已拒绝写入');
          }
          /* 先写同目录临时名再改名：半截 exe 会被 findFfmpeg 认成可用；rename 只动元数据，保持同步 */
          const dest = path.join(binDir(), exeName);
          const wtmp = tempNames.writeTmp(dest, 'ffdl' + process.pid + '-' + Date.now());
          try {
            await fsp.writeFile(wtmp, out);
            fs.renameSync(wtmp, dest);
          } catch (e) {
            try { fs.rmSync(wtmp, { force: true }); } catch (e2) {}
            throw e;
          }
        } finally { fs.rmSync(tmp, { force: true }); }
      }
      const ffmpeg = findFfmpeg();
      send('job:stream', { id, data: JSON.stringify({ stage: 'done' }) });
      return { ok: true, ffmpeg, ffprobe: findFfprobe(), found: 2 };
    }
    // zip 整合包
    /* 同样不能固定：两个并发安装会写同一个 zip，AdmZip 读到半个文件。 */
    const zipPath = tempNames.tempPathFor(path.join(tempDir(), 'ffmpeg-pack.zip'), 'ffdl' + id);
    try {
      await downloadToFile(src.url, zipPath, id, ctrl, '整合包');
      send('job:stream', { id, data: JSON.stringify({ stage: 'verify', label: '校验安装包完整性' }) });
      await verifyDownloadedSha256(zipPath, src.sha256, 'FFmpeg 安装包');
      send('job:stream', { id, data: JSON.stringify({ stage: 'extract' }) });
      const zip = new AdmZip(zipPath);
      const targets = collectZipTargets(zip.getEntries());
      for (const entry of targets) zip.extractEntryTo(entry, binDir(), false, true);
      if (!targets.length) throw new Error('压缩包中未找到 ffmpeg.exe / ffprobe.exe');
      const ffmpeg = findFfmpeg();
      send('job:stream', { id, data: JSON.stringify({ stage: 'done' }) });
      return { ok: true, ffmpeg, ffprobe: findFfprobe(), found: targets.length };
    } finally { await fsp.rm(zipPath, { force: true }).catch(() => {}); }
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('下载已取消');
    throw err;
  } finally { jobs.delete(id); }
});
handle(CH.FFMPEG.REMOVE, async () => {
  await fsp.rm(binDir(), { recursive: true, force: true });
  storeSet('settings.ffmpegPath', undefined);
  storeSet('settings.ffprobePath', undefined);
  return true;
});
handle(CH.FFMPEG.PROBE, async (e, p) => {
  const ffprobe = findFfprobe();
  if (!ffprobe) throw new Error('未找到 ffprobe，请先在「FFmpeg 环境」中安装');
  const r = await runCmd(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', p], { timeout: 30000 });
  /* 【解析失败要给能看懂的原因】原来直接 JSON.parse(r.stdout)：用户选到损坏的
   * 文件、或根本不是音视频（ffprobe 什么都不输出）时，界面上弹的是
   * 「Unexpected end of JSON input」——纯技术串，看不出是文件的问题。 */
  try {
    return JSON.parse(r.stdout);
  } catch (err) {
    const why = String((r && r.stderr) || '').trim().split(/\r?\n/).pop() || 'ffprobe 没有输出任何元信息';
    throw new Error('无法解析该文件的音视频信息（文件可能已损坏或不是音视频）：' + why);
  }
});

/* ================= IPC: 目标体积压缩（音视频） =================
 * 借鉴 YourCatFileAssistant 的核心设计：不是"压一次看运气"，而是
 * 最多 8 轮候选输出，每轮按实际结果调整码率，达标才提交。
 * 关键约束（与对方一致）：
 *   - 绝不截断时长、绝不删音轨来凑体积
 *   - 每轮输出先写到任务专属临时文件，体积检查通过后才改名
 *   - 源文件本来就达标时直接另存并标注「已符合上限」
 *   - 进度最多 99%，提交成功才 100%
 */
handle(CH.TARGET.COMPRESS_AV, async (e, { items, outDir, targetBytes, mode, ratio }) => {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
  const ffprobe = findFfprobe();
  const id = 'tgt' + (ctx.nextJobSeq());
  const state = { cancel: false, proc: null };
  const killProc = () => killFfmpegTree(state.proc);
  /* 输出目录校验/创建必须先于 jobs.set：非法 or 受保护目录会在
   * assertOutDir/mkdir 处抛错，若 job 已登记，取消列表里会留下一个
   * 永远无法结束的幽灵任务（后续“取消全部”也会拿到它）。 */
  assertOutDir(outDir);
  await fsp.mkdir(outDir, { recursive: true });
  jobs.set(id, { cancel: () => { state.cancel = true; killProc(); } });
  setLatestCancelable(() => { state.cancel = true; killProc(); });
  /* 句柄一登记就把 id 告诉渲染层：后续探测/编码可能要等几百毫秒到数秒，
   * 这段窗口里用户点「取消」若还不知道 id 就只能改界面、杀不掉主进程 ffmpeg。 */
  send('job:stream', { id, data: JSON.stringify({ stage: 'accepted' }) });
  const results = [];

  /* 读时长与音轨信息。时长拿不到就无法按体积反推码率，直接给出可读失败。 */
  async function probeMedia(p) {
    if (!ffprobe) return { duration: 0, hasAudio: false, width: 0, height: 0 };
    try {
      const r = await runCmd(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', p], { timeout: 30000 });
      const j = JSON.parse(r.stdout);
      const v = (j.streams || []).find(s => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
      const a = (j.streams || []).find(s => s.codec_type === 'audio');
      return {
        duration: parseFloat((j.format || {}).duration) || (v && parseFloat(v.duration)) || 0,
        hasAudio: !!a,
        width: v ? v.width : 0,
        height: v ? v.height : 0
      };
    } catch (err) { return { duration: 0, hasAudio: false, width: 0, height: 0 }; }
  }

  try {
    for (let i = 0; i < items.length; i++) {
      if (state.cancel) break;
      const input = items[i];
      /* 【单个文件读不到不能中断整批】
       * 批量压缩时用户很可能在资源管理器里删/改队列里的文件。原实现直接
       * `await fsp.stat(input)`，ENOENT 一路冒到外层 finally —— 整批中断，
       * 而函数是「抛异常」而不是「返回 results」，前面已经压好的若干条记录
       * 随返回值一起消失，用户既拿不到成果清单，也不知道哪几个已完成。
       * 这里降级成「这一条失败，记下来，继续下一个」。 */
      let srcSize = 0;
      try {
        srcSize = (await fsp.stat(input)).size;
      } catch (err) {
        results.push({ input, out: null, ok: false, srcSize: 0, target: 0, err: '无法读取源文件：' + fmtErr(err) });
        send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(String(input || '')), pct: 100, done: true, ok: false, error: '无法读取源文件' }) });
        continue;
      }
      const want = mode === 'ratio'
        ? targetSize.tierTargetBytes(srcSize, ratio)
        : Math.floor(targetBytes);
      const base = path.basename(input).replace(/\.[^.]+$/, '');

      send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), stage: 'probe', pct: 1 }) });

      /* 源文件本来就达标：直接另存一份，标「已符合上限」。
         这是对方明确处理的场景 —— 用户的文件本来就够小，不该被重编码白白降低画质。 */
      if (srcSize <= want) {
        /* 【单条提交失败不能毁掉整批】uniqueTarget / copyFile 会因目标被占用、
         * 磁盘已满或目录权限不足抛错。原写法让它一路冒到外层 finally：整批
         * 中断，而且已经压好的若干条 results 随异常一起消失 —— 用户既拿不到
         * 成果清单，也不知道哪几个已完成（与上面 stat 那段是同一类问题）。
         * 降级成"这一条失败，继续下一个"。 */
        try {
          const dst = await uniqueTarget(outDir, base + path.extname(input));
          await fsp.copyFile(input, dst);
          results.push({ input, out: dst, ok: true, srcSize, outSize: srcSize, target: want, alreadyFits: true, rounds: 0 });
          send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok: true, alreadyFits: true }) });
        } catch (err) {
          results.push({ input, out: null, ok: false, srcSize, target: want, err: '保存失败：' + fmtErr(err) });
          send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok: false }) });
        }
        continue;
      }

      const media = await probeMedia(input);
      if (!(media.duration > 0)) {
        results.push({ input, out: null, ok: false, srcSize, target: want, err: '无法获取媒体时长，无法按体积反推码率' });
        send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok: false }) });
        continue;
      }

      const tmpDir = tempNames.tgtTmpDir({ tempDir: tempDir() });
      await fsp.mkdir(tmpDir, { recursive: true });
      let finalOut = null;
      let lastErr = '';
      let usedRounds = 0;
      /* 两遍法的 stats 文件：**每个输入文件只分析一次**，8 轮逼近全部复用。
       * passlog 记录的是帧复杂度，与 -b:v 目标值无关，换码率无需重新分析。
       * 路径统一成正斜杠：ffmpeg 在 Windows 上对 -passlogfile 的反斜杠转义处理
       * 不一致，曾出现 stats 写到奇怪位置、pass 2 读不到而静默降级。 */
      const passlogFile = path.join(tmpDir, 'x264pass').replace(/\\/g, '/');
      let pass1Done = false;

      try {
        /* ---- 两遍法：分析趟只做一次，8 轮逼近全部复用同一份 stats ----
         * 单遍 ABR 实际输出常偏离目标 10%~30%；两遍法按帧复杂度精确分配码率，
         * 实测把「3.09MB → 15% 目标」从 5 轮降到 2 轮。
         * 分析失败（老版本 ffmpeg、异常退出）时自动回退单遍，不影响功能。 */
        const progressOf = (round, inRound) => Math.min(99, ((i + (round + inRound) / targetSize.MAX_ROUNDS) / items.length) * 100);
        const runFfmpeg = (args, round) => new Promise((resolve) => {
          const proc = spawn(ffmpeg, args, { windowsHide: true });
          state.proc = proc;
          let buf = '', errOut = '';
          proc.stdout.on('data', (d) => {
            buf += String(d);
            const lines = buf.split('\n'); buf = lines.pop() || '';
            for (const line of lines) {
              const m = line.match(/out_time_us=(\d+)/);
              if (m && media.duration > 0) {
                const inRound = Math.min(1, parseInt(m[1]) / 1e6 / media.duration);
                send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: progressOf(round, inRound), round: round + 1 }) });
              }
            }
          });
          proc.stderr.on('data', (d) => { errOut += String(d); if (errOut.length > 20000) errOut = errOut.slice(-8000); });
          proc.on('exit', (code) => resolve({ code, errOut }));
          proc.on('error', (err) => resolve({ code: -1, errOut: err.message }));
        });

        const plan0 = targetSize.planBitrates({
          targetBytes: want, durationSec: media.duration,
          hasAudio: media.hasAudio, round: 0
        });
        if (plan0.ok) {
          send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), stage: 'analyze', pct: 0 }) });
          const p1 = await runFfmpeg(targetSize.buildPass1Args({
            input, videoKbps: plan0.videoKbps, passlogFile
          }), 0);
          if (p1.code === 0 && fs.existsSync(passlogFile + '-0.log')) pass1Done = true;
        }
        if (state.cancel) lastErr = '已取消';

        for (let round = 0; round < targetSize.MAX_ROUNDS; round++) {
          usedRounds = round + 1;
          if (state.cancel) break;

          const plan = targetSize.planBitrates({
            targetBytes: want, durationSec: media.duration,
            hasAudio: media.hasAudio, round
          });
          if (!plan.ok) { lastErr = plan.reason; break; }

          const cand = path.join(tmpDir, `r${round}.mp4`);
          // 两遍法：读 pass 1 的 stats 精确分配码率；分析没成功就退回单遍
          const args = pass1Done
            ? targetSize.buildPass2Args({
                input, output: cand, videoKbps: plan.videoKbps,
                audioKbps: plan.audioKbps, hasAudio: media.hasAudio, passlogFile
              })
            : targetSize.buildSinglePassArgs({
                input, output: cand, videoKbps: plan.videoKbps,
                audioKbps: plan.audioKbps, hasAudio: media.hasAudio
              });

          const r = await runFfmpeg(args, round);

          if (state.cancel) { lastErr = '已取消'; break; }
          if (r.code !== 0) {
            lastErr = r.errOut.split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' ') || ('退出码 ' + r.code);
            break;
          }
          let outBytes = 0;
          try { outBytes = (await fsp.stat(cand)).size; } catch (err) {}
          const verdict = targetSize.evaluateRound({ outBytes, targetBytes: want, round });
          if (verdict.ok) { finalOut = { file: cand, size: outBytes }; break; }
          if (verdict.done) { lastErr = verdict.reason; break; }
          try { await fsp.unlink(cand); } catch (err) {} // 未达标候选立刻删掉，省磁盘
        }

        if (finalOut) {
          /* 校验通过才提交：改成最终名（同名自动编号，不覆盖已有文件）。
           * 【跨卷必须退回「复制 + 删除」】临时目录在 %TEMP%（通常 C:），
           * 而输出目录完全可能被用户选到 D:/E:。Windows 上 rename 跨卷
           * 抛 EXDEV —— 八轮编码全部达标、成果就在 finalOut，却在最后一步
           * 失败，异常冒泡让 results 里连一条记录都没有，而 finally 还会把
           * tmpDir 整个删掉（成果一起没了）。项目在 7z 解压那边已经为同一个
           * EXDEV 坑写过注释，这里是同一类问题。
           * 【提交本身也要能降级】moveFile 仍可能失败（目标被占用、磁盘满、
           * 权限不足）。失败时同样只记这一条，别让一条失败抹掉整批结果。 */
          try {
            const dst = await uniqueTarget(outDir, base + '.mp4');
            await moveFile(finalOut.file, dst);
            results.push({ input, out: dst, ok: true, srcSize, outSize: finalOut.size, target: want, rounds: usedRounds });
            send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok: true }) });
          } catch (commitErr) {
            results.push({ input, out: null, ok: false, srcSize, target: want, rounds: usedRounds, err: '保存失败：' + fmtErr(commitErr) });
            send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok: false }) });
          }
        } else {
          results.push({ input, out: null, ok: false, srcSize, target: want, rounds: usedRounds, canceled: state.cancel && lastErr === '已取消', err: lastErr || '未能压到目标体积' });
          send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok: false, canceled: state.cancel && lastErr === '已取消' }) });
        }
      } finally {
        // 只清理自己的临时目录；已提交的最终文件不在其中
        try { await fsp.rm(tmpDir, { recursive: true, force: true }); } catch (err) {}
      }
    }
  } finally { jobs.delete(id); }
  return { id, results, canceled: state.cancel };
});

/* 图片的目标体积压缩：按质量与尺寸双维度多轮逼近。
 * 与音视频不同，图片编码在渲染进程用 canvas 完成（已有链路），
 * 主进程只负责规划每轮参数与判定体积，实际重编码由渲染层完成。 */
handle(CH.TARGET.PLAN_IMAGE, (e, { round }) => {
  const q = targetSize.planImageQuality(round);
  return { quality: q.quality, scale: q.scale, round, maxRounds: targetSize.MAX_ROUNDS };
});
handle(CH.TARGET.EVAL_IMAGE, (e, { outBytes, targetBytes, round }) => {
  return targetSize.evaluateRound({ outBytes, targetBytes, round });
});

handle(CH.FFMPEG.CONVERT, async (e, { items, outDir, opts }) => {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
  if (!Array.isArray(items) || !items.length) throw new Error('请选择要转换的文件');
  if (!opts || typeof opts !== 'object') throw new Error('转换参数无效');
  /* ss/to/fps/gifWidth 会进入 argv 或滤镜串。这里统一归一：
   *  - ss/to 必须有限非负（避免 NaN 时长）；
   *  - fps 是 0–120 的有限数（gif 分支会拼进 fps=... 滤镜）；
   *  - gifWidth 限制在 16–8192，防止 `480,scale=...` 注入额外滤镜。 */
  const ssRaw = parseTimeSpec(opts.ss, '开始时间');
  const toRaw = parseTimeSpec(opts.to, '时长');
  const fpsRaw = (opts.fps == null || String(opts.fps).trim() === '') ? 0 : Number(opts.fps);
  if (!Number.isFinite(fpsRaw) || fpsRaw < 0 || fpsRaw > 120) throw new Error('帧率必须在 0–120 之间');
  const gifWidthRaw = (opts.gifWidth == null || String(opts.gifWidth).trim() === '') ? 480 : Number(opts.gifWidth);
  if (!Number.isFinite(gifWidthRaw) || gifWidthRaw < 16 || gifWidthRaw > 8192) throw new Error('GIF 宽度必须是 16–8192 之间的数字');
  opts = Object.assign({}, opts, { ss: ssRaw, to: toRaw, fps: Math.round(fpsRaw), gifWidth: Math.round(gifWidthRaw) });
  const id = 'avc' + (ctx.nextJobSeq());
  const state = { cancel: false, proc: null };
  const extMap = { mp4: 'mp4', webm: 'webm', mkv: 'mkv', mp3: 'mp3', wav: 'wav', flac: 'flac', gif: 'gif', m4a: 'm4a' };
  assertOutDir(outDir);
  await fsp.mkdir(outDir, { recursive: true });
  jobs.set(id, { cancel: () => { state.cancel = true; killFfmpegTree(state.proc); } });
  setLatestCancelable(() => { state.cancel = true; killFfmpegTree(state.proc); });
  /* 后续 probe/编码器探测期间就能让界面拿到 id 并真正取消，见目标体积压缩处说明。 */
  send('job:stream', { id, data: JSON.stringify({ stage: 'accepted' }) });
  const results = [];
  try {
    for (let i = 0; i < items.length; i++) {
      if (state.cancel) break;
      const input = items[i];
      const base = path.basename(input).replace(/\.[^.]+$/, '');
      const ext = extMap[opts.format] || 'mp4';
      let out = path.join(outDir, `${base}.${ext}`);
      for (let k = 1; await pathExists(out); k++) out = path.join(outDir, `${base}(${k}).${ext}`);
      const dur = await probeDurationSec(input);
      const args = ['-hide_banner', '-y', '-nostats'];
      if (opts.ss) args.push('-ss', String(opts.ss));
      args.push('-i', input);
      if (opts.to) args.push('-t', String(opts.to));
      /* 【纯音频容器必须先算出来，不能只列 mp3/m4a】
       * 下面 3180 行用 isAudioOut 判断「不加 -c:v」，包含 wav/flac；
       * 而这一行的 -vn 列表只有 mp3/m4a/mute —— 于是选 WAV/FLAC 且没勾静音时，
       * 既不 -vn（视频流还在）也不 -c:v（没有视频编码器），ffmpeg 试图把
       * 源视频流塞进 wav 容器 → 直接失败；失败分支还会 rm(out) 删掉半成品，
       * 用户只看到「转换失败」，看不到真正原因。
       * 统一用同一个判据，避免两份列表各写各的。 */
      const isAudioOut = ['mp3', 'm4a', 'wav', 'flac'].includes(opts.format);
      if (isAudioOut) args.push('-vn');
      if (opts.mute && !isAudioOut) { args.push('-an'); }
      else {
        // 音频编码按容器选择：wav→PCM、flac→无损 flac（aac 进这两个容器会被拒绝/非标）
        const ac = opts.acodec || (opts.format === 'webm' ? 'libopus' : opts.format === 'mp3' ? 'libmp3lame' : opts.format === 'wav' ? 'pcm_s16le' : opts.format === 'flac' ? 'flac' : 'aac');
        args.push('-c:a', ac);
        if (ac === 'aac') args.push('-b:a', '160k');
        if (ac === 'libmp3lame') args.push('-q:a', '2');
        if (ac === 'libopus') args.push('-b:a', '128k');
      }
      /* 【enc 要在循环内取，因为每个文件的编码族可能不同吗？不会——
       * opts.vcodec 对整批相同。但 videoEncodeArgs 是 async（要读设置 + 探测缓存），
       * 放在循环内只是 await 同一个已 resolve 的 promise，开销可忽略；
       * 好处是不必把 enc 变量提到循环外，避免"忘了在批次开头初始化"这类错。 */
      let enc = null;
      if (!isAudioOut) {
        if (opts.vcodec === 'copy') args.push('-c:v', 'copy');
        else if (opts.format === 'webm') { args.push('-c:v', 'libvpx-vp9', '-crf', String(crfOrDefault(opts.crf, 34)), '-b:v', '0', '-row-mt', '1'); }
        else if (opts.format === 'gif') { args.push('-an', '-vf', `fps=${opts.fps || 12},scale=${opts.gifWidth}:-2:flags=lanczos`); }
        else {
          enc = await videoEncodeArgs({ vcodec: opts.vcodec, crf: opts.crf, preset: 'veryfast' });
          args.push(...enc.args);
          /* 【与视频压制的 scale 同一套语义：装进 N×N 方框，不放大】
           * 这里原先是 `scale=${opts.scale}:-2` —— 竖屏源会被拉宽、奇数源
           * 会因宽高非偶数在 yuv420p 下编码失败。统一改成方框 + decrease +
           * 强制偶数。详见下方 press 分支的注释。 */
          if (opts.scale) {
            const t = Number(opts.scale);
            if (Number.isFinite(t) && t > 0) {
              args.push('-vf', `scale=w='min(${t},iw)':h='min(${t},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`);
            }
          }
          if (opts.fps) args.push('-r', String(opts.fps));
          if (opts.format === 'mp4') args.push('-movflags', '+faststart');
        }
      }
      args.push('-progress', 'pipe:1', out);
      /* 【probe 也要能被打断】每轮只在开头判一次 state.cancel，而 ffprobe
       * 最多要 15 秒。取消恰好落在这段里时，返回后不再复查，这一整个文件
       * 仍会被完整编码（几十秒 CPU），直到末尾才 rm 掉产物 ——
       * 用户点了「取消」看着进度条继续跑，会以为按钮没生效。 */
      if (state.cancel) break;
      /* 【把实际用的编码器报给界面】
       * 用户开了硬件加速却没看到速度变化时，这一行是唯一能自证的地方：
       * 是他没开开关、还是本机没有可用硬件、还是这批文件走的是 copy/gif。 */
      send('job:stream', { id, data: JSON.stringify({
        i, name: path.basename(input), stage: 'start',
        encoder: enc ? enc.encoder : (opts.vcodec === 'copy' ? 'copy' : null),
        hw: enc ? enc.hw : false,
      }) });
      const r = await new Promise((resolve) => {
        const proc = spawn(ffmpeg, args, { windowsHide: true });
        state.proc = proc;
        let lastPct = 0, errOut = '', progBuf = '';
        proc.stdout.on('data', (d) => {
          progBuf += String(d);
          const lines = progBuf.split('\n');
          progBuf = lines.pop() || ''; // 保留末行未完结部分，数字跨块分裂时不丢进度
          for (const line of lines) {
            const m = line.match(/out_time_us=(\d+)/);
            if (m && dur > 0) {
              lastPct = Math.min(99, parseInt(m[1]) / 1e6 / dur * 100);
              send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: lastPct }) });
            }
          }
        });
        proc.stderr.on('data', (d) => { errOut += String(d); if (errOut.length > 20000) errOut = errOut.slice(-8000); });
        proc.on('exit', (code) => resolve({ code, errOut }));
        proc.on('error', (err) => resolve({ code: -1, errOut: err.message }));
      });
      if (state.cancel) { try { await fsp.rm(out, { force: true }); } catch (err) {} results.push({ input, out: null, ok: false, err: '已取消' }); break; }
      const ok = r.code === 0 && await pathExists(out);
      if (!ok) { try { await fsp.rm(out, { force: true }); } catch (err) {} } // 清理半成品
      results.push({ input, out: ok ? out : null, ok, err: ok ? '' : (r.errOut.split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' ') || ('退出码 ' + r.code)) });
      send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok }) });
    }
  } finally { jobs.delete(id); }
  return { id, results, canceled: state.cancel };
});

/* 视频压制：重编码瘦身（预设/CRF/编码速度/分辨率/音频码率/去元数据） */
handle(CH.FFMPEG.PRESS, async (e, { items, outDir, opts }) => {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
  if (!Array.isArray(items) || !items.length) throw new Error('请选择要压制的文件');
  if (!opts || typeof opts !== 'object') throw new Error('压制参数无效');
  const fpsRaw = (opts.fps == null || String(opts.fps).trim() === '') ? 0 : Number(opts.fps);
  if (!Number.isFinite(fpsRaw) || fpsRaw < 0 || fpsRaw > 120) throw new Error('帧率必须在 0–120 之间');
  opts = Object.assign({}, opts, { fps: Math.round(fpsRaw) });
  const id = 'prs' + (ctx.nextJobSeq());
  const state = { cancel: false, proc: null };
  const killProc = () => killFfmpegTree(state.proc);
  assertOutDir(outDir);
  await fsp.mkdir(outDir, { recursive: true });
  jobs.set(id, { cancel: () => { state.cancel = true; killProc(); } });
  setLatestCancelable(() => { state.cancel = true; killProc(); });
  /* 尽早广播 id，确保压制开始前的探测窗口也能被取消。 */ send('job:stream', { id, data: JSON.stringify({ stage: 'accepted' }) });
  const results = [];
  try {
    for (let i = 0; i < items.length; i++) {
      if (state.cancel) break;
      const input = items[i];
      const base = path.basename(input).replace(/\.[^.]+$/, '');
      let out = path.join(outDir, `${base}_pressed.mp4`);
      for (let k = 1; await pathExists(out); k++) out = path.join(outDir, `${base}_pressed(${k}).mp4`);
      const dur = await probeDurationSec(input);
      /* 【CPU / 硬件两条路径由 videoEncodeArgs 统一决定】
       * 这里原来写死 `libx264|libx265 + -crf + -preset`。改走统一入口后
       * 硬件模式的参数（-cq/-global_quality 等）由 lib/hw-encode.js 产出，
       * 且 crf 会被换算成等体积的 cq（不是照抄数值，见该文件顶部实测表）。 */
      const pressEnc = await videoEncodeArgs({ vcodec: opts.vcodec, crf: opts.crf, preset: opts.preset || 'veryfast' });
      /* 【参数拆成两段：视频编码部分单独拎出来】
       * 因为硬件失败回退 CPU 时只该替换这一段（-c:v …），
       * 音频/缩放/元数据那些参数要原样保留。整条重建容易漏项。 */
      const buildArgs = (videoArgs) => {
        const a = ['-hide_banner', '-y', '-nostats', '-i', input,
          ...videoArgs,
          '-pix_fmt', 'yuv420p'];
        if (opts.vcodec === 'libx265') a.push('-tag:v', 'hvc1');
      /* 【「限 N p」= 只缩小不放大，且必须装进 N×N 的方框】
       * 要求（用户明确给出的验收尺寸）：
       *   1080×1920 + 1920 → 1080×1920   （竖屏原样，不拉宽）
       *   720×1280  + 1280 → 720×1280    （竖屏原样）
       *   3840×2160 + 1920 → 1920×1080   （等比缩到框内）
       *   1280×720  + 1920 → 1280×720    （小源不放大）
       *   1919×1080 + 1920 → 偶数尺寸且编码成功（奇数宽在 yuv420p 下会失败）
       *
       * 【为什么不是 scale='min(N,max(iw,ih))':-2】
       * 那个写法把「长边的上限」当成缩放后的长边，竖屏 1080×1920 限 1920 时
       * 长边就是 1920，于是判定"不用缩"，可 `-2` 让**宽度**去适配别的：
       * 实测会输出 1920×3414（宽被拉成 1920，高按比例放大）—— 仍在放大。
       *
       * 【正确写法】把 N×N 当成一个方框，让画面等比缩放到**装进这个框**：
       *   w='min(N,iw)':h='min(N,ih)'  —— 宽高各自都不超过 N，也不超过源尺寸；
       *   force_original_aspect_ratio=decrease —— 按比例缩小以完整装进上述框；
       *   force_divisible_by=2 —— 宽高都取偶数（H.264/H.265 + yuv420p 的硬要求）。
       * 三个参数缺一不可：只写 force_divisible_by 而不给 w/h 时它无效；
       * decrease 的方向是"缩小"，所以不会放大；两个 min() 保证了不超源。 */
      if (opts.scale) {
        const target = Number(opts.scale);
        if (Number.isFinite(target) && target > 0) {
          a.push('-vf', `scale=w='min(${target},iw)':h='min(${target},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`);
        }
      }
        if (opts.fps) a.push('-r', String(opts.fps));
        if (opts.stripMeta !== false) a.push('-map_metadata', '-1');
        if (opts.audio === 'mute') a.push('-an');
        else if (opts.audio === 'copy') a.push('-c:a', 'copy');
        else a.push('-c:a', 'aac', '-b:a', opts.audio === '96k' ? '96k' : '128k');
        a.push('-movflags', '+faststart', '-progress', 'pipe:1', out);
        return a;
      };
      const args = buildArgs(pressEnc.args);
      /* 同 CONVERT：probe 期间被取消时不要再开一轮编码（见那边的说明）。 */
      if (state.cancel) break;
      send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), stage: 'start', encoder: pressEnc.encoder, hw: pressEnc.hw }) });
      let lastPct = 0;
      const r = await runEncodeWithFallback({
        args,
        hw: pressEnc.hw,
        out,
        isCancelled: () => state.cancel,
        onProc: (proc) => { state.proc = proc; },
        onLine: (line) => {
          const m = line.match(/out_time_us=(\d+)/);
          if (m && dur > 0) {
            lastPct = Math.min(99, parseInt(m[1]) / 1e6 / dur * 100);
            send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: lastPct }) });
          }
        },
        rebuildCpu: () => {
          const cpuName = opts.vcodec === 'libx265' ? 'libx265' : 'libx264';
          const fallback = ['-c:v', cpuName, '-crf', String(crfOrDefault(opts.crf, 23)), '-preset', String(opts.preset || 'veryfast')];
          return buildArgs(fallback);
        },
        notify: () => send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), notice: 'hw-fallback' }) }),
      });
      if (state.cancel) { try { await fsp.rm(out, { force: true }); } catch (err) {} results.push({ input, out: null, ok: false, err: '已取消' }); break; }
      const ok = r.code === 0 && await pathExists(out);
      if (!ok) { try { await fsp.rm(out, { force: true }); } catch (err) {} } // 清理半成品
      let inSize = 0, outSize = 0;
      try { inSize = (await fsp.stat(input)).size; if (ok) outSize = (await fsp.stat(out)).size; } catch (err) {}
      results.push({
        input, out: ok ? out : null, ok, inSize, outSize,
        encoder: r.fellBack ? (opts.vcodec === 'libx265' ? 'libx265' : 'libx264') : pressEnc.encoder,
        hw: r.usedHw && !r.fellBack,
        fellBack: r.fellBack,
        err: ok ? '' : (r.errOut.split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' ') || ('退出码 ' + r.code)),
      });
      send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok }) });
    }
  } finally { jobs.delete(id); }
  return { id, results, canceled: state.cancel };
});

/* 视频截帧：单帧或帧序列 */
handle(CH.FFMPEG.FRAMES, async (e, { input, outDir, mode, ss, every, count, width }) => {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
  assertOutDir(outDir);
  /* width/every/count/ss 都会进入 ffmpeg 的 argv 或 -vf 字符串。
   * 旧实现里 `width` 直接拼 `scale=${width}:-2`，传入 `480,scale=...`
   * 就是一条额外的滤镜链；count/every 是 NaN 时则写出负帧数/NaN fps。
   * 统一转成有限数值；非法 width 直接拒绝，其余夹到 UI 的合法区间。 */
  const widthRaw = (width == null || String(width).trim() === '') ? 0 : Number(width);
  if (width != null && String(width).trim() !== '' &&
      (!Number.isFinite(widthRaw) || widthRaw < 16 || widthRaw > 8192)) {
    throw new Error('输出宽度必须是 16–8192 之间的数字');
  }
  const widthNum = Math.round(widthRaw);
  const ssNum = parseTimeSpec(ss, '开始时间');
  const everyRaw = (every == null || String(every).trim() === '') ? 1 : Number(every);
  if (!Number.isFinite(everyRaw) || everyRaw <= 0) throw new Error('截帧间隔必须是正数（秒）');
  const countRaw = (count == null || String(count).trim() === '') ? 20 : Number(count);
  if (!Number.isFinite(countRaw) || countRaw < 1) throw new Error('截帧数量必须是正整数');
  const countNum = Math.min(500, Math.floor(countRaw));
  await fsp.mkdir(outDir, { recursive: true });
  const base = path.basename(input).replace(/\.[^.]+$/, '');
  const args = ['-hide_banner', '-y'];
  let out;
  if (mode === 'single') {
    if (ssNum > 0) args.push('-ss', String(ssNum));
    args.push('-i', input, '-frames:v', '1', '-q:v', '2');
    if (widthNum) args.push('-vf', `scale=${widthNum}:-2`);
    out = path.join(outDir, `${base}_frame.jpg`);
    args.push(out);
  } else {
    /* 【间隔小于 1 秒要真的生效】
     * 旧写法是 `1 / Math.max(1, everyRaw)`：Math.max(1, ·) 把 every 夹到 ≥1，
     * 于是「每 0.5 秒一帧」被静默当成「每 1 秒一帧」—— 帧数少一半，界面不报错。
     * 渲染层的输入框 min=1 挡住了这条，但 IPC 是对外契约（CLI / 将来的批量调用
     * 都可能直接传 0.5）。这里按真实间隔算，只用 50fps 兜住极端值，
     * 免得 0.001 秒在短片上炸出几千张。 */
    const fps = Math.min(50, Math.max(0.001, 1 / everyRaw));
    args.push('-i', input, '-vf', `fps=${fps}${widthNum ? `,scale=${widthNum}:-2` : ''}`, '-frames:v', String(countNum), '-q:v', '3');
    out = path.join(outDir, `${base}_%03d.jpg`);
    args.push(out);
  }
  /* 【先记下已有的帧文件，截完只数「本次新增的」】
   * 原实现是截完之后 readdir 统计所有 `base_*.jpg`。对同一个视频重复截帧
   * （上次 20 张，这次 5 张）时，统计会得到 20+，界面显示的帧数与实际不符；
   * 而且 ffmpeg 带 -y 会把 base_001.jpg … 覆盖掉，用户上次的帧就没了 ——
   * 这一条靠「只统计新增」看不出来，所以要单独确认覆盖行为。
   * 这里用「截帧前后的文件集合差」统计，并把被覆盖的旧文件数如实报出来。 */
  let before = new Set();
  try { before = new Set(await fsp.readdir(outDir)); } catch (e) { before = new Set(); }
  /* 留 2 秒余量：文件系统 mtime 与 Date.now() 之间可能有细微偏差，
   * 判「是不是这次写的」时宁可把刚写的算进来。 */
  const startedAt = Date.now() - 2000;
  const r = await runCmd(ffmpeg, args, { timeout: 300000, allowNonZero: true });
  if (r.code !== 0) throw new Error('截帧失败：' + (r.stderr || r.stdout).split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' '));
  let n = 0, overwritten = 0;
  try {
    const after = await fsp.readdir(outDir);
    const mine = after.filter((f) => f.startsWith(base + '_') && f.endsWith('.jpg'));
    /* 【「新增」和「上次留下的」必须分开，而且旧的要清掉】
     * 只看集合差是不够的：上次 20 张、这次 5 张，ffmpeg -y 只覆盖前 5 张，
     * 剩下 15 张仍是上次的图 —— 集合差得到 count=0，界面报「新增 0、覆盖 20」，
     * 但目录里真实属于本次的只有 5 张，用户按张数核对永远对不上。
     * ffmpeg 覆盖同名文件时一定会刷新 mtime，所以用 mtime 判本次产物；
     * 前缀相同、mtime 比开跑前还老的，说明这次没写到它 —— 直接删掉，
     * 不让上一轮的帧留在产物目录里冒充本次结果。
     * 删除范围严格限定在「本工具自己的命名规则 + 同一 base + .jpg」，
     * 且只在截帧成功之后执行（失败时旧帧原样保留）。 */
    for (const f of mine) {
      const p = path.join(outDir, f);
      const isNew = !before.has(f);
      let fresh = isNew;
      if (!isNew) {
        try { fresh = (await fsp.stat(p)).mtimeMs >= startedAt; } catch (err) { fresh = false; }
      }
      if (fresh) {
        n++;
      } else {
        try { await fsp.rm(p, { force: true }); } catch (err) {}
      }
      if (before.has(f)) overwritten++;
    }
  } catch (e) { /* 目录读不到就报 0，不编数字 */ }
  return {
    outDir, count: n, overwritten,
    first: path.join(outDir, mode === 'single' ? `${base}_frame.jpg` : `${base}_001.jpg`),
  };
});

/* ================= IPC: 视频裁剪（v0.5.0） =================
 * 只做「按时间截一段」，不碰滤镜、转场、拼接 —— 那类需求属于剪辑软件。
 *
 * ============ 两种模式的取舍是实测出来的，不是猜的 ============
 * 参数里 mode 有两个值：
 *   · 'copy'   —— -c copy 流复制，几秒完成，但**起点会被吸附到关键帧**
 *   · 'encode' —— 重编码，慢，但起点精确到帧
 *
 * 实测数据（源：10 秒 testsrc2，25fps，关键帧间隔 2 秒；目标：从 3.0s 起切 2 秒）：
 *
 *   模式        输出时长    首帧 vs 源 3.0s 帧(PSNR)   首帧 vs 源 2.0s 帧
 *   copy        3.080 秒    12.19 dB（完全不同）         inf（完全一致）
 *   encode      2.000 秒    39.97 dB（几乎一致）        12.22 dB
 *
 * 也就是说：copy 模式下用户要的 3.0s 根本没生效，实际是从 **2.0s** 开始的，
 * 而且多出 1.08 秒的内容 —— 因为 ffmpeg 会把 -ss 之前的关键帧也带上，
 * 再用 -avoid_negative_ts 把时间轴归零。这是流复制的固有限制，
 * 不是参数没调对。
 *
 * 所以界面上必须明说「快速模式起点可能提前，最多一个关键帧间隔」，
 * 并且默认用精确模式。把决定性数字写在这里，是因为后来者看到
 * "copy 快 10 倍"很容易把它改成默认 —— 那样用户会拿到起点不对的成品，
 * 而这种错误在播放器里**看不出来**（画面是连续的，只是早了几秒）。
 *
 * ============ -ss 放 -i 前还是后？ ============
 * 实测两者等价（重编码时都精确）：ffmpeg 2.1 之后输入侧 -ss 解码后丢弃
 * 到目标时间点。这里统一放 -i 前 —— 它对长视频更快（解复用器可以先跳），
 * 而不会牺牲精度。
 *
 * ============ 为什么不做「按关键帧切」的智能吸附 ============
 * 那需要先 ffprobe 出每个关键帧时间，再挑最近的一个，然后告诉用户
 * "我把你的切点挪了 0.8 秒"。用户要的是「3:00 到 3:30 这一段」，
 * 移动切点是替用户改需求。宁可慢一点、准一点。
 */
handle(CH.FFMPEG.TRIM, async (e, { input, out, start, duration, mode }) => {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');

  /* 参数校验放在跑 ffmpeg 之前：这些值会被拼进命令行，
   * 而 ffmpeg 的参数解析对 `-1` / `NaN` 的反应是"照做"而不是报错。
   *
   * 【必须先判 null/'' 再 Number()】Number(null) === 0、Number('') === 0，
   * 所以只写 `Number(start)` 的话，缺参数的调用会被静默当成「从 0 秒开始」。
   * 对 start 而言 0 是合法值，于是这个缺口**不会报错、结果看起来也正常** ——
   * 用户以为切的是 3:00 那段，实际切的是片头。这是被单测抓出来的
   * （test-video-trim 的「start=null 竟然没被拒绝」）。 */
  const isBlank = (v) => v == null || (typeof v === 'string' && v.trim() === '');
  if (isBlank(start)) throw new Error('缺少起点');
  if (isBlank(duration)) throw new Error('缺少时长');
  const st = parseTimeSpec(start, '起点');
  const du = parseTimeSpec(duration, '时长');
  if (!isFinite(st) || st < 0) throw new Error('起点无效');
  if (!isFinite(du) || du <= 0) throw new Error('时长必须大于 0');

  /* 输出路径两条闸门（与 audio-cut 同一套）：
   *   ① 不能等于输入 —— 否则源文件被成品覆盖，且原片不可恢复
   *   ② 不能落在系统关键目录（pathGuard）
   *
   * 「不覆盖已有文件」这一条不在这里做，而是渲染层先用 fs:unique-path
   * 生成不重名的路径再传进来。理由：这类工具的典型用法是"反复调参数试切"，
   * 每次都该留下一个成品供对比；在主进程强判"已存在就报错"只会让用户
   * 每次手动改文件名。代价是主进程这一层可以"覆盖任意非关键路径"——
   * 这与 video-press / target 的既有语义一致，不在这里单独收紧。 */
  if (path.resolve(String(out)) === path.resolve(String(input))) throw new Error('输出文件不能与源文件相同');
  /* 字符串比较挡不住 symlink / junction / 短名 / 大小写变体：
   * 输出路径若是指向源文件的链接，ffmpeg -y 会直接把源文件覆盖掉。 */
  try {
    if (pathGuard.canonical(input) === pathGuard.canonical(out)) throw new Error('输出文件不能与源文件相同（指向同一文件）');
  } catch (err) {
    if (String(err && err.message || '').includes('输出文件不能')) throw err;
  }
  const bad = pathGuard.checkOverwritable(out);
  if (bad) throw pathGuard.err(bad.code, bad.reason);

  const encode = mode !== 'copy';
  const args = ['-hide_banner', '-y', '-nostats'];
  /* -ss 放输入侧（见上方实测说明）。保留两位小数即可，多余的精度没有意义。 */
  args.push('-ss', st.toFixed(3));
  args.push('-i', input);
  args.push('-t', du.toFixed(3));

  /* 【已取消句柄必须在第一个 await 之前登记】
   * 这里原本是"拼完 args → 再 jobs.set"。加入硬件加速后，
   * `await videoEncodeArgs(...)` 成了本 handler 的第一个 await，
   * 于是 job 句柄的登记被推到了 await 之后 —— 调用方拿到返回的 id 时
   * （TRIM 是同步返回 id 的）句柄还不存在，`job:kill` 找不到任务。
   * 表现是「点取消没反应」，而 test-video-trim 的取消用例直接红。
   * 现在把 id/state/jobs.set 提到最前面：句柄先有，再做任何异步动作。 */
  const id = 'vtr' + (ctx.nextJobSeq());
  const state = { cancel: false, proc: null };
  const killProc = () => killFfmpegTree(state.proc);
  jobs.set(id, { cancel: () => { state.cancel = true; killProc(); } });
  setLatestCancelable(() => { state.cancel = true; killProc(); });
  /* 编码器探测期间也要能取消。 */ send('job:stream', { id, data: JSON.stringify({ stage: 'accepted' }) });

  if (encode) {
    /* 编码参数沿用视频压制页的"均衡"档，不提供界面旋钮 ——
     * 「最简单的裁剪」不该让用户学 CRF 是什么。
     * 【硬件加速开关同样作用于这里】用户开的是「视频编码用硬件」，
     * 裁剪重编码也是视频编码；如果只给转码页加速而裁剪页不动，
     * 用户会觉得那个开关时灵时不灵。 */
    /* 句柄已经登记，用户可能在这一刻就点了取消。先看一次，别让已经作废的
     * 任务继续探测编码器。 */
    if (state.cancel) { jobs.delete(id); throw new Error('已取消'); }
    const trimEnc = await videoEncodeArgs({ vcodec: 'libx264', crf: 20, preset: 'veryfast' })
      .catch((err) => { jobs.delete(id); throw err; });
    args.push(...trimEnc.args);
    args.push('-pix_fmt', 'yuv420p');
    /* 音频：有音轨就重编码成 AAC。不选 copy —— 视频重编码时音频 copy 会
     * 因为时间戳对齐问题在某些源上产生"整段静音"或爆音。 */
    args.push('-c:a', 'aac', '-b:a', '160k');
    /* faststart 让成品能边下边播（把 moov 挪到文件头），代价可以忽略。 */
    args.push('-movflags', '+faststart');
  } else {
    args.push('-c', 'copy');
    /* 【这两个参数是流复制能播放的前提】
     * 输入侧 -ss 之后，输出时间戳会从负数开始；不加 make_zero 的话
     * 成品开头有一段"不存在的时间"，部分播放器会卡住或显示黑屏。
     * 但它也正是上面实测里"时长多出 1.08 秒"的来源之一 ——
     * 这是模式的固有代价，不是 bug，界面上已写明。 */
    args.push('-avoid_negative_ts', 'make_zero');
  }
  /* 【-stats_period 必须设小，否则短片段只有一条进度】
   * ffmpeg 默认每 0.5 秒发一次进度块。裁一个 4 秒的片段只要 0.6 秒左右，
   * 于是整个过程只发得出 **1 条** out_time_us —— 界面上的进度条从 0 直接
   * 跳到 99%，等于没有进度。
   *
   * 实测（10 秒源切 10 秒、preset slow）：
   *   默认（0.5s）     0.75 秒完成，2 条进度
   *   -stats_period 0.1  0.75 秒完成，6 条
   *   -stats_period 0.05 0.64 秒完成，9 条
   * 取 0.2：足够让进度条动起来，又不会把 IPC 刷得太密
   * （每条都要过一次进程间通信和一次 JSON.parse）。
   *
   * 另外注意 -progress 与 -stats_period 是**两个独立开关**：
   * 去掉 -progress 时 stdout 是 0 字节（实测），进度会彻底消失。 */
  args.push('-stats_period', '0.2');
  args.push('-progress', 'pipe:1');
  args.push(out);

  /* 从登记 job 到真正 spawn 之间还可能隔着编码器探测（几百毫秒到数秒）。
   * 取消若发生在这段窗口，原来仍会 spawn 完整跑一遍，最后才发现 state.cancel
   * 并把成品删掉 —— 用户点了取消却看见 ffmpeg 继续满负载。这里再收一次口。 */
  if (state.cancel) { jobs.delete(id); throw new Error('已取消'); }
  try {
    const r = await new Promise((resolve) => {
      const proc = spawn(ffmpeg, args, { windowsHide: true });
      state.proc = proc;
      let errOut = '', progBuf = '';
      proc.stdout.on('data', (d) => {
        progBuf += String(d);
        const lines = progBuf.split('\n');
        progBuf = lines.pop() || '';
        for (const line of lines) {
          const m = line.match(/out_time_us=(\d+)/);
          /* 进度按「已输出时长 / 目标时长」算，封顶 99 ——
           * 最后 1% 留给"文件真的写完了"这个确认动作。 */
          if (m && du > 0) {
            const pct = Math.min(99, parseInt(m[1], 10) / 1e6 / du * 100);
            send('job:stream', { id, data: JSON.stringify({ pct }) });
          }
        }
      });
      proc.stderr.on('data', (d) => { errOut += String(d); if (errOut.length > 20000) errOut = errOut.slice(-8000); });
      proc.on('exit', (code) => resolve({ code, errOut }));
      proc.on('error', (err) => resolve({ code: -1, errOut: err.message }));
    });

    if (state.cancel) {
      try { await fsp.rm(out, { force: true }); } catch (err) {}
      throw new Error('已取消');
    }
    if (r.code !== 0 || !(await pathExists(out))) {
      /* 失败必须清掉半成品：留着的话用户会以为"切成功了，只是短了一点"，
       * 而这个文件可能在中间某处就断了。 */
      try { await fsp.rm(out, { force: true }); } catch (err) {}
      throw new Error('裁剪失败：' + (r.errOut.split(/\r?\n/).filter((l) => l.trim()).slice(-2).join(' ') || ('退出码 ' + r.code)));
    }

    /* 回读成品的实际时长报给界面。
     * 【为什么值得多跑一次 ffprobe】copy 模式下实际时长会与请求的不同
     * （关键帧吸附），界面必须显示**实际**值 —— 否则用户看着"2.00 秒"
     * 却拿到 3.08 秒的文件，下次就不敢信这个工具了。 */
    let size = 0;
    try { size = (await fsp.stat(out)).size; } catch (err) {}
    const outDur = await probeDurationSec(out);
    send('job:stream', { id, data: JSON.stringify({ pct: 100, done: true }) });
    return { out, size, duration: outDur, mode: encode ? 'encode' : 'copy' };
  } finally {
    jobs.delete(id);
  }
});

/* 音频剪辑：截取 + 淡入淡出 + 增益 */
handle(CH.FFMPEG.AUDIO_CUT, async (e, { input, out, ss, dur, fadeIn, fadeOut, gain, format }) => {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
  // 输出路径不允许等于输入路径（否则会把源文件覆盖成剪辑结果）
  if (path.resolve(String(out)) === path.resolve(String(input))) throw new Error('输出文件不能与源文件相同');
  /* 同 TRIM：字符串相等不够，链接/短名/大小写变体也可能指向源文件。 */
  let sameCanon = false;
  try { sameCanon = pathGuard.canonical(input) === pathGuard.canonical(out); } catch (err) {}
  if (sameCanon) throw new Error('输出文件不能与源文件相同（指向同一文件）');
  const badOut = pathGuard.checkOverwritable(out);
  if (badOut) throw pathGuard.err(badOut.code, badOut.reason);
  const ac = format === 'mp3' ? 'libmp3lame' : format === 'wav' ? 'pcm_s16le' : format === 'flac' ? 'flac' : 'aac';
  /* 三个时间参数都来自渲染层。旧实现只靠 `if (ss)` / `dur > 0` 的真值比较，
   * 字符串/对象可以绕过数值判断；虽然最终只是一个 argv，不会拆成额外参数，
   * 但会让 ffmpeg 收到 `NaN` / `1e999` / 负值而失败或产出意外时长。
   * 统一转成有限非负数，再进入参数与滤镜。 */
  const ssNum = parseTimeSpec(ss, '开始时间');
  const durNum = parseTimeSpec(dur, '截取时长');
  const fadeInNum = (fadeIn == null || String(fadeIn).trim() === '') ? 0 : Number(fadeIn);
  if (!Number.isFinite(fadeInNum) || fadeInNum < 0) throw new Error('淡入时长必须是非负数字（秒）');
  const fadeOutNum = (fadeOut == null || String(fadeOut).trim() === '') ? 0 : Number(fadeOut);
  if (!Number.isFinite(fadeOutNum) || fadeOutNum < 0) throw new Error('淡出时长必须是非负数字（秒）');
  const args = ['-hide_banner', '-y'];
  if (ssNum > 0) args.push('-ss', String(ssNum));
  args.push('-i', input);
  if (durNum > 0) args.push('-t', String(durNum));
  const filters = [];
  if (fadeInNum > 0) filters.push(`afade=t=in:st=0:d=${fadeInNum}`);
  if (fadeOutNum > 0) {    // 淡出起点取「截取时长」或源时长减淡出长度
    let total = durNum > 0 ? durNum : 0;
    if (total <= 0) total = await probeDurationSec(input);
    const st = Math.max(0, total - fadeOutNum);
    filters.push(`afade=t=out:st=${st.toFixed(2)}:d=${fadeOutNum}`);
  }
  /* gain 直接来自渲染层输入，旧实现 `if (gain)` 会把任意真值字符串拼进
   * `-af`，逗号可追加额外滤镜（fadeIn/fadeOut/dur 都有 >0 数值比较挡着，
   * 只有 gain 没有）。这里只接受有限数并夹到合理 dB 范围（R24-12）。 */
  let gainNum = 0;
  if (gain !== undefined && gain !== null && String(gain).trim() !== '') {
    gainNum = Number(gain);
    if (!Number.isFinite(gainNum)) throw new Error('音量增益必须是数字（dB）');
    if (gainNum < -96 || gainNum > 60) throw new Error('音量增益超出范围（-96 ~ 60 dB）');
  }
  if (gainNum) filters.push(`volume=${gainNum}dB`);
  args.push('-vn', '-c:a', ac);
  if (ac === 'aac') args.push('-b:a', '192k');
  if (filters.length) args.push('-af', filters.join(','));
  args.push(out);
  const r = await runCmd(ffmpeg, args, { timeout: 300000, allowNonZero: true });
  if (r.code !== 0 || !(await pathExists(out))) {
    /* 【失败要清半成品，和 TRIM / CONVERT 保持同一套】
     * 剪辑中途失败（源损坏、滤镜参数被拒、磁盘满）时，ffmpeg 已经按 -y
     * 建好输出文件并写了半截。留着它，用户会以为「剪好了，只是短了一点」，
     * 而那个文件在中间某处就断了 —— 在播放器里听不出来，转交给别人才发现。
     * TRIM 早就这么做了，AUDIO_CUT 一直是漏的。 */
    try { await fsp.rm(out, { force: true }); } catch (err) {}
    throw new Error('剪辑失败：' + (r.stderr || r.stdout).split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' '));
  }
  return { out, size: (await fsp.stat(out)).size };
});
/* ================= IPC: 屏幕录制（ffmpeg gdigrab，区域/声音/暂停分段/GIF） ================= */
let recProc = null, recOut = null, recSegs = [], recSegDir = null, recOpts = null;
let recBusy = false, recOwner = null;
/* 【本次会话里是否出现过「进程自己死掉」】
 * 第四轮审查抓到的缺陷：录制途中 gdigrab 可能因分辨率/DPI 切换、RDP 断开、
 * UAC 安全桌面、显示休眠而自行退出（exitCode≠0）。此时 stop 只看到
 * 「proc.exitCode !== null」就直接 return，既不检查退出码，也没人记录；
 * 而分段目录里那段 mp4 只有半个文件头（moov 从未写出），mp4 播放器打不开，
 * 界面却显示「录制完成」并按 stat 得到的体积报成功。
 * recDeath 记录第一例异常退出，STOP 时据此把结果标成 degraded。 */
let recDeath = null;
/* 哪些子进程是「我们让它停的」。它们的 exit 不算异常。
 * 用 WeakSet 而不是挂在 proc 上挂属性：ChildProcess 上没有这个字段，
 * tsc 的 checkJs 会报 TS2339。 */
const recExpectedStop = new WeakSet();
function recordingOwner(e) { return e && e.sender ? e.sender.id : null; }
async function withRecordingOperation(e, operation) {
  if (recBusy) throw new Error('录制操作正在进行，请稍候');
  if (recOpts && recOwner !== recordingOwner(e)) throw new Error('该录制会话属于另一个窗口');
  recBusy = true;
  try { return await operation(); }
  finally { recBusy = false; }
}
// 分段数量（拼接降级提示用）
function fmtDur(segs) { return (segs || []).length + ' 段'; }
// 解析 ffmpeg -list_devices 输出。兼容三种格式：
//   4.x : "名称" (audio)  /  [dshow] "名称" (audio) 后的旧式行 "名称" [Audio]
//   6.x+: 不再输出 "DirectShow audio devices" 小节标题，逐行 "名称" (video)/(audio)
function parseDshowDevices(text) {
  const audio = [], video = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/"([^"]+)"\s*(?:\[(Audio|Video)\]|\((audio|video)\))\s*$/i);
    if (!m) continue;
    const name = m[1];
    const kind = (m[2] || m[3]).toLowerCase();
    if (kind === 'audio') { if (!audio.includes(name)) audio.push(name); }
    else if (!video.includes(name)) video.push(name);
  }
  return { audio, video };
}
/* ============ dshow 设备枚举的超时兜底 ============
 *
 * 【为什么必须有超时】
 * 原实现只靠 exit / error 两个事件收尾：
 *   p.on('exit',  () => resolve(out));
 *   p.on('error', () => resolve(''));
 * 只要 ffmpeg 既没退出也没报错，这个 Promise 就**永不 resolve** ——
 *
 *   实测（用一个永不退出的子进程模拟）：
 *     3 秒后仍未 resolve —— 无超时会让通道永久挂起
 *
 * 而它的调用方是 rec:audio-devices，也就是录音页打开时拉下拉框的那次调用。
 * 结果是：下拉框永远转圈，用户以为软件卡死，切走再切回来仍然是转圈。
 * 主进程没崩、日志没有报错，只是那条通道再也没有回过话。
 *
 * 【什么情况会挂住】dshow 是驱动层枚举，实测过的卡死形态：
 *   · 某个摄像头驱动占着设备不放（另一个会议软件正在用）
 *   · 虚拟摄像头（OBS / ManyCam）已卸载但注册表残留，ffmpeg 反复重试
 *   · 蓝牙音频设备休眠，OpenDevice 阻塞在驱动里
 * 这些都不产生 exit 也不产生 error —— 正是超时要兜的那一档。
 *
 * 【为什么是 15 秒而不是 3 秒】
 * 实测 dshow 枚举在设备多的机器上要 2~5 秒（每个设备都要 Open/Close 一次
 * 拿能力信息）。取值太紧会把「慢」误判成「挂」，用户设备列表就变成空的 ——
 * 那是把一个偶发的卡死换成每次必现的空列表，更糟。
 * 15 秒 = 正常最慢情况（约 5 秒）的 3 倍余量，同时远小于用户的耐心阈值。
 * 超时后返回空列表而不是抛错：调用方（录音页）对空列表已有「无可用设备」
 * 的展示分支，抛错则会让整个页面报红。
 *
 * 【超时后必须 kill，不能只 resolve】
 * 只 resolve 不杀的话，那个 ffmpeg 进程会一直挂着：下次打开录音页再枚举一次，
 * 又多一个。用户来回切几次就是一堆孤儿进程，且它们可能正占着摄像头，
 * 让新一次枚举也失败 —— 从「偶尔卡住」恶化成「永远拿不到设备」。
 * kill 用 taskkill /t 连子进程一起收（ffmpeg 在 Windows 上会 fork 出子进程）。
 *
 * scripts/test-dshow-timeout.js 把这三件事分别钉住了：
 * 挂住时必须 resolve、超时后必须 kill、正常退出时必须不 kill。 */
const DSHOW_LIST_TIMEOUT_MS = 15000;

async function listDshowDevices() {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) return { audio: [], video: [] };
  const r = await new Promise((resolve) => {
    let out = '';
    let settled = false;
    /* 【timer 必须先声明成 undefined，不能等 setTimeout 那行再 const】
     * settle 里 clearTimeout(timer)，而 settle 会被 exit/error 调用 ——
     * 若 spawn 同步抛（极少数情况下 ENOENT 的判定不在异步路径），
     * 或 error 事件比下面那句 const timer 更早派发，就会命中 TDZ：
     *   ReferenceError: Cannot access 'timer' before initialization
     * 那会把「枚举失败」变成「主进程抛异常」，比原来的问题更糟。 */
    let timer;
    /* 收尾统一走这里：保证 resolve 只发生一次，且一定要清掉定时器
     * （不清的话进程会因为还有一个 pending timer 而晚退出，测试里表现为「跑完不结束」）。 */
    const settle = (val, proc) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      /* 只有「超时」这一档需要杀。正常 exit 时进程已经没了，
       * 再 kill 一次会拿到 ESRCH —— 虽然被 catch 掉了，但没有意义。 */
      if (val === null) {
        killFfmpegTree(proc);
        resolve('');
        return;
      }
      resolve(val);
    };
    const p = spawn(ffmpeg, ['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'], { windowsHide: true });
    timer = setTimeout(() => settle(null, p), DSHOW_LIST_TIMEOUT_MS);
    /* 定时器不该拖住进程退出：它只是兜底，不是常驻任务。 */
    if (timer && typeof timer.unref === 'function') timer.unref();
    p.stderr.on('data', d => { out += String(d); });
    p.on('exit', () => settle(out, p));
    p.on('error', () => settle('', p));
  });
  return parseDshowDevices(r);
}
handle(CH.REC.AUDIO_DEVICES, async () => {
  const d = await listDshowDevices();
  return { devices: d.audio, audio: d.audio, video: d.video };
});
/* rec:video-devices 已移除：录音页的下拉框由 rec:audio-devices 一次拿全
 * （它同时返回 audio 与 video），不必再开一条只取摄像头的通道。 */
// 画中画位置 → overlay 表达式（摄像头尺寸自适应，边距 16px）
function pipPosition(pos) {
  const pad = 16;
  switch (pos) {
    case 'lt': return '16:16';
    case 'rt': return `W-w-${pad}:16`;
    case 'lb': return `16:H-h-${pad}`;
    default: return `W-w-${pad}:H-h-${pad}`; // rb 默认
  }
}
function recSpawnSeg(segPath) {
  const ffmpeg = findFfmpeg();
  const o = recOpts;
  const args = ['-y', '-hide_banner', '-f', 'gdigrab', '-framerate', String(o.fps || 30)];
  if (o.rect) args.push('-offset_x', String(o.rect.x), '-offset_y', String(o.rect.y), '-video_size', `${o.rect.w}x${o.rect.h}`);
  args.push('-i', 'desktop');
  // 输入序号：0=桌面，1=摄像头（可选），其后为音频
  let nextIdx = 1;
  let camIdx = -1;
  if (o.camera) { args.push('-f', 'dshow', '-rtbufsize', '64M', '-i', `video=${o.camera}`); camIdx = nextIdx++; }
  if (o.audio) args.push('-f', 'dshow', '-rtbufsize', '64M', '-i', `audio=${o.audio}`);
  const fps = o.fps || 30;
  if (camIdx >= 0) {
    // 摄像头缩放到画面宽度的 25%（且为偶数），叠加到指定角落
    const scale = Math.min(Math.max(o.camScale || 0.25, 0.1), 0.5);
    const pos = pipPosition(o.camPos || 'rb');
    args.push('-filter_complex',
      `[${camIdx}:v]fps=${fps}[camf];[camf][0:v]scale2ref=w=trunc(main_w*${scale}/2)*2:h=-2[cams][basem];[basem][cams]overlay=${pos}:format=auto[vout]`,
      '-map', '[vout]');
    if (o.audio) args.push('-map', `${camIdx + 1}:a`);
  }
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p');
  if (o.audio) args.push('-c:a', 'aac', '-b:a', '128k');
  args.push('-movflags', '+faststart', segPath);
  const proc = spawn(ffmpeg, args, { windowsHide: true });
  /* 【在 spawn 的同一个同步块里就挂上 error 监听】
   * 调用方 recStartSeg 确实会再挂一个（它要拿错误原因），但此刻中间只隔了
   * 几行同步代码 —— 那不是契约，是巧合。将来谁在这两处之间插一个 await，
   * 监听就会晚于 error 事件发生，而那时它已经升级成 uncaughtException。
   * 这里先挂一个空监听把这个时间窗填掉，语义上仍然是「调用方负责处理」。 */
  proc.on('error', () => {});
  return { proc, args };
}
handle(CH.REC.START, async (e, { outPath, fps, rect, audio, camera, camPos, camScale, overwrite }) => {
  if (recBusy || recOpts || (recProc && recProc.exitCode === null)) throw new Error('已有录制会话进行中（包括暂停的会话），请先停止');
  recBusy = true;
  try {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
  if (recProc && recProc.exitCode === null) throw new Error('已有录制进行中');
  /* 录制曾经是唯一没走覆盖闸门的写盘通道：recOut 直接等于渲染层给的 outPath，
   * 目标已存在就被 copyFile / ffmpeg -y 静默盖掉，界面上还只显示「录制完成」。
   *
   * 但「一律拒绝」也过头了：输出路径是走 dialog:save 选的，Windows 原生保存框
   * 在用户选中已存在文件时会**自己弹**「文件已存在，要替换它吗？」，
   * 用户点过「是」之后再被这里二次否决，就只能手动改文件名 ——
   * 等于把系统对话框的确认当空气，这是 v0.2.7 引入的回归。
   *
   * 所以分两种情况：
   *   overwrite=true  用户在系统对话框里已明确确认要替换，放行；
   *   overwrite 缺省  非交互调用（将来若有），保守起见仍然拒绝。
   * 无论哪种情况，系统关键目录的闸门都照旧执行 —— 不能因为「用户确认过」
   * 就去覆盖 System32 里的文件。 */
  if (typeof outPath !== 'string' || !outPath.trim()) throw new Error('录制输出路径无效');
  const recBad = pathGuard.checkOverwritable(outPath);
  if (recBad) throw pathGuard.err(recBad.code, recBad.reason);
  if (fs.existsSync(outPath) && !overwrite) {
    throw new Error('目标文件已存在，为避免覆盖已拒绝：' + outPath);
  }
  /* fps / rect / camScale 会直接进入 gdigrab 参数与 filter_complex：
   * 旧实现用 Math.round(undefined) → NaN，`-video_size 0x0` 起动必失败；
   * fps 若是字符串还会拼进 `fps=30,scale=...` 这样的滤镜串。
   * 这里统一转数值并夹到合理范围，非法设备名直接拒绝。 */
  const fpsNum = (fps == null || String(fps).trim() === '') ? 30 : Number(fps);
  if (!Number.isFinite(fpsNum) || fpsNum < 1 || fpsNum > 120) throw new Error('录制帧率必须在 1–120 之间');
  const camScaleNum = (camScale == null || String(camScale).trim() === '') ? 0.25 : Number(camScale);
  if (!Number.isFinite(camScaleNum)) throw new Error('摄像头缩放比例无效');
  if (audio != null && audio !== '' && typeof audio !== 'string') throw new Error('音频设备名无效');
  if (camera != null && camera !== '' && typeof camera !== 'string') throw new Error('摄像头设备名无效');
  const camPosSafe = ['lt', 'rt', 'lb', 'rb'].includes(camPos) ? camPos : 'rb';
  // yuv420p 要求偶数尺寸/偏移，框选结果向下取偶
  if (rect && typeof rect === 'object') {
    const nums = ['x', 'y', 'w', 'h'].map((k) => Number(rect[k]));
    if (nums.some((n) => !Number.isFinite(n))) throw new Error('录制区域坐标无效');
    const [rx, ry, rw, rh] = nums;
    if (rx < 0 || ry < 0 || rw <= 0 || rh <= 0) throw new Error('录制区域宽高必须为正数');
    rect = { x: Math.max(0, Math.round(rx)) & ~1, y: Math.max(0, Math.round(ry)) & ~1,
      w: Math.max(64, Math.round(rw)) & ~1, h: Math.max(64, Math.round(rh)) & ~1 };
  } else rect = null;
  recOpts = { fps: Math.round(fpsNum), rect, audio: audio || null, camera: camera || null, camPos: camPosSafe,
    camScale: Math.min(Math.max(camScaleNum, 0.1), 0.5) };
  recOut = outPath;
  recOwner = recordingOwner(e);
  recSegs = [];
  recDeath = null;
  recSegDir = tempNames.recSegDir({ tempDir: tempDir() });
  try {
    await fsp.mkdir(recSegDir, { recursive: true });
    return await recStartSeg();
  } catch (err) {
    // 启动失败必须回滚状态：否则临时目录泄漏，且下次 resume 会误判会话仍在
    const dir = recSegDir;
    recOpts = null; recSegs = []; recSegDir = null; recProc = null; recOwner = null; recDeath = null; recOut = null;
    if (dir) await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
  } finally { recBusy = false; }
});
async function recStartSeg() {
  const seg = path.join(recSegDir, `seg-${recSegs.length + 1}.mp4`);
  const { proc } = recSpawnSeg(seg);
  recProc = proc;
  /* 【中途死亡必须留证据，否则「停止」会把半截文件当成成品】
   * 正常停止/暂停会先把进程登记进 recExpectedStop 再写 q；
   * 没登记就退出的，一律记为 recDeath（带退出码与分段名），由 STOP 标 degraded。
   * 注意判据不能只看 recProc：recStopSeg 会先把 recProc 置空。 */
  proc.once('exit', (code, signal) => {
    if (recExpectedStop.has(proc)) return;
    recDeath = { code: typeof code === 'number' ? code : null, signal: signal || null, seg };
  });
  let errOut = '';
  /* 【必须挂 error 监听，否则「ffmpeg 起不来」会把主进程炸掉】
   * spawn 失败（可执行文件被删/被杀软隔离/无执行权限）时 Node 会 emit 'error'；
   * 这里原来一个监听都没有，于是这个 error 升级成 uncaughtException ——
   * 用户点「开始录制」看到的不是「启动失败」，而是整个程序没了，
   * 下次启动还会被标成「上次异常退出」。
   * 记进 errOut 而不是只吞掉：下面 1.2 秒后的判据要用它给出失败原因。 */
  /* 【类型标注是给 tsc 看的】不写这一行时 `let spawnErr = null` 会被推断成
   * 类型 never（从未赋过值），下面判空后的 `.message` 就报 TS2339。
   * 运行时行为与此无关，但 checkJs 会红。 */
  /** @type {Error|null} */
  let spawnErr = null;
  proc.on('error', (err) => { spawnErr = err; });
  proc.stderr.on('data', (d) => { errOut += String(d); if (errOut.length > 12000) errOut = errOut.slice(-6000); });
  await new Promise(r => setTimeout(r, 1200));
  /* 【判据要同时看 spawn 错误，不能只看 exitCode】
   * spawn 失败时进程根本没起来，exitCode 一直是 null ——
   * 只判 `proc.exitCode !== null` 会把它当成「录制正常进行中」，
   * 于是界面上开始计时，而磁盘上什么都不会写出来。 */
  if (spawnErr || proc.exitCode !== null) {
    recProc = null;
    /* spawnErr 是 Error，但 Node 的 spawn 错误会在上面挂 code（ENOENT/EACCES），
     * 所以这里按 any 取 —— 直接写 spawnErr.code 会让 checkJs 报"Error 上没有 code"。 */
    const spawnCode = /** @type {any} */ (spawnErr || {}).code;
    const reason = spawnErr ? ('无法启动 ffmpeg：' + (spawnErr.message || spawnCode)) : errOut.split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' ');
    throw new Error('录制启动失败：' + reason);
  }
  recSegs.push(seg);
  return { ok: true, paused: false };
}
async function recStopSeg() {
  const proc = recProc;
  recProc = null;
  if (!proc) return false;
  /* 【先登记「这是我们要它停的」】必须在写 q / taskkill 之前：
   * 否则正常暂停也会被 exit 监听记成 recDeath，成品永远被标成不完整。 */
  recExpectedStop.add(proc);
  /* 【已经退出的进程不能直接 return 了事】
   * 第四轮审查：这里原来直接 return，退出码被丢弃。现在退出码已由
   * recStartSeg 的 exit 监听记进 recDeath，STOP 会据此如实告知用户
   * 「进程中途退出，文件可能不完整」，而不是按体积报成功。 */
  if (proc.exitCode !== null) return false;
  /* 【强杀必须单独记一笔，否则"文件打不开"仍会报成功】
   * 正常路径是往 stdin 写 q，ffmpeg 收到后收尾、把 moov 索引写进 mp4 再退出。
   * 而 gdigrab 在某些驱动/分辨率切换状态下**不响应 q**，5 秒后这里会
   * taskkill /f —— 进程被瞬间杀掉，moov 永远没写出来：文件体积非 0，
   * stat 看不出问题，多数播放器打不开。
   * 这时进程退出是"我们让它停的"（已在 recExpectedStop 里），
   * 所以 exit 监听不会记 recDeath，STOP 于是按体积报「录制完成」。
   * 现在把 forced 返回给调用方，由它记进 recDeath（带强制标记），
   * STOP 据此降级并保留分段目录 —— 用户还能拿单段去救。 */
  const forced = await new Promise((resolve) => {
    let killed = false;
    let done = false;
    /* 【两个定时器都要清】只在 exit 里 clear 第一个，
     * 第二个（宽限兜底）会在 9 秒后仍然触发 —— 主进程虽然常驻，
     * 但一个不该存在的 timer 会让"停止后立刻退出程序"多等几秒。 */
    const finish = (v) => { if (done) return; done = true; clearTimeout(timer); clearTimeout(hardTimer); resolve(v); };
    const timer = setTimeout(() => {
      if (proc.exitCode === null) {
        killed = true;
        try { spawnDetached('taskkill', ['/pid', String(proc.pid), '/t', '/f']); } catch (err) {}
      }
    }, 5000);
    /* 【宽限兜底】taskkill 之后进程仍不退（僵尸/权限不足）时不能永远挂住：
     * 5 秒 + 4 秒宽限后按"已强制"收尾。 */
    const hardTimer = setTimeout(() => finish(true), 9000);
    proc.once('exit', () => finish(killed));
    try { proc.stdin.write('q'); } catch (e) {}
  });
  await new Promise(r => setTimeout(r, 300));
  if (forced) {
    /* 只记第一例（与 exit 监听的语义一致：recDeath 是"本次录制出过事"的证据）。
     * seg 取最后一段：暂停时强杀的是刚停的那段，STOP 时是最后一段。 */
    if (!recDeath) {
      recDeath = { code: null, signal: 'taskkill', seg: recSegs[recSegs.length - 1] || null, forced: true };
    }
    console.warn('[rec] ffmpeg 未响应停止请求，已强制结束：' + (recSegs[recSegs.length - 1] || ''));
  }
  return forced;
}
handle(CH.REC.PAUSE, (e) => withRecordingOperation(e, async () => {
  if (!recOpts || !recSegDir) throw new Error('没有进行中的录制会话');
  await recStopSeg();
  return { ok: true, paused: true };
}));
handle(CH.REC.RESUME, (e) => withRecordingOperation(e, async () => {
  // rec:stop 的 finally 会把 recOpts/recSegDir 置空；只检查 recOpts 会漏掉 recSegDir 已失效的情况
  if (!recOpts || !recSegDir) throw new Error('没有进行中的录制会话');
  if (recProc && recProc.exitCode === null) throw new Error('当前已经在录制');
  return await recStartSeg();
}));
handle(CH.REC.STOP, (e, makeGif) => withRecordingOperation(e, async () => {
  await recStopSeg();
  if (!recSegs.length) {
    /* 【没有分段的早退也要复位会话】
     * 这条分支原来直接 return：recOpts/recSegDir/recOwner 原样留着，
     * 下次「开始录制」就被「已有录制会话进行中」挡住，用户只能重启应用。
     * 现在虽然正常流程很难走到这里（START 成功必然 push 一段），
     * 但 START 与 STOP 的异常交错（启动失败回滚、进程被外部杀掉）都会落到它。 */
    const emptyDir = recSegDir;
    const emptyOut = recOut;
    recOpts = null; recSegs = []; recSegDir = null; recOwner = null; recDeath = null; recOut = null;
    if (emptyDir) await fsp.rm(emptyDir, { recursive: true, force: true }).catch(() => {});
    return { ok: true, size: 0, outPath: emptyOut };
  }
  // 拼接失败时的降级标记：必须如实告诉用户只拿到了第一段，
  // 否则“暂停过的录制”会静默丢掉后半段，用户还以为完整。
  let degraded = null;
  /* 【进程中途死亡 = 结果不可信，必须降级】
   * 半截 mp4 只是「体积非 0」，stat 判不出它能不能播（moov 从未写出）。
   * 这里先把话说明白：分段目录也会因此保留，用户还能拿单段去救。
   * 拼接成功也不能清掉这条 —— 拼进去的本来就是残缺分段。 */
  if (recDeath) {
    if (recDeath.forced) {
      /* 强杀：ffmpeg 没机会写 moov，最后一段多半打不开。
       * 与"进程自己崩了"要分开说 —— 前者是我们停不下来只能动手，
       * 后者是驱动/桌面切换把它踢掉了，用户可采取的行动不同。 */
      degraded = '录制进程未响应停止请求、已被强制结束，最后一段可能无法播放，建议先试播确认；分段保留在 ' + recSegDir;
    } else {
      const code = recDeath.code == null ? '未知' : String(recDeath.code);
      degraded = '录制进程中途退出（退出码 ' + code + '），已保存的文件可能不完整，建议先试播确认；分段保留在 ' + recSegDir;
    }
  }
  // 用 try/finally 保证临时分段目录一定被清理（原先清理写在末尾，中途抛错就泄漏）
  try {
    try {
      if (recSegs.length === 1 && recSegs[0]) {
        await fsp.copyFile(recSegs[0], recOut);
      } else {
        // 分段无损拼接（相同编码参数）
        const listFile = path.join(recSegDir, 'list.txt');
        /* 【单引号路径必须转义】分段目录在 %TEMP% 下含用户名，O'Brien 这类
         * 用户名会让未转义的清单在引号处提前闭合 → 拼接失败降级只留第一段。
         * 转义形态经真跑 ffmpeg 实测挑选，见 lib/fs-ops.js concatFileLine。 */
        await fsp.writeFile(listFile, recSegs.map(concatFileLine).join('\n'), 'utf8');
        const ffmpeg = findFfmpeg();
        const r = await runCmd(ffmpeg, ['-y', '-hide_banner', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', recOut], { timeout: 120000, allowNonZero: true });
        if (r.code !== 0) throw new Error('分段拼接失败：' + (r.stderr || '').split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' '));
      }
    } catch (err) {
      // 兜底只能保住第一段，必须把这件事说出来
      try {
        if (recSegs[0]) await fsp.copyFile(recSegs[0], recOut);
        degraded = `分段合并失败（${err.message}），已保存第一段共 ${fmtDur(recSegs)}；其余 ${recSegs.length - 1} 段未能合并`;
        console.warn('[rec] ' + degraded);
      } catch (e2) {
        degraded = `分段合并失败且无法保存任何分段：${err.message}`;
        throw err;
      }
      // 分段目录会被保留（finally 里降级时不删），把路径告诉用户以便手工合并
      degraded += `；剩余分段保留在 ${recSegDir}`;
    }
    let gifOut = null;
    let gifError = '';
    if (makeGif) {
      /* 【GIF 目标名的两个坑】
       * 1) 用户走 dialog:save，文件名可以是任意东西。原来用
       *    `/\.mp4$/i` 只认 mp4 —— 存成 .mkv/.avi 时替换不生效，
       *    gifTarget === recOut，ffmpeg 一边读一边 `-y` 写同一个文件。
       * 2) 改成「剥掉最后一个扩展名再加 .gif」仍有坑：
       *    录成 `D:\rec\v1.2`（无扩展名但含点）→ 得到 `D:\rec\v1.gif`；
       *    录成 `D:\rec\.hidden` → 整个文件名被当成扩展名，结果跑到
       *    **父目录** `D:\rec.gif`。
       * 两种情况下，失败分支里的 `rm(gifTarget)` 删掉的是与本次录制
       * 毫不相干的用户既有文件。
       * 现在：只在确实是已知视频扩展名时才剥离，否则直接拼 `.gif`；
       * 并且**只在文件是我们这次新建时才删**（先记下它原本是否存在）。 */
      const REC_VIDEO_EXT = /^\.(mp4|mkv|avi|mov|webm|m4v|flv|wmv|ts)$/i;
      const recExt = path.extname(recOut);
      let gifTarget = REC_VIDEO_EXT.test(recExt)
        ? recOut.slice(0, -recExt.length) + '.gif'
        : recOut + '.gif';
      if (path.resolve(gifTarget).toLowerCase() === path.resolve(recOut).toLowerCase()) {
        gifTarget = recOut + '.gif';   // 兜底：绝不能与录像同路径
      }
      /* 目标已存在 → 不覆盖、不改名去猜，直接换一个不冲突的名字，
       * 这样失败清理绝不会误删用户原有的 gif。 */
      const gifPreexisted = await pathExists(gifTarget);
      if (gifPreexisted) {
        const stem = gifTarget.slice(0, -'.gif'.length);
        for (let i = 1; i < 1000 && await pathExists(gifTarget); i++) gifTarget = `${stem}(${i}).gif`;
      }
      try {
        const ffmpeg = findFfmpeg();
        const r = await runCmd(ffmpeg, ['-y', '-hide_banner', '-i', recOut, '-vf', 'fps=10,scale=480:-2:flags=lanczos', gifTarget], { timeout: 300000, allowNonZero: true });
        if (r.code !== 0) throw new Error('GIF 转码失败');
        gifOut = gifTarget;
      } catch (err) {
        // 失败时 ffmpeg 会留下体积不足的残缺 .gif，必须删掉，
        // 否则用户看到「录制完成」却发现目录里多了一个打不开的文件。
        // 但**只删我们自己新建的**：万一目标名撞上了用户既有文件，删了就是毁数据。
        if (!gifPreexisted) await fsp.rm(gifTarget, { force: true }).catch(() => {});
        gifOut = null;
        gifError = err.message || 'GIF 转码失败';
      }
    }
    let size = 0;
    try { size = (await fsp.stat(recOut)).size; } catch (e) {}
    return { ok: true, size, outPath: recOut, gif: gifOut, gifError, degraded };
  } finally {
    // 降级（拼接失败、只保住第一段）时**不删**分段目录：
    // 用户可能想手工合并剩下的分段，无条件删掉等于把后半段录像永久销毁。
    // 只有完整成功才清理。
    if (!degraded) {
      await fsp.rm(recSegDir, { recursive: true, force: true }).catch(() => {});
    } else {
      console.warn('[rec] 保留分段目录以便手工恢复：' + recSegDir);
    }
    recOpts = null; recSegs = []; recSegDir = null; recOwner = null; recDeath = null; recOut = null;
  }
}));
};
