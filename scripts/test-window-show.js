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

function fakePageWin() {
  const listeners = { closed: [], loaded: [] };
  const win = {
    destroyed: false,
    isDestroyed: () => win.destroyed,
    webContents: {
      once(ev, fn) { if (ev === 'did-finish-load') listeners.loaded.push(fn); },
      removeListener(ev, fn) { if (ev === 'did-finish-load') listeners.loaded = listeners.loaded.filter((x) => x !== fn); },
    },
    once(ev, fn) {
      if (ev === 'closed') listeners.closed.push(fn);
      else if (ev === 'did-finish-load') listeners.loaded.push(fn);
    },
    removeListener(ev, fn) {
      if (ev === 'closed') listeners.closed = listeners.closed.filter((x) => x !== fn);
      if (ev === 'did-finish-load') listeners.loaded = listeners.loaded.filter((x) => x !== fn);
    },
    fireLoaded() { for (const fn of listeners.loaded.splice(0)) fn(); },
    fireClosed() { win.destroyed = true; for (const fn of listeners.closed.splice(0)) fn(); },
  };
  return win;
}

t('WS-5 waitForPageReady：已就绪立即返回 true', async () => {
  assert.strictEqual(await WindowShow.waitForPageReady(fakePageWin(), () => true), true);
});

t('WS-6 waitForPageReady：加载中等到 did-finish-load', async () => {
  const win = fakePageWin();
  const p = WindowShow.waitForPageReady(win, () => false, 200);
  win.fireLoaded();
  assert.strictEqual(await p, true);
});

t('WS-7 waitForPageReady：加载中窗口被关闭返回 false', async () => {
  const win = fakePageWin();
  const p = WindowShow.waitForPageReady(win, () => false, 200);
  win.fireClosed();
  assert.strictEqual(await p, false);
});

t('WS-8 waitForPageReady：超时返回 false，不悬挂', async () => {
  const win = fakePageWin();
  const started = Date.now();
  assert.strictEqual(await WindowShow.waitForPageReady(win, () => false, 20), false);
  assert.ok(Date.now() - started < 200, '等待超时没有及时落定');
});

t('WS-9 waitForPageReady：已销毁窗口直接 false', async () => {
  const win = fakePageWin();
  win.destroyed = true;
  assert.strictEqual(await WindowShow.waitForPageReady(win, () => true), false);
});

t('WS-10 shouldShowImmediately 判定：非测试隐藏且非启动窗才立即显示', () => {
  assert.strictEqual(WindowShow.shouldShowImmediately(), true);
  assert.strictEqual(WindowShow.shouldShowImmediately(null), true);
  assert.strictEqual(WindowShow.shouldShowImmediately({ hideTest: true }), false);
  assert.strictEqual(WindowShow.shouldShowImmediately({ splash: true }), false);
  assert.strictEqual(WindowShow.shouldShowImmediately({ hideTest: false, splash: false }), true);
});

t('WS-11 createShowWindowAfterSplash 幂等：已显示过直接返回；窗口缺失则销毁启动窗', () => {
  const prev = process.env.HEHE_TEST_HIDDEN;
  process.env.HEHE_TEST_HIDDEN = '0';
  try {
    const state = { mainShown: true, splashVisible: true, splashWin: fakeWin() };
    const d = depsFor(fakeWin(), state);
    WindowShow.createShowWindowAfterSplash(d.api)();
    assert.strictEqual(d.calls.destroyed, 0);
    assert.deepStrictEqual(d.calls.boot, []);

    const state2 = { mainShown: false, splashVisible: true, splashWin: fakeWin() };
    const d2 = depsFor(null, state2);
    WindowShow.createShowWindowAfterSplash(d2.api)();
    assert.strictEqual(state2.mainShown, true);
    assert.strictEqual(d2.calls.destroyed, 1);
    assert.deepStrictEqual(d2.calls.boot, []);

    const dead = fakeWin();
    dead.calls.destroyed = true;
    const state3 = { mainShown: false, splashVisible: true, splashWin: fakeWin() };
    const d3 = depsFor(dead, state3);
    WindowShow.createShowWindowAfterSplash(d3.api)();
    assert.strictEqual(d3.calls.destroyed, 1);
  } finally {
    if (prev === undefined) delete process.env.HEHE_TEST_HIDDEN; else process.env.HEHE_TEST_HIDDEN = prev;
  }
});

