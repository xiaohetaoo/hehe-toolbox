'use strict';
/* R349 启动可观测性与统一任务中心行为测试：
 * 模块加载耗时、探测缓存版本/TTL、可交互后事件循环延迟、任务并发/取消/超时/进度节流。 */
const { t, done, assert } = require('./lib/harness');
const SP = require('../lib/startup-profiler');
const TC = require('../lib/task-center');
const appHealth = require('../ipc/app-health');

function fakeClock() {
  let now = 0;
  const timers = [];
  const setTimer = (fn, ms) => {
    const timer = { fn, at: now + Math.max(0, Number(ms) || 0), cancelled: false };
    timers.push(timer);
    return timer;
  };
  const clearTimer = (timer) => { if (timer && typeof timer === 'object') timer.cancelled = true; };
  const advance = async (ms) => {
    const target = now + ms;
    for (;;) {
      const due = timers
        .filter((x) => !x.cancelled && x.at <= target)
        .sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      due.cancelled = true;
      now = due.at;
      due.fn();
      await Promise.resolve();
    }
    now = target;
  };
  return { now: () => now, setTimer, clearTimer, advance, timers };
}

t('R349-1 主进程模块加载耗时追踪：统计数量、总耗时与慢模块，并可恢复', () => {
  SP.resetStartupProfilerState();
  let clock = 0;
  const costs = { './slow.js': 62, './mid.js': 5, './fast.js': 1 };
  const origLoad = function (req) { clock += costs[req] || 0; return req; };
  const fakeModule = { _load: origLoad };
  const profiler = SP.installLoadProfiler({ now: () => clock, moduleApi: fakeModule });
  assert.strictEqual(fakeModule._load('./slow.js', { filename: '/app/main.js' }), './slow.js');
  fakeModule._load('./mid.js', { filename: '/app/main.js' });
  fakeModule._load('./fast.js', { filename: '/app/main.js' });
  fakeModule._load('electron', { filename: '/app/main.js' });
  const snap = profiler.snapshot(2);
  assert.strictEqual(snap.installed, true);
  assert.strictEqual(snap.count, 3);
  assert.strictEqual(snap.totalMs, 68);
  assert.strictEqual(snap.slowOver50ms, 1);
  assert.strictEqual(snap.slowest.length, 2);
  assert.strictEqual(snap.slowest[0].ms, 62);
  assert.ok(/slow\.js/.test(snap.slowest[0].id));
  assert.strictEqual(SP.installLoadProfiler({ moduleApi: fakeModule }), profiler, '重复安装应复用同一句柄');
  profiler.restore();
  assert.strictEqual(fakeModule._load, origLoad, '恢复后应还原原 _load');
  assert.strictEqual(fakeModule._load('./slow.js', {}), './slow.js');
  SP.resetStartupProfilerState();
});

t('R349-2 探测缓存同时校验版本号与时间戳，并限制容量', () => {
  let version = 'v1';
  let clock = 1000;
  const cache = SP.createProbeCache({ version: () => version, ttlMs: 1000, maxEntries: 2, now: () => clock });
  cache.set('ffmpeg', { path: 'ffmpeg.exe', ver: '7.0' });
  const rec = cache.getRecord('ffmpeg');
  assert.ok(rec);
  assert.strictEqual(rec.version, 'v1');
  assert.strictEqual(rec.checkedAt, 1000);
  clock = 1999;
  assert.deepStrictEqual(cache.getValue('ffmpeg'), { path: 'ffmpeg.exe', ver: '7.0' });
  clock = 2001;
  assert.strictEqual(cache.getValue('ffmpeg'), undefined, '超过 TTL 应失效');
  assert.strictEqual(cache.stats().expired, 1);
  cache.set('a', 1);
  cache.set('b', 2);
  cache.set('c', 3);
  assert.strictEqual(cache.stats().size, 2, '超过 maxEntries 应淘汰最旧项');
  assert.strictEqual(cache.getValue('a'), undefined);
  version = 'v2';
  assert.strictEqual(cache.getValue('c'), undefined, '版本号变化应视为缓存失效');
  assert.strictEqual(cache.stats().versionMiss, 1);
});

