'use strict';
/* 启动路径守卫。
 *
 * ============ 锁的是哪几类事故 ============
 *   ① 首帧快照把坏 store（数组/字符串/数字）原样塞回渲染层，收藏页直接抛；
 *   ② 快照漏了高危能力或工具映射，首页卡片的安全标签与设置页对不上；
 *   ③ pdf-lib/pdf.js 又被加回 index.html，首屏重新背 800KB 解析成本；
 *   ④ 工具点下去才发现库没加载，或快照通道失败后没有旧串行路径兜底。
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const { t, done, readMain } = require('./lib/harness');
const { buildSnapshot, handler } = require('../lib/boot-snapshot.js');
const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

t('BS1 空 store 也返回完整形状与默认值', () => {
  const snap = buildSnapshot({});
  assert.strictEqual(snap.ok, true);
  assert.strictEqual(snap.keepAlive, 6);
  assert.deepStrictEqual(snap.settings, { prefs: {}, hotkeys: {} });
  assert.deepStrictEqual(snap.favorites, []);
  assert.deepStrictEqual(snap.recents, []);
  assert.deepStrictEqual(snap.toolOrder, {});
  assert.deepStrictEqual(snap.hiddenTools, []);
  assert.deepStrictEqual(snap.danger, { caps: [], enabled: [], toolCaps: {} });
});

t('BS2 快照原样带出 store 值，且保留顺序', () => {
  const bag = {
    'settings.keepAlive': '3',
    'settings.prefs': { recentLimit: 8 },
    'settings.hotkeys': { 'tool:pdf': 'Ctrl+P' },
    favorites: ['pdf-tools', 'hash'],
    recents: [['pdf-tools', 1]],
    toolOrder: { office: ['pdf-tools'] },
    hiddenTools: ['legacy'],
  };
  const snap = buildSnapshot({ get: (key, def) => (key in bag ? bag[key] : def) });
  assert.strictEqual(snap.keepAlive, '3');
  assert.deepStrictEqual(snap.settings.prefs, { recentLimit: 8 });
  assert.deepStrictEqual(snap.favorites, ['pdf-tools', 'hash']);
  assert.deepStrictEqual(snap.recents, [['pdf-tools', 1]]);
  assert.deepStrictEqual(snap.toolOrder, { office: ['pdf-tools'] });
  assert.deepStrictEqual(snap.hiddenTools, ['legacy']);
});

t('BS3 高危能力按同一判据生成 enabled 与 toolCaps', () => {
  const snap = buildSnapshot({
    capIds: ['cmd', 'delete'],
    capName: (id) => (id === 'cmd' ? '命令执行' : '删除文件'),
    capDesc: (id) => id + '-desc',
    isEnabled: (id) => id === 'cmd',
    toolCaps: { shell: ['cmd'], file: ['delete'], bad: 'not-an-array' },
  });
  assert.deepStrictEqual(snap.danger.caps, [
    { id: 'cmd', name: '命令执行', desc: 'cmd-desc', enabled: true },
    { id: 'delete', name: '删除文件', desc: 'delete-desc', enabled: false },
  ]);
  assert.deepStrictEqual(snap.danger.enabled, ['cmd']);
  assert.deepStrictEqual(snap.danger.toolCaps, {
    shell: { caps: ['cmd'], enabled: true },
    file: { caps: ['delete'], enabled: false },
    bad: { caps: [], enabled: false },
  });
});

t('BS4 坏形状被清洗，不会把数组/字符串泄漏给渲染层', () => {
  const snap = buildSnapshot({
    get: (key) => {
      if (key === 'favorites') return { bad: true };
      if (key === 'recents') return 'bad';
      if (key === 'toolOrder') return ['bad'];
      if (key === 'hiddenTools') return 42;
      if (key === 'settings.prefs') return 'bad';
      if (key === 'settings.hotkeys') return [];
      return undefined;
    },
    capIds: ['cmd', 42],
    toolCaps: { shell: ['cmd', 42] },
    isEnabled: (id) => id === 'cmd',
  });
  assert.deepStrictEqual(snap.favorites, []);
  assert.deepStrictEqual(snap.recents, []);
  assert.deepStrictEqual(snap.toolOrder, {});
  assert.deepStrictEqual(snap.hiddenTools, []);
  assert.deepStrictEqual(snap.settings.prefs, {});
  assert.deepStrictEqual(snap.settings.hotkeys, {});
  assert.deepStrictEqual(snap.danger.enabled, ['cmd']);
  assert.deepStrictEqual(snap.danger.toolCaps.shell, { caps: ['cmd'], enabled: true });
});

t('BS5 BootApply 清洗并落地，Prefs/CardMenu 都拿到同一份快照', () => {
  const win = {};
  new Function('window', read('js/boot-apply.js'))(win);
  const BA = win.BootApply;
  assert.ok(BA && typeof BA.snapshot === 'function', 'boot-apply 没有挂 window.BootApply');
  const u = BA.userData('bad', ['a', 1, 'b'], [], { x: ['y'] });
  assert.deepStrictEqual(u, { favorites: [], recents: ['a', 'b'], hotkeys: {}, toolOrder: { x: ['y'] } });
  const d = BA.danger({ enabled: ['cmd'], caps: [{ id: 'cmd', name: 'C' }], toolCaps: { t: ['cmd'] } });
  assert.deepStrictEqual(d.enabled, ['cmd']);
  assert.deepStrictEqual(d.info.cmd, { id: 'cmd', name: 'C' });
  assert.deepStrictEqual(d.toolCaps, { t: ['cmd'] });
  let prefs = null; let hidden = null;
  win.Prefs = { applyFromStore: (v) => { prefs = v; } };
  win.CardMenu = { setHiddenList: (v) => { hidden = v; } };
  const calls = {};
  const ok = BA.snapshot({
    ok: true,
    keepAlive: 4,
    settings: { prefs: { a: 1 }, hotkeys: {} },
    favorites: ['f'], recents: ['r'], toolOrder: {}, hiddenTools: ['h'],
    danger: { enabled: ['cmd'], caps: [{ id: 'cmd', name: 'C' }], toolCaps: {} },
  }, {
    keepAlive: (v) => { calls.keepAlive = v; },
    user: (x) => { calls.user = x; },
    danger: (x) => { calls.danger = x; },
  });
  assert.strictEqual(ok, true);
  assert.strictEqual(calls.keepAlive, 4);
  assert.deepStrictEqual(calls.user.favorites, ['f']);
  assert.deepStrictEqual(prefs, { a: 1 });
  assert.deepStrictEqual(hidden, ['h']);
  assert.strictEqual(BA.snapshot({ ok: false }, {}), false);
  /* 形状不完整必须回退：旧实现只看 ok === false，`{}`、缺 settings、
   * 缺 danger 都会被当成成功，随后用空数组覆盖收藏/最近并清空高危能力。 */
  assert.strictEqual(BA.snapshot({}, {}), false, '缺 ok 的快照被当成成功');
  assert.strictEqual(BA.snapshot({ ok: true }, {}), false, '缺 settings/danger 的快照被当成成功');
  assert.strictEqual(BA.snapshot({
    ok: true,
    settings: { prefs: {}, hotkeys: {} },
    favorites: [], recents: [], toolOrder: {}, hiddenTools: [],
  }, {}), false, '缺 danger 的快照被当成成功');
  assert.strictEqual(BA.snapshot({
    ok: true,
    settings: { prefs: {}, hotkeys: {} },
    favorites: [], recents: [], toolOrder: {}, hiddenTools: [],
    danger: {},
  }, {}), false, '缺字段的 danger 被当成完整高危状态');
  assert.strictEqual(BA.snapshot({
    ok: true,
    settings: { prefs: {}, hotkeys: {} },
    favorites: [], recents: [], toolOrder: {}, hiddenTools: [],
    danger: { caps: [], enabled: [], toolCaps: {} },
  }, {}), true, '完整空数据快照应可用');
});

