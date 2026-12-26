/*
 * 响应性预算实测：取消确认、协作式停止、外部进程终止、压力态事件循环延迟。
 * 对应 scripts/perf-budget.json 的 responsiveness 块；正常态首屏点击由 bench-responsiveness.js 实测。
 */
'use strict';
const assert = require('assert');
const { spawn } = require('child_process');
const path = require('path');
const { performance } = require('perf_hooks');
const { t, done, ROOT } = require('./lib/harness');
const { createTaskCenter } = require('../lib/task-center.js');
const budget = require(path.join(ROOT, 'scripts/perf-budget.json')).responsiveness;

const pct = (arr, p) => {
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))] || 0;
};

function waitExit(child, ms) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve(true);
    const timer = setTimeout(() => resolve(false), ms);
    if (timer.unref) timer.unref();
    child.once('exit', () => { clearTimeout(timer); resolve(true); });
  });
}

function spawnWorker(source, ms) {
  const child = spawn(process.execPath, ['-e', source], { stdio: 'ignore', windowsHide: true });
  waitExit(child, ms).then((ok) => { if (!ok) { try { child.kill(); } catch (e) { /* ignore */ } } });
  return child;
}

t('RB1 取消确认：20 次取消请求均在预算内完成状态收敛并触发 abort', async () => {
  const center = createTaskCenter({ maxConcurrent: 4, progressIntervalMs: 0 });
  const latencies = [];
  for (let i = 0; i < 20; i++) {
    const id = 'rb1-' + i;
    const handle = center.start({
      id, label: id,
      run: (signal) => new Promise((resolve) => {
        const timer = setTimeout(resolve, 5000);
        signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
      }),
    });
    handle.promise.catch(() => {});
    const t0 = performance.now();
    const ok = center.cancel(id);
    assert.strictEqual(ok, true, '取消应返回 true');
    assert.strictEqual(center.get(id).state, 'cancelled', '取消后状态应立即收敛');
    latencies.push(performance.now() - t0);
  }
  const p95 = pct(latencies, 0.95);
  assert.ok(p95 <= budget.cancelConfirmP95Ms, `取消确认 P95=${p95.toFixed(1)}ms 超出 ${budget.cancelConfirmP95Ms}ms`);
});

t('RB2 协作式停止：监听 abort 的任务可在预算内完成清理并结束', async () => {
  const center = createTaskCenter({ maxConcurrent: 2, progressIntervalMs: 0 });
  const startedAt = performance.now();
  let settled = false;
  const run = center.start({
    id: 'rb2', label: 'rb2',
    run: (signal) => new Promise((resolve) => {
      signal.addEventListener('abort', () => {
        setTimeout(() => { settled = true; resolve(); }, 30);
      }, { once: true });
      if (signal.aborted) resolve();
    }),
  });
  run.promise.catch(() => {});
  await new Promise((r) => setTimeout(r, 10));
  center.cancel('rb2');
  const deadline = performance.now() + budget.cooperativeStopMaxMs;
  while (!settled && performance.now() < deadline) {
    await new Promise((r) => setTimeout(r, 5));
  }
  const elapsed = performance.now() - startedAt;
  assert.strictEqual(settled, true, '协作式停止未在预算内完成清理');
  assert.ok(elapsed <= budget.cooperativeStopMaxMs, `协作式停止 ${elapsed.toFixed(1)}ms 超出 ${budget.cooperativeStopMaxMs}ms`);
});

t('RB3 外部进程终止：真实子进程 taskkill/kill 在预算内退出', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
  await new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });
  const t0 = performance.now();
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
    await waitExit(killer, 5000);
  } else {
    child.kill('SIGKILL');
  }
  const exited = await waitExit(child, 5000);
  const elapsed = performance.now() - t0;
  assert.strictEqual(exited, true, '外部子进程未退出');
  assert.ok(elapsed <= budget.externalProcessKillMaxMs, `外部进程终止 ${elapsed.toFixed(1)}ms 超出 ${budget.externalProcessKillMaxMs}ms`);
});

t('RB4 压力态：并行后台重任务时主事件循环延迟 P99 在预算内', async () => {
  const heavy = 'const end=Date.now()+1800;while(Date.now()<end){Math.sqrt(Math.random());}';
  const workers = [spawnWorker(heavy, 4000), spawnWorker(heavy, 4000)];
  const delays = [];
  let last = performance.now();
  await new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      const now = performance.now();
      delays.push(Math.max(0, now - last - 20));
      last = now;
      if (delays.length >= 70) { clearInterval(timer); resolve(); }
    }, 20);
    setTimeout(() => { clearInterval(timer); reject(new Error('压力采样超时')); }, 3000);
  });
  await Promise.all(workers.map((c) => waitExit(c, 4000)));
  for (const c of workers) { if (c.exitCode === null) { try { c.kill(); } catch (e) { /* ignore */ } } }
  const p99 = pct(delays, 0.99);
  assert.ok(delays.length >= 40, '压力采样次数不足：' + delays.length);
  assert.ok(p99 <= budget.backgroundEventLoopP99Ms, `压力态事件循环 P99=${p99.toFixed(1)}ms 超出 ${budget.backgroundEventLoopP99Ms}ms`);
});

done();