t('R349-3 首屏可交互后监测事件循环延迟并写入启动报告', async () => {
  let clock = 0;
  const intervals = [];
  const setTimer = (fn, ms) => { const h = { fn, ms, cleared: false }; intervals.push(h); return h; };
  const clearTimer = (h) => { h.cleared = true; };
  let result = null;
  const mon = SP.createPostInteractiveMonitor({
    durationMs: 1000, intervalMs: 500, now: () => clock, setTimer, clearTimer, onDone: (s) => { result = s; },
  });
  assert.strictEqual(mon.isRunning(), true);
  const fn = intervals[0].fn;
  clock = 620; fn();
  mon.recordTask('tray-hotkey', 80);
  mon.recordTask('tx-recovery', 20);
  clock = 1050; fn();
  mon.recordTask('after-done', 999);
  assert.ok(result, '达到时长后应回调汇总');
  assert.strictEqual(result.ticks, 2);
  assert.strictEqual(result.maxDelayMs, 120);
  assert.ok(result.avgLagMs > 0);
  assert.strictEqual(result.maxTaskMs, 80, '应记录首屏后可交互阶段最长任务耗时');
  assert.strictEqual(result.taskCount, 2, '结束后不再接纳任务记录');
  assert.deepStrictEqual(result.slowTasks.map((x) => x.id), ['tray-hotkey'], '只保留慢任务且按耗时排序');
  assert.strictEqual(intervals[0].cleared, true);
  assert.strictEqual(mon.isRunning(), false);

  const handlers = {};
  appHealth({
    handle: (ch, f) => { handlers[ch] = f; },
    app: { getVersion: () => '0.0.0', getPath: () => '' },
    bootMarks: () => [{ name: 'main-start', ms: 0 }],
    os: { hostname: () => 'h', userInfo: () => ({ username: 'u' }) },
    screen: { getPrimaryDisplay: () => ({ workArea: {} }) },
  });
  const report = handlers['app:startup-report']();
  assert.ok(report.moduleLoads && typeof report.moduleLoads.count === 'number', '启动报告缺少模块加载追踪');
  assert.ok(Object.prototype.hasOwnProperty.call(report, 'postInteractive'), '启动报告缺少事件循环延迟');

  SP.resetStartupProfilerState();
  const live = SP.monitorAfterInteractive(1000);
  SP.notePostInteractiveTask('tx-recovery', 75, '测试异常');
  const liveSummary = live.stop();
  assert.ok(liveSummary && liveSummary.maxTaskMs === 75 && liveSummary.slowTasks[0].error === '测试异常', '全局记录应落到活跃监测器');
  SP.resetStartupProfilerState();
});

t('R349-3b 事件循环延迟按单次间隔超出量统计，不累积正常计时器相位漂移', () => {
  let clock = 0;
  const intervals = [];
  const setTimer = (fn, ms) => { const h = { fn, ms, cleared: false }; intervals.push(h); return h; };
  let result = null;
  SP.createPostInteractiveMonitor({
    durationMs: 2000, intervalMs: 500, now: () => clock, setTimer, clearTimer: (h) => { h.cleared = true; },
    onDone: (s) => { result = s; },
  });
  const fn = intervals[0].fn;
  /* 每轮稳定晚 10ms：真实单次延迟是 10ms；旧的累计口径会得到 10/20/30/40。 */
  clock = 510; fn();
  clock = 1020; fn();
  clock = 1530; fn();
  clock = 2040; fn();
  assert.ok(result);
  assert.strictEqual(result.ticks, 4);
  assert.strictEqual(result.maxDelayMs, 10);
  assert.strictEqual(result.avgLagMs, 10);
  SP.resetStartupProfilerState();
});

