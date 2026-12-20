'use strict';
/* 安全加固回归测试（R282）：覆盖本轮修复的每条边界，避免只靠源码注释约束。
 *   1. PDF.js 所有 getDocument 都关闭 eval（CSP 侧由 test-csp-wasm 真机覆盖）
 *   2. preload 按页面角色收窄 IPC 通道与事件（主窗 / 辅助窗 / 未知页 fail-closed）
 *   3. 静态服务器校验 Host / Origin 并带安全响应头
 *   4. EXEC 命令白名单与 shell-command 高危门禁
 *   5. 下载协议只允许 http/https
 *   6. FFmpeg 源固定 + SHA-256 校验（含摘要不匹配拒绝）
 *   7. store:set 对 settings.superDropApps 归一化并拒绝子路径写入
 *   8. 截图 dataURL 严格 PNG 校验；缩略图 rect 夹取行为
 * 说明：本文件源码读取统一走 readTree/readMain（不新增 readSrc 计数）；
 * 每条源码匹配断言上方都写明「锁的是」。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const Module = require('module');
const { t, done, assert, readTree, readMain } = require('./lib/harness');
const { handlerIndex } = require('./lib/seg-from-handler');
const { rmDir } = require('./lib/test-fs');
const ROOT = path.resolve(__dirname, '..');
const CH = require('../lib/channels').CHANNELS;

function stripComments(src) {
  return String(src).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
}

t('S1 PDF.js 所有 getDocument 调用都关闭 eval', () => {
  const tools = stripComments(readTree('js/tools', { raw: true }));
  const calls = [...tools.matchAll(/getDocument\s*\(/g)];
  assert.ok(calls.length >= 3, '应至少检查到 3 处 getDocument，实际 ' + calls.length);
  /* 锁的是：每个 getDocument 都必须显式传 isEvalSupported:false。 */
  const flags = (tools.match(/isEvalSupported\s*:\s*false/g) || []).length;
  /* 锁的是：CVE-2024-4367 一类恶意 PDF 借 pdf.js eval/Function 执行 JS；
   * 每个 getDocument 入口都必须显式 false，不能只依赖 CSP。 */
  assert.ok(flags >= calls.length, 'isEvalSupported:false 数量(' + flags + ')少于 getDocument(' + calls.length + ')');
  for (const m of calls) {
    const seg = tools.slice(Math.max(0, m.index - 700), m.index + 500);
    /* 锁的是：某个 getDocument 分支漏传 isEvalSupported:false 就会重新打开任意代码执行面。 */
    assert.ok(/isEvalSupported\s*:\s*false/.test(seg), '某个 getDocument 未传 isEvalSupported:false');
  }
});

function loadPreloadFor(pagePath) {
  const prevLocation = global.location;
  const prevArgv = process.argv.slice();
  let exposed = null;
  const calls = [];
  const listeners = [];
  const origLoad = Module._load;
  global.location = { pathname: pagePath };
  Module._load = function (request) {
    if (request === 'electron') {
      return {
        contextBridge: { exposeInMainWorld: (name, api) => { if (name === 'hehe') exposed = api; } },
        ipcRenderer: {
          invoke: (ch, ...args) => { calls.push(['invoke', ch, args]); return Promise.resolve('ok'); },
          on: (ev, fn) => { listeners.push([ev, fn]); },
          removeListener: (ev, fn) => { const i = listeners.findIndex((x) => x[0] === ev && x[1] === fn); if (i >= 0) listeners.splice(i, 1); },
        },
        webUtils: { getPathForFile: () => '' },
      };
    }
    return origLoad.apply(this, arguments);
  };
  try {
    const preload = path.join(ROOT, 'preload.js');
    delete require.cache[require.resolve(preload)];
    require(preload);
  } finally {
    Module._load = origLoad;
    if (prevLocation === undefined) delete global.location; else global.location = prevLocation;
    process.argv = prevArgv;
  }
  assert.ok(exposed, 'preload 未暴露 hehe');
  /* 预加载按「调用时的当前文档路径」判定角色：纯 Node 模拟里没有 window.location，
   * 每次调用前临时挂上全局 location，和真实 Electron 的页面上下文一致。 */
  const withPage = (fn) => function (...args) {
    const prev = global.location;
    global.location = { pathname: pagePath };
    try { return fn.apply(this, args); } finally {
      if (prev === undefined) delete global.location; else global.location = prev;
    }
  };
  const wrapped = { ...exposed, invoke: withPage(exposed.invoke), on: withPage(exposed.on) };
  return { exposed: wrapped, calls, listeners };
}

