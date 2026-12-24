'use strict';
/* 窗口管理域行为测试：窗口列表解析与缓存、句柄安全校验、置顶/置底/透明度/摆放矩形的参数夹取与 PowerShell 脚本生成。 */
const assert = require('assert');
const path = require('path');
const { t, done } = require('./lib/harness');
const register = require('../ipc/window-manager');
const CH = require('../lib/channels').CHANNELS;

function makeCtx(psImpl) {
  const handlers = new Map();
  const calls = { ps: [] };
  const ctx = {
    handle(ch, fn) { handlers.set(ch, fn); },
    ps: async (script, timeout) => { calls.ps.push({ script, timeout }); return psImpl ? psImpl(script, timeout) : { stdout: 'OK' }; },
    makeCached: (fn) => {
      let val = null;
      const get = async (force) => { if (force || val === null) val = await fn(); return val; };
      return { get };
    },
    BrowserWindow: function StubWindow() { throw new Error('not expected in winmgr tests'); },
    path,
    appDir: 'C:\\app',
    app: { isPackaged: false },
    screen: { getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }), getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1040 } }) },
    hardenWindow: (w) => w,
    prefsGet: () => null,
    nativeImage: { createFromPath: () => ({ getSize: () => ({ width: 0, height: 0 }) }) },
    tempNames: { isOwnTempName: () => false },
    fs: { rmSync: () => {} },
    getAccent: () => '#000',
    getLang: () => 'zh',
  };
  register(ctx);
  return { handlers, calls };
}

t('WM1 WINMGR.LIST 解析制表符行、保留标题内制表符、跳过非法句柄，并支持缓存与 force 刷新', async () => {
  const out = '100\t42\t1\tnotepad\tTitle\twith tab\n200\t7\t0\tchrome\t网页\nabc\t1\t0\tbad\tignored\n300\t9\t0\tx\n';
  const { handlers, calls } = makeCtx(async () => ({ stdout: out }));
  const list = handlers.get(CH.WINMGR.LIST);
  const rows = await list(null);
  assert.deepStrictEqual(rows, [
    { hwnd: '100', pid: 42, topmost: true, proc: 'notepad', title: 'Title\twith tab' },
    { hwnd: '200', pid: 7, topmost: false, proc: 'chrome', title: '网页' },
  ]);
  await list(null);
  assert.strictEqual(calls.ps.length, 1, '未 force 应命中缓存');
  await list(null, { force: 1 });
  assert.strictEqual(calls.ps.length, 2);
  assert.ok(calls.ps[0].script.includes('[HeheWin.Util]::List()'));
});

t('WM2 句柄校验拒绝非整数/零/负数/非安全整数，TOP/BOTTOM 生成正确布尔与脚本', async () => {
  const { handlers, calls } = makeCtx();
  const top = handlers.get(CH.WINMGR.TOPMOST);
  const bottom = handlers.get(CH.WINMGR.BOTTOM);
  for (const bad of ['abc', '', 0, -5, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => top(null, bad, true), /窗口句柄不合法/);
    assert.throws(() => bottom(null, bad), /窗口句柄不合法/);
  }
  assert.strictEqual(await top(null, '12345', true), 'OK');
  assert.ok(calls.ps[0].script.includes('[HeheWin.Util]::Topmost(12345, $true)'));
  await top(null, 12345, 0);
  assert.ok(calls.ps[1].script.includes('[HeheWin.Util]::Topmost(12345, $false)'));
  await bottom(null, '987');
  assert.ok(calls.ps[2].script.includes('[HeheWin.Util]::Bottom(987)'));
});

t('WM3 OPACITY 夹取 20..255 并对非数字回落 20；句柄非法时拒绝', async () => {
  const { handlers, calls } = makeCtx();
  const op = handlers.get(CH.WINMGR.OPACITY);
  assert.throws(() => op(null, 'bad', 100), /窗口句柄不合法/);
  await op(null, 55, 999);
  await op(null, 55, 0);
  await op(null, 55, 'abc');
  await op(null, 55, 128.6);
  assert.ok(calls.ps[0].script.includes('Opacity(55, 255)'));
  assert.ok(calls.ps[1].script.includes('Opacity(55, 20)'));
  assert.ok(calls.ps[2].script.includes('Opacity(55, 20)'));
  assert.ok(calls.ps[3].script.includes('Opacity(55, 128)'));
});

t('WM4 PLACE 对坐标/宽高取整夹取，非数字回落默认 0/0/800/600，最小 100x80，最大 20000', async () => {
  const { handlers, calls } = makeCtx();
  const place = handlers.get(CH.WINMGR.PLACE);
  assert.throws(() => place(null, 'x', 0, 0, 800, 600), /窗口句柄不合法/);
  await place(null, 999, 'abc', NaN, 'bad', undefined);
  assert.ok(calls.ps[0].script.includes('Place(999, 0, 0, 800, 600)'));
  await place(null, 999, -99999, 99999, 10, 1);
  assert.ok(calls.ps[1].script.includes('Place(999, -30000, 30000, 100, 80)'));
  await place(null, 999, 10.4, -2.6, 50000, 50000);
  assert.ok(calls.ps[2].script.includes('Place(999, 10, -3, 20000, 20000)'));
});

done();
