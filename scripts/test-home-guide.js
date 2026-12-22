'use strict';
/* 首页新手引导卡（lib/home-guide.js）的行为测试。 */
const assert = require('assert');
const { createSuite } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const HG = require('../lib/home-guide');

function makeEl(tag) {
  return {
    tag, children: [], attrs: {}, text: '',
    setAttribute(k, v) { this.attrs[k] = v; },
    appendChild(c) { this.children.push(c); return c; },
  };
}

function fakeUi() {
  const el = (tag, cls, kids) => {
    const e = makeEl(tag);
    e.cls = cls || '';
    for (const k of (kids || [])) if (k !== undefined && k !== null) e.children.push(k);
    return e;
  };
  const div = (cls, ...kids) => el('div', cls, kids);
  const h = (tag, attrs, ...kids) => {
    const e = el(tag, attrs && attrs.class ? attrs.class : '', kids);
    if (attrs) e.attrs = Object.assign(e.attrs, attrs);
    return e;
  };
  const icon = (name) => ({ icon: name });
  const btn = (text, cls, onClick, iconName) => ({ btn: text, cls, onClick, icon: iconName });
  return { div, h, icon, btn };
}

function walk(node, pred, out) {
  out = out || [];
  if (!node || typeof node !== 'object') return out;
  if (pred(node)) out.push(node);
  for (const c of (node.children || [])) walk(c, pred, out);
  return out;
}

t('HG1 状态归一化：缺省/脏数据回到 0，前三次可见，点知道了永久关闭', () => {
  assert.deepStrictEqual(HG.normalize(null), { views: 0, done: false });
  assert.deepStrictEqual(HG.normalize({ views: -3, done: 'yes' }), { views: 0, done: false });
  assert.deepStrictEqual(HG.normalize({ views: 2.9, done: true }), { views: 2, done: true });
  assert.strictEqual(HG.MAX_VIEWS, 3);
  assert.strictEqual(HG.shouldShow(null), true);
  assert.strictEqual(HG.shouldShow({ views: 2, done: false }), true);
  assert.strictEqual(HG.shouldShow({ views: 3, done: false }), false);
  assert.strictEqual(HG.shouldShow({ views: 0, done: true }), false);
  assert.deepStrictEqual(HG.afterView({ views: 2, done: false }), { views: 3, done: false });
  assert.deepStrictEqual(HG.afterView({ views: 9, done: false }), { views: 3, done: false });
  assert.deepStrictEqual(HG.markDone({ views: 1, done: false }), { views: 1, done: true });
});

t('HG2 卡片包含三条入口、两个可点击撤回链接和主次两个按钮，回调全部接通', () => {
  const T = (k) => k;
  let opened = 0, dismissed = 0, history = 0, hidden = 0;
  const card = HG.build({
    ui: fakeUi(), T,
    onOpenGuide: () => { opened++; },
    onDismiss: () => { dismissed++; },
    onOpenHistory: () => { history++; },
    onOpenHidden: () => { hidden++; },
  });
  assert.strictEqual(card.cls, 'card home-guide');
  assert.strictEqual(card.attrs.role, 'region');
  const items = walk(card, (n) => n.cls === 'home-guide-item');
  assert.strictEqual(items.length, 3, '应有三条最常用入口');
  const icons = walk(card, (n) => typeof n.icon === 'string').map((n) => n.icon);
  for (const name of ['search', 'upload', 'star', 'help', 'rotate']) assert.ok(icons.includes(name), '缺图标 ' + name);
  const btnNodes = walk(card, (n) => Object.prototype.hasOwnProperty.call(n, 'btn'));
  assert.strictEqual(btnNodes.length, 2);
  const secondary = btnNodes.find((b) => b.cls === 'btn-sm btn-secondary');
  const primary = btnNodes.find((b) => b.cls === 'btn-sm btn-primary');
  assert.ok(secondary && primary, '主次按钮层级不对');
  secondary.onClick(); primary.onClick();
  assert.strictEqual(opened, 1); assert.strictEqual(dismissed, 1);
  const hint = walk(card, (n) => n.cls === 'home-guide-undo');
  assert.strictEqual(hint.length, 1, '必须有一条误操作撤回说明');
  const links = walk(card, (n) => n.cls === 'home-guide-link');
  assert.strictEqual(links.length, 2, '撤回说明里应有两个可点击入口');
  assert.deepStrictEqual(links.map((l) => l.children[0]), ['home.guideUndoHistory', 'home.guideUndoHidden']);
  links[0].attrs.onclick(); links[1].attrs.onclick();
  assert.strictEqual(history, 1); assert.strictEqual(hidden, 1);
});

t('HG3 有最近使用或收藏记录的老用户不再展示新手卡', () => {
  assert.strictEqual(HG.hasUsage([], []), false);
  assert.strictEqual(HG.hasUsage(['hash-tool'], []), true);
  assert.strictEqual(HG.hasUsage([], ['hash-tool']), true);
  assert.strictEqual(HG.hasUsage(null, null), false);
  assert.strictEqual(HG.hasUsage('x', {}), false);
});

