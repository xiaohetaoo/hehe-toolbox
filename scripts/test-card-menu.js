'use strict';
/* lib/card-menu.js 的行为测试（纯 require + 假 window，不读源码文本、不起 DOM）。
 *
 * ============ 锁的是什么 ============
 * 这个模块管三件事：隐藏集合的清洗与读写、失败回滚、对外的过滤谓词。
 * 最容易出错且后果最隐蔽的是「写盘失败却把内存状态留下了」——
 * 界面上卡片消失了、重启后又回来，用户只会觉得功能时灵时不灵。
 * 所以这里用假的 api.invoke 精确构造成功/失败两条路径。
 *
 * 【为什么不测 DOM】decorate / openMenu / openHelp 需要真 document；
 * 本项目没有 jsdom 依赖，起 Electron 做 E2E 又慢又依赖环境。
 * 这三处的结构正确性由 test-tool-i18n / test-ui-consistency / test-click-sweep
 * 一类的既有守卫与人工巡检覆盖，这里只锁「无 DOM 时不抛错」这条底线。
 */
const assert = require('assert');
const path = require('path');

let pass = 0, fail = 0;
/* 用例里有异步的（写盘要 await 假 invoke），所以按顺序 await 着跑：
 * 同步 try/catch 会在断言真正执行之前就把用例记成通过。 */
const tests = [];
const t = (name, fn) => tests.push({ name, fn });

const MOD = path.join(__dirname, '..', 'lib', 'card-menu.js');

/** 造一个假 window 并重新加载模块（模块状态是模块级的，每个用例要干净）。 */
function fresh(opts = {}) {
  const calls = [];
  const toasts = [];
  const refreshed = [];
  let getCount = 0;
  const win = {
    Channels: { CHANNELS: { STORE: { GET: 'store:get', SET: 'store:set' } } },
    addEventListener() {},
    removeEventListener() {},
    innerWidth: 1280,
    innerHeight: 800,
    i18n: { lang: 'zh', t: (k, v) => (v ? k + ':' + JSON.stringify(v) : k) },
    api: {
      invoke: (ch, key, val) => {
        calls.push({ ch, key, val });
        if (opts.reject) return Promise.reject(new Error('磁盘满了'));
        /* rejectGetOnce：只有第一次 store:get 失败（模拟启动时读盘失败、
         * 之后恢复正常）—— 用来验「读失败后写盘前必须重读」。 */
        if (opts.rejectGetOnce && ch === 'store:get' && ++getCount === 1) {
          return Promise.reject(new Error('读盘失败'));
        }
        if (ch === 'store:get') return Promise.resolve(opts.stored === undefined ? [] : opts.stored);
        return Promise.resolve(true);
      },
      errText: (e) => String(e && e.message || e),
    },
    ui: { toast: (msg, type) => toasts.push({ msg, type }) },
    App: { refresh: () => refreshed.push(1) },
    Registry: { get: (id) => ({ id, name: '工具' + id, nameEn: 'Tool ' + id, desc: 'd' }), toolName: (x) => x.name, toolDesc: (x) => x.desc },
  };
  global.window = win;
  delete require.cache[require.resolve(MOD)];
  const mod = require(MOD);
  return { mod, win, calls, toasts, refreshed };
}

t('CM1 清洗：只留字符串、去空串与重复，非数组按空处理', () => {
  const { mod } = fresh();
  assert.deepStrictEqual(mod.setHiddenList(['a', null, 42, '', 'a', { x: 1 }, 'b']), ['a', 'b']);
  assert.strictEqual(mod.isHidden('a'), true);
  assert.strictEqual(mod.isHidden('b'), true);
  assert.strictEqual(mod.isHidden('c'), false);
  assert.strictEqual(mod.isHidden(42), false);
  assert.deepStrictEqual(mod.setHiddenList('不是数组'), []);
  assert.deepStrictEqual(mod.setHiddenList(undefined), []);
  assert.strictEqual(mod.isHidden('a'), false, '重设为空后还认为 a 被隐藏');
});

