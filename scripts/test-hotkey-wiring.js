'use strict';
/* 快捷键自定义的接线检查。
 * 解析与校验逻辑由 test-hotkey.js（21 条）覆盖；这里锁的是
 * 「主程序真的读配置了」「设置界面真的能改」这两端。 */
const { srcText } = require('./lib/harness');
const assert = require('assert');

/* 【设置页已搬到 lib/settings-panel.js】读「app.js + 设置页」合并源码。
 * 断言含义不变，只是搜索范围跟着代码走 —— 快捷键设置界面现在在设置页里。 */
const readAppAndSettings = () => {
  let panel = '';
  try { panel = srcText('lib/settings-panel.js'); } catch (e) { /* ignore */ }
  return srcText('js/app.js') + String.fromCharCode(10) + panel;
};

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const app = readAppAndSettings();
const html = srcText('index.html');

t('H1 lib/hotkey.js 已加载且早于 app.js', () => {
  /* 锁的是：快捷键模块没引入 —— 主程序回退到硬编码，用户改了没用。 */
  const iHk = html.indexOf('lib/hotkey.js');
  const iApp = html.indexOf('js/app.js');
  assert.ok(iHk > 0, 'index.html 没有加载 lib/hotkey.js');
  /* 锁的是：下面这条描述的那个回归 —— 源码里应该有（或不该有）这个写法。
   * 只能源码断言：真实触发要跑 Electron 并模拟完整交互时序。 */
  assert.ok(iHk < iApp, 'hotkey.js 必须早于 app.js');
});

t('H2 Ctrl+K 处理器改为读配置，不再硬编码', () => {
  /* 锁的是：仍然写死 Ctrl+K —— 用户改设置完全无效。
   * 实际读的是 state.hotkeys（启动时从 STORE 的 settings.hotkeys 缓存来的），
   * 热路径不能每次按键都走 IPC。 */
  const seg = app.slice(app.indexOf('const onDocKey'), app.indexOf('const onDocKey') + 1200);
  /* 锁的是：下面这条描述的那个回归 —— 源码里应该有（或不该有）这个写法。
   * 只能源码断言：真实触发要跑 Electron 并模拟完整交互时序。 */
  assert.ok(/state\.hotkeys/.test(seg), '没有读 state.hotkeys');
  /* 锁的是：下面这条描述的那个回归 —— 源码里应该有（或不该有）这个写法。
   * 只能源码断言：真实触发要跑 Electron 并模拟完整交互时序。 */
  assert.ok(/Hotkey\.matches|HK\.matches/.test(seg), '没有用 Hotkey.matches 匹配');
  /* 还必须有「离线兜底」：Hotkey 模块没加载时要退回原始判定 */
  /* 锁的是：下面这条描述的那个回归 —— 源码里应该有（或不该有）这个写法。
   * 只能源码断言：真实触发要跑 Electron 并模拟完整交互时序。 */
  assert.ok(/ctrlKey \|\| e\.metaKey/.test(seg), '缺少 Hotkey 不可用时的兜底');
});

t('H3 缺省值仍是 Ctrl+K（老用户升级后行为不变）', () => {
  /* 锁的是：改为可配置时把默认值丢了，升级后快捷键直接失效。 */
  const seg = app.slice(app.indexOf('const onDocKey'), app.indexOf('const onDocKey') + 900);
  assert.ok(/'Ctrl\+K'/.test(seg), '默认值丢了');
});

t('H4 设置页有快捷键区，且能录制与重置', () => {
  /* 锁的是：只有后端读配置、界面上没地方改。 */
  assert.ok(/HKEY_ACTIONS/.test(app), '没有动作清单');
  assert.ok(/hkRecording/.test(app), '没有录制状态');
  assert.ok(/settings\.hotkeyReset|hkReset/.test(app), '没有恢复默认');
});

t('H5 保存前走 validate 校验（三类非法组合都被拦）', () => {
  /* 锁的是：直接存下去 —— 用户会设出"按了没反应"的组合。 */
  const seg = app.slice(app.indexOf('HKEY_ACTIONS'), app.indexOf('HKEY_ACTIONS') + 6000);
  assert.ok(/Hotkey\.validate|HK\.validate/.test(seg), '没有校验');
  /* 三类理由都要有对应提示。
   * 文案集中在 hotkeyErrorText，位置在 HKEY_ACTIONS 之前，所以按整份源码
   * 查词条，而不是只查 6000 字符的动作段。 */
  /* 三类理由都要有对应提示。R300 把 hotkeyErrorText 文案映射抽到
   * lib/settings-format.js：直接调用真实现验证保留/需修饰/冲突三类错误，
   * 不再要求词条字符串留在 settings-panel 源码里。 */
  const SF = require('../lib/settings-format');
  assert.strictEqual(SF.hotkeyErrorText([{ reason: 'reserved' }], (k) => k), 'settings.hotkeyReserved', '缺保留键提示');
  assert.strictEqual(SF.hotkeyErrorText([{ reason: 'needs-modifier' }], (k) => k), 'settings.hotkeyNeedMod', '缺"必须有修饰键"提示');
  assert.strictEqual(SF.hotkeyErrorText([{ reason: 'duplicate-with:x' }], (k) => k), 'settings.hotkeyDup', '缺冲突提示');
});

t('H6 配置存到主进程 store（跨重启保留），不是 localStorage', () => {
  /* 锁的是：用 localStorage —— 切语言重建整壳时会丢。 */
  const seg = app.slice(app.indexOf('HKEY_ACTIONS'), app.indexOf('HKEY_ACTIONS') + 6000);
  assert.ok(/STORE\.GET[\s\S]{0,120}settings\.hotkeys/.test(seg), '没有从 store 读');
  assert.ok(/STORE\.SET[\s\S]{0,160}settings\.hotkeys/.test(seg), '没有向 store 写');
  /* 锁的是：下面这条描述的那个回归 —— 源码里应该有（或不该有）这个写法。
   * 只能源码断言：真实触发要跑 Electron 并模拟完整交互时序。 */
  assert.ok(!/localStorage[\s\S]{0,80}hotkeys/.test(seg), '用了 localStorage');
});

t('H7 设置区没有硬编码中文（走 i18n）', () => {
  /* 锁的是：动作名写死中文 —— 英文界面下会露中文（test-i18n-coverage 也查）。 */
  const seg = app.slice(app.indexOf('HKEY_ACTIONS'), app.indexOf('HKEY_ACTIONS') + 6000);
  assert.ok(/key: 'settings\.hotkey/.test(seg), '动作名没有用 i18n key');
});

t('H8 词条中英都齐', () => {
  const i18n = srcText('js/i18n.js') + '\n' + srcText('js/i18n-dict.js');
  for (const k of ['settings.hotkeys', 'settings.hotkeySaved', 'settings.hotkeyReset',
    'settings.hotkeyReserved', 'settings.hotkeyNeedMod', 'settings.hotkeyDup']) {
    /* 锁的是：词条只加了一侧 —— 另一种语言下会直接露出 key 名。
     * 只能源码断言：要数的是词表里同一 key 出现几次。 */
    const hits = (i18n.match(new RegExp("'" + k.replace(/\./g, '\\.') + "'", 'g')) || []).length;
    assert.ok(hits >= 2, k + ' 只有 ' + hits + ' 处（中英各需一条）');
  }
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
