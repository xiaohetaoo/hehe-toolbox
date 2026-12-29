'use strict';
/* main/desktop.js 行为回归：托盘创建与语言切换、托盘动作归一、全局快捷键、
 * CPU 核数缓存与状态采样定时器。使用假 Electron/Tray/Menu 与假定时器。 */
const { t, done, assert } = require('./lib/harness');
const CH = require('../lib/channels').CHANNELS;

function makeDesktop(opts) {
  const o = opts || {};
  const handlers = {};
  const calls = [];
  let intervalFn = null;
  const origSetInterval = global.setInterval;
  global.setInterval = (fn) => { intervalFn = fn; return { unref() {} }; };
  const createDesktop = require('../main/desktop');
  let desktop;
  try {
    desktop = createDesktop({
      app: { quit: () => calls.push(['appQuit']) },
      Tray: function FakeTray() {}, Menu: {}, globalShortcut: {
        register: (acc, fn) => { calls.push(['register', acc]); if (o.registerFail) return false; o.lastHotkeyFn = fn; return true; },
        unregister: (acc) => { calls.push(['unregister', acc]); if (o.unregisterThrow && acc === 'old') throw new Error('boom'); },
      },
      clipboard: {}, os: o.os || { cpus: () => [{ times: { idle: 100, user: 100, nice: 0, sys: 0, irq: 0 } }, { times: { idle: 200, user: 200, nice: 0, sys: 0, irq: 0 } }], totalmem: () => 1000, freemem: () => 400 },
      path: { join: (...a) => a.join('/') }, appDir: 'C:\\app', CH,
      TrayActions: { normalize: (ids) => (Array.isArray(ids) ? ids.slice(0, 2) : []) },
      TrayMenu: {
        errorHandler: (show, send) => (...a) => calls.push(['trayErr', ...a]),
        create: (cfg) => { calls.push(['trayCreate', cfg]); return { destroy: () => calls.push(['trayDestroy']), cfg }; },
      },
      handle: (ch, fn) => { handlers[ch] = fn; },
      fsp: {}, storeGet: (k, d) => { calls.push(['storeGet', k]); return k === 'settings.trayActions' ? ['show', 'quit'] : d; },
      storeSet: (k, v) => { calls.push(['storeSet', k, v]); return true; },
      send: (ch, payload) => calls.push(['send', ch, payload]),
      broadcastUiPrefs: () => calls.push(['broadcast']),
      showMainWindow: () => (typeof o.showWin === 'function' ? o.showWin() : (o.showWin || 'sync')),
      snipStart: () => Promise.resolve(),
      pinClipboardImage: () => calls.push(['pinClip']),
      snipTmp: () => {}, getWin: () => (typeof o.win === 'function' ? o.win() : o.win),
    });
  } finally { global.setInterval = origSetInterval; }
  return { desktop, handlers, calls, tick: () => { if (intervalFn) intervalFn(); }, getLastHotkey: () => o.lastHotkeyFn };
}

t('desktop：创建托盘按语言文案与存储动作，语言切换重建并广播', () => {
  const h = makeDesktop();
  h.desktop.createTray();
  const c1 = h.calls.find((c) => c[0] === 'trayCreate')[1];
  assert.strictEqual(c1.tooltip, '核核工具箱');
  assert.strictEqual(c1.showLabel, '显示主界面');
  assert.strictEqual(c1.quitLabel, '退出');
  assert.deepStrictEqual(c1.stored, ['show', 'quit']);
  assert.strictEqual(h.handlers[CH.APP.SET_LANG](null, 'en'), true);
  assert.strictEqual(h.desktop.getUiLang(), 'en');
  assert.ok(h.calls.some((c) => c[0] === 'trayDestroy'));
  const lastCreate = h.calls.filter((c) => c[0] === 'trayCreate').pop()[1];
  assert.strictEqual(lastCreate.tooltip, 'HeHe Toolbox');
  assert.ok(h.calls.some((c) => c[0] === 'broadcast'));
  const before = h.calls.length;
  assert.strictEqual(h.handlers[CH.APP.SET_LANG](null, 'en'), true);
  assert.strictEqual(h.calls.length, before);
  assert.strictEqual(h.handlers[CH.APP.SET_LANG](null, 'weird'), true);
  assert.strictEqual(h.desktop.getUiLang(), 'zh');
});

