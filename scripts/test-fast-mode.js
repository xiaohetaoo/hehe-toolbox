'use strict';
/* test:fast 的守卫。
 *
 * ============ 锁的是什么 ============
 * --fast 的价值是「改一行代码后十几秒看到结论」，但它有两个退化风险：
 *   ① 筛选逻辑写错 → 把慢测试也放进来 → 变慢，人就不用了
 *   ② 筛选过于严格 → 该跑的没跑 → 红灯漏过
 * 这里锁住「筛选确实生效」和「确实比全量快」，不锁具体数字（机器不同）。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const listFast = () => {
  const out = execFileSync(process.execPath, ['scripts/run-tests.js', '--list', '--fast'],
    { encoding: 'utf8', cwd: ROOT, timeout: 120000 });
  return out.split(/\r?\n/).filter((l) => /^\s+\S+\.js\s*$/.test(l)).map((l) => l.trim());
};

const listUnit = () => {
  const out = execFileSync(process.execPath, ['scripts/run-tests.js', '--list', '--unit'],
    { encoding: 'utf8', cwd: ROOT, timeout: 120000 });
  return out.split(/\r?\n/).filter((l) => /^\s+\S+\.js\s*$/.test(l)).map((l) => l.trim());
};

const fast = listFast();
const unit = listUnit();

t('F1 --fast 筛出了脚本（不是空列表）', () => {
  /* 锁的是：筛选逻辑写崩 → 一个都不跑 → 命令行"通过"但其实什么都没测。 */
  assert.ok(fast.length > 50, 'fast 只筛出 ' + fast.length + ' 个，太少');
});

t('F2 --fast 是 unit 的真子集（不会跑到需要 Electron 的）', () => {
  /* 锁的是：筛选把 ui 组的脚本也放进来了 —— 那就不"快"了。 */
  const unitSet = new Set(unit);
  const notInUnit = fast.filter((f) => !unitSet.has(f));
  assert.deepStrictEqual(notInUnit, [], '这些不在 unit 组里：' + notInUnit.join(', '));
});

t('F3 --fast 确实比 unit 少（筛选生效）', () => {
  /* 锁的是：if 条件写反 → fast == unit → 白加了功能。 */
  assert.ok(fast.length < unit.length,
    'fast(' + fast.length + ') 应少于 unit(' + unit.length + ')');
});

t('F4 已知的慢测试被排除在 fast 之外', () => {
  /* 锁的是：SLOW 白名单里的脚本又进 fast 了 —— 每次跑都要多等几十秒。 */
  const SLOW = [
    'test-ci-env.js',              // 会把每个 UI 测试再跑一遍
    'test-runtime-patrol-guard.js', // 逐条做 lint 探针
    'test-features-map.js',        // 遍历全部脚本
  ];
  const leaked = SLOW.filter((s) => fast.includes(s));
  assert.deepStrictEqual(leaked, [], '这些慢测试漏进 fast 了：' + leaked.join(', '));
});

t('F5 package.json 里有 test:fast 脚本', () => {
  /* 锁的是：run-tests 支持 --fast 但没接到 npm 上 —— 没人会记得敲那一长串。 */
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.scripts['test:fast'], 'package.json 缺 test:fast');
  assert.ok(/--fast/.test(pkg.scripts['test:fast']), 'test:fast 没有传 --fast');
});

t('F6 run-tests.js 的 SLOW 白名单不是空的', () => {
  /* 锁的是：白名单被清空 → 所有慢测试都进 fast。
   * 只能源码断言：白名单是脚本内的常量，没有导出。 */
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'run-tests.js'), 'utf8');
  assert.ok(/const SLOW = new Set\(\[/.test(src), '找不到 SLOW 白名单');
  const m = /const SLOW = new Set\(\[([\s\S]*?)\]\)/.exec(src);
  const items = m[1].split(/\r?\n/).filter((l) => /\.js/.test(l));
  assert.ok(items.length >= 5, 'SLOW 里只有 ' + items.length + ' 项，太少');
});

t('F7 源码里写了「fast 不是验收标准」', () => {
  /* 锁的是：有人把 --fast 当发版门禁 —— 它排除了 UI 测试与慢测试，
   * 那些正是"拆分后功能还能不能用"的验证。删掉这句说明就会有人误用。
   * 只能源码断言：这是文档约定，不是可执行行为。 */
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'run-tests.js'), 'utf8');
  /* 锁的是：这句「fast 不是验收标准」的说明被删掉 —— 之后会有人把 --fast
   * 当发版门禁，而它排除了 UI 测试与慢测试，那些恰恰是「拆分后功能还能不能用」
   * 的验证。只能源码断言：这是文档约定，没有可执行行为可测。 */
  assert.ok(/不是验收标准|不是验收/.test(src), '缺少「fast 不是验收标准」的说明');
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
