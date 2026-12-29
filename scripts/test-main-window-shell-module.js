'use strict';
/* main/window-shell.js 行为回归：启动窗开关/销毁/兜底定时器、主窗加固与显示时序、
 * 控制台消息标记、渲染进程崩溃自愈与循环保护、关闭到托盘与 showMainWindow 等待语义。 */
const { createSuite, assert } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const { EventEmitter } = require('events');

function makeShell(opts) {
  const o = opts || {};
  const calls = [];
  const wins = [];
  const webEvents = new EventEmitter();
  class FakeWin extends EventEmitter {
    constructor(cfg) {
      super();
      this.cfg = cfg; this.destroyed = false; this.id = ++FakeWin._seq;
      this.webContents = Object.assign(new EventEmitter(), {
        id: 100 + this.id,
        session: { __hehePermBound: false },
        setWindowOpenHandler: (fn) => { this.openHandler = fn; calls.push(['openHandlerSet']); },
        isDestroyed: () => this.destroyed,
        send: (ev, data) => calls.push(['wcSend', ev, data]),
        reload: () => calls.push(['reload']),
      });
      this.shownCount = 0;
      wins.push(this);
    }
    isDestroyed() { return this.destroyed; }
    loadFile(f, opts) { calls.push(['loadFile', f, opts]); }
    show() { this.shownCount++; calls.push(['show']); }
    showInactive() { calls.push(['showInactive']); }
    hide() { calls.push(['hide']); }
    destroy() { this.destroyed = true; calls.push(['destroy']); }
    setAlwaysOnTop(...a) { calls.push(['alwaysOnTop', ...a]); }
    getSize() { return [396, 188]; }
    setPosition(x, y) { calls.push(['setPosition', x, y]); }
  }
  FakeWin._seq = 0;
  const envBackup = { ...process.env };
  for (const k of ['HEHE_NOSPLASH', 'HEHE_SMOKE', 'HEHE_SHOT', 'PORTABLE_EXECUTABLE_FILE', 'HEHE_SPLASH']) delete process.env[k];
  if (o.env) for (const k of Object.keys(o.env)) { if (o.env[k] === undefined) delete process.env[k]; else process.env[k] = o.env[k]; }
  const WindowShow = {
    createShowWindowAfterSplash: (c) => () => { calls.push(['showAfterSplash']); },
    shouldShowImmediately: () => !!o.immediate,
    shouldHideTestWindows: () => false,
    showMainWindow: (w, create) => { calls.push(['showMainWindowCore', !!w]); if (!w) create(); },
    waitForPageReady: (w, fn, ms) => { calls.push(['waitForPageReady', ms]); return Promise.resolve(!!o.ready); },
  };
  const build = require('../main/window-shell');
  const shell = build({
      app: { isPackaged: false, getVersion: () => '0.15.1' }, BrowserWindow: FakeWin, Menu: { setApplicationMenu: () => calls.push(['menuNull']) },
      nativeTheme: { shouldUseDarkColors: !!o.dark }, screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1000, height: 800 } }) },
      path: { join: (...a) => a.join('/') }, appDir: 'C:\\app',
      windowSecurity: { bindSessionPermissions: (ses, dir) => calls.push(['bindPerm', dir]) },
      WindowShow, crashLog: { describeGone: (r, c) => r + ':' + c },
      bootMark: (m) => calls.push(['bootMark', m]), send: (ch, p) => calls.push(['send', ch, p]),
      fmtErr: (e) => String(e && e.message || e), recordCrash: (type, info) => calls.push(['recordCrash', type, info]),
      storeGet: (k, d) => (k === 'settings.closeToTray' ? (o.closeToTray !== false) : (k === 'settings.accent' ? 'polar' : d)),
      getJobs: () => ({ cancelOwnedBy: (id) => calls.push(['cancelJobs', id]) }),
      getTray: () => (o.noTray ? null : { t: 1 }), getQuitting: () => !!o.quitting, getUiLang: () => 'zh',
      warmUpNow: () => calls.push(['warmUp']), onHomeInteractive: () => calls.push(['homeInteractive']),
    });
  return { shell, calls, wins, webEvents, restoreEnv: () => { for (const k of ['HEHE_NOSPLASH', 'HEHE_SMOKE', 'HEHE_SHOT', 'PORTABLE_EXECUTABLE_FILE', 'HEHE_SPLASH']) { if (envBackup[k] === undefined) delete process.env[k]; else process.env[k] = envBackup[k]; } } };
}

