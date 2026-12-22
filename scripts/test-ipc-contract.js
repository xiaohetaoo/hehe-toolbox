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

t('IPC-C6 preload 白名单与错误码保持精简桥接，类型契约独立约束且不超体积预算', async () => {
  const mock = loadPreloadFor('/D:/zcode/hehe/index.html');
  assert.ok(mock.exposed, 'preload 未暴露 hehe');
  assert.strictEqual(await mock.exposed.invoke(CH.STORE.GET, 'k'), 'ok');
  assert.deepStrictEqual(mock.calls[0], [CH.STORE.GET, ['k']]);
  const before = mock.calls.length;
  await assert.rejects(() => mock.exposed.invoke('evil:channel'), (e) => e && e.code === 'CHANNEL_DENIED' && e.messageKey === 'ipcError.CHANNEL_DENIED' && /未授权/.test(e.message));
  assert.strictEqual(mock.calls.length, before, '未授权通道不得转发到主进程');
  assert.throws(() => mock.exposed.on('evil:event', () => {}), (e) => e && e.code === 'CHANNEL_DENIED');
  let got = null;
  mock.exposed.on(EVENTS.SYS.STATS, (p) => { got = p; });
  const listener = mock.listeners.find((x) => x[0] === EVENTS.SYS.STATS);
  assert.ok(listener, '未注册事件监听');
  listener[1]({}, { cpu: 1 });
  assert.deepStrictEqual(got, { cpu: 1 });
  const size = require('fs').statSync(path.join(ROOT, 'preload.bundle.js')).size;
  assert.ok(size <= 20 * 1000, 'preload.bundle.js 超过 20 KB 预算：' + size);
});

t('IPC-C7 值契约校验基础类型、对象必填/可选字段、未登记通道与注册表清单', () => {
  const V = IpcContract.validateValueSpec;
  assert.strictEqual(V('x', undefined, '值'), null);
  assert.strictEqual(V('__unknown__', 123, '值'), null);
  assert.strictEqual(V('null', null, '值'), null);
  assert.ok(V('null', undefined, '值').includes('必须是 null'));
  assert.strictEqual(V('s', 'ok', '值'), null);
  assert.ok(V('s', 1, '值').includes('必须是字符串'));
  assert.strictEqual(V('n', 1.5, '值'), null);
  assert.ok(V('n', Infinity, '值').includes('有限数字'));
  assert.ok(V('n', '1', '值').includes('有限数字'));
  assert.strictEqual(V('b', false, '值'), null);
  assert.ok(V('b', 1, '值').includes('布尔值'));
  assert.strictEqual(V('a', [], '值'), null);
  assert.ok(V('a', {}, '值').includes('数组'));
  assert.strictEqual(V('o', {}, '值'), null);
  assert.strictEqual(V('o', Object.create(null), '值'), null);
  assert.ok(V('o', [], '值').includes('必须是对象'));
  assert.ok(V('o', new Date(), '值').includes('必须是对象'));
  const spec = { keys: { a: 's' }, optional: { b: 'n' } };
  assert.ok(V(spec, 'not-object', '对象').includes('必须是对象'));
  assert.ok(V(spec, {}, '对象').includes('缺少字段 a'));
  assert.strictEqual(V(spec, { a: 'x' }, '对象'), null);
  assert.strictEqual(V(spec, { a: 'x', b: 2 }, '对象'), null);
  assert.ok(V(spec, { a: 'x', b: 'bad' }, '对象').includes('对象.b'));
  assert.deepStrictEqual(IpcContract.validateResult('no:such:channel', 123), { ok: true });
  assert.strictEqual(IpcContract.validateEventPayload('no:such:event', {}).ok, false);
  const chans = IpcContract.listRegisteredChannels();
  const evs = IpcContract.listRegisteredEvents();
  assert.ok(chans.includes(CH.APP.GET_INFO));
  assert.ok(evs.includes(EVENTS.SYS.STATS));
});