t('desktop：设置托盘动作归一化并落盘，退出回调置 quitting 并退出应用', () => {
  const h = makeDesktop();
  h.desktop.createTray();
  const cleaned = h.handlers[CH.APP.SET_TRAY_ACTIONS](null, ['a', 'b', 'c']);
  assert.deepStrictEqual(cleaned, ['a', 'b']);
  assert.ok(h.calls.some((c) => c[0] === 'storeSet' && c[1] === 'settings.trayActions'));
  const cfg = h.calls.filter((c) => c[0] === 'trayCreate').pop()[1];
  cfg.quit();
  assert.strictEqual(h.desktop.getQuitting(), true);
  assert.ok(h.calls.some((c) => c[0] === 'appQuit'));
  h.desktop.setQuitting(false);
  assert.strictEqual(h.desktop.getQuitting(), false);
});

t('desktop：全局快捷键注册、重复设置与注销路径', () => {
  const h = makeDesktop();
  assert.strictEqual(h.desktop.applyHotkey(''), true);
  assert.strictEqual(h.desktop.applyHotkey(123), false);
  assert.strictEqual(h.desktop.applyHotkey('Alt+A'), true);
  assert.strictEqual(h.desktop.applyHotkey('Alt+A'), true);
  assert.strictEqual(h.calls.filter((c) => c[0] === 'register').length, 1);
  assert.strictEqual(h.desktop.applyHotkey('Alt+B'), true);
  assert.ok(h.calls.some((c) => c[0] === 'unregister' && c[1] === 'Alt+A'));
  assert.strictEqual(h.desktop.applyHotkey('Alt+C'), true);
  h.calls.length = 0;
  h.desktop.applyHotkey('');
  assert.strictEqual(h.desktop.applyHotkey('Alt+D'), true);
  assert.ok(h.calls.some((c) => c[0] === 'register' && c[1] === 'Alt+D'));
  const h2 = makeDesktop({ registerFail: true });
  assert.strictEqual(h2.desktop.applyHotkey('Ctrl+Q'), false);
});

t('desktop：快捷键触发回调按主窗显示结果决定是否发送事件', async () => {
  const h = makeDesktop({ showWin: () => Promise.resolve(true) });
  h.desktop.applyHotkey('Alt+Z');
  assert.strictEqual(typeof h.getLastHotkey(), 'function');
  h.getLastHotkey()();
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(h.calls.some((c) => c[0] === 'send' && c[1] === 'hotkey:pressed' && c[2] === 'Alt+Z'));
  const h2 = makeDesktop({ showWin: () => Promise.resolve(false) });
  h2.desktop.applyHotkey('Alt+Z');
  h2.getLastHotkey()();
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(!h2.calls.some((c) => c[0] === 'send' && c[1] === 'hotkey:pressed'));
});

t('desktop：CPU 核数缓存与状态采样在隐藏/最小化/可见窗口间的分支', () => {
  const h = makeDesktop({ win: { isDestroyed: () => false, isVisible: () => true, isMinimized: () => false } });
  assert.strictEqual(h.desktop.cpuCoreCount(), 2);
  h.tick();
  let stats = h.calls.filter((c) => c[0] === 'send' && c[1] === 'sys:stats');
  assert.strictEqual(stats.length, 1);
  assert.strictEqual(stats[0][2].memPct, 60);
  h.tick();
  stats = h.calls.filter((c) => c[0] === 'send' && c[1] === 'sys:stats');
  assert.strictEqual(stats.length, 2);
  const hHidden = makeDesktop({ win: { isDestroyed: () => false, isVisible: () => false, isMinimized: () => false } });
  hHidden.tick();
  assert.strictEqual(hHidden.calls.filter((c) => c[0] === 'send' && c[1] === 'sys:stats').length, 0);
  const hNoWin = makeDesktop({ win: undefined });
  hNoWin.tick();
  assert.strictEqual(hNoWin.calls.filter((c) => c[0] === 'send' && c[1] === 'sys:stats').length, 0);
});

done();