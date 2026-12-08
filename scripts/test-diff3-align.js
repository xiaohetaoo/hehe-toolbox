'use strict';
/* lib/diff3-align.js 的行为测试。
 *
 * ============ 锁的是什么 ============
 * 三栏对比原来按行号对齐。只要一边插入或删除一行，后面所有行就整体错位：
 * 合并模式会**多出一行**或**丢掉最后一行**，而且不报错。这个测试用几份
 * 最小文本把"对齐之后该长什么样"钉住，不依赖 Electron。
 */
const assert = require('assert');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const D = require('../lib/diff3-align');
const L = (s) => String(s).split('\n');

t('D3A1 三份一样：全部 same，基准行号连续', () => {
  const r = D.align3(L('a\nb\nc'), L('a\nb\nc'), L('a\nb\nc'));
  /* 锁的是：完全相同的文本被标成差异（对齐算法把相等的行配错）。 */
  assert.deepStrictEqual(r.slots.map((s) => s.kind), ['same', 'same', 'same']);
  /* 锁的是：基准行号从 1 开始且连续（界面「行号」列）。 */
  assert.deepStrictEqual(r.slots.map((s) => s.baseNo), [1, 2, 3]);
  /* 锁的是：不需要退回按行号对齐。 */
  assert.strictEqual(r.approx, false);
});

t('D3A2 A 删掉中间一行、B 没动：只在那一行标「仅 A 改」，尾部不重复', () => {
  const r = D.align3(L('1\n2\n3'), L('1\n3'), L('1\n2\n3'));
  /* 锁的是：删除行被识别为「只 A 改了」（a 为空），而不是一路错位成冲突。 */
  assert.deepStrictEqual(r.slots.map((s) => s.kind), ['same', 'a', 'same']);
  /* 锁的是：删掉的那一槽 A 侧必须为空 —— 合并时选 A 就等于删除。 */
  assert.strictEqual(r.slots[1].a, null);
  /* 锁的是：最后一行仍然只有一槽（旧实现会多出一个「行数不一致」尾槽，
   * 合并时把 3 又补一遍，导出结果变成 1/3/3）。 */
  assert.strictEqual(r.slots.length, 3);
});

t('D3A3 A 插入一行、B 没动：插入槽标「仅 A 改」，最后一行不丢', () => {
  const r = D.align3(L('1\n2'), L('1\nX\n2'), L('1\n2'));
  /* 锁的是：插入行单独成槽（基准为空的 a 槽）。 */
  assert.deepStrictEqual(r.slots.map((s) => s.kind), ['same', 'a', 'same']);
  /* 锁的是：插入行落到了 A 侧（合并时选 A 才拿得到 X）。 */
  assert.strictEqual(r.slots[1].a, 'X');
  /* 锁的是：插入槽没有基准行号（界面显示「＋」而不是假行号）。 */
  assert.strictEqual(r.slots[1].baseNo, null);
});

t('D3A4 两边删同一行 → base-only；两边改成同一句 → 插入槽 both-same', () => {
  const del = D.align3(L('1\n2\n3'), L('1\n3'), L('1\n3'));
  /* 锁的是：两边都删的行被当成「两边都删了」，不是两条各自的删除。 */
  assert.deepStrictEqual(del.slots.map((s) => s.kind), ['same', 'base-only', 'same']);
  /* 【"改一行"在 LCS 里是"删旧行 + 插新行"两件事，这是标准表示法】
   * 两边都把 2 改成 A 时，对齐结果是：插入槽（两边内容相同）+ 基准行被两边删除。
   * 合并模式默认取插入槽的内容，所以导出仍是 1/A，不会重复也不会丢。 */
  const same = D.align3(L('1\n2'), L('1\nA'), L('1\nA'));
  /* 锁的是：两边改成一样时插入槽要标 both-same（不算冲突）。 */
  assert.deepStrictEqual(same.slots.map((s) => s.kind), ['same', 'base-only', 'both-same']);
  /* 锁的是：被替换的旧行两边都算删除，合并时不该再被补回来。 */
  assert.strictEqual(same.slots[1].base, '2');
});

t('D3A5 一边删、另一边改成别的内容 → 删除侧不判冲突，插入侧按"只 B 改"采信', () => {
  const r = D.align3(L('1\n2'), L('1'), L('1\nB'));
  /* 锁的是：A 只删除时，这一行是「两边都删了」（A 删、B 替换时也算删了旧行）。 */
  assert.strictEqual(r.slots[1].kind, 'base-only');
  /* 锁的是：B 的新行作为独立插入槽，标「只 B 改」—— 用户能看见它从哪来。 */
  assert.strictEqual(r.slots[2].kind, 'b');
  /* 锁的是：两边都改且不同仍然是冲突（真正的冲突不能自动决定）。 */
  const r2 = D.align3(L('1\n2'), L('1\nX'), L('1\nY'));
  assert.strictEqual(r2.slots[2].kind, 'both');
});

t('D3A6 行数过多时退回按行号对齐，并明确 approx=true', () => {
  const big = new Array(2100).fill('x');
  const r = D.align3(big, big.slice(), big.slice());
  /* 锁的是：超过 DP 上限时不能卡死（必须走近似分支）。 */
  assert.strictEqual(r.approx, true);
  /* 锁的是：近似分支仍要给出与输入等长的槽位，界面不能空表。 */
  assert.strictEqual(r.slots.length, 2100);
});

t('D3A7 kindOf 的空值组合', () => {
  /* 锁的是：基准有、两边都没有 → 两边都删了。 */
  assert.strictEqual(D.kindOf('x', null, null), 'base-only');
  /* 锁的是：基准没有、只有 B 有 → 只 B 插入了。 */
  assert.strictEqual(D.kindOf(null, null, 'y'), 'b');
  /* 锁的是：基准没有、两边插入同样内容 → 两边改成一样。 */
  assert.strictEqual(D.kindOf(null, 'z', 'z'), 'both-same');
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exitCode = fail ? 1 : 0;
