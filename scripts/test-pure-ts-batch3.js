'use strict';
/* 第三批 TS 纯逻辑模块行为回归：convert-pure / text-codec-pure / text-tools-pure。 */
const assert = require('assert');
const { t, done } = require('./lib/harness');

const C = require('../lib/convert-pure');
const TC = require('../lib/text-codec-pure');
const TT = require('../lib/text-tools-pure');
const SE = require('../lib/settings-extra-pure');

t('B3-01 进制转换：十进制/十六进制/二进制与非法输入', () => {
  assert.strictEqual(C.radixValueOf('ff', 16), 255n);
  assert.strictEqual(C.radixValueOf('-10', 2), -2n);
  assert.throws(() => C.radixValueOf('zz', 10), /包含非法字符/);
  assert.throws(() => C.radixValueOf('2', 2, '二进制只允许 0 和 1'), /二进制只允许/);
  assert.deepStrictEqual(C.radixValues('255', 10), { dec: '255', bin: '11111111', oct: '377', hex: 'FF' });
});

t('B3-02 时间戳解析与单位换算：秒/毫秒、温度、长度', () => {
  assert.strictEqual(C.parseTimestampInput('', 's'), null);
  assert.strictEqual(C.parseTimestampInput('abc', 's'), null);
  assert.strictEqual(C.parseTimestampInput('1700000000', 's'), 1700000000000);
  assert.strictEqual(C.parseTimestampInput('1700000000000', 'ms'), 1700000000000);
  assert.strictEqual(C.dateInputToTimestamp('', false, 's'), '');
  assert.strictEqual(C.dateInputToTimestamp('2024-01-02T03:04:05', true, 's'), String(Date.UTC(2024, 0, 2, 3, 4, 5) / 1000));
  assert.ok(Math.abs(C.tempConvert(100, '°C', '°F') - 212) < 1e-9);
  assert.ok(Math.abs(C.tempConvert(32, '°F', '°C')) < 1e-9);
  assert.ok(Math.abs(C.convertUnit('length', 1, '米', '厘米') - 100) < 1e-9);
  assert.strictEqual(C.convertUnit('length', 1, '不存在的单位', '米'), null);
  const ts = C.resolveTimestamp(1700000000000, 1700000005000);
  assert.ok(ts && ts.diffSec === 5 && /UTC\+/.test(ts.tzText));
  assert.strictEqual(C.resolveTimestamp(NaN, 0), null);
});

t('B3-03 计算器历史清洗与数值格式化', () => {
  assert.deepStrictEqual(C.sanitizeCalcHistory([{ expr: '1+1', val: '2' }, { expr: '1+1', val: '2' }, { expr: '', val: '3' }, { expr: '2+2', val: '4' }, null]), [
    { expr: '1+1', val: '2' },
    { expr: '2+2', val: '4' },
  ]);
  assert.deepStrictEqual(C.sanitizeCalcHistory('bad'), []);
  assert.strictEqual(C.formatCalcValue(0.1 + 0.2), '0.3');
  assert.strictEqual(C.formatCalcValue(Infinity), '∞');
  assert.strictEqual(C.formatCalcValue(-Infinity), '-∞');
});

