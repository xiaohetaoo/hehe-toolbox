'use strict';
/* lib/query-cache.js 的行为测试。
 *
 * ============ 锁什么 ============
 * 这个模块的收益全在"第二次调用 0ms"。但如果实现有偏差，
 * 会造成比"慢"更糟的问题：
 *   · 缓存过久 → 用户装了新软件，启动项列表 5 分钟不更新
 *   · 并发没合并 → 连点两次按钮同时跑两个 PowerShell，更慢
 *   · 失败也写缓存 → 一次临时失败被记住 60 秒
 *   · 预热抢资源 → 启动时同时起 6 个 PowerShell，首屏卡顿
 */
const assert = require('assert');

let pass = 0, fail = 0;
const asyncCases = [];
/* 全部用例都是异步的（缓存/TTL/并发都要等），所以不用同步版 t()。 */
const ta = (name, fn) => { asyncCases.push({ name, fn }); };

const { makeCached, warmUp } = require('../lib/query-cache');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- makeCached ---------- */

ta('QC1 首次调用真的去查，第二次命中缓存不再查', async () => {
  /* 锁的是：缓存没生效 —— 那这个模块就白加了，用户仍然每次等 4.5 秒。 */
  let calls = 0;
  const c = makeCached(async () => { calls++; return 'v' + calls; }, { ttlMs: 10000 });

  const a = await c.get();
  const b = await c.get();
  assert.strictEqual(a, 'v1');
  assert.strictEqual(b, 'v1', '第二次应命中缓存');
  assert.strictEqual(calls, 1, '只应查一次，实际 ' + calls + ' 次');
});

ta('QC2 TTL 过期后会重新查', async () => {
  /* 锁的是：缓存永不过期 —— 用户装了新软件，启动项列表永远不更新。 */
  let calls = 0;
  const c = makeCached(async () => { calls++; return calls; }, { ttlMs: 60 });

  assert.strictEqual(await c.get(), 1);
  await sleep(120);
  assert.strictEqual(await c.get(), 2, 'TTL 过期应重查');
  assert.strictEqual(calls, 2);
});

ta('QC3 并发调用只触发一次查询（合并）', async () => {
  /* 锁的是：用户连点两次按钮 → 同时跑两个 4.5 秒的 PowerShell，
   * 两者互相抢 CPU，总耗时可能超过 9 秒，比串行还慢。 */
  let calls = 0;
  const c = makeCached(async () => {
    calls++;
    await sleep(100);
    return 'v';
  }, { ttlMs: 10000 });

  const [a, b, d] = await Promise.all([c.get(), c.get(), c.get()]);
  assert.strictEqual(a, 'v');
  assert.strictEqual(b, 'v');
  assert.strictEqual(d, 'v');
  assert.strictEqual(calls, 1, '并发三次应只查一次，实际 ' + calls + ' 次');
});

ta('QC4 查询失败时保留旧值，不污染缓存', async () => {
  /* 锁的是：一次临时失败（PowerShell 忙）被写进缓存 60 秒，
   * 用户点刷新也没用。 */
  let n = 0;
  const c = makeCached(async () => {
    n++;
    if (n === 2) throw new Error('临时失败');
    return 'v' + n;
  }, { ttlMs: 50 });

  assert.strictEqual(await c.get(), 'v1');
  await sleep(80);                 /* 过期 */
  const r = await c.get();         /* 这次会抛错，但有旧值 */
  assert.strictEqual(r, 'v1', '失败时应返回旧值而不是抛错');
});

ta('QC5 首次就失败才抛错（没有旧值可退）', async () => {
  const c = makeCached(async () => { throw new Error('第一次就失败'); }, { ttlMs: 1000 });
  let threw = false;
  try { await c.get(); } catch (e) { threw = true; }
  assert.ok(threw, '无旧值时应抛错，让界面能如实提示');
});

ta('QC6 force=true 绕过缓存', async () => {
  /* 锁的是：界面的"刷新"按钮点了没反应。 */
  let calls = 0;
  const c = makeCached(async () => { calls++; return calls; }, { ttlMs: 10000 });
  await c.get();
  await c.get(true);
  assert.strictEqual(calls, 2, 'force 应强制重查');
});

ta('QC7 invalidate 后下次会重查', async () => {
  let calls = 0;
  const c = makeCached(async () => { calls++; return calls; }, { ttlMs: 10000 });
  await c.get();
  c.invalidate();
  await c.get();
  assert.strictEqual(calls, 2);
});

ta('QC8 peek 不触发查询', async () => {
  let calls = 0;
  const c = makeCached(async () => { calls++; return 'v'; }, { ttlMs: 10000 });
  const before = c.peek();
  assert.strictEqual(before.has, false, '未查询过应为空');
  assert.strictEqual(calls, 0, 'peek 不应触发查询');

  await c.get();
  const after = c.peek();
  assert.strictEqual(after.has, true);
  assert.strictEqual(after.fresh, true);
});

ta('QC9 stats 能反映命中情况', async () => {
  const c = makeCached(async () => 'v', { ttlMs: 10000, name: 'demo' });
  await c.get(); await c.get(); await c.get();
  const s = c.stats();
  assert.strictEqual(s.name, 'demo');
  assert.strictEqual(s.misses, 1);
  assert.strictEqual(s.hits, 2);
});