t('R349-4 任务中心并发上限、取消令牌与取消立即生效', async () => {
  const fake = fakeClock();
  const events = [];
  const center = TC.createTaskCenter({ maxConcurrent: 2, progressIntervalMs: 100, now: fake.now, setTimer: fake.setTimer, clearTimer: fake.clearTimer, onEvent: (e) => events.push(e) });
  const started = [];
  const resolvers = {};
  const mk = (id, owner = 'w1') => center.start({
    id, ownerId: owner, label: id,
    run: (signal) => new Promise((resolve) => { started.push(id); resolvers[id] = resolve; void signal; }),
  });
  const h1 = mk('a'); const h2 = mk('b'); const h3 = mk('c'); const h4 = mk('d'); const h5 = mk('e');
  assert.deepStrictEqual(started, ['a', 'b'], '并发上限为 2 时只能启动前两个');
  assert.strictEqual(center.get('c').state, 'queued');
  assert.strictEqual(center.stats().running, 2);
  resolvers.a('ok-a');
  await Promise.resolve(); await Promise.resolve();
  assert.strictEqual(await h1.promise, 'ok-a');
  assert.strictEqual(center.get('a').state, 'succeeded');
  assert.deepStrictEqual(started, ['a', 'b', 'c']);
  assert.strictEqual(h3.cancel(), undefined);
  await assert.rejects(() => h3.promise, (e) => e && e.code === 'TASK_CANCELLED');
  assert.strictEqual(center.get('c').state, 'cancelled');
  assert.deepStrictEqual(started, ['a', 'b', 'c', 'd']);
  h4.cancel();
  await assert.rejects(() => h4.promise, (e) => e && e.code === 'TASK_CANCELLED');
  resolvers.b('ok-b'); resolvers.e('ok-e');
  assert.strictEqual(await h2.promise, 'ok-b');
  assert.strictEqual(await h5.promise, 'ok-e');
  assert.strictEqual(center.stats().active, 0);
  assert.ok(events.some((e) => e.type === 'task:state' && e.task.id === 'c' && e.task.state === 'cancelled'));
});

t('R349-5 任务中心取消令牌、窗口销毁清理、超时与进度节流/防旧进度覆盖', async () => {
  const fake = fakeClock();
  const progressEvents = [];
  const center = TC.createTaskCenter({
    maxConcurrent: 1, progressIntervalMs: 100, now: fake.now, setTimer: fake.setTimer, clearTimer: fake.clearTimer,
    onEvent: (e) => { if (e.type === 'task:progress') progressEvents.push(e); },
  });
  let signalA = null;
  let progA = null;
  const hA = center.start({
    id: 'j1', ownerId: 7,
    run: (signal, progress) => new Promise(() => { signalA = signal; progA = progress; }),
  });
  const hB = center.start({ id: 'j2', ownerId: 8, run: () => new Promise((r) => setTimeout(r, 5000)) });
  assert.strictEqual(center.get('j2').state, 'queued');
  progA(10, 'x');
  progA(20, 'y');
  progA(30, 'z');
  assert.strictEqual(progressEvents.length, 0, '节流窗口内不应立刻发多条');
  await fake.advance(100);
  assert.strictEqual(progressEvents.length, 1, '100ms 内最多合并成一次进度');
  assert.strictEqual(progressEvents[0].percent, 30);
  assert.strictEqual(progressEvents[0].data, 'z');
  assert.strictEqual(center.cancelByOwner(8), 1, '按窗口取消只取消该窗口任务');
  await assert.rejects(() => hB.promise, (e) => e && e.code === 'TASK_CANCELLED');
  hA.cancel();
  await assert.rejects(() => hA.promise, (e) => e && e.code === 'TASK_CANCELLED');
  assert.strictEqual(signalA.aborted, true, '取消应立即中止 AbortSignal');
  assert.strictEqual(center.get('j1').state, 'cancelled');
  await fake.advance(200);
  assert.strictEqual(progressEvents.length, 1, '取消后旧任务进度不得再发出');

  let timeoutSignal = null;
  const hT = center.start({
    id: 'slow', ownerId: 9, timeoutMs: 200,
    run: (signal) => new Promise(() => { timeoutSignal = signal; }),
  });
  await fake.advance(200);
  await assert.rejects(() => hT.promise, (e) => e && e.code === 'TASK_TIMEOUT');
  assert.strictEqual(center.get('slow').state, 'timed_out');
  assert.strictEqual(timeoutSignal.aborted, true);

  let newProg = null;
  const hNew = center.start({ id: 'j1', ownerId: 10, run: (_s, p) => new Promise(() => { newProg = p; }) });
  assert.throws(() => center.start({ id: 'j1', ownerId: 10, run: () => Promise.resolve(1) }), (e) => e && e.code === 'TASK_DUPLICATE');
  progA(99, 'old');
  center.reportProgress('j1', 40, 'new');
  await fake.advance(100);
  assert.strictEqual(progressEvents[progressEvents.length - 1].data, 'new', '旧任务进度不能覆盖新任务');
  const snapNew = center.get('j1');
  assert.strictEqual(snapNew.state, 'running');
  assert.strictEqual(snapNew.progress, 40);
  assert.strictEqual(center.reportProgress('slow', 50), false, '已结束任务不能再上报进度');
  hNew.cancel();
  await assert.rejects(() => hNew.promise, (e) => e && e.code === 'TASK_CANCELLED');
  void newProg;
  center.dispose();
});

