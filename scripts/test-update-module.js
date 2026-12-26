'use strict';
/* 更新域行为测试：假 electron / 假 electron-updater / 假 fetch + 真实临时目录，
 * 覆盖更新历史、GitHub 检查缓存与节流、electron-updater 回退、自动更新状态机与安装确认、
 * 便携版替换脚本校验/单飞/启动失败恢复、旧包与 .bak 清理、通用下载任务。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { createSuite, assert } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const CH = require('../lib/channels').CHANNELS;
const updateFile = require('../lib/update-file');
const downloadLib = require('../lib/download');

const ROOT = path.resolve(__dirname, '..');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-update-test-'));
const userData = path.join(base, 'userdata');
const updateDir = path.join(userData, 'update');
const resourcesDir = path.join(base, 'resources');
const crashDir = path.join(base, 'crash');
for (const d of [userData, updateDir, resourcesDir, crashDir]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(resourcesDir, 'app-update.yml'), 'provider: generic\n');

const appState = {
  version: '0.14.9',
  packaged: false,
  appPath: ROOT,
  exePath: path.join(base, 'app', '核核工具箱.exe'),
  exits: [],
  quits: 0,
};
const fakeApp = {
  getAppPath: () => appState.appPath,
  getVersion: () => appState.version,
  getPath: (name) => (name === 'userData' ? userData : name === 'exe' ? appState.exePath : base),
  exit: (code) => { appState.exits.push(code); },
  quit: () => { appState.quits++; },
};
Object.defineProperty(fakeApp, 'isPackaged', { get: () => appState.packaged });

const fakeUpdater = new EventEmitter();
fakeUpdater.autoDownload = true;
fakeUpdater.autoInstallOnAppQuit = true;
let updaterCheckCalls = 0;
let downloadCalls = 0;
let installArgs = null;
let updaterMode = 'new';
fakeUpdater.checkForUpdates = async () => {
  updaterCheckCalls++;
  if (updaterMode === 'throw') throw new Error('updater down');
  if (updaterMode === 'null') return null;
  if (updaterMode === 'old') return { updateInfo: { version: '0.14.9' } };
  if (updaterMode === 'new-check') return { updateInfo: { version: '0.15.0', releaseNotes: 'N'.repeat(4500) } };
  if (updaterMode === 'download-fail') return { updateInfo: { version: '0.15.0' } };
  return { updateInfo: { version: '0.15.0' } };
};
fakeUpdater.downloadUpdate = async () => {
  downloadCalls++;
  if (updaterMode === 'download-fail') throw new Error('download exploded');
};
fakeUpdater.quitAndInstall = (...args) => { installArgs = args; };

const cacheKeys = [];
function injectCache(name, exports) {
  let resolved;
  try { resolved = require.resolve(name); } catch (e) { return; }
  cacheKeys.push({ resolved, prev: require.cache[resolved] });
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}
injectCache('electron', { app: fakeApp });
injectCache('electron-updater', { autoUpdater: fakeUpdater });

const envKeys = ['HEHE_PORTABLE', 'PORTABLE_EXECUTABLE_FILE'];
const envBackup = {};
for (const k of envKeys) envBackup[k] = process.env[k];
function restoreEnv() {
  for (const k of envKeys) {
    if (envBackup[k] === undefined) delete process.env[k];
    else process.env[k] = envBackup[k];
  }
}

const propsBackup = {};
for (const k of ['resourcesPath', 'windowsStore']) {
  propsBackup[k] = Object.getOwnPropertyDescriptor(process, k);
}
function setProc(k, v) {
  try { process[k] = v; } catch (e) { Object.defineProperty(process, k, { value: v, configurable: true, writable: true }); }
}
function restoreProc(k) {
  const d = propsBackup[k];
  if (d) Object.defineProperty(process, k, d);
  else { try { delete process[k]; } catch (e) { process[k] = undefined; } }
}

const origFetch = global.fetch;
let fetchCalls = [];
let fetchQueue = [];
global.fetch = async (url, opts) => {
  fetchCalls.push({ url, opts });
  if (!fetchQueue.length) throw new Error('unexpected fetch');
  const next = fetchQueue.shift();
  if (typeof next === 'function') return next(url, opts);
  if (next instanceof Error) throw next;
  return next;
};
function jsonRes(status, body, etag) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (n) => (String(n).toLowerCase() === 'etag' ? (etag === undefined ? null : etag) : null) },
    json: async () => body,
  };
}
function rel(tag, opts) {
  const o = opts || {};
  const assets = o.assets !== undefined ? o.assets : [{
    name: 'hehe-toolbox-Portable-' + tag + '.exe',
    browser_download_url: 'https://example.invalid/' + tag + '.exe',
    size: o.size || 321,
    digest: o.digest === undefined ? 'sha256:' + 'a'.repeat(64) : o.digest,
  }];
  return {
    tag_name: 'v' + tag,
    body: o.body === undefined ? 'release notes' : o.body,
    assets,
    html_url: o.html_url === undefined ? 'https://github.com/xiaohetaoo/hehe-toolbox/releases/tag/v' + tag : o.html_url,
  };
}

const store = new Map();
const handlers = new Map();
const sent = [];
const jobs = new Map();
const prefs = { autoUpdate: false, updateTtlHours: 6 };
let seq = 0;
let latestCancelable = null;
let isQuitting = { value: false, set(v) { this.value = v; } };
const spawnState = { calls: [], factory: null };
const ctx = {
  handle: (ch, fn) => { handlers.set(ch, fn); },
  prefsGet: (k) => prefs[k],
  send: (ch, payload) => { sent.push({ ch, payload }); },
  psSingleQuote: (s) => "'" + String(s).replace(/'/g, "''") + "'",
  spawnDetached: (exe, args, opts) => {
    spawnState.calls.push({ exe, args, opts });
    if (spawnState.factory) return spawnState.factory(exe, args, opts);
    return null;
  },
  storeGet: (k, d) => (store.has(k) ? store.get(k) : d),
  storeSet: (k, v) => { store.set(k, v); },
  jobs,
  crashLogDir: () => crashDir,
  isQuittingRef: isQuitting,
  nextJobSeq: () => ++seq,
  setLatestCancelable: (fn) => { latestCancelable = fn; },
};
const api = require('../ipc/update')(ctx);
const call = (ch, ...args) => handlers.get(ch)({}, ...args);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred, ms = 1500) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (pred()) return;
    await sleep(10);
  }
  throw new Error('waitFor timeout');
}
function streamEvents(id) {
  return sent.filter((e) => e.ch === 'job:stream' && e.payload && e.payload.id === id)
    .map((e) => JSON.parse(e.payload.data));
}
const resetEvents = () => { sent.length = 0; };

t('UPD1 更新历史：列表、读取与未知版本报错', async () => {
  const all = await call(CH.APP.UPDATE_HISTORY, undefined);
  assert.strictEqual(all.currentVersion, '0.14.9');
  assert.ok(Array.isArray(all.versions) && all.versions.some((v) => v.version === '0.14.9'));
  const one = await call(CH.APP.UPDATE_HISTORY, '0.14.9');
  assert.strictEqual(one.version, '0.14.9');
  assert.ok(one.markdown.indexOf('v0.14.9') >= 0);
  assert.throws(() => handlers.get(CH.APP.UPDATE_HISTORY)({}, '9.9.9'), /找不到/);
});

t('UPD2 GitHub 检查：新版本解析、摘要提取、缓存命中与 ETag 304', async () => {
  store.clear();
  prefs.updateTtlHours = 6;
  fetchCalls = [];
  fetchQueue = [jsonRes(200, rel('0.15.0', { body: 'B'.repeat(4100) }), 'W/"etag1"')];
  const r = await call(CH.UPDATE.CHECK, {});
  assert.strictEqual(fetchCalls.length, 1);
  assert.strictEqual(fetchCalls[0].url, 'https://api.github.com/repos/xiaohetaoo/hehe-toolbox/releases/latest');
  assert.strictEqual(fetchCalls[0].opts.headers['User-Agent'], 'hehe-update');
  assert.strictEqual(fetchCalls[0].opts.headers['If-None-Match'], undefined);
  assert.strictEqual(r.current, '0.14.9');
  assert.strictEqual(r.latest, '0.15.0');
  assert.strictEqual(r.hasUpdate, true);
  assert.strictEqual(r.engine, 'github');
  assert.strictEqual(r.notes.length, 4000);
  assert.strictEqual(r.assetName, 'hehe-toolbox-Portable-0.15.0.exe');
  assert.strictEqual(r.assetSize, 321);
  assert.strictEqual(r.assetSha256, 'a'.repeat(64));
  assert.ok(r.htmlUrl.indexOf('/v0.15.0') > 0);
  assert.strictEqual(r.cached, undefined);
  const c = store.get('updateCache');
  assert.strictEqual(c.etag, 'W/"etag1"');
  assert.ok(c.checkedAt > 0);
  assert.deepStrictEqual(c.payload, r);

  const r2 = await call(CH.UPDATE.CHECK, {});
  assert.strictEqual(fetchCalls.length, 1);
  assert.strictEqual(r2.cached, true);
  assert.strictEqual(r2.latest, '0.15.0');
  assert.ok(typeof r2.cacheAge === 'number' && r2.cacheAge >= 0);

  store.get('updateCache').checkedAt = Date.now() - 7 * 3600 * 1000;
  fetchQueue = [jsonRes(304, null, 'W/"etag1"')];
  const r3 = await call(CH.UPDATE.CHECK, {});
  assert.strictEqual(fetchCalls.length, 2);
  assert.strictEqual(fetchCalls[1].opts.headers['If-None-Match'], 'W/"etag1"');
  assert.strictEqual(r3.cached, true);
  assert.strictEqual(r3.notModified, true);
  assert.strictEqual(r3.cacheAge, 0);
  assert.strictEqual(r3.latest, '0.15.0');
  assert.ok(Date.now() - store.get('updateCache').checkedAt < 5000);
});

t('UPD3 检查失败降级、force 节流、无缓存报错与 TTL=0 绕过缓存', async () => {
  const savedCache = store.get('updateCache');
  prefs.updateTtlHours = 6;
  fetchCalls = [];
  fetchQueue = [jsonRes(500, {})];
  await assert.rejects(call(CH.UPDATE.CHECK, { force: true }), (e) => /GitHub API HTTP 500/.test(e.message) && /已使用 \d+ 小时前的缓存/.test(e.message) && /v0\.15\.0/.test(e.message));
  assert.strictEqual(fetchCalls.length, 1);

  const throttle = await call(CH.UPDATE.CHECK, { force: true });
  assert.strictEqual(fetchCalls.length, 1);
  assert.strictEqual(throttle.throttled, true);
  assert.strictEqual(throttle.cached, true);
  assert.ok(throttle.retryAfter >= 1 && throttle.retryAfter <= 10);
  assert.strictEqual(throttle.latest, '0.15.0');

  store.set('updateCache', null);
  await assert.rejects(call(CH.UPDATE.CHECK, { force: true }), /检查更新太频繁/);
  assert.strictEqual(fetchCalls.length, 1);

  const expired = Object.assign({}, savedCache, { checkedAt: Date.now() - 7 * 3600 * 1000 });
  store.set('updateCache', expired);
  fetchQueue = [new Error('boom')];
  await assert.rejects(call(CH.UPDATE.CHECK, {}), (e) => /检查更新失败（网络）：boom/.test(e.message) && /已使用 7 小时前的缓存/.test(e.message) && /v0\.15\.0/.test(e.message));

  store.set('updateCache', null);
  fetchQueue = [new Error('offline')];
  await assert.rejects(call(CH.UPDATE.CHECK, {}), (e) => e.message === '检查更新失败（网络）：offline');

  prefs.updateTtlHours = 0;
  store.set('updateCache', { etag: 'old', checkedAt: Date.now(), payload: savedCache.payload });
  fetchQueue = [jsonRes(200, rel('0.15.1', { assets: [{ name: 'hehe-toolbox-Portable-0.15.1.exe', browser_download_url: 'https://example.invalid/151.exe', size: 99, digest: 'md5:bad' }] }), null)];
  const r = await call(CH.UPDATE.CHECK, {});
  assert.strictEqual(r.latest, '0.15.1');
  assert.strictEqual(r.assetName, 'hehe-toolbox-Portable-0.15.1.exe');
  assert.strictEqual(r.assetSha256, null);
  assert.strictEqual(fetchCalls[fetchCalls.length - 1].opts.headers['If-None-Match'], 'old');
  assert.strictEqual(store.get('updateCache').etag, null);

  prefs.updateTtlHours = 6;
  store.set('updateCache', savedCache);
});

t('UPD4 electron-updater 优先、版本不新回退、异常回退与商店/便携版排除', async () => {
  appState.packaged = true;
  setProc('resourcesPath', resourcesDir);
  delete process.env.HEHE_PORTABLE;
  delete process.env.PORTABLE_EXECUTABLE_FILE;
  try { delete process.windowsStore; } catch (e) { process.windowsStore = undefined; }
  prefs.updateTtlHours = 6;

  const before = updaterCheckCalls;
  updaterMode = 'new-check';
  const r1 = await call(CH.UPDATE.CHECK, {});
  assert.strictEqual(updaterCheckCalls, before + 1);
  assert.strictEqual(r1.engine, 'electron-updater');
  assert.strictEqual(r1.latest, '0.15.0');
  assert.strictEqual(r1.hasUpdate, true);
  assert.strictEqual(r1.notes.length, 4000);
  assert.strictEqual(r1.assetUrl, null);
  assert.strictEqual(r1.assetName, null);
  assert.strictEqual(r1.assetSha256, null);
  assert.strictEqual(r1.htmlUrl, 'https://github.com/xiaohetaoo/hehe-toolbox/releases/latest');
  assert.strictEqual(fakeUpdater.autoDownload, false);
  assert.strictEqual(fakeUpdater.autoInstallOnAppQuit, false);

  store.set('updateCache', null);
  prefs.updateTtlHours = 0;
  fetchQueue = [jsonRes(200, rel('0.15.0'))];
  updaterMode = 'old';
  const r2 = await call(CH.UPDATE.CHECK, {});
  assert.strictEqual(r2.engine, 'github');
  assert.strictEqual(r2.latest, '0.15.0');

  fetchQueue = [jsonRes(200, rel('0.15.0'))];
  updaterMode = 'throw';
  const oldWarn = console.warn;
  console.warn = () => {};
  try {
    const r3 = await call(CH.UPDATE.CHECK, {});
    assert.strictEqual(r3.engine, 'github');
  } finally { console.warn = oldWarn; }

  const checksBeforeExcluded = updaterCheckCalls;
  updaterMode = 'new-check';
  setProc('windowsStore', true);
  fetchQueue = [jsonRes(200, rel('0.15.0'))];
  const r4 = await call(CH.UPDATE.CHECK, {});
  assert.strictEqual(r4.engine, 'github');
  assert.strictEqual(updaterCheckCalls, checksBeforeExcluded);
  try { delete process.windowsStore; } catch (e) { process.windowsStore = undefined; }

  process.env.HEHE_PORTABLE = '1';
  fetchQueue = [jsonRes(200, rel('0.15.0'))];
  const r5 = await call(CH.UPDATE.CHECK, {});
  assert.strictEqual(r5.engine, 'github');
  assert.strictEqual(updaterCheckCalls, checksBeforeExcluded);
  delete process.env.HEHE_PORTABLE;
  updaterMode = 'new';
});

t('UPD5 自动更新状态机：开关/商店排除、旧版旧结果回到 idle、进度刷新、忙碌拒绝与安装确认', async () => {
  appState.packaged = true;
  setProc('resourcesPath', resourcesDir);
  delete process.env.HEHE_PORTABLE;
  try { delete process.windowsStore; } catch (e) { process.windowsStore = undefined; }
  updaterMode = 'new';
  resetEvents();
  const oldLog = console.log;
  console.log = () => {};
  try {
    prefs.autoUpdate = false;
    const c0 = updaterCheckCalls;
    await api.autoUpdateMaybeDownload({ latest: '0.15.0' });
    assert.strictEqual(updaterCheckCalls, c0);
    assert.strictEqual((await call(CH.UPDATE.AUTO_STATE)).state, 'idle');

    prefs.autoUpdate = true;
    setProc('windowsStore', true);
    await api.autoUpdateMaybeDownload({ latest: '0.15.0' });
    assert.strictEqual(updaterCheckCalls, c0);
    assert.strictEqual((await call(CH.UPDATE.AUTO_STATE)).state, 'idle');
    try { delete process.windowsStore; } catch (e) { process.windowsStore = undefined; }

    resetEvents();
    updaterMode = 'null';
    await api.autoUpdateMaybeDownload({ latest: '0.15.0' });
    let st = await call(CH.UPDATE.AUTO_STATE);
    assert.strictEqual(st.state, 'idle');
    assert.deepStrictEqual(st.info, {});

    updaterMode = 'old';
    await api.autoUpdateMaybeDownload({ latest: '0.15.0' });
    st = await call(CH.UPDATE.AUTO_STATE);
    assert.strictEqual(st.state, 'idle');

    resetEvents();
    updaterMode = 'new';
    const d0 = downloadCalls;
    await api.autoUpdateMaybeDownload({ latest: '0.15.0' });
    assert.strictEqual(downloadCalls, d0 + 1);
    const pushStates = sent.filter((e) => e.ch === CH.UPDATE.STATE_PUSH).map((e) => e.payload.state);
    assert.deepStrictEqual(pushStates, ['checking', 'available', 'downloading']);
    st = await call(CH.UPDATE.AUTO_STATE);
    assert.strictEqual(st.state, 'downloading');
    assert.strictEqual(st.info.version, '0.15.0');
    assert.strictEqual(st.readyToInstall, false);
    assert.ok(typeof st.text === 'string' && st.text.length > 0);
    assert.strictEqual(fakeUpdater.autoDownload, false);
    assert.strictEqual(fakeUpdater.autoInstallOnAppQuit, false);
    assert.strictEqual(fakeUpdater.listenerCount('download-progress'), 1);
    assert.strictEqual(fakeUpdater.listenerCount('update-downloaded'), 1);
    assert.strictEqual(fakeUpdater.listenerCount('error'), 1);

    const cRe = updaterCheckCalls;
    const oldWarn5 = console.warn;
    console.warn = () => {};
    try { await api.autoUpdateMaybeDownload({ latest: '0.15.0' }); } finally { console.warn = oldWarn5; }
    assert.strictEqual(updaterCheckCalls, cRe);
    assert.strictEqual(fakeUpdater.listenerCount('download-progress'), 1);

    fakeUpdater.emit('download-progress', { percent: 42 });
    st = await call(CH.UPDATE.AUTO_STATE);
    assert.strictEqual(st.state, 'downloading');
    assert.strictEqual(st.info.percent, 42);
    assert.strictEqual(st.info.version, '0.15.0');
    fakeUpdater.emit('download-progress', { percent: 77 });
    st = await call(CH.UPDATE.AUTO_STATE);
    assert.strictEqual(st.info.percent, 77);

    fakeUpdater.emit('update-downloaded', { version: '0.15.0' });
    st = await call(CH.UPDATE.AUTO_STATE);
    assert.strictEqual(st.state, 'downloaded');
    assert.strictEqual(st.readyToInstall, true);

    jobs.set('busy-job', { cancel: () => {} });
    await assert.rejects(call(CH.UPDATE.INSTALL_NOW), /有任务正在运行/);
    assert.strictEqual(installArgs, null);
    jobs.clear();
    installArgs = null;
    const r = await call(CH.UPDATE.INSTALL_NOW);
    assert.deepStrictEqual(r, { ok: true });
    assert.deepStrictEqual(installArgs, [false, true]);

    fakeUpdater.emit('error', new Error('disk full'));
    st = await call(CH.UPDATE.AUTO_STATE);
    assert.strictEqual(st.state, 'error');
    assert.strictEqual(st.info.error, 'disk full');
    assert.strictEqual(st.readyToInstall, false);
    await assert.rejects(call(CH.UPDATE.INSTALL_NOW), /还没有下载好的更新包/);

    updaterMode = 'throw';
    resetEvents();
    await api.autoUpdateMaybeDownload({ latest: '0.15.0' });
    st = await call(CH.UPDATE.AUTO_STATE);
    assert.strictEqual(st.state, 'error');
    assert.strictEqual(st.info.error, 'updater down');

    updaterMode = 'download-fail';
    resetEvents();
    await api.autoUpdateMaybeDownload({ latest: '0.15.0' });
    st = await call(CH.UPDATE.AUTO_STATE);
    assert.strictEqual(st.state, 'error');
    assert.strictEqual(st.info.error, 'download exploded');
  } finally {
    console.log = oldLog;
    updaterMode = 'new';
  }
});

t('UPD6 便携版替换：安全校验、单飞并发闸、失败可重试、dryRun 与成功启动后退出', async () => {
  appState.packaged = false;
  delete process.env.PORTABLE_EXECUTABLE_FILE;
  const assetName = 'hehe-toolbox-Portable-0.15.0.exe';
  const newExe = path.join(updateDir, assetName);
  const pe = Buffer.alloc(128);
  pe.write('MZ', 0, 'ascii');
  pe.writeUInt32LE(0x40, 0x3c);
  pe.write('PE\0\0', 0x40, 'ascii');
  fs.writeFileSync(newExe, pe);
  const sha = crypto.createHash('sha256').update(pe).digest('hex');
  const meta = { assetName, assetSize: pe.length, assetSha256: sha, latest: '0.15.0' };
  const setMeta = (payload) => store.set('updateCache', { payload });
  setMeta(meta);

  await assert.rejects(call(CH.UPDATE.APPLY, {}), /新版文件不存在/);
  await assert.rejects(call(CH.UPDATE.APPLY, null), /新版文件不存在/);

  setMeta({ assetName: 'other.exe', assetSize: pe.length, assetSha256: sha });
  await assert.rejects(call(CH.UPDATE.APPLY, { newExe }), /更新包与检查结果不匹配/);
  const outside = path.join(base, assetName);
  fs.writeFileSync(outside, pe);
  setMeta(meta);
  await assert.rejects(call(CH.UPDATE.APPLY, { newExe: outside }), /更新包与检查结果不匹配/);
  fs.unlinkSync(outside);

  process.env.PORTABLE_EXECUTABLE_FILE = path.join(base, 'readme.txt');
  await assert.rejects(call(CH.UPDATE.APPLY, { newExe }), /目标不是可执行文件/);
  process.env.PORTABLE_EXECUTABLE_FILE = newExe;
  await assert.rejects(call(CH.UPDATE.APPLY, { newExe }), /新旧文件相同/);
  delete process.env.PORTABLE_EXECUTABLE_FILE;

  const corrupt = Buffer.from(pe);
  corrupt[corrupt.length - 1] = 1;
  fs.writeFileSync(newExe, corrupt);
  await assert.rejects(call(CH.UPDATE.APPLY, { newExe }), /SHA-256 不符/);
  fs.writeFileSync(newExe, pe);

  const spawnBefore = spawnState.calls.length;
  const p1 = call(CH.UPDATE.APPLY, { newExe, dryRun: true });
  const p2 = call(CH.UPDATE.APPLY, { newExe, dryRun: true });
  await assert.rejects(p2, /升级已经在进行中/);
  const dry = await p1;
  assert.strictEqual(dry.ok, true);
  assert.strictEqual(dry.dryRun, true);
  assert.strictEqual(dry.target, appState.exePath);
  assert.strictEqual(dry.newExe, newExe);
  assert.strictEqual(dry.backup, appState.exePath + '.bak');
  assert.strictEqual(dry.script, path.join(updateDir, 'apply-update.ps1'));
  assert.strictEqual(dry.rollbackScript, path.join(updateDir, 'rollback.ps1'));
  for (const f of [dry.script, dry.rollbackScript]) {
    const buf = await fs.promises.readFile(f);
    assert.deepStrictEqual([...buf.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  }
  assert.ok((await fs.promises.readFile(dry.script, 'utf8')).indexOf(sha) >= 0);
  assert.strictEqual(dry.args[0], '-NoProfile');
  assert.strictEqual(dry.args[dry.args.length - 1], dry.script);
  assert.strictEqual(spawnState.calls.length, spawnBefore);
  assert.strictEqual(appState.exits.length, 0);

  spawnState.factory = () => null;
  await assert.rejects(call(CH.UPDATE.APPLY, { newExe }), /无法启动更新脚本/);

  spawnState.factory = () => {
    const c = new EventEmitter();
    process.nextTick(() => c.emit('error', new Error('ENOENT')));
    return c;
  };
  await assert.rejects(call(CH.UPDATE.APPLY, { newExe }), /无法启动更新脚本/);

  spawnState.factory = () => {
    const c = new EventEmitter();
    process.nextTick(() => c.emit('spawn'));
    return c;
  };
  isQuitting.value = false;
  const ok = await call(CH.UPDATE.APPLY, { newExe });
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(ok.dryRun, undefined);
  assert.strictEqual(ok.script, dry.script);
  const lastSpawn = spawnState.calls[spawnState.calls.length - 1];
  assert.ok(/powershell\.exe$/i.test(lastSpawn.exe));
  assert.deepStrictEqual(lastSpawn.opts, { detached: true, stdio: 'ignore' });
  assert.strictEqual(lastSpawn.args[lastSpawn.args.length - 1], dry.script);
  assert.strictEqual(isQuitting.value, false);
  await sleep(1150);
  assert.deepStrictEqual(appState.exits, [0]);
  assert.strictEqual(isQuitting.value, true);

  await assert.rejects(call(CH.UPDATE.APPLY, { newExe }), /升级已经在进行中/);
  spawnState.factory = null;
});

t('UPD7 旧包清理、待安装豁免与 .bak 回收', async () => {
  appState.version = '0.14.9';
  const w = (dir, name, size) => fs.writeFileSync(path.join(dir, name), Buffer.alloc(size, 'x'));
  w(updateDir, 'hehe-toolbox-Portable-0.14.9.exe', 10);
  w(updateDir, 'hehe-toolbox-Portable-0.14.8.exe', 20);
  w(updateDir, 'hehe-toolbox-Portable-0.14.9-beta.exe', 30);
  w(updateDir, 'hehe-toolbox-Portable-0.15.0.exe', 40);
  w(updateDir, 'hehe-toolbox-Portable-0.14.10-beta.exe', 45);
  w(updateDir, 'hehe-toolbox-Portable-0.14.7.exe', 50);
  w(updateDir, 'hehe-toolbox-Portable-nightly.exe', 60);
  w(updateDir, 'other-tool.exe', 70);
  w(updateDir, 'hehe-toolbox-Portable-0.14.6.exe.bak', 5);

  const portableDir = path.join(base, 'portable');
  fs.mkdirSync(portableDir, { recursive: true });
  const portableExe = path.join(portableDir, 'hehe-toolbox.exe');
  process.env.PORTABLE_EXECUTABLE_FILE = portableExe;
  w(portableDir, 'hehe-toolbox.exe.bak', 5);
  w(portableDir, 'hehe-toolbox.exe.bak.20260101-010101', 11);
  w(portableDir, 'hehe-toolbox.exe.bak.20260102-010202', 12);
  w(portableDir, 'hehe-toolbox.exe.bak.20260103-010303', 13);
  w(portableDir, 'hehe-toolbox.exe.bak.20260104-010404', 14);
  w(portableDir, 'hehe-toolbox.exe.bak.20260105-010505', 15);
  w(portableDir, 'hehe-toolbox.exe.bak.notstamp', 16);
  w(portableDir, 'hehe-toolbox.exe.bak.20260102-010202.extra', 17);

  store.set('updateCache', { payload: { latest: '0.15.0' } });
  assert.strictEqual(call(CH.UPDATE.MARK_PENDING, 'hehe-toolbox-Portable-0.14.7.exe'), true);
  assert.strictEqual(store.get('updateCache').pendingName, 'hehe-toolbox-Portable-0.14.7.exe');
  assert.strictEqual(call(CH.UPDATE.MARK_PENDING, null), true);
  assert.strictEqual(store.get('updateCache').pendingName, null);
  call(CH.UPDATE.MARK_PENDING, 'hehe-toolbox-Portable-0.14.7.exe');

  const r = await call(CH.UPDATE.CLEANUP);
  assert.deepStrictEqual(r, { removed: 3, bytes: 60, kept: 4, bakRemoved: 2, bakBytes: 23 });
  for (const n of ['hehe-toolbox-Portable-0.14.9.exe', 'hehe-toolbox-Portable-0.14.8.exe', 'hehe-toolbox-Portable-0.14.9-beta.exe']) {
    assert.strictEqual(fs.existsSync(path.join(updateDir, n)), false, n);
  }
  for (const n of ['hehe-toolbox-Portable-0.15.0.exe', 'hehe-toolbox-Portable-0.14.10-beta.exe', 'hehe-toolbox-Portable-0.14.7.exe', 'hehe-toolbox-Portable-nightly.exe', 'other-tool.exe', 'hehe-toolbox-Portable-0.14.6.exe.bak']) {
    assert.strictEqual(fs.existsSync(path.join(updateDir, n)), true, n);
  }
  assert.strictEqual(fs.existsSync(path.join(portableDir, 'hehe-toolbox.exe.bak')), true);
  for (const n of ['hehe-toolbox.exe.bak.20260101-010101', 'hehe-toolbox.exe.bak.20260102-010202']) {
    assert.strictEqual(fs.existsSync(path.join(portableDir, n)), false, n);
  }
  for (const n of ['hehe-toolbox.exe.bak.20260103-010303', 'hehe-toolbox.exe.bak.20260104-010404', 'hehe-toolbox.exe.bak.20260105-010505', 'hehe-toolbox.exe.bak.notstamp', 'hehe-toolbox.exe.bak.20260102-010202.extra']) {
    assert.strictEqual(fs.existsSync(path.join(portableDir, n)), true, n);
  }

  const r2 = await api.pruneExeBackups(path.join(base, 'missing-dir', 'hehe-toolbox.exe'), 3);
  assert.deepStrictEqual(r2, { removed: 0, bytes: 0 });
  const dir2 = path.join(base, 'portable2');
  fs.mkdirSync(dir2, { recursive: true });
  w(dir2, 'a.exe.bak.20260101-000001', 31);
  w(dir2, 'a.exe.bak.20260102-000002', 32);
  w(dir2, 'a.exe.bak.20260103-000003', 33);
  const r3 = await api.pruneExeBackups(path.join(dir2, 'a.exe'), 2);
  assert.deepStrictEqual(r3, { removed: 1, bytes: 31 });
  assert.strictEqual(fs.existsSync(path.join(dir2, 'a.exe.bak.20260101-000001')), false);
  assert.strictEqual(fs.existsSync(path.join(dir2, 'a.exe.bak.20260102-000002')), true);
  assert.strictEqual(fs.existsSync(path.join(dir2, 'a.exe.bak.20260103-000003')), true);
  delete process.env.PORTABLE_EXECUTABLE_FILE;
});

t('UPD8 通用下载：URL/覆盖校验、自有更新包替换、成功/失败/取消事件与任务清理', async () => {
  const origDownload = downloadLib.download;
  const stubCalls = [];
  let stubImpl = null;
  downloadLib.download = async (...args) => {
    stubCalls.push(args);
    if (stubImpl) return stubImpl(...args);
  };
  try {
    await assert.rejects(call(CH.NET.DOWNLOAD, { url: 'file:///c:/a.exe', out: path.join(base, 'd0.exe') }), /仅支持 http\/https/);
    await assert.rejects(call(CH.NET.DOWNLOAD, { url: 'not a url', out: path.join(base, 'd0.exe') }), /无效/);

    const existing = path.join(base, 'existing.exe');
    fs.writeFileSync(existing, 'keep');
    await assert.rejects(call(CH.NET.DOWNLOAD, { url: 'https://example.invalid/a.exe', out: existing }), /目标文件已存在，为避免覆盖已拒绝/);
    assert.strictEqual(await fs.promises.readFile(existing, 'utf8'), 'keep');
    assert.strictEqual(stubCalls.length, 0);

    const own = path.join(updateDir, 'hehe-toolbox-Portable-0.16.0.exe');
    fs.writeFileSync(own, 'old');
    assert.strictEqual(updateFile.isOwnUpdateArtifact(own, userData), true);
    stubImpl = async (url, out) => { fs.writeFileSync(out, 'fresh'); };
    resetEvents();
    const r1 = await call(CH.NET.DOWNLOAD, { url: 'https://example.invalid/own.exe', out: own });
    assert.ok(/^dlg\d+$/.test(r1.id));
    await waitFor(() => jobs.size === 0 && streamEvents(r1.id).length === 1);
    assert.strictEqual(stubCalls.length, 1);
    assert.strictEqual(stubCalls[0][0], 'https://example.invalid/own.exe');
    assert.strictEqual(stubCalls[0][1], own);
    assert.strictEqual(stubCalls[0][2], r1.id);
    assert.ok(stubCalls[0][3] instanceof AbortController);
    assert.strictEqual(stubCalls[0][4], path.basename(own));
    assert.strictEqual(typeof stubCalls[0][5].send, 'function');
    assert.deepStrictEqual(streamEvents(r1.id)[0], { done: true, ok: true, out: own });
    assert.strictEqual(await fs.promises.readFile(own, 'utf8'), 'fresh');
    assert.ok(typeof latestCancelable === 'function');
    assert.strictEqual(jobs.has(r1.id), false);

    const failOut = path.join(base, 'fail.exe');
    stubImpl = async () => { throw new Error('HTTP 500'); };
    resetEvents();
    const r2 = await call(CH.NET.DOWNLOAD, { url: 'https://example.invalid/fail.exe', out: failOut });
    await waitFor(() => jobs.size === 0 && streamEvents(r2.id).length === 1);
    assert.deepStrictEqual(streamEvents(r2.id)[0], { done: true, ok: false, error: 'HTTP 500' });
    assert.strictEqual(jobs.has(r2.id), false);

    const cancelOut = path.join(base, 'cancel.exe');
    stubImpl = async () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; };
    resetEvents();
    const r3 = await call(CH.NET.DOWNLOAD, { url: 'https://example.invalid/c.exe', out: cancelOut });
    await waitFor(() => jobs.size === 0 && streamEvents(r3.id).length === 1);
    assert.deepStrictEqual(streamEvents(r3.id)[0], { done: true, ok: false, error: '已取消' });
    assert.strictEqual(jobs.has(r3.id), false);
  } finally {
    downloadLib.download = origDownload;
  }
});

t('UPD9 收尾清理：恢复全局桩与临时目录', async () => {
  downloadLib.download = require('../lib/download').download;
  global.fetch = origFetch;
  restoreEnv();
  restoreProc('resourcesPath');
  restoreProc('windowsStore');
  for (const { resolved, prev } of cacheKeys) {
    if (prev) require.cache[resolved] = prev;
    else delete require.cache[resolved];
  }
  try { fs.rmSync(base, { recursive: true, force: true }); } catch (e) {}
  assert.strictEqual(fs.existsSync(base), false);
});

done();