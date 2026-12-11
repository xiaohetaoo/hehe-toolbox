'use strict';
/* lib/fav-batch-ui.js 的行为测试（假 DOM + 假 App.state）。
 *
 * ============ 为什么这个也值得测 ============
 * 它是「渲染 + 事件」的混合体，但依赖全都通过 window.* 注入 ——
 * 所以在 Node 里给一套最小假对象就能跑完整流程，不必启动 Electron。
 *
 * 这里守住的是三件事：
 *   ① 批量入口的显示条件（少于 2 个收藏不显示）
 *   ② 点卡片切换选中、点全选的三态行为
 *   ③ 移除 / 撤销的完整链路（含写盘失败回滚）
 *
 * 纯集合运算已由 test-fav-batch.js 覆盖（32 条），这里不重复。
 */
const assert = require('assert');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};
const ta = async (name, fn) => {
  try { await fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

/* ---------------- 最小假 DOM ---------------- */
function el(tag, cls, kids) {
  const n = {
    tagName: tag, className: cls || '', children: [], _listeners: {}, textContent: '',
    classList: {
      add(c) { const s = new Set(String(n.className).split(/\s+/).filter(Boolean)); s.add(c); n.className = [...s].join(' '); },
      remove(c) { const s = new Set(String(n.className).split(/\s+/).filter(Boolean)); s.delete(c); n.className = [...s].join(' '); },
      contains(c) { return String(n.className).split(/\s+/).includes(c); },
    },
    appendChild(c) { n.children.push(c); return c; },
    setAttribute() {},
    addEventListener(type, fn) { (n._listeners[type] = n._listeners[type] || []).push(fn); },
    fire(type, ev) { for (const fn of (n._listeners[type] || [])) fn(ev || { preventDefault() {}, stopPropagation() {} }); },
    /**
     * 深度查找：返回所有 className 含 cls 的节点。
     * 假 DOM 没有 querySelector，用这个替代。
     */
    find(cls) {
      const out = [];
      (function walk(x) {
        if (String(x.className || '').split(/\s+/).includes(cls)) out.push(x);
        for (const k of x.children || []) walk(k);
      })(n);
      return out;
    },
    get innerHTML() { return ''; },
    set innerHTML(v) { n.children = []; },
  };
  for (const k of (kids || [])) if (k) n.appendChild(k);
  return n;
}

/* ---------------- 装配测试环境 ---------------- */
const B = require('../lib/fav-batch');
const UI = require('../lib/fav-batch-ui');

/** 搭一套 window.* 环境 + 记录调用 */
function setup(opts) {
  const o = opts || {};
  const calls = { toasts: [], confirms: [], persisted: [], renders: 0 };

  const g = globalThis;
  g.ui = {
    div: (c, ...kids) => el('div', c, kids),
    h: (tag, attrs, ...kids) => el(tag, (attrs && attrs.class) || '', kids),
    icon: (n) => el('span', 'icon icon-' + n),
    iconLg: (n) => el('span', 'icon icon-lg icon-' + n),
    btn: (text, cls, onClick) => {
      const b = el('button', 'btn ' + (cls || ''), [el('span', 'btn-label', [])]);
      b.textContent = text;
      b.addEventListener('click', onClick);
      return b;
    },
    makeButtonLike: (n) => { n.setAttribute('role', 'button'); return n; },
    focusable: () => {},
    toast: (msg, type) => { calls.toasts.push({ msg, type }); },
    confirmBox: async (cfg) => {
      calls.confirms.push(cfg);
      /* confirmSeq 按顺序消费答案 —— 因为一次移除流程会弹两个框
       * （先「确认移除」，再「要不要撤销」），要能分别控制。
       * 没给 confirmSeq 时退回 confirmAnswer（默认 true）。 */
      if (Array.isArray(o.confirmSeq) && o.confirmSeq.length) {
        return o.confirmSeq.shift();
      }
      return o.confirmAnswer !== false;
    },
  };
  g.i18n = { t: (k, v) => (v && v.n != null ? k + ':' + v.n : k) };
  g.Registry = { get: (id) => (o.tools && o.tools[id]) || null };
  g.toolVisible = () => true;
  g.FavBatch = B;
  g.Channels = { CHANNELS: { STORE: { SET: 'store:set', GET: 'store:get' } } };
  g.api = {
    invoke: async (ch, key, val) => {
      /* failPersist：每次都失败。failPersistAfter：前 N 次成功、之后失败
       * —— 撤销那一次写盘失败必须单独能测到。 */
      if (o.failPersist) throw new Error('写盘失败');
      if (o.failPersistAfter != null && calls.persisted.length >= o.failPersistAfter) {
        throw new Error('写盘失败');
      }
      calls.persisted.push({ ch, key, val: val.slice() });
      return true;
    },
  };
  g.App = { state: { favorites: o.favorites || [] } };

  UI.resetBatch();
  /* 供 internals().onRender 计数用（重绘次数是「有没有整页重绘」的证据）。 */
  setup.calls = calls;
  return calls;
}

const TOOLS = {
  a: { id: 'a', name: 'A工具' },
  b: { id: 'b', name: 'B工具' },
  c: { id: 'c', name: 'C工具' },
};
const toolCard = (tool, opts2) => {
  const card = el('div', 'tool-card');
  card.dataset = { toolId: tool.id };
  if (opts2 && opts2.selectMode) {
    return UI.decorateCard(card, tool, (x) => x.name, opts2.selectMode);
  }
  return card;
};
const internals = () => ({ toolCard, onRender: () => {
  /* 重绘在真实应用里会重建整页；测试里只记次数，不递归调 renderFavPage。 */
  const c = setup.calls;
  if (c) c.renders++;
} });

console.log('=== UB1 头部与入口条件 ===\n');

t('UB1-1 收藏少于 2 个时不显示批量入口', () => {
  /* 锁的是：一个收藏也显示「批量管理」—— 点了没意义，纯噪音。 */
  setup({ tools: TOOLS, favorites: ['a'] });
  const page = el('div', 'page');
  UI.renderFavPage(page, internals());
  assert.strictEqual(page.find('th-actions').length, 1, '头部动作区都没有');
  assert.strictEqual(page.find('btn').length, 0, '不该有按钮');
});

t('UB1-2 两个以上显示批量入口', () => {
  setup({ tools: TOOLS, favorites: ['a', 'b'] });
  const page = el('div', 'page');
  UI.renderFavPage(page, internals());
  assert.ok(page.find('btn').length >= 1, '没有批量入口按钮');
});

t('UB1-3 点入口进入管理态，再点退出', () => {
  setup({ tools: TOOLS, favorites: ['a', 'b'] });
  const page = el('div', 'page');
  UI.renderFavPage(page, internals());
  const btn = page.find('btn')[0];
  btn.fire('click');
  assert.strictEqual(UI.batchOf().on, true, '没进入管理态');

  const page2 = el('div', 'page');
  UI.renderFavPage(page2, internals());
  page2.find('btn')[0].fire('click');
  assert.strictEqual(UI.batchOf().on, false, '没退出管理态');
});

t('UB1-4 管理态下只剩 1 个收藏时仍然有「完成」按钮（不被锁死在编辑态）', () => {
  /* 锁的是：入口按钮的显示条件写成 favCount >= 2 —— 用户在管理态里
   * 把收藏删到只剩 1 个，按钮消失，他再也退不出「一堆复选框」。 */
  setup({ tools: TOOLS, favorites: ['a', 'b'] });
  const page = el('div', 'page');
  UI.renderFavPage(page, internals());
  page.find('btn')[0].fire('click');
  assert.strictEqual(UI.batchOf().on, true);

  /* 模拟「删到只剩 1 个」：state 变了但管理态还在 */
  globalThis.App.state.favorites = ['a'];
  const page2 = el('div', 'page');
  UI.renderFavPage(page2, internals());
  const btns = page2.find('btn');
  assert.ok(btns.length >= 1, '管理态下按钮消失了，用户被锁在编辑态');
  btns[0].fire('click');
  assert.strictEqual(UI.batchOf().on, false, '点「完成」没退出管理态');
});

console.log('\n=== UB2 选择与工具栏 ===\n');

t('UB2-1 管理态出现工具栏与三态复选框', () => {
  setup({ tools: TOOLS, favorites: ['a', 'b'] });
  const page = el('div', 'page');
  UI.renderFavPage(page, internals());
  page.find('btn')[0].fire('click');

  const page2 = el('div', 'page');
  UI.renderFavPage(page2, internals());
  assert.strictEqual(page2.find('fav-batch-bar').length, 1, '没有工具栏');
  assert.strictEqual(page2.find('fav-batch-checkbox').length, 1, '没有全选复选框');
});

t('UB2-2 点全选 → 全部选中；再点 → 清空', () => {
  setup({ tools: TOOLS, favorites: ['a', 'b'] });
  const page = el('div', 'page');
  UI.renderFavPage(page, internals());
  page.find('btn')[0].fire('click');

  let p2 = el('div', 'page');
  UI.renderFavPage(p2, internals());
  p2.find('fav-batch-checkbox')[0].fire('click');
  assert.deepStrictEqual(UI.batchOf().selected.slice().sort(), ['a', 'b'], '没全选');

  let p3 = el('div', 'page');
  UI.renderFavPage(p3, internals());
  p3.find('fav-batch-checkbox')[0].fire('click');
  assert.deepStrictEqual(UI.batchOf().selected, [], '没清空');
});

t('UB2-3 选了一部分时复选框带 partial 类', () => {
  /* 锁的是：partial 显示成 none，用户点一下以为全选、实际变全不选。 */
  setup({ tools: TOOLS, favorites: ['a', 'b', 'c'] });
  const page = el('div', 'page');
  UI.renderFavPage(page, internals());
  page.find('btn')[0].fire('click');

  UI.toggleSelect('b');
  const p2 = el('div', 'page');
  UI.renderFavPage(p2, internals());
  const box = p2.find('fav-batch-checkbox')[0];
  assert.ok(box.classList.contains('partial'), '没有 partial 类，类名=' + box.className);
});

t('UB2-4 点卡片切换选中（选择态不打开工具）', () => {
  setup({ tools: TOOLS, favorites: ['a', 'b'] });
  const page = el('div', 'page');
  UI.renderFavPage(page, internals());
  page.find('btn')[0].fire('click');

  const p2 = el('div', 'page');
  UI.renderFavPage(p2, internals());
  const cards = p2.find('tool-card');
  assert.ok(cards.length >= 2, '没有卡片');
  cards[0].fire('click');
  assert.strictEqual(UI.batchOf().selected.length, 1, '点卡片没选中');
});

t('UB2-5 选中集合每帧裁剪到可见范围', () => {
  /* 锁的是：用户隐藏了某个收藏后，回来点移除会删掉看不见的项。 */
  setup({ tools: TOOLS, favorites: ['a', 'b'] });
  const page = el('div', 'page');
  UI.renderFavPage(page, internals());
  page.find('btn')[0].fire('click');

  UI.batchOf().selected = ['a', 'ghost'];   // ghost 不存在于注册表

  const p2 = el('div', 'page');
  UI.renderFavPage(p2, internals());
  assert.deepStrictEqual(UI.batchOf().selected, ['a'], '幽灵 id 没被裁掉');
});

t('UB2-6 勾选不触发整页重绘（原地同步：滚动位置/焦点/aria-live 都保住）', () => {
  /* 锁的是：每勾一个就 onRender() —— renderContent 会清空内容区并把
   * scrollTop 归零，30 个收藏时每勾一个就跳回页首、键盘焦点丢失，
   * aria-live 计数区被重建后读屏也不再播报。 */
  const calls = setup({ tools: TOOLS, favorites: ['a', 'b'] });
  const page = el('div', 'page');
  UI.renderFavPage(page, internals());
  page.find('btn')[0].fire('click');        // 进管理态：这一下本来就该重绘
  const before = calls.renders;

  const p2 = el('div', 'page');
  UI.renderFavPage(p2, internals());
  const cards = p2.find('tool-card');
  cards[0].fire('click');
  assert.strictEqual(calls.renders, before, '点卡片触发了整页重绘');
  assert.strictEqual(UI.batchOf().selected.length, 1, '点卡片没选中');

  /* 原地同步必须真的把卡片与复选框改掉，而不是只改 state。 */
  assert.ok(cards[0].classList.contains('checked'), '卡片没有 checked 类');
  assert.ok(cards[0].find('tc-check')[0].classList.contains('on'), '勾选框没有 on 类');

  p2.find('fav-batch-checkbox')[0].fire('click');
  assert.strictEqual(calls.renders, before, '点全选触发了整页重绘');
  assert.strictEqual(UI.batchOf().selected.length, 2, '全选没生效');
});

console.log('\n=== UB3 移除与撤销 ===\n');

(async () => {
  await ta('UB3-1 未选任何项就点移除 → 警告，不弹确认', async () => {
    const calls = setup({ tools: TOOLS, favorites: ['a', 'b'] });
    const page = el('div', 'page');
    UI.renderFavPage(page, internals());
    page.find('btn')[0].fire('click');

    await UI.requestRemove();
    assert.strictEqual(calls.confirms.length, 0, '不该弹确认框');
    assert.ok(calls.toasts.some((x) => x.type === 'warn'), '没有警告提示');
  });

  await ta('UB3-2 确认移除、拒绝撤销 → 只删不恢复', async () => {
    /* confirmSeq：第一次 true = 确认移除；第二次 false = 不撤销。
     * 这样能单独观察「移除后」的中间状态。 */
    const calls = setup({ tools: TOOLS, favorites: ['a', 'b', 'c'], confirmSeq: [true, false] });
    const page = el('div', 'page');
    UI.renderFavPage(page, internals());
    page.find('btn')[0].fire('click');
    UI.batchOf().selected = ['b'];

    await UI.requestRemove();

    assert.strictEqual(calls.confirms.length, 2, '应该有「确认」与「撤销」两次弹窗');
    assert.deepStrictEqual(globalThis.App.state.favorites, ['a', 'c'], '移除结果不对');
    assert.strictEqual(calls.persisted.length, 1, '拒绝撤销时只该写盘一次');
    assert.deepStrictEqual(calls.persisted[0].val, ['a', 'c'], '写盘内容应是移除后的');
  });

  await ta('UB3-5 确认移除后再接受撤销 → 恢复原位置', async () => {
    const calls = setup({ tools: TOOLS, favorites: ['a', 'b', 'c'], confirmSeq: [true, true] });
    const page = el('div', 'page');
    UI.renderFavPage(page, internals());
    page.find('btn')[0].fire('click');
    UI.batchOf().selected = ['b'];

    await UI.requestRemove();

    assert.strictEqual(calls.persisted.length, 2, '应该写盘两次（移除 + 撤销）');
    assert.deepStrictEqual(calls.persisted[0].val, ['a', 'c'], '第一次写盘应是移除后的');
    assert.deepStrictEqual(globalThis.App.state.favorites, ['a', 'b', 'c'], '撤销没恢复到原位置');
  });

  await ta('UB3-3 写盘失败要回滚 state', async () => {
    /* 锁的是：界面显示已删、重启又回来，用户以为「删不掉」。 */
    const calls = setup({ tools: TOOLS, favorites: ['a', 'b'], failPersist: true });
    const page = el('div', 'page');
    UI.renderFavPage(page, internals());
    page.find('btn')[0].fire('click');
    UI.batchOf().selected = ['a'];

    await UI.removeBulk(['a']);

    assert.deepStrictEqual(globalThis.App.state.favorites, ['a', 'b'], 'state 没回滚');
    assert.ok(calls.toasts.some((x) => x.type === 'error'), '没有报错提示');
  });

  await ta('UB3-4 用户拒绝确认 → 什么都没发生', async () => {
    const calls = setup({ tools: TOOLS, favorites: ['a', 'b'], confirmAnswer: false });
    const page = el('div', 'page');
    UI.renderFavPage(page, internals());
    page.find('btn')[0].fire('click');
    UI.batchOf().selected = ['a'];

    await UI.requestRemove();

    assert.deepStrictEqual(globalThis.App.state.favorites, ['a', 'b'], '不该改 favorites');
    assert.strictEqual(calls.persisted.length, 0, '不该写盘');
  });

  await ta('UB3-6 撤销时写盘失败 → 回滚到「已移除」，界面与磁盘一致', async () => {
    /* 锁的是：撤销写盘失败后 state 停在「已恢复」，而磁盘上仍是「已移除」——
     * 用户以为撤销成功了，重启后收藏又没了。 */
    const calls = setup({ tools: TOOLS, favorites: ['a', 'b', 'c'],
      confirmSeq: [true, true], failPersistAfter: 1 });
    const page = el('div', 'page');
    UI.renderFavPage(page, internals());
    page.find('btn')[0].fire('click');
    UI.batchOf().selected = ['b'];

    await UI.requestRemove();

    assert.strictEqual(calls.persisted.length, 1, '只该成功写盘一次（移除）');
    assert.deepStrictEqual(globalThis.App.state.favorites, ['a', 'c'],
      '撤销写盘失败后 state 应回到「已移除」');
    assert.ok(calls.toasts.some((x) => x.type === 'error'), '没有报错提示');
  });

  console.log('\n=== UB4 降级与边界 ===\n');

  t('UB4-1 缺 App.state 时不崩，给空态', () => {
    setup({ tools: TOOLS, favorites: ['a'] });
    delete globalThis.App;
    const page = el('div', 'page');
    UI.renderFavPage(page, internals());
    assert.ok(page.find('empty-tip').length >= 1, '没有空态提示');
  });

  t('UB4-2 缺 ui 时不崩', () => {
    setup({ tools: TOOLS, favorites: ['a'] });
    delete globalThis.ui;
    const page = el('div', 'page');
    UI.renderFavPage(page, internals());
    /* 不抛就是通过 */
    assert.ok(true);
  });

  t('UB4-3 工具已从注册表移除时跳过，不报错', () => {
    setup({ tools: TOOLS, favorites: ['a', 'gone', 'b'] });
    const page = el('div', 'page');
    UI.renderFavPage(page, internals());
    assert.ok(page.find('tool-card').length >= 2, '有效收藏没渲染');
  });

  t('UB4-4 全部收藏都被隐藏时给「都被隐藏了」提示', () => {
    setup({ tools: TOOLS, favorites: ['a'] });
    globalThis.toolVisible = () => false;
    const page = el('div', 'page');
    UI.renderFavPage(page, internals());
    const tips = page.find('empty-tip');
    assert.ok(tips.length >= 1, '没有空态');
  });

  t('UB4-5 离开收藏页时退出管理态（切页回来不再是一堆复选框）', () => {
    /* 锁的是：批量态是模块级的，切到别的页面再回来它还在 ——
     * 用户一进来就看到一堆复选框，selected 里还留着上次的 id。 */
    setup({ tools: TOOLS, favorites: ['a', 'b'] });
    let cleanup = null;
    globalThis.App.onCleanup = (fn) => { cleanup = fn; };
    globalThis.App.state.view = { type: 'fav' };

    const page = el('div', 'page');
    UI.renderFavPage(page, internals());
    page.find('btn')[0].fire('click');
    UI.batchOf().selected = ['a'];
    assert.strictEqual(UI.batchOf().on, true);
    assert.ok(typeof cleanup === 'function', '没有登记离开清理函数');

    /* 还在收藏页上重绘（自己触发的）：不该被清掉 */
    cleanup();
    assert.strictEqual(UI.batchOf().on, true, '在收藏页上重绘时批量态被误清');

    /* 真的切走了：state.view 已经是新视图 */
    globalThis.App.state.view = { type: 'home' };
    cleanup();
    assert.strictEqual(UI.batchOf().on, false, '离开收藏页后仍停在管理态');
    assert.deepStrictEqual(UI.batchOf().selected, [], '离开后 selected 没清空');
  });

  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();