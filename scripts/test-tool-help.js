'use strict';
/* lib/tool-help.js 的行为测试（纯 require，不读源码文本）。
 *
 * ============ 锁的是什么 ============
 * 说明表是「112 个工具各一段中英说明」，最可能出问题的地方只有三类：
 *   ① 某个工具漏写 —— 卡片上的问号点开是空的，用户以为功能坏了；
 *   ② 英文那侧写了中文或留空 —— 英文界面下这段说明是中文；
 *   ③ 取值函数回退方向错 —— 缺英文时回退成空白而不是中文。
 * ①②由 test-tool-name-en.js 用真实工具清单兜底（那里已经收集了全部 id），
 * 这里锁 ③ 与模块形态；两边都不新增「匹配源码文本」的断言。
 */
const assert = require('assert');
const path = require('path');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const H = require(path.join(__dirname, '..', 'lib', 'tool-help.js'));

t('TH1 模块导出面：has / get / ids / count', () => {
  assert.strictEqual(typeof H.has, 'function');
  assert.strictEqual(typeof H.get, 'function');
  assert.strictEqual(typeof H.ids, 'function');
  assert.strictEqual(typeof H.count, 'function');
  assert.ok(H.count() >= 100, '说明条数只有 ' + H.count() + '，与 112 个工具的规模不符');
  assert.strictEqual(H.ids().length, H.count(), 'ids() 与 count() 不一致');
});

t('TH2 已知工具取得到中英两段，未知 id 返回空串', () => {
  assert.ok(H.has('img-compress'), 'img-compress 没有说明');
  const zh = H.get('img-compress', 'zh');
  const en = H.get('img-compress', 'en');
  assert.ok(zh.length > 20, '中文说明太短：' + zh);
  assert.ok(en.length > 20, '英文说明太短：' + en);
  assert.notStrictEqual(zh, en, '中英说明是同一段文字');
  assert.strictEqual(H.has('不存在的工具'), false);
  assert.strictEqual(H.get('不存在的工具'), '');
});

t('TH3 每一条的中英两侧都非空，且英文里不含中文', () => {
  const CJK = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/;
  const bad = [];
  for (const id of H.ids()) {
    const zh = H.get(id, 'zh');
    const en = H.get(id, 'en');
    if (!zh || !zh.trim()) bad.push(id + '（中文为空）');
    if (!en || !en.trim()) bad.push(id + '（英文为空）');
    if (CJK.test(en)) bad.push(id + '（英文里混了中文）');
  }
  assert.deepStrictEqual(bad, [], '说明表有残缺：\n  ' + bad.join('\n  '));
});

t('TH4 缺一侧时回退另一侧，而不是空白', () => {
  /* 临时插一条只有中文的条目验证回退方向，验完删掉（不动真实数据）。 */
  H._HELP['__tmp-fallback'] = { zh: '只有中文' };
  try {
    assert.strictEqual(H.get('__tmp-fallback', 'en'), '只有中文', '缺英文时应回退中文');
    assert.strictEqual(H.get('__tmp-fallback', 'zh'), '只有中文');
  } finally {
    delete H._HELP['__tmp-fallback'];
  }
  /* 不传语言时按中文取（默认界面语言）。 */
  assert.strictEqual(H.get('img-compress'), H.get('img-compress', 'zh'));
});

t('TH5 浏览器环境挂到 window.ToolHelp（UMD）', () => {
  /* 锁的是：只写 module.exports → 浏览器里 window.ToolHelp 是 undefined →
   * 卡片上的问号点了没反应（card-menu.js 读不到说明）。 */
  const saved = global.window;
  global.window = {};
  try {
    delete require.cache[require.resolve(path.join(__dirname, '..', 'lib', 'tool-help.js'))];
    require(path.join(__dirname, '..', 'lib', 'tool-help.js'));
    assert.ok(global.window.ToolHelp, 'window.ToolHelp 没挂上');
    assert.strictEqual(typeof global.window.ToolHelp.get, 'function');
  } finally {
    delete require.cache[require.resolve(path.join(__dirname, '..', 'lib', 'tool-help.js'))];
    if (saved === undefined) delete global.window; else global.window = saved;
  }
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
