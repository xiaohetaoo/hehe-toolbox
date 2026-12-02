'use strict';
/* lib/regex-worker.js 的测试。
 *
 * ============ 锁什么 ============
 * 这个模块解决的是**界面卡死**（ReDoS）。实测 (a+)+$ 对 31 个字符要 73 秒，
 * 同步正则无法中断 —— 用户只能强杀进程。
 *
 * 所以这里锁三件事：
 *   ① 灾难性回溯真的会被中止（不是"理论上会"）
 *   ② 中止后返回的信息能指导用户（不是只说"出错了"）
 *   ③ 静态体检能在输入时提前预警（不用等 3 秒超时）
 */
const assert = require('assert');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { const r = fn(); if (r && typeof r.then === 'function') { return r; } console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const W = require('../lib/regex-worker');

/* ---------- 静态体检（同步，可立即断言） ---------- */

t('RW1 嵌套量词被标出（(a+)+ 这类最经典的形态）', () => {
  /* 锁的是：用户在输入框敲 (a+)+ 时看不到任何警告 ——
   * 只能等 3 秒超时才发现。体检是为了"事前预警"。 */
  const w = W.audit('(a+)+$');
  assert.ok(w.some((x) => x.kind === 'nested-quantifier'), '没标出嵌套量词');
  assert.ok(w[0].why.length > 30, '理由太短，指导不了用户');
});

t('RW2 重叠分支被标出（(a|a)*）', () => {
  const w = W.audit('(a|a)*$');
  assert.ok(w.some((x) => x.kind === 'overlapping-alternation'), '没标出重叠分支');
});

t('RW3 普通正则不误报', () => {
  /* 锁的是：体检太激进 → 正常正则也报警 → 用户学会无视警告。 */
  for (const p of ['\\d+', '^abc$', '(foo|bar)+', '[a-z]{2,5}', 'a.*b']) {
    assert.deepStrictEqual(W.audit(p), [], p + ' 被误报');
  }
});

t('RW4 空输入不崩', () => {
  assert.deepStrictEqual(W.audit(''), []);
  assert.deepStrictEqual(W.audit(null), []);
});

/* ---------- 执行器（异步） ---------- */

const cases = [];
const ta = (name, fn) => { cases.push({ name, fn }); };

ta('RW5 正常正则能正确匹配', async () => {
  const r = await W.run('\\d+', 'g', 'a1b22c333');
  assert.strictEqual(r.ok, true, '执行失败：' + r.err);
  assert.deepStrictEqual(r.matches.map((m) => m.s), ['1', '22', '333']);
  /* 索引必须对 —— 高亮定位要靠它 */
  assert.deepStrictEqual(r.matches.map((m) => m.i), [1, 3, 6]);
});

ta('RW6 灾难性回溯会被中止，且不卡住', async () => {
  /* 锁的是：这个模块存在的唯一理由 —— 界面不能被卡死。
   * 实测同步执行 73 秒；这里超时设 800ms，应当在 800~1500ms 内返回。 */
  const t0 = Date.now();
  const r = await W.run('(a+)+$', '', 'a'.repeat(30) + '!', { timeoutMs: 800 });
  const ms = Date.now() - t0;

  assert.strictEqual(r.timeout, true, '没有被判定为超时（说明保护没生效）');
  assert.strictEqual(r.ok, false);
  assert.ok(ms < 5000, '耗时 ' + ms + 'ms，超时保护没起作用');
  assert.ok(/灾难性回溯|回溯/.test(r.err), '错误信息没说明原因：' + r.err);
});

ta('RW7 超时信息给出可操作的下一步', async () => {
  const r = await W.run('(a+)+$', '', 'a'.repeat(28) + '!', { timeoutMs: 500 });
  /* 锁的是：只说"出错了"用户不知道该怎么办。
   * 要告诉他这是哪类正则的毛病、以及改成什么样。 */
  assert.ok(/嵌套量词|\(a\+\)\+/.test(r.err), '没指出问题形态：' + r.err);
});

ta('RW8 语法错误的正则返回错误而不是抛异常', async () => {
  const r = await W.run('([unclosed', '', 'x');
  assert.strictEqual(r.ok, false);
  assert.ok(r.err, '没有错误信息');
});

ta('RW9 空匹配不会死循环', async () => {
  /* 锁的是：`a*` 对 'aaa' 会有空匹配 —— exec 循环若不推进 lastIndex 就无限转。 */
  const r = await W.run('a*', 'g', 'aaa');
  assert.strictEqual(r.ok, true, r.err);
  assert.ok(r.elapsedMs < 3000, '空匹配导致慢/死循环：' + r.elapsedMs + 'ms');
});

ta('RW10 捕获组被带回（用户要看分组内容）', async () => {
  const r = await W.run('(\\w)(\\d)', 'g', 'a1b2');
  assert.strictEqual(r.ok, true, r.err);
  assert.deepStrictEqual(r.matches[0].groups, ['a', '1']);
});

ta('RW11 匹配数上限生效且标记 truncated', async () => {
  /* 锁的是：20 万字符的输入产生 5000+ 匹配时，全部回传会 OOM。 */
  const r = await W.run('a', 'g', 'a'.repeat(100), { max: 10 });
  assert.strictEqual(r.matches.length, 10);
  assert.strictEqual(r.truncated, true);
});

ta('RW12 大数据量不因 input 字段膨胀（只回传必要字段）', async () => {
  /* 锁的是：exec() 返回的 m.input 是整个输入文本。
   * 5000 个匹配 × 20 万字符 = 10 亿字符，postMessage 直接爆。 */
  const big = 'a'.repeat(200000);
  const r = await W.run('a', 'g', big, { max: 5 });
  const json = JSON.stringify(r.matches);
  assert.ok(json.length < 5000, '回传数据过大：' + json.length + ' 字符');
  assert.ok(!/input/.test(json), '匹配结果里带了 input 字段');
});

(async () => {
  for (const c of cases) {
    try { await c.fn(); console.log('PASS  ' + c.name); pass++; }
    catch (e) { console.log('FAIL  ' + c.name + '  -> ' + (e && e.message)); fail++; }
  }
  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