t('WS-12 createShowWindowAfterSplash 启动窗不可用或 show 抛错时仍安全收尾', () => {
  const prev = process.env.HEHE_TEST_HIDDEN;
  process.env.HEHE_TEST_HIDDEN = '0';
  try {
    for (const mode of ['notVisible', 'nullWin', 'deadWin']) {
      const splash = fakeWin();
      if (mode === 'deadWin') splash.calls.destroyed = true;
      const state = { mainShown: false, splashVisible: mode !== 'notVisible', splashWin: mode === 'nullWin' ? null : splash };
      const d = depsFor(fakeWin(), state);
      WindowShow.createShowWindowAfterSplash(d.api)();
      assert.strictEqual(d.calls.destroyed, 1, mode + ' 应销毁启动窗');
      assert.deepStrictEqual(d.calls.splash, [], mode + ' 不应发送 splash:done');
    }
    const throwing = fakeWin();
    throwing.show = () => { throw new Error('window closing'); };
    const state = { mainShown: false, splashVisible: true, splashWin: fakeWin() };
    const d = depsFor(throwing, state);
    WindowShow.createShowWindowAfterSplash(d.api)();
    assert.deepStrictEqual(d.calls.boot, ['window-shown']);
    assert.deepStrictEqual(d.calls.splash.map(([ev]) => ev), ['splash:done']);
  } finally {
    if (prev === undefined) delete process.env.HEHE_TEST_HIDDEN; else process.env.HEHE_TEST_HIDDEN = prev;
  }
});

t('WS-13 showMainWindow 正常模式：最小化先还原再显示并聚焦', () => {
  const prev = process.env.HEHE_TEST_HIDDEN;
  process.env.HEHE_TEST_HIDDEN = '0';
  try {
    const win = fakeWin();
    let minimized = true;
    win.isMinimized = () => minimized;
    win.restore = () => { minimized = false; win.calls.restore++; };
    WindowShow.showMainWindow(win, () => {});
    assert.strictEqual(win.calls.restore, 1);
    assert.strictEqual(win.calls.show, 1);
    assert.strictEqual(win.calls.focus, 1);
    const minimal = { calls: { show: 0 }, isDestroyed: () => false, show() { this.calls.show++; } };
    WindowShow.showMainWindow(minimal, () => {});
    assert.strictEqual(minimal.calls.show, 1);
  } finally {
    if (prev === undefined) delete process.env.HEHE_TEST_HIDDEN; else process.env.HEHE_TEST_HIDDEN = prev;
  }
});

t('WS-14 waitForPageReady：空窗口/isDestroyed 抛错/无 webContents/注册抛错均返回 false', async () => {
  assert.strictEqual(await WindowShow.waitForPageReady(null, () => true), false);
  const badDestroy = { isDestroyed: () => { throw new Error('boom'); } };
  assert.strictEqual(await WindowShow.waitForPageReady(badDestroy, () => true), false);
  const noWC = { isDestroyed: () => false, once() {}, removeListener() {} };
  assert.strictEqual(await WindowShow.waitForPageReady(noWC, () => false), false);
  const onceThrows = { isDestroyed: () => false, webContents: { once() { throw new Error('once'); }, removeListener() {} }, once() {}, removeListener() {} };
  assert.strictEqual(await WindowShow.waitForPageReady(onceThrows, () => false), false);

  /* isReady 抛错不打断等待，随后 did-finish-load 成功 */
  let onLoaded = null;
  const w = {
    isDestroyed: () => false,
    webContents: { once(ev, fn) { if (ev === 'did-finish-load') onLoaded = fn; }, removeListener() { throw new Error('remove wc'); } },
    once() {},
    removeListener() { throw new Error('remove win'); },
  };
  const p = WindowShow.waitForPageReady(w, () => { throw new Error('ready boom'); }, 200);
  onLoaded();
  assert.strictEqual(await p, true, 'isReady 抛错后仍应等待 did-finish-load，且清理异常不应影响结果');
});

t('WS-15 showWhenReady 正常模式：ready-to-show 后显示；show 抛错被吞', () => {
  const prev = process.env.HEHE_TEST_HIDDEN;
  process.env.HEHE_TEST_HIDDEN = '0';
  try {
    const win = fakeWin();
    let cb = null;
    win.once = (ev, fn) => { if (ev === 'ready-to-show') cb = fn; };
    WindowShow.showWhenReady(win);
    cb();
    assert.strictEqual(win.calls.show, 1);
    const bad = { once(ev, fn) { cb = fn; }, show() { throw new Error('closed'); } };
    WindowShow.showWhenReady(bad);
    cb();
  } finally {
    if (prev === undefined) delete process.env.HEHE_TEST_HIDDEN; else process.env.HEHE_TEST_HIDDEN = prev;
  }
});

done();