function freshHG() {
  delete require.cache[require.resolve('../lib/home-guide')];
  return require('../lib/home-guide');
}

function makeWin(opts) {
  const o = opts || {};
  const calls = { invoke: [], toasts: [] };
  const w = {
    ui: fakeUi(),
    i18n: { t: (k) => k },
    Channels: o.noChannels ? null : { CHANNELS: { STORE: { GET: 'store:get', SET: 'store:set' } } },
    api: o.noApi ? null : {
      invoke: (ch, ...args) => {
        calls.invoke.push([ch, ...args]);
        if (o.invokeFails) return Promise.reject(new Error('ipc boom'));
        if (ch === 'store:get') {
          if (args[0] === 'onboard.homeGuide') return Promise.resolve(o.raw === undefined ? null : o.raw);
          if (args[0] === 'recents') return Promise.resolve(o.recents || []);
          if (args[0] === 'favorites') return Promise.resolve(o.favorites || []);
        }
        return Promise.resolve(true);
      },
    },
  };
  if (o.noChannels) delete w.Channels;
  if (o.noApi) delete w.api;
  if (o.lazy) w.LazyLib = o.lazy;
  if (o.onboarding) w.Onboarding = o.onboarding;
  if (o.app) w.App = o.app;
  return { w, calls };
}

function makeSlot(opts) {
  const o = opts || {};
  const slot = {
    isConnected: o.isConnected !== false,
    children: [],
    old: o.old || null,
    appendChild(c) { slot.children.push(c); return c; },
    querySelector(sel) { return sel === '.home-guide' ? slot.old : null; },
  };
  return slot;
}

const flush = () => new Promise((r) => setImmediate(r));

t('HG4 mount 空槽/缺 API 时不崩溃也不发请求', async () => {
  const HGm = freshHG();
  HGm.mount(null);
  const { w, calls } = makeWin({ noApi: true });
  global.window = w;
  try {
    const slot = makeSlot();
    HGm.mount(slot);
    await flush();
    assert.strictEqual(calls.invoke.length, 0);
    assert.strictEqual(slot.children.length, 0);
  } finally { delete global.window; }
});

t('HG5 首次挂载：空状态计数 +1、写入一次并追加卡片；重复 mount 复用会话不重复读写', async () => {
  const HGm = freshHG();
  const { w, calls } = makeWin({ raw: null, recents: [], favorites: [] });
  global.window = w;
  try {
    const slot = makeSlot();
    HGm.mount(slot);
    await flush();
    assert.strictEqual(calls.invoke.filter((x) => x[0] === 'store:get').length, 3);
    const sets = calls.invoke.filter((x) => x[0] === 'store:set');
    assert.strictEqual(sets.length, 1);
    assert.strictEqual(sets[0][1], 'onboard.homeGuide');
    assert.deepStrictEqual(sets[0][2], { views: 1, done: false });
    assert.strictEqual(slot.children.length, 1);
    assert.strictEqual(slot.children[0].cls, 'card home-guide');
    const slot2 = makeSlot();
    HGm.mount(slot2);
    await flush();
    assert.strictEqual(slot2.children.length, 1);
    assert.strictEqual(calls.invoke.filter((x) => x[0] === 'store:get').length, 3, '同会话不应重复读 store');
  } finally { delete global.window; }
});

t('HG6 点「知道了」隐藏卡片、写完成态并移除旧节点，之后 mount 不再展示', async () => {
  const HGm = freshHG();
  const { w, calls } = makeWin({ raw: { views: 1, done: false } });
  global.window = w;
  try {
    const old = { removed: 0, remove() { this.removed++; } };
    const slot = makeSlot({ old });
    HGm.mount(slot);
    await flush();
    const card = slot.children[0];
    assert.ok(card);
    const btnNodes = walk(card, (n) => Object.prototype.hasOwnProperty.call(n, 'btn'));
    const primary = btnNodes.find((b) => b.cls === 'btn-sm btn-primary');
    primary.onClick();
    const sets = calls.invoke.filter((x) => x[0] === 'store:set');
    assert.strictEqual(sets.length, 2, '首次计数一次 + 关闭一次');
    assert.deepStrictEqual(sets[1][2], { views: 2, done: true });
    assert.strictEqual(old.removed, 1);
    const slot2 = makeSlot();
    HGm.mount(slot2);
    await flush();
    assert.strictEqual(slot2.children.length, 0);
    assert.strictEqual(calls.invoke.filter((x) => x[0] === 'store:get').length, 3);
  } finally { delete global.window; }
});

