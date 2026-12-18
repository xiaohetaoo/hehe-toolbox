'use strict';
/* 状态行语义状态（js/status.js）的行为测试 + 一道门禁。
 *
 * 锁的行为：
 *   ① set 同时写 data-state 与文案；省略 text 时不动文案；
 *   ② get 对未设置/非法值一律返回 idle（避免各处 `|| ''` 与 undefined 比较）；
 *   ③ isRunning / isFinished / clear 的边界；
 *   ④ 门禁：js/tools 下不允许再出现「拿中文文案正则/全等判状态行」的读法
 *      （这正是 i18n 推进不下去的原因 —— 文案一改，判断就静默失效）。
 *      门禁走 git grep（scripts/lib/src-grep.js），不新增 readFileSync 计数。
 */
const { t, done, assert } = require('./lib/harness');
const { grep } = require('./lib/src-grep');

function makeEl() {
  const attrs = {};
  return {
    textContent: '',
    attrs,
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
  };
}

function loadStatus() {
  const prev = global.window;
  global.window = {};
  try {
    delete require.cache[require.resolve('../js/status.js')];
    require('../js/status.js');
    return global.window.Status;
  } finally {
    if (prev === undefined) delete global.window; else global.window = prev;
  }
}

t('set 同时写状态与文案；只给状态时不动文案', () => {
  const S = loadStatus();
  const el = makeEl();
  S.set(el, 'running', '处理中…');
  assert.strictEqual(el.getAttribute('data-state'), 'running');
  assert.strictEqual(el.textContent, '处理中…');
  S.set(el, 'done');
  assert.strictEqual(el.getAttribute('data-state'), 'done');
  assert.strictEqual(el.textContent, '处理中…', '省略 text 时不应清掉文案');
});

t('get 对未设置与非法值都返回 idle；null 元素不抛', () => {
  const S = loadStatus();
  const el = makeEl();
  assert.strictEqual(S.get(el), 'idle');
  el.setAttribute('data-state', 'bogus');
  assert.strictEqual(S.get(el), 'idle');
  assert.strictEqual(S.get(null), 'idle');
  assert.strictEqual(S.set(null, 'done'), null);
});

t('isRunning / isFinished / clear 的边界', () => {
  const S = loadStatus();
  const el = makeEl();
  assert.strictEqual(S.isRunning(el), false, 'idle 不算在跑');
  S.set(el, 'running');
  assert.strictEqual(S.isRunning(el), true);
  assert.strictEqual(S.isFinished(el), false, '在跑不算终态');
  for (const st of ['done', 'error', 'cancelled']) {
    S.set(el, st);
    assert.strictEqual(S.isFinished(el), true, st + ' 应算终态');
    assert.strictEqual(S.isRunning(el), false);
  }
  S.set(el, 'left');
  assert.strictEqual(S.isFinished(el), false, 'left 不是终态（会被 onEnter 复位）');
  S.set(el, 'done', '完成');
  S.clear(el);
  assert.strictEqual(el.textContent, '');
  assert.strictEqual(S.get(el), 'idle');
});

t('门禁：js/tools 下不得再用中文文案正则/全等判状态行', () => {
  // 只认「读 textContent 再匹配」的形态：.test(…textContent) / (…textContent||'').trim() ===
  const hits = []
    .concat(grep('\\.test\\([A-Za-z0-9_.]*\\.?textContent', ['js/tools']))
    .concat(grep("textContent \\|\\| ''\\)\\.trim\\(\\) ===", ['js/tools']));
  const list = hits.map((h) => h.file + ':' + h.line + '  ' + h.text.trim());
  assert.deepStrictEqual(list, [], '状态判断应走 window.Status（data-state），发现文案耦合：\n' + list.join('\n'));
});

done();