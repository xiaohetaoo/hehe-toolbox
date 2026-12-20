'use strict';
/* 卡片拖拽的**行为**测试（假 DOM + 假指针事件）。
 *
 * ============ 为什么要有这个文件 ============
 * 拖拽一直只有源码断言（test-sort-tools-wiring.js 的 CD1–CD14），
 * 而源码断言只能证明"写了 pointermove"，证明不了"移动真的有人听"。
 * 实际上 pointermove 原来只在 beginDrag() 里挂到 document 上，
 * 而 beginDrag 只能由 onPointerMove 触发 —— 第一次移动没有任何监听器，
 * 整条拖拽链（阈值判定 / 占位块 / 让位 / 落位 / onReorder）一次都没跑过。
 * 源码断言全绿，用户看到的却是"拖拽改顺序没做"。
 *
 * 这里用一套最小假 DOM 把真实流程跑一遍：按下 → 移动过阈值 → 拖到别处 → 松手，
 * 断言 onReorder 收到的 id 序、DOM 顺序、占位块清理、拖完那一次 click 被吞掉，
 * 以及"点问号/星标不触发拖拽""没按键的移动不会把卡片拿起"。
 *
 * 假 DOM 的布局模型：默认一行排开，第 i 个孩子 left = 10 + i*210，宽 200 高 80；
 * 传 cols 后按多行网格排（列宽 210、行高 90）。不在网格里的元素（被拖起来的卡片）返回固定 rect。
 */
const assert = require('assert');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

/* ------------------------------------------------------------------ 假 DOM */
function makeDoc() {
  const listenersOf = (node) => node._listeners || (node._listeners = []);

  function addListener(node, type, fn, capture) {
    const c = !!capture;
    const ls = listenersOf(node);
    /* 与浏览器一致：同 (type, fn, capture) 的重复注册被忽略 */
    if (ls.some((l) => l.type === type && l.fn === fn && l.capture === c)) return;
    ls.push({ type, fn, capture: c });
  }
  function removeListener(node, type, fn, capture) {
    const c = !!capture;
    node._listeners = listenersOf(node).filter((l) => !(l.type === type && l.fn === fn && l.capture === c));
  }

  function makeEl(tag, cls) {
    const el = {
      tagName: tag,
      className: cls || '',
      dataset: {},
      style: {},
      children: [],
      parentElement: null,
      offsetWidth: 0,
      _listeners: [],
      _rect: null,
    };
    const tokens = () => String(el.className).split(/\s+/).filter(Boolean);
    el.classList = {
      add: (c) => { if (!tokens().includes(c)) el.className = tokens().concat(c).join(' '); },
      remove: (c) => { el.className = tokens().filter((x) => x !== c).join(' '); },
      contains: (c) => tokens().includes(c),
    };
    const detach = (child) => {
      const p = child.parentElement;
      if (!p) return;
      const i = p.children.indexOf(child);
      if (i >= 0) p.children.splice(i, 1);
      child.parentElement = null;
    };
    el.appendChild = (child) => {
      detach(child);
      el.children.push(child);
      child.parentElement = el;
      return child;
    };
    el.insertBefore = (child, ref) => {
      detach(child);
      const i = ref ? el.children.indexOf(ref) : -1;
      if (i < 0) el.children.push(child); else el.children.splice(i, 0, child);
      child.parentElement = el;
      return child;
    };
    el.remove = () => { detach(el); };
    el.addEventListener = (type, fn, capture) => addListener(el, type, fn, capture);
    el.removeEventListener = (type, fn, capture) => removeListener(el, type, fn, capture);
    el.querySelectorAll = (sel) => {
      const want = sel.charAt(0) === '.' ? sel.slice(1) : sel;
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          if (String(c.className).split(/\s+/).includes(want)) out.push(c);
          walk(c);
        }
      };
      walk(el);
      return out;
    };
    el.closest = (sel) => {
      const want = sel.charAt(0) === '.' ? sel.slice(1) : sel;
      let n = el;
      while (n) {
        if (String(n.className || '').split(/\s+/).includes(want)) return n;
        n = n.parentElement;
      }
      return null;
    };
    el.getBoundingClientRect = () => {
      if (el._rect) return el._rect;
      const p = el.parentElement;
      if (p && p._isGrid) {
        const i = p.children.indexOf(el);
        const cols = p._cols || Math.max(1, p.children.length);
        const col = i % cols;
        const row = Math.floor(i / cols);
        const left = 10 + col * 210;
        const top = (p._rowTop || 0) + row * 90;
        return { left, top, width: 200, height: 80, right: left + 200, bottom: top + 80 };
      }
      return { left: 0, top: 0, width: 200, height: 80, right: 200, bottom: 80 };
    };
    return el;
  }

  const doc = {
    _listeners: [],
    createElement: (tag) => makeEl(tag, ''),
    addEventListener: (type, fn, capture) => addListener(doc, type, fn, capture),
    removeEventListener: (type, fn, capture) => removeListener(doc, type, fn, capture),
  };
  doc.body = makeEl('body', '');

  /* 事件派发：捕获（document→父）→ 目标 → 冒泡（父→document），尊重 stopPropagation */
  function fire(target, type, props) {
    const ev = Object.assign({
      type,
      target,
      defaultPrevented: false,
      _stop: false,
      stopPropagation() { this._stop = true; },
      preventDefault() { this.defaultPrevented = true; },
    }, props || {});
    const chain = [];
    for (let n = target; n; n = n.parentElement) chain.unshift(n);
    chain.unshift(doc);
    const run = (node, capture) => {
      for (const l of (node._listeners || []).slice()) {
        if (l.type !== type || l.capture !== capture) continue;
        if (ev._stop) return;
        l.fn(ev);
      }
    };
    for (let i = 0; i < chain.length - 1; i++) { run(chain[i], true); if (ev._stop) return ev; }
    run(target, true);
    run(target, false);
    if (ev._stop) return ev;
    for (let i = chain.length - 2; i >= 0; i--) { run(chain[i], false); if (ev._stop) return ev; }
    return ev;
  }

  return { doc, makeEl, fire };
}