t('CM2 过滤谓词：隐藏的剔除、空项剔除', () => {
  const { mod } = fresh();
  mod.setHiddenList(['a']);
  const list = [{ id: 'a' }, { id: 'b' }, null, { id: 'c' }];
  assert.deepStrictEqual(mod.filterTools(list).map((x) => x.id), ['b', 'c']);
  assert.deepStrictEqual(mod.filterTools('不是数组'), []);
  assert.strictEqual(mod.toolVisible({ id: 'a' }), false);
  assert.strictEqual(mod.toolVisible({ id: 'b' }), true);
  assert.strictEqual(mod.toolVisible(null), false);
});

t('CM3 load()：走 store:get，读到坏数据也清洗；读失败当没有隐藏', async () => {
  const ok = fresh({ stored: ['x', 7, 'x', 'y'] });
  const ids = await ok.mod.load();
  assert.deepStrictEqual(ids, ['x', 'y']);
  assert.deepStrictEqual(ok.calls[0], { ch: 'store:get', key: 'hiddenTools', val: [] });
  assert.strictEqual(ok.mod.isLoaded(), true);

  const bad = fresh({ reject: true });
  assert.deepStrictEqual(await bad.mod.load(), []);
  assert.strictEqual(bad.mod.isLoaded(), true, '读失败也要标记已加载，否则会一直重试');
});

t('CM3b 读失败后写盘前必须重读，不能把磁盘上的隐藏列表覆盖掉（2026-12-10）', async () => {
  /* 锁的是：load() 读失败时内存里的 hidden 是空的，之后用户隐藏一张卡，
   * 直接写盘会把磁盘上真正的隐藏列表（可能 20 条）整个覆盖成只有这一条 ——
   * 用户只是隐藏了一张卡，却悄悄丢掉了之前隐藏的所有卡。 */
  const { mod, calls, toasts } = fresh({ rejectGetOnce: true, stored: ['x', 'y'] });
  assert.deepStrictEqual(await mod.load(), [], '读失败应按「没有隐藏」渲染');
  assert.strictEqual(mod.isHidden('x'), false);

  assert.strictEqual(await mod.hideTool({ id: 'a' }), true, '重读成功后应当能正常隐藏');
  const set = calls.find((c) => c.ch === 'store:set');
  assert.deepStrictEqual(set, { ch: 'store:set', key: 'hiddenTools', val: ['x', 'y', 'a'] },
    '写盘内容没有带上磁盘上原有的隐藏项');
  assert.deepStrictEqual(mod.hiddenIds(), ['x', 'y', 'a']);
  assert.strictEqual(toasts.filter((x) => x.type === 'error').length, 0);
});

t('CM3c 读失败且重读也失败 → 拒绝写盘并报错（宁可不改也不能覆盖）', async () => {
  const { mod, calls, toasts } = fresh({ reject: true });
  await mod.load();
  assert.strictEqual(await mod.hideTool({ id: 'a' }), false, '读不到却仍然写了盘');
  assert.strictEqual(calls.some((c) => c.ch === 'store:set'), false, '不该有任何写盘');
  assert.deepStrictEqual(mod.hiddenIds(), [], '内存里不该留下隐藏项');
  assert.ok(toasts.some((x) => x.type === 'error'), '没有报错提示');
});

t('CM4 hideTool：写盘成功才改内存，并通知监听器与界面刷新', async () => {
  const { mod, calls, toasts, refreshed } = fresh();
  const seen = [];
  mod.onChange((ids) => seen.push(ids));
  assert.strictEqual(await mod.hideTool({ id: 'a' }), true);
  assert.deepStrictEqual(mod.hiddenIds(), ['a']);
  const set = calls.find((c) => c.ch === 'store:set');
  assert.deepStrictEqual(set, { ch: 'store:set', key: 'hiddenTools', val: ['a'] });
  assert.strictEqual(toasts.length, 1);
  assert.deepStrictEqual(seen, [['a']]);
  assert.strictEqual(refreshed.length, 1, '隐藏后界面没有刷新');
  /* 重复隐藏同一个：不重复写盘。 */
  const before = calls.length;
  assert.strictEqual(await mod.hideTool({ id: 'a' }), false);
  assert.strictEqual(calls.length, before);
});