t('BS6 首屏不再同步加载 PDF 库，快照通道与旧回退都在', () => {
  /* 锁的是：首屏重新同步加载 PDF 库，冷启动重新背 800KB 解析成本。
   * 这是构建配置，Node 侧跑不起浏览器，只能读 index 原文。 */
  const html = read('index.html');
  assert.ok(!/pdf-lib\/dist\/pdf-lib\.min\.js/.test(html), 'pdf-lib 又被加回首屏脚本');
  /* 锁的是：pdf.js 被重新加回首屏，首屏解析成本回升。 */
  assert.ok(!/pdfjs-dist\/build\/pdf\.min\.js/.test(html), 'pdf.js 又被加回首屏脚本');
  /* 锁的是：vendor-loader 的源表漏登记，ensure('pdf-lib') 直接 reject。 */
  const vendor = read('js/vendor-loader.js');
  assert.ok(/'pdf-lib': 'node_modules\/pdf-lib\/dist\/pdf-lib\.min\.js'/.test(vendor), 'vendor-loader 缺 pdf-lib');
  assert.ok(/pdfjs: 'node_modules\/pdfjs-dist\/build\/pdf\.min\.js'/.test(vendor), 'vendor-loader 缺 pdfjs');
  /* 锁的是：窗口 load 后自动预取 OpenCC/jsQR，首屏白白多下约 1.4 MB。 */
  assert.ok(!/w\.addEventListener\(['"]load/.test(vendor), 'vendor-loader 又在窗口 load 后自动预取');
  assert.ok(/prefetch,\s*sources/.test(vendor), 'Vendor.prefetch 显式接口丢失');
  /* 锁的是：快照通道只写在主进程、渲染层又退回 9 次串行读取；
   * 以及旧主进程没有该通道时没有回退路径，直接白屏。 */
  const app = read('js/app.js');
  assert.ok(/BOOT\.SNAPSHOT/.test(app), '渲染层没有调用启动快照');
  /* 锁的是：快照拉回来了但没有 apply 函数，等于白拉一次 IPC。 */
  assert.ok(/applyBootSnapshot\(snap\)/.test(app), '快照没有落地函数');
  /* 锁的是：旧主进程没有 boot:snapshot 时没有串行回退，启动直接停在空白页。 */
  assert.ok(/loadUserData\(\)/.test(app), '旧串行回退被删，老环境会白屏');
  /* 锁的是：主进程漏注册 boot:snapshot，渲染层每次启动都白等一次失败 IPC。 */
  const main = readMain();
  assert.ok(/handle\(CH\.BOOT\.SNAPSHOT/.test(main), '主进程没有注册 boot:snapshot');
  assert.ok(/bootSnapshot\.handler\(/.test(main), '主进程没有用快照处理器');
});

t('BS7 快照携带语言与存储健康摘要，并清洗非法形状', () => {
  const base = { settings: { lang: 'en-US', keepAlive: 6, prefs: {}, hotkeys: {} } };
  const snap = buildSnapshot({
    get: (k, def) => (Object.prototype.hasOwnProperty.call(base.settings, k.slice(9)) ? base.settings[k.slice(9)] : def),
    health: { ok: true, dataPath: 'D:/data' },
  });
  assert.strictEqual(snap.lang, 'en-US');
  assert.deepStrictEqual(snap.health, { ok: true, dataPath: 'D:/data' });

  const empty = buildSnapshot({ get: () => null });
  assert.strictEqual(empty.lang, null, '非字符串语言应归一为 null');
  assert.strictEqual(empty.health, null, '缺健康摘要应为 null');

  const bad = buildSnapshot({ get: (_k, def) => def, health: ['not', 'object'] });
  assert.strictEqual(bad.health, null, '数组不能冒充健康摘要');

  const fnHandler = handler({ get: (_k, def) => def, health: () => ({ ok: false, error: 'locked' }) });
  assert.deepStrictEqual(fnHandler().health, { ok: false, error: 'locked' }, 'health 函数应被调用');
  const objHandler = handler({ get: (_k, def) => def, health: { ok: true } });
  assert.deepStrictEqual(objHandler().health, { ok: true }, 'health 对象应原样带出');
});

t('BS8 延迟装配协调器按到达顺序执行且回调异常不阻断', () => {
  const { createStartupDefer } = require('../main/startup-defer.js');
  const d = createStartupDefer();
  assert.strictEqual(d.begin(), true, '首次 begin 应成功');
  assert.strictEqual(d.begin(), false, '重复 begin 应被拒绝');
  const order = [];
  d.run(() => order.push('a'));
  d.run(() => { throw new Error('boom'); });
  d.run(() => order.push('b'));
  assert.deepStrictEqual(order, [], '就绪前不应同步执行回调');
  d.markReady();
  assert.deepStrictEqual(order, ['a', 'b'], '就绪后应按到达顺序执行且异常不影响后续');
  d.run(() => order.push('c'));
  assert.deepStrictEqual(order, ['a', 'b', 'c'], '就绪后回调应立即执行');
});

t('BS9 首页可交互门闩只放行一次并支持就绪后立即回调', () => {
  const { createHomeInteractiveGate } = require('../main/startup-defer.js');
  const g = createHomeInteractiveGate();
  const order = [];
  g.onReady(() => order.push('a'));
  g.onReady(() => { throw new Error('boom'); });
  g.onReady(() => order.push('b'));
  assert.deepStrictEqual(order, [], '未就绪前不应执行');
  g.notify();
  g.notify();
  assert.deepStrictEqual(order, ['a', 'b'], '只应通知一次且异常隔离');
  g.onReady(() => order.push('c'));
  assert.deepStrictEqual(order, ['a', 'b', 'c'], '已就绪后注册应立即执行');
});

done();
