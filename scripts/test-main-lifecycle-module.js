'use strict';
/* main/lifecycle.js 行为回归：单实例锁、就绪启动编排、崩溃标记、退出清理、
 * 二次实例唤起、启动自动化任务与未捕获异常记录。全部用假 app/ctx 驱动真实模块。 */
const { t, done, assert } = require('./lib/harness');
const { EventEmitter } = require('events');

function makeHarness(opts) {
  const o = opts || {};
  const calls = [];
  const rec = (name) => (...args) => { calls.push([name, ...args]); return rec.ret && rec.ret[name] ? rec.ret[name](...args) : undefined; };
  const app = new EventEmitter();
  app.ready = o.ready !== false;
  app.quitCalls = 0;
  app.requestSingleInstanceLock = () => o.gotLock !== false;
  app.quit = () => { app.quitCalls += 1; };
  app.isReady = () => app.ready;
  app.whenReady = () => o.whenReady || Promise.resolve();
  app.getVersion = () => '9.9.9';
  app.getPath = () => 'C:\\fake-user';
  const win = { webContents: { loading: o.loading === true, once(ev, fn) { this.ev = ev; this.fn = fn; }, isLoading() { return this.loading; }, executeJavaScript: async () => null } };
  let storedMarker = o.prevMarker || null;
  const crashLog = {
    readMarker() { calls.push(['readMarker']); if (o.readThrows) throw new Error('read boom'); return storedMarker; },
    writeMarker(dir, m) { calls.push(['writeMarker', dir, m]); storedMarker = m; },
    clearMarker(dir) { calls.push(['clearMarker', dir]); if (o.clearThrows) throw new Error('clear boom'); },
  };
  const jobs = new Map([['j1', { cancel() { calls.push(['cancelJob', 'j1']); } }], ['j2', { cancel() { throw new Error('cancel fail'); } }]]);
  const proc = Object.assign(new EventEmitter(), { env: o.env || {}, pid: 4321, versions: { electron: '43.0.0' } });
  const fsStub = { writeFileSync() {}, existsSync: () => true, rmSync: (...a) => { calls.push(['rmSync', ...a]); }, unlinkSync: (...a) => { calls.push(['unlinkSync', ...a]); } };
  const storeGet = (k, d) => {
    calls.push(['storeGet', k]);
    if (k === 'settings.theme') return o.theme || 'dark';
    if (k === 'settings.hotkey') return 'Alt+Shift+H';
    if (k === 'settings.clipClearOnExit') return o.clipClear === true;
    if (k === 'clipHistory') return o.clipClear ? [{ type: 'image', file: 'C:\\fake-user\\clip-img\\a.png' }] : [];
    return d;
  };
  const ctx = {
    app, process: proc, BrowserWindow: function FakeWin() {},
    path: { join: (...a) => a.join('/') }, fs: fsStub, appDir: __dirname, nativeTheme: { themeSource: '' },
    globalShortcut: { unregisterAll() { calls.push(['unregisterAll']); } }, crashLog, crashLogDir: () => 'C:\\crash-dir',
    recordCrash: rec('recordCrash'), runSmokeTest: rec('runSmokeTest'), bootMark: rec('bootMark'),
    loadStore: rec('loadStore'), storeGet, storeSet: (...a) => { calls.push(['storeSet', ...a]); }, flushStore: rec('flushStore'), prefsGet: () => o.updateCheckOnStart === true,
    createSplash: rec('createSplash'), splashSend: rec('splashSend'), createWindow: rec('createWindow'), afterWindowCreated: rec('afterWindowCreated'),
    destroySplash: rec('destroySplash'), hardenWindow: rec('hardenWindow'), scheduleStartupSweeps: rec('scheduleStartupSweeps'),
    createTray: rec('createTray'), applyHotkey: rec('applyHotkey'), armAllSchedules: rec('armAllSchedules'), armOnceAll: rec('armOnceAll'),
    recoverPendingTx: o.recoverPendingTx || rec('recoverPendingTx'), updateCheckImpl: o.updateCheckImpl || (() => Promise.resolve({ hasUpdate: false })),
    autoUpdateMaybeDownload: rec('autoUpdateMaybeDownload'), jobs, showMainWindow: () => { calls.push(['showMainWindow']); return typeof o.showMainWindow === 'function' ? o.showMainWindow() : undefined; },
    send: rec('send'), getWin: () => win, setLastSessionCrashed: rec('setLastSessionCrashed'), setQuitting: rec('setQuitting'),
    fmtErr: (e) => String((e && e.message) || e),
  };
  if (o.withInteractive !== false) {
    ctx.onHomeInteractiveReady = (cb) => { calls.push(['onHomeInteractiveReady']); setTimeout(cb, 0); };
  }
  return { app, proc, win, ctx, calls, getMarker: () => storedMarker, setMarker: (v) => { storedMarker = v; } };
}