t('CM5 hideTool：写盘失败必须回滚内存并报错', async () => {
  const { mod, toasts, refreshed } = fresh({ reject: true });
  assert.strictEqual(await mod.hideTool({ id: 'a' }), false);
  assert.deepStrictEqual(mod.hiddenIds(), [], '写盘失败后内存里还留着隐藏项');
  assert.strictEqual(toasts.length, 1);
  assert.strictEqual(toasts[0].type, 'error');
  assert.strictEqual(refreshed.length, 0, '失败的隐藏不该刷新界面');
});

t('CM6 restoreTool / restoreAll：只移除目标，失败同样回滚', async () => {
  const ok = fresh();
  ok.mod.setHiddenList(['a', 'b', 'c']);
  assert.strictEqual(await ok.mod.restoreTool('b'), true);
  assert.deepStrictEqual(ok.mod.hiddenIds(), ['a', 'c']);
  assert.strictEqual(await ok.mod.restoreTool('不存在'), false);
  assert.strictEqual(await ok.mod.restoreAll(), true);
  assert.deepStrictEqual(ok.mod.hiddenIds(), []);

  const bad = fresh({ reject: true });
  bad.mod.setHiddenList(['a', 'b']);
  assert.strictEqual(await bad.mod.restoreTool('a'), false);
  assert.deepStrictEqual(bad.mod.hiddenIds(), ['a', 'b'], '恢复失败后内存被改掉了');
  assert.strictEqual(await bad.mod.restoreAll(), false);
  assert.deepStrictEqual(bad.mod.hiddenIds(), ['a', 'b']);
});

t('CM7 无 DOM / 无 ui 时不抛错（模块在 Node 里也要能 require）', () => {
  const { mod } = fresh();
  delete global.window;   // 模拟纯 Node 环境
  assert.doesNotThrow(() => mod.closeMenu());
  const card = { dataset: {}, appendChild() {}, addEventListener() {} };
  assert.strictEqual(mod.decorate(card, { id: 'a' }), card);
  assert.strictEqual(mod.openMenu(1, 2, [{ label: 'x', run() {} }]), null);
  assert.strictEqual(mod.openHelp({ id: 'a' }), null);
  assert.doesNotThrow(() => mod.renderHiddenSection(null));
  assert.deepStrictEqual(mod.hiddenIds(), []);
});

t('CM8 浏览器环境挂 window.CardMenu 与 window.toolVisible', () => {
  const { mod, win } = fresh();
  assert.strictEqual(win.CardMenu, mod);
  assert.strictEqual(typeof win.toolVisible, 'function');
  mod.setHiddenList(['a']);
  assert.strictEqual(win.toolVisible({ id: 'a' }), false);
  assert.strictEqual(win.toolVisible({ id: 'b' }), true);
});

/* ---- CM9：DOM 路径用最小假 DOM 跑一遍 ----
 * decorate / openMenu / openHelp / renderHiddenSection 是这个模块里唯一碰 DOM 的四个入口，
 * 也是最容易写错（拼错属性名、漏 appendChild）的地方。项目没有 jsdom 依赖，
 * 这里手搓一个只实现「这几个入口用到的方法」的假元素：
 * 不追求真实渲染，只保证「调用链不抛错 + 结构符合预期」。
 */
