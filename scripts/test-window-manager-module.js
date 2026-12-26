'use strict';
/* 窗口管理 IPC 域行为测试（ipc/window-manager.js）：
 * 注入假 PowerShell、假 BrowserWindow、假屏幕/图片/临时文件与真实 makeCached，
 * 覆盖窗口置顶/置底/透明度/摆位参数夹取与缓存、标尺窗口创建/关闭/移动/缩放、
 * 贴图窗口创建/失败清理/移动/缩放/关闭与预热。 */
const path = require('path');
const { createSuite, assert } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const CH = require('../lib/channels').CHANNELS;
const { makeCached } = require('../lib/query-cache');
const TARGET = require.resolve('../ipc/window-manager');
const APP_DIR = path.join('C:\\', 'fake-hehe');

function makeFixture(over = {}) {
  let winSeq = 0;
  const calls = { ps: [], hard: [], rm: [], displayPts: [], loadFiles: [], images: [] };
  const handlers = new Map();
  const wins = [];
  class FakeWindow {
    constructor(opts) {
      this.opts = opts;
      this.id = ++winSeq;
      this.destroyed = false;
      this._bounds = { x: 0, y: 0, width: opts.width, height: opts.height };
      this._listeners = {};
      this.closed = 0;
      this.destroyedCount = 0;
      this.alwaysTop = [];
      this.position = null;
      this.size = null;
      this.bounds = null;
      this.maximizable = null;
      this.fullScreenable = null;
      wins.push(this);
      if (over.onCreate) over.onCreate(this);
    }
    on(ev, fn) {
      if (!this._listeners[ev]) this._listeners[ev] = [];
      this._listeners[ev].push(fn);
    }
    emit(ev, ...args) {
      for (const fn of this._listeners[ev] || []) fn(...args);
    }
    isDestroyed() { return this.destroyed; }
    close() {
      this.closed++;
      if (this.destroyed) return;
      this.destroyed = true;
      this.emit('closed');
    }
    destroy() {
      this.destroyedCount++;
      if (this.destroyThrows) throw new Error('destroy failed');
      this.destroyed = true;
      this.emit('closed');
    }
    getBounds() {
      if (this.getBoundsThrows) throw new Error('bounds failed');
      if (over.bounds) return Object.assign({}, over.bounds);
      return Object.assign({}, this._bounds);
    }
    setBounds(b) {
      this.bounds = Object.assign({}, b);
      this._bounds = Object.assign({}, b);
    }
    getSize() { return [this._bounds.width, this._bounds.height]; }
    setPosition(x, y) {
      this.position = [x, y];
      this._bounds.x = x;
      this._bounds.y = y;
    }
    setSize(w, h) {
      this.size = [w, h];
      this._bounds.width = w;
      this._bounds.height = h;
    }
    setAlwaysOnTop(...args) { this.alwaysTop.push(args); }
    setMaximizable(v) {
      this.maximizable = v;
      if (this.maximizableThrows) throw new Error('max failed');
    }
    setFullScreenable(v) {
      this.fullScreenable = v;
      if (this.fullScreenableThrows) throw new Error('full failed');
    }
    async loadFile(file, opts) {
      calls.loadFiles.push({ win: this, file, opts });
      if (over.onLoadFile) return over.onLoadFile(this, file, opts);
    }
  }
  const fx = {
    calls, wins, handlers, prefs: {}, ownNames: [], display: { workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
    primary: { workAreaSize: { width: 1200, height: 1000 } }, rmThrows: false,
  };
  const deps = {
    handle(ch, fn) { handlers.set(ch, fn); },
    ps: over.ps || (async (script, timeout) => {
      calls.ps.push({ script, timeout });
      return { stdout: over.psStdout != null ? over.psStdout : 'OK' };
    }),
    makeCached: over.makeCached || makeCached,
    BrowserWindow: FakeWindow,
    path,
    appDir: APP_DIR,
    app: over.app || { isPackaged: true },
    screen: {
      getDisplayNearestPoint(pt) {
        calls.displayPts.push(pt);
        return fx.display;
      },
      getPrimaryDisplay() { return fx.primary; },
    },
    hardenWindow(w) { calls.hard.push(w); },
    prefsGet(k) { return fx.prefs[k]; },
    nativeImage: { createFromPath(src) { calls.images.push(src); return { getSize: () => over.imageSize || { width: 1000, height: 800 } }; } },
    tempNames: { isOwnTempName(name) { return fx.ownNames.indexOf(name) !== -1; } },
    fs: { rmSync(p, opts) { calls.rm.push([p, opts]); if (fx.rmThrows) throw new Error('rm failed'); } },
    getAccent: () => over.accent || '#6455ff',
    getLang: () => over.lang || 'zh',
  };
  delete require.cache[TARGET];
  fx.api = require(TARGET)(deps);
  return fx;
}

function handlerOf(fx, ch) {
  const fn = fx.handlers.get(ch);
  if (!fn) throw new Error('missing handler ' + ch);
  return fn;
}

t('WM1 句柄校验：四个窗口操作都拒绝非正安全整数，合法字符串可转数字', async () => {
  const fx = makeFixture();
  for (const bad of ['abc', '', 0, -1, 1.5, null, undefined, Number.MAX_SAFE_INTEGER + 1, NaN]) {
    await assert.rejects(async () => handlerOf(fx, CH.WINMGR.TOPMOST)(null, bad, true), /窗口句柄不合法/);
  }
  await assert.rejects(async () => handlerOf(fx, CH.WINMGR.BOTTOM)(null, '0'), /窗口句柄不合法/);
  await assert.rejects(async () => handlerOf(fx, CH.WINMGR.OPACITY)(null, 'x', 100), /窗口句柄不合法/);
  await assert.rejects(async () => handlerOf(fx, CH.WINMGR.PLACE)(null, -5, 0, 0, 100, 100), /窗口句柄不合法/);
  assert.strictEqual(fx.calls.ps.length, 0);
  fx.calls.ps.length = 0;
  const r = await handlerOf(fx, CH.WINMGR.TOPMOST)(null, '42', true);
  assert.strictEqual(r, 'OK');
  assert.strictEqual(fx.calls.ps.length, 1);
  assert.ok(fx.calls.ps[0].script.includes('[HeheWin.Util]::Topmost(42, $true)'));
  assert.strictEqual(fx.calls.ps[0].timeout, 25000);
});

t('WM2 TOPMOST/BOTTOM：布尔开关与句柄拼入 PowerShell，返回 stdout', async () => {
  const fx = makeFixture({ psStdout: 'DONE' });
  const top = await handlerOf(fx, CH.WINMGR.TOPMOST)(null, 101, true);
  assert.strictEqual(top, 'DONE');
  assert.ok(fx.calls.ps[0].script.includes('[HeheWin.Util]::Topmost(101, $true)'));
  await handlerOf(fx, CH.WINMGR.TOPMOST)(null, 101, 0);
  assert.ok(fx.calls.ps[1].script.includes('[HeheWin.Util]::Topmost(101, $false)'));
  const bottom = await handlerOf(fx, CH.WINMGR.BOTTOM)(null, 202);
  assert.strictEqual(bottom, 'DONE');
  assert.ok(fx.calls.ps[2].script.includes('[HeheWin.Util]::Bottom(202)'));
  assert.ok(fx.calls.ps[2].script.includes('SetWindowPos'));
});

t('WM3 OPACITY：透明度夹到 20–255 并取整，NaN 落到下限', async () => {
  const fx = makeFixture();
  const call = (a) => handlerOf(fx, CH.WINMGR.OPACITY)(null, 7, a);
  await call(0);
  await call(300);
  await call(128.9);
  await call('200');
  await call(NaN);
  await call(-5);
  const scripts = fx.calls.ps.map((c) => c.script);
  assert.ok(scripts[0].includes('[HeheWin.Util]::Opacity(7, 20)'));
  assert.ok(scripts[1].includes('[HeheWin.Util]::Opacity(7, 255)'));
  assert.ok(scripts[2].includes('[HeheWin.Util]::Opacity(7, 128)'));
  assert.ok(scripts[3].includes('[HeheWin.Util]::Opacity(7, 200)'));
  assert.ok(scripts[4].includes('[HeheWin.Util]::Opacity(7, 20)'));
  assert.ok(scripts[5].includes('[HeheWin.Util]::Opacity(7, 20)'));
});

t('WM4 PLACE：坐标/宽高取整夹取，非有限值回退默认 0/0/800/600', async () => {
  const fx = makeFixture();
  const place = (...a) => handlerOf(fx, CH.WINMGR.PLACE)(null, 9, ...a);
  await place(10.6, -40000, 50, 99999);
  await place('abc', Infinity, NaN, undefined);
  await place(40000, 20.4, 30000, 10);
  await place(-30000.2, 30000.2, 100, 80);
  const s = fx.calls.ps.map((c) => c.script);
  assert.ok(s[0].includes('[HeheWin.Util]::Place(9, 11, -30000, 100, 20000)'));
  assert.ok(s[1].includes('[HeheWin.Util]::Place(9, 0, 0, 800, 600)'));
  assert.ok(s[2].includes('[HeheWin.Util]::Place(9, 30000, 20, 20000, 80)'));
  assert.ok(s[3].includes('[HeheWin.Util]::Place(9, -30000, 30000, 100, 80)'));
});

t('WM5 LIST：解析制表符字段、过滤无效行，30 秒缓存与 force 绕过生效', async () => {
  const stdout = [
    '123\t100\t1\tnote\tHello\tWorld',
    '456\t200\t0\tcalc\tTitle',
    '789\t300\t1\tedge\t',
    'not-a-line',
    ' 100\t1\t0\tx\ty',
    'abc\t1\t0\tx\ty',
    '999\t400\t0\tonlyfour',
  ].join('\r\n');
  const fx = makeFixture({ psStdout: stdout });
  const list = handlerOf(fx, CH.WINMGR.LIST);
  const first = await list(null);
  assert.strictEqual(fx.calls.ps.length, 1);
  assert.ok(fx.calls.ps[0].script.includes('[HeheWin.Util]::List()'));
  assert.deepStrictEqual(first, [
    { hwnd: '123', pid: 100, topmost: true, proc: 'note', title: 'Hello\tWorld' },
    { hwnd: '456', pid: 200, topmost: false, proc: 'calc', title: 'Title' },
    { hwnd: '789', pid: 300, topmost: true, proc: 'edge', title: '' },
  ]);
  const second = await list(null, {});
  assert.strictEqual(second, first);
  assert.strictEqual(fx.calls.ps.length, 1);
  const third = await list(null, { force: true });
  assert.strictEqual(fx.calls.ps.length, 2);
  assert.deepStrictEqual(third, first);
  const fourth = await list(null, { force: 0 });
  assert.strictEqual(fx.calls.ps.length, 2);
  assert.strictEqual(fourth, third);
});

t('WM6 LIST 并发合并：同时两次调用只跑一次 PowerShell；warm 成功与失败都不抛', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const fx = makeFixture({
    ps: async (script) => { fx.calls.ps.push({ script }); await gate; return { stdout: '1\t2\t0\tp\tt' }; },
  });
  const list = handlerOf(fx, CH.WINMGR.LIST);
  const p1 = list(null);
  const p2 = list(null);
  release();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.strictEqual(fx.calls.ps.length, 1);
  assert.deepStrictEqual(r1, r2);
  const okFx = makeFixture();
  const warmResult = await okFx.api.warm();
  assert.deepStrictEqual(warmResult, []);
  assert.strictEqual(okFx.calls.ps.length, 1);
  const badFx = makeFixture({ ps: async () => { throw new Error('ps down'); } });
  assert.strictEqual(await badFx.api.warm(), undefined);
});

