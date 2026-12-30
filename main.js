/* 设计说明与历史注记见 docs/dev-notes/main.md */
'use strict';
Object.defineProperty(exports, "__esModule", { value: true });
const bootMarks = require('./lib/boot-marks').create({
    t0: Date.now(),
    file: process.env.HEHE_BOOTTIME || null,
});
const bootMark = bootMarks.mark;
bootMark('main-start');
const startupProfiler = require('./lib/startup-profiler');
startupProfiler.installLoadProfiler({});
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, nativeImage, Tray, Menu, screen, globalShortcut, nativeTheme, desktopCapturer, session } = require('electron');
bootMark('electron-loaded');
/* 尽早切换 userData：等到 app ready 前后再改路径会触发 Chromium profile 重新初始化，
 * 实测额外拖慢 whenReady 约 50–60ms；测试/基准用 HEHE_TEST_DATA 隔离数据目录。 */
if (process.env.HEHE_TEST_DATA)
    app.setPath('userData', process.env.HEHE_TEST_DATA);
/* 冒烟/隐藏窗口基准禁用 Chromium 后台节流：冒烟按 setTimeout(0) 巡检页面，
 * 隐藏窗口基准需要可测的 rAF 点击反馈；否则可见窗口的 16ms 反馈在隐藏窗口会被拉到 ~1s。 */
if (process.env.HEHE_SMOKE || process.env.HEHE_BENCH) {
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
        get(_target, key) {
            const m = load();
            const v = m[key];
            if (typeof v !== 'function')
                return v;
            let f = bound.get(key);
            if (!f) {
                f = v.bind(m);
                bound.set(key, f);
            }
            return f;
        },
        has(_target, key) { return key in load(); },
        ownKeys() { return Reflect.ownKeys(load()); },
        getOwnPropertyDescriptor(_target, key) {
            const d = Object.getOwnPropertyDescriptor(load(), key);
            return d ? Object.assign({}, d, { configurable: true }) : undefined;
        },
    });
}
const downloadLib = lazyModule(() => require('./lib/download'));
const archiveGuard = lazyModule(() => require('./lib/archive-guard'));
const ClipThumbs = lazyModule(() => require('./lib/clip-thumbs')); // 剪贴板历史缩略图路径/清扫
const targetSize = lazyModule(() => require('./lib/target-size')); // 目标体积压缩的多轮逼近算法
const pathGuard = lazyModule(() => require('./lib/path-guard')); // 破坏性操作的路径安全网（删/写/覆盖）
const windowSecurity = lazyModule(() => require('./lib/window-security'));
const SuperDropPrefs = lazyModule(() => require('./lib/super-drop-prefs'));
const fsOps = lazyModule(() => require('./lib/fs-ops')); // 唯一名/临时名等文件命名纯逻辑
const storeMigrations = lazyModule(() => require('./lib/store-migrations')); // store 版本号与逐版本迁移（纯函数）
const TrayActions = lazyModule(() => require('./lib/tray-actions')); // 托盘快捷项清单（主进程/设置页共用）
const TrayMenu = lazyModule(() => require('./lib/tray-menu')); // 托盘菜单创建（Electron 依赖由调用方注入）
/** @type {typeof import('./lib/boot-snapshot')} */
const bootSnapshot = lazyModule(() => require('./lib/boot-snapshot')); // 首帧前一次取回设置/数据/高危状态
const WindowShow = require('./lib/window-show'); // 主窗/启动窗显示顺序与测试隐藏策略
const mojibake = lazyModule(() => require('./lib/mojibake')); // 乱码识别与编码探测（纯逻辑）
const tempNames = lazyModule(() => require('./lib/temp-names'));
const jobQueue = lazyModule(() => require('./lib/job-queue'));
const crashLog = require('./lib/crash-log');
const ownFiles = lazyModule(() => require('./lib/own-files')); // 「本应用自己产出的文件」登记表
const CH = require('./lib/channels').CHANNELS; // IPC 通道名唯一来源
const { makeCached, warmUp } = require('./lib/query-cache');
const runSmokeTest = (opts) => require('./lib/smoke-test').runSmokeTest(opts);
const { OwnerJobMap } = require('./lib/job-owner'); // 任务归属（谁发起的、关窗时清账）
const { createTaskCenter, createProgressCoalescer, reportJobProgress } = require('./lib/task-center'); // 统一任务中心与进度合并
const JobProgress = require('./lib/job-progress'); // job:progress → 0~100 纯函数
const { pickSendTarget } = require('./lib/ipc-route'); // 推送发给谁（三档判据，纯函数）
const toolNames = lazyModule(() => require('./lib/tool-names')); // 工具 id → 中英文名（独立窗口标题用）
const RegexWorker = lazyModule(() => require('./lib/regex-worker')); // 正则放进 worker_threads 跑（可超时 terminate）
const searchLines = lazyModule(() => require('./lib/search-lines')); // 匹配偏移 → 行号/行文本（纯函数）
const createStoreRuntime = require('./main/store-runtime');
const createIpcRuntime = require('./main/ipc-runtime');
const createDangerGates = require('./main/danger-gates');
const createWindowShell = require('./main/window-shell');
const createDesktop = require('./main/desktop');
/* 200+ 个 IPC 通道的装配约 110ms：只在创建主窗后调用，主进程先建窗，
 * 让渲染进程启动与 IPC 注册并行，不必等全部 handler 注册完才建窗。 */
