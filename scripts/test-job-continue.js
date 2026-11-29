'use strict';
/* 任务续跑（离页按分级决定杀/留）的行为测试。
 *
 * ============ 锁的是什么 ============
 * 原来 leave() 无差别杀掉所有登记的任务。后果：一个跑了 20 分钟的压制，
 * 用户想去看一眼别的工具就白跑了。
 *
 * 现在按 lib/job-queue 的分级：
 *   kill 档（Ping/搜索）→ 杀
 *   bg/long 档（压缩/OCR/备份/压制）→ 留着继续
 *
 * 这套逻辑的价值全在"哪个留、哪个杀"，所以测试必须真的构造任务
 * 并观察 kill 回调被调了几次，而不是断言源码里有某个字符串。
 */
const assert = require('assert');
const L = require('../lib/page-lifecycle');
const Q = require('../lib/job-queue');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

/** 建一个记录了 kill 调用的控制器。
 *  【为什么要显式注入 continuesOnLeave】
 *  lib/page-lifecycle 的默认判据是从全局 root.JobQueue 取的 —— 那是
 *  浏览器里的形态。node 下 lib/job-queue.js 走 module.exports，不挂全局，
 *  所以这里必须把判据注入进去。
 *  注入路径本身也是线上会走的（create 的 opts.continuesOnLeave），
 *  所以这样测不偏离真实用法。 */
function mk(name, extra) {
  const killed = [];
  const lc = L.create(name, Object.assign({
    killJob: (id) => killed.push(id),
    continuesOnLeave: Q.continuesOnLeave,
  }, extra || {}));
  return { lc, killed };
}

/* ---- 1. 分级前提：确认 job-queue 的判据符合预期 ---- */
t('C1 前提：bg/long 档离页续跑，kill 档不续跑', () => {
  assert.ok(Q.continuesOnLeave('bak1'), 'bg 档应续跑');
  assert.ok(Q.continuesOnLeave('prs1'), 'long 档应续跑');
  assert.ok(!Q.continuesOnLeave('ping1'), 'kill 档不该续跑');
});

/* ---- 2. 核心：注册进 run 的任务按分级处理 ---- */
t('C2 kill 档任务离页被杀', () => {
  const { lc, killed } = mk('c2');
  const run = lc.beginRun();
  run.trackJob('ping1');
  run.trackJob('qs2');
  lc.leave();
  assert.deepStrictEqual(killed.sort(), ['ping1', 'qs2'], 'kill 档任务没被杀');
});

t('C3 bg 档任务离页继续跑（不被 kill）', () => {
  const { lc, killed } = mk('c3');
  const run = lc.beginRun();
  run.trackJob('bak1');
  run.trackJob('ocr2');
  lc.leave();
  assert.deepStrictEqual(killed, [], 'bg 档任务被误杀了 —— 这正是要修的那个问题');
});

t('C4 long 档任务离页继续跑', () => {
  const { lc, killed } = mk('c4');
  const run = lc.beginRun();
  run.trackJob('prs1');
  run.trackJob('avc2');
  lc.leave();
  assert.deepStrictEqual(killed, [], 'long 档任务被误杀');
});

t('C5 混合场景：只杀 kill 档，其余留着', () => {
  const { lc, killed } = mk('c5');
  const run = lc.beginRun();
  run.trackJob('ping1');     // 杀
  run.trackJob('prs2');      // 留
  run.trackJob('bak3');      // 留
  run.trackJob('cs4');       // 杀
  lc.leave();
  assert.deepStrictEqual(killed.sort(), ['cs4', 'ping1'], '混合场景处理错：' + JSON.stringify(killed));
});

/* ---- 3. 留下之后的状态 ---- */
t('C6 留下的任务仍在 pending 里（语义：还在跑）', () => {
  const { lc } = mk('c6');
  const run = lc.beginRun();
  run.trackJob('prs1');
  lc.leave();
  assert.strictEqual(lc.pending(), 1, '留下的任务不该从登记表里消失');
});

t('C7 被杀掉的任务从 pending 里移除', () => {
  const { lc } = mk('c7');
  const run = lc.beginRun();
  run.trackJob('ping1');
  lc.leave();
  assert.strictEqual(lc.pending(), 0, '被杀的任务应移出登记表');
});

t('C8 留下的任务在 run.killJobs() 时仍能清掉（用户回来主动取消）', () => {
  const { lc, killed } = mk('c8');
  const run = lc.beginRun();
  run.trackJob('prs1');
  lc.leave();                    // 留着
  assert.deepStrictEqual(killed, []);
  run.killJobs();                // 显式取消
  assert.deepStrictEqual(killed, ['prs1'], 'killJobs 没清掉留下的任务');
});

/* ---- 4. 判据注入与缺失 ---- */
t('C9 可以注入自定义判据覆盖默认分级', () => {
  const { lc, killed } = mk('c9', { continuesOnLeave: (id) => id === 'ping1' });
  const run = lc.beginRun();
  run.trackJob('ping1');   // 自定义判据说它续跑
  run.trackJob('prs2');    // 自定义判据说它不续跑
  lc.leave();
  assert.deepStrictEqual(killed, ['prs2'], '注入的判据没生效：' + JSON.stringify(killed));
});

t('C10 判据抛错时按"杀"处理（不留没人能停的任务）', () => {
  const { lc, killed } = mk('c10', { continuesOnLeave: () => { throw new Error('judge boom'); } });
  const run = lc.beginRun();
  run.trackJob('prs1');
  lc.leave();
  assert.deepStrictEqual(killed, ['prs1'], '判据抛错时应保守杀掉');
});

t('C11 判据返回非布尔真值时按真值处理', () => {
  const { lc, killed } = mk('c11', { continuesOnLeave: () => 1 });
  const run = lc.beginRun();
  run.trackJob('x1');
  lc.leave();
  assert.deepStrictEqual(killed, [], '真值应视为续跑');
});

/* ---- 5. 无回调/无登记时不炸 ---- */
t('C12 没登记任何任务时离开不炸', () => {
  const lc = L.create('c12');
  assert.doesNotThrow(() => lc.leave());
});

t('C13 没传 killJob 时也不炸（留下的任务由主进程自己收尾）', () => {
  const lc = L.create('c13');
  const run = lc.beginRun();
  run.trackJob('ping1');
  assert.doesNotThrow(() => lc.leave());
});

/* ---- 6. onLeave 仍然执行（不能被分级逻辑挤掉） ---- */
t('C14 分级处理完仍会调用 onLeave', () => {
  let called = 0;
  const { lc } = mk('c14', { onLeave: () => { called++; } });
  const run = lc.beginRun();
  run.trackJob('prs1');
  lc.leave();
  assert.strictEqual(called, 1, 'onLeave 没被调用 —— 界面复位会失效');
});

/* ---- 7. 反复离开不重复处理 ---- */
t('C15 连续两次 leave：留下的只算一次，杀过的不再重复杀', () => {
  const { lc, killed } = mk('c15');
  const run = lc.beginRun();
  run.trackJob('ping1');
  run.trackJob('prs1');
  lc.leave();
  lc.leave();
  assert.deepStrictEqual(killed, ['ping1'], '重复 kill 了：' + JSON.stringify(killed));
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