t('WM7 RULER 横向默认：窗口参数完整，应用 hardenWindow、置顶、加载与查询参数', async () => {
  const fx = makeFixture({ accent: '#ff6600', lang: 'en', app: { isPackaged: false } });
  const r = await handlerOf(fx, CH.WIN.RULER)(null, undefined);
  assert.strictEqual(r, true);
  assert.strictEqual(fx.wins.length, 1);
  const w = fx.wins[0];
  assert.strictEqual(w.opts.width, 600);
  assert.strictEqual(w.opts.height, 56);
  assert.strictEqual(w.opts.frame, false);
  assert.strictEqual(w.opts.transparent, true);
  assert.strictEqual(w.opts.alwaysOnTop, true);
  assert.strictEqual(w.opts.resizable, true);
  assert.strictEqual(w.opts.skipTaskbar, true);
  assert.strictEqual(w.opts.hasShadow, false);
  assert.strictEqual(w.opts.webPreferences.preload, path.join(APP_DIR, 'preload.bundle.js'));
  assert.strictEqual(w.opts.webPreferences.contextIsolation, true);
  assert.strictEqual(w.opts.webPreferences.sandbox, true);
  assert.deepStrictEqual(w.opts.webPreferences.additionalArguments, ['--hehe-packaged=0']);
  assert.deepStrictEqual(fx.calls.hard, [w]);
  assert.deepStrictEqual(w.alwaysTop[0], [true, 'screen-saver']);
  assert.strictEqual(w.maximizable, false);
  assert.strictEqual(w.fullScreenable, false);
  assert.deepStrictEqual(fx.calls.loadFiles[0], { win: w, file: 'ruler.html', opts: { query: { dir: 'h', accent: '#ff6600', lang: 'en' } } });
  assert.strictEqual(fx.api.getRulerWin(), w);
});