t('R349-6 进度合并器按 100ms 合并最新进度，终态可 flush/drop，缺 id 立即放行', async () => {
  const fake = fakeClock();
  const out = [];
  const gate = TC.createProgressCoalescer({
    intervalMs: 100, now: fake.now, setTimer: fake.setTimer, clearTimer: fake.clearTimer,
    emit: (d) => out.push(d),
  });
  gate.push({ id: 'p1', done: 1, total: 10 });
  assert.strictEqual(out.length, 1, '首条进度应立即放行');
  gate.push({ id: 'p1', done: 2, total: 10 });
  gate.push({ id: 'p1', done: 5, total: 10 });
  gate.push({ id: 'p1', done: 9, total: 10 });
  assert.strictEqual(out.length, 1, '窗口内后续进度应合并');
  await fake.advance(99);
  assert.strictEqual(out.length, 1);
  await fake.advance(1);
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[1].done, 9, '合并后应发送最新一条');
  assert.strictEqual(gate.stats().merged, 3);
  gate.push({ id: 'p1', done: 10, total: 10 });
  gate.flush('p1');
  assert.strictEqual(out.length, 3, 'flush 应补齐未发的尾部进度');
  gate.push({ id: 'p1', done: 11, total: 10 });
  gate.drop('p1');
  await fake.advance(200);
  assert.strictEqual(out.length, 3, 'drop 后不应再发旧任务已排队的进度');
  gate.push({ id: 'p1', done: 99, total: 10 });
  assert.strictEqual(out.length, 3, '终态后迟到的旧任务进度必须被丢弃，不能污染新任务');
  gate.push({ done: 1, total: 2 });
  assert.strictEqual(out.length, 4, '无 id 的进度直接发送');
  assert.strictEqual(gate.stats().pending, 0);
  gate.dispose();
});

t('R349-7 OwnerJobMap 镜像到任务中心：登记/完成/按窗口取消与重复取消只触发一次', async () => {
  const { OwnerJobMap } = require('../lib/job-owner');
  let owner = 21;
  const jobs = new OwnerJobMap(() => owner);
  const center = TC.createTaskCenter({ maxConcurrent: 2 });
  jobs.attachCenter(center);
  let cancelled = 0;
  jobs.set('jobW1', { label: '搬家', cancel: () => { cancelled += 1; } });
  assert.strictEqual(center.get('jobW1').state, 'running');
  assert.strictEqual(center.get('jobW1').ownerId, '21');
  const killed = jobs.cancelOwnedBy(21);
  assert.strictEqual(killed, 1);
  assert.strictEqual(cancelled, 1, '取消只应回调一次');
  assert.strictEqual(center.get('jobW1').state, 'cancelled');
  jobs.set('jobW2', { label: '扫描', cancel: () => { cancelled += 10; } });
  const res = jobs.cancelIfOwnedBy('jobW2', 99);
  assert.strictEqual(res.ok, false, '非归属窗口不能取消');
  assert.strictEqual(center.get('jobW2').state, 'running');
  const res2 = jobs.cancelIfOwnedBy('jobW2', 21);
  assert.strictEqual(res2.cancelled, true);
  assert.strictEqual(cancelled, 11);
  jobs.set('jobDone', { cancel: () => {} });
  jobs.delete('jobDone');
  assert.strictEqual(center.get('jobDone').state, 'succeeded');
  jobs.set('jobOld', { cancel: () => {} });
  center.cancel('jobOld');
  jobs.set('jobOld', { cancel: () => {} });
  assert.strictEqual(center.get('jobOld').state, 'running', '同 ID 新任务应可重新登记');
  center.dispose();
});

