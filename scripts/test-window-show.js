'use strict';
/* lib/window-show.js 的行为测试。
 *
 * 锁的是两条与用户桌面直接相关的契约：
 *   · 测试模式（HEHE_TEST_HIDDEN=1）只创建窗口、绝不 show；
 *   · 正常模式先 show 主窗、再通知启动窗淡出，不能把顺序反过来。
 * 用假窗口对象跑，不需要 Electron。
 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const WindowShow = require('../lib/window-show');

function fakeWin() {
  const calls = { show: 0, focus: 0, restore: 0, destroyed: false };
  return {
    calls,
    isDestroyed: () => calls.destroyed,
    isMinimized: () => false,
    show: () => { calls.show++; },
    focus: () => { calls.focus++; },
    restore: () => { calls.restore++; },
  };
}

function depsFor(win, state) {
  const calls = { destroyed: 0, boot: [], splash: [] };
  return {
    calls,
    api: {
      isMainShown: () => state.mainShown,
      setMainShown: (v) => { state.mainShown = v; },
      getWin: () => win,
      isSplashVisible: () => state.splashVisible,
      getSplashWin: () => state.splashWin,
      destroySplash: () => { calls.destroyed++; },
      splashSend: (ev, data) => { calls.splash.push([ev, data]); },
      bootMark: (name) => { calls.boot.push(name); },
    },
  };
}

t('WS-1 测试模式：主窗只创建不 show，启动窗直接销毁', () => {
  const old = process.env.HEHE_TEST_HIDDEN;
  process.env.HEHE_TEST_HIDDEN = '1';
  const win = fakeWin();
  const state = { mainShown: false, splashVisible: true, splashWin: fakeWin() };
  const d = depsFor(win, state);
  WindowShow.createShowWindowAfterSplash(d.api)();
  assert.strictEqual(win.calls.show, 0, '测试模式绝不能 show 到桌面');
  assert.strictEqual(d.calls.destroyed, 1, '启动窗必须销毁，不能留在桌面上');
  assert.deepStrictEqual(d.calls.boot, ['window-hidden-for-test']);
  assert.strictEqual(state.mainShown, true);
  assert.ok(d.calls.splash.every(([ev]) => ev !== 'splash:done'), '隐藏时不应触发淡出');
  if (old === undefined) delete process.env.HEHE_TEST_HIDDEN; else process.env.HEHE_TEST_HIDDEN = old;
});

t('WS-2 正常模式：先 show 主窗，再发 splash:done 并延迟销毁', async () => {
  const old = process.env.HEHE_TEST_HIDDEN;
  process.env.HEHE_TEST_HIDDEN = '0';
  const win = fakeWin();
  const state = { mainShown: false, splashVisible: true, splashWin: fakeWin() };
  const d = depsFor(win, state);
  WindowShow.createShowWindowAfterSplash(d.api)();
  assert.strictEqual(win.calls.show, 1, '正常模式必须显示主窗');
  assert.deepStrictEqual(d.calls.boot, ['window-shown']);
  assert.deepStrictEqual(d.calls.splash.map(([ev]) => ev), ['splash:done']);
  assert.strictEqual(d.calls.destroyed, 0, '立刻销毁会让淡出动画消失');
  await new Promise((r) => setTimeout(r, 260));
  assert.strictEqual(d.calls.destroyed, 1, '淡出结束后必须销毁启动窗');
  if (old === undefined) delete process.env.HEHE_TEST_HIDDEN; else process.env.HEHE_TEST_HIDDEN = old;
});

t('WS-3 主窗已被用户关掉：重新创建且不显示', () => {
  const old = process.env.HEHE_TEST_HIDDEN;
  process.env.HEHE_TEST_HIDDEN = '1';
  let created = 0;
  WindowShow.showMainWindow(null, () => { created++; });
  assert.strictEqual(created, 1, '没有窗口时必须重建');
  const win = fakeWin();
  WindowShow.showMainWindow(win, () => {});
  assert.strictEqual(win.calls.show, 0, '测试模式不得把窗口弹出来');
  assert.strictEqual(win.calls.focus, 0);
  if (old === undefined) delete process.env.HEHE_TEST_HIDDEN; else process.env.HEHE_TEST_HIDDEN = old;
});

t('WS-4 独立工具窗 ready-to-show 也遵守隐藏策略', () => {
  const old = process.env.HEHE_TEST_HIDDEN;
  process.env.HEHE_TEST_HIDDEN = '1';
  const win = fakeWin();
  let cb = null;
  win.once = (ev, fn) => { assert.strictEqual(ev, 'ready-to-show'); cb = fn; };
  WindowShow.showWhenReady(win);
  assert.ok(cb, '必须注册 ready-to-show');
  cb();
  assert.strictEqual(win.calls.show, 0, '测试模式不得显示独立工具窗');
  if (old === undefined) delete process.env.HEHE_TEST_HIDDEN; else process.env.HEHE_TEST_HIDDEN = old;
});

done();