t('WM8 RULER 纵向与换新：dir=v 用 56×600，旧活窗口被关闭；旧窗口迟到 closed 不清掉新窗口', async () => {
  const fx = makeFixture({ bounds: { x: 10, y: 20, width: 56, height: 600 } });
  const ruler = handlerOf(fx, CH.WIN.RULER);
  await ruler(null, 'v');
  const first = fx.wins[0];
  assert.strictEqual(first.opts.width, 56);
  assert.strictEqual(first.opts.height, 600);
  assert.strictEqual(fx.calls.loadFiles[0].opts.query.dir, 'v');
  await ruler(null, 'h');
  const second = fx.wins[1];
  assert.strictEqual(first.closed, 1);
  assert.strictEqual(first.destroyed, true);
  assert.strictEqual(fx.api.getRulerWin(), second);
  first.emit('closed');
  assert.strictEqual(fx.api.getRulerWin(), second);
});

t('WM9 RULER 创建容错：getBounds/平台限制抛错时回退默认几何并继续创建', async () => {
  const over = (win) => { win.getBoundsThrows = true; win.maximizableThrows = true; win.fullScreenableThrows = true; };
  const f2 = makeFixture({ onCreate: over });
  await handlerOf(f2, CH.WIN.RULER)(null, 'h');
  const w = f2.wins[0];
  assert.strictEqual(w.maximizable, false);
  assert.strictEqual(w.fullScreenable, false);
  assert.strictEqual(f2.calls.loadFiles.length, 1);
  f2.prefs.rulerMinLen = 160;
  await handlerOf(f2, CH.WIN.RULER_RESIZE)(null, 0, 0);
  assert.deepStrictEqual(w.bounds, { x: 0, y: 0, width: 600, height: 56 });
  await handlerOf(f2, CH.WIN.RULER_RESIZE)(null, 300, 56);
  assert.deepStrictEqual(w.bounds, { x: 0, y: 0, width: 300, height: 56 });
});

