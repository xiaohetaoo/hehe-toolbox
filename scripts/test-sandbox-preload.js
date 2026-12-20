'use strict';
/* 渲染进程沙箱与预加载打包的行为测试（SBX 系列）。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { t, done, readText } = require('./lib/harness');

const ROOT = path.resolve(__dirname, '..');
const CH = require('../lib/channels').CHANNELS;

function loadBundledPreload(pageHref) {
  const preload = path.join(ROOT, 'preload.bundle.js');
  assert.ok(fs.existsSync(preload), '缺少 preload.bundle.js，请先运行 npm run build:renderer');
  const prevLocation = global.location;
  const prevArgv = process.argv.slice();
  const prevLoad = Module._load;
  let exposed = null;
  const calls = [];
  global.location = { href: pageHref };
  for (const arg of prevArgv.slice()) {
    if (arg.startsWith('--hehe-packaged=')) process.argv.splice(process.argv.indexOf(arg), 1);
  }
  process.argv.push('--hehe-packaged=1');
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') {
      return {
        contextBridge: { exposeInMainWorld: (name, api) => { exposed = { name, api }; } },
        ipcRenderer: {
          invoke: (channel, ...args) => { calls.push([channel, ...args]); return Promise.resolve('ok'); },
          on: () => {},
          removeListener: () => {},
        },
        webUtils: { getPathForFile: (f) => f && f.path },
      };
    }
    return prevLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[require.resolve(preload)];
    require(preload);
  } finally {
    Module._load = prevLoad;
    if (prevLocation === undefined) delete global.location; else global.location = prevLocation;
    process.argv = prevArgv;
  }
  assert.ok(exposed && exposed.name === 'hehe', 'bundle 未暴露 window.hehe');
  const pagePath = new URL(pageHref).pathname;
  const withPage = (fn) => function (...args) {
    const prev = global.location;
    global.location = { pathname: pagePath };
    try { return fn.apply(this, args); } finally {
      if (prev === undefined) delete global.location; else global.location = prev;
    }
  };
  const api = Object.assign({}, exposed.api, {
    invoke: withPage(exposed.api.invoke),
    on: withPage(exposed.api.on),
  });
  return { api, calls };
}

t('SBX-1 打包后的 preload 自包含：通道白名单、表达式求值与拒绝未知页面', async () => {
  const bundle = readText('preload.bundle.js');
  assert.ok(bundle.length > 0, 'preload.bundle.js is empty');
  /* 锁的是：sandbox:true 下 preload 不能再 require 本地模块，通道表与表达式求值必须内联。 */
  assert.ok(!/require\(["']\.\/(?:lib\/)?/.test(bundle), 'preload.bundle.js 仍包含本地 require，沙箱下会加载失败');
  assert.ok(/require\(["']electron["']\)/.test(bundle), 'preload.bundle.js 应只保留 electron 外部依赖');
  const main = loadBundledPreload('file:///D:/zcode/hehe/index.html');
  assert.strictEqual(main.api.isDev, false, '打包态参数应判定为非开发态');
  await main.api.invoke(CH.STORE.GET, 'k');
  assert.deepStrictEqual(main.calls[0], [CH.STORE.GET, 'k']);
  await assert.rejects(() => main.api.invoke('evil:channel'), (e) => e && e.code === 'CHANNEL_DENIED');
  const calc = main.api.evalExpr('2 + 3 * 4');
  assert.deepStrictEqual(calc, { ok: true, value: 14 }, '内联表达式求值器应可用');
  const unknown = loadBundledPreload('file:///D:/zcode/hehe/evil.html');
  await assert.rejects(() => unknown.api.invoke(CH.STORE.GET, 'k'), (e) => e && e.code === 'CHANNEL_DENIED');
});

t('SBX-2 生产窗口全部启用 sandbox 并指向存在的 preload 包', () => {
  const files = ['main/ipc-register.js', 'main/window-shell.js', 'ipc/snip.js', 'ipc/window-manager.js'];
  const BAD_SANDBOX = 'sandbox:false still present in ';
  const BAD_PRELOAD = 'preload path does not point to preload.bundle.js in ';
  const BAD_HARDEN = 'window sandbox is not enabled in ';
  let preloadCount = 0;
  for (const rel of files) {
    const src = readText(rel);
    /* 锁的是：生产窗口 once 退回 sandbox:false，渲染进程就重新拿到 Node 能力。 */
    assert.ok(!/sandbox\s*:\s*false/.test(src), BAD_SANDBOX + rel);
    const lines = src.split(/\r?\n/).filter((x) => x.indexOf('preload') !== -1 && x.indexOf(':') !== -1);
    for (const line of lines) {
      preloadCount++;
      /* 锁的是：生产窗口使用未打包 preload.js 时，sandbox:true 下本地 require 会失败。 */
      assert.ok(line.indexOf('preload.bundle.js') !== -1, BAD_PRELOAD + rel + ': ' + line.trim());
      /* 锁的是：只换 preload 包而不开 sandbox，等于没有隔离渲染进程。 */
      assert.ok(/sandbox\s*:\s*true/.test(line) || /sandbox\s*:\s*true/.test(src), BAD_HARDEN + rel);
    }
  }
  assert.ok(preloadCount >= 6, 'expected at least 6 production window preload entries, got ' + preloadCount);
  assert.ok(fs.existsSync(path.join(ROOT, 'preload.bundle.js')), '根目录 preload.bundle.js 不存在');
  assert.ok(fs.existsSync(path.join(ROOT, 'ipc', '..', 'preload.bundle.js')), 'snip 解析的 preload 路径不存在');
});

done();