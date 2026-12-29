'use strict';
/* R341 启动与流畅度专项回归：
 *   · 主窗即时显示策略与启动壳首帧关键样式
 *   · 首屏后懒加载 dropOps / dragSort 与打开工具前的兜底
 *   · 英文词典分片与 preload 精简
 *   · >300 行长表格虚拟滚动、占位行与按帧重绘
 *   · 屏幕外卡片 content-visibility */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const harness = require('./lib/harness');
const { t, done } = harness;
const helper = require('./lib/tool-manifest-helper');
const ROOT = path.resolve(__dirname, '..');
const readRaw = (rel) => harness.readText(path.join(ROOT, rel));

t('R341-1 主窗即时显示策略：普通启动立即显示，测试隐藏/便携版启动窗保持原时序', () => {
  const ws = require('../lib/window-show');
  assert.strictEqual(typeof ws.shouldShowImmediately, 'function', '缺少 shouldShowImmediately');
  assert.strictEqual(ws.shouldShowImmediately(), true);
  assert.strictEqual(ws.shouldShowImmediately({ hideTest: false, splash: false }), true);
  assert.strictEqual(ws.shouldShowImmediately({ hideTest: true, splash: false }), false);
  assert.strictEqual(ws.shouldShowImmediately({ hideTest: false, splash: true }), false);
  assert.strictEqual(ws.shouldShowImmediately({ hideTest: true, splash: true }), false);
  const shell = readRaw('main/window-shell.js');
  /* 锁的是：普通启动又改回 show:false 等 ready-to-show，桌面重新出现几百毫秒无反馈空档。 */
  assert.ok(/show:\s*immediateShow/.test(shell), '主窗构造应使用 show: immediateShow');
  /* 锁的是：立即显示时漏记 mainShown/window-shown，ready-to-show 会重复触发显示与启动窗淡出。 */
  assert.ok(/if \(immediateShow\) \{[\s\S]{0,220}mainShown = true;[\s\S]{0,160}bootMark\('window-shown'\)/.test(shell),
    '立即显示分支应同步 mainShown 并记录 window-shown');
  /* 锁的是：dom-ready 打点被删，基准里看不到页面 DOM 就绪阶段。 */
  assert.ok(/bootMark\('dom-ready'\)/.test(shell), 'dom-ready 应记录启动打点');
});

t('R341-2 启动壳首帧关键 CSS 内联在 app.css 之前，且 app.css 不再重复维护', () => {
  const html = readRaw('index.html');
  const styleAt = html.indexOf('<style id="boot-critical">');
  const cssAt = html.indexOf('<link rel="stylesheet" href="css/app.css">');
  assert.ok(styleAt > 0, 'index.html 缺少内联 boot-critical 样式');
  assert.ok(cssAt > styleAt, 'boot-critical 必须早于 app.css 解析，否则首帧仍白屏');
  const style = html.slice(styleAt, html.indexOf('</style>', styleAt));
  assert.ok(style.includes('#boot-shell'), '关键样式缺少 #boot-shell 外壳布局');
  assert.ok(style.includes('prefers-color-scheme: dark'), '关键样式缺少深色首帧兜底');
  assert.ok(style.includes('prefers-reduced-motion'), '关键样式应尊重减少动效');
  const css = readRaw('css/app.css');
  /* 锁的是：app.css 又保留一份 #boot-shell，两份样式改一处漏一处导致首帧与后续跳动。 */
  assert.ok(!/#boot-shell/.test(css), 'css/app.css 不应再保留 #boot-shell 样式块');
});

t('R341-3 首屏瘦身：拖放/拖拽脚本移出首屏并进入懒加载组，打开工具前有兜底', () => {
  const html = readRaw('index.html');
  const deferred = [
    'lib/drop-route.js', 'lib/file-kind.js', 'lib/app-catalog.js', 'lib/super-drop-prefs.js',
    'lib/open-check.js', 'lib/clip-analyze.js', 'js/super-drop.js', 'js/drop-open.js',
    'js/clip-actions.js', 'js/input-hub.js', 'js/paste-drop.js', 'js/card-drag.js', 'js/tab-drag.js',
  ];
  for (const f of deferred) {
    /* 锁的是：这些非首屏必需脚本又回到 index.html 同步加载，首屏解析体积反弹。 */
    assert.ok(!html.includes('<script src="' + f + '">'), f + ' 不应再占首屏同步脚本');
  }
  const lazy = helper.loadLazyLib();
  assert.ok(Array.isArray(lazy.GROUPS.dropOps) && lazy.GROUPS.dropOps.length >= 11, 'LazyLib 缺少 dropOps 组');
  assert.ok(lazy.GROUPS.dropOps.includes('lib/drop-route.js') && lazy.GROUPS.dropOps.includes('js/paste-drop.js'));
  assert.ok(lazy.GROUPS.dropOps.indexOf('js/input-hub.js') < lazy.GROUPS.dropOps.indexOf('js/paste-drop.js'), 'input-hub 应早于 paste-drop');
  assert.deepStrictEqual(Array.from(lazy.GROUPS.dragSort), ['js/card-drag.js', 'js/tab-drag.js']);
  assert.ok(lazy.GROUPS.settings.includes('lib/file-kind.js') && lazy.GROUPS.settings.includes('lib/app-catalog.js')
    && lazy.GROUPS.settings.includes('lib/super-drop-prefs.js'), '设置页懒加载组需先补齐 dropOps 依赖');
  assert.ok(lazy.GROUPS.cmdk.includes('lib/app-catalog.js'), '命令面板懒加载组需先补齐 app-catalog');
  assert.ok(lazy.GROUPS.favBatch.includes('js/card-drag.js'), '收藏批量组需先补齐 card-drag');
  const tl = readRaw('js/tool-loader.js');
  /* 锁的是：工具页打开时未等待 dropOps，DropOpen/ClipActions 等全局缺失导致拖放静默失效。 */
  assert.ok(/ensureCoreOps/.test(tl) && /LazyLib\.ensure\('dropOps'\)/.test(tl), 'ToolLoader 打开工具前应先 ensure dropOps');
  const app = readRaw('js/app.js');
  /* 锁的是：首帧后又同步绑定拖放或拖拽脚本，白做前面拆包省下的启动时间。 */
  assert.ok(/postBoot\.schedule\(\)/.test(app), 'app.js 应在首屏交互完成后调用 postBoot.schedule()');
  assert.ok(/initTabDrag/.test(app) && /whenLazy\('dragSort'/.test(app), '模块页卡片拖拽应在 dragSort 就绪后补挂');
});

t('R341-4 英文词典按语言分片：首屏核心包只带中文，英文分片独立且按需加载', () => {
  const enPath = path.join(ROOT, 'dist-renderer/i18n-en.js');
  assert.ok(fs.existsSync(enPath), '缺少 dist-renderer/i18n-en.js，先运行 npm run build:renderer');
  const en = readRaw('dist-renderer/i18n-en.js');
  const core = readRaw('dist-renderer/core.min.js');
  /* 锁的是：打包把英文半区又并回首屏核心包，首屏体积反弹且英文分片形同虚设。 */
  assert.ok(!core.includes('HeHe Toolbox'), '英文词典不应进入首屏 core.min.js');
  /* 锁的是：拆包时英文半区丢失，英文用户界面全部回退中文。 */
  assert.ok(en.includes('HeHe Toolbox') && /I18N_DICT/.test(en), '英文分片内容不完整');
  const i18n = readRaw('js/i18n.js');
  /* 锁的是：切语言不再等待英文分片，切到英文时词条尚未到位会整页中文。 */
  assert.ok(/function ensureLang\(/.test(i18n) && /ensureLang/.test(i18n), 'i18n.js 应提供 ensureLang 等待分片');
  const zhPath = path.join(ROOT, 'dist-renderer/i18n-zh-extra.js');
  assert.ok(fs.existsSync(zhPath), '缺少 dist-renderer/i18n-zh-extra.js，先运行 npm run build:renderer');
  const zhExtra = readRaw('dist-renderer/i18n-zh-extra.js');
  /* 锁的是：中文非首屏词条仍整份进核心包，或拆分后补充分片丢失导致设置页显示键名。 */
  assert.ok(core.includes('zhSplit'), 'core.min.js 应带中文词典拆分标记');
  assert.ok(zhExtra.includes('zhComplete') && zhExtra.includes('这个文件是什么'), '中文补充分片不完整');
  assert.ok(!core.includes('这个文件是什么'), '非首屏中文词条不应留在 core.min.js');
  assert.ok(/function ensureZh\(/.test(i18n), 'i18n.js 应提供 ensureZh 等待中文补充分片');
  assert.ok(/if \(window\.i18n && window\.i18n\.lang === 'zh' && typeof window\.i18n\.ensureZh === 'function'\)[\s\S]*?await window\.i18n\.ensureZh\(\)/.test(readRaw('js/lazy-libs.js')), 'LazyLib.ensure 应仅在中文模式先补全中文词典');
  assert.ok(/ensureZhDict/.test(readRaw('js/tool-loader.js')), 'ToolLoader.ensure 应先补全中文词典');
  const app = readRaw('js/app.js');
  /* 锁的是：英文用户启动未预载分片就建壳，第一帧先闪中文再变英文。 */
  assert.ok(/ensureLangReady\('en'\)/.test(app), 'app.js 首帧前应预载英文分片');
});

t('R341-5 preload 精简：体积控制在 24 KiB 内且保留所需桥接', () => {
  const preload = readRaw('preload.bundle.js');
  const bytes = fs.statSync(path.join(ROOT, 'preload.bundle.js')).size;
  assert.ok(bytes <= 24 * 1024, 'preload.bundle.js 体积 ' + bytes + ' 字节，超出精简预算 24 KiB');
  assert.ok(preload.includes('contextBridge') && preload.includes('exposeInMainWorld'), 'preload 必须保留桥接');
  assert.ok(/resolvePageRule/.test(preload), 'preload 精简不能改坏 SBX 依赖的 resolvePageRule 标识符');
});

class FNode {}
class FText extends FNode {
  constructor(t) { super(); this.textContent = String(t); }
}
class FEl extends FNode {
  constructor(tag) {
    super();
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.childNodes = this.children;
    this.style = {};
    this.dataset = {};
    this.className = '';
    this.listeners = {};
    this._html = '';
    this.clientHeight = 0;
    this.scrollTop = 0;
  }
  appendChild(n) {
    if (n && n.isFrag) { for (const c of n.childNodes) this.children.push(c); n.childNodes.length = 0; return n; }
    this.children.push(n);
    return n;
  }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  fire(type) { for (const fn of this.listeners[type] || []) fn({ type }); }
  setAttribute(k, v) { if (k === 'class') this.className = String(v); }
  get innerHTML() { return this._html; }
  set innerHTML(v) { this._html = String(v); if (v === '') this.children.length = 0; }
}

t('R341-6 长表格虚拟滚动：>300 行只渲染视口窗口，滚动按帧重绘并用占位行撑高', () => {
  const rafQueue = [];
  const oldRaf = global.requestAnimationFrame;
  const oldDoc = global.document;
  global.requestAnimationFrame = (fn) => rafQueue.push(fn);
  global.document = {
    createTextNode: (t) => new FText(t),
    createElement: (tag) => new FEl(tag),
    createDocumentFragment: () => ({
      isFrag: true, childNodes: [],
      appendChild(n) { this.childNodes.push(n); return n; },
    }),
  };
  try {
    const UiTable = require('../lib/ui-table');
    assert.strictEqual(UiTable.TABLE_VIRTUAL_MIN, 300);
    /* 假 DOM 也能给出真实行高：每个数据行的第一个 td 用 getBoundingClientRect 报告 53.5px
     * （浏览器里 tr 的盒子不含 td padding，所以实现量 td 的盒高）。占位行没有 rect 就不算行。 */
    const ROW_H = 53.5;
    const h = (tag, attrs, ...kids) => {
      const el = new FEl(tag);
      if (attrs && attrs.class) el.className = attrs.class;
      if (attrs && attrs.dataset) el.dataset = attrs.dataset;
      if (attrs && attrs.style) el.style = attrs.style;
      for (const k of kids) if (k != null) el.appendChild(k instanceof FNode ? k : new FText(k));
      if (tag === 'td') el.getBoundingClientRect = () => ({ height: el.style && el.style.height ? parseFloat(el.style.height) || 0 : ROW_H });
      return el;
    };
    const div = () => new FEl('div');
    const wrap = UiTable.renderTable({ h, div, TT: (k, d) => d || k, NodeCtor: FNode }, {
      columns: [{ key: 'n', title: 'N' }],
      rows: Array.from({ length: 1000 }, (_, i) => ({ n: i })),
      rowKey: 'n',
    });
    wrap.clientHeight = 420;
    const tbody = wrap.children[0].children[1];
    assert.strictEqual(rafQueue.length, 0, '虚拟模式不应排分批补行帧');
    assert.ok(tbody.children.length > 0 && tbody.children.length < 60, '1000 行只应渲染视口窗口，实际 ' + tbody.children.length);
    assert.strictEqual(tbody.children[0].dataset.key, 0, '首屏第一行应是第 0 条');
    const last = tbody.children[tbody.children.length - 1];
    assert.strictEqual(last.className, 'vt-spacer', '底部应有占位行撑高');
    /* 首屏实测到 53.5px 后，剩余未渲染行必须按实测高度估算，而不是固定 34px。 */
    const firstDataCount = tbody.children.length - 1;   // 末尾是底部占位行
    assert.ok(Math.abs(parseFloat(last.children[0].style.height) - (1000 - firstDataCount) * ROW_H) <= 1,
      '底部占位行应按实测行高覆盖未渲染行，实际 ' + last.children[0].style.height + '（已渲染 ' + firstDataCount + ' 行）');
    assert.ok(parseFloat(last.children[0].style.height) > 30000, '底部占位行应覆盖未渲染的 900+ 行');

    /* 滚到中部：窗口起点按实测行高累计定位，占位行高度同样按实测值计算。 */
    wrap.scrollTop = ROW_H * 500;
    wrap.fire('scroll');
    assert.strictEqual(rafQueue.length, 1, '滚动应只在下一帧重绘一次');
    rafQueue.shift()();
    assert.strictEqual(tbody.children[0].className, 'vt-spacer', '滚动到中部后顶部应出现占位行');
    assert.ok(Math.abs(parseFloat(tbody.children[0].children[0].style.height) - (500 - 12) * ROW_H) <= 1,
      '顶部占位行应按实测行高计算，实际 ' + tbody.children[0].children[0].style.height);
    assert.strictEqual(tbody.children[1].dataset.key, 488, '窗口应从视口前 12 行开始');
    assert.ok(tbody.children.length < 60, '滚动后仍只保留窗口行与占位行');

    /* 滚到最底：最后一行必须进入窗口，底部不再留占位行。 */
    const lastKeyBefore = tbody.children[tbody.children.length - 1].dataset.key;
    assert.notStrictEqual(lastKeyBefore, '999');
    wrap.scrollTop = 1000 * ROW_H;
    wrap.fire('scroll');
    rafQueue.shift()();
    const dataAtBottom = tbody.children.filter((c) => c.tagName === 'TR' && c.className !== 'vt-spacer');
    assert.strictEqual(dataAtBottom[dataAtBottom.length - 1].dataset.key, 999, '滚到底后最后一行应可见，实际末行 ' + dataAtBottom[dataAtBottom.length - 1].dataset.key);
    assert.strictEqual(tbody.children[tbody.children.length - 1].className, '', '最后一行后面不应再有底部占位行');
    assert.ok(tbody.children[0].className === 'vt-spacer' && parseFloat(tbody.children[0].children[0].style.height) > 40000, '顶部占位行应撑出上方已滚过的内容');

    /* refresh 保持当前滚动位置对应的窗口，不清空重排。 */
    wrap.refresh();
    const rowsAfterRefresh = tbody.children.filter((c) => c.className !== 'vt-spacer');
    assert.strictEqual(rowsAfterRefresh[rowsAfterRefresh.length - 1].dataset.key, 999, 'refresh 后仍停在底部窗口');
    assert.ok(tbody.children.length < 60, 'refresh 后仍只渲染窗口');
  } finally {
    global.requestAnimationFrame = oldRaf;
    global.document = oldDoc;
  }
});

t('R341-6b 虚拟滚动兼容函数 rowKey，窗口未变时滚动不重建 DOM', () => {
  const rafQueue = [];
  const oldRaf = global.requestAnimationFrame;
  const oldDoc = global.document;
  global.requestAnimationFrame = (fn) => rafQueue.push(fn);
  global.document = {
    createTextNode: (t) => new FText(t),
    createElement: (tag) => new FEl(tag),
    createDocumentFragment: () => ({
      isFrag: true, childNodes: [],
      appendChild(n) { this.childNodes.push(n); return n; },
    }),
  };
  try {
    const UiTable = require('../lib/ui-table');
    const h = (tag, attrs, ...kids) => {
      const el = new FEl(tag);
      if (attrs && attrs.class) el.className = attrs.class;
      if (attrs && attrs.dataset) el.dataset = attrs.dataset;
      if (attrs && attrs.style) el.style = attrs.style;
      for (const k of kids) if (k != null) el.appendChild(k instanceof FNode ? k : new FText(k));
      return el;
    };
    const wrap = UiTable.renderTable({ h, div: () => new FEl('div'), TT: (k, d) => d || k, NodeCtor: FNode }, {
      columns: [{ key: 'n', title: 'N' }],
      rows: Array.from({ length: 400 }, (_, i) => ({ n: i })),
      rowKey: (r) => 'k-' + r.n,
    });
    wrap.clientHeight = 420;
    const tbody = wrap.children[0].children[1];
    assert.strictEqual(tbody.children[0].dataset.key, 'k-0', '函数 rowKey 应生效');
    const firstBefore = tbody.children[0];
    wrap.scrollTop = 5;
    wrap.fire('scroll');
    assert.strictEqual(rafQueue.length, 1);
    rafQueue.shift()();
    assert.strictEqual(tbody.children[0], firstBefore, '窗口未变时不应重建已渲染的行节点（焦点/选择不丢）');
    assert.strictEqual(rafQueue.length, 0, '稳定后不应继续排帧');
  } finally {
    global.requestAnimationFrame = oldRaf;
    global.document = oldDoc;
  }
});

t('R341-7 屏幕外卡片跳过布局绘制，虚拟占位行不画边框', () => {
  const css = readRaw('css/app.css');
  /* 锁的是：卡片列表少了 content-visibility，长列表滚动仍为屏幕外卡片做布局绘制。 */
  assert.ok(/\.tool-card,\s*\.search-result\s*\{[^}]*content-visibility:\s*auto/.test(css),
    '卡片/搜索结果应启用 content-visibility:auto');
  assert.ok(/\.table\s+\.vt-spacer\s+td\s*\{[^}]*padding:\s*0[^}]*border:\s*0/.test(css),
    '虚拟占位行应去掉内边距与边框');
});

t('R341-8 中文词典补充分片按需加载并合并，重复调用只加载一次', async () => {
  const i18nSrc = readRaw('js/i18n.js');
  const extraSrc = readRaw('dist-renderer/i18n-zh-extra.js');
  const oldGlobal = global.I18N_DICT;
  delete global.I18N_DICT;
  let loads = 0;
  const win = { I18N_DICT: { zh: { 'app.name': '核核工具箱' }, en: { 'app.name': 'HeHe Toolbox' }, zhSplit: true, zhComplete: false } };
  const doc = {
    documentElement: { lang: '', dataset: {} },
    createElement() {
      return {
        parentNode: null, _src: '', _load: null, _err: null,
        set src(v) { this._src = v; }, get src() { return this._src; },
        set onload(fn) { this._load = fn; }, set onerror(fn) { this._err = fn; },
      };
    },
    head: {
      appendChild(el) {
        loads++;
        setTimeout(() => { new Function('window', extraSrc)(win); el._load(); }, 0);
      },
    },
  };
  try {
    new Function('window', 'document', 'navigator', i18nSrc)(win, doc, { language: 'zh-CN' });
    assert.strictEqual(win.i18n.t('super.title'), 'super.title', '补充分片加载前不应凭空出现非首屏词条');
    assert.strictEqual(win.i18n.isReady('zh'), false, '中文分片未加载时 isReady(zh) 应为 false');
    assert.strictEqual(win.i18n.isReady('en'), true, '英文词典完整时 isReady(en) 不应等待中文分片');
    win.i18n.setLang('en');
    const r0 = await win.i18n.ensureLang('zh');
    assert.strictEqual(r0, 'zh');
    assert.strictEqual(loads, 1, '从英文切回中文前 ensureLang(zh) 应加载中文分片');
    assert.strictEqual(win.I18N_DICT.zhComplete, true);
    win.i18n.setLang('zh');
    assert.strictEqual(win.i18n.t('super.title'), '这个文件是什么？', '补充分片加载后应能取到非首屏中文词条');
    const r1 = await win.i18n.ensureZh();
    assert.strictEqual(r1, 'zh');
    const r2 = await win.i18n.ensureZh();
    assert.strictEqual(r2, 'zh');
    assert.strictEqual(loads, 1, '重复调用 ensureZh 不应重复注入脚本');
  } finally {
    if (oldGlobal === undefined) delete global.I18N_DICT;
    else global.I18N_DICT = oldGlobal;
  }
});

done();