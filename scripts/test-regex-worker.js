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

t('RW3b 转义量词 / 字符类里的量词不算嵌套量词（2026-12-10）', () => {
  /* 锁的是：批量重命名页拿到任何一条警告就硬拦截（那里是同步 replace，
   * 没有 Worker 兜底），误报等于「用户写了个完全正常的正则却不能执行」。
   *   (\+)+    —— \+ 是字面量加号，不产生回溯
   *   ([+*])+  —— 字符类里的 + * 只是字面量
   *   (\[)+    —— 同理 */
  for (const p of ['(\\+)+', '(\\*)*', '([+*])+', '(\\[)+']) {
    assert.deepStrictEqual(W.audit(p), [], p + ' 被误报成嵌套量词');
  }
});

t('RW3c 分支只在「互为前缀」时才算重叠（2026-12-10）', () => {
  /* 锁的是：只比首字符 —— (jpg|jpeg)+ / (\.jpg|\.png)+ 的两条分支在第一个
   * 分歧字符处就确定走哪条，每次迭代只有一种切法，不存在指数膨胀，
   * 却被旧实现冤枉成「重叠分支」。
   * (a|ab)+ 才是真重叠：'a' 是 'ab' 的前缀，同一段输入有多种切法。 */
  for (const p of ['(jpg|jpeg)+', '(\\.jpg|\\.png)+', '(\\d{2}|\\d{4})+', '(ab|cd)+']) {
    assert.deepStrictEqual(W.audit(p), [], p + ' 被误报成重叠分支');
  }
  for (const p of ['(a|ab)+', '(a|a)*', '(foo|foobar)+']) {
    assert.ok(W.audit(p).some((x) => x.kind === 'overlapping-alternation'),
      p + ' 是真重叠却没报警');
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

ta('RW13 没有 g 标志的正则不会死循环（只返回第一个匹配）', async () => {
  /* 锁的是：exec() 对非 global 正则忽略 lastIndex —— `x*` 对 'abc' 首次就是
   * 空匹配，`lastIndex++` 完全无效，while 变成死循环，最后被 3 秒超时误判成
   * 「灾难性回溯」（实测 1.2s 超时、0 条匹配）。非 g 语义本来就只有一个匹配。 */
  const t0 = Date.now();
  const r = await W.run('x*', '', 'abc', { timeoutMs: 1500 });
  const ms = Date.now() - t0;
  assert.strictEqual(r.timeout, false, '非 g 正则被误判成灾难性回溯');
  assert.ok(ms < 1000, '非 g 正则仍慢：' + ms + 'ms');
  assert.ok(r.matches.length <= 1, '非 g 正则返回了多个匹配：' + r.matches.length);
});

ta('RW14 带 g 时同一文件的每处命中都能被还原成行', async () => {
  /* 锁的是：内容搜索若传非 g 标志，worker 只会回传同一偏移重复多次，
   * hitsByLine 按行去重后就只剩第一行 —— 一个日志文件里 20 行 error
   * 只显示 1 行。这条盯住「调用方必须带 g」的可观测后果。 */
  const text = 'error a\nerror b\nerror c';
  const r = await W.run('error', 'g', text, { max: 50 });
  assert.strictEqual(r.matches.length, 3, '带 g 应拿到 3 处，实际 ' + r.matches.length);
  const lines = require('../lib/search-lines').hitsByLine(text, r.matches, 300);
  assert.strictEqual(lines.length, 3, 'hitsByLine 应给出 3 行，实际 ' + lines.length);
});

ta('RW15 runMany：一批文本只起一个 worker，结果与入参同序', async () => {
  /* 锁的是：全局内容搜索按文件逐个 run()，实测每次 24ms 里 23ms 是
   * worker 启动/销毁 —— 5000 个文件凭空多等两分钟。批量接口必须保证
   * （1）结果顺序与入参一致（错位会把命中挂到别的文件上）；
   * （2）每个文件的匹配仍是自己的（不能串味）；
   * （3）空批次/无匹配不报错。 */
  const texts = ['alpha one\nalpha two', 'no hit here', 'alpha three'];
  const r = await W.runMany('alpha', 'g', texts, { max: 50 });
  assert.strictEqual(r.timedOutAt, null, '正常批次不该判超时');
  assert.strictEqual(r.results.length, 3, '结果条数应与入参一致');
  assert.strictEqual(r.results[0].matches.length, 2, '第 1 个文件应 2 处，实际 ' + r.results[0].matches.length);
  assert.strictEqual(r.results[1].matches.length, 0, '第 2 个文件不该有命中');
  assert.strictEqual(r.results[2].matches.length, 1, '第 3 个文件应 1 处，实际 ' + r.results[2].matches.length);
  /* 偏移必须落在本文本内，串味会让行号指到别人家的内容 */
  assert.ok(r.results[2].matches[0].i < texts[2].length, '偏移不属于本文本');
});

ta('RW16 runMany：首个超时即中止，timedOutAt 指出是哪一条', async () => {
  /* 锁的是：一批里某条灾难性回溯后还继续跑后面的 —— 每条各等满 3 秒，
   * 用户看到的是进度一直在动、命中一直 0。必须立刻中止并指明位置。 */
  const bad = 'a'.repeat(40) + '!';
  const r = await W.runMany('(a+)+$', 'g', ['ok text', bad, 'after'], { timeoutMs: 800 });
  assert.strictEqual(r.timedOutAt, 1, '超时位置不对：' + r.timedOutAt);
  assert.strictEqual(r.results[0].ok, true, '超时之前的正常结果被丢掉了');
  assert.strictEqual(r.results[2], null, '超时之后不该继续执行');
});

ta('RW17 replaceMany：支持捕获组替换且结果与入参同序', async () => {
  const r = await W.replaceMany('(\\d+)-(\\d+)', 'g', ['12-34', '5-6'], '$2:$1');
  assert.strictEqual(r.timedOutAt, null, '正常替换不该超时');
  assert.strictEqual(r.results.length, 2, '结果条数应与入参一致');
  assert.strictEqual(r.results[0].text, '34:12', '捕获组替换结果不对：' + JSON.stringify(r.results[0]));
  assert.strictEqual(r.results[1].text, '6:5', '第二条替换结果不对：' + JSON.stringify(r.results[1]));
});

ta('RW18 replaceMany：首个超时即中止，timedOutAt 指出位置且后续不再跑', async () => {
  const bad = 'a'.repeat(40) + '!';
  const t0 = Date.now();
  const r = await W.replaceMany('(a+)+$', 'g', ['ok-1', bad, 'after'], 'x', { timeoutMs: 600 });
  const ms = Date.now() - t0;
  assert.ok(ms < 3000, '超时中止太慢：' + ms + 'ms');
  assert.strictEqual(r.timedOutAt, 1, '超时位置不对：' + r.timedOutAt);
  assert.strictEqual(r.results[0].ok, true, '超时前的正常结果被丢了');
  assert.strictEqual(r.results[0].text, 'ok-1', '正常结果被篡改');
  assert.strictEqual(r.results[1].timeout, true, '超时项没标记 timeout');
  assert.ok(/灾难性回溯/.test(r.results[1].err || ''), '超时说明没点出灾难性回溯');
  assert.strictEqual(r.results[2], null, '超时后仍继续执行');
});

ta('RW19 replace：语义同 String.replace（非 g 只换第一处）且非法正则不抛错', async () => {
  const one = await W.replace('a+', 'g', 'baaaac', 'X');
  assert.strictEqual(one.ok, true, '正常替换失败：' + one.err);
  assert.strictEqual(one.text, 'bXc', '非 g 替换应只换第一处：' + one.text);
  const inv = await W.replace('[', 'g', 'abc', 'X');
  assert.strictEqual(inv.ok, false, '非法正则应返回 ok=false');
  assert.ok(inv.err && /Invalid regular expression/i.test(inv.err), '非法正则缺少可读错误：' + inv.err);
});

/* ---------- 浏览器后端与无 Worker 降级分支 ---------- */

async function withGlobals(patch, fn) {
  const saved = new Map();
  for (const k of Object.keys(patch)) {
    saved.set(k, { exists: Object.prototype.hasOwnProperty.call(globalThis, k), value: globalThis[k] });
    globalThis[k] = patch[k];
  }
  try { return await fn(); }
  finally {
    for (const [k, old] of saved) {
      if (old.exists) globalThis[k] = old.value;
      else delete globalThis[k];
    }
  }
}

ta('RW20 浏览器无 Blob 降级：run 同步回退、截断/空匹配/非法正则与后向引用告警', async () => {
  await withGlobals({ Worker: function FakeWorker() {}, Blob: undefined, URL }, async () => {
    const r = await W.run('b', 'g', 'abcb', { max: 10 });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.noWorker, true);
    assert.strictEqual(r.matches.length, 2);
    assert.strictEqual(r.matches[1].i, 3);
    const trunc = await W.run('a', 'g', 'banana', { max: 2 });
    assert.strictEqual(trunc.ok, true);
    assert.strictEqual(trunc.truncated, true);
    assert.strictEqual(trunc.matches.length, 2);
    const one = await W.run('an', '', 'banana');
    assert.strictEqual(one.matches.length, 1, '非 g 正则只应返回第一个匹配');
    const empty = await W.run('(a)?', '', '');
    assert.strictEqual(empty.ok, true);
    assert.deepStrictEqual(empty.matches, []);
    const gEmpty = await W.run('a*', 'g', 'b', { max: 5 });
    assert.strictEqual(gEmpty.ok, true);
    assert.strictEqual(gEmpty.matches.length, 0, '带 g 的空匹配应跳过以避免死循环');
    const bad = await W.run('[', 'g', 'x');
    assert.strictEqual(bad.ok, false);
    assert.ok(/Invalid regular expression/i.test(bad.err));
    const warns = W.audit('(a)\\1+');
    assert.ok(warns.some((w) => w.kind === 'backreference-quantifier'), '后向引用配量词未告警');
  });
});

ta('RW21 浏览器无 Blob 降级：replaceMany 同步回退、非法正则与空列表', async () => {
  await withGlobals({ Worker: function FakeWorker() {}, Blob: undefined, URL }, async () => {
    const r = await W.replaceMany('a', 'g', ['a1', 'a2'], 'X');
    assert.strictEqual(r.noWorker, true);
    assert.strictEqual(r.timedOutAt, null);
    assert.deepStrictEqual(r.results.map((x) => x.text), ['X1', 'X2']);
    const bad = await W.replaceMany('[', 'g', ['x'], 'X');
    assert.ok(bad.err && /Invalid regular expression/i.test(bad.err));
    assert.strictEqual(bad.noWorker, true);
    const empty = await W.replaceMany('a', 'g', [], 'X');
    assert.deepStrictEqual(empty.results, []);
    const notArray = await W.replaceMany('a', 'g', null, 'X');
    assert.deepStrictEqual(notArray.results, []);
  });
});

ta('RW22 浏览器 Worker 后端：run 成功/onerror/超时/构造抛错', async () => {
  const instances = [];
  function FakeWorker() { this.terminated = false; instances.push(this); }
  FakeWorker.prototype.postMessage = function (msg) { this.lastMsg = msg; };
  FakeWorker.prototype.terminate = function () { this.terminated = true; };
  const savedUrl = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  await withGlobals({
    Worker: FakeWorker,
    Blob: function FakeBlob(parts) { this.parts = parts; },
    URL: Object.assign(URL, { createObjectURL: () => 'blob:fake', revokeObjectURL: () => {} }),
  }, async () => {
    const p1 = W.run('a', 'g', 'banana');
    assert.strictEqual(instances.length, 1);
    const w1 = instances.pop();
    assert.deepStrictEqual(w1.lastMsg, { pattern: 'a', flags: 'g', text: 'banana', max: W.MAX_MATCHES });
    w1.onmessage({ data: { ok: true, matches: [{ i: 1, s: 'a', groups: [] }], truncated: false, err: null } });
    const r1 = await p1;
    assert.strictEqual(r1.ok, true);
    assert.strictEqual(r1.matches.length, 1);
    assert.strictEqual(w1.terminated, true);

    const p2 = W.run('a', 'g', 'x');
    const w2 = instances.pop();
    w2.onerror({ message: 'worker boom' });
    const r2 = await p2;
    assert.strictEqual(r2.ok, false);
    assert.ok(r2.err.includes('worker boom'));

    const p3 = W.run('a', 'g', 'x', { timeoutMs: 15 });
    const r3 = await p3;
    assert.strictEqual(r3.timeout, true);
    assert.ok(r3.err.includes('已中止'));
    assert.ok(r3.err.includes('15ms'));

    const savedW = globalThis.Worker;
    globalThis.Worker = function BadWorker() { throw new Error('ctor fail'); };
    const r4 = await W.run('a', 'g', 'x');
    globalThis.Worker = savedW;
    assert.strictEqual(r4.ok, false);
    assert.ok(r4.err.includes('ctor fail'));
  });
  if (savedUrl.create === undefined) delete URL.createObjectURL; else URL.createObjectURL = savedUrl.create;
  if (savedUrl.revoke === undefined) delete URL.revokeObjectURL; else URL.revokeObjectURL = savedUrl.revoke;
});

ta('RW23 浏览器 Worker 后端：replaceMany 成功/onerror/超时/构造抛错', async () => {
  const instances = [];
  function FakeWorker() { this.terminated = false; instances.push(this); }
  FakeWorker.prototype.postMessage = function (msg) { this.lastMsg = msg; };
  FakeWorker.prototype.terminate = function () { this.terminated = true; };
  const savedUrl = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  await withGlobals({
    Worker: FakeWorker,
    Blob: function FakeBlob(parts) { this.parts = parts; },
    URL: Object.assign(URL, { createObjectURL: () => 'blob:fake2', revokeObjectURL: () => {} }),
  }, async () => {
    const p = W.replaceMany('a', 'g', ['ba', 'ca'], 'X');
    assert.strictEqual(instances.length, 1);
    const w = instances[0];
    assert.strictEqual(w.lastMsg.id, 0);
    assert.strictEqual(w.lastMsg.text, 'ba');
    w.onmessage({ data: { id: 0, ok: true, text: 'bX', err: null } });
    assert.strictEqual(w.lastMsg.id, 1);
    w.onmessage({ data: { id: 1, ok: true, text: 'cX', err: null } });
    const r = await p;
    assert.deepStrictEqual(r.results.map((x) => x.text), ['bX', 'cX']);
    assert.strictEqual(r.timedOutAt, null);
    assert.strictEqual(w.terminated, true);

    const pe = W.replaceMany('a', 'g', ['ba'], 'X');
    const we = instances[instances.length - 1];
    we.onerror({ message: 'replace worker boom' });
    const re = await pe;
    assert.ok(re.err.includes('replace worker boom'));

    const pt = W.replaceMany('a', 'g', ['ba'], 'X', { timeoutMs: 15 });
    const rt = await pt;
    assert.strictEqual(rt.timedOutAt, 0);
    assert.strictEqual(rt.results[0].timeout, true);

    const savedW = globalThis.Worker;
    globalThis.Worker = function BadWorker() { throw new Error('replace ctor'); };
    const rc = await W.replaceMany('a', 'g', ['ba'], 'X');
    globalThis.Worker = savedW;
    assert.ok(rc.err.includes('replace ctor'));

    /* onerror 无 message 时使用默认文案 */
    const pd = W.replaceMany('a', 'g', ['ba'], 'X');
    const wd = instances[instances.length - 1];
    wd.onerror({});
    const rd = await pd;
    assert.ok(rd.err.includes('Worker 出错'));
  });
  if (savedUrl.create === undefined) delete URL.createObjectURL; else URL.createObjectURL = savedUrl.create;
  if (savedUrl.revoke === undefined) delete URL.revokeObjectURL; else URL.revokeObjectURL = savedUrl.revoke;
});

(async () => {
  for (const c of cases) {
    try { await c.fn(); console.log('PASS  ' + c.name); pass++; }
    catch (e) { console.log('FAIL  ' + c.name + '  -> ' + (e && e.message)); fail++; }
  }
  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