ta('QC9b invalidate 之后不复用作废中的旧查询，旧结果也不回写', async () => {
  /* 锁的是：「刷新」点下去仍拿到作废前那份数据 —— 因为一个旧查询正在跑，
   * get() 直接复用了它；它跑完还会把旧值连同新的时间戳写回缓存，
   * 于是接下来一整个 TTL 都是旧数据，用户点几次刷新都没用。 */
  let calls = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const c = makeCached(async () => {
    calls++;
    if (calls === 1) { await gate; return 'old'; }
    return 'new';
  }, { ttlMs: 10000 });

  const first = c.get();            /* 第一次查询，挂在 gate 上 */
  await sleep(10);
  c.invalidate();                   /* 相当于用户点了刷新 */
  const second = c.get();
  assert.strictEqual(await second, 'new', '作废之后应重新查询，而不是复用作废中的那次');
  release();
  assert.strictEqual(await first, 'old');
  assert.strictEqual(calls, 2, '应查询两次，实际 ' + calls + ' 次');
  /* 锁的是：旧代查询收尾后把旧值写回缓存。 */
  assert.strictEqual(await c.get(), 'new', '旧代查询的结果不应回写缓存');
});

/* ---------- warmUp ---------- */

ta('QC10 预热串行执行，不会同时发起', async () => {
  /* 锁的是：6 个查询同时起 6 个 PowerShell 抢 CPU ——
   * 比串行更慢，而且会把事件循环拖出长任务。 */
  const order = [];
  let running = 0, maxConcurrent = 0;

  const tasks = ['a', 'b', 'c'].map((n) => ({
    name: n,
    warm: async () => {
      running++;
      maxConcurrent = Math.max(maxConcurrent, running);
      order.push('start:' + n);
      await sleep(30);
      order.push('end:' + n);
      running--;
    },
  }));

  const w = warmUp(tasks, { startDelayMs: 10, gapMs: 5 });
  await sleep(400);

  assert.strictEqual(maxConcurrent, 1, '同一时刻只应有 1 个在跑，实际 ' + maxConcurrent);
  assert.deepStrictEqual(order, ['start:a', 'end:a', 'start:b', 'end:b', 'start:c', 'end:c']);
  assert.deepStrictEqual(w.done, ['a', 'b', 'c']);
});

ta('QC11 预热里某个失败不影响后续', async () => {
  const done = [];
  const tasks = [
    { name: 'ok1', warm: async () => { done.push('ok1'); } },
    { name: 'bad', warm: async () => { throw new Error('失败'); } },
    { name: 'ok2', warm: async () => { done.push('ok2'); } },
  ];
  const w = warmUp(tasks, { startDelayMs: 10, gapMs: 5 });
  await sleep(200);

  assert.deepStrictEqual(done, ['ok1', 'ok2'], '失败的那个应被跳过，其余照跑');
  assert.strictEqual(w.failed.length, 1);
  assert.strictEqual(w.failed[0].name, 'bad');
});

ta('QC12 预热有起始延迟（不抢首屏资源）', async () => {
  let ranAt = 0;
  const t0 = Date.now();
  warmUp([{ name: 'x', warm: async () => { ranAt = Date.now() - t0; } }],
    { startDelayMs: 150, gapMs: 5 });
  await sleep(60);
  assert.strictEqual(ranAt, 0, '延迟期内不该执行');
  await sleep(200);
  assert.ok(ranAt >= 140, '应在延迟后执行，实际 ' + ranAt + ' ms');
});

ta('QC13 cancel 后不再执行', async () => {
  let ran = false;
  const w = warmUp([{ name: 'x', warm: async () => { ran = true; } }],
    { startDelayMs: 100, gapMs: 5 });
  w.cancel();
  await sleep(200);
  assert.strictEqual(ran, false, 'cancel 后不该执行');
});

ta('QC14 force 不复用「变更前」的在飞查询', async () => {
  /* 锁的是：后台预热/上次调用正在跑时，用户点了「刷新」。若直接 join 那个
   * 在飞查询，拿到的是变更前的结果，而且它完成后会写进缓存再锁 TTL ——
   * 刷新按了等于没按，两分钟内都不会变。 */
  let n = 0, release;
  const c = makeCached(async () => {
    n++;
    if (n === 1) { await new Promise((r) => { release = r; }); return 'old'; }
    return 'new';
  }, { ttlMs: 10000 });

  const p = c.get();                 // 第一次：卡住，模拟慢查询
  const forced = c.get(true);        // 强制刷新：必须自己再查一次
  const r = await Promise.race([forced, sleep(150).then(() => 'TIMEOUT')]);
  assert.strictEqual(r, 'new', 'force 复用了在飞的旧查询');
  assert.strictEqual(n, 2, 'force 应触发第二次查询');

  release();                          // 放行旧查询
  assert.strictEqual(await p, 'old');
  await sleep(20);
  assert.strictEqual(c.peek().value, 'new', '旧查询完成后不得回写缓存');
});

/* ---------- 跑异步用例 ---------- */
(async () => {
  for (const c of asyncCases) {
    try { await c.fn(); console.log('PASS  ' + c.name); pass++; }
    catch (e) { console.log('FAIL  ' + c.name + '  -> ' + (e && e.message)); fail++; }
  }
  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
