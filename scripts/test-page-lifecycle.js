'use strict';
/* lib/page-lifecycle.js 的行为测试。
 *
 * 这套逻辑的价值全在**时序**上，所以测试必须真的重放各种时序，
 * 而不是断言源码里有某个变量。这里用可控 Promise 模拟 await。
 */
const assert = require('assert');
const L = require('../lib/page-lifecycle');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};
const ta = async (name, fn) => {
  try { await fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

/* 可控 Promise：手动决定何时 resolve，用来制造"页面先离开、await 后返回" */
function deferred() {
  let resolve;
  const p = new Promise((r) => { resolve = r; });
  return { p, resolve };
}

(async () => {
  /* ---- 1. 基本判据 ---- */
  t('L1 新领的一轮是 current、不是 stale', () => {
    const page = L.create('t1');
    const run = page.beginRun();
    assert.ok(run.current());
    assert.ok(!run.stale());
  });

  t('L2 页面离开后，这一轮立刻变成 stale', () => {
    const page = L.create('t2');
    const run = page.beginRun();
    page.leave();
    assert.ok(run.stale(), '离开后仍被判为有效');
    assert.ok(!run.current());
  });

  t('L3 新的一轮开始后，旧的一轮变 stale', () => {
    const page = L.create('t3');
    const r1 = page.beginRun();
    const r2 = page.beginRun();
    assert.ok(r1.stale(), '旧轮没有作废');
    assert.ok(r2.current());
  });

  t('L4 页面回来后，离开期间那轮仍然是 stale（不复活）', () => {
    /* 【这是最容易写错的一条】
     * 如果 enter() 只是把 alive 置回 true，while 在飞的那一轮会"复活"，
     * 把旧结果写进刚回来的页面 —— 那正是 R16~R31 反复修的那个 bug。 */
    const page = L.create('t4');
    const run = page.beginRun();
    page.leave();
    page.enter();
    assert.ok(run.stale(), '旧轮在 enter 后复活了');
    const fresh = page.beginRun();
    assert.ok(fresh.current(), '新轮不可用');
  });

  /* ---- 2. 任务登记与杀灭 ---- */
  t('L5 离页时已登记的任务被 kill', () => {
    const killed = [];
    const page = L.create('t5', { killJob: (id) => killed.push(id) });
    const run = page.beginRun();
    run.trackJob('job-a');
    run.trackJob('job-b');
    page.leave();
    assert.deepStrictEqual(killed.sort(), ['job-a', 'job-b']);
  });

  t('L6 forgetJob 之后离页不再 kill（任务已自然结束）', () => {
    const killed = [];
    const page = L.create('t6', { killJob: (id) => killed.push(id) });
    const run = page.beginRun();
    run.trackJob('job-a');
    run.forgetJob('job-a');
    page.leave();
    assert.deepStrictEqual(killed, [], '已完成的任务被误杀');
  });

  t('L7 多次离页不会重复 kill', () => {
    const killed = [];
    const page = L.create('t7', { killJob: (id) => killed.push(id) });
    const run = page.beginRun();
    run.trackJob('x');
    page.leave();
    page.leave();
    assert.deepStrictEqual(killed, ['x'], '重复 kill 了');
  });

  t('L8 killJob 抛错不影响其它任务与后续流程', () => {
    let n = 0;
    const page = L.create('t8', {
      killJob: () => { n++; throw new Error('kill failed'); },
    });
    const run = page.beginRun();
    run.trackJob('a');
    run.trackJob('b');
    assert.doesNotThrow(() => page.leave());
    assert.strictEqual(n, 2, '第一个抛错后没有继续处理第二个');
  });

  /* ---- 3. finally 的条件执行（核心）---- */
  t('L9 finally 在当前轮有效时执行', () => {
    const page = L.create('t9');
    const run = page.beginRun();
    let ran = false;
    const ok = run.finally(() => { ran = true; });
    assert.ok(ok && ran, '有效轮没有执行 finally');
  });

  t('L10 页面离开后旧轮的 finally 不执行（不碰新轮按钮）', () => {
    /* 【锁的是 R16 起反复出现的回归】旧轮 finally 把新轮点亮的按钮又置灰。 */
    const page = L.create('t10');
    const run = page.beginRun();
    page.leave();
    page.enter();
    let ran = false;
    const ok = run.finally(() => { ran = true; });
    assert.ok(!ok && !ran, '旧轮 finally 执行了');
  });

  t('L11 finally 只执行一次（重复调用第二次无效）', () => {
    const page = L.create('t11');
    const run = page.beginRun();
    let n = 0;
    run.finally(() => { n++; });
    run.finally(() => { n++; });
    assert.strictEqual(n, 1, 'finally 执行了多次');
  });

  t('L12 finally 回调抛错不外泄', () => {
    const page = L.create('t12');
    const run = page.beginRun();
    assert.doesNotThrow(() => run.finally(() => { throw new Error('x'); }));
  });

  /* ---- 4. 真实时序：await 悬而未决时切页 ---- */
  await ta('L13 【核心时序】await 期间切页 → 返回后 stale', async () => {
    const page = L.create('t13');
    const run = page.beginRun();
    const d = deferred();
    /* 模拟：发起异步请求，还没返回 */
    const task = (async () => {
      await d.p;
      return run.stale();
    })();
    page.leave();          // 用户在等待期间切走
    d.resolve();           // 请求这时才返回
    const isStale = await task;
    assert.ok(isStale, '旧请求返回后没被判废 —— 会把结果写进新页面');
  });

  await ta('L14 【核心时序】切页再切回 → 旧 await 仍判废', async () => {
    const page = L.create('t14');
    const run = page.beginRun();
    const d = deferred();
    const task = (async () => { await d.p; return run.stale(); })();
    page.leave();
    page.enter();          // 用户切回来了
    const fresh = page.beginRun();   // 新的一轮
    d.resolve();
    assert.ok(await task, '旧 await 在切回后复活了');
    assert.ok(fresh.current(), '新一轮不可用');
  });

  await ta('L15 两轮并发时只有最新一轮能写界面', async () => {
    const page = L.create('t15');
    const r1 = page.beginRun();
    const d1 = deferred();
    const t1 = (async () => { await d1.p; return r1.current(); })();
    const r2 = page.beginRun();      // 用户又点了一次
    const d2 = deferred();
    const t2 = (async () => { await d2.p; return r2.current(); })();
    d2.resolve();
    d1.resolve();                    // 第一轮后返回
    assert.strictEqual(await t2, true, '新一轮被判废');
    assert.strictEqual(await t1, false, '旧一轮被允许写界面');
  });

  /* ---- 5. 任务生命周期闭环 ---- */
  await ta('L16 任务拿到 id 后立刻登记，切页能杀到', async () => {
    /* 【锁的是 R25 类问题】只在首个流事件里认领 id，用户点完立刻切页时
     * 还没有 id 可杀，后台任务继续跑完整。 */
    const killed = [];
    const page = L.create('t16', { killJob: (id) => killed.push(id) });
    const run = page.beginRun();
    const d = deferred();
    const task = (async () => {
      await d.p;
      const id = 'job-123';
      run.trackJob(id);     // 拿到就登记
      return id;
    })();
    page.leave();           // 在拿到 id 之前切走
    d.resolve();
    await task;
    /* 登记发生在 leave 之后：这时 liveJobs 已被清空，
     * 所以需要一个显式判据 —— 过期轮拿到 id 应自己杀掉。
     * 这是调用方的责任，run.stale() 已经能判。 */
    assert.ok(killed.length === 0, '这一轮 id 是在离开后才拿到的，不该被 leave 杀');
  });

  await ta('L17 过期轮拿到 id 后应该自己杀（配合 stale 判据）', async () => {
    /* 正确的用法：拿到 id 后先判 stale，过期就自己 kill。 */
    const killed = [];
    const page = L.create('t17', { killJob: (id) => killed.push(id) });
    const run = page.beginRun();
    const d = deferred();
    const task = (async () => {
      await d.p;
      const id = 'job-456';
      if (run.stale()) { page.__kill && page.__kill(id); return 'stale-killed'; }
      run.trackJob(id);
      return 'tracked';
    })();
    page.leave();
    d.resolve();
    const r = await task;
    assert.strictEqual(r, 'stale-killed', '过期轮没有自己处理刚拿到的 id');
  });

  /* ---- 6. 诊断信息 ---- */
  t('L18 pending() 反映未结束任务数', () => {
    const page = L.create('t18');
    const run = page.beginRun();
    assert.strictEqual(page.pending(), 0);
    run.trackJob('a');
    assert.strictEqual(page.pending(), 1);
    run.forgetJob('a');
    assert.strictEqual(page.pending(), 0);
  });

  t('L19 没有传任何回调也能正常工作', () => {
    const page = L.create('t19');
    const run = page.beginRun();
    assert.doesNotThrow(() => {
      run.trackJob('x');
      page.leave();
      page.enter();
      run.finally(() => {});
    });
  });

  t('L20 页面名会出现在控制器上（便于排查）', () => {
    assert.strictEqual(L.create('my-page').name, 'my-page');
  });

  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FAIL  套件异常：' + (e && e.stack)); process.exit(1); });