t('WM10 RULER_CLOSE：活窗口关闭；空/已销毁窗口不重复关，仍返回 true', async () => {
  const fx = makeFixture();
  const close = () => handlerOf(fx, CH.WIN.RULER_CLOSE)(null);
  assert.strictEqual(await close(), true);
  await handlerOf(fx, CH.WIN.RULER)(null, 'h');
  const w = fx.wins[0];
  assert.strictEqual(await close(), true);
  assert.strictEqual(w.closed, 1);
  assert.strictEqual(fx.api.getRulerWin(), null);
  assert.strictEqual(await close(), true);
  await handlerOf(fx, CH.WIN.RULER)(null, 'h');
  const w2 = fx.wins[1];
  w2.destroyed = true;
  assert.strictEqual(await close(), true);
  assert.strictEqual(w2.closed, 0);
  assert.strictEqual(fx.api.getRulerWin(), w2);
});

t('WM11 RULER_MOVE：无窗口/已销毁返回 false；按工作区夹取并同步几何给后续缩放', async () => {
  const fx = makeFixture({ bounds: { x: 0, y: 0, width: 600, height: 56 } });
  fx.display = { workArea: { x: 100, y: 200, width: 1000, height: 800 } };
  const move = (...a) => handlerOf(fx, CH.WIN.RULER_MOVE)(null, ...a);
  assert.strictEqual(await move(0, 0), false);
  await handlerOf(fx, CH.WIN.RULER)(null, 'h');
  const w = fx.wins[0];
  assert.strictEqual(await move(-500, 0), true);
  assert.deepStrictEqual(w.position, [-460, 200]);
  assert.deepStrictEqual(fx.calls.displayPts[0], { x: -480, y: 20 });
  assert.strictEqual(await move(2000, 2000), true);
  assert.deepStrictEqual(w.position, [1060, 960]);
  assert.strictEqual(await move(10.4, 20.6), true);
  assert.deepStrictEqual(w.position, [10, 200]);
  assert.deepStrictEqual(fx.calls.displayPts[2], { x: 30, y: 41 });
  assert.strictEqual(await move('abc', undefined), true);
  assert.deepStrictEqual(w.position, [0, 200]);
  await handlerOf(fx, CH.WIN.RULER_RESIZE)(null, 400, 40);
  assert.deepStrictEqual(w.bounds, { x: 0, y: 200, width: 400, height: 56 });
  w.destroyed = true;
  assert.strictEqual(await move(1, 1), false);
});