t('R349-8 首屏可交互后空闲切片调度：单任务执行、异常隔离、取消与销毁', () => {
  const clock = fakeClock();
  const seen = [];
  const stats = [];
  const sched = SP.createIdleScheduler({
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    now: clock.now,
    sliceMs: 8,
    onTask: (id, ms, err) => stats.push({ id, ms, err }),
  });
  assert.strictEqual(sched.schedule('a', () => seen.push('a')), true);
  assert.strictEqual(sched.schedule('b', () => { throw new Error('boom'); }), true);
  assert.strictEqual(sched.schedule('c', () => seen.push('c')), true);
  assert.strictEqual(sched.schedule('a', () => seen.push('dup')), false, '重复 id 必须拒绝');
  assert.strictEqual(sched.pending(), 3);
  clock.advance(8);
  assert.deepEqual(seen, ['a'], '每个切片只执行一个任务');
  clock.advance(8);
  assert.deepEqual(seen, ['a'], '任务抛错不应阻断后续任务');
  assert.strictEqual(stats[1].id, 'b');
  assert.strictEqual(stats[1].err, 'boom');
  clock.advance(8);
  assert.deepEqual(seen, ['a', 'c']);
  assert.strictEqual(sched.pending(), 0);
  sched.schedule('d', () => seen.push('d'));
  assert.strictEqual(sched.cancel('d'), true);
  assert.strictEqual(sched.pending(), 0, '取消后不应再执行');
  sched.schedule('e', () => {});
  sched.dispose();
  assert.strictEqual(sched.pending(), 0);
  assert.strictEqual(sched.schedule('f', () => {}), false, '销毁后必须拒绝新任务');
});

t('R349-9 job:progress 折算进任务中心：缺字段不打回 0、旧任务进度不覆盖新任务', async () => {
  const { percentOf } = require('../lib/job-progress');
  const fake = fakeClock();
  const events = [];
  const center = TC.createTaskCenter({
    maxConcurrent: 2, progressIntervalMs: 100, now: fake.now, setTimer: fake.setTimer, clearTimer: fake.clearTimer,
    onEvent: (e) => events.push(e),
  });
  let oldProgress = null;
  const hOld = center.start({ id: 'hash1', ownerId: 7, run: (_s, p) => new Promise(() => { oldProgress = p; }) });
  assert.strictEqual(TC.reportJobProgress(center, percentOf, { id: 'hash1', kind: 'hash', done: 3, total: 4 }), true);
  await fake.advance(100);
  assert.strictEqual(center.get('hash1').progress, 75);
  assert.strictEqual(events.filter((e) => e.type === 'task:progress').length, 1);
  assert.strictEqual(TC.reportJobProgress(center, percentOf, { id: 'hash1', kind: 'dedupe', files: 5 }), false,
    '没有可信百分比的事件不能把进度打回 0');
  assert.strictEqual(center.get('hash1').progress, 75);
  assert.strictEqual(TC.reportJobProgress(center, percentOf, null), false);
  assert.strictEqual(TC.reportJobProgress(center, () => { throw new Error('boom'); }, { id: 'hash1', done: 1, total: 2 }), false,
    '折算函数异常不能拖垮进度事件');
  hOld.cancel();
  await assert.rejects(() => hOld.promise, (e) => e && e.code === 'TASK_CANCELLED');

  let newProgress = null;
  const hNew = center.start({ id: 'hash1', ownerId: 8, run: (_s, p) => new Promise(() => { newProgress = p; }) });
  oldProgress(99, 'old');
  TC.reportJobProgress(center, percentOf, { id: 'hash1', kind: 'hash', done: 1, total: 2 });
  await fake.advance(100);
  assert.strictEqual(center.get('hash1').progress, 50, '旧任务进度不得覆盖新任务');
  assert.strictEqual(events.filter((e) => e.type === 'task:progress').pop().percent, 50);
  hNew.cancel();
  await assert.rejects(() => hNew.promise, (e) => e && e.code === 'TASK_CANCELLED');
  void newProgress;
  center.dispose();
});

