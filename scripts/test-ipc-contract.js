'use strict';
/* IPC 端到端契约行为测试：错误目录/脱敏、全通道参数契约、返回结构与事件载荷、
 * 主进程统一 handle 包装与 preload 调用校验。 */
const path = require('path');
const Module = require('module');
const { t, done, assert } = require('./lib/harness');
const { CHANNELS: CH, EVENTS, flatten, PUSH_ONLY } = require('../lib/channels');
const { validateArgs } = require('../lib/ipc-schemas');
const { specByChannel } = require('../lib/ipc-arg-specs');
const IpcErrors = require('../lib/ipc-errors');
const IpcContract = require('../lib/ipc-contract');
const createIpcRuntime = require('../main/ipc-runtime');
const ROOT = path.resolve(__dirname, '..');

t('IPC-C1 通道、参数、事件与错误码契约完整且无重复', () => {
  const channels = Object.values(flatten(CH));
  const handled = Object.keys(flatten(CH)).filter((k) => !PUSH_ONLY.includes(k));
  assert.ok(channels.length >= 220, '通道表数量异常：' + channels.length);
  assert.strictEqual(Object.keys(specByChannel).length, handled.length, '每个非推送通道都必须有参数形状');
  for (const ch of Object.keys(IpcContract.RESULT_SPECS)) {
    assert.ok(channels.includes(ch), '返回结构契约登记了未知通道：' + ch);
  }
  const events = Object.values(flatten(EVENTS));
  for (const ev of events) assert.ok(IpcContract.EVENT_PAYLOAD_SPECS[ev] !== undefined, '事件缺少载荷契约：' + ev);
  assert.deepStrictEqual(
    Object.keys(IpcContract.EVENT_PAYLOAD_SPECS).sort(),
    events.slice().sort(),
    '事件载荷契约与 EVENTS 不一致'
  );
  const codes = IpcContract.IPC_CONTRACT.errorCodes;
  assert.strictEqual(new Set(codes).size, codes.length, '错误码目录有重复项');
  for (const c of ['BAD_ARGS', 'UNTRUSTED_SENDER', 'CAP_DENIED', 'CHANNEL_DENIED', 'IPC_INTERNAL', 'UNKNOWN']) {
    assert.ok(codes.includes(c), '缺少核心错误码：' + c);
    assert.ok(IpcErrors.isKnownIpcCode(c));
  }
  for (const ch of ['store:get', 'fs:read-text', 'dir:move', 'super:detect']) {
    const spec = IpcContract.IPC_CONTRACT && IpcContract.IPC_CONTRACT.channels;
    assert.ok(spec, 'IPC_CONTRACT 缺少 channels');
    assert.ok(channels.includes(ch), '通道表缺通道：' + ch);
  }
});

t('IPC-C2 错误统一翻译并移除路径、命令行与堆栈', () => {
  const disk = IpcErrors.toFailure(Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }), 'zh');
  assert.strictEqual(disk.code, 'DISK_FULL');
  assert.ok(/磁盘/.test(disk.error), '中文提示未翻译：' + disk.error);
  assert.ok(disk.advice && disk.messageKey === 'ipcError.DISK_FULL');
  const en = IpcErrors.makeFailure('CAP_DENIED', 'en');
  assert.ok(/turned off/i.test(en.error), '英文提示未翻译：' + en.error);
  assert.ok(en.messageKey === 'ipcError.CAP_DENIED');

  const raw = '打开失败 C:\\Users\\secret\\a.txt Command failed: cmd.exe /c shutdown /s\n    at fn (C:\\app\\main.js:1:2)';
  const safe = IpcErrors.toFailure(new Error(raw), 'zh');
  const joined = [safe.error, safe.advice, safe.messageKey].join(' ');
  assert.ok(safe.code && IpcErrors.isKnownIpcCode(safe.code), '错误码不在枚举目录：' + safe.code);
  assert.ok(!/[A-Za-z]:[\\/]|cmd\.exe|shutdown \/s|\bat fn\b|main\.js:1:2/.test(joined), '内部信息泄漏：' + joined);
  assert.ok(!/\n/.test(safe.error) && safe.error.length <= 240, '错误文案过长或包含换行');
  const sanitized = IpcErrors.sanitizeMessage('bad C:\\tmp\\x.txt at foo.js:1:1', 'zh');
  assert.ok(!/C:\\tmp\\x\.txt/.test(sanitized) && !/at foo\.js/.test(sanitized), '脱敏结果仍有内部信息：' + sanitized);
  assert.strictEqual(IpcErrors.makeFailure('NOT_A_REAL_CODE', 'zh').code, 'UNKNOWN');
});

