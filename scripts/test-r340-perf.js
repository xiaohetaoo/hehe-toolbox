'use strict';
/* R340 性能专项回归：
 *   · 首屏核心包瘦身：仅工具/设置使用的脚本移出 index，按需加载接线完整
 *   · 启动预热：空闲预取补足常用工具、轻量模式跳过、悬停/按下即时预热
 *   · 长表格分批渲染：首帧 60 行、逐帧追加、刷新作废旧批次
 *   · 启动基准：细分阶段差值、预算门禁、主进程错峰/基准退出接线 */
const assert = require('assert');
const path = require('path');
const vm = require('vm');
const harness = require('./lib/harness');
const { t, done } = harness;
const helper = require('./lib/tool-manifest-helper');
const ROOT = path.resolve(__dirname, '..');

function readRaw(rel) { return harness.readText(path.join(ROOT, rel)); }

function loadLazyLib(windowExtras) {
  const calls = [];
  const win = Object.assign({
    ToolLoader: { preload(file) { calls.push(file); return { then(res) { res(); return { catch() {} }; } }; } },
    requestIdleCallback(fn) { fn(); },
    setTimeout(fn) { fn(); return 1; },
    clearTimeout() {},
  }, windowExtras || {});
  const sb = {
    window: win,
    document: { readyState: 'complete', createElement() { return {}; }, head: { appendChild() {} } },
    setTimeout(fn) { fn(); return 1; },
    clearTimeout() {},
    Promise, Set, Array, Object,
  };
  sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(readRaw('js/lazy-libs.js'), sb);
  return { lib: win.LazyLib, calls };
}

t('R340-1 首屏核心包不再同步加载仅工具/设置使用的脚本', () => {
  const html = readRaw('index.html');
  const deferred = [
    'lib/presets.js', 'lib/exif.js', 'lib/ocr-guard.js', 'lib/ts-sniff.js',
    'lib/safe-name.js', 'lib/img-pick.js', 'lib/settings-spec.js',
    'lib/tray-actions.js', 'lib/settings-format.js', 'lib/dependency-catalog.js',
    'lib/fail-text.js',
  ];
  for (const f of deferred) {
    /* 锁的是：仅工具/设置使用的脚本被重新放回首屏，冷启动重新背解析成本。 */
    assert.ok(!html.includes('<script src="' + f + '">'), f + ' 不应留在首屏同步脚本里');
  }
  const tl = helper.loadToolLoader();
  const expects = [
    ['js/tools/media/video-press.js', 'lib/presets.js'],
    ['js/tools/file-tools.js', 'lib/exif.js'],
    ['js/tools/file-tools.js', 'lib/fail-text.js'],
    ['js/tools/media/exif-view.js', 'lib/exif.js'],
    ['js/tools/media/batch-ocr.js', 'lib/ocr-guard.js'],
    ['js/tools/media/screenshot-ocr.js', 'lib/ocr-guard.js'],
    ['js/tools/target-size.js', 'lib/ts-sniff.js'],
    ['js/tools/media/video-frames.js', 'lib/ts-sniff.js'],
    ['js/tools/media/video-trim.js', 'lib/ts-sniff.js'],
    ['js/tools/chain.js', 'lib/safe-name.js'],
    ['js/tools/net-tools.js', 'lib/safe-name.js'],
    ['js/tools/local-notes.js', 'lib/safe-name.js'],
    ['js/tools/media/img-compress.js', 'lib/img-pick.js'],
  ];
  for (const [f, dep] of expects) {
    assert.ok(tl.depsFor(f).includes(dep), f + ' 缺少依赖 ' + dep);
  }
  const lazy = helper.loadLazyLib();
  for (const dep of ['dependency-catalog.js', 'settings-spec.js', 'tray-actions.js', 'settings-format.js']) {
    assert.ok(lazy.GROUPS.settings.includes('lib/' + dep), 'settings 组缺少 ' + dep);
  }
  assert.ok(lazy.GROUPS.settings.indexOf('lib/dependency-catalog.js') < lazy.GROUPS.settings.indexOf('lib/settings-deps.js'));
  assert.ok(lazy.GROUPS.settings.indexOf('lib/settings-spec.js') < lazy.GROUPS.settings.indexOf('lib/settings-panel.js'));
});