t('R349-10 任务中心分支：监听器异常、同步抛错、排队取消、adopt 超时、默认计时器与非法输入', async () => {
  assert.strictEqual(TC.isAllowedTaskTransition('queued', 'running'), true);
  assert.strictEqual(TC.isAllowedTaskTransition('succeeded', 'failed'), false);
  assert.strictEqual(TC.reportJobProgress(null, () => 1, { id: 'x' }), false);
  assert.strictEqual(TC.reportJobProgress({ reportProgress: () => true }, () => NaN, { id: 'x' }), false);
  assert.strictEqual(TC.reportJobProgress({ reportProgress: () => { throw new Error('report boom'); } }, () => 5, { id: 'x' }), false);

  const fake = fakeClock();
  const ev = [];
  const center = TC.createTaskCenter({
    maxConcurrent: 1, progressIntervalMs: 100, now: fake.now, setTimer: fake.setTimer, clearTimer: fake.clearTimer,
    onEvent: (e) => { ev.push(e); throw new Error('listener boom'); },
  });
  const hSync = center.start({ id: 'sync', ownerId: 'w1', label: 'L', run: () => { throw new Error('sync boom'); } });
  await assert.rejects(() => hSync.promise, /sync boom/);
  assert.strictEqual(center.get('sync').state, 'failed');
  assert.strictEqual(center.get('sync').errorCode, 'TASK_FAILED');
  assert.strictEqual(center.complete('sync'), false);
  assert.strictEqual(center.complete('missing'), false);
  assert.strictEqual(center.cancel('missing'), false);

  const h1 = center.start({ id: 'q1', ownerId: 'w1', run: () => new Promise(() => {}) });
  let ran2 = false;
  const h2 = center.start({ id: 'q2', ownerId: 'w1', run: () => { ran2 = true; return Promise.resolve('x'); } });
  const h3 = center.start({ id: 'q3', ownerId: 'w2', run: () => Promise.resolve('y') });
  assert.strictEqual(center.stats().queued, 2);
  assert.strictEqual(center.list('w1').length, 3);
  assert.strictEqual(center.list().length, 4);
  assert.strictEqual(center.cancelByOwner('w2'), 1);
  await assert.rejects(() => h3.promise, (e) => e && e.code === 'TASK_CANCELLED');
  assert.strictEqual(center.get('q3').state, 'cancelled');
  h2.cancel();
  await assert.rejects(() => h2.promise, (e) => e && e.code === 'TASK_CANCELLED');
  assert.strictEqual(ran2, false);
  assert.strictEqual(center.cancel('q2'), false);
  h1.cancel();
  await assert.rejects(() => h1.promise, (e) => e && e.code === 'TASK_CANCELLED');

  assert.throws(() => center.adopt({}), (e) => e && e.code === 'BAD_ARGS');
  const ad1 = center.adopt({ id: 'ad1', timeoutMs: 500 });
  assert.strictEqual(ad1.ownerId, 'global');
  assert.strictEqual(ad1.state, 'running');
  assert.throws(() => center.adopt({ id: 'ad1' }), (e) => e && e.code === 'TASK_DUPLICATE');
  assert.strictEqual(center.complete('ad1'), true);
  assert.strictEqual(center.complete('ad1'), false);
  center.adopt({ id: 'ad3', timeoutMs: 30, cancel: () => { throw new Error('cancel callback boom'); } });
  await fake.advance(30);
  assert.strictEqual(center.get('ad3').state, 'timed_out');
  const ad4 = center.adopt({ id: 'ad4', ownerId: 'w9' });
  assert.strictEqual(ad4.ownerId, 'w9');
  assert.strictEqual(center.cancelByOwner('w9'), 1);
  await fake.advance(1000);
  center.dispose();

  let pOld = null;
  const c2 = TC.createTaskCenter({
    maxConcurrent: 2, progressIntervalMs: 100, now: fake.now, setTimer: fake.setTimer, clearTimer: fake.clearTimer,
  });
  const hp = c2.start({ id: 'old', ownerId: 'o', run: (_s, p) => { pOld = p; return new Promise(() => {}); } });
  c2.reportProgress('old', 10);
  hp.cancel();
  await assert.rejects(() => hp.promise, (e) => e && e.code === 'TASK_CANCELLED');
  pOld(80);
  assert.strictEqual(c2.reportProgress('old', 50), false);
  let resolveClamp = null;
  const hc = c2.start({ id: 'clamp', ownerId: 'o', run: (_s, p) => { p(150, 'd'); return new Promise((resolve) => { resolveClamp = resolve; }); } });
  await fake.advance(100);
  assert.strictEqual(c2.get('clamp').progress, 100);
  resolveClamp('done');
  assert.strictEqual(await hc.promise, 'done');
  c2.dispose();

  let tSignal = null;
  const real = TC.createTaskCenter({ maxConcurrent: 2 });
  const ht = real.start({ id: 'rt', ownerId: 'r', timeoutMs: 10, run: (sig) => { tSignal = sig; return new Promise(() => {}); } });
  await assert.rejects(() => ht.promise, (e) => e && e.code === 'TASK_TIMEOUT');
  assert.strictEqual(tSignal.aborted, true);
  const hr = real.start({
    id: 'rp', ownerId: 'r',
    run: (_sig, p) => new Promise((resolve) => { p(50, 'x'); setTimeout(() => resolve('ok'), 30); }),
  });
  assert.strictEqual(await hr.promise, 'ok');
  real.dispose();
});

