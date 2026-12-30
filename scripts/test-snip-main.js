'use strict';
/* snip 主进程域行为测试：假 electron 注入 BrowserWindow/desktopCapturer/screen/clipboard/nativeImage/dialog，
 * 覆盖截图启动与并发闸、显示器画面匹配与重试、覆盖窗失败清理、标注图完成动作（取消/区域/复制/贴图/OCR/另存）与剪贴板贴图。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createSuite, assert } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const CH = require('../lib/channels').CHANNELS;

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('snip-png-payload'),
]);
const PNG_DATA_URL = 'data:image/png;base64,' + PNG.toString('base64');

function validImage(png) {
  return { isEmpty: () => false, toPNG: () => (png || PNG) };
}
function emptyImage() {
  return { isEmpty: () => true, toPNG: () => Buffer.alloc(0) };
}

const electronPath = require.resolve('electron');
const snipPath = require.resolve('../ipc/snip');
const origElectronCache = require.cache[electronPath];
const origSnipCache = require.cache[snipPath];

const state = {
  tempDir: '',
  windows: [],
  point: { x: 10, y: 20 },
  display: null,
  primary: null,
  getSourcesImpl: null,
  getSourcesCalls: [],
  loadFileImpl: null,
  saveResult: { canceled: true },
  dialogCalls: [],
  clipboardImage: null,
  clipboardWrites: [],
  createPinImpl: null,
  pins: [],
  hardened: [],
  createImageFactory: null,
  accent: 'blue',
  lang: 'zh',
  parentWin: { tag: 'main-parent' },
};

function FakeWindow(opts) {
  this.opts = opts;
  this.destroyed = false;
  this.destroyCalls = 0;
  this.closeCalls = 0;
  this.showCalls = 0;
  this.handlers = {};
  this.alwaysOnTop = [];
  this.contentBounds = null;
  this.boundsSet = null;
  this.shown = false;
  this.loadFileCalls = [];
  state.windows.push(this);
}
FakeWindow.prototype.on = function (ev, cb) {
  (this.handlers[ev] = this.handlers[ev] || []).push(cb);
  return this;
};
FakeWindow.prototype.isDestroyed = function () { return this.destroyed; };
FakeWindow.prototype.close = function () {
  this.closeCalls++;
  if (!this.destroyed) {
    this.destroyed = true;
    for (const cb of (this.handlers.closed || []).slice()) cb();
  }
};
FakeWindow.prototype.destroy = function () {
  this.destroyCalls++;
  this.destroyed = true;
};
FakeWindow.prototype.setAlwaysOnTop = function (flag, level) { this.alwaysOnTop.push(level || flag); };
FakeWindow.prototype.setContentBounds = function (b) { this.contentBounds = b; };
FakeWindow.prototype.setBounds = function (b) { this.boundsSet = b; };
FakeWindow.prototype.loadFile = async function (file, opts) {
  this.loadFileCalls.push([file, opts]);
  if (state.loadFileImpl) await state.loadFileImpl(this, file, opts);
};
FakeWindow.prototype.show = function () { this.shown = true; this.showCalls++; };

const fakeElectron = {
  app: { getPath: (k) => (k === 'temp' ? state.tempDir : ''), isPackaged: false },
  BrowserWindow: FakeWindow,
  desktopCapturer: {
    getSources: async (opts) => {
      state.getSourcesCalls.push(opts);
      if (state.getSourcesImpl) return state.getSourcesImpl(opts);
      return [{ display_id: '7', thumbnail: validImage() }];
    },
  },
  screen: {
    getCursorScreenPoint: () => state.point,
    getDisplayNearestPoint: (pt) => { state.pointArg = pt; return state.display; },
    getPrimaryDisplay: () => state.primary,
  },
  clipboard: {
    readImage: () => state.clipboardImage || emptyImage(),
    writeImage: (img) => { state.clipboardWrites.push(img); },
  },
  nativeImage: {
    createFromDataURL: (url) => {
      if (state.createImageFactory) return state.createImageFactory(String(url));
      if (String(url).includes('empty')) return emptyImage();
      return validImage();
    },
  },
  dialog: {
    showSaveDialog: async (...args) => {
      state.dialogCalls.push(args);
      return state.saveResult;
    },
  },
};

require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: fakeElectron };
delete require.cache[snipPath];
const registerSnip = require('../ipc/snip');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-snip-main-test-'));
const defaultTempDir = path.join(base, 'tmp');
fs.mkdirSync(defaultTempDir, { recursive: true });
state.tempDir = defaultTempDir;
function clearTemp() {
  for (const n of fs.readdirSync(state.tempDir)) {
    fs.rmSync(path.join(state.tempDir, n), { recursive: true, force: true });
  }
}
function makeRef(v) {
  let val = v;
  return { get: () => val, set: (x) => { val = x; } };
}
const handlers = new Map();
const events = [];
const snipWinRef = makeRef(null);
const snipSrcFileRef = makeRef(null);
const winRef = makeRef(state.parentWin);
const api = registerSnip({
  handle: (ch, fn) => handlers.set(ch, fn),
  send: (ch, payload) => events.push({ ch, payload }),
  createPinWindow: async (file) => {
    state.pins.push(file);
    if (state.createPinImpl) return state.createPinImpl(file);
    return { ok: true };
  },
  hardenWindow: (w) => state.hardened.push(w),
  winRef,
  snipWinRef,
  snipSrcFileRef,
  currentAccent: () => state.accent,
  uiLang: () => state.lang,
});
const call = (ch, ...args) => handlers.get(ch)({}, ...args);
function reset(extra) {
  state.tempDir = defaultTempDir;
  clearTemp();
  state.windows = [];
  state.point = { x: 10, y: 20 };
  state.pointArg = null;
  state.display = {
    id: 7, scaleFactor: 1.25,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    size: { width: 1920, height: 1080 },
  };
  state.primary = state.display;
  state.getSourcesImpl = null;
  state.getSourcesCalls = [];
  state.loadFileImpl = null;
  state.saveResult = { canceled: true };
  state.dialogCalls = [];
  state.clipboardImage = null;
  state.clipboardWrites = [];
  state.createPinImpl = null;
  state.pins = [];
  state.hardened = [];
  state.createImageFactory = null;
  state.accent = 'blue';
  state.lang = 'zh';
  winRef.set(state.parentWin);
  snipWinRef.set(null);
  snipSrcFileRef.set(null);
  events.length = 0;
  if (extra) Object.assign(state, extra);
}
function tick(ms) { return new Promise((r) => setTimeout(r, ms || 0)); }
async function waitUntil(fn, ms) {
  const deadline = Date.now() + (ms || 3000);
  while (Date.now() < deadline) {
    if (fn()) return true;
    await tick(5);
  }
  return fn();
}
function lastEvent(ch) {
  for (let i = events.length - 1; i >= 0; i--) if (events[i].ch === ch) return events[i];
  return null;
}

t('SNIPM1 启动区域截图：窗口安全选项、屏幕坐标映射、临时图与关闭清理', async () => {
  reset();
  const r = await api.snipStart('region');
  assert.deepStrictEqual(r, { ok: true });
  assert.strictEqual(state.windows.length, 1);
  const win = state.windows[0];
  assert.strictEqual(win.opts.frame, false);
  assert.strictEqual(win.opts.transparent, true);
  assert.strictEqual(win.opts.alwaysOnTop, true);
  assert.strictEqual(win.opts.resizable, false);
  assert.strictEqual(win.opts.skipTaskbar, true);
  assert.strictEqual(win.opts.hasShadow, false);
  assert.strictEqual(win.opts.show, false);
  assert.strictEqual(win.opts.x, 0);
  assert.strictEqual(win.opts.y, 0);
  assert.strictEqual(win.opts.width, 1920);
  assert.strictEqual(win.opts.height, 1080);
  assert.strictEqual(win.opts.webPreferences.contextIsolation, true);
  assert.strictEqual(win.opts.webPreferences.sandbox, true);
  assert.ok(win.opts.webPreferences.preload.endsWith(path.join('..', 'preload.bundle.js')) || win.opts.webPreferences.preload.endsWith('preload.bundle.js'));
  assert.deepStrictEqual(win.alwaysOnTop, ['screen-saver']);
  assert.deepStrictEqual(win.contentBounds, { x: 0, y: 0, width: 1920, height: 1080 });
  assert.strictEqual(win.shown, true);
  assert.strictEqual(state.hardened.length, 1);
  assert.strictEqual(state.hardened[0], win);
  assert.strictEqual(state.pointArg, state.point);
  const cap = state.getSourcesCalls[0];
  assert.deepStrictEqual(cap, { types: ['screen'], thumbnailSize: { width: 2400, height: 1350 } });
  assert.strictEqual(win.loadFileCalls.length, 1);
  assert.strictEqual(win.loadFileCalls[0][0], 'snip.html');
  const file = snipSrcFileRef.get();
  assert.ok(file && file.startsWith(state.tempDir));
  assert.strictEqual(snipWinRef.get(), win);
  assert.deepStrictEqual(await fs.promises.readFile(file), PNG);
  assert.deepStrictEqual(win.loadFileCalls[0][1], {
    query: {
      src: file, mode: 'region', dx: '0', dy: '0', scale: '1.25',
      w: '1920', h: '1080', accent: 'blue', lang: 'zh',
    },
  });
  win.close();
  await waitUntil(() => snipWinRef.get() === null && snipSrcFileRef.get() === null && !fs.existsSync(file));
  assert.strictEqual(snipWinRef.get(), null);
  assert.strictEqual(snipSrcFileRef.get(), null);
  assert.strictEqual(fs.existsSync(file), false);
  clearTemp();
});

t('SNIPM2 启动并发闸、旧窗关闭、非 region 模式归一与加载失败清理', async () => {
  reset();
  let release;
  state.loadFileImpl = () => new Promise((r) => { release = r; });
  const p1 = api.snipStart('region');
  for (let w = 0; typeof release !== 'function' && w < 1000; w += 5) await tick(5);
  assert.strictEqual(typeof release, 'function');
  const busy = await Promise.race([
    api.snipStart('region'),
    new Promise((resolve) => setTimeout(() => resolve('BUSY_TIMEOUT'), 200)),
  ]);
  assert.deepStrictEqual(busy, { ok: false, busy: true }, '第二次并发启动必须在首次结束前返回 busy');
  release();
  assert.deepStrictEqual(await p1, { ok: true });
  assert.strictEqual(state.windows.length, 1);
  const winA = state.windows[0];
  const fileA = snipSrcFileRef.get();

  reset();
  state.loadFileImpl = null;
  const oldWin = { closeCalls: 0, closed: false, close() { this.closeCalls++; this.closed = true; }, isDestroyed: () => false };
  snipWinRef.set(oldWin);
  const r = await api.snipStart('annotate-extra');
  assert.deepStrictEqual(r, { ok: true });
  assert.strictEqual(oldWin.closeCalls, 1);
  assert.strictEqual(oldWin.closed, true);
  const winB = state.windows[0];
  const fileB = snipSrcFileRef.get();
  assert.strictEqual(snipWinRef.get(), winB);
  assert.strictEqual(state.windows[0].loadFileCalls[0][1].query.mode, 'annotate');
  // 旧窗迟到的 closed 回调不得清掉新截图与新窗口
  for (const cb of (winA.handlers.closed || [])) cb();
  await tick(10);
  assert.strictEqual(snipWinRef.get(), winB);
  assert.strictEqual(snipSrcFileRef.get(), fileB);
  assert.strictEqual(fs.existsSync(fileB), true);
  winB.close();
  await waitUntil(() => !fs.existsSync(fileA));
  assert.strictEqual(fs.existsSync(fileA), false);

  reset();
  state.loadFileImpl = async () => { throw new Error('load fail'); };
  await assert.rejects(() => api.snipStart('region'), /load fail/);
  assert.strictEqual(state.windows.length, 1);
  assert.strictEqual(state.windows[0].destroyCalls, 1);
  assert.strictEqual(state.windows[0].destroyed, true);
  assert.strictEqual(snipWinRef.get(), null);
  assert.strictEqual(snipSrcFileRef.get(), null);
  assert.deepStrictEqual(fs.readdirSync(state.tempDir), []);
});

t('SNIPM3 显示器画面匹配：主屏兜底、多源无匹配重试两次、空画面与首次异常重试', async () => {
  reset();
  state.getSourcesImpl = async () => [
    { display_id: '999', thumbnail: validImage(Buffer.from('WRONG')) },
    { display_id: '7', thumbnail: validImage(Buffer.from('RIGHT')) },
  ];
  // 主屏 id=7 但没有任何 source 匹配 id：允许兜底第一个源
  state.getSourcesImpl = async () => [
    { display_id: '999', thumbnail: validImage(Buffer.from('FIRST')) },
    { display_id: '888', thumbnail: validImage(Buffer.from('SECOND')) },
  ];
  assert.deepStrictEqual(await api.snipStart('region'), { ok: true });
  assert.strictEqual(state.getSourcesCalls.length, 1);
  const f1 = snipSrcFileRef.get();
  assert.strictEqual(await fs.promises.readFile(f1, 'utf8'), 'FIRST');
  state.windows[0].close();
  await tick(10);

  reset();
  state.display = { id: 8, scaleFactor: 1, bounds: { x: 0, y: 0, width: 800, height: 600 }, size: { width: 800, height: 600 } };
  state.primary = { id: 7 };
  state.getSourcesImpl = async () => [
    { display_id: '7', thumbnail: validImage() },
    { display_id: '9', thumbnail: validImage() },
  ];
  await assert.rejects(() => api.snipStart('region'), /无法定位当前显示器的画面/);
  assert.strictEqual(state.getSourcesCalls.length, 2);
  assert.strictEqual(snipWinRef.get(), null);
  assert.strictEqual(snipSrcFileRef.get(), null);
  assert.deepStrictEqual(fs.readdirSync(state.tempDir), []);

  reset();
  state.getSourcesImpl = async () => [{ display_id: '7', thumbnail: emptyImage() }];
  await assert.rejects(() => api.snipStart('region'), /屏幕捕获返回空画面/);
  assert.strictEqual(state.getSourcesCalls.length, 2);
  assert.strictEqual(snipWinRef.get(), null);
  assert.deepStrictEqual(fs.readdirSync(state.tempDir), []);

  reset();
  let n = 0;
  state.getSourcesImpl = async () => {
    n++;
    if (n === 1) throw new Error('capture boom');
    return [{ display_id: '7', thumbnail: validImage(Buffer.from('RETRY_OK')) }];
  };
  assert.deepStrictEqual(await api.snipStart('region'), { ok: true });
  assert.strictEqual(state.getSourcesCalls.length, 2);
  assert.strictEqual(await fs.promises.readFile(snipSrcFileRef.get(), 'utf8'), 'RETRY_OK');
  state.windows[0].close();
  await tick(10);
});

t('SNIPM4 FINISH 取消与区域选择：关窗、必须回发 snip:region，空 dataUrl 拒绝', async () => {
  reset();
  const win = new FakeWindow({});
  snipWinRef.set(win);
  assert.deepStrictEqual(await call(CH.SNIP.FINISH, { action: 'cancel' }), { ok: true });
  assert.strictEqual(win.closeCalls, 1);
  assert.strictEqual(snipWinRef.get(), null);
  assert.deepStrictEqual(lastEvent('snip:region'), { ch: 'snip:region', payload: null });

  reset();
  const win2 = new FakeWindow({});
  snipWinRef.set(win2);
  assert.deepStrictEqual(await call(CH.SNIP.FINISH, { action: 'region', rect: { x: 1, y: 2, w: 30, h: 40 } }), { ok: true });
  assert.deepStrictEqual(lastEvent('snip:region').payload, { x: 1, y: 2, w: 30, h: 40 });
  assert.strictEqual(win2.closeCalls, 1);

  reset();
  assert.deepStrictEqual(await call(CH.SNIP.FINISH, { action: 'region' }), { ok: true });
  assert.deepStrictEqual(lastEvent('snip:region'), { ch: 'snip:region', payload: null });

  reset();
  assert.deepStrictEqual(await call(CH.SNIP.FINISH, { action: 'copy' }), { ok: false });
  assert.strictEqual(lastEvent('snip:region'), null);
  assert.strictEqual(state.clipboardWrites.length, 0);
});

t('SNIPM5 复制到剪贴板、非 PNG 归一化与 PNG 严格校验', async () => {
  reset();
  assert.deepStrictEqual(await call(CH.SNIP.FINISH, { action: 'copy', dataUrl: PNG_DATA_URL }), { ok: true });
  assert.strictEqual(state.clipboardWrites.length, 1);
  assert.strictEqual(state.clipboardWrites[0].isEmpty(), false);

  reset();
  state.createImageFactory = (url) => (url.includes('empty') ? emptyImage() : validImage());
  await assert.rejects(
    () => call(CH.SNIP.FINISH, { action: 'copy', dataUrl: 'data:image/png;base64,empty' }),
    /截图数据无效，未能复制到剪贴板/
  );
  assert.strictEqual(state.clipboardWrites.length, 0);

  reset();
  const jpegUrl = 'data:image/jpeg;base64,AAA';
  const pinRes = await call(CH.SNIP.FINISH, { action: 'pin', dataUrl: jpegUrl });
  assert.strictEqual(pinRes.ok, true);
  assert.strictEqual(state.pins.length, 1);
  assert.strictEqual(state.pins[0], pinRes.path);
  assert.deepStrictEqual(await fs.promises.readFile(pinRes.path), PNG);
  fs.rmSync(pinRes.path, { force: true });

  reset();
  state.createImageFactory = () => emptyImage();
  await assert.rejects(
    () => call(CH.SNIP.FINISH, { action: 'pin', dataUrl: jpegUrl }),
    /截图数据格式不合法（仅支持 PNG data URL）/
  );
  assert.deepStrictEqual(fs.readdirSync(state.tempDir), []);

  reset();
  await assert.rejects(
    () => call(CH.SNIP.FINISH, { action: 'pin', dataUrl: 'data:image/png;base64,' + Buffer.from('notpngdata').toString('base64') }),
    /截图数据为空、超过 32MB 或不是有效 PNG/
  );
  await assert.rejects(() => call(CH.SNIP.FINISH, { action: 'pin', dataUrl: 123 }), /截图数据格式不合法/);
  await assert.rejects(() => call(CH.SNIP.FINISH, { action: 'pin', dataUrl: 'https://example.com/a.png' }), /截图数据格式不合法/);
  assert.deepStrictEqual(fs.readdirSync(state.tempDir), []);
});

t('SNIPM6 贴图、OCR、另存为与未知动作：成功路径、取消与失败清理', async () => {
  reset();
  const ocrRes = await call(CH.SNIP.FINISH, { action: 'ocr', dataUrl: PNG_DATA_URL });
  assert.strictEqual(ocrRes.ok, true);
  assert.ok(ocrRes.path.startsWith(state.tempDir));
  assert.deepStrictEqual(lastEvent('snip:ocr').payload, ocrRes.path);
  assert.deepStrictEqual(await fs.promises.readFile(ocrRes.path), PNG);
  fs.rmSync(ocrRes.path, { force: true });

  reset();
  state.saveResult = { canceled: true };
  assert.deepStrictEqual(await call(CH.SNIP.FINISH, { action: 'save', dataUrl: PNG_DATA_URL }), { ok: false });
  assert.strictEqual(state.dialogCalls.length, 1);
  assert.strictEqual(state.dialogCalls[0][0], state.parentWin);
  assert.strictEqual(state.dialogCalls[0][1].filters[0].extensions[0], 'png');
  assert.ok(state.dialogCalls[0][1].defaultPath.startsWith('截图-'));
  assert.deepStrictEqual(fs.readdirSync(state.tempDir), []);

  reset();
  const dest = path.join(base, 'saved-shot.png');
  state.saveResult = { canceled: false, filePath: dest };
  const saved = await call(CH.SNIP.FINISH, { action: 'save', dataUrl: PNG_DATA_URL });
  assert.deepStrictEqual(saved, { ok: true, path: dest });
  assert.deepStrictEqual(await fs.promises.readFile(dest), PNG);
  fs.rmSync(dest, { force: true });
  assert.deepStrictEqual(fs.readdirSync(state.tempDir), []);

  reset();
  assert.deepStrictEqual(await call(CH.SNIP.FINISH, { action: 'weird', dataUrl: PNG_DATA_URL }), { ok: false });
  assert.deepStrictEqual(fs.readdirSync(state.tempDir), []);

  reset();
  state.createPinImpl = async () => { throw new Error('pin fail'); };
  await assert.rejects(() => call(CH.SNIP.FINISH, { action: 'pin', dataUrl: PNG_DATA_URL }), /pin fail/);
  assert.strictEqual(state.pins.length, 1);
  assert.deepStrictEqual(fs.readdirSync(state.tempDir), []);
});

t('SNIPM7 剪贴板贴图：空剪贴板、成功贴图、建窗失败清理与写盘失败', async () => {
  reset();
  await assert.rejects(() => call(CH.SNIP.PIN_CLIPBOARD), /剪贴板中没有图片/);

  reset();
  state.clipboardImage = validImage(Buffer.from('CLIP_PNG'));
  state.createPinImpl = async () => ({ pinned: true, winId: 9 });
  const r = await call(CH.SNIP.PIN_CLIPBOARD);
  assert.deepStrictEqual(r, { ok: true, pinned: true, winId: 9 });
  assert.strictEqual(state.pins.length, 1);
  assert.strictEqual(await fs.promises.readFile(state.pins[0], 'utf8'), 'CLIP_PNG');
  fs.rmSync(state.pins[0], { force: true });

  reset();
  state.clipboardImage = validImage(Buffer.from('CLIP_PNG'));
  state.createPinImpl = async () => { throw new Error('pin fail'); };
  await assert.rejects(() => call(CH.SNIP.PIN_CLIPBOARD), /pin fail/);
  assert.strictEqual(state.pins.length, 1);
  assert.deepStrictEqual(fs.readdirSync(state.tempDir), []);

  reset();
  state.tempDir = path.join(base, 'missing-temp-dir');
  state.clipboardImage = validImage(Buffer.from('CLIP_PNG'));
  await assert.rejects(() => call(CH.SNIP.PIN_CLIPBOARD));
});

t('SNIPM8 导出工具函数：snipTmp 位于临时目录并带应用前缀', () => {
  reset();
  const p = api.snipTmp();
  assert.ok(p.startsWith(state.tempDir));
  assert.ok(path.basename(p).includes('snip'));
  assert.ok(p.endsWith('.png'));
  clearTemp();
  try { fs.rmSync(base, { recursive: true, force: true }); } catch (e) {}
  if (origElectronCache) require.cache[electronPath] = origElectronCache; else delete require.cache[electronPath];
  if (origSnipCache) require.cache[snipPath] = origSnipCache; else delete require.cache[snipPath];
});

done();