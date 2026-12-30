'use strict';
/* js/page-lifecycle-boot.js 的行为测试。
 *
 * 锁的是【两种环境行为一致】：
 *   ① PageLifecycle 存在时 → 走真实现
 *   ② 不存在时 → 空壳，但 onLeave/onEnter 仍被调用（页面自己的清理不能丢）
 *
 * 第二点是关键：如果模块缺失时连页面自己的清理都不跑，
 * 那这个「回退」就等于把清理静默关掉了 —— 比不迁移更危险。
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const BOOT = path.join(ROOT, 'js', 'page-lifecycle-boot.js');
const LIB = path.join(ROOT, 'lib', 'page-lifecycle.js');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

/** 建一个沙箱：可选地加载 PageLifecycle 与 boot */
function makeSandbox(withLib) {
  const sandbox = { window: null, globalThis: null, console, setTimeout, clearTimeout, Date };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  if (withLib) {
    vm.runInContext(fs.readFileSync(LIB, 'utf8'), ctx, { filename: 'lib/page-lifecycle.js' });
  }
  vm.runInContext(fs.readFileSync(BOOT, 'utf8'), ctx, { filename: path.join(__dirname, '..', 'js', 'page-lifecycle-boot.js') });
  return sandbox;
}

/* ---- 1. 基础：两种环境下都挂上了 ---- */
t('B1 两个辅助函数都挂到全局', () => {
  for (const withLib of [true, false]) {
    const sb = makeSandbox(withLib);
    assert.strictEqual(typeof sb.bootstrapPageLifecycle, 'function', 'bootstrap 未挂（withLib=' + withLib + '）');
    assert.strictEqual(typeof sb.registerPageLifecycle, 'function', 'register 未挂（withLib=' + withLib + '）');
  }
});

/* ---- 2. PageLifecycle 存在时走真实现 ---- */
t('B2 有 PageLifecycle 时返回真控制器', () => {
  const sb = makeSandbox(true);
  const lc = sb.bootstrapPageLifecycle('t2');
  assert.strictEqual(lc.name, 't2');
  const run = lc.beginRun();
  assert.ok(run.current(), '真控制器的 current() 应为 true');
  lc.leave();
  assert.ok(run.stale(), '离开后应为 stale（真实现的能力）');
});

/* ---- 3. 模块缺失时返回可用空壳 ---- */
t('B3 没有 PageLifecycle 时返回空壳，方法都存在', () => {
  const sb = makeSandbox(false);
  const lc = sb.bootstrapPageLifecycle('t3');
  assert.ok(lc, '返回了 null —— 调用点被迫写 if 分支');
  for (const m of ['beginRun', 'leave', 'enter', 'isAlive', 'seq', 'pending']) {
    assert.strictEqual(typeof lc[m], 'function', '缺方法 ' + m);
  }
});

t('B4 空壳的 beginRun 句柄方法齐全且安全', () => {
  const sb = makeSandbox(false);
  const run = sb.bootstrapPageLifecycle('t4').beginRun();
  assert.strictEqual(run.stale(), false, '空壳下不该判过期');
  assert.strictEqual(run.current(), true);
  assert.strictEqual(run.trackJob('x'), 'x', 'trackJob 应回显 id');
  assert.doesNotThrow(() => {
    run.forgetJob('x');
    run.killJobs();
    run.finally(() => {});
  });
});

/* ---- 4. 关键：模块缺失时 onLeave/onEnter 仍要执行 ---- */
t('B5 模块缺失时 leave() 仍执行 onLeave（页面自己的清理不能丢）', () => {
  const sb = makeSandbox(false);
  let called = 0;
  const lc = sb.bootstrapPageLifecycle('t5', { onLeave() { called++; } });
  lc.leave();
  assert.strictEqual(called, 1, 'onLeave 没被调用 —— 回退等于关掉清理');
});

t('B6 模块缺失时 enter() 仍执行 onEnter', () => {
  const sb = makeSandbox(false);
  let called = 0;
  const lc = sb.bootstrapPageLifecycle('t6', { onEnter() { called++; } });
  lc.enter();
  assert.strictEqual(called, 1, 'onEnter 没被调用');
});

t('B7 onLeave 抛错不外泄', () => {
  const sb = makeSandbox(false);
  const lc = sb.bootstrapPageLifecycle('t7', { onLeave() { throw new Error('x'); } });
  assert.doesNotThrow(() => lc.leave());
});

/* ---- 5. 真实现下 onLeave/onEnter 也要工作 ---- */
t('B8 有 PageLifecycle 时 onLeave/onEnter 同样被调用', () => {
  const sb = makeSandbox(true);
  let leave = 0, enter = 0;
  const lc = sb.bootstrapPageLifecycle('t8', {
    onLeave() { leave++; },
    onEnter() { enter++; },
  });
  lc.leave();
  assert.strictEqual(leave, 1);
  lc.enter();
  assert.strictEqual(enter, 1);
});

/* ---- 6. registerPageLifecycle 自动挂到 App ---- */
t('B9 registerPageLifecycle 注册了 onCleanup 与 onEnter', () => {
  const sb = makeSandbox(true);
  const cleanups = [], enters = [];
  sb.App = {
    onCleanup: (fn) => cleanups.push(fn),
    onEnter: (fn) => enters.push(fn),
  };
  sb.registerPageLifecycle('t9');
  assert.strictEqual(cleanups.length, 1, '没注册 onCleanup');
  assert.strictEqual(enters.length, 1, '没注册 onEnter');
});

t('B10 注册后的回调真的驱动 leave/enter', () => {
  const sb = makeSandbox(true);
  const cleanups = [], enters = [];
  sb.App = { onCleanup: (fn) => cleanups.push(fn), onEnter: (fn) => enters.push(fn) };
  let leave = 0, enter = 0;
  sb.registerPageLifecycle('t10', { onLeave() { leave++; }, onEnter() { enter++; } });
  cleanups[0]();
  assert.strictEqual(leave, 1);
  enters[0]();
  assert.strictEqual(enter, 1);
});

t('B11 没有 App 时不抛（脚本顺序异常的兜底）', () => {
  const sb = makeSandbox(true);
  /* 不设 sb.App */
  assert.doesNotThrow(() => sb.registerPageLifecycle('t11'));
});

/* ---- 7. 空壳的 finally 仍执行 ---- */
t('B12 空壳的 run.finally 会执行回调且返回 true', () => {
  const sb = makeSandbox(false);
  let ran = 0;
  const ok = sb.bootstrapPageLifecycle('t12').beginRun().finally(() => { ran++; });
  assert.ok(ok);
  assert.strictEqual(ran, 1, '空壳下 finally 没执行 —— 界面复位会失效');
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
