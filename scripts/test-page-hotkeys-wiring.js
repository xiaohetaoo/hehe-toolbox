'use strict';
/* 页面内快捷键的接线检查。
 * 逻辑由 test-page-hotkeys.js（20 条）覆盖；这里锁「真的接上了」：
 *   · 模块加载且早于工具脚本
 *   · app.js 的 keydown 里先让页面层处理
 *   · 至少几个页面真的注册了，且组合合法
 */
const fs = require('fs');
const path = require('path');
const { readSrc } = require('./lib/harness');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
/* 【index.html 不能用 readSrc】readSrc 剥 // 注释会把 HTML 内容吃掉。 */
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const app = readSrc('js/app.js');
const H = require(path.join(ROOT, 'lib', 'hotkey.js'));

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

t('PW1 js/page-hotkeys.js 已加载且早于工具脚本', () => {
  /* 锁的是：模块没加载 —— 工具页调 window.PageHotkeys 得到 undefined，
   * 快捷键静默不生效（用户按了没反应，也不知道为什么）。 */
  const iSelf = html.indexOf('<script src="js/page-hotkeys.js">');
  const iTool = html.indexOf('<script src="js/tools/media/img-compress.js">');
  assert.ok(iSelf > 0, '没有加载 page-hotkeys.js');
  assert.ok(iTool > 0, '找不到工具脚本');
  assert.ok(iSelf < iTool, 'page-hotkeys.js 必须早于工具脚本');
});

t('PW2 它早于 lib/hotkey.js 之后、js/app.js 之前', () => {
  /* 锁的是：顺序反了 —— PageHotkeys 依赖 Hotkey 的 validate/matches，
   * 而 app.js 的 keydown 又要调 PageHotkeys。 */
  const iHot = html.indexOf('<script src="lib/hotkey.js">');
  const iSelf = html.indexOf('<script src="js/page-hotkeys.js">');
  const iApp = html.indexOf('<script src="js/app.js">');
  assert.ok(iHot > 0 && iSelf > 0 && iApp > 0);
  assert.ok(iHot < iSelf, 'lib/hotkey.js 必须早于 page-hotkeys.js');
  assert.ok(iSelf < iApp, 'page-hotkeys.js 必须早于 app.js');
});

t('PW3 app.js 的 keydown 里先让页面层处理', () => {
  /* 锁的是：没接进 keydown —— 注册了也永远收不到按键。 */
  assert.ok(/PageHotkeys\.handleKey\(e\)/.test(app), 'app.js 没有调用 handleKey');
});

t('PW4 页面层优先于全局命令面板', () => {
  /* 锁的是：顺序反了 —— 在绑了 Ctrl+K 的页面里，用户按 Ctrl+K
   * 期待的是本页动作，却被全局面板抢走。 */
  const iHandle = app.indexOf('PageHotkeys.handleKey(e)');
  const iCmd = app.indexOf('CmdPalette.toggle');
  assert.ok(iHandle > 0, '找不到 handleKey 调用');
  assert.ok(iCmd > 0, '找不到命令面板调用');
  assert.ok(iHandle < iCmd, '页面内快捷键应早于命令面板判断');
});

t('PW5 已接入的页面组合都是合法的', () => {
  /* 锁的是：注册了系统保留键/非法组合 —— 页面层会静默剔除它，
   * 用户以为配好了，按了没反应。 */
  const PAGES = [
    'js/tools/media/img-compress.js',
    'js/tools/scheduled-backup.js',
  ];
  for (const rel of PAGES) {
    const src = readSrc(rel);
    const combos = [...src.matchAll(/combo:\s*'([^']+)'/g)].map((m) => m[1]);
    assert.ok(combos.length > 0, rel + ' 没有注册任何组合');
    const raw = {};
    combos.forEach((c, i) => { raw['k' + i] = c; });
    const v = H.validate(raw);
    assert.ok(v.ok, rel + ' 有非法组合：' + JSON.stringify(v.errors));
  }
});

t('PW6 至少 2 个页面真的注册了页面内快捷键', () => {
  /* 锁的是：模块写好了但没人用 —— 功能等于没上线。 */
  let n = 0;
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!e.name.endsWith('.js')) continue;
      const s = fs.readFileSync(p, 'utf8');
      /* 锁的是：这是"数有几个页面用了 register"的遍历判定，不是断言本身
       * （真正的断言在下面 assert.ok(n >= 2)）。写在这里只是让遍历逻辑
       * 和它的用途挨着，SA-4 的扫描器把它当成源码匹配断言，故补此说明。 */
      if (s.includes('PageHotkeys.register(')) n++;
    }
  })(path.join(ROOT, 'js', 'tools'));
  /* 锁的是：模块写好了但没人用 —— 功能等于没上线。
   * 只能源码断言：要验的是"有几个文件调了 register"这个全局事实，
   * 行为测试只能验证单个页面注册后的效果。 */
  assert.ok(n >= 2, '只有 ' + n + ' 个页面注册了，应 >= 2');
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