t('R349-11 正常完成必须 flush 最后一笔合并中的进度再封存；终态快照有界淘汰', async () => {
  const fake = fakeClock();
  const out = [];
  const co = TC.createProgressCoalescer({
    intervalMs: 100, now: fake.now, setTimer: fake.setTimer, clearTimer: fake.clearTimer,
    emit: (d) => out.push(d),
  });
  // 模拟 main.js 接线：succeeded 走 finish，取消/失败走 drop
  const center = TC.createTaskCenter({
    now: fake.now, setTimer: fake.setTimer, clearTimer: fake.clearTimer, maxHistory: 60,
    onEvent: (ev) => {
      if (ev.type !== 'task:state' || ev.task.state === 'queued' || ev.task.state === 'running') return;
      if (ev.task.state === 'succeeded') co.finish(ev.task.id);
      else co.drop(ev.task.id);
    },
  });
  const { OwnerJobMap } = require('../lib/job-owner');
  const jobs = new OwnerJobMap(() => 1);
  jobs.attachCenter(center);

  jobs.set('dedupe1', { cancel: () => {} });
  co.push({ id: 'dedupe1', kind: 'dedupe', files: 1 });
  await fake.advance(50);
  co.push({ id: 'dedupe1', kind: 'dedupe', files: 50, phase: 'hash' });
  jobs.delete('dedupe1'); // 100ms 窗口内完成 → 必须把 files:50 发出去
  await fake.advance(200);
  assert.strictEqual(out.length, 2, '完成时最后一笔合并中的进度不得被吞掉，实际 ' + out.length + ' 条');
  assert.strictEqual(out[1].files, 50);
  co.push({ id: 'dedupe1', kind: 'dedupe', files: 999 });
  assert.strictEqual(out.length, 2, '完成后迟到的旧进度仍必须丢弃');

  // 取消仍丢弃未发进度
  jobs.set('cancel1', { cancel: () => {} });
  co.push({ id: 'cancel1', done: 1, total: 10 });
  await fake.advance(20);
  co.push({ id: 'cancel1', done: 8, total: 10 });
  jobs.cancelOwnedBy(1);
  await fake.advance(200);
  assert.ok(!out.some((d) => d.id === 'cancel1' && d.done === 8), '取消任务不应再发出合并中的进度');

  // 历史记录有界淘汰：200 个终态任务后 total 不超过上限，运行中任务不被淘汰
  const keep = center.adopt({ id: 'always-running', ownerId: '1' });
  for (let i = 0; i < 200; i++) {
    center.adopt({ id: 'hist' + i, ownerId: '1' });
    center.complete('hist' + i);
  }
  assert.ok(center.stats().total <= 65, '终态记录应有界淘汰，实际 total=' + center.stats().total);
  assert.ok(center.get('always-running') && center.get('always-running').state === 'running', '运行中任务不能被历史淘汰误删');
  assert.ok(center.get('hist199'), '最近的终态记录仍应保留');
  center.dispose();
  void keep;
});

done();