t('WM12 RULER_RESIZE 横向：默认/最大值/下限夹取、start 锚点、无效偏好回退 160', async () => {
  const fx = makeFixture({ bounds: { x: 100, y: 100, width: 600, height: 56 } });
  fx.display = { workArea: { x: 0, y: 0, width: 1920, height: 1080 } };
  await handlerOf(fx, CH.WIN.RULER)(null, 'h');
  const w = fx.wins[0];
  const resize = (...a) => handlerOf(fx, CH.WIN.RULER_RESIZE)(null, ...a);
  fx.prefs.rulerMinLen = 200;
  assert.strictEqual(await resize(1000, 999), true);
  assert.deepStrictEqual(w.bounds, { x: 100, y: 100, width: 1000, height: 56 });
  assert.deepStrictEqual(fx.calls.displayPts[0], { x: 120, y: 120 });
  assert.strictEqual(await resize(50, 0), true);
  assert.deepStrictEqual(w.bounds, { x: 100, y: 100, width: 200, height: 56 });
  assert.strictEqual(await resize(5000, 0), true);
  assert.deepStrictEqual(w.bounds, { x: 100, y: 100, width: 1920, height: 56 });
  assert.strictEqual(await resize(600, 0, 'start'), true);
  assert.deepStrictEqual(w.bounds, { x: 100 + 1920 - 600, y: 100, width: 600, height: 56 });
  assert.strictEqual(await resize(0, 0), true);
  assert.deepStrictEqual(w.bounds, { x: 1420, y: 100, width: 600, height: 56 });
  fx.prefs.rulerMinLen = 0;
  assert.strictEqual(await resize(50, 0), true);
  assert.strictEqual(w.bounds.width, 160);
  fx.prefs.rulerMinLen = '300';
  assert.strictEqual(await resize(50, 0), true);
  assert.strictEqual(w.bounds.width, 160);
});

t('WM13 RULER_RESIZE 纵向：按 height 计算、宽度固定 56，start 锚点调整 y；无窗口/销毁返回 false', async () => {
  const fx = makeFixture({ bounds: { x: 10, y: 20, width: 56, height: 600 } });
  fx.display = { workArea: { x: 0, y: 0, width: 800, height: 1000 } };
  const resize = (...a) => handlerOf(fx, CH.WIN.RULER_RESIZE)(null, ...a);
  assert.strictEqual(await resize(100, 100), false);
  await handlerOf(fx, CH.WIN.RULER)(null, 'v');
  const w = fx.wins[0];
  fx.prefs.rulerMinLen = 240;
  assert.strictEqual(await resize(900, 800), true);
  assert.deepStrictEqual(w.bounds, { x: 10, y: 20, width: 56, height: 800 });
  assert.strictEqual(await resize(0, 100, 'start'), true);
  assert.deepStrictEqual(w.bounds, { x: 10, y: 580, width: 56, height: 240 });
  fx.prefs.rulerMinLen = 240;
  assert.strictEqual(await resize(0, 50, 'start'), true);
  assert.deepStrictEqual(w.bounds, { x: 10, y: 580, width: 56, height: 240 });
  assert.strictEqual(await resize(0, 2000), true);
  assert.deepStrictEqual(w.bounds, { x: 10, y: 580, width: 56, height: 1000 });
  assert.strictEqual(await resize(0, 0), true);
  assert.deepStrictEqual(w.bounds, { x: 10, y: 580, width: 56, height: 1000 });
  w.destroyed = true;
  assert.strictEqual(await resize(100, 100), false);
});

