'use strict';
/* 全仓代码健康扫描器的行为测试：复杂度口径、嵌套函数剪枝与棘轮比较。 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const scan = require('./lib/code-health-scan');

t('CHG-1 复杂度按 1+分支点计算，嵌套函数单独计', () => {
  const src = [
    'function outer(a) {',
    '  if (a) { return 1; }',
    '  const f = (x) => x ? 2 : 3;',
    '  for (const x of a) { if (x) return x; }',
    '  return f(a);',
    '}',
  ].join('\n');
  const fns = scan.functionComplexities(src, 'x.js');
  const outer = fns.find((f) => f.name === 'outer');
  const arrow = fns.find((f) => f.name === '(匿名@3)');
  assert.ok(outer && arrow);
  assert.strictEqual(outer.complexity, 4);
  assert.strictEqual(arrow.complexity, 2);
});

t('CHG-2 棘轮拦截新增超标文件与行数/复杂度退步，并报告改善', () => {
  const files = [
    { file: 'a.js', lines: 900, over: [{ name: 'f', line: 1, complexity: 20 }], max: 20 },
    { file: 'b.js', lines: 300, over: [], max: 10 },
  ];
  const base = {
    'a.js': { lines: 800, over: 0, max: 15 },
    'old.js': { lines: 1000, over: 1, max: 18 },
  };
  const r = scan.compare(files, base);
  assert.ok(r.failures.some((x) => x.includes('a.js') && x.includes('行数')));
  assert.ok(r.failures.some((x) => x.includes('a.js') && x.includes('复杂度')));
  assert.ok(r.slack.some((x) => x.includes('old.js')));
  const clean = scan.compare([{ file: 'b.js', lines: 300, over: [], max: 10 }], {});
  assert.deepStrictEqual(clean.failures, []);
  const fresh = scan.compare([{ file: 'new.js', lines: 801, over: [], max: 10 }], {});
  assert.ok(fresh.failures.some((x) => x.includes('new.js') && x.includes('不在基线')));
});

t('CHG-3 当前仓库扫描结果可复现且覆盖主目录', () => {
  const files = scan.scanAll();
  assert.ok(files.length > 100);
  assert.ok(files.some((f) => f.file === 'main.js'));
  assert.ok(files.some((f) => f.file === 'lib/ipc-schemas.js'));
  assert.ok(!files.some((f) => f.file.startsWith('scripts/')));
  assert.ok(files.some((f) => f.file === 'css/app.css'), 'CSS 也应纳入行数棘轮');
  assert.ok(files.some((f) => f.file === 'index.html'), 'HTML 也应纳入行数棘轮');
});

done();