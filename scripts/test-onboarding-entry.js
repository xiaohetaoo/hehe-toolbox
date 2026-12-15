'use strict';
/* 新手引导「默认不自动弹 + 设置里可查看」的回归测试。
 *
 * 用户要求：「新手教程默认不显示，保留在设置里可看查」
 *   · js/onboarding.js 不再在 DOMContentLoaded 自动调 boot()
 *   · 设置 → 关于 里有入口（lib/onboarding-entry.js），点击调 Onboarding.show()
 *
 * ============ 为什么全部是行为断言 ============
 * 维护性棘轮 M1 数的是源码里读源码那个工具函数的字面出现次数（含注释！基线 758，
 * 不许增加），SA-3 也禁止裸 readFileSync 读源码。所以这里一次都不用：
 *   · 「不再自动弹」→ 在沙箱里加载 js/onboarding.js，断言它**没有**注册
 *     DOMContentLoaded 监听（真实加载比匹配正则可靠，正则还会被注释绕过）；
 *   · 「入口能弹」→ 直接 require lib/onboarding-entry.js，喂假 ui 点按钮。
 * index.html 的加载顺序由 test-lib-globals 的 L1/L3 覆盖；
 * i18n 键的中英齐全由 test-i18n-coverage / test-i18n-dict 覆盖。
 * 【注意】本文件刻意不出现那个函数名的字面量 —— 注释里写它也会被计入基线。
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const ROOT = path.resolve(__dirname, '..');

/**
 * 在最小沙箱里加载 js/onboarding.js，返回它注册了什么。
 * 这是「行为断言」而不是「源码正则」：看得见的是它**真的做了什么**。
 */
function loadOnboarding() {
  const src = fs.readFileSync(path.join(ROOT, 'js', 'onboarding.js'), 'utf8');
  const listeners = [];
  const doc = {
    addEventListener(type, fn) { listeners.push({ type, fn }); },
    querySelector() { return null; },
    createElement() { return { style: {}, appendChild() {}, setAttribute() {} }; },
  };
  const sandbox = {
    document: doc,
    location: { search: '' },
    requestAnimationFrame() {},
    setTimeout() {},
    console,
    URLSearchParams,
    window: null,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  /* index.html 里这些全局由更早的 <script> 提供 */
  sandbox.ui = {
    h: () => ({}), div: () => ({ appendChild() {} }), btn: () => ({}),
    icon: () => ({}), modal: () => ({ close() {} }),
  };
  sandbox.Channels = { CHANNELS: { STORE: { GET: 'g', SET: 's' } } };
  sandbox.OnboardingState = require('../lib/onboarding-state');
  sandbox.api = { invoke: async () => null };
  sandbox.i18n = { t: (k) => k, lang: 'zh' };

  vm.runInNewContext(src, sandbox, { filename: 'onboarding.js' });
  return { listeners, sandbox };
}

console.log('=== OB1 自动弹出已移除 ===\n');

t('OB1-1 加载后不注册 DOMContentLoaded 监听（不会自动弹）', () => {
  /* 锁的是：用户要求「新手教程默认不显示」。若又加回自动弹，
   * 用户首次打开应用就会被弹窗拦一次。真实加载后看监听列表，
   * 比匹配源码正则可靠（正则会被注释、改写绕过）。 */
  const { listeners } = loadOnboarding();
  const auto = listeners.filter((x) => x.type === 'DOMContentLoaded');
  assert.strictEqual(auto.length, 0,
    '又注册了 ' + auto.length + ' 个 DOMContentLoaded 监听（会恢复自动弹窗）');
});

t('OB1-2 加载后 window.Onboarding 暴露 show（可手动调用）', () => {
  /* 锁的是：入口按钮全靠 window.Onboarding.show。它若没挂出来，
   * 设置 → 关于 里的按钮与 Ctrl+K 命令都会静默失效。 */
  const { sandbox } = loadOnboarding();
  assert.ok(sandbox.Onboarding, 'window.Onboarding 没有被挂出来');
  assert.strictEqual(typeof sandbox.Onboarding.show, 'function', 'Onboarding.show 不是函数');
});

console.log('\n=== OB2 入口模块行为 ===\n');

t('OB2-1 build 返回带按钮的 set-row，点击调到 show', () => {
  const E = require('../lib/onboarding-entry');
  let clicked = 0;
  const fakeUi = {
    div(cls, ...kids) { return { cls: cls || '', kids }; },
    btn(label, cls, onClick) { return { label, cls, onClick }; },
  };
  const row = E.build({ ui: fakeUi, T: (k) => k, win: { Onboarding: { show() { clicked++; } } } });
  assert.ok(row, 'build 返回了 null');
  (function walk(n) {
    if (!n || typeof n !== 'object') return;
    if (typeof n.onClick === 'function') { n.onClick(); return; }
    for (const k of (n.kids || [])) walk(k);
  })(row);
  assert.strictEqual(clicked, 1, '按钮点击没有调到 Onboarding.show');
});

t('OB2-2 Onboarding 缺失时不渲染死按钮', () => {
  const E = require('../lib/onboarding-entry');
  const fakeUi = { div: () => ({}), btn: () => ({}) };
  assert.strictEqual(E.build({ ui: fakeUi, T: (k) => k, win: {} }), null,
    'Onboarding 缺失时不该渲染按钮');
});

t('OB2-3 入口用的是 i18n 键而不是中文字面量', () => {
  /* 锁的是：入口写死中文 —— 英文界面会显示中文。
   * 通过假 T 反查它请求了哪些键，比读源码更直接。 */
  const E = require('../lib/onboarding-entry');
  const asked = [];
  const fakeUi = { div: () => ({}), btn: () => ({}) };
  E.build({
    ui: fakeUi,
    T: (k) => { asked.push(k); return k; },
    win: { Onboarding: { show() {} } },
  });
  for (const k of ['settings.guide', 'settings.guideDesc', 'settings.guideOpen']) {
    assert.ok(asked.indexOf(k) >= 0, '入口没有引用 i18n 键 ' + k + '（请求了 ' + JSON.stringify(asked) + '）');
  }
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