function fakeTimers() {
  const timers = [];
  const orig = global.setTimeout;
  global.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  return { timers, restore: () => { global.setTimeout = orig; } };
}

t('window-shell：启动窗开关遵循环境变量优先级', () => {
  let h = makeShell();
  try { assert.strictEqual(h.shell.splashEnabled(), false); h.shell.createSplash(); assert.strictEqual(h.wins.length, 0); } finally { h.restoreEnv(); }
  h = makeShell({ env: { HEHE_SPLASH: '1' } });
  try { assert.strictEqual(h.shell.splashEnabled(), true); h.shell.createSplash(); assert.strictEqual(h.wins.length, 1); } finally { h.restoreEnv(); }
  h = makeShell({ env: { HEHE_SPLASH: '1', HEHE_SMOKE: '1' } });
  try { assert.strictEqual(h.shell.splashEnabled(), false); } finally { h.restoreEnv(); }
  h = makeShell({ env: { PORTABLE_EXECUTABLE_FILE: 'x.exe' } });
  try { assert.strictEqual(h.shell.splashEnabled(), true); } finally { h.restoreEnv(); }
});

t('window-shell：启动窗加载参数、ready-to-show 补发与兜底定时器分支', () => {
  const h = makeShell({ env: { HEHE_SPLASH: '1' }, dark: true });
  const ft = fakeTimers();
  try {
    h.shell.createSplash();
    ft.restore();
    const sw = h.wins[0];
    const load = h.calls.find((c) => c[0] === 'loadFile');
    assert.strictEqual(load[1], 'splash.html');
    assert.deepStrictEqual(load[2].query, { accent: 'polar', theme: 'dark', lang: 'zh', v: '0.15.1' });
    assert.ok(h.calls.some((c) => c[0] === 'bindPerm'));
    sw.emit('ready-to-show');
    assert.ok(h.calls.some((c) => c[0] === 'showInactive'));
    const timers = ft.timers;
    assert.strictEqual(timers.length, 2);
    timers[0].fn(); // pct<55 -> 发 55
    assert.ok(h.calls.some((c) => c[0] === 'wcSend' && c[1] === 'splash:step' && c[2].pct === 55));
    timers[1].fn(); // 主窗未创建也不抛
    h.shell.destroySplash();
    h.shell.destroySplash();
    assert.ok(h.calls.some((c) => c[0] === 'destroy'));
    sw.emit('closed');
    h.shell.splashSend('splash:step', { pct: 70, label: 'x' });
  } finally { ft.restore(); h.restoreEnv(); }
});

t('window-shell：主窗构造、加固、菜单清空、加载完成与预热的启动时序', () => {
  const h = makeShell({ env: { HEHE_TEST_HIDDEN: '1' } });
  try {
    h.shell.createWindow();
    assert.strictEqual(h.wins.length, 1);
    const w = h.wins[0];
    assert.strictEqual(w.cfg.show, false);
    assert.strictEqual(w.cfg.backgroundColor, '#F2F3F5');
    assert.ok(h.calls.some((c) => c[0] === 'menuNull'));
    assert.ok(h.calls.some((c) => c[0] === 'openHandlerSet'));
    assert.deepStrictEqual(w.openHandler(), { action: 'deny' });
    w.webContents.emit('will-navigate', { preventDefault() { h.calls.push(['preventNav']); } });
    assert.ok(h.calls.some((c) => c[0] === 'preventNav'));
    w.webContents.emit('console-message', {}, 2, '[boot] home-rendered', 'x.js', 9);
    assert.ok(h.calls.some((c) => c[0] === 'bootMark' && c[1] === 'home-rendered'));
    w.webContents.emit('console-message', { level: 1, message: '[boot] home-interactive', sourceId: 'a.js', lineNumber: 3 });
    assert.ok(h.calls.some((c) => c[0] === 'bootMark' && c[1] === 'home-interactive'));
    assert.ok(h.calls.some((c) => c[0] === 'homeInteractive'));
    w.webContents.emit('did-start-loading');
    assert.strictEqual(h.shell.getWin(), w);
    w.webContents.emit('dom-ready');
    assert.ok(h.calls.some((c) => c[0] === 'bootMark' && c[1] === 'dom-ready'));
    w.webContents.emit('did-finish-load');
    w.webContents.emit('did-finish-load');
    assert.ok(h.calls.some((c) => c[0] === 'warmUp'));
    w.emit('ready-to-show');
    assert.ok(h.calls.some((c) => c[0] === 'showAfterSplash'));
    w.emit('maximize'); w.emit('unmaximize');
    assert.ok(h.calls.some((c) => c[0] === 'send' && c[1] === 'win:maximized' && c[2] === true));
    assert.ok(h.calls.some((c) => c[0] === 'send' && c[1] === 'win:maximized' && c[2] === false));
  } finally { h.restoreEnv(); }
});