function fakeDom() {
  /* 先声明再赋值：mk 里的 focus() 要回写 doc.activeElement，
   * 而 doc 在 mk 之后才创建；写成 const 会有暂时性死区问题。 */
  let doc = null;
  const mk = (tag) => ({
    tagName: String(tag).toUpperCase(), className: '', dataset: {}, style: {},
    children: [], listeners: {}, attrs: {}, tabIndex: -1, parentNode: null,
    appendChild(c) {
      if (c == null) return c;
      /* 真实 h() 会把字符串包成文本节点；这里包一个只有 textContent 的壳，
       * 否则严格模式下给字符串赋 parentNode 会直接抛 TypeError。 */
      const node = (typeof c === 'string' || typeof c === 'number')
        ? { textContent: String(c), parentNode: null }
        : c;
      this.children.push(node);
      node.parentNode = this;
      return node;
    },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); return c; },
    remove() { if (this.parentNode) this.parentNode.removeChild(this); },
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
    removeEventListener(type, fn) {
      const a = this.listeners[type] || [];
      const i = a.indexOf(fn);
      if (i >= 0) a.splice(i, 1);
    },
    fire(type, ev) { (this.listeners[type] || []).slice().forEach((fn) => fn(ev || {})); },
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k]; },
    contains(n) { for (let p = n; p; p = p.parentNode) if (p === this) return true; return false; },
    focus() { if (doc) doc.activeElement = this; },
    getBoundingClientRect() { return { width: 180, height: 80, top: 0, left: 0 }; },
    get childNodes() { return this.children; },
    set innerHTML(v) { if (v === '') this.children = []; },
    get innerHTML() { return ''; },
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      contains(c) { return this._set.has(c); },
    },
  });
  doc = {
    body: mk('body'), activeElement: null, listeners: {},
    createElement: mk,
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
    removeEventListener(type, fn) {
      const a = this.listeners[type] || [];
      const i = a.indexOf(fn);
      if (i >= 0) a.splice(i, 1);
    },
  };
  return doc;
}

t('CM9 DOM 路径：decorate 挂问号与右键菜单，菜单项真的能触发动作', async () => {
  const { mod, win } = fresh();
  const doc = fakeDom();
  global.document = doc;
  const fired = [];
  win.ui = {
    div: (cls, ...ch) => { const e = doc.createElement('div'); e.className = cls; ch.forEach((c) => e.appendChild(c)); return e; },
    h: (tag, attrs, ...ch) => {
      const e = doc.createElement(tag);
      if (attrs && attrs.class) e.className = attrs.class;
      ch.forEach((c) => e.appendChild(c));
      return e;
    },
    icon: (name) => { const e = doc.createElement('span'); e.className = 'icon'; e.iconName = name; return e; },
    btn: (text, cls, onClick, iconName) => {
      const e = doc.createElement('button');
      e.className = 'btn ' + cls;
      e.textContent = text;
      e.iconName = iconName;
      e.addEventListener('click', onClick);
      return e;
    },
    makeButtonLike: (el, label) => { el.setAttribute('role', 'button'); el.tabIndex = 0; el.setAttribute('aria-label', label); },
    focusable: (el) => { el.className += ' kb-focusable'; },
    toast: (msg, type) => fired.push({ msg, type }),
    modal: ({ title, body, foot }) => {
      const md = { title, body, foot, closed: false, close() { this.closed = true; } };
      fired.push({ modal: md });
      return md;
    },
  };
  win.ToolHelp = { has: (id) => id === 'img-compress', get: () => '说明正文' };
  win.innerWidth = 1280;
  win.innerHeight = 800;

  const card = doc.createElement('div');
  mod.decorate(card, { id: 'img-compress' });
  assert.strictEqual(card.dataset.toolId, 'img-compress', '没写 toolId 数据属性');
  /* focusable() 会往 className 上追加 kb-focusable，所以按包含关系找。 */
  const help = card.children.find((c) => String(c.className).includes('tc-help'));
  assert.ok(help, '卡片上没有问号图标');
  assert.strictEqual(help.attrs['aria-label'], 'card.help');
  assert.ok(card.classList.contains('has-help'), '没给卡片加 has-help 类，名称不会给问号让位');
  /* 幂等：重复 decorate 不挂第二份。 */
  mod.decorate(card, { id: 'img-compress' });
  assert.strictEqual(card.children.filter((c) => String(c.className).includes('tc-help')).length, 1);

  /* 点问号 → 说明弹窗，且不冒泡到卡片（否则会同时打开工具）。 */
  let bubbled = 0;
  card.addEventListener('click', () => { bubbled++; });
  help.fire('click', { stopPropagation() { this.stopped = true; } });
  assert.strictEqual(bubbled, 0, '点问号把卡片的点击也带起来了');
  const md = fired.find((x) => x.modal);
  assert.ok(md, '没有打开说明弹窗');
  assert.strictEqual(md.modal.title, '工具img-compress');
  assert.ok(md.modal.body.children.some((c) => c.className === 'tool-help-text'), '弹窗里没有说明正文块');

  /* 右键 → 两项菜单，隐藏项真的把工具藏起来。 */
  card.fire('contextmenu', { preventDefault() { this.prevented = true; }, clientX: 900, clientY: 700, target: card });
  const menu = doc.body.children.find((c) => c.className === 'ctx-menu');
  assert.ok(menu, '右键没有弹出菜单');
  assert.strictEqual(menu.children.length, 2, '菜单项不是两个');
  assert.strictEqual(menu.children[0].attrs.role, 'menuitem');
  assert.strictEqual(menu.children[1].className.includes('danger'), true, '隐藏项没有危险色');
  assert.strictEqual(doc.activeElement, menu.children[0], '菜单打开后焦点没进第一项');
  menu.children[1].fire('click');
  assert.strictEqual(mod.isHidden('img-compress'), true, '点「隐藏卡片」后没有隐藏');
  assert.strictEqual(doc.body.children.includes(menu), false, '点完菜单项菜单没关');

  /* 设置页分区：隐藏项能画出来，恢复按钮能把它拿回来。 */
  const body = doc.createElement('div');
  mod.renderHiddenSection(body);
  assert.ok(body.children.length >= 2, '设置分区是空的');
  const row = body.children.find((c) => c.className === 'hidden-list').children[0];
  assert.strictEqual(row.className, 'hidden-row');
  const restoreBtn = row.children.find((c) => c.tagName === 'BUTTON');
  restoreBtn.fire('click');
  await new Promise((r) => setTimeout(r, 0));
  assert.strictEqual(mod.isHidden('img-compress'), false, '点恢复后仍然是隐藏的');

  delete global.document;
});

