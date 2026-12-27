'use strict';
/* lib/settings-spec.js 的行为测试。
 *
 * ============ 锁的是什么 ============
 * 这是从 js/app.js 抽出来的纯数据规格。数据看起来"不会错"，但有几处
 * 一旦错了，界面会静默出问题（不报错、只是少一项或顺序乱）：
 *   · 分区 id 与 renderSettings 的分支对不上 → 点了没反应
 *   · 偏好键在 lib/prefs-spec.js 里不存在 → 渲染时被跳过，用户看不到
 *   · 分组顺序错 → 设置页顺序与预期不符
 *   · 返回的是内部引用 → 调用方排序一次就污染了规格
 */
const assert = require('assert');
const path = require('path');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const S = require('../lib/settings-spec');

t('SS1 十个分区，id 与 app.js 的分支一一对应', () => {
  /* 锁的是：分区 id 改了没同步 renderSettings 的 else-if 链 ——
   * 点标签后 current 变成新 id，没有分支匹配它，panel 空白。
   * 【为什么是十个】在「通用」之后新增了「托盘菜单」（tray）：用户可
   * 勾选托盘右键菜单里的快捷动作；它必须与 lib/settings-panel.js 的
   * drawBody 分支同时存在。随后又加了「依赖安装」（deps）：集中检测/安装
   * FFmpeg、7-Zip、LibreOffice 等外部软件。这张表里多一项就意味着那里
   * 必须多一个分支。 */
  const ids = S._SECTIONS.map((s) => s.id);
  assert.deepStrictEqual(ids, ['general', 'tray', 'superdrop', 'deps', 'defaults', 'appearance', 'danger', 'data', 'hidden', 'about']);
});

t('SS2 sections(T) 会把 nameKey 解析成当前语言的名字', () => {
  /* 锁的是：直接把 i18n key 显示出来（用户看到 "settings.general"）。 */
  const fakeT = (k) => 'T:' + k;
  const out = S.sections(fakeT);
  assert.strictEqual(out.length, 10);
  assert.strictEqual(out[0].name, 'T:settings.general');
  assert.strictEqual(out[1].name, 'T:settings.trayMenu');
  assert.strictEqual(out[3].name, 'T:settings.deps');
  assert.ok(out.every((s) => typeof s.name === 'string' && s.name.startsWith('T:')));
});

t('SS3 每个分区都有 icon，且不是 emoji', () => {
  /* 锁的是：图标名写错 → 图标位空白；或用 emoji 当图标（项目明令禁止）。 */
  for (const s of S._SECTIONS) {
    assert.ok(s.icon && typeof s.icon === 'string', s.id + ' 缺 icon');
    assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(s.icon), s.id + ' 的 icon 是 emoji');
  }
});

t('SS3b 设置导航图标不重复', () => {
  /* 锁的是：两个分区用同一个图标名（或两个图标在 16px 下几乎一样），
   * 用户只能靠文字分辨。这里先拦机械重复；视觉相近由设计评审兜底。 */
  const icons = S._SECTIONS.map((s) => s.icon);
  const dup = icons.filter((x, i) => icons.indexOf(x) !== i);
  assert.deepStrictEqual([...new Set(dup)], [], '这些图标被多个设置分区共用：' + dup.join(', '));
});

t('SS3c 设置导航图标渲染出的形状也互不相同', () => {
  /* 【为什么名字唯一还不够】图标名可以是两个不同的键，但指向同一段
   * SVG（或者其中一个键拼错、被 iconSvg 兜底成 info），用户看到的仍是
   * 两个一模一样的图标。SS3b 只查名字，查不出这种情况；这里真的执行
   * js/icons.js，取每个图标渲染后的 path 部分逐个比对。 */
  const vm = require('vm');
  const sandbox = { console };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(require('./lib/harness').src('js/icons.js'), sandbox, { filename: 'icons.js' });
  const shapes = S._SECTIONS.map((s) => {
    const svg = sandbox.iconSvg(s.icon, 'nav');
    assert.ok(/viewBox="0 0 24 24"/.test(svg), s.id + ' 的图标没有渲染成 SVG');
    return svg.replace(/^[\s\S]*aria-hidden="true">/, '').replace(/<\/svg>$/, '');
  });
  const dup = shapes.filter((x, i) => shapes.indexOf(x) !== i);
  assert.deepStrictEqual([...new Set(dup)], [], '这些设置分区渲染出了相同的图标形状：' + dup.join(' | '));
});