t('IPC-C3 参数契约覆盖正常返回、缺参、类型错误、未知键与超限输入', () => {
  assert.strictEqual(validateArgs(CH.FS.DELETE, ['C:\\tmp\\a.txt', true]).ok, true);
  assert.strictEqual(validateArgs(CH.DIR_MOVE.MOVE, [{ src: 'C:\\a', dst: 'D:\\b' }]).ok, true);
  const missing = validateArgs(CH.FS.READ_TEXT, []);
  assert.strictEqual(missing.ok, false);
  assert.strictEqual(missing.code, 'BAD_ARGS');
  assert.ok(/缺少|参数/.test(missing.error), '缺参提示不明确：' + missing.error);
  assert.strictEqual(validateArgs(CH.WINMGR.PLACE, [true, 0, 0, 0, 0]).ok, false);
  assert.strictEqual(validateArgs(CH.WIN.RULER_MOVE, [NaN, 1]).ok, false);
  const unknown = validateArgs(CH.DIR_MOVE.MOVE, [{ src: 'C:\\a', dst: 'D:\\b', surprise: true }]);
  assert.strictEqual(unknown.ok, false);
  assert.ok(/未知字段/.test(unknown.error), '未知键未拦截：' + unknown.error);
  assert.strictEqual(validateArgs('acl:repair', [{ target: 'C:\\a', recursive: false, extra: 1 }]).ok, false);
  const over = validateArgs('hosts:write', ['x'.repeat(4 * 1024 * 1024 + 1)]);
  assert.strictEqual(over.ok, false);
  assert.ok(/过长/.test(over.error));
  const proto = JSON.parse('{"__proto__":{"polluted":true},"src":"a","dst":"b"}');
  assert.strictEqual(validateArgs(CH.DIR_MOVE.MOVE, [proto]).ok, false);
});

t('IPC-C4 返回结构契约按单一来源校验', () => {
  assert.deepStrictEqual(IpcContract.validateResult(CH.FS.READ_TEXT, { content: 'ok', size: 2, encoding: 'utf8' }), { ok: true });
  const bad = IpcContract.validateResult(CH.FS.READ_TEXT, { content: 123, size: 'x' });
  assert.strictEqual(bad.ok, false);
  assert.ok(/返回结构/.test(bad.error || ''));
  assert.strictEqual(IpcContract.validateResult(CH.STORE.GET, { anything: true }).ok, true, '未登记通道应保持透明');
  assert.deepStrictEqual(IpcContract.validateEventPayload(EVENTS.SYS.STATS, { cpu: 1 }), { ok: true });
  assert.strictEqual(IpcContract.validateEventPayload(EVENTS.SYS.STATS, 'bad').ok, false);
  assert.strictEqual(IpcContract.validateEventPayload('unknown:event', {}).ok, false);
});

function makeRuntime() {
  const handlers = new Map();
  const sent = [];
  const win = { isDestroyed: () => false, webContents: { send: (ev, data) => sent.push([ev, data]) } };
  let trusted = true;
  const runtime = createIpcRuntime({
    ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
    windowSecurity: { isTrustedSender: () => trusted },
    pickSendTarget: () => 'main',
    CH,
    appDir: 'D:/app',
    getWin: () => win,
    getJobs: () => new Map(),
    nextJobSeq: () => 1,
    getIsWin: () => true,
    getIsMac: () => false,
    getUiLang: () => 'zh',
    getAccent: () => '#000',
    getStorePrefs: () => ({}),
    getToolWindows: () => [],
    getAuxWindows: () => [],
    getNativeTheme: () => ({ shouldUseDarkColors: false }),
    dangerousEnabled: (cap) => cap !== 'power',
    dangerousDenied: () => '未开启高危功能',
    dangerousDeniedAdvice: () => '请到「设置 → 高危功能」中开启',
    getCapGatedChannels: () => ({ [CH.SYS.POWER]: 'power' }),
  });
  return {
    runtime,
    handlers,
    sent,
    setTrusted: (v) => { trusted = v; },
    call: async (ch, ...args) => {
      const fn = handlers.get(ch);
      assert.ok(fn, '未注册 handler：' + ch);
      return fn({ sender: {} }, ...args);
    },
  };
}