t('R340-2 空闲预取：收藏优先、新用户补足 6 个常用工具、轻量模式与独立窗跳过', () => {
  const tools = Array.from({ length: 9 }, (_, i) => ({ id: 't' + i, lazy: true, file: 'js/tools/t' + i + '.js' }));
  const modules = tools.map((x, i) => ({ id: 'm' + i }));
  const registry = {
    MODULES: modules,
    byModule: (mid) => [tools[Number(String(mid).slice(1))]],
    get: (id) => tools.find((x) => x.id === id),
  };
  {
    const { lib, calls } = loadLazyLib();
    lib.scheduleIdleFor(false, [], [], registry);
    assert.strictEqual(calls.length, 6, '新用户应空闲预取 6 个常用工具，实际 ' + calls.length);
  }
  {
    const { lib, calls } = loadLazyLib();
    lib.scheduleIdleFor(false, ['t8', 't7', 't8'], [], registry);
    assert.deepStrictEqual(calls, ['js/tools/t8.js', 'js/tools/t7.js', 'js/tools/t0.js', 'js/tools/t1.js', 'js/tools/t2.js', 'js/tools/t3.js']);
  }
  {
    const { lib, calls } = loadLazyLib();
    const many = Array.from({ length: 10 }, (_, i) => 't' + i);
    lib.scheduleIdleFor(false, many, [], registry);
    assert.strictEqual(calls.length, 6, '预取数量必须有 6 个上限');
  }
  {
    const { lib, calls } = loadLazyLib({ Prefs: { get: (k) => k === 'liteMode' } });
    lib.scheduleIdleFor(false, [], [], registry);
    assert.strictEqual(calls.length, 0, '轻量模式不应预取');
  }
  {
    const { lib, calls } = loadLazyLib();
    lib.scheduleIdleFor(true, [], [], registry);
    assert.strictEqual(calls.length, 0, '独立工具窗口不应预取');
  }
});

t('R340-3 卡片预热：pointerdown 立即加载，重复触发幂等', () => {
  const events = {};
  const el = { addEventListener(type, fn) { (events[type] = events[type] || []).push(fn); } };
  let preloads = 0;
  const win = {
    ToolLoader: { preload() { preloads++; return Promise.resolve(); } },
    setTimeout: () => 1, clearTimeout() {},
  };
  const sb = {
    window: win, document: { readyState: 'complete', createElement() { return {}; }, head: { appendChild() {} } },
    setTimeout: () => 1, clearTimeout() {}, Promise,
  };
  sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(readRaw('js/lazy-libs.js'), sb);
  win.LazyLib.attachPreload(el, { lazy: true, file: 'js/tools/a.js' });
  events.pointerenter[0]();
  events.pointerdown[0]();
  assert.strictEqual(preloads, 1, '按下应立即预热一次');
  events.pointerdown[0]();
  events.focusin[0]();
  assert.strictEqual(preloads, 1, '重复预热应幂等');
});

class FakeNode {}
class FakeText extends FakeNode {
  constructor(t) { super(); this.textContent = String(t); }
}
class FakeEl extends FakeNode {
  constructor(tag) {
    super(); this.tagName = String(tag).toUpperCase(); this.children = []; this.style = {}; this.dataset = {};
    this._html = '';
  }
  appendChild(n) { this.children.push(n); return n; }
  addEventListener() {}
  setAttribute() {}
  get innerHTML() { return this._html; }
  set innerHTML(v) { this._html = String(v); if (v === '') this.children.length = 0; }
}

t('R340-4 长表格分批：首帧 60 行、逐帧补齐、刷新作废旧批次', () => {
  const rafQueue = [];
  const oldRaf = global.requestAnimationFrame;
  const oldDoc = global.document;
  global.requestAnimationFrame = (fn) => rafQueue.push(fn);
  global.document = {
    createTextNode: (t) => new FakeText(t),
    createElement: (tag) => new FakeEl(tag),
  };
  try {
    const UiTable = require('../lib/ui-table');
    const NodeCtor = FakeNode;
    const h = (tag, attrs, ...kids) => {
      const el = new FakeEl(tag);
      for (const k of kids) if (k != null) el.appendChild(k instanceof FakeNode ? k : new FakeText(k));
      return el;
    };
    const div = (cls) => new FakeEl('div');
    const wrap = UiTable.renderTable({ h, div, TT: (k, d) => d || k, NodeCtor }, {
      columns: [{ key: 'n', title: 'N' }],
      rows: Array.from({ length: 150 }, (_, i) => ({ n: i })),
    });
    const tbody = wrap.children[0].children[1];
    assert.strictEqual(tbody.children.length, 60, '首帧应同步渲染 60 行，实际 ' + tbody.children.length);
    assert.strictEqual(rafQueue.length, 1);
    wrap.refresh();
    assert.strictEqual(tbody.children.length, 60, '刷新后回到首帧 60 行');
    const stale = rafQueue.shift();
    stale();
    assert.strictEqual(tbody.children.length, 60, '旧批次必须被刷新作废');
    rafQueue.shift()();
    assert.strictEqual(tbody.children.length, 120, '下一帧应追加到 120 行');
    rafQueue.shift()();
    assert.strictEqual(tbody.children.length, 150, '全部补齐到 150 行');
  } finally {
    global.requestAnimationFrame = oldRaf;
    global.document = oldDoc;
  }
});