t('SS4 偏好分组的键都存在于 lib/prefs-spec.js 的 SPECS 里', () => {
  /* 锁的是：分组表里写了一个 SPECS 没有的键 —— 渲染时被静默跳过，
   * 用户以为"设置项没了"，而且没有任何报错提示。 */
  const SPECS = require('../lib/prefs-spec').SPECS;
  const groups = S.prefGroups();
  const missing = [];
  for (const g of groups) {
    for (const k of g.keys) if (!SPECS[k]) missing.push(g.title + ' → ' + k);
  }
  assert.deepStrictEqual(missing, [], '这些键在 SPECS 里不存在：' + missing.join(', '));
});

t('SS5 分组顺序符合设置页的预期', () => {
  /* 锁的是：顺序被无意打乱 —— 用户找"自动更新"要去"工具默认值"，顺序变了就找不到。 */
  const titles = S.prefGroups().map((g) => g.title);
  assert.deepStrictEqual(titles, [
    'settings.prefGroup.clip',
    'settings.prefGroup.home',
    'settings.prefGroup.toolDefaults',
    'settings.prefGroup.update',
    'settings.prefGroup.notify',
    'settings.prefGroup.advanced',
  ]);
});

t('SS6 自动更新开关确实在「工具默认值」分组里', () => {
  /* 锁的是：autoUpdate 被挪到别的分组或漏掉 —— 用户找不到商店版/安装版的开关。 */
  const g = S.prefGroups().find((x) => x.title === 'settings.prefGroup.update');
  assert.ok(g, '找不到 update 分组');
  assert.ok(g.keys.includes('autoUpdate'), 'update 分组里没有 autoUpdate');
});

t('SS7 prefGroups() 返回深拷贝，改它不污染规格', () => {
  /* 锁的是：调用方就地 sort/filter/splice 一次，第二次渲染顺序就变了。
   * 这种 bug 只在"进设置页 → 离开 → 再进"时出现，极难复现。 */
  const a = S.prefGroups();
  a[0].keys.push('__注入的假键__');
  a.reverse();
  const b = S.prefGroups();
  assert.ok(!b[0].keys.includes('__注入的假键__'), 'keys 被污染了');
  assert.strictEqual(b[0].title, 'settings.prefGroup.clip', '顺序被污染了');
});

t('SS8 sections() 返回新数组，改它不污染规格', () => {
  const fakeT = (k) => k;
  const a = S.sections(fakeT);
  a.push({ id: 'x', name: 'x', icon: 'x' });
  a[0].name = '改坏了';
  const b = S.sections(fakeT);
  assert.strictEqual(b.length, 10, '长度被污染');
  assert.strictEqual(b[0].name, 'settings.general', '内容被污染');
});

t('SS9 浏览器环境下挂到 window.SettingsSpec（UMD）', () => {
  /* 锁的是：直接写 module.exports —— 浏览器里抛 "module is not defined"，
   * 整个页面白屏。这个坑在 lib/sort-tools.js 上真踩过。 */
  const fs = require('fs');
  const vm = require('vm');
  /* 【这里必须读原文】SS9 要验证的是 UMD 包装在浏览器环境能否正确执行，
   * 剥掉注释会改变文件结构（注释就在包装函数内部），测的就不是真文件了。
   * 这是 SA-3 允许的例外：读的是「待执行的模块源码」，不是「用来做字符串断言的源码」。 */
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'settings-spec.js'), 'utf8');
  const sandbox = { console };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'settings-spec.js' });
  assert.ok(sandbox.SettingsSpec, 'window.SettingsSpec 没挂上');
  assert.strictEqual(typeof sandbox.SettingsSpec.sections, 'function');
  assert.strictEqual(typeof sandbox.SettingsSpec.prefGroups, 'function');
});

t('SS10 设置页真的用了这份规格（不是抽出去没用）', () => {
  const panel = require('./lib/harness').src('lib/settings-panel.js');
  /* 锁的是：抽了模块但还在用自己那份字面量 —— 两份数据源必然分叉。
   * 消费者跟着搬到了 lib/settings-panel.js，判据改读后者，含义不变。 */
  assert.ok(/win\.SettingsSpec|window\.SettingsSpec/.test(panel),
    'settings-panel.js 没有引用 SettingsSpec');
  /* 锁的是：抽出去之后还在用自己那份字面量 ——
   * 两份数据源必然分叉（改了规格模块、界面不变，反之亦然）。
   * 只能源码断言：这是"有没有接线"的结构事实，行为上看不出区别。 */
  assert.ok(/SettingsSpec\.sections|SettingsSpec\.prefGroups/.test(panel),
    '没用 sections() 或 prefGroups()');
  /* 锁的是：旧的 sections 字面量残留在设置页里 —— 那是第二份数据源。只能源码断言。 */
  assert.ok(!/const sections = \[\s*\n\s*\{ id: 'general'/.test(panel), 'sections 字面量还在');
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