t('WM14 贴图窗口创建成功：按主屏 50%×70% 等比缩放，查询参数与尺寸返回值正确', async () => {
  const fx = makeFixture({ imageSize: { width: 1000, height: 800 }, accent: '#123456', lang: 'en', app: { isPackaged: true } });
  const r = await fx.api.createPinWindow('C:\\tmp\\pic.png');
  assert.deepStrictEqual(r, { id: 1, w: 1000, h: 800 });
  assert.strictEqual(fx.wins.length, 1);
  const w = fx.wins[0];
  assert.strictEqual(w.opts.width, 600);
  assert.strictEqual(w.opts.height, 480);
  assert.strictEqual(w.opts.frame, false);
  assert.strictEqual(w.opts.transparent, true);
  assert.strictEqual(w.opts.alwaysOnTop, true);
  assert.strictEqual(w.opts.resizable, false);
  assert.strictEqual(w.opts.skipTaskbar, true);
  assert.strictEqual(w.opts.hasShadow, true);
  assert.strictEqual(w.opts.webPreferences.preload, path.join(APP_DIR, 'preload.bundle.js'));
  assert.deepStrictEqual(w.opts.webPreferences.additionalArguments, ['--hehe-packaged=1']);
  assert.deepStrictEqual(fx.calls.hard, [w]);
  assert.deepStrictEqual(w.alwaysTop[0], [true, 'screen-saver']);
  assert.deepStrictEqual(fx.calls.loadFiles[0], { win: w, file: 'pin.html', opts: { query: { id: '1', src: 'C:\\tmp\\pic.png', accent: '#123456', lang: 'en' } } });
  assert.deepStrictEqual(fx.api.pinWindows(), [w]);
});

t('WM15 贴图窗口缩放边界：小图 1 倍并保底 80×60，宽/高约束分别按比例缩并取整', async () => {
  const small = makeFixture({ imageSize: { width: 20, height: 20 } });
  await small.api.createPinWindow('small.png');
  assert.strictEqual(small.wins[0].opts.width, 80);
  assert.strictEqual(small.wins[0].opts.height, 60);
  const medium = makeFixture({ imageSize: { width: 100, height: 50 } });
  await medium.api.createPinWindow('medium.png');
  assert.strictEqual(medium.wins[0].opts.width, 100);
  assert.strictEqual(medium.wins[0].opts.height, 60);
  const wide = makeFixture({ imageSize: { width: 4000, height: 400 } });
  await wide.api.createPinWindow('wide.png');
  assert.strictEqual(wide.wins[0].opts.width, 600);
  assert.strictEqual(wide.wins[0].opts.height, 60);
  const tall = makeFixture({ imageSize: { width: 100, height: 4000 } });
  await tall.api.createPinWindow('tall.png');
  assert.strictEqual(tall.wins[0].opts.width, 80);
  assert.strictEqual(tall.wins[0].opts.height, 700);
});