t('CM10 右键菜单：焦点不在菜单项上时，↑ 从最后一项开始', () => {
  const { mod } = fresh();
  const doc = fakeDom();
  global.document = doc;
  const win = global.window;
  win.ui = {
    div: (cls, ...ch) => { const e = doc.createElement('div'); e.className = cls; ch.forEach((c) => e.appendChild(c)); return e; },
    h: (tag, attrs, ...ch) => { const e = doc.createElement(tag); if (attrs && attrs.class) e.className = attrs.class; ch.forEach((c) => e.appendChild(c)); return e; },
    icon: () => { const e = doc.createElement('span'); e.className = 'icon'; return e; },
    btn: (text, cls, onClick, iconName) => {
      const e = doc.createElement('button');
      e.className = 'btn ' + cls;
      e.textContent = text;
      e.iconName = iconName;
      e.addEventListener('click', onClick);
      return e;
    },
    makeButtonLike: (el, label) => { el.setAttribute('role', 'button'); el.tabIndex = 0; el.setAttribute('aria-label', label); },
    focusable: (el) => { el.className += ' kb-focusable'; },
    toast: () => {},
  };
  win.Registry = { get: (id) => ({ id, name: '工具' + id, nameEn: 'Tool ' + id, desc: 'd' }), toolName: (x) => x.name, toolDesc: (x) => x.desc };
  const card = doc.createElement('div');
  mod.decorate(card, { id: 'a' });
  card.fire('contextmenu', { preventDefault() {}, clientX: 10, clientY: 10, target: card });
  const menu = doc.body.children.find((c) => c.className === 'ctx-menu');
  assert.ok(menu, '右键没有弹出菜单');
  /* 模拟点了菜单空白处：焦点落到 body，不在任何一行上。 */
  doc.activeElement = doc.body;
  doc.listeners.keydown.forEach((fn) => fn({ key: 'ArrowUp', preventDefault() {} }));
  assert.strictEqual(doc.activeElement, menu.children[menu.children.length - 1], '↑ 没有落到最后一项');
  doc.activeElement = doc.body;
  doc.listeners.keydown.forEach((fn) => fn({ key: 'ArrowDown', preventDefault() {} }));
  assert.strictEqual(doc.activeElement, menu.children[0], '↓ 没有落到第一项');
  mod.closeMenu();
  delete global.document;
});

(async () => {
  for (const { name, fn } of tests) {
    try { await fn(); console.log('PASS  ' + name); pass++; }
    catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
  }
  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
