/* 设计说明与历史注记见 docs/dev-notes/main.md */
'use strict';
const bootMarks = require('./lib/boot-marks').create({
  t0: Date.now(),
  file: process.env.HEHE_BOOTTIME || null,
});
const bootMark = bootMarks.mark;
bootMark('main-start');
const startupProfiler = require('./lib/startup-profiler');
startupProfiler.installLoadProfiler({ root: __dirname });
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, nativeImage, Tray, Menu, screen, globalShortcut, nativeTheme, desktopCapturer, session } = require('electron');
bootMark('electron-loaded');
/* 冒烟/隐藏窗口模式禁用 Chromium 后台节流，避免逐工具页的 setTimeout(0) 被拉到 1s 级导致冒烟超时。 */
if (process.env.HEHE_SMOKE) {
  app.commandLine.appendSwitch('disable-background-timer-throttling');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
}
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
/* 非首屏必需的主进程模块延迟到首次使用时再 require：启动阶段少解析/执行一批
 * 只在 IPC 处理、托盘创建或空闲清扫时才会调用的模块。保留箭头内的 require 写法，
 * 便于测试与静态检查仍能定位依赖来源。 */
function lazyModule(loader) {
  let cache = null;
  const bound = new Map();
  const load = () => cache || (cache = loader());
  return new Proxy({}, {
    get(_, key) {
      const m = load();
      const v = m[key];
      if (typeof v !== 'function') return v;
      let f = bound.get(key);
      if (!f) { f = v.bind(m); bound.set(key, f); }
      return f;
    },
    has(_, key) { return key in load(); },
    ownKeys() { return Reflect.ownKeys(load()); },
    getOwnPropertyDescriptor(_, key) {
      const d = Object.getOwnPropertyDescriptor(load(), key);
      return d ? Object.assign({}, d, { configurable: true }) : undefined;
    },
  });
}
const downloadLib = lazyModule(() => require('./lib/download'));
const archiveGuard = lazyModule(() => require('./lib/archive-guard'));
const ClipThumbs = lazyModule(() => require('./lib/clip-thumbs')); // 剪贴板历史缩略图路径/清扫
const targetSize = lazyModule(() => require('./lib/target-size'));     // 目标体积压缩的多轮逼近算法
const pathGuard = lazyModule(() => require('./lib/path-guard'));       // 破坏性操作的路径安全网（删/写/覆盖）
const windowSecurity = require('./lib/window-security');
const SuperDropPrefs = lazyModule(() => require('./lib/super-drop-prefs'));
const fsOps = lazyModule(() => require('./lib/fs-ops'));               // 唯一名/临时名等文件命名纯逻辑
const storeMigrations = lazyModule(() => require('./lib/store-migrations')); // store 版本号与逐版本迁移（纯函数）
const TrayActions = lazyModule(() => require('./lib/tray-actions')); // 托盘快捷项清单（主进程/设置页共用）
const TrayMenu = lazyModule(() => require('./lib/tray-menu')); // 托盘菜单创建（Electron 依赖由调用方注入）
const bootSnapshot = require('./lib/boot-snapshot'); // 首帧前一次取回设置/数据/高危状态
const WindowShow = require('./lib/window-show');      // 主窗/启动窗显示顺序与测试隐藏策略
const mojibake = lazyModule(() => require('./lib/mojibake'));           // 乱码识别与编码探测（纯逻辑）
const tempNames = require('./lib/temp-names');
const jobQueue = lazyModule(() => require('./lib/job-queue'));
const crashLog = require('./lib/crash-log');
const ownFiles = lazyModule(() => require('./lib/own-files'));   // 「本应用自己产出的文件」登记表
const CH = require('./lib/channels').CHANNELS;   // IPC 通道名唯一来源
const { makeCached, warmUp } = require('./lib/query-cache');
const runSmokeTest = (opts) => require('./lib/smoke-test').runSmokeTest(opts);
const { OwnerJobMap } = require('./lib/job-owner');   // 任务归属（谁发起的、关窗时清账）
const { createTaskCenter, createProgressCoalescer, reportJobProgress } = require('./lib/task-center'); // 统一任务中心与进度合并
const JobProgress = require('./lib/job-progress'); // job:progress → 0~100 纯函数
const { pickSendTarget } = require('./lib/ipc-route'); // 推送发给谁（三档判据，纯函数）
const toolNames = lazyModule(() => require('./lib/tool-names'));      // 工具 id → 中英文名（独立窗口标题用）
const RegexWorker = lazyModule(() => require('./lib/regex-worker'));  // 正则放进 worker_threads 跑（可超时 terminate）
const searchLines = lazyModule(() => require('./lib/search-lines'));   // 匹配偏移 → 行号/行文本（纯函数）
const createStoreRuntime = require('./main/store-runtime');
const createIpcRuntime = require('./main/ipc-runtime');
const createDangerGates = require('./main/danger-gates');
const createWindowShell = require('./main/window-shell');
const createDesktop = require('./main/desktop');
const registerIpc = require('./main/ipc-register');
const createSweeps = require('./main/sweeps');
const startLifecycle = require('./main/lifecycle');
const { runCmd, ps, psSoft, pathExists, uniqueTarget, moveFile, isOwnTempName, PS_PATH_BATCH } = require('./main/system-helpers');
bootMark('deps-loaded');