let registerIpc = null;
const createSweeps = require('./main/sweeps');
const startLifecycle = require('./main/lifecycle');
const { createStartupDefer, createHomeInteractiveGate } = require('./main/startup-defer');
const systemHelpers = /** @type {typeof import('./main/system-helpers')} */ (lazyModule(() => require('./main/system-helpers')));
bootMark('deps-loaded');
const isMac = process.platform === 'darwin';
const isWin = process.platform === 'win32';
const appDir = __dirname;
let jobSeq = 0, lastProcSnap = null, lastSessionCrashed = false;
let currentSenderFn = () => null;
const jobs = new OwnerJobMap(() => {
    const s = currentSenderFn();
    return (s && typeof s.id === 'number') ? s.id : null;
});
const progressCoalescer = createProgressCoalescer({
    intervalMs: 100,
    emit: (data) => { if (ipcRuntime)
        ipcRuntime.send('job:progress', data); },
});
const taskCenter = createTaskCenter({
    maxConcurrent: 8,
    progressIntervalMs: 100,
    onEvent: (ev) => {
        if (ev.type === 'task:state' && ev.task.state !== 'queued' && ev.task.state !== 'running') {
            /* 正常完成先把最后一笔合并中的进度发出去再封存；取消/失败/超时才丢弃未发进度。 */
            if (ev.task.state === 'succeeded' && typeof progressCoalescer.finish === 'function')
                progressCoalescer.finish(ev.task.id);
            else
                progressCoalescer.drop(ev.task.id);
        }
    },
});
if (typeof jobs.attachCenter === 'function')
    jobs.attachCenter(taskCenter);
