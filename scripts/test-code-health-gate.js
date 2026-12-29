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

t('CHG-3 主口径扫描覆盖 TS 源与手写资源，且不重复统计编译 JS', () => {
  const files = scan.scanAll();
  assert.ok(files.length > 100);
  assert.ok(files.some((f) => f.file === 'src-node/main.ts'));
  assert.ok(files.some((f) => f.file === 'src-node/lib/ipc-schemas.ts'));
  assert.ok(files.some((f) => f.file === 'src-renderer/app.ts'));
  assert.ok(!files.some((f) => f.file === 'main.js'), '编译产物 main.js 不应进入主口径');
  assert.ok(!files.some((f) => f.file === 'lib/ipc-schemas.js'), '编译产物 lib/*.js 不应进入主口径');
  assert.ok(!files.some((f) => f.file.startsWith('scripts/')));
  assert.ok(files.some((f) => f.file === 'css/app.css'), 'CSS 也应纳入行数棘轮');
  assert.ok(files.some((f) => f.file === 'index.html'), 'HTML 也应纳入行数棘轮');
});

t('CHG-5 TS 源支持复杂度解析，行数按有效代码行计', () => {
  const src = [
    '/* 块注释不算行 */',
    'interface Foo { a: number }',
    'function demo(a: number): number {',
    '  // 行注释不算行',
    '  if (a > 0) return a ? 1 : 2;',
    '  return 0;',
    '}',
  ].join('\n');
  const fns = scan.functionComplexities(src, 'demo.ts');
  const demo = fns.find((f) => f.name === 'demo');
  assert.ok(demo, '应能解析 TS 源里的函数复杂度');
  assert.strictEqual(demo.complexity, 3);
  assert.strictEqual(scan.effectiveLineCount(src, 'demo.ts'), 5);
});

t('CHG-6 运行时产物第二道门禁能抓超限与复杂度超标', () => {
  const runtime = scan.scanRuntime();
  assert.ok(runtime.some((f) => f.file === 'js/app.js'));
  assert.ok(runtime.some((f) => f.file === 'lib/settings-panel.js'));
  assert.ok(!runtime.some((f) => f.file.startsWith('src-')), '运行时门禁只扫编译 JS');
  assert.deepStrictEqual(scan.runtimeFailures(runtime), [], '当前运行时产物应通过第二道门禁');
  const bad = scan.runtimeFailures([
    { file: 'js/app.js', lines: 99999, over: [], max: 5, limit: 1900 },
    { file: 'js/tools/foo.js', lines: 10, over: [{ name: 'f', line: 1, complexity: 20 }], max: 20, limit: 1200 },
  ]);
  assert.ok(bad.some((x) => x.includes('js/app.js') && x.includes('超出运行时上限')));
  assert.ok(bad.some((x) => x.includes('js/tools/foo.js') && x.includes('复杂度')));
});

t('CHG-4 扫描忽略测试临时目录 .tmp-testrun-*', () => {
  const fs = require('fs');
  const path = require('path');
  const dir = fs.mkdtempSync(path.join(scan.ROOT, '.tmp-testrun-chg-'));
  const nested = path.join(dir, 'js', 'tools');
  fs.mkdirSync(nested, { recursive: true });
  fs.writeFileSync(path.join(nested, 'oom.js'), 'function f() {}\n'.repeat(900));
  try {
    const files = scan.listCodeFiles();
    const base = path.basename(dir);
    assert.ok(!files.some((f) => f.includes(base)), '临时目录内的源码不应被扫描');
    assert.strictEqual(files.filter((f) => f.endsWith('oom.js')).length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

done();