t('WM16 贴图窗口创建失败：读不到图直接抛错；loadFile 失败销毁窗口并清理表与自有临时图', async () => {
  const bad = makeFixture({ imageSize: { width: 0, height: 10 } });
  await assert.rejects(() => bad.api.createPinWindow('bad.png'), /无法读取图片/);
  assert.strictEqual(bad.wins.length, 0);
  const src = 'C:\\temp\\hehe-pin-1.png';
  const fx = makeFixture({ onLoadFile: async () => { throw new Error('load fail'); } });
  fx.ownNames = ['hehe-pin-1.png'];
  await assert.rejects(() => fx.api.createPinWindow(src), /load fail/);
  const w = fx.wins[0];
  assert.strictEqual(w.destroyedCount, 1);
  assert.strictEqual(fx.calls.rm.length, 1);
  assert.deepStrictEqual(fx.calls.rm[0], [src, { force: true }]);
  assert.deepStrictEqual(fx.api.pinWindows(), []);
  const fx2 = makeFixture({ onCreate: (w) => { w.destroyThrows = true; }, onLoadFile: async () => { throw new Error('boom'); } });
  await assert.rejects(() => fx2.api.createPinWindow('temp.png'), /boom/);
  assert.deepStrictEqual(fx2.api.pinWindows(), []);
  const fx3 = makeFixture({ onLoadFile: async (w) => { w.destroyed = true; throw new Error('already gone'); } });
  await assert.rejects(() => fx3.api.createPinWindow('C:\\temp\\tmp.png'), /already gone/);
  assert.strictEqual(fx3.wins[0].destroyedCount, 0);
});

t('WM17 贴图窗口关闭清理：只删自有临时图，重复 closed 幂等；rm 抛错吞掉不阻断', async () => {
  const fx = makeFixture();
  await fx.api.createPinWindow('C:\\temp\\hehe-pin-2.png');
  fx.ownNames = ['hehe-pin-2.png'];
  const w = fx.wins[0];
  w.close();
  assert.strictEqual(fx.calls.rm.length, 1);
  assert.deepStrictEqual(fx.calls.rm[0], ['C:\\temp\\hehe-pin-2.png', { force: true }]);
  assert.deepStrictEqual(fx.api.pinWindows(), []);
  w.emit('closed');
  assert.strictEqual(fx.calls.rm.length, 1);
  const fx2 = makeFixture();
  await fx2.api.createPinWindow('C:\\docs\\user.png');
  fx2.wins[0].close();
  assert.strictEqual(fx2.calls.rm.length, 0);
  const fx3 = makeFixture();
  fx3.ownNames = ['hehe-pin-3.png'];
  await fx3.api.createPinWindow('C:\\temp\\hehe-pin-3.png');
  fx3.rmThrows = true;
  fx3.wins[0].close();
  assert.strictEqual(fx3.calls.rm.length, 1);
  assert.deepStrictEqual(fx3.api.pinWindows(), []);
});

t('WM18 PIN_MOVE/PIN_RESIZE/PIN_CLOSE：按 id 归一查找、已销毁视作不存在、移动缩放取整夹取', async () => {
  const fx = makeFixture();
  const move = (...a) => handlerOf(fx, CH.WIN.PIN_MOVE)(null, ...a);
  const resize = (...a) => handlerOf(fx, CH.WIN.PIN_RESIZE)(null, ...a);
  const close = (...a) => handlerOf(fx, CH.WIN.PIN_CLOSE)(null, ...a);
  assert.strictEqual(await move(null, 1, 1), false);
  assert.strictEqual(await move('x', 1, 1), false);
  assert.strictEqual(await resize('x', 100, 100), false);
  assert.strictEqual(await close('x'), false);
  await fx.api.createPinWindow('a.png');
  const w = fx.wins[0];
  assert.strictEqual(await move(String(w.id), 10.4, 20.6), true, 'move');
  assert.deepStrictEqual(w.position, [10, 21]);
  assert.strictEqual(await resize(w.id, 10.4, 5.2), true, 'resize1');
  assert.deepStrictEqual(w.size, [80, 60]);
  assert.strictEqual(await resize(w.id, 99.6, 60.4), true, 'resize2');
  assert.deepStrictEqual(w.size, [100, 60]);
  w.destroyed = true;
  assert.strictEqual(await move(w.id, 1, 1), false);
  assert.strictEqual(await resize(w.id, 1, 1), false);
  assert.strictEqual(await close(w.id), false);
  assert.strictEqual(await close(w.id), false);
  w.emit('closed');
  assert.deepStrictEqual(fx.api.pinWindows(), []);
  await fx.api.createPinWindow('b.png');
  const w2 = fx.wins[1];
  assert.strictEqual(await close(w2.id), true, 'close2');
  assert.strictEqual(w2.closed, 1);
  assert.deepStrictEqual(fx.api.pinWindows(), []);
  assert.strictEqual(await close(w2.id), false);
});

done();