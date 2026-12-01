'use strict';
/* 运行时三件套的守门测试：确保这些巡检脚本本身是有效的、被登记的。
 *
 * ============ 锁的是什么 ============
 * 这三个脚本的价值全在「真的跑起来才能发现问题」。它们自己出 bug 时，
 * 表现是"全部通过"（假绿）—— 这轮就踩了两次：
 *   ① Registry.all 是数组，我按字典取 → 工具数 0 → 一天都没巡检工具页
 *   ② 设置页只查了默认标签 → 误判"自动更新项不见了"
 * 所以这里锁三件事：
 *   · 脚本存在且在 features.json 登记（否则 CI 不会跑）
 *   · 巡检脚本里有"数量为 0 必须报错"的闸（防假绿）
 *   · 巡检脚本覆盖设置页的所有标签（防只看一页）
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

t('RT1 三个运行时巡检脚本都存在', () => {
  /* 锁的是：脚本被删/改名 —— CI 里静默跳过，等于没有运行时验证。 */
  for (const f of ['scripts/patrol-runtime.js', 'scripts/check-handlers.js', 'scripts/check-regressions.js']) {
    assert.ok(fs.existsSync(path.join(ROOT, f)), '缺 ' + f);
  }
});

t('RT2 巡检脚本已在 features.json 登记', () => {
  /* 锁的是：写了脚本却没登记 —— 全量测试不会跑它，白写。
   * 【登记格式】features.json 里 src 是「相对仓库根」的路径（如 scripts/x.js），
   * tests 是「只写文件名」（如 test-x.js）。两种都要认。 */
  const j = JSON.parse(read('scripts/features.json'));
  const srcs = [];
  const tests = [];
  for (const g of Object.values(j)) {
    if (!g || typeof g !== 'object') continue;
    if (Array.isArray(g.src)) srcs.push(...g.src);
    if (Array.isArray(g.tests)) tests.push(...g.tests);
  }
  const isListed = (name) => srcs.includes('scripts/' + name) || srcs.includes(name)
    || tests.includes(name);

  for (const f of ['patrol-runtime.js', 'check-handlers.js', 'check-regressions.js',
    'check-runtime-func.js', 'test-runtime-patrol-guard.js']) {
    assert.ok(isListed(f), f + ' 没在 features.json 里登记');
  }
});

t('RT3 巡检脚本对「数量为 0」有明确的报错闸（防假绿）', () => {
  /* 锁的是：Registry 形状变化后工具数为 0，脚本还报"全部通过"。
   * 这轮真实发生过 —— 112 个工具页一个都没查，却显示 125 页通过。 */
  const src = read('scripts/patrol-runtime.js');
  assert.ok(/工具清单为空/.test(src), '没有"工具清单为空"的报错');
  /* 锁的是：巡检脚本自身的"防假绿"闸被删掉 —— 那样脚本会永远
   * 报"全部通过"，而实测页面早就坏了。只能源码断言：
   * 要验的是脚本里有没有这道闸，不是脚本跑起来的行为。 */
  assert.ok(/模块清单为空/.test(src), '没有"模块清单为空"的报错');
});

t('RT4 巡检脚本兼容 Registry.all 的数组形状', () => {
  /* 锁的是：又写回 Object.keys(_all) —— 拿不到 id，工具数变 0。 */
  const src = read('scripts/patrol-runtime.js');
  assert.ok(/Array\.isArray\(a\)/.test(src), '没有处理数组形状');
  assert.ok(!/Registry\._all/.test(src), '还在用不存在的 Registry._all');
});

t('RT5 设置页巡检覆盖所有标签（不是只看默认页）', () => {
  /* 锁的是：只查「通用」标签 —— PREF_GROUPS（含自动下载更新）在
   * 「工具默认值」标签里，会漏掉并误判成"功能没了"。 */
  const src = read('scripts/check-regressions.js');
  assert.ok(/settings-nav-item/.test(src), '没有枚举设置标签');
  /* 锁的是：巡检脚本自身的"防假绿"闸被删掉 —— 那样脚本会永远
   * 报"全部通过"，而实测页面早就坏了。只能源码断言：
   * 要验的是脚本里有没有这道闸，不是脚本跑起来的行为。 */
  assert.ok(/for \(const nm of/.test(src), '没有遍历标签');
  /* 锁的是：巡检脚本自身的"防假绿"闸被删掉 —— 那样脚本会永远
   * 报"全部通过"，而实测页面早就坏了。只能源码断言：
   * 要验的是脚本里有没有这道闸，不是脚本跑起来的行为。 */
  assert.ok(/自动下载更新/.test(src), '没有检查自动更新项');
});

t('RT6 功能巡检覆盖拆出去的六个域', () => {
  /* 锁的是：拆分后只测页面渲染 —— handler 注册了但内部坏掉查不出来。 */
  const src = read('scripts/check-runtime-func.js');
  for (const ch of ['sys:disk-health', 'proc:list', 'search:query', 'office:status', 'update:auto-state', 'sched:list']) {
    assert.ok(src.includes(ch), '没有覆盖通道 ' + ch);
  }
});

t('RT7 handler 巡检用真实通道名（不是凭印象写的）', () => {
  /* 锁的是：写成 'search:all' / 'office:engines' 这类不存在的通道 ——
   * 报 3 个"缺失"，全是假阳性。真实名字得从 lib/channels.js 取。 */
  const CH = require('../lib/channels').CHANNELS;
  const real = new Set();
  for (const g of Object.values(CH)) {
    if (g && typeof g === 'object') for (const v of Object.values(g)) real.add(v);
  }
  const src = read('scripts/check-handlers.js');
  const m = /const EXPECT = \{([\s\S]*?)\n\};/.exec(src);
  assert.ok(m, '找不到 EXPECT 表');
  const chans = [...m[1].matchAll(/'([a-z-]+:[a-z-]+)'/g)].map((x) => x[1]);
  assert.ok(chans.length > 0, 'EXPECT 里没有通道');
  const bad = chans.filter((c) => !real.has(c));
  assert.deepStrictEqual(bad, [], '这些通道名在 lib/channels.js 里不存在：' + bad.join(', '));
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