const isMac = process.platform === 'darwin';
const isWin = process.platform === 'win32';
const appDir = __dirname;
let jobSeq = 0;
let lastProcSnap = null;
let lastSessionCrashed = false;
let currentSenderFn = () => null;
const jobs = new OwnerJobMap(() => {
  const s = currentSenderFn();
  return (s && typeof s.id === 'number') ? s.id : null;
});
const progressCoalescer = createProgressCoalescer({
  intervalMs: 100,
  emit: (data) => { if (ipcRuntime) ipcRuntime.send('job:progress', data); },
});
const taskCenter = createTaskCenter({
  maxConcurrent: 8,
  progressIntervalMs: 100,
  onEvent: (ev) => {
    if (ev.type === 'task:state' && ev.task.state !== 'queued' && ev.task.state !== 'running') {
      /* 正常完成先把最后一笔合并中的进度发出去再封存；取消/失败/超时才丢弃未发进度。 */
      if (ev.task.state === 'succeeded' && typeof progressCoalescer.finish === 'function') progressCoalescer.finish(ev.task.id);
      else progressCoalescer.drop(ev.task.id);
    }
  },
});
if (typeof jobs.attachCenter === 'function') jobs.attachCenter(taskCenter);

/* ---------------- 运行时装配 ---------------- */
let ipcRuntime = null;
let dangerGates = null;
let windowShell = null;
let desktop = null;
let ipcReg = null;
let warmUpRun = () => {};
const send = (ev, data) => {
  if (ev === 'job:progress') {
    reportJobProgress(taskCenter, JobProgress.percentOf, data);
    progressCoalescer.push(data);
    return;
  }
  if ((ev === 'job:exit' || ev === 'job:stream') && data && typeof data === 'object'
    && typeof data.id === 'string') {
    progressCoalescer.flush(data.id);
  }
  ipcRuntime.send(ev, data);
};
const storeRuntime = createStoreRuntime({
  app, path, send,
  fmtErr: (e) => (e && e.message) || String(e),
  CH,
});
const crashLogDir = () => path.join(app.getPath('userData'), 'logs');
const {
  StoreSchema, storeFile, loadStore, flushStore,
  storeGet, storeSet, prefsGet, beginFactoryReset, endFactoryReset,
} = storeRuntime;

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

ipcRuntime = createIpcRuntime({
  ipcMain, windowSecurity, pickSendTarget, CH, appDir,
  getWin: () => (windowShell ? windowShell.getWin() : null),
  getJobs: () => jobs,
  nextJobSeq: () => ++jobSeq,
  getIsWin: () => isWin,
  getIsMac: () => isMac,
  getUiLang: () => (desktop ? desktop.getUiLang() : 'zh'),
  getAccent: () => (ipcReg ? ipcReg.getAccent() : 'polar'),
  getStorePrefs: () => storeGet('settings.prefs', null),
  getToolWindows: () => (ipcReg ? ipcReg.toolWindows : []),
  getAuxWindows: () => (ipcReg && ipcReg.auxWindows ? ipcReg.auxWindows() : []),
  getNativeTheme: () => nativeTheme,
  dangerousEnabled: (c) => dangerGates.dangerousEnabled(c),
  dangerousDenied: (c) => dangerGates.dangerousDenied(c),
  dangerousDeniedAdvice: (c) => dangerGates.dangerousDeniedAdvice(c),
  getCapGatedChannels: () => dangerGates.CAP_GATED_CHANNELS,
});
currentSenderFn = ipcRuntime.currentSender;
const { handle, als, currentSender, ipcCtx, fmtErr, broadcastUiPrefs } = ipcRuntime;

dangerGates = createDangerGates({
  handle, CH, storeGet, storeSet,
  getUiLang: () => (desktop ? desktop.getUiLang() : 'zh'),
});
const {
  DANGEROUS_CAP_IDS, DANGEROUS_CAPS, DANGEROUS_POWER_ACTIONS,
  TOOL_DANGEROUS_CAPS, GATE_TEXT, dangerousEnabled, dangerousDenied, capText,
} = dangerGates;

let homeInteractiveSeen = false;
const homeInteractiveWaiters = [];
const notifyHomeInteractive = () => {
  if (homeInteractiveSeen) return;
  homeInteractiveSeen = true;
  for (const fn of homeInteractiveWaiters.splice(0)) {
    try { fn(); } catch (e) { /* 单个延后任务失败不能影响首屏 */ }
  }
};
const onHomeInteractiveReady = (fn) => {
  if (homeInteractiveSeen) { try { fn(); } catch (e) {} return; }
  homeInteractiveWaiters.push(fn);
};
const homeInteractiveFallback = setTimeout(notifyHomeInteractive, 3000);
if (homeInteractiveFallback && typeof homeInteractiveFallback.unref === 'function') homeInteractiveFallback.unref();

