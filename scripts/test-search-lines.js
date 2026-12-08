'use strict';
/* lib/search-lines.js 的测试：把正则匹配偏移还原成「行号 + 行文本」。
 *
 * ============ 锁什么 ============
 * 内容搜索的正则跑在 worker 里后，回传的是文件内偏移，界面要的是行号与行内容。
 * 这段映射的错法都**不会抛异常**，只是"看起来对、实际差一点"：
 *   · 行号差一行（匹配落在 \n 上时最容易错）
 *   · 同一行命中十次就重复十行
 *   · CRLF 文件的行尾带一个不可见的 \r
 *   · 超长行把整篇日志灌进表格
 * 所以逐条钉住，并做一次与真实 RegexWorker 的联调（偏移来源必须是它）。
 */
const { createSuite, assert } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const { lineTextAt, hitsByLine } = require('../lib/search-lines');
const W = require('../lib/regex-worker');

t('SL1 行号从 1 开始，命中第 2 行就是 2', () => {
  const text = 'alpha\nbeta\ngamma';
  assert.deepStrictEqual(hitsByLine(text, [{ i: 6 }]), [{ line: 2, text: 'beta' }]);
  assert.deepStrictEqual(hitsByLine(text, [{ i: 0 }]), [{ line: 1, text: 'alpha' }]);
  assert.deepStrictEqual(hitsByLine(text, [{ i: 11 }]), [{ line: 3, text: 'gamma' }]);
});

t('SL2 匹配落在 \\n 上时属于上一行（差一行就靠这条）', () => {
  /* 锁的是：偏移 5 是 'alpha' 后面那个换行符。它视觉上属于第 1 行，
   * 若按"含本偏移"数换行会得到第 2 行 —— 用户点开的行号就永远差一。 */
  const text = 'alpha\nbeta';
  assert.deepStrictEqual(hitsByLine(text, [{ i: 5 }]), [{ line: 1, text: 'alpha' }]);
});

t('SL3 同一行多次命中只报一条', () => {
  /* 锁的是：一行里出现三个关键词就在列表里重复三行，
   * 用户会以为有三个不同位置。 */
  const text = 'x foo x foo x foo\nnext';
  const hits = hitsByLine(text, [{ i: 2 }, { i: 8 }, { i: 14 }]);
  assert.strictEqual(hits.length, 1, '同一行被报了 ' + hits.length + ' 条');
  assert.strictEqual(hits[0].line, 1);
});

t('SL4 CRLF 的行文本不带 \\r', () => {
  const text = 'one\r\ntwo\r\n';
  const hits = hitsByLine(text, [{ i: 5 }]);
  assert.strictEqual(hits[0].line, 2);
  assert.strictEqual(hits[0].text, 'two', '行尾残留 \\r：' + JSON.stringify(hits[0].text));
});

t('SL5 超长行截断并加省略号，默认 300', () => {
  const long = 'a'.repeat(1000);
  assert.strictEqual(lineTextAt(long, 0).length, 301);
  assert.ok(lineTextAt(long, 0).endsWith('…'));
  /* 短行原样返回，不加省略号 */
  assert.strictEqual(lineTextAt('short', 0), 'short');
  /* maxLen 可覆盖 */
  assert.strictEqual(lineTextAt(long, 0, 10), 'a'.repeat(10) + '…');
});

t('SL6 空输入 / 非法 matches 返回空数组，不抛', () => {
  assert.deepStrictEqual(hitsByLine('', []), []);
  assert.deepStrictEqual(hitsByLine('abc', null), []);
  assert.deepStrictEqual(hitsByLine(null, [{ i: 0 }]), []);
  assert.deepStrictEqual(hitsByLine('abc', [{ i: 'x' }, { i: NaN }, { i: -1 }]), []);
});

t('SL7 乱序偏移不会死循环，也不会给出错误行号', () => {
  /* 锁的是：while 的推进依赖 pos 单调前进。若偏移回退且仍被接受，
   * pos 停在原地 → while 永不退出 → 整个搜索卡死（比 ReDoS 还隐蔽）。 */
  const text = 'a\nb\nc\nd';
  const hits = hitsByLine(text, [{ i: 6 }, { i: 0 }]);
  assert.deepStrictEqual(hits, [{ line: 4, text: 'd' }]);
});

t('SL8 偏移超出文本长度被跳过', () => {
  assert.deepStrictEqual(hitsByLine('abc', [{ i: 99 }]), []);
});

t('SL9 与真实 RegexWorker 联调：偏移来源一致', async () => {
  /* 锁的是：两边的「偏移」定义必须都是**字符索引**。
   * 若哪边改成字节偏移，中文文本的行号会整片错位 —— 而单测里若只用
   * ASCII 就永远发现不了，所以这里刻意用中文。 */
  const text = '标题行\n第二行 关键词\n第三行';
  const r = await W.run('关键词', 'g', text);
  assert.strictEqual(r.ok, true, r.err);
  const hits = hitsByLine(text, r.matches);
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].line, 2);
  assert.ok(hits[0].text.includes('第二行'));
});

done();