t('S2 preload 按页面收窄通道与事件，未知页面 fail-closed', async () => {
  const main = loadPreloadFor('/D:/zcode/hehe/index.html');
  assert.deepStrictEqual(await main.exposed.invoke(CH.STORE.GET, 'k'), 'ok');
  assert.strictEqual(main.calls[0][1], CH.STORE.GET);
  await assert.rejects(() => main.exposed.invoke('evil:channel'), (e) => e && e.code === 'CHANNEL_DENIED');
  assert.throws(() => main.exposed.on('evil:event', () => {}), (e) => e && e.code === 'CHANNEL_DENIED');
  const unsub = main.exposed.on('job:progress', () => {});
  assert.strictEqual(main.listeners.length, 1);
  unsub();
  assert.strictEqual(main.listeners.length, 0);

  const pin = loadPreloadFor('/D:/zcode/hehe/pin.html');
  await pin.exposed.invoke(CH.WIN.PIN_MOVE, 1, 2);
  await assert.rejects(() => pin.exposed.invoke(CH.STORE.GET, 'x'), (e) => e && e.code === 'CHANNEL_DENIED');
  assert.throws(() => pin.exposed.on('job:progress', () => {}), (e) => e && e.code === 'CHANNEL_DENIED');
  pin.exposed.on('aux:accent', () => {});

  const snip = loadPreloadFor('/D:/zcode/hehe/snip.html');
  await snip.exposed.invoke(CH.SNIP.FINISH);
  await assert.rejects(() => snip.exposed.invoke(CH.STORE.SET, 'k', 'v'), (e) => e && e.code === 'CHANNEL_DENIED');

  const splash = loadPreloadFor('/D:/zcode/hehe/splash.html');
  await assert.rejects(() => splash.exposed.invoke(CH.STORE.GET), (e) => e && e.code === 'CHANNEL_DENIED');
  splash.exposed.on('splash:step', () => {});
  assert.throws(() => splash.exposed.on('aux:accent', () => {}), (e) => e && e.code === 'CHANNEL_DENIED');

  const unknown = loadPreloadFor('/D:/zcode/hehe/evil.html');
  await assert.rejects(() => unknown.exposed.invoke(CH.STORE.GET), (e) => e && e.code === 'CHANNEL_DENIED');
  assert.throws(() => unknown.exposed.on('job:progress', () => {}), (e) => e && e.code === 'CHANNEL_DENIED');
});

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
function req(port, { method = 'GET', path: urlPath = '/', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    r.on('error', reject);
    r.end();
  });
}

t('S3 静态服务器拒绝非法 Host/Origin 并带安全响应头', async () => {
  const handlers = {};
  require('../ipc/static-server')({ handle: (ch, fn) => { handlers[ch] = fn; }, send: () => {} });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-static-sec-'));
  fs.writeFileSync(path.join(dir, 'index.html'), 'hello-static');
  const port = await freePort();
  try {
    await handlers[CH.SERVER.START]({}, dir, port);
    const ok = await req(port, { headers: { Host: `127.0.0.1:${port}` } });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.body, 'hello-static');
    assert.strictEqual(ok.headers['x-content-type-options'], 'nosniff');
    assert.strictEqual(ok.headers['referrer-policy'], 'no-referrer');
    const badHost = await req(port, { headers: { Host: `evil.example:${port}` } });
    assert.strictEqual(badHost.status, 403);
    const badOrigin = await req(port, { headers: { Host: `127.0.0.1:${port}`, Origin: 'http://evil.example' } });
    assert.strictEqual(badOrigin.status, 403);
    const post = await req(port, { method: 'POST', headers: { Host: `127.0.0.1:${port}` } });
    assert.strictEqual(post.status, 405);
    assert.strictEqual(post.headers['x-content-type-options'], 'nosniff');
  } finally {
    try { await handlers[CH.SERVER.STOP]({}); } catch (e) {}
    rmDir(dir);
  }
});

t('S4 EXEC 命令白名单：内置命令解析到 System32，其余与 shellType 需 shell-command', () => {
  const src = readTree('ipc', { raw: true });
  const a = src.indexOf('const DIRECT_EXEC_ALLOW');
  const b = src.indexOf('handle(CH.EXEC.RUN', a);
  assert.ok(a > 0 && b > a, '找不到 assertExecAllowed 代码块');
  const make = (enabled) => new Function('path', 'dangerousEnabled', 'dangerousDenied',
    src.slice(a, b) + '\nreturn { assertExecAllowed, DIRECT_EXEC_ALLOW };')(
    path, () => enabled, () => '该功能已关闭');
  const off = make(false);
  const on = make(true);
  const sysPing = off.assertExecAllowed('ping', '');
  /* 锁的是：内置 ping 必须解析到 System32 绝对路径，不能被当前目录同名 exe 劫持。 */
  assert.ok(/System32[\\/]ping\.exe$/i.test(sysPing), 'ping 应解析到 System32 绝对路径：' + sysPing);
  /* 锁的是：taskmgr.exe 同样必须从 System32 解析。 */
  assert.ok(/System32[\\/]taskmgr\.exe$/i.test(off.assertExecAllowed('taskmgr.exe', '')));
  const denied = (fn) => { try { fn(); return null; } catch (e) { return e; } };
  assert.strictEqual(denied(() => off.assertExecAllowed('notepad', '')).code, 'CAP_DENIED');
  assert.strictEqual(denied(() => off.assertExecAllowed('D:\\tmp\\ping.exe', '')).code, 'CAP_DENIED');
  assert.strictEqual(denied(() => off.assertExecAllowed('ping -t 1.1.1.1', 'cmd')).code, 'CAP_DENIED');
  assert.strictEqual(denied(() => off.assertExecAllowed('powershell', 'ps')).code, 'CAP_DENIED');
  const sysDir = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'ping.exe');
  assert.strictEqual(off.assertExecAllowed(sysDir, ''), sysDir);
  assert.strictEqual(on.assertExecAllowed('notepad', ''), 'notepad');
  assert.ok(on.assertExecAllowed('ping -t 1.1.1.1', 'cmd'));
});