t('R340-5 启动基准：细分阶段差值、预算门禁与可见模式接线', () => {
  const bench = require('./bench-startup');
  const marks = bench.deriveMarks({
    'main-start': 0, 'electron-loaded': 1, 'deps-loaded': 29, 'app-ready': 130,
    'store-loaded': 133, 'window-created': 165, 'ready-to-show': 517,
    'renderer-loaded': 519, 'home-rendered': 530, 'home-interactive': 551,
  });
  assert.strictEqual(marks['window-to-ready'], 352);
  assert.strictEqual(marks['ready-to-home'], 13);
  assert.strictEqual(marks['home-to-interactive'], 21);
  assert.strictEqual(marks['total-to-interactive'], 551);
  assert.strictEqual(bench.deriveMarks({ 'ready-to-show': 100 })['window-to-ready'], undefined);
  assert.ok(bench.METRICS.some((m) => m[0] === 'home-interactive'));
  assert.ok(bench.DERIVED.some((m) => m[0] === 'total-to-interactive'));
  const budget = require('./perf-budget.json');
  const base = budget.baseline;
  const passSummary = {};
  for (const name of Object.keys(base.startupP50Ms)) passSummary[name] = { median: base.startupP50Ms[name], p90: base.startupP90Ms[name] };
  assert.deepStrictEqual(bench.checkGate(passSummary), [], '基线内样本应通过门禁');
  const limit = Math.ceil(base.startupP50Ms['ready-to-show'] * (1 + base.noiseTolerancePct / 100));
  const over = Object.assign({}, passSummary, { 'ready-to-show': { median: limit + 1, p90: base.startupP90Ms['ready-to-show'] } });
  assert.ok(bench.checkGate(over).some((x) => x.includes('ready-to-show')), '超过基线+噪声容差应被拦截');
  const src = readRaw('scripts/bench-startup.js');
  /* 锁的是：基准退回全量冒烟/只测隐藏窗，测不到真实启动与可见首帧。 */
  assert.ok(src.includes('HEHE_BENCH'), '基准应使用轻量 HEHE_BENCH 模式');
  /* 锁的是：缺少可见窗口基准入口，无法验证真实用户启动耗时。 */
  assert.ok(src.includes('--visible'), '基准应支持可见窗口模式');
});

t('R340-6 主进程启动错峰：托盘/热键与周期任务延后到首屏可交互后的空闲切片', () => {
  const src = readRaw('main/lifecycle.js');
  /* 锁的是：托盘/热键又回到建窗后同步创建，与首页渲染抢主进程事件循环。 */
  assert.ok(/createIdleScheduler/.test(src), '应使用首屏可交互后的空闲切片调度');
  assert.ok(/scheduleIdle\('tray-hotkey'[^]*?createTray\(\); applyHotkey/.test(src), '托盘/热键应延后到空闲切片执行');
  assert.ok(/scheduleIdle\('startup-schedules'[^]*?armStartupSchedules\(\)/.test(src), '周期任务武装应延后到空闲切片执行');
  /* 锁的是：主进程缺少基准自动退出，只能用全量冒烟模式测启动。 */
  assert.ok(src.includes('HEHE_BENCH'), '主进程应支持基准模式自动退出');
  const shell = readRaw('main/window-shell.js');
  assert.ok(/onHomeInteractive/.test(shell), '首屏可交互消息应通知生命周期调度器');
  /* 锁的是：基准模式恢复后台节流，隐藏窗口读数失真。 */
  assert.ok(shell.includes('HEHE_SMOKE || process.env.HEHE_BENCH'), '基准模式应关闭后台节流');
});

done();