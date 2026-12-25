'use strict';
/* CSV 导出防 Excel 公式注入回归：lib/csv-table.js 的 escapeCell/formatRows
 * 以及对两个 CSV 导出点（csv-json / 批量重命名预览）的收口检查。 */
const assert = require('assert');
const { t, done, readSrc: readProject } = require('./lib/harness');
const C = require('../lib/csv-table');

t('危险前缀单元格加单引号中和（= + - @ / 前导空白 / Tab / CR）', () => {
  assert.strictEqual(C.escapeCell('=1+1', ','), "'=1+1");
  assert.strictEqual(C.escapeCell('+SUM(A1)', ','), "'+SUM(A1)");
  assert.strictEqual(C.escapeCell('-2+3', ','), "'-2+3");
  assert.strictEqual(C.escapeCell('@cmd', ','), "'@cmd");
  assert.strictEqual(C.escapeCell(' =1+1', ','), "' =1+1");
  assert.strictEqual(C.escapeCell('\t=1', ','), "'\t=1");
  assert.strictEqual(C.neutralizeFormula('\r=1'), "'\r=1");
  assert.strictEqual(C.escapeCell('正常文本', ','), '正常文本');
  assert.strictEqual(C.escapeCell('123', ','), '123');
  assert.strictEqual(C.escapeCell(null, ','), '');
});

t('公式中和后仍按 RFC4180 处理逗号/引号/换行', () => {
  assert.strictEqual(C.escapeCell('=HYPERLINK("http://x","y")', ','),
    '"\'=HYPERLINK(""http://x"",""y"")"');
  assert.strictEqual(C.escapeCell('=1,2', ','), '"\'=1,2"');
  assert.strictEqual(C.escapeCell('a"b', ','), '"a""b"');
  assert.strictEqual(C.escapeCell('a\nb', ','), '"a\nb"');
  assert.strictEqual(C.escapeCell('=1,2', ',', { formulaGuard: false }), '"=1,2"');
});

t('formatRows 支持自定义分隔符并统一中和公式', () => {
  const rows = [['name', 'note'], ['Alice', '=cmd|calc'], ['Bob', 'ok']];
  assert.strictEqual(C.formatRows(rows, ','), "name,note\nAlice,'=cmd|calc\nBob,ok");
  assert.strictEqual(C.formatRows([['a', '=1']], '\t'), "a\t'=1");
  assert.strictEqual(C.formatRows([], ','), '');
});

t('两个 CSV 导出点都使用 lib/csv-table.js 的 formatRows', () => {
  const textTools = readProject('js/tools/text-tools.js', { raw: true });
  const fileTools = readProject('js/tools/file-tools.js', { raw: true });
  /* 锁的是：两处导出必须走同一个 formatRows，防止绕过公式注入中和。
   * 只能用源码断言：导出点散落在两个工具页闭包里，行为测试需要完整 DOM/IPC。 */
  assert.ok(/window\.CsvTable\.formatRows\(arr, sep\)/.test(textTools), 'csv-json 未走统一 formatRows');
  assert.ok(/window\.CsvTable\.formatRows\(rows, ','\)/.test(fileTools), '重命名预览导出未走统一 formatRows');
  /* 锁的是：csv-json 必须保留公式注入说明，防止后续重构删掉提示与策略注释。
   * 只能用源码断言：说明文字是静态注释，行为测试观察不到。 */
  assert.ok(/公式注入中和/.test(textTools) || /公式注入/.test(textTools), 'csv-json 未说明转义策略');
});

t('CSV 工具对非数组/空表头/坏行输入的健壮归一', () => {
  assert.deepStrictEqual(C.headerKeys(null), { keys: [], renamed: [] });
  assert.deepStrictEqual(C.headerKeys([null, '', 'a', 'a']).keys, ['列1', '列2', 'a', 'a(2)']);
  assert.deepStrictEqual(C.rowsToObjects(null), []);
  assert.deepStrictEqual(C.rowsToObjects([['a'], 'bad-row']), [{ a: '' }]);
  assert.deepStrictEqual(C.rowsToObjectsDetailed(null), { rows: [], renamed: [] });
  assert.deepStrictEqual(C.rowsToObjectsDetailed(['h', 'bad-row']), { rows: [{}], renamed: [] });
  assert.strictEqual(C.formatRows(null), '');
  assert.strictEqual(C.formatRows([null, ['a', 'b']]), '\na,b');
  assert.strictEqual(C.escapeCell('x', ''), 'x');
});
done();