t('B3-04 文本编码：Base64 / URL / Unicode / HTML / Hex', () => {
  const enc = TC.encodeBase64Text('你好 hehe');
  assert.strictEqual(TC.decodeBase64ToText(enc), '你好 hehe');
  assert.strictEqual(TC.encodeBase64Text(''), '');
  assert.throws(() => TC.decodeBase64ToText('%%%'), /Base64|base64|Invalid|无效/i);
  assert.strictEqual(TC.decodeUrlText(TC.encodeUrlText('a b&c=中文')), 'a b&c=中文');
  assert.strictEqual(TC.escapeUnicodeChar('中'), '\\u4e2d');
  assert.strictEqual(TC.decodeUnicode('\\u4e2d\\u6587'), '中文');
  assert.strictEqual(TC.escapeHtml('<a href="x">&</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
  assert.deepStrictEqual(Array.from(TC.parseHexBytes('48 65 6c 6C 6f')), [72, 101, 108, 108, 111]);
  assert.throws(() => TC.parseHexBytes('zz'), /无效的十六进制输入/);
  assert.strictEqual(TC.hexDecodeToText('e4bda0e5a5bd'), '你好');
  assert.strictEqual(TC.encodeHexText('Hi', ' ', false), '48 69');
});

t('B3-05 文本批量处理与统计', () => {
  assert.deepStrictEqual(TT.applyLineOp('trim', [' a ', 'b']), ['a', 'b']);
  assert.deepStrictEqual(TT.applyLineOp('noblank', ['a', ' ', 'b']), ['a', 'b']);
  assert.deepStrictEqual(TT.applyLineOp('dedup', ['a', 'b', 'a']), ['a', 'b']);
  assert.deepStrictEqual(TT.applyLineOp('reverse', ['a', 'b']), ['b', 'a']);
  assert.deepStrictEqual(TT.applyLineOp('num', ['a', 'b']), ['1. a', '2. b']);
  assert.deepStrictEqual(TT.applyLineOp('length', ['ccc', 'a', 'bb']), ['a', 'bb', 'ccc']);
  assert.deepStrictEqual(TT.addAffix(['a', 'b'], '<', '>'), ['<a>', '<b>']);
  assert.strictEqual(TT.decodeJoinText('a\\nb\\tc'), 'a\nb\tc');
  assert.deepStrictEqual(TT.joinLines(['a', 'b'], ','), ['a,b']);
  assert.strictEqual(TT.decodeSplitSep('\\t'), '\t');
  assert.deepStrictEqual(TT.splitLinesBySep(['a,b', 'c'], ','), ['a', 'b', 'c']);
  const st = TT.countTextStats('hello world\n你好世界 123');
  assert.strictEqual(st.chars, 20);
  assert.strictEqual(st.lines, 2);
  assert.strictEqual(st.cn, 4);
  assert.strictEqual(st.en, 2);
  assert.strictEqual(st.nums, 1);
  assert.ok(st.top.length >= 3);
});

t('B3-06 大小写与命名风格转换', () => {
  assert.strictEqual(TT.applyCaseOp('upper', 'ab'), 'AB');
  assert.strictEqual(TT.applyCaseOp('lower', 'AB'), 'ab');
  assert.strictEqual(TT.applyCaseOp('sentence', 'hello. world'), 'Hello. World');
  assert.strictEqual(TT.applyCaseOp('title', "don't stop me"), "Don't Stop Me");
  assert.strictEqual(TT.applyCaseOp('camel', 'hello world'), 'helloWorld');
  assert.strictEqual(TT.applyCaseOp('pascal', 'hello world'), 'HelloWorld');
  assert.strictEqual(TT.applyCaseOp('snake', 'helloWorld foo'), 'hello_world_foo');
  assert.strictEqual(TT.applyCaseOp('kebab', 'helloWorld foo'), 'hello-world-foo');
  assert.strictEqual(TT.applyCaseOp('invert', 'AbC'), 'aBc');
});

t('B3-07 设置扩展纯逻辑：导出文件名、错误文案映射与剪贴板图片收集', () => {
  assert.match(SE.exportConfigFileName(new Date(2026, 11, 28)), /^hehe-config-2026-12-28\.json$/);
  assert.strictEqual(SE.migrationErrorText((k) => k, 'BAD_FORMAT'), 'migrate.errFormat');
  assert.strictEqual(SE.migrationErrorText((k) => k, 'UNKNOWN'), 'migrate.errGeneric');
  assert.deepStrictEqual(SE.collectClipImages([{ type: 'image', file: 'a.png' }, { type: 'text', file: 'b' }, null]), ['a.png']);
  assert.deepStrictEqual(SE.collectClipImages(null), []);
});

done();