function trackGlobalTelemetry() {
  const ue = process.listeners('uncaughtException');
  const ur = process.listeners('unhandledRejection');
  return () => {
    for (const fn of process.listeners('uncaughtException')) if (!ue.includes(fn)) process.removeListener('uncaughtException', fn);
    for (const fn of process.listeners('unhandledRejection')) if (!ur.includes(fn)) process.removeListener('unhandledRejection', fn);
  };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const called = (calls, name) => calls.some((c) => c[0] === name);

t('生命周期：拿不到单实例锁时退出且仍挂载进程异常兜底', () => {
  const restore = trackGlobalTelemetry();
  const h = makeHarness({ gotLock: false });
  const start = require('../main/lifecycle');
  const ret = start(h.ctx);
  assert.strictEqual(ret.gotLock, false);
  assert.strictEqual(h.app.quitCalls, 1);
  assert.ok(!called(h.calls, 'bootMark') || h.calls.filter((c) => c[0] === 'bootMark').length === 1);
  restore();
});

t('生命周期：ready 启动编排、上次异常退出记录与空闲任务执行', async () => {
  const restore = trackGlobalTelemetry();
  const h = makeHarness({ prevMarker: { startedAt: '2026-01-01T00:00:00.000Z' } });
  const ret = require('../main/lifecycle')(h.ctx);
  assert.strictEqual(ret.gotLock, true);
  await wait(30);
  const bootMarks = h.calls.filter((c) => c[0] === 'bootMark').map((c) => c[1]);
  assert.ok(bootMarks.includes('lock-done') && bootMarks.includes('store-loaded'));
  assert.ok(called(h.calls, 'setLastSessionCrashed'));
  assert.deepStrictEqual(h.calls.find((c) => c[0] === 'recordCrash').slice(1, 2), ['previous-session-abnormal-exit']);
  assert.ok(called(h.calls, 'writeMarker'));
  assert.ok(called(h.calls, 'loadStore'));
  assert.strictEqual(h.ctx.nativeTheme.themeSource, 'dark');
  assert.ok(called(h.calls, 'createSplash') && called(h.calls, 'createWindow') && called(h.calls, 'scheduleStartupSweeps'));
  await wait(120);
  assert.ok(called(h.calls, 'createTray'));
  assert.ok(called(h.calls, 'applyHotkey'));
  assert.ok(called(h.calls, 'armAllSchedules'));
  assert.ok(called(h.calls, 'armOnceAll'));
  assert.ok(called(h.calls, 'recoverPendingTx'));
  restore();
});

t('生命周期：二次实例在就绪与未就绪时唤起主窗并通知', async () => {
  const restore = trackGlobalTelemetry();
  const h = makeHarness({ ready: true });
  require('../main/lifecycle')(h.ctx);
  h.app.emit('second-instance');
  await wait(10);
  assert.ok(called(h.calls, 'showMainWindow'));
  assert.ok(h.calls.some((c) => c[0] === 'send' && c[1] === 'app:already-running'));
  const h2 = makeHarness({ ready: false, showMainWindow: () => Promise.resolve(false) });
  require('../main/lifecycle')(h2.ctx);
  h2.app.emit('second-instance');
  await wait(20);
  assert.ok(called(h2.calls, 'showMainWindow'));
  assert.ok(!h2.calls.some((c) => c[0] === 'send' && c[1] === 'app:already-running'));
  restore();
});

t('生命周期：before-quit/will-quit 清理崩溃标记、任务与快捷键，异常不外抛', async () => {
  const restore = trackGlobalTelemetry();
  const h = makeHarness({ clipClear: true });
  require('../main/lifecycle')(h.ctx);
  await wait(10);
  h.app.emit('before-quit');
  assert.ok(h.calls.some((c) => c[0] === 'setQuitting' && c[1] === true));
  assert.ok(called(h.calls, 'destroySplash'));
  h.app.emit('will-quit');
  assert.ok(called(h.calls, 'clearMarker'));
  assert.ok(h.calls.some((c) => c[0] === 'cancelJob' && c[1] === 'j1'));
  assert.strictEqual(h.ctx.jobs.size, 0);
  assert.ok(h.calls.some((c) => c[0] === 'storeSet' && c[1] === 'clipHistory'));
  assert.ok(h.calls.some((c) => (c[0] === 'rmSync' || c[0] === 'unlinkSync') && String(c[1]).includes('clip-img')));
  assert.ok(called(h.calls, 'flushStore'));
  assert.ok(called(h.calls, 'unregisterAll'));
  restore();
});

t('生命周期：启动更新检查按开关调度，hasUpdate 时通知并触发下载', async () => {
  const restore = trackGlobalTelemetry();
  const origSetTimeout = global.setTimeout;
  const waits = [];
  global.setTimeout = (fn, ms, ...args) => {
    if (ms === 8000) { waits.push(fn); return { unref() {} }; }
    return origSetTimeout(fn, ms, ...args);
  };
  try {
    const h = makeHarness({ updateCheckOnStart: true, updateCheckImpl: () => Promise.resolve({ hasUpdate: true, version: '1.2.3' }) });
    require('../main/lifecycle')(h.ctx);
    await wait(10);
    assert.strictEqual(waits.length, 1);
    waits[0]();
    await wait(20);
    assert.ok(h.calls.some((c) => c[0] === 'send' && c[1] === 'update:available'));
    assert.ok(h.calls.some((c) => c[0] === 'autoUpdateMaybeDownload'));
  } finally { global.setTimeout = origSetTimeout; restore(); }
});

t('生命周期：未捕获异常与未处理拒绝写入崩溃记录', () => {
  const h = makeHarness();
  require('../main/lifecycle')(h.ctx);
  const ue = h.proc.listeners('uncaughtException')[0];
  const ur = h.proc.listeners('unhandledRejection')[0];
  assert.ok(ue && ur);
  const err = new Error('boom');
  const origErr = console.error; console.error = () => {};
  try { ue(err); ur('rejected'); } finally { console.error = origErr; }
  const crashes = h.calls.filter((c) => c[0] === 'recordCrash').map((c) => c[1]);
  assert.ok(crashes.includes('uncaughtException'));
  assert.ok(crashes.includes('unhandledRejection'));
});

t('生命周期：HEHE_SMOKE 下跳过异常标记并运行冒烟测试', async () => {
  const restore = trackGlobalTelemetry();
  const h = makeHarness({ env: { HEHE_SMOKE: '1' } });
  require('../main/lifecycle')(h.ctx);
  await wait(30);
  assert.ok(!called(h.calls, 'writeMarker'));
  assert.ok(called(h.calls, 'runSmokeTest'));
  restore();
});

done();