t('HG7 有使用记录/已达上限时只标记完成或不展示', async () => {
  let HGm = freshHG();
  let env = makeWin({ raw: null, recents: ['r1'] });
  global.window = env.w;
  try {
    const slot = makeSlot();
    HGm.mount(slot);
    await flush();
    const sets = env.calls.invoke.filter((x) => x[0] === 'store:set');
    assert.strictEqual(sets.length, 1);
    assert.deepStrictEqual(sets[0][2], { views: 0, done: true });
    assert.strictEqual(slot.children.length, 0);
  } finally { delete global.window; }

  HGm = freshHG();
  env = makeWin({ raw: { views: 3, done: false } });
  global.window = env.w;
  try {
    const slot = makeSlot();
    HGm.mount(slot);
    await flush();
    assert.strictEqual(env.calls.invoke.filter((x) => x[0] === 'store:set').length, 0);
    assert.strictEqual(slot.children.length, 0);
  } finally { delete global.window; }
});

t('HG8 卡片按钮动作：打开引导（含懒加载/直调）、打开操作记录、打开隐藏设置', async () => {
  const HGm = freshHG();
  let shown = 0, tool = null, view = null, ensured = null;
  const env = makeWin({
    raw: { views: 0, done: false },
    lazy: { ensure: (g) => { ensured = g; return Promise.resolve(); } },
    onboarding: { show: () => { shown++; } },
    app: { openTool: (id) => { tool = id; }, showView: (v) => { view = v; } },
  });
  global.window = env.w;
  try {
    const slot = makeSlot();
    HGm.mount(slot);
    await flush();
    const card = slot.children[0];
    const btnNodes = walk(card, (n) => Object.prototype.hasOwnProperty.call(n, 'btn'));
    btnNodes.find((b) => b.cls === 'btn-sm btn-secondary').onClick();
    await flush();
    assert.strictEqual(ensured, 'onboarding');
    assert.strictEqual(shown, 1);
    const links = walk(card, (n) => n.cls === 'home-guide-link');
    links[0].attrs.onclick();
    links[1].attrs.onclick();
    assert.strictEqual(tool, 'op-history');
    assert.deepStrictEqual(view, { type: 'settings', section: 'hidden' });
  } finally { delete global.window; }

  /* 无 LazyLib 时直接调用 Onboarding.show；ensure 失败被吞掉 */
  let shown2 = 0;
  const env2 = makeWin({ raw: { views: 0, done: false }, onboarding: { show: () => { shown2++; } } });
  global.window = env2.w;
  try {
    const slot = makeSlot();
    HGm.mount(slot);
    await flush();
    const card = slot.children[0];
    walk(card, (n) => Object.prototype.hasOwnProperty.call(n, 'btn')).find((b) => b.cls === 'btn-sm btn-secondary').onClick();
    assert.strictEqual(shown2, 1);
  } finally { delete global.window; }
});

t('HG9 槽位已脱离文档/接口异常/无法移除旧节点时安全返回', async () => {
  let HGm = freshHG();
  let env = makeWin({ raw: null });
  global.window = env.w;
  try {
    const slot = makeSlot({ isConnected: false });
    HGm.mount(slot);
    await flush();
    assert.strictEqual(slot.children.length, 0);
    assert.strictEqual(env.calls.invoke.filter((x) => x[0] === 'store:set').length, 1, '仍计数一次');
  } finally { delete global.window; }

  /* dismiss 时 querySelector 返回不可移除对象 / 槽位无 querySelector */
  HGm = freshHG();
  env = makeWin({ raw: null });
  global.window = env.w;
  try {
    const slot = { isConnected: true, children: [], appendChild(c) { this.children.push(c); return c; }, querySelector: () => ({}) };
    HGm.mount(slot);
    await flush();
    const card = slot.children[0];
    walk(card, (n) => Object.prototype.hasOwnProperty.call(n, 'btn')).find((b) => b.cls === 'btn-sm btn-primary').onClick();
  } finally { delete global.window; }

  /* invoke 拒绝时 mount 的 catch 吞掉 */
  HGm = freshHG();
  env = makeWin({ invokeFails: true });
  global.window = env.w;
  try {
    const slot = makeSlot();
    HGm.mount(slot);
    await flush();
    assert.strictEqual(slot.children.length, 0);
  } finally { delete global.window; }

  /* 写盘抛错/被拒都不阻断关闭 */
  HGm = freshHG();
  env = makeWin({ raw: null });
  env.w.api.invoke = (ch, ...args) => {
    env.calls.invoke.push([ch, ...args]);
    if (ch === 'store:get') {
      if (args[0] === 'onboard.homeGuide') return Promise.resolve(null);
      return Promise.resolve([]);
    }
    throw new Error('sync set boom');
  };
  global.window = env.w;
  try {
    const slot = makeSlot();
    HGm.mount(slot);
    await flush();
    const card = slot.children[0];
    walk(card, (n) => Object.prototype.hasOwnProperty.call(n, 'btn')).find((b) => b.cls === 'btn-sm btn-primary').onClick();
  } finally { delete global.window; }
});

done();