t('window-shell：立即显示模式直接标记 window-shown，showMainWindow 区分就绪与等待', async () => {
  const h = makeShell({ immediate: true, ready: true });
  try {
    h.shell.createWindow();
    assert.strictEqual(h.wins[0].cfg.show, true);
    assert.ok(h.calls.some((c) => c[0] === 'bootMark' && c[1] === 'window-shown'));
    h.wins[0].webContents.emit('did-finish-load');
    const r = await h.shell.showMainWindow();
    assert.strictEqual(r, true);
    assert.ok(!h.calls.some((c) => c[0] === 'waitForPageReady'));
    const h2 = makeShell({ immediate: true, ready: false });
    try {
      h2.shell.createWindow();
      h2.wins[0].webContents.emit('did-start-loading');
      const r2 = await h2.shell.showMainWindow();
      assert.strictEqual(r2, false);
      assert.ok(h2.calls.some((c) => c[0] === 'waitForPageReady' && c[1] === 8000));
    } finally { h2.restoreEnv(); }
  } finally { h.restoreEnv(); }
});

t('window-shell：关闭到托盘拦截、退出不拦截、关闭后取消所属任务', () => {
  const h = makeShell({ immediate: true });
  try {
    h.shell.createWindow();
    const w = h.wins[0];
    let prevented = false;
    w.emit('close', { preventDefault: () => { prevented = true; } });
    assert.strictEqual(prevented, true);
    assert.ok(h.calls.some((c) => c[0] === 'hide'));
    w.emit('closed');
    assert.ok(h.calls.some((c) => c[0] === 'cancelJobs'));
    assert.strictEqual(h.shell.getWin(), null);
  } finally { h.restoreEnv(); }
  const h2 = makeShell({ immediate: true, noTray: true });
  try {
    h2.shell.createWindow();
    let p2 = false;
    h2.wins[0].emit('close', { preventDefault: () => { p2 = true; } });
    assert.strictEqual(p2, false);
  } finally { h2.restoreEnv(); }
  const h3 = makeShell({ immediate: true, quitting: true });
  try {
    h3.shell.createWindow();
    let p3 = false;
    h3.wins[0].emit('close', { preventDefault: () => { p3 = true; } });
    assert.strictEqual(p3, false);
  } finally { h3.restoreEnv(); }
});

t('window-shell：渲染进程崩溃按退出/被杀/普通崩溃分流，连续崩溃触发保护且只记录一次', () => {
  const h = makeShell({ immediate: true, quitting: true });
  try {
    h.shell.createWindow();
    const w = h.wins[0];
    w.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });
    assert.ok(h.calls.some((c) => c[0] === 'recordCrash' && c[1] === 'render-process-gone'));
    h.restoreEnv();
  } finally { h.restoreEnv(); }
  const h2 = makeShell({ immediate: true });
  const ft = fakeTimers();
  try {
    h2.shell.createWindow();
    const w = h2.wins[0];
    w.webContents.emit('render-process-gone', {}, { reason: 'killed', exitCode: 9 });
    assert.ok(!h2.calls.some((c) => c[0] === 'reload'));
    w.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });
    assert.strictEqual(ft.timers.filter((x) => x.ms === 1200).length, 1);
    ft.timers.find((x) => x.ms === 1200).fn();
    assert.ok(h2.calls.some((c) => c[0] === 'reload'));
    for (let i = 0; i < 3; i++) w.webContents.emit('render-process-gone', {}, { reason: 'oom', exitCode: 5 });
    const loop = h2.calls.filter((c) => c[0] === 'recordCrash' && c[1] === 'renderer-crash-loop');
    assert.strictEqual(loop.length, 1);
    assert.strictEqual(w.destroyed, true);
    w.webContents.emit('render-process-gone', {}, { reason: 'clean-exit', exitCode: 0 });
  } finally { ft.restore(); h2.restoreEnv(); }
});

done();