windowShell = createWindowShell({
  app, BrowserWindow, Menu, nativeTheme, screen, path, appDir,
  windowSecurity, WindowShow, crashLog, bootMark, send, fmtErr: ipcRuntime.fmtErr, recordCrash,
  storeGet, getJobs: () => jobs,
  getTray: () => (desktop ? desktop.getTray() : null),
  getQuitting: () => (desktop ? desktop.getQuitting() : false),
  getUiLang: () => (desktop ? desktop.getUiLang() : 'zh'),
  warmUpNow: () => warmUpRun(),
  onHomeInteractive: notifyHomeInteractive,
});
const { createSplash, destroySplash, splashSend, hardenWindow, createWindow, showMainWindow, getWin } = windowShell;

desktop = createDesktop({
  app, Tray, Menu, globalShortcut, clipboard, os, path, appDir, CH, TrayActions, TrayMenu, handle, fsp,
  storeGet, storeSet, send, broadcastUiPrefs, showMainWindow,
  snipStart: (...a) => ipcReg.snipStart(...a),
  pinClipboardImage: (...a) => ipcReg.pinClipboardImage(...a),
  snipTmp: (...a) => ipcReg.snipTmp(...a),
  getWin,
});

ipcReg = registerIpc({
  app, BrowserWindow, dialog, shell, clipboard, nativeImage, screen, nativeTheme, desktopCapturer, session,
  path, fs, fsp, os, crypto, spawn, runCmd, ps, fmtErr, send, handle, ipcCtx, als, currentSender,
  jobs, nextJobSeq: () => ++jobSeq,
  jobSeqRef: { get: () => jobSeq, inc: () => ++jobSeq },
  jobQueue, OwnerJobMap, pathGuard, tempNames, fsOps, archiveGuard, uniqueTarget,
  isOwnTempName, pathExists, moveFile, targetSize, prefsGet, storeGet, storeSet, StoreSchema,
  assertWritable: () => storeRuntime.assertWritable(),
  storeFile, storeMigrations, flushStore, beginReset: beginFactoryReset, endReset: endFactoryReset,
  getStoreDiagnostics: () => storeRuntime.diagnostics(), getStoreData: () => storeRuntime.getStoreData(),
  getWin, getUiLang: () => desktop.getUiLang(), getLastSessionCrashed: () => lastSessionCrashed,
  lastProcSnapRef: { get: () => lastProcSnap, set: (v) => { lastProcSnap = v; } },
  isQuittingRef: { get: () => desktop.getQuitting(), set: (v) => desktop.setQuitting(v) },
  hardenWindow, broadcastUiPrefs, WindowShow,
  applyHotkey: (acc) => desktop.applyHotkey(acc), isWin, isMac, cpuCoreCount: desktop.cpuCoreCount,
  capText, ownFiles, crashLog, crashLogDir, makeCached, downloadLib, bootMarks, bootSnapshot,
  windowSecurity, SuperDropPrefs, toolNames, mojibake, RegexWorker, searchLines, CH,
  DANGEROUS_CAP_IDS, DANGEROUS_CAPS, DANGEROUS_POWER_ACTIONS, TOOL_DANGEROUS_CAPS,
  dangerousEnabled, dangerousDenied, GATE_TEXT, spawnDetached: require('./lib/spawn-detached').spawnDetached,
  appDir, PS_PATH_BATCH, psSoft,
});

/* 系统主题变化时广播到渲染端（跟随系统模式下同步深浅色） */
nativeTheme.on('updated', () => {
  send('settings.theme-changed', nativeTheme.shouldUseDarkColors);
});

const sweeps = createSweeps({
  app, fsp, path, ClipThumbs, isOwnTempName, storeGet,
  isStoreLoadFailed: () => storeRuntime.diagnostics().loadFailed,
});
warmUpRun = require('./lib/warmup')({
  storeGet, warmUp,
  sysInfoIpc: ipcReg.sysInfoIpc, fileSearchIpc: ipcReg.fileSearchIpc,
  windowManagerIpc: ipcReg.windowManagerIpc, systemToolsIpc: ipcReg.systemToolsIpc,
  fileActionsIpc: ipcReg.fileActionsIpc,
});

startLifecycle({
  app, process, BrowserWindow, path, fs, appDir, nativeTheme, globalShortcut,
  crashLog, crashLogDir, recordCrash, runSmokeTest, bootMark,
  loadStore, storeGet, storeSet, flushStore, prefsGet,
  createSplash, splashSend, createWindow, destroySplash, hardenWindow,
  scheduleStartupSweeps: sweeps.scheduleStartupSweeps,
  createTray: desktop.createTray, applyHotkey: desktop.applyHotkey,
  armAllSchedules: ipcReg.armAllSchedules, armOnceAll: ipcReg.armOnceAll,
  recoverPendingTx: ipcReg.recoverPendingTx,
  updateCheckImpl: ipcReg.updateCheckImpl, autoUpdateMaybeDownload: ipcReg.autoUpdateMaybeDownload,
  jobs, showMainWindow, send, getWin,
  setLastSessionCrashed: (v) => { lastSessionCrashed = v; },
  setQuitting: desktop.setQuitting, fmtErr,
  onHomeInteractiveReady,
});