t('IPC-C8 错误归一分支：失败码兜底、errno/文本归因、脱敏占位、超长截断与 extra 保护字段', () => {
  const E = IpcErrors;
  const f1 = E.makeFailure('no_such_code');
  assert.strictEqual(f1.code, 'UNKNOWN');
  assert.strictEqual(f1.ok, false);
  assert.ok(f1.messageKey.includes('UNKNOWN'));
  const f2 = E.makeFailure('CRITICAL');
  assert.strictEqual(f2.code, 'PATH_UNSAFE');
  const f3 = E.makeFailure('BAD_ARGS', 'zh', { extra: { ok: true, code: 'X', error: 'E', advice: 'A', messageKey: 'M', detail: 7 } });
  assert.strictEqual(f3.detail, 7);
  assert.strictEqual(f3.ok, false);
  assert.strictEqual(f3.code, 'BAD_ARGS');
  assert.notStrictEqual(f3.error, 'E');
  assert.notStrictEqual(f3.advice, 'A');
  assert.notStrictEqual(f3.messageKey, 'M');

  assert.strictEqual(E.sanitizeMessage(null), '');
  assert.strictEqual(E.sanitizeMessage(undefined), '');
  assert.strictEqual(E.sanitizeMessage(123), '123');
  const win = E.sanitizeMessage('读取 C:\\secret\\a.txt 失败');
  assert.ok(win.includes('<路径>') && !win.includes('secret'), win);
  const enWin = E.sanitizeMessage('read C:\\secret\\a.txt', 'en');
  assert.ok(enWin.includes('<path>') && !enWin.includes('secret'), enWin);
  const unix = E.sanitizeMessage('open /home/user/secret/file.txt failed');
  assert.ok(unix.includes('<路径>') && !unix.includes('secret'), unix);
  const cmd = E.sanitizeMessage('Command failed: powershell.exe -File C:\\x\\y.ps1');
  assert.ok(cmd.includes('<路径>') || cmd.includes('<命令>'), cmd);
  assert.ok(!cmd.includes('powershell.exe -File'), cmd);
  const long = E.sanitizeMessage('x'.repeat(300));
  assert.strictEqual(long.length, 241);
  assert.ok(long.endsWith('…'));
  const stack = E.sanitizeMessage('第一行\n    at Object.<anonymous> (C:\\a\\b.js:1:2)\nError: boom\n第二行');
  assert.ok(!stack.includes('\n') && !stack.includes('at Object') && !stack.includes('Error:'), stack);

  const d1 = E.toFailure({ code: 'ENOSPC', message: 'disk full' });
  assert.strictEqual(d1.code, 'DISK_FULL');
  const d2 = E.toFailure({ errno: 28, message: 'x' });
  assert.strictEqual(d2.code, 'DISK_FULL');
  const d3 = E.toFailure({ errno: 'abc', message: 'x' });
  assert.strictEqual(d3.code, 'UNKNOWN');
  const d4 = E.toFailure({ errno: 99999, message: 'x' });
  assert.strictEqual(d4.code, 'UNKNOWN');
  const d5 = E.toFailure({ code: 'ERR_EACCES', message: 'x' });
  assert.strictEqual(d5.code, 'PERMISSION');
  const d6 = E.toFailure({ code: 'ERR_EPERM', message: 'x' });
  assert.strictEqual(d6.code, 'PERMISSION');
  const d7 = E.toFailure('permission denied');
  assert.strictEqual(d7.code, 'PERMISSION');
  const d8 = E.toFailure('plain string failure');
  assert.strictEqual(d8.code, 'UNKNOWN');
  assert.ok(d8.error.includes('plain string failure'));
  const d9 = E.toFailure(null);
  assert.strictEqual(d9.code, 'UNKNOWN');
  const d10 = E.toFailure({ message: { nested: true } });
  assert.strictEqual(d10.ok, false);
  const d11 = E.toFailure({ message: 42 });
  assert.ok(d11.error.includes('42') || d11.error.length > 0);
  const d12 = E.toFailure({ code: 'BAD_ARGS', message: 'invalid C:\\secret\\x.txt', advice: 'try C:\\secret\\y' });
  assert.strictEqual(d12.code, 'BAD_ARGS');
  assert.ok(!d12.error.includes('secret'));
  assert.ok(d12.error.includes('参数不符合要求'), d12.error);
  assert.ok(d12.advice.includes('<路径>') && !d12.advice.includes('secret'), d12.advice);
  const d13 = E.toFailure({ code: 'UNKNOWN', message: '' }, 'en');
  assert.strictEqual(d13.code, 'UNKNOWN');
  const d14 = E.toFailure({ code: 'UNKNOWN', message: 'C:\\secret\\x.txt' }, 'en');
  assert.ok(!d14.error.includes('secret'), d14.error);
  const d15 = E.toFailure({ code: 5, message: 'oops' });
  assert.strictEqual(d15.ok, false);
});

done();