'use strict';
/* lib/dedupe-delete.js 的行为测试。
 *
 * 测的是三件本轮修复的事：
 *   ① makeGuarded 的防重入（busy 时第二次调用直接返回 undefined，finally 复位）
 *   ② deleteFiles 的进度节流与汇总 toast（不再每个失败弹一条）
 *   ③ deleteFiles 的返回统计（ok / fail / firstErr）
 */
const assert = require('assert');
const { deleteFiles, makeGuarded, errText } = require('../lib/dedupe-delete');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};
const ta = async (name, fn) => {
  try { await fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

/* 假 invoke：记录每次调用；failPaths 里的路径抛错 */
function fakeInvoke(failPaths) {
  const calls = [];
  const fn = async (ch, p) => {
    calls.push({ ch, p });
    if (failPaths && failPaths.has(p)) throw new Error('EACCES: ' + p);
    return true;
  };
  fn.calls = calls;
  return fn;
}

(async () => {
  console.log('=== DD1 makeGuarded 防重入 ===\n');

  await ta('DD1-1 并发第二次调用被挡掉，只执行一次', async () => {
    /* 锁的是：串行删除 100 个文件期间按钮仍可点，连点两次会并发删同一批。 */
    const state = { busy: false };
    let runs = 0;
    let release;
    const gate = new Promise((r) => { release = r; });
    const g = makeGuarded(state, async () => { runs++; await gate; return 'done'; });
    const p1 = g();
    const p2 = g();               // 并发第二次：应被挡掉
    release();
    const r1 = await p1;
    const r2 = await p2;
    assert.strictEqual(runs, 1, 'fn 被执行了 ' + runs + ' 次');
    assert.strictEqual(r1, 'done');
    assert.strictEqual(r2, undefined, '被挡掉的应返回 undefined');
  });

  await ta('DD1-2 抛错后 busy 也会复位（finally）', async () => {
    const state = { busy: false };
    let runs = 0;
    const g = makeGuarded(state, async () => { runs++; throw new Error('boom'); });
    await assert.rejects(() => g(), /boom/);
    assert.strictEqual(state.busy, false, 'busy 没复位');
    await assert.rejects(() => g(), /boom/);   // 第二次应真的执行
    assert.strictEqual(runs, 2, '复位后第二次没执行');
  });

  await ta('DD1-3 顺序调用（不并发）都执行', async () => {
    const state = { busy: false };
    let runs = 0;
    const g = makeGuarded(state, async () => ++runs);
    assert.strictEqual(await g(), 1);
    assert.strictEqual(await g(), 2);
    assert.strictEqual(runs, 2);
  });

  await ta('DD1-4 两个入口共用 state 时互斥', async () => {
    /* 锁的是：「删除勾选文件」与「保留第一个删除其余」同时跑。 */
    const state = { busy: false };
    let a = 0, b = 0;
    let release;
    const gate = new Promise((r) => { release = r; });
    const ga = makeGuarded(state, async () => { a++; await gate; });
    const gb = makeGuarded(state, async () => { b++; await gate; });
    const p1 = ga();
    const p2 = gb();      // 另一个入口：应被挡掉
    release();
    await p1; await p2;
    assert.strictEqual(a, 1, 'A 执行了 ' + a + ' 次');
    assert.strictEqual(b, 0, 'B 也被执行了 ' + b + ' 次（共用 state 没生效）');
  });

  t('DD1-5 state 不是对象时抛错', () => {
    assert.throws(() => makeGuarded(null, async () => {}), /state/);
  });

  console.log('\n=== DD2 deleteFiles 统计与 toast ===\n');

  await ta('DD2-1 全部成功：只发一条 success toast', async () => {
    const inv = fakeInvoke();
    const toasts = [];
    const r = await deleteFiles({
      invoke: inv, channel: 'fs:delete', files: ['a', 'b', 'c'], label: '删除',
      statusEl: null, toast: (m, ty) => toasts.push({ m, ty }),
    });
    assert.deepStrictEqual({ ok: r.ok, fail: r.fail }, { ok: 3, fail: 0 });
    assert.strictEqual(toasts.length, 1, 'toast 条数=' + toasts.length);
    assert.strictEqual(toasts[0].ty, 'success');
    assert.ok(/已删除 3 个/.test(toasts[0].m), toasts[0].m);
  });

  await ta('DD2-2 部分失败：只发一条 warn toast 并带首个原因', async () => {
    /* 锁的是：旧实现每个失败弹一条 toast，50 个失败 = 50 条刷屏。 */
    const inv = fakeInvoke(new Set(['b', 'd']));
    const toasts = [];
    const r = await deleteFiles({
      invoke: inv, channel: 'fs:delete', files: ['a', 'b', 'c', 'd'], label: '删除',
      statusEl: null, toast: (m, ty) => toasts.push({ m, ty }),
    });
    assert.deepStrictEqual({ ok: r.ok, fail: r.fail }, { ok: 2, fail: 2 });
    assert.strictEqual(toasts.length, 1, 'toast 应只有 1 条，实际 ' + toasts.length);
    assert.strictEqual(toasts[0].ty, 'warn');
    assert.ok(/已删除 2 个，失败 2 个/.test(toasts[0].m), toasts[0].m);
    assert.ok(/首个原因/.test(toasts[0].m) && /EACCES/.test(toasts[0].m), '没带首个原因: ' + toasts[0].m);
    assert.ok(r.firstErr.includes('EACCES'));
  });

  await ta('DD2-3 全部失败也不抛错，返回 fail 计数', async () => {
    const inv = fakeInvoke(new Set(['a', 'b']));
    const toasts = [];
    const r = await deleteFiles({
      invoke: inv, channel: 'fs:delete', files: ['a', 'b'], label: '删除',
      statusEl: null, toast: (m, ty) => toasts.push({ m, ty }),
    });
    assert.deepStrictEqual({ ok: r.ok, fail: r.fail }, { ok: 0, fail: 2 });
    assert.strictEqual(toasts.length, 1);
  });

  await ta('DD2-4 空数组：不调用 invoke，仍发一条「已删除 0 个」', async () => {
    const inv = fakeInvoke();
    const toasts = [];
    await deleteFiles({ invoke: inv, channel: 'c', files: [], label: '删除', statusEl: null, toast: (m, ty) => toasts.push({ m, ty }) });
    assert.strictEqual(inv.calls.length, 0);
    assert.strictEqual(toasts.length, 1);
  });

  console.log('\n=== DD3 进度反馈 ===\n');

  await ta('DD3-1 进度按 step 节流（5 个一刷），最后一条是总数', async () => {
    const inv = fakeInvoke();
    const seen = [];
    const statusEl = { isConnected: true, textContent: '' };
    Object.defineProperty(statusEl, 'textContent', {
      get() { return this._v || ''; },
      set(v) { this._v = v; seen.push(v); },
    });
    await deleteFiles({
      invoke: inv, channel: 'c', files: ['1', '2', '3', '4', '5', '6', '7'], label: '删除',
      statusEl, toast: () => {}, step: 5,
    });
    /* 7 个文件：第 5 个与第 7 个（最后）各刷新一次 */
    assert.strictEqual(seen.length, 2, '进度刷新次数=' + seen.length + ' ' + JSON.stringify(seen));
    assert.ok(/5\/7/.test(seen[0]), seen[0]);
    assert.ok(/7\/7/.test(seen[1]), seen[1]);
  });

  await ta('DD3-2 statusEl 已断开连接时不写（页面已离开）', async () => {
    const inv = fakeInvoke();
    const statusEl = { isConnected: false, textContent: '原值' };
    await deleteFiles({
      invoke: inv, channel: 'c', files: ['1', '2'], label: '删除',
      statusEl, toast: () => {},
    });
    assert.strictEqual(statusEl.textContent, '原值', '断开后仍被改了');
  });

  console.log('\n=== DD4 errText ===\n');

  t('DD4-1 有 message 用 message', () => {
    assert.strictEqual(errText(new Error('失败')), '失败');
  });
  t('DD4-2 字符串原样', () => {
    assert.strictEqual(errText('错误文本'), '错误文本');
  });
  t('DD4-3 其它转 String', () => {
    assert.strictEqual(errText(42), '42');
    assert.strictEqual(errText(null), 'null');
  });

  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
