'use strict';
/* CSV 导出防 Excel 公式注入回归：lib/csv-table.js 的 escapeCell/formatRows
 * 以及对两个 CSV 导出点（csv-json / 批量重命名预览）的收口检查。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { t, done } = require('./lib/harness');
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
  const textTools = fs.readFileSync(path.join(__dirname, '..', 'js', 'tools', 'text-tools.js'), 'utf8');
  const fileTools = fs.readFileSync(path.join(__dirname, '..', 'js', 'tools', 'file-tools.js'), 'utf8');
  assert.ok(/window\.CsvTable\.formatRows\(arr, sep\)/.test(textTools), 'csv-json 未走统一 formatRows');
  assert.ok(/window\.CsvTable\.formatRows\(rows, ','\)/.test(fileTools), '重命名预览导出未走统一 formatRows');
  assert.ok(/公式注入中和/.test(textTools) || /公式注入/.test(textTools), 'csv-json 未说明转义策略');
});

done();