/* ---------------- 运行时装配 ---------------- */
let ipcRuntime = null;
let dangerGates = null;
let windowShell = null;
let desktop = null;
let ipcReg = null;
let warmUpRun = () => { };
const errMsg = (e) => {
    const m = e?.message;
    return typeof m === 'string' && m ? m : String(e);
};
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
    fmtErr: errMsg,
    CH,
});
const crashLogDir = () => path.join(app.getPath('userData'), 'logs');
const { StoreSchema, storeFile, loadStore, flushStore, storeGet, storeSet, prefsGet, beginFactoryReset, endFactoryReset, } = storeRuntime;
function recordCrash(kind, payload) {
    try {
        const entry = crashLog.formatEntry(kind, payload, {
            tempDir: os.tmpdir(),
            user: (() => { try {
                return os.userInfo().username;
            }
            catch (e) {
                return '';
            } })()
        });
        const keepMax = prefsGet('crashLogKeep');
        const ok = crashLog.append(crashLogDir(), entry, { keepMax });
        // 写盘失败时至少退回 console —— 开发态（npm start）还看得见
        if (!ok)
            console.error('[crash-log]', kind, payload && payload.err);
        return ok;
    }
    catch (e) {
        // 记录日志本身失败绝不能再抛出，否则会形成异常循环
        console.error('[crash-log] 写入失败', errMsg(e));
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
bootMark('ipc-runtime-ready');
currentSenderFn = ipcRuntime.currentSender;
const { handle, als, currentSender, fmtErr, broadcastUiPrefs } = ipcRuntime;
dangerGates = createDangerGates({
    handle, CH, storeGet, storeSet,
    getUiLang: () => (desktop ? desktop.getUiLang() : 'zh'),
});
const { DANGEROUS_CAP_IDS, DANGEROUS_CAPS, DANGEROUS_POWER_ACTIONS, TOOL_DANGEROUS_CAPS, GATE_TEXT, dangerousEnabled, dangerousDenied, capText, } = dangerGates;
bootMark('danger-gates-ready');
/* 启动快照不依赖 IPC 全量装配，建窗前先注册，让 preload/渲染层尽早取回首屏数据。 */
const storeHealthReport = () => {
    const diag = storeRuntime.diagnostics();
    return {
        ok: !diag.loadFailed,
        corruptCopy: diag.corruptCopy,
        file: storeFile(),
        writeBlocked: diag.loadFailed,
        reason: diag.loadFailed ? (diag.futureVersion ? 'future' : 'corrupt') : '',
        futureVersion: diag.futureVersion || 0,
        schemaVersion: /** @type {{ CURRENT_SCHEMA_VERSION: number }} */ (storeMigrations).CURRENT_SCHEMA_VERSION,
    };
};
let bootSnapshotHandler = null;
handle(CH.BOOT.SNAPSHOT, (e, ...args) => (bootSnapshotHandler || (bootSnapshotHandler = bootSnapshot.handler({
    get: storeGet, capIds: [...DANGEROUS_CAP_IDS], caps: DANGEROUS_CAPS,
    isEnabled: dangerousEnabled, toolCaps: TOOL_DANGEROUS_CAPS, health: storeHealthReport,
})))(e, ...args));
const homeInteractive = createHomeInteractiveGate();
homeInteractive.armFallback(3000);
windowShell = createWindowShell({
    app, BrowserWindow, Menu, nativeTheme, screen, path, appDir,
    windowSecurity, WindowShow, crashLog, bootMark, send, fmtErr: ipcRuntime.fmtErr, recordCrash,
    storeGet, getJobs: () => jobs,
    getTray: () => (desktop ? desktop.getTray() : null),
    getQuitting: () => (desktop ? desktop.getQuitting() : false),
    getUiLang: () => (desktop ? desktop.getUiLang() : 'zh'),
    warmUpNow: () => startupDefer.run(() => warmUpRun()),
    onHomeInteractive: homeInteractive.notify,
});
const { createSplash, destroySplash, splashSend, hardenWindow, createWindow, showMainWindow, getWin } = windowShell;
bootMark('window-shell-ready');
desktop = createDesktop({
    app, Tray, Menu, globalShortcut, clipboard, os, path, appDir, CH, TrayActions, TrayMenu, handle, fsp,
    storeGet, storeSet, send, broadcastUiPrefs, showMainWindow,
    snipStart: (...a) => ipcReg.snipStart(...a),
    pinClipboardImage: (...a) => ipcReg.pinClipboardImage(...a),
    snipTmp: (...a) => ipcReg.snipTmp(...a),
    getWin,
});
bootMark('desktop-ready');
let sweeps = null;
const startupDefer = createStartupDefer();
/* 主窗创建后立刻调用：此时渲染进程已在独立进程里启动，这里同步注册剩余 IPC 与清扫/预热，
 * 与渲染进程启动并行，避免把 100ms+ 的装配挡在 whenReady→建窗之前。 */
function finishMainSetup() {
    if (!startupDefer.begin())
        return;
    /* 建窗后预热 IPC 校验/契约/错误目录与上下文装配：与渲染进程启动并行，不占建窗前关键路径。 */
    ipcRuntime.warm();
    bootMark('ipc-runtime-warm');
    registerIpc = require('./main/ipc-register');
    bootMark('ipc-register-required');
    /* 系统主题变化时广播到渲染端（跟随系统模式下同步深浅色） */
    nativeTheme.on('updated', () => {
        send('settings.theme-changed', nativeTheme.shouldUseDarkColors);
    });
    ipcReg = registerIpc({
        app, BrowserWindow, dialog, shell, clipboard, nativeImage, screen, nativeTheme, desktopCapturer, session,
        path, fs, fsp, os, crypto, spawn, runCmd: systemHelpers.runCmd, ps: systemHelpers.ps, fmtErr, send, handle, ipcCtx: ipcRuntime.getIpcCtx(), als, currentSender,
        jobs, nextJobSeq: () => ++jobSeq,
        jobSeqRef: { get: () => jobSeq, inc: () => ++jobSeq },
        jobQueue, OwnerJobMap, pathGuard, tempNames, fsOps, archiveGuard, uniqueTarget: systemHelpers.uniqueTarget,
        isOwnTempName: systemHelpers.isOwnTempName, pathExists: systemHelpers.pathExists, moveFile: systemHelpers.moveFile, targetSize, prefsGet, storeGet, storeSet, StoreSchema,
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
        appDir, PS_PATH_BATCH: systemHelpers.PS_PATH_BATCH, psSoft: systemHelpers.psSoft,
    });
    bootMark('ipc-handlers-ready');
    sweeps = createSweeps({
        app, fsp, path, ClipThumbs, isOwnTempName: systemHelpers.isOwnTempName, storeGet,
        isStoreLoadFailed: () => storeRuntime.diagnostics().loadFailed,
    });
    sweeps.scheduleStartupSweeps();
    bootMark('sweeps-scheduled');
    warmUpRun = require('./lib/warmup')({
        storeGet, warmUp,
        sysInfoIpc: ipcReg.sysInfoIpc, fileSearchIpc: ipcReg.fileSearchIpc,
        windowManagerIpc: ipcReg.windowManagerIpc, systemToolsIpc: ipcReg.systemToolsIpc,
        fileActionsIpc: ipcReg.fileActionsIpc,
    });
    startupDefer.markReady();
    bootMark('ipc-registered');
}
startLifecycle({
    app, process, BrowserWindow, path, fs, appDir, nativeTheme, globalShortcut,
    crashLog, crashLogDir, recordCrash, runSmokeTest, bootMark,
    loadStore, storeGet, storeSet, flushStore, prefsGet,
    createSplash, splashSend, createWindow, destroySplash, hardenWindow,
    scheduleStartupSweeps: () => { if (sweeps)
        sweeps.scheduleStartupSweeps(); },
    createTray: desktop.createTray, applyHotkey: desktop.applyHotkey,
    armAllSchedules: () => startupDefer.run(() => { if (ipcReg)
        ipcReg.armAllSchedules(); }),
    armOnceAll: () => startupDefer.run(() => { if (ipcReg)
        ipcReg.armOnceAll(); }),
    recoverPendingTx: () => (ipcReg ? ipcReg.recoverPendingTx() : Promise.resolve({ ok: true, restored: 0 })),
    updateCheckImpl: (...a) => (ipcReg ? ipcReg.updateCheckImpl(...a) : Promise.resolve(null)),
    autoUpdateMaybeDownload: (...a) => (ipcReg ? ipcReg.autoUpdateMaybeDownload(...a) : Promise.resolve(null)),
    afterWindowCreated: finishMainSetup,
    jobs, showMainWindow, send, getWin,
    setLastSessionCrashed: (v) => { lastSessionCrashed = v; },
    setQuitting: desktop.setQuitting, fmtErr,
    onHomeInteractiveReady: homeInteractive.onReady,
});
bootMark('lifecycle-registered');
