/* 设计说明与历史注记见 docs/dev-notes/main.md */
'use strict';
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
const downloadLib = require('./lib/download');
const fsp = fs.promises;
const os = require('os');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const AdmZip = require('adm-zip');
const solarlunar = require('solarlunar');
const archiveGuard = require('./lib/archive-guard');
const ClipThumbs = require('./lib/clip-thumbs'); // 剪贴板历史缩略图路径/清扫 // 解压安全预检（路径穿越/ADS/设备名/限额）
const targetSize = require('./lib/target-size');     // 目标体积压缩的多轮逼近算法
const errorInfo = require('./lib/errors');           // 结构化错误（稳定错误码 + 建议操作）
const pathGuard = require('./lib/path-guard');       // 破坏性操作的路径安全网（删/写/覆盖）
const windowSecurity = require('./lib/window-security');
const SuperDropPrefs = require('./lib/super-drop-prefs');
const fsOps = require('./lib/fs-ops');               // 唯一名/临时名等文件命名纯逻辑
const fsExists = require('./lib/fs-exists');           // 存在性判定（严格区分不存在与无权访问）
const storeMigrations = require('./lib/store-migrations'); // store 版本号与逐版本迁移（纯函数）
const TrayActions = require('./lib/tray-actions'); // 托盘快捷项清单（主进程/设置页共用）
const TrayMenu = require('./lib/tray-menu'); // 托盘菜单创建（Electron 依赖由调用方注入）
const storeLoad = require('./lib/store-load'); // store 读取 + 损坏副本恢复（纯 Node，可单测）
const bootSnapshot = require('./lib/boot-snapshot'); // 首帧前一次取回设置/数据/高危状态
const WindowShow = require('./lib/window-show');      // 主窗/启动窗显示顺序与测试隐藏策略
const mojibake = require('./lib/mojibake');           // 乱码识别与编码探测（纯逻辑）
const tempNames = require('./lib/temp-names');
const jobQueue = require('./lib/job-queue');
const crashLog = require('./lib/crash-log');
const ownFiles = require('./lib/own-files');   // 「本应用自己产出的文件」登记表
const CH = require('./lib/channels').CHANNELS;   // IPC 通道名唯一来源（见文件头说明）
const { makeCached, warmUp } = require('./lib/query-cache');
const { runSmokeTest } = require('./lib/smoke-test');
const prefsSpec = require('./lib/prefs-spec');
const { OwnerJobMap } = require('./lib/job-owner');   // 任务归属（谁发起的、关窗时清账）
const { pickSendTarget } = require('./lib/ipc-route'); // 推送发给谁（三档判据，纯函数）
const toolNames = require('./lib/tool-names');      // 工具 id → 中英文名（独立窗口标题用）
const RegexWorker = require('./lib/regex-worker');  // 正则放进 worker_threads 跑（可超时 terminate）
const searchLines = require('./lib/search-lines');   // 匹配偏移 → 行号/行文本（纯函数）
bootMark('deps-loaded');

