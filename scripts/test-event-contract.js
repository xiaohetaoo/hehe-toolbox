'use strict';
/* 推送事件名契约（R283）。锁的是四件事：
 *
 *   ① lib/channels.js 的 EVENTS 与 js/channels.js 的同构副本逐键逐值一致
 *      （渲染层不能 require lib/，只能有副本，副本必须靠测试对齐）；
 *   ② 与 CHANNELS 重复的五条推送事件是"取值引用"，不是第二份定义；
 *   ③ 全仓 send('x:y') / on('x:y') 字面量都必须是 EVENTS 里登记过的名字；
 *   ④ 只发给辅助页的事件不得进主窗白名单。
 *
 * 为什么值得单独立一个测试：事件拼错的表现是「进度条永远不动 / 截图窗口
 * 收不到主题色」，没有任何异常、没有日志，靠人眼在 30 万行里对齐三份副本
 * 本来就不可能。
 *
 * 全仓扫描用 git grep（scripts/lib/src-grep.js），不读文件 —— 理由见那里。
 */
const { t, done, assert } = require('./lib/harness');
const path = require('path');
const { CHANNELS, EVENTS } = require('../lib/channels');
const { grep } = require('./lib/src-grep');

/* 渲染层那份 js/channels.js 是浏览器 IIFE（挂到 window），Node 里给它一个
 * 假 window 就能直接跑出来 —— 比读源码做文本比对更接近真实加载。 */
function loadRendererChannels() {
  const prev = global.window;
  global.window = {};
  try {
    delete require.cache[require.resolve('../js/channels.js')];
    require('../js/channels.js');
    return global.window.Channels;
  } finally {
    if (prev === undefined) delete global.window; else global.window = prev;
  }
}

function flattenEntries(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj || {})) {
    const key = prefix ? prefix + '.' + k : k;
    if (typeof v === 'string') out[key] = v;
    else flattenEntries(v, key, out);
  }
  return out;
}

t('EVENTS：渲染层副本与主进程定义逐键逐值一致', () => {
  const renderer = loadRendererChannels();
  assert.ok(renderer && renderer.EVENTS, 'js/channels.js 必须挂出 EVENTS');
  const a = flattenEntries(EVENTS), b = flattenEntries(renderer.EVENTS);
  assert.deepStrictEqual(Object.keys(b).sort(), Object.keys(a).sort(), '两边事件的语义键不一致');
  for (const k of Object.keys(a)) assert.strictEqual(b[k], a[k], '事件名不一致：' + k);
});

t('EVENTS：与 CHANNELS 重复的五条是取值引用，不是第二份定义', () => {
  /* 锁的是：这五条推送通道在通道表里已有唯一定义，事件表必须引用它，
   * 否则改一处漏一处，两条链路会指向不同的字符串。 */
  assert.strictEqual(EVENTS.APP.UI_PREFS_CHANGED, CHANNELS.APP.UI_PREFS_CHANGED);
  assert.strictEqual(EVENTS.APP.STORE_FAIL, CHANNELS.APP.STORE_FAIL);
  assert.strictEqual(EVENTS.UPDATE.AVAILABLE, CHANNELS.UPDATE.AVAILABLE);
  assert.strictEqual(EVENTS.UPDATE.AUTO_STATE_PUSH, CHANNELS.UPDATE.STATE_PUSH);
  assert.strictEqual(EVENTS.SUPER.INSTALL_PROGRESS, CHANNELS.SUPER.INSTALL_PROGRESS);
});

t('preload：事件白名单由 EVENTS 生成，辅助页事件不进主窗', () => {
  /* 锁的是：白名单来自 EVENTS 的遍历，不能退回手写数组 —— 手写数组意味着
   * 又多了第三份事件清单，新增事件时漏一处就是"订阅了永远收不到"。 */
  const derived = grep('walk\\(EVENTS\\)', ['preload.js']);
  assert.strictEqual(derived.length, 1, 'MAIN_EVENTS 应由 EVENTS 生成');
  /* 锁的是：aux:accent 与 splash:* 只发给辅助页，不得出现在主窗白名单里。 */
  const auxOnly = grep('AUX_ONLY', ['preload.js']);
  assert.ok(auxOnly.length >= 1, 'preload 应把辅助页事件排除在主窗白名单外');
});

t('全仓事件字面量都已登记（send / on 的 x:y 形式）', () => {
  const registered = new Set(Object.values(flattenEntries(EVENTS)));
  /* 进程内私有事件：只在主进程内部 send/on，从不跨进程。 */
  const PROCESS_LOCAL = new Set(['splash:step', 'splash:done']);
  const hits = grep("(send|on)\\('[^']*:[^']*'", ['main.js', 'js', 'ipc', 'lib']);
  assert.ok(hits.length > 20, 'git grep 命中太少（' + hits.length + '），扫描可能失效');
  const bad = [];
  for (const h of hits) {
    const name = (h.text.match(/'([^']*)'/) || [])[1];
    if (!name || PROCESS_LOCAL.has(name)) continue;
    if (!registered.has(name)) bad.push(path.posix.normalize(h.file) + ':' + h.line + ' → ' + name);
  }
  assert.deepStrictEqual(bad, [], '未在 EVENTS 登记的事件：\n' + bad.join('\n'));
});

done();