'use strict';
/* 首页新手引导卡（lib/home-guide.js）的行为测试。 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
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

done();