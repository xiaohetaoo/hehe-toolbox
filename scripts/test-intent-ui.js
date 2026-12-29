'use strict';
/* 需求词推荐卡（js/intent-ui.js）的真实渲染行为：用最小 DOM 驱动，
 * 目录数据用真实的 IntentCatalog 与 AppCatalog，不 Mock 匹配结果。 */
const assert = require('assert');
const vm = require('vm');
const { t, done, readText } = require('./lib/harness');

class FakeEl {
  constructor(tag) {
    this.tagName = String(tag || '').toUpperCase();
    this.children = [];
    this.attrs = {};
    this.className = '';
    this._text = '';
    this.listeners = {};
    this.parent = null;
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k]; }
  appendChild(c) { c.parent = this; this.children.push(c); return c; }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  click() {
    const ev = { prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } };
    for (const fn of (this.listeners.click || [])) fn(ev);
    return ev;
  }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this._text = v == null ? '' : String(v); this.children = []; }
  querySelectorAll(cls) {
    const want = cls.replace(/^\./, '');
    const out = [];
    const walk = (n) => {
      for (const c of n.children) {
        if (String(c.className).split(/\s+/).includes(want)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(cls) { return this.querySelectorAll(cls)[0] || null; }
}

function loadUi(overrides) {
  const sandbox = {
    console,
    document: { createElement: (tag) => new FakeEl(tag) },
    i18n: { lang: 'zh' },
    api: { invoke: (ch, arg) => Promise.resolve({ ch, arg }) },
    Channels: { CHANNELS: { SHELL: { OPEN_URL: 'shell:open-url' } } },
    ui: { toast: () => {} },
    App: { openTool: (id) => { sandbox.__opened.push(id); } },
    __opened: [],
  };
  Object.assign(sandbox, overrides || {});
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const rel of ['lib/app-catalog.js', 'lib/intent-catalog.js', 'js/intent-ui.js']) {
    vm.runInContext(readText(rel), sandbox, { filename: rel });
  }
  return sandbox;
}

t('IU1 单个意图渲染主按钮与备选按钮，理由和体积许可都来自目录', () => {
  const sb = loadUi();
  const box = new FakeEl('div');
  const matches = sb.IntentCatalog.search('人声分离');
  const n = sb.IntentUI.renderMatches(box, matches, { query: '人声分离' });
  assert.strictEqual(n, 1);
  const card = box.querySelector('.intent-card');
  assert.ok(card, '应渲染推荐卡片');
  assert.strictEqual(card.getAttribute('data-intent'), 'vocal-remover');
  assert.ok(card.textContent.includes('Ultimate Vocal Remover'), '卡片应显示软件名');
  assert.ok(card.textContent.includes('免费'), '卡片应显示许可/免费说明');
  const btn = card.querySelector('.intent-main-btn');
  assert.ok(btn, '第一项应有主操作按钮');
  assert.ok(btn.textContent.includes('UVR'), 'UVR 主按钮文案应带软件名');
  assert.ok(!box.textContent.includes('请选择'), '明确需求不应显示歧义标题');
});

t('IU2 语音生成给出三选一，共享别名标题说明原因', () => {
  const sb = loadUi();
  const box = new FakeEl('div');
  const matches = sb.IntentCatalog.search('语音生成');
  sb.IntentUI.renderMatches(box, matches, { query: '语音生成' });
  assert.strictEqual(box.querySelectorAll('.intent-card').length, 3);
  assert.ok(box.textContent.includes('可能指这几种需求'), '共享别名应提示用户选择');
  const names = box.querySelectorAll('.intent-app-name').map((e) => e.textContent);
  assert.ok(names.some((x) => x.includes('Balabolka')), '文字转语音应显示 Balabolka');
  assert.ok(names.some((x) => x.includes('GPT-SoVITS')), '声音克隆应显示 GPT-SoVITS');
  assert.strictEqual(box.querySelectorAll('.intent-main-btn').length, 3, '三张卡各有一个主按钮');
});

t('IU3 点击软件按钮按回调定位详情，默认跳转软件库并挂起待打开目标', () => {
  const sb = loadUi();
  const box = new FakeEl('div');
  const seen = [];
  sb.IntentUI.renderMatches(box, sb.IntentCatalog.search('人声分离'), {
    query: '人声分离', onApp: (appId, intentId) => seen.push({ appId, intentId }),
  });
  box.querySelector('.intent-main-btn').click();
  assert.strictEqual(seen.length, 1);
  assert.strictEqual(seen[0].appId, 'uvr');
  assert.strictEqual(seen[0].intentId, 'vocal-remover');

  const box2 = new FakeEl('div');
  sb.IntentUI.renderMatches(box2, sb.IntentCatalog.search('人声分离'), { query: '人声分离' });
  box2.querySelector('.intent-main-btn').click();
  assert.deepStrictEqual(Array.from(sb.__opened), ['app-library'], '点击推荐应打开软件库');
  const pending = sb.IntentUI.consumePending();
  assert.ok(pending && pending.appId === 'uvr' && pending.intentId === 'vocal-remover');
  assert.strictEqual(sb.IntentUI.consumePending(), null, '待打开目标只能用一次');
});

t('IU4 有 AppLibraryUI 时直接定位软件或搜索词，不再挂起目标', () => {
  const calls = [];
  const sb = loadUi({
    AppLibraryUI: {
      focusApp: (appId, intentId) => calls.push(['app', appId, intentId]),
      focusSearch: (q) => calls.push(['search', q]),
    },
  });
  sb.IntentUI.openApp('uvr', 'vocal-remover');
  sb.IntentUI.openSearch('语音生成');
  assert.deepStrictEqual(calls, [['app', 'uvr', 'vocal-remover'], ['search', '语音生成']]);
  assert.deepStrictEqual(sb.__opened, ['app-library', 'app-library']);
  assert.strictEqual(sb.IntentUI.consumePending(), null);
});

t('IU5 指南按钮只打开 HTTPS 官方页面，部署类项目不伪装成安装按钮', () => {
  const invokes = [];
  const sb = loadUi({
    api: { invoke: (ch, arg) => { invokes.push({ ch, arg }); return Promise.resolve({ ok: true }); } },
  });
  const box = new FakeEl('div');
  sb.IntentUI.renderMatches(box, sb.IntentCatalog.search('声音克隆'), { query: '声音克隆' });
  const card = box.querySelector('.intent-card');
  assert.ok(card.getAttribute('data-intent') === 'voice-clone');
  const guideBtn = card.querySelector('.intent-main-btn');
  assert.ok(guideBtn && guideBtn.getAttribute('data-guide'), '指南卡主按钮应指向官方指南而不是安装软件');
  assert.ok(guideBtn.textContent.includes('查看官方仓库'), '应显示查看官方仓库按钮');
  guideBtn.click();
  assert.strictEqual(invokes.length, 1);
  assert.strictEqual(invokes[0].ch, 'shell:open-url');
  assert.ok(/^https:\/\/github\.com\//.test(invokes[0].arg), '指南链接必须是 HTTPS 官方仓库');
});

t('IU6 英文模式全英文输出，不夹中文标题/理由/风险提示', () => {
  const sb = loadUi({ i18n: { lang: 'en' } });
  for (const q of ['vocal remover', 'speech to text', 'ai voice', 'file recovery', 'bootable usb']) {
    const box = new FakeEl('div');
    sb.IntentUI.renderMatches(box, sb.IntentCatalog.search(q), { query: q });
    const text = box.textContent;
    assert.ok(text.length > 0, q + ' 英文模式应有推荐');
    assert.ok(!/[\u4e00-\u9fff]/.test(text), q + ' 英文推荐夹了中文：' + text);
  }
  const box = new FakeEl('div');
  sb.IntentUI.renderMatches(box, sb.IntentCatalog.search('speech to text'), { query: 'speech to text' });
  assert.ok(box.textContent.includes('View & install') || box.textContent.includes('View & install Buzz'), '主按钮应为英文');
});

done();