const isMac = process.platform === 'darwin';
const isWin = process.platform === 'win32';
let win = null;
let tray = null;
let isQuitting = false;
let jobSeq = 0;
const jobs = new OwnerJobMap(() => {
  const s = currentSender();
  return (s && typeof s.id === 'number') ? s.id : null;
});
let lastCpuSample = null;
let lastProcSnap = null;
/* ---------------- data store ---------------- */
const storeFile = () => path.join(app.getPath('userData'), 'hehe-data.json');
const crashLogDir = () => path.join(app.getPath('userData'), 'logs');
let lastSessionCrashed = false;
let storeData = require('./lib/store-defaults').makeDefaultStore(storeMigrations.CURRENT_SCHEMA_VERSION);
/* 页面可写的 store 键白名单（store:set 的门禁）。见 lib/store-schema.js。 */
const StoreSchema = require('./lib/store-schema');
// 记录 store 是否加载成功。损坏的 hehe-data.json 会让 loadStore 静默回退默认值，
// 此时 clipHistory 是空的——若照常跑清扫，clip-img 里的所有图片都会被当孤儿删光。
let storeLoadFailed = false;
/* 数据文件来自更高版本时只读打开：保留数据、阻断写盘，避免旧程序把新字段写没。 */
let storeFutureVersion = 0;
/* 加载失败时保存的原始损坏文件副本路径（供界面提示用户「原文件在这里」）。 */
let storeCorruptCopy = null;
/* 写盘失败只提示一次（理由见 reportStoreFail） */
let storeFailNotified = false;
/* 损坏态下「已停写」只提示一次（理由见 publishStoreWriteBlocked） */
let storeWriteBlockedNotified = false;
let factoryResetPending = false;
function loadStore() {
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
function reportStoreFail(e) {
  console.error('store save failed', e);
  if (storeFailNotified) return;
  storeFailNotified = true;
  try { send(CH.APP.STORE_FAIL, { message: fmtErr(e) }); } catch (e2) {}
}
/* 损坏/未来版本态必须停写，否则第一次变更就会把原文件换成空数据。只提示一次。 */
function publishStoreWriteBlocked() {
  if (storeWriteBlockedNotified) return;
  storeWriteBlockedNotified = true;
  console.error(storeFutureVersion
    ? '[store] 数据文件来自更高版本（' + storeFutureVersion + '），已停止写入；请升级程序后再修改数据'
    : '[store] 数据文件损坏，已停止写入：删除损坏的数据文件或用副本覆盖后重启即可恢复');
}
/* 大数组拆入侧车文件 + 350ms 合并 + 异步写盘，见 lib/store-persist.js。 */
const storeWriter = require('./lib/store-persist').createStoreWriter({
  getFile: storeFile,
  getData: () => storeData,
  debounceMs: 350,
  onError: reportStoreFail,
});
function saveStore() {
  if (factoryResetPending) return;
  if (storeLoadFailed) { publishStoreWriteBlocked(); return; }
  storeWriter.schedule();
}
function flushStore() {
  if (factoryResetPending) return undefined;
  if (storeLoadFailed) { publishStoreWriteBlocked(); return undefined; }
  return storeWriter.flush().catch(reportStoreFail);
}
/* 退出与恢复出厂设置前同步落盘；会作废在飞异步写，见 store-persist 说明。 */
function flushStoreSync() {
  if (factoryResetPending) return true;
  if (storeLoadFailed) { publishStoreWriteBlocked(); return true; }
  try { storeWriter.flushSync(); return true; }
  catch (e) { reportStoreFail(e); return false; }
}
function storeGet(key, def) { return storeLoad.getOwnPath(storeData, key, def); }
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

function send(ev, data) {
  const target = currentSender();
  switch (pickSendTarget(target)) {
    case 'sender':
      try { target.send(ev, data); return; } catch (e) {
        console.warn('[ipc] 推送失败，已丢弃 ' + ev + '：' + ((e && e.message) || e));
        return;
      }
    case 'drop':
      console.warn('[ipc] 丢弃推送 ' + ev + '：发起它的窗口已关闭（不回退主窗口，避免串到别人的任务）');
      return;
    default:
      break;
  }
  ipcCtx.send(ev, data);
}

function broadcastUiPrefs() {
  const payload = {
    lang: uiLang,
    accent: currentAccent,
    theme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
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
    return {
      ok: false,
      error: dangerousDenied(cap),
      code: 'CAP_DENIED',
      advice: dangerousDeniedAdvice(cap)
    };
  }
  return als.run({ sender: e && e.sender }, async () => {
    try { return { ok: true, data: await fn(e, ...args) }; }
    catch (err) {
      const payload = errorInfo.toPayload(err);
      return { ok: false, error: payload.message, code: payload.code, advice: payload.advice };
    }
  });
});
const { spawnDetached } = require('./lib/spawn-detached'); const { normalizePowerShell } = require('./lib/ps-path');