/* 搭一个网格：n 张卡片，id 为 a/b/c…，可选带问号/星标子元素 */
function makeGrid(env, ids, opts) {
  const grid = env.makeEl('div', 'tool-grid');
  grid._isGrid = true;
  if (opts && opts.cols) grid._cols = opts.cols;
  const cards = {};
  for (const id of ids) {
    const card = env.makeEl('div', 'tool-card');
    card.dataset.toolId = id;
    cards[id] = card;
    grid.appendChild(card);
  }
  env.doc.body.appendChild(grid);
  return { grid, cards };
}

function addChild(env, parent, cls) {
  const child = env.makeEl('div', cls);
  parent.appendChild(child);
  return child;
}

const order = (grid) => grid.querySelectorAll('.tool-card').map((c) => c.dataset.toolId);

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

/* 每个用例都要干净的模块级状态：card-drag 的 session/dragging 是模块级的 */
function fresh() {
  delete global.document;
  const env = makeDoc();
  global.document = env.doc;
  delete require.cache[require.resolve(path.join(ROOT, 'js', 'card-drag.js'))];
  require(path.join(ROOT, 'js', 'card-drag.js'));
  return env;
}

t('DF1 按下→移动过阈值→拖到末尾→松手，onReorder 收到新顺序', () => {
  const env = fresh();
  const { grid, cards } = makeGrid(env, ['a', 'b', 'c']);
  const got = [];
  const h = global.CardDrag.attach(grid, { onReorder: (ids) => got.push(ids) });
  assert.ok(h && typeof h.destroy === 'function', 'attach 没有返回句柄');

  env.fire(cards.a, 'pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: 100, clientY: 40 });
  /* 第一次移动就过了阈值（dx=20 > 4）：这一步原来没有任何监听器，拖拽就是死在这里 */
  env.fire(cards.a, 'pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 120, clientY: 40 });
  assert.ok(cards.a.classList.contains('tool-card-dragging'), '过了阈值却没有进入拖拽态');
  assert.strictEqual(cards.a.parentElement, env.doc.body, '被拖的卡片没有挪到 body 下');
  assert.ok(env.doc.body.classList.contains('card-dragging-active'), 'body 没有加禁止选中类');

  env.fire(cards.a, 'pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 700, clientY: 40 });
  env.fire(cards.a, 'pointerup', { pointerId: 1, pointerType: 'mouse', buttons: 0, clientX: 700, clientY: 40 });

  assert.deepStrictEqual(got, [['b', 'c', 'a']], 'onReorder 收到的顺序不对：' + JSON.stringify(got));
  assert.deepStrictEqual(order(grid), ['b', 'c', 'a'], 'DOM 顺序没有跟着变');
  assert.strictEqual(grid.querySelectorAll('.tool-card-placeholder').length, 0, '占位块没有清掉');
  assert.ok(!cards.a.classList.contains('tool-card-dragging'), '拖拽态没有摘掉');
  assert.ok(!env.doc.body.classList.contains('card-dragging-active'), 'body 的禁止选中类没有摘掉');
  assert.strictEqual(cards.a.parentElement, grid, '卡片没有回到网格');
  h.destroy();
});

t('DF2 拖完那一次 click 被吞掉（不会顺带打开工具），只吞一次', () => {
  const env = fresh();
  const { grid, cards } = makeGrid(env, ['a', 'b', 'c']);
  let opened = 0;
  for (const id of ['a', 'b', 'c']) cards[id].addEventListener('click', () => { opened++; });
  const h = global.CardDrag.attach(grid, { onReorder: () => {} });

  env.fire(cards.a, 'pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: 100, clientY: 40 });
  env.fire(cards.a, 'pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 120, clientY: 40 });
  env.fire(cards.a, 'pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 700, clientY: 40 });
  env.fire(cards.a, 'pointerup', { pointerId: 1, pointerType: 'mouse', buttons: 0, clientX: 700, clientY: 40 });

  env.fire(cards.a, 'click', {});
  assert.strictEqual(opened, 0, '拖完松手的那一次 click 没有被吞掉，工具会被顺带打开');
  env.fire(cards.a, 'click', {});
  assert.strictEqual(opened, 1, '第二次 click 不该被吞（只吞一次）');
  h.destroy();
});

t('DF3 普通点击（按下不移动就松手）不会被吞，工具照常打开', () => {
  const env = fresh();
  const { grid, cards } = makeGrid(env, ['a', 'b', 'c']);
  let opened = 0;
  cards.b.addEventListener('click', () => { opened++; });
  const got = [];
  const h = global.CardDrag.attach(grid, { onReorder: (ids) => got.push(ids) });

  env.fire(cards.b, 'pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: 300, clientY: 40 });
  env.fire(cards.b, 'pointerup', { pointerId: 1, pointerType: 'mouse', buttons: 0, clientX: 300, clientY: 40 });
  env.fire(cards.b, 'click', {});

  assert.strictEqual(opened, 1, '普通点击被吞掉了');
  assert.deepStrictEqual(got, [], '没拖动不该触发 onReorder');
  assert.deepStrictEqual(order(grid), ['a', 'b', 'c'], '顺序不该变');
  h.destroy();
});

t('DF4 点在问号上按下再移动，不会开始拖拽', () => {
  const env = fresh();
  const { grid, cards } = makeGrid(env, ['a', 'b', 'c']);
  const help = addChild(env, cards.a, 'tc-help');
  const got = [];
  const h = global.CardDrag.attach(grid, { onReorder: (ids) => got.push(ids) });

  env.fire(help, 'pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: 180, clientY: 20 });
  env.fire(help, 'pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 700, clientY: 40 });
  env.fire(help, 'pointerup', { pointerId: 1, pointerType: 'mouse', buttons: 0, clientX: 700, clientY: 40 });

  assert.deepStrictEqual(got, [], '从问号按下的移动触发了拖拽');
  assert.ok(!cards.a.classList.contains('tool-card-dragging'), '卡片被拿起了');
  assert.deepStrictEqual(order(grid), ['a', 'b', 'c'], '顺序不该变');
  h.destroy();
});

t('DF5 点在星标上按下再移动，不会开始拖拽', () => {
  const env = fresh();
  const { grid, cards } = makeGrid(env, ['a', 'b', 'c']);
  const star = addChild(env, cards.a, 'tc-star');
  const got = [];
  const h = global.CardDrag.attach(grid, { onReorder: (ids) => got.push(ids) });

  env.fire(star, 'pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: 190, clientY: 20 });
  env.fire(star, 'pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 700, clientY: 40 });
  env.fire(star, 'pointerup', { pointerId: 1, pointerType: 'mouse', buttons: 0, clientX: 700, clientY: 40 });

  assert.deepStrictEqual(got, [], '从星标按下的移动触发了拖拽');
  assert.deepStrictEqual(order(grid), ['a', 'b', 'c'], '顺序不该变');
  h.destroy();
});

t('DF6 按下后直接松手，之后没按键的移动不会把卡片"拿起"', () => {
  const env = fresh();
  const { grid, cards } = makeGrid(env, ['a', 'b', 'c']);
  const got = [];
  const h = global.CardDrag.attach(grid, { onReorder: (ids) => got.push(ids) });

  /* 按下 → 不移动 → 松手（普通点击） */
  env.fire(cards.a, 'pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: 100, clientY: 40 });
  env.fire(cards.a, 'pointerup', { pointerId: 1, pointerType: 'mouse', buttons: 0, clientX: 100, clientY: 40 });
  /* 之后只是把鼠标划过网格（buttons=0） */
  env.fire(cards.b, 'pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 0, clientX: 600, clientY: 40 });

  assert.ok(!cards.a.classList.contains('tool-card-dragging'), '没按键却被拿起了');
  assert.strictEqual(cards.a.parentElement, grid, '卡片被挪出了网格');
  assert.deepStrictEqual(got, [], '没按键却触发了 onReorder');
  h.destroy();
});

t('DF7 destroy() 之后不再响应拖拽，且残留状态被清掉', () => {
  const env = fresh();
  const { grid, cards } = makeGrid(env, ['a', 'b', 'c']);
  const got = [];
  const h = global.CardDrag.attach(grid, { onReorder: (ids) => got.push(ids) });

  env.fire(cards.a, 'pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: 100, clientY: 40 });
  env.fire(cards.a, 'pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 120, clientY: 40 });
  assert.ok(cards.a.classList.contains('tool-card-dragging'), '前置：应该已进入拖拽态');
  h.destroy();
  assert.ok(!env.doc.body.classList.contains('card-dragging-active'), 'destroy 没有摘掉 body 的禁止选中类');

  /* 再来一次完整的按下/移动/松手：不该有任何效果 */
  env.fire(cards.b, 'pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: 300, clientY: 40 });
  env.fire(cards.b, 'pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 700, clientY: 40 });
  env.fire(cards.b, 'pointerup', { pointerId: 1, pointerType: 'mouse', buttons: 0, clientX: 700, clientY: 40 });
  assert.deepStrictEqual(got, [], 'destroy 之后还在响应拖拽');
});

t('DF8 收藏页拖拽只重排可见收藏，隐藏项留在原索引', () => {
  const env = fresh();
  const { grid, cards } = makeGrid(env, ['a', 'b', 'c']);
  const calls = [];
  global.App = {
    state: { favorites: ['a', 'b', 'c', 'hidden'] },
    onCleanup: () => {},
    refresh: () => {},
  };
  global.Channels = { CHANNELS: { STORE: { SET: 'store:set' } } };
  global.api = { invoke: (ch, key, list) => { calls.push({ ch, key, list }); return Promise.resolve(); } };
  const h = global.CardDrag.attachFavorites(grid);
  assert.ok(h && typeof h.destroy === 'function', 'attachFavorites 没有返回句柄');

  env.fire(cards.a, 'pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: 100, clientY: 40 });
  env.fire(cards.a, 'pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 120, clientY: 40 });
  env.fire(cards.a, 'pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 700, clientY: 40 });
  env.fire(cards.a, 'pointerup', { pointerId: 1, pointerType: 'mouse', buttons: 0, clientX: 700, clientY: 40 });

  assert.deepStrictEqual(global.App.state.favorites, ['b', 'c', 'a', 'hidden'],
    '收藏顺序没有重排或把隐藏项挤掉：' + JSON.stringify(global.App.state.favorites));
  assert.deepStrictEqual(calls.map((x) => x.key), ['favorites'], '没有持久化 favorites');
  assert.deepStrictEqual(calls[0].list, ['b', 'c', 'a', 'hidden'], '写盘顺序不对');
  h.destroy();
  delete global.App; delete global.api; delete global.Channels;
});

t('DF9 拖拽中途 destroy：卡片要换回占位块，不能永久留在 body', () => {
  const env = fresh();
  const { grid, cards } = makeGrid(env, ['a', 'b', 'c']);
  const h = global.CardDrag.attach(grid, { onReorder: () => {} });

  env.fire(cards.a, 'pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: 100, clientY: 40 });
  env.fire(cards.a, 'pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 120, clientY: 40 });
  assert.strictEqual(cards.a.parentElement, env.doc.body, '前置：卡片应该已被拿到 body 下');
  h.destroy();

  assert.strictEqual(cards.a.parentElement, grid, 'destroy 后卡片没有回到网格');
  assert.ok(!cards.a.classList.contains('tool-card-dragging'), 'destroy 后还留着拖拽态样式');
  assert.strictEqual(grid.querySelectorAll('.tool-card-placeholder').length, 0, 'destroy 后占位块没有清掉');
  assert.deepStrictEqual(order(grid), ['a', 'b', 'c'], 'destroy 后卡片顺序被破坏');
});

t('DF10 只有挂了拖拽的网格才标记 card-drag-enabled', () => {
  const env = fresh();
  const { grid } = makeGrid(env, ['a', 'b']);
  assert.ok(!grid.classList.contains('card-drag-enabled'), '前置：未绑定时不应有拖拽标记');
  const h = global.CardDrag.attach(grid, {});
  assert.ok(grid.classList.contains('card-drag-enabled'), '绑定后应标记网格，CSS 才能只给可拖卡片 grab 光标');
  h.destroy();
  assert.ok(!grid.classList.contains('card-drag-enabled'), 'destroy 后应摘掉拖拽标记');
});

t('DF11 多列网格里指针在卡片中心不会误选下一行卡片', () => {
  const env = fresh();
  const { grid, cards } = makeGrid(env, ['a', 'b', 'c', 'd'], { cols: 2 });
  const h = global.CardDrag.attach(grid, { onReorder: () => {} });

  env.fire(cards.a, 'pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: 100, clientY: 40 });
  env.fire(cards.a, 'pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 120, clientY: 40 });
  /* b 在第二列第一行：left=220，宽 200，中心 x=320、y=40。
   * 旧判据会跳过 b、把目标落到下一行的 d，占位块从第一格跳到第三格。 */
  env.fire(cards.a, 'pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 320, clientY: 40 });

  const kids = grid.children.map((c) => c.dataset.toolId ||
    (c.classList.contains('tool-card-placeholder') ? 'PH' : ''));
  assert.deepStrictEqual(kids, ['PH', 'b', 'c', 'd'], '占位块被错误地跳到了下一行：' + JSON.stringify(kids));
  h.destroy();
});

t('DF12 同一个网格连续拖两次都能生效', () => {
  const env = fresh();
  const { grid, cards } = makeGrid(env, ['a', 'b', 'c']);
  const got = [];
  const h = global.CardDrag.attach(grid, { onReorder: (ids) => got.push(ids) });

  const drag = (card, endX) => {
    env.fire(card, 'pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: 100, clientY: 40 });
    env.fire(card, 'pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 120, clientY: 40 });
    env.fire(card, 'pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: endX, clientY: 40 });
    env.fire(card, 'pointerup', { pointerId: 1, pointerType: 'mouse', buttons: 0, clientX: endX, clientY: 40 });
  };

  drag(cards.a, 700);
  assert.deepStrictEqual(got[0], ['b', 'c', 'a'], '第一次拖拽结果不对');
  /* 第一次收尾把 document 上的 pointermove 摘掉的话，这第二次会完全拖不动 */
  drag(cards.b, 700);
  assert.ok(got[1], '第二次拖拽没有触发 onReorder');
  assert.deepStrictEqual(got[1], ['c', 'a', 'b'], '第二次拖拽顺序不对：' + JSON.stringify(got[1]));
  assert.deepStrictEqual(order(grid), ['c', 'a', 'b'], '第二次拖拽后 DOM 顺序不对');
  h.destroy();
});

t('DF13 拖拽中丢失 pointerup（buttons=0 的 move）要自动落位并清理干净', () => {
  const env = fresh();
  const { grid, cards } = makeGrid(env, ['a', 'b', 'c']);
  const got = [];
  const h = global.CardDrag.attach(grid, { onReorder: (ids) => got.push(ids) });

  env.fire(cards.a, 'pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: 100, clientY: 40 });
  env.fire(cards.a, 'pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 120, clientY: 40 });
  env.fire(cards.a, 'pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 700, clientY: 40 });
  /* 模拟在窗口外松开（没收到 pointerup），鼠标回到窗口后已无按键 */
  env.fire(cards.a, 'pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 0, clientX: 800, clientY: 40 });

  assert.strictEqual(grid.querySelectorAll('.tool-card-placeholder').length, 0, '占位块没有清掉');
  assert.strictEqual(cards.a.parentElement, grid, '卡片还留在 body 上');
  assert.ok(!cards.a.classList.contains('tool-card-dragging'), '拖拽态样式没摘掉');
  assert.ok(!env.doc.body.classList.contains('card-dragging-active'), 'body 拖拽态类没摘掉');
  assert.deepStrictEqual(got, [['b', 'c', 'a']], '恢复时应按当前占位位置落位');
  h.destroy();
});

delete global.document;

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