t('S5 下载入口只允许 http/https', async () => {
  const dl = require('../lib/download');
  assert.strictEqual(typeof dl.assertHttpUrl, 'function', 'download 应导出 assertHttpUrl');
  for (const bad of ['file:///C:/Windows/win.ini', 'file://server/share/x', 'javascript:alert(1)', 'data:text/html,x', 'ftp://example.com/a', 'not a url', '']) {
    assert.throws(() => dl.assertHttpUrl(bad), /http\/https|http|URL|无效/i, bad);
  }
  assert.ok(dl.assertHttpUrl('https://example.com/a.exe'));
  assert.ok(dl.assertHttpUrl('http://127.0.0.1:8128/x'));
});

t('S6 FFmpeg 下载源固定版本并带 SHA-256；校验不匹配拒绝', async () => {
  const raw = readTree('ipc', { raw: true });
  const a = raw.indexOf('const FFMPEG_SOURCES');
  assert.ok(a > 0);
  const end = raw.indexOf('handle(CH.FFMPEG.DOWNLOAD', a);
  const seg = raw.slice(a, end);
  const urls = [...seg.matchAll(/url:\s*'([^']+)'/g)].map((m) => m[1]);
  assert.ok(urls.length >= 4, '应找到 2 个 gz + gyan + btbn 至少 4 个 URL');
  for (const u of urls) {
    /* 锁的是：FFmpeg 下载源用移动的 latest/未固定包会被上游静默替换，破坏供应链完整性。 */
    assert.ok(/^https:\/\//.test(u), 'FFmpeg 下载源必须是 https：' + u);
    /* 锁的是：不得回退到 latest 或跟随最新版的 URL。 */
    assert.ok(!/\/latest\/|ffmpeg-release-essentials\.zip/.test(u), 'FFmpeg 下载源不能使用移动的 latest/未固定版本：' + u);
  }
  const hashes = [...seg.matchAll(/sha256:\s*'([^']+)'/g)].map((m) => m[1]);
  assert.ok(hashes.length >= 4, '每个下载源都应有 sha256');
  for (const h of hashes) {
    /* 锁的是：摘要必须是完整 64 位 hex，占位值会让校验形同虚设。 */
    assert.ok(/^[a-f0-9]{64}$/.test(h), 'sha256 格式不对：' + h);
  }
  /* 锁的是：gzip 分支必须先校验摘要再解压）。 */
  assert.ok(/verifyDownloadedSha256\(tmp,\s*item\.sha256/.test(raw), 'gz 分支解压前必须校验 SHA-256');
  /* 锁的是：zip 分支必须先校验摘要再解压。 */
  assert.ok(/verifyDownloadedSha256\(zipPath,\s*src\.sha256/.test(raw), 'zip 分支解压前必须校验 SHA-256');
  assert.ok(raw.indexOf('verifyDownloadedSha256(tmp') < raw.indexOf('zlib.gunzip(gz'), 'gz 校验必须在解压之前');
  assert.ok(raw.indexOf('verifyDownloadedSha256(zipPath') < raw.indexOf('zip.extractEntryTo'), 'zip 校验必须在解压之前');

  const integ = require('../lib/ffmpeg-integrity');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-sha-'));
  const f = path.join(dir, 'x.bin');
  fs.writeFileSync(f, 'payload');
  const good = crypto.createHash('sha256').update('payload').digest('hex');
  try {
    assert.strictEqual(await integ.verifyDownloadedSha256(f, good, '测试文件'), good);
    await assert.rejects(() => integ.verifyDownloadedSha256(f, 'a'.repeat(64), '测试文件'), /SHA-256/);
    await assert.rejects(() => integ.verifyDownloadedSha256(f, '', '测试文件'), /SHA-256/);
    const ent = (name, size = 10) => ({ entryName: name, header: { size } });
    assert.strictEqual(integ.collectZipTargets([ent('bin/ffmpeg.exe'), ent('bin/ffprobe.exe'), ent('README.txt')]).length, 2);
    assert.throws(() => integ.collectZipTargets([ent('../ffmpeg.exe')]), /不安全路径/);
    assert.throws(() => integ.collectZipTargets([ent('a/ffmpeg.exe'), ent('b/ffmpeg.exe')]), /重复/);
    assert.throws(() => integ.collectZipTargets([ent('bin/ffmpeg.exe', 400 * 1024 * 1024)]), /大小异常/);
  } finally { rmDir(dir); }
});

t('S7 store:set 对 superDropApps 归一化并拒绝子路径写入', () => {
  const main = readMain({ raw: true });
  const storeStart = handlerIndex(main, 'store:set');
  const seg = main.slice(storeStart, main.indexOf('function openToolWindow', storeStart));
  let handler = null; const writes = [];
  new Function('handle', 'CH', 'storeSet', 'broadcastUiPrefs', 'storeLoad', 'storeLoadFailed', 'storeFutureVersion', 'SuperDropPrefs', 'StoreSchema', 'assertWritable',
    seg + ';')((ch, fn) => { if (ch === CH.STORE.SET) handler = fn; }, CH,
    (k, v) => { writes.push([k, v]); return true; }, () => {},
    { assertWritable() {} }, false, 0, require('../lib/super-drop-prefs'), require('../lib/store-schema'), () => {});
  assert.ok(handler, '未找到 store:set handler');
  handler({}, 'settings.superDropApps', {
    '.zip': 'C:/evil/7z.exe',
    video: 'potplayer',
    image: { type: 'custom', path: 'D:\\Apps\\View.exe', name: 'View' },
    audio: { type: 'custom', path: 'relative.exe', name: 'bad' },
    bad_key: 'potplayer',
  });
  const saved = writes.pop()[1];
  assert.deepStrictEqual(saved, {
    video: 'potplayer',
    image: { type: 'custom', path: 'D:\\Apps\\View.exe', name: 'View' },
  });
  /* 锁的是：子路径与原型污染段都必须被拒，且错误带稳定 code
   * （白名单在最前面拦 __proto__，归一化层拦子路径）。 */
  assert.throws(() => handler({}, 'settings.superDropApps.video', 'x'), (e) => e.code === 'STORE_KEY_SUB');
  assert.throws(() => handler({}, 'settings.superDropApps.__proto__', 'x'), (e) => e.code === 'STORE_KEY_FORBIDDEN');
});

t('S8 截图落盘严格校验 PNG；缩略图 rect 夹取行为', () => {
  const main = readMain({ raw: true });
  /* 锁的是：SNIP.SAVE 落盘前只接受严格 PNG dataURL 并校验 PNG 魔数与大小上限。 */
  assert.ok(/data:image\\?\/png;base64/.test(main) && /0x89,\s*0x50,\s*0x4e,\s*0x47/.test(main) && /32\s*\*\s*1024\s*\*\s*1024/.test(main),
    'ipc/snip.js 应有 PNG dataURL 格式、魔数与大小上限校验');
  /* 锁的是：截图校验失败要给明确错误，而不是把任意 dataURL 当 PNG 写盘。 */
  assert.ok(/仅支持 PNG data URL/.test(main), '截图校验失败应有明确错误');
  /* 锁的是：WIN.THUMBNAIL 必须把渲染层传来的 rect 交给夹取 helper，不能直接用原始矩形。 */
  assert.ok(/clampCaptureRect\(w\.getContentSize\(\),\s*rect\)/.test(main), 'WIN.THUMBNAIL 应夹取 rect 到内容区');

  const ws = require('../lib/window-security');
  assert.deepStrictEqual(ws.clampCaptureRect([1000, 600], { x: -5, y: -8, width: 200, height: 100 }), { opts: { x: 0, y: 0, width: 200, height: 100 } });
  assert.deepStrictEqual(ws.clampCaptureRect([1000, 600], { x: 950, y: 580, width: 200, height: 100 }), { opts: { x: 950, y: 580, width: 50, height: 20 } });
  assert.deepStrictEqual(ws.clampCaptureRect([1000, 600], { x: 0, y: 0, width: 0, height: 100 }), { invalid: true });
  assert.deepStrictEqual(ws.clampCaptureRect([1000, 600], { x: NaN, y: 0, width: 10, height: 10 }), { invalid: true });
  assert.deepStrictEqual(ws.clampCaptureRect([1000, 600], { x: 2000, y: 0, width: 10, height: 10 }), { invalid: true });
  assert.deepStrictEqual(ws.clampCaptureRect([1000, 600], null), { opts: undefined });
});

done();