function runCmd(cmd, args, opts = {}) {
  function decodeRunOutput(enc, stdout, stderr) {
    if (enc !== 'gbk') return { stdout, stderr };
    const dec = new TextDecoder('gbk');
    return {
      stdout: /** @type {any} */ (dec.decode(stdout || Buffer.alloc(0))),
      stderr: /** @type {any} */ (dec.decode(stderr || Buffer.alloc(0))),
    };
  }

  function runCmdFailure(err, args2, code, timedOut, opts2, out) {
    if (opts.throwOnNonZero && err) {
      const e0 = /** @type {Error & {code?:string, timedOut?:boolean}} */ (sanitizeCmdError(err, args));
      if (timedOut) { e0.code = 'CMD_TIMEOUT'; e0.timedOut = true; }
      return e0;
    }
    if (code !== 0 && !opts.allowNonZero) {
      const e2 = /** @type {Error & {code?:string|number, stdout?:string, stderr?:string, timedOut?:boolean}} */ (sanitizeCmdError(err, args));
      e2.stdout = /** @type {any} */ (out.stdout) || '';
      e2.stderr = /** @type {any} */ (out.stderr) || '';
      e2.code = timedOut ? 'CMD_TIMEOUT' : code;
      e2.timedOut = timedOut;
      return e2;
    }
    return null;
  }

  cmd = normalizePowerShell(cmd);
  const enc = opts.encoding || 'utf8';
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: opts.timeout || 30000, maxBuffer: 32 * 1024 * 1024, cwd: opts.cwd, encoding: enc === 'gbk' ? 'buffer' : enc }, (err, stdout, stderr) => {
      const out = decodeRunOutput(enc, stdout, stderr);
      const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
      const timedOut = !!(err && (err.killed || err.signal === 'SIGTERM'));
      const failure = runCmdFailure(err, args, code, timedOut, opts, out);
      if (failure) { reject(failure); return; }
      resolve({ stdout: out.stdout || '', stderr: out.stderr || '', code, timedOut });
    });
  });
}
const { sanitizeCmdError } = require('./lib/cmd-sanitize');
// Windows PowerShell 输出默认是 OEM 代码页（GBK），强制其以 UTF-8 输出，避免中文乱码
function ps(script, timeout = 30000, cwd) {
  return runCmd('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ' + script], { timeout, encoding: 'utf8', cwd });
}

async function psSoft(script, timeout = 30000) {
  try {
    return await ps(script, timeout);
  } catch (err) {
    return { stdout: '', stderr: '', code: -1, failed: true, error: String((err && err.message) || err) };
  }
}
// 异步存在性判断：只有 ENOENT/ENOTDIR 算不存在，权限/占用错误必须抛出。
async function pathExists(p) { return fsExists.lstatExists(fsp, p); }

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

async function moveFile(src, dst) {
  try {
    await fsp.rename(src, dst);
    return { moved: true, copied: false };
  } catch (err) {
    if (err && err.code === 'EXDEV') {
      const st = await fsp.stat(src);
      if (st.isDirectory()) {
        await fsp.cp(src, dst, { recursive: true, force: true });
        const dstSt = await fsp.stat(dst).catch(() => null);
        if (!dstSt || !dstSt.isDirectory()) {
          await fsp.rm(dst, { recursive: true, force: true }).catch(() => {});
          throw new Error('跨盘搬运失败：目录复制后目标不存在');
        }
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

function isOwnTempName(name) { return tempNames.isOwnTempName(name); }

const PS_PATH_BATCH = 60;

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
    'dir-move': ['目录搬家（建链接替身）', '把目录搬到别处并在原位置建目录联接；失败时可能留下坏链接'],
    'acl-repair': ['取得所有权 / 修复权限', '改文件所有者并授予完全控制；会放宽该路径（及其子项）的访问权限'],
    'restore-point-delete': ['删除系统还原点', '删除卷影副本（系统还原点）；不可恢复，且会同时清掉该卷上的其它卷影副本'],
    'shell-command': ['自定义 Shell 命令', '执行自定义 CMD / PowerShell 或任意外部程序（命令收藏页及自定义命令）；工具内置系统命令不受影响'],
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
    'shell-command': ['Custom shell commands', 'Run custom CMD / PowerShell commands or arbitrary external programs (Saved Commands and custom commands); built-in system tools are not affected'],
  },
};
/* 清单顺序即设置页展示顺序（显式列出，不靠对象键顺序）。 */
const DANGEROUS_CAP_IDS = [
  'file-delete', 'junk-clean', 'recycle-empty', 'process-kill', 'service-stop',
  'system-power', 'hosts-edit', 'registry-edit', 'dir-move', 'acl-repair',
  'restore-point-delete', 'shell-command',
];
function capText(id) {
  const pack = CAP_TEXT[uiLang] || CAP_TEXT.zh;
  const pair = pack[id] || CAP_TEXT.zh[id] || [id, ''];
  return { name: pair[0], desc: pair[1] };
}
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
  'fs:rename': 'file-delete',
  'clip:remove-images': 'file-delete',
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
  'dir:move': 'dir-move',
  'acl:repair': 'acl-repair',
  /* 删除还原点会连带清掉该卷的其它卷影副本，且不可恢复 —— 单独能力 */
  'sys:restore-delete': 'restore-point-delete'
};
// sys:power 通道里既有危险动作（关机/重启/休眠）也有无害动作（锁屏/睡眠），
// 睡眠只是把内存转成待机状态、不会丢数据，所以不纳入高危门禁。
const DANGEROUS_POWER_ACTIONS = ['hibernate', 'restart', 'shutdown'];
const GATE_TEXT = {
  zh: (name) => `「${name}」属于高危功能，已默认关闭。请到「设置 → 高危功能」中开启后再使用。`,
  en: (name) => `"${name}" is a high-risk feature and is currently off. Enable it under Settings → High-risk features first.`,
};
function dangerousDenied(cap) {
  const pack = GATE_TEXT[uiLang] || GATE_TEXT.zh;
  return pack(DANGEROUS_CAPS[cap].name);
}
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
  'command-collection': ['shell-command'],
  'win-classic-menu': ['registry-edit'],
  'dir-move': ['dir-move'],
  'link-doctor': ['file-delete'],
  /* 诊断（acl:diagnose）是只读的，不进这张表；只有真正改权限的 acl:repair 计入 */
  'acl-repair': ['acl-repair'],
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

function hardenWindow(w) {
  if (!w || w.isDestroyed()) return w;
  try {
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // Only main-process loadFile/loadURL may replace a document. Local file://
    // links are untrusted too; a new document would inherit this window's preload.
    w.webContents.on('will-navigate', ev => ev.preventDefault());
    w.webContents.on('will-frame-navigate', ev => ev.preventDefault());
    const ses = w.webContents.session;
    /* session 是共享的：用标记位避免每个窗口重复装 handler。 */
    if (!ses.__hehePermBound) {
      ses.__hehePermBound = true;
      windowSecurity.bindSessionPermissions(ses, __dirname);
    }
  } catch (e) {
    console.warn('[security] 窗口加固失败：', fmtErr(e));
  }
  return w;
}

const CRASH_LOOP_WINDOW_MS = 2 * 60 * 1000;
const CRASH_LOOP_MAX = 3;
let autoReloadTimes = [];
let crashLoopReported = false;

function createWindow() {
  bootMark('create-window-start');
  mainShown = false; // 窗口可能被销毁后重建（从托盘重新打开），需要重新走一次显示流程
  autoReloadTimes = [];
  crashLoopReported = false;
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
    try { jobs.cancelOwnedBy(win.webContents.id); } catch (err) {}
    win = null;
  });
}

const showMainWindow = () => WindowShow.showMainWindow(win, createWindow);

/* ---------------- tray ---------------- */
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
  const memPct = totalMem > 0 ? Math.round((1 - freeMem / totalMem) * 1000) / 10 : 0;
  send('sys:stats', { cpu: Math.round(cpu * 10) / 10, memUsed: totalMem - freeMem, memTotal: totalMem, memPct });
}, 1500);

/* ================= IPC: app / window / store ================= */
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
handle(CH.WIN.THUMBNAIL, async (e, rect) => {
  const w = senderWindow();
  if (!w) return null;
  try {
    const cr = windowSecurity.clampCaptureRect(w.getContentSize(), rect);
    if (cr.invalid) return null;
    const img = await w.webContents.capturePage(cr.opts);
    if (!img || img.isEmpty()) return null;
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
handle(CH.STORE.HEALTH, () => ({
  ok: !storeLoadFailed,
  corruptCopy: storeCorruptCopy,
  file: storeFile(),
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
  StoreSchema.writableKeyParts(key);
  /* superDropApps 子路径拒绝、整表写入先经白名单归一化（防绕过 UI 注入）。 */
  val = SuperDropPrefs.normalizeStoreWrite(key, val);
  const r = storeSet(key, val);
  if (typeof key === 'string' && key.startsWith('settings.prefs')) broadcastUiPrefs();
  return r;
});
let toolWindows = [];

function openToolWindow(toolId) {
  if (!toolId || typeof toolId !== 'string') throw new Error('缺少工具 id');
  for (const w of toolWindows) {
    if (w && !w.isDestroyed() && w.__heheToolId === toolId) {
      try { if (w.isMinimized()) w.restore(); w.focus(); } catch (e) {}
      return { focused: true, id: w.id };
    }
  }
  const packagedArg = '--hehe-packaged=' + (app.isPackaged ? '1' : '0');
  const w = new BrowserWindow({
    width: 900, height: 640, minWidth: 560, minHeight: 420,
    frame: false, show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#202020' : '#F2F3F5',
    icon: path.join(__dirname, 'assets', 'icon.png'),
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
  let wcId = null;
  try { wcId = w.webContents.id; } catch (e) { wcId = null; }
  w.loadFile('index.html', { query: { tool: toolId, standalone: '1' } });
  WindowShow.showWhenReady(w);
  w.on('closed', () => {
    toolWindows = toolWindows.filter((x) => x !== w);
    const killed = jobs.cancelOwnedBy(wcId);
    if (killed > 0) console.warn('[job] 独立窗口关闭，已取消它启动的 ' + killed + ' 个任务');
  });
  toolWindows.push(w);
  return { focused: false, id: w.id };
}

handle(CH.APP.OPEN_TOOL_WINDOW, (e, toolId) => openToolWindow(toolId));
handle(CH.APP.SET_THEME, (e, mode) => {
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

// eslint-disable-next-line no-unused-vars -- 只写不读：各 ipc 模块通过 setLatestCancelable 回调写入，静态分析看不到闭包写入
let latestCancelable = null;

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
function beginFactoryReset() {
  flushStoreSync();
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

const copyTreeImpl = copyTree;

function psSingleQuote(s) { return "'" + String(s).replace(/'/g, "''") + "'"; }

/* ================= IPC: 开发环境（便携运行时） ================= */
require('./ipc/env-manager')(ipcCtx, {
  handle, send, jobs,
  nextJobSeq: () => ++jobSeq,
  setLatestCancelable: (fn) => { latestCancelable = fn; },
  downloadToFile,
  userDataDir: () => app.getPath('userData'),
  runCmd, storeGet, storeSet, psSingleQuote, moveFile,
});

/* ================= IPC: exec / process ================= */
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

let snipWin = null;
let snipSrcFile = null;

const ACCENT_IDS = ['polar', 'mist', 'jade', 'violet', 'rose', 'gold', 'teal', 'sand', 'mono'];
let currentAccent = 'polar';
function auxWindows() {
  const list = [];
  const rw = windowManagerIpc.getRulerWin();
  if (rw && !rw.isDestroyed()) list.push(rw);
  for (const bw of windowManagerIpc.pinWindows()) if (bw && !bw.isDestroyed()) list.push(bw);
  if (snipWin && !snipWin.isDestroyed()) list.push(snipWin);
  return list;
}
function broadcastAccent(id) {
  for (const w of auxWindows()) {
    try { w.webContents.send('aux:accent', id); } catch (e) {}
  }
}
handle(CH.APP.SET_ACCENT, (e, id) => {
  const accent = ACCENT_IDS.indexOf(id) !== -1 ? id : 'polar';
  currentAccent = accent;
  broadcastAccent(accent);
  broadcastUiPrefs();
  return accent;
});

/* 屏幕/剪贴板/农历/二维码已拆到 ipc/system-basics.js。 */
require('./ipc/system-basics')({ handle, ps, screen, desktopCapturer, clipboard, nativeImage, solarlunar });

const mediaIpc = require('./ipc/media-ffmpeg')(ipcCtx, {
  handle,
  send,
  runCmd,
  pathExists,
  shortErr,
  fmtErr,
  storeGet,
  storeSet,
  moveFile,
  uniqueTarget,
  setLatestCancelable: (fn) => { latestCancelable = fn; },
  /* app.getPath 只能在主进程取；这两个取值与搬走前的调用完全等价。 */
  tempDir: () => app.getPath('temp'),
  userDataDir: () => app.getPath('userData'),
  pathGuard,
  tempNames,
  targetSize,
  AdmZip,
  downloadToFile,
});
void mediaIpc;

/* ================= Office 文档转换（LibreOffice  Office COM 双引擎） ================= */
require('./ipc/office-convert')({
  handle, runCmd, fmtErr, pathExists, ps,
  tempNames, uniqueTarget, moveFile,
});

/* 右键菜单管理已拆到 ipc/context-menu.js；注册表路径白名单也在该模块内。 */
require('./ipc/context-menu')({ handle, runCmd });

/* ================= 全局文件搜索（NTFS USN 索引  es.exe  快速扫描） ================= */
const fileSearchIpc = require('./ipc/file-search')({
  handle, send, runCmd, ps, spawnDetached, jobs,
  jobSeqRef: {
    get: () => jobSeq,
    inc: () => ++jobSeq,
  },
  setLatestCancelable: (fn) => { latestCancelable = fn; },
});

require('./ipc/content-search')({
  handle, jobs, send, walkDir, fsp, RegexWorker, searchLines,
  nextJobSeq: () => ++jobSeq,
  setLatestCancelable: (fn) => { latestCancelable = fn; },
});
/* 标尺/贴图窗口与通用窗口管理共用 ipc/window-manager.js。 */
const windowManagerIpc = require('./ipc/window-manager')({
  handle, ps, makeCached, BrowserWindow, path, __dirname, app, screen, hardenWindow, prefsGet,
  nativeImage, tempNames, fs,
  getAccent: () => currentAccent, getLang: () => uiLang,
});
const { createPinWindow } = windowManagerIpc;
/* 已搬出的文件占用/链接/目录搬家/ACL 设计说明存档在 docs/legacy-main-notes.md；main.js 不再保留无对应实现的死注释。 */

function shortErr(err) {
  const code = String((err && err.code) || '').trim();
  const msg = String((err && err.message) || err || '').replace(/\s+/g, ' ').trim();
  const head = msg.length > 100 ? msg.slice(0, 100) + '…' : msg;
  return code && msg.indexOf(code) === -1 ? code + ' ' + head : head;
}

require('./ipc/seven-zip')({
  handle,
  runCmd,
});

/* ================= IPC: WiFi / TTS / 服务与电源（已搬到 ipc/system-tools.js） ================= */
const systemToolsIpc = require('./ipc/system-tools')({
  handle, ps, runCmd, jobs, send, spawn, spawnDetached,
  nextJobSeq: () => ++jobSeq,
  path, fsp, crypto, pathGuard, tempNames, writeFileAtomic, pathExists, makeCached,
  dangerousEnabled, dangerousDenied,
});

/* ================= IPC: 区域截图 + 标注（已搬到 ipc/snip.js）================= */
const snipIpc = require('./ipc/snip')({
  handle, send, createPinWindow, hardenWindow,
  snipWinRef: { get: () => snipWin, set: (v) => { snipWin = v; } },
  snipSrcFileRef: { get: () => snipSrcFile, set: (v) => { snipSrcFile = v; } },
  currentAccent: () => currentAccent,
  uiLang: () => uiLang,
  winRef: { get: () => win },
});
/* 取回被其他域共用的实现（见模块头注释） */
const { snipStart, pinClipboardImage, snipTmp } = snipIpc;
function downloadToFile(url, dest, id, ctrl, label) { return downloadLib.download(url, dest, id, ctrl, label, { send }); }
/* ================= 检查更新（GitHub Releases；NSIS 安装版走 electron-updater） ================= */
const updateIpc = require('./ipc/update')({
  handle, send, prefsGet, psSingleQuote, spawnDetached, storeGet, storeSet, jobs,
  nextJobSeq: () => ++jobSeq,
  setLatestCancelable: (fn) => { latestCancelable = fn; },
  crashLogDir,
  isQuittingRef: {
    get: () => isQuitting,
    set: (v) => { isQuitting = v; },
  },
});
/* 取回被其他域共用的实现（见模块头注释） */
const { updateCheckImpl, autoUpdateMaybeDownload } = updateIpc;

/* ================= 周期任务（主进程持久化调度） ================= */
const schedulerIpc = require('./ipc/scheduler')({
  handle, send, storeGet, storeSet,
  fmtErr, spawnDetached, isOwnTempName, dirSizeFast, copyTreeImpl,
});
const { armAllSchedules, armOnceAll } = schedulerIpc;

/* ================= 笔记 PDF / 剪贴板图片 / Win11 右键菜单（已搬到 ipc/system-extra.js） ================= */
require('./ipc/system-extra')({
  handle, app, BrowserWindow, dialog, hardenWindow, senderWindow,
  pathGuard, fs, fsp, path, writeFileAtomic, runCmd, spawnDetached, nativeImage,
});

const aclLinks = require('./ipc/dir-acl-links')(ipcCtx, {
  handle,
  send,
  ps,
  runCmd,
  pathExists,
  shortErr,
  PS_PATH_BATCH,
  killProc: killProcessChecked,
});
const isRunningAsAdmin = aclLinks.isRunningAsAdmin;

/* ================= IPC: system（系统信息）================= */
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
const warmUpNow = require('./lib/warmup')({ storeGet, warmUp, sysInfoIpc, fileSearchIpc, windowManagerIpc, systemToolsIpc });

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {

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

  function markCrashSession() {
    if (process.env.HEHE_SMOKE) return;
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

  function scheduleStartupSweeps() {
    setTimeout(() => {
      Promise.all([sweepTempFiles(), sweepClipImages(), sweepPreviewTmp()])
        .then(([n1, n2, n3]) => { if (n1 || n2 || n3) console.log('[sweep] 清理临时文件', n1, '个，孤儿剪贴板图片', n2, '个，预览转换产物', n3, '个'); })
        .catch(() => {});
    }, 4000);
  }

  function armStartupSchedules() {
    if (win && !win.webContents.isLoading()) {
      armAllSchedules();
    } else if (win) {
      win.webContents.once('did-finish-load', () => { try { armAllSchedules(); } catch (e) {} });
    }
    try { armOnceAll(); } catch (e) { console.warn('[sched] 一次性定时恢复失败：', fmtErr(e)); }
  }

  function scheduleStartupUpdateCheck() {
    if (prefsGet('updateCheckOnStart') !== true) return;
    setTimeout(() => {
      try {
        updateCheckImpl({ force: false }).then((r) => {
          if (r && r.hasUpdate) send('update:available', r);
          if (r && r.hasUpdate) autoUpdateMaybeDownload(r);
        }).catch((e) => { console.log('[update] 启动自动检查失败（静默）', e && e.message); });
      } catch (e) { /* 不阻塞启动 */ }
    }, 8000);
  }

  app.whenReady().then(() => {
    bootMark('app-ready');
    markCrashSession();
    loadStore();
    bootMark('store-loaded');
    const bootTheme = storeGet('settings.theme', 'system');
    nativeTheme.themeSource = (bootTheme === 'light' || bootTheme === 'dark' || bootTheme === 'system') ? bootTheme : 'system';
    createSplash();
    splashSend('splash:step', { pct: 62, label: '读取配置…' });
    createWindow();
    splashSend('splash:step', { pct: 70, label: '加载界面…' });
    createTray();
    scheduleStartupSweeps();
    applyHotkey(storeGet('settings.hotkey', 'Alt+Shift+H'));
    armStartupSchedules();
    scheduleStartupUpdateCheck();
    if (process.env.HEHE_SMOKE) {
      runSmokeTest({ win, app, BrowserWindow, hardenWindow });
    }
    if (process.env.HEHE_SHOT) require('./lib/dev-shot')({ win, app, path, fs, __dirname });
  });
  app.on('before-quit', () => { isQuitting = true; destroySplash(); });
  app.on('will-quit', () => {
    try { crashLog.clearMarker(crashLogDir()); } catch (err) {}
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

function recordCrash(kind, payload) {
  try {
    const entry = crashLog.formatEntry(kind, payload, {
      tempDir: os.tmpdir(),
      user: (() => { try { return os.userInfo().username; } catch (e) { return ''; } })()
    });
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

process.on('uncaughtException', (err) => {
  // 先落盘再决定后续：写日志可能失败，但不能因为失败就丢掉原始错误信息
  recordCrash('uncaughtException', { err: err });
  console.error('uncaught', err);
});

process.on('unhandledRejection', (reason) => {
  recordCrash('unhandledRejection', { err: reason });
  console.error('unhandledRejection', reason);
});