t('IPC-C5 主进程 handle 统一包装：正常返回、缺参、类型错误、未知键、超限与处理器抛错', async () => {
  const fake = makeRuntime();
  fake.runtime.handle(CH.FS.READ_TEXT, async () => ({ content: 'abc', size: 3, encoding: 'utf8' }));
  fake.runtime.handle(CH.WIN.RULER_MOVE, async () => true);
  fake.runtime.handle(CH.DIR_MOVE.MOVE, async () => ({ ok: true }));
  fake.runtime.handle(CH.HOSTS.WRITE, async () => true);
  fake.runtime.handle(CH.APP.CRASH_CLEAR, async () => { throw Object.assign(new Error('打开失败 C:\\secret\\x.txt Command failed: cmd.exe /c x'), { code: 'ENOENT' }); });

  const normal = await fake.call(CH.FS.READ_TEXT, 'C:\\a.txt');
  assert.deepStrictEqual(normal, { ok: true, data: { content: 'abc', size: 3, encoding: 'utf8' } });

  const missing = await fake.call(CH.FS.READ_TEXT);
  assert.strictEqual(missing.ok, false);
  assert.strictEqual(missing.code, 'BAD_ARGS');
  assert.ok(missing.error && missing.advice && missing.messageKey === 'ipcError.BAD_ARGS');

  const badType = await fake.call(CH.WIN.RULER_MOVE, 'bad', 1);
  assert.strictEqual(badType.ok, false);
  assert.strictEqual(badType.code, 'BAD_ARGS');

  const badKey = await fake.call(CH.DIR_MOVE.MOVE, { src: 'C:\\a', dst: 'D:\\b', unexpected: 1 });
  assert.strictEqual(badKey.ok, false);
  assert.strictEqual(badKey.code, 'BAD_ARGS');
  assert.ok(/未知字段/.test(badKey.error));

  const over = await fake.call(CH.HOSTS.WRITE, 'x'.repeat(4 * 1024 * 1024 + 1));
  assert.strictEqual(over.ok, false);
  assert.strictEqual(over.code, 'BAD_ARGS');

  const thrown = await fake.call(CH.APP.CRASH_CLEAR);
  assert.strictEqual(thrown.ok, false);
  assert.strictEqual(thrown.code, 'NOT_FOUND');
  const text = [thrown.error, thrown.advice].join(' ');
  assert.ok(!/[A-Za-z]:[\\/]|cmd\.exe|secret/.test(text), '处理器抛错泄漏内部信息：' + text);

  fake.runtime.handle(CH.STORE.GET, async () => 123);
  const wrongResult = await fake.call(CH.STORE.GET, 'k');
  assert.strictEqual(wrongResult.ok, true, '未登记返回结构的通道保持透明');
  fake.runtime.handle(CH.FS.EXISTS, async () => 'not-a-bool');
  const badResult = await fake.call(CH.FS.EXISTS, 'C:\\a');
  assert.strictEqual(badResult.code, 'IPC_INTERNAL');

  fake.setTrusted(false);
  const untrusted = await fake.call(CH.FS.EXISTS, 'C:\\a');
  assert.strictEqual(untrusted.code, 'UNTRUSTED_SENDER');
  assert.ok(/拒绝|非应用/.test(untrusted.error));
  fake.setTrusted(true);

  fake.runtime.handle(CH.SYS.POWER, async () => true);
  const denied = await fake.call(CH.SYS.POWER, 'shutdown');
  assert.strictEqual(denied.code, 'CAP_DENIED');
  assert.ok(denied.advice && /高危功能/.test(denied.advice));

  fake.runtime.send(EVENTS.SYS.STATS, { cpu: 1 });
  assert.strictEqual(fake.sent.length, 1);
  fake.runtime.send(EVENTS.SYS.STATS, 'bad-payload');
  assert.strictEqual(fake.sent.length, 1, '非法事件载荷必须被丢弃');
});

function loadPreloadFor(pagePath) {
  const prevLocation = global.location;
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
          invoke: (ch, ...args) => { calls.push([ch, args]); return Promise.resolve('ok'); },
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
  }
  const withPage = (fn) => function (...args) {
    const prev = global.location;
    global.location = { pathname: pagePath };
    try { return fn.apply(this, args); } finally {
      if (prev === undefined) delete global.location; else global.location = prev;
    }
  };
  return {
    exposed: { ...exposed, invoke: withPage(exposed.invoke), on: withPage(exposed.on) },
    calls,
    listeners,
  };
}

t('IPC-C6 preload 对 invoke 参数与事件载荷做运行时校验', async () => {
  const mock = loadPreloadFor('/D:/zcode/hehe/index.html');
  assert.ok(mock.exposed, 'preload 未暴露 hehe');
  assert.strictEqual(await mock.exposed.invoke(CH.STORE.GET, 'k'), 'ok');
  assert.strictEqual(mock.calls.length, 1);
  const before = mock.calls.length;
  const missing = await mock.exposed.invoke(CH.FS.READ_TEXT);
  assert.strictEqual(missing.ok, false);
  assert.strictEqual(missing.code, 'BAD_ARGS');
  assert.strictEqual(mock.calls.length, before, '参数校验失败不得转发到主进程');
  const unknownKey = await mock.exposed.invoke(CH.DIR_MOVE.MOVE, { src: 'C:\\a', dst: 'D:\\b', extra: 1 });
  assert.strictEqual(unknownKey.ok, false);
  assert.strictEqual(unknownKey.code, 'BAD_ARGS');
  await assert.rejects(() => mock.exposed.invoke('evil:channel'), (e) => e && e.code === 'CHANNEL_DENIED');
  let got = null;
  mock.exposed.on(EVENTS.SYS.STATS, (p) => { got = p; });
  const listener = mock.listeners.find((x) => x[0] === EVENTS.SYS.STATS);
  assert.ok(listener, '未注册事件监听');
  listener[1]({}, 'bad');
  assert.strictEqual(got, null, '非法事件载荷不应到达页面回调');
  listener[1]({}, { cpu: 1 });
  assert.deepStrictEqual(got, { cpu: 1 });
});

done();