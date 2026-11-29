'use strict';
/* js/page-hotkeys.js 的行为测试。
 *
 * ============ 锁的是什么 ============
 * 页面内快捷键最容易出三类错：
 *   ① 用户在文本框里打字，快捷键把输入抢走（Ctrl+A 全选文字变全选列表）
 *   ② 同一页两个动作绑同一个键 —— 后绑的静默覆盖先绑的
 *   ③ 不合法的组合（单键、系统保留键）也能注册成功，按了没反应还不报错
 * 这三类都只能用"真的构造按键事件"验证，断言源码里有某个字段没意义。
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

/** 建一个沙箱：加载 lib/hotkey.js + js/page-hotkeys.js */
function sandbox() {
  const sb = { window: null, globalThis: null, console };
  sb.window = sb;
  sb.globalThis = sb;
  const ctx = vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'lib', 'hotkey.js'), 'utf8'), ctx, { filename: 'hotkey.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'page-hotkeys.js'), 'utf8'), ctx, { filename: 'page-hotkeys.js' });
  return sb;
}

/** 造一个键盘事件（只带 handleKey 用到的字段） */
function key(k, opts) {
  const o = opts || {};
  return {
    key: k,
    code: o.code || '',
    ctrlKey: !!o.ctrl,
    altKey: !!o.alt,
    shiftKey: !!o.shift,
    metaKey: !!o.meta,
    target: o.target || { tagName: 'DIV' },
    prevented: false,
    stopped: false,
    preventDefault() { this.prevented = true; },
    stopPropagation() { this.stopped = true; },
  };
}

/* ---- 1. 注册与基本触发 ---- */
t('P1 注册后按对应组合能触发动作', () => {
  const sb = sandbox();
  let ran = 0;
  sb.PageHotkeys.register('p1', [
    { id: 'go', combo: 'Ctrl+Enter', label: '开始', run: () => { ran++; } },
  ]);
  const hit = sb.PageHotkeys.handleKey(key('Enter', { ctrl: true }));
  assert.ok(hit, '没被识别');
  assert.strictEqual(ran, 1, '动作没执行');
});

t('P2 不匹配的键不触发', () => {
  const sb = sandbox();
  let ran = 0;
  sb.PageHotkeys.register('p2', [
    { id: 'go', combo: 'Ctrl+Enter', label: '开始', run: () => { ran++; } },
  ]);
  const hit = sb.PageHotkeys.handleKey(key('Escape'));
  assert.ok(!hit);
  assert.strictEqual(ran, 0);
});

t('P3 命中时调用 preventDefault 与 stopPropagation', () => {
  /* 锁的是：命中了但不阻止默认行为 —— 浏览器/Electron 会同时执行默认动作，
   * 比如 Ctrl+S 既跑了本页保存又弹了另存为对话框。 */
  const sb = sandbox();
  sb.PageHotkeys.register('p3', [
    { id: 'save', combo: 'Ctrl+S', label: '保存', run: () => {} },
  ]);
  const e = key('s', { ctrl: true });
  sb.PageHotkeys.handleKey(e);
  assert.ok(e.prevented, '没有 preventDefault');
  assert.ok(e.stopped, '没有 stopPropagation');
});

t('P4 多个动作各管各的键', () => {
  const sb = sandbox();
  const hits = [];
  sb.PageHotkeys.register('p4', [
    { id: 'a', combo: 'Ctrl+1', label: 'A', run: () => hits.push('a') },
    { id: 'b', combo: 'Ctrl+2', label: 'B', run: () => hits.push('b') },
  ]);
  sb.PageHotkeys.handleKey(key('2', { ctrl: true }));
  sb.PageHotkeys.handleKey(key('1', { ctrl: true }));
  assert.deepStrictEqual(hits, ['b', 'a']);
});

/* ---- 2. 输入框保护（最容易出的一类） ---- */
t('P5 在输入框里按无修饰键不抢（打字优先）', () => {
  /* 锁的是：用户在文本框里按普通键，页面动作把输入吃了 —— 打不了字。 */
  const sb = sandbox();
  let ran = 0;
  sb.PageHotkeys.register('p5', [
    { id: 'x', combo: 'Ctrl+A', label: '全选', run: () => { ran++; } },
  ]);
  /* 无修饰键在输入框里：直接放行 */
  const hit = sb.PageHotkeys.handleKey(key('a', { target: { tagName: 'INPUT' } }));
  assert.ok(!hit);
  assert.strictEqual(ran, 0);
});

t('P6 在输入框里按带 Ctrl 的组合仍能触发（明确命令意图）', () => {
  /* 锁的是：一律屏蔽输入框 —— 用户在搜索框里按 Ctrl+S 保存不了。 */
  const sb = sandbox();
  let ran = 0;
  sb.PageHotkeys.register('p6', [
    { id: 'save', combo: 'Ctrl+S', label: '保存', run: () => { ran++; } },
  ]);
  const hit = sb.PageHotkeys.handleKey(key('s', { ctrl: true, target: { tagName: 'INPUT' } }));
  assert.ok(hit, '输入框里的 Ctrl+S 没触发');
  assert.strictEqual(ran, 1);
});

t('P7 textarea 与 contentEditable 同样受保护', () => {
  const sb = sandbox();
  let ran = 0;
  sb.PageHotkeys.register('p7', [
    { id: 'x', combo: 'Ctrl+A', label: '全选', run: () => { ran++; } },
  ]);
  sb.PageHotkeys.handleKey(key('a', { target: { tagName: 'TEXTAREA' } }));
  sb.PageHotkeys.handleKey(key('a', { target: { tagName: 'DIV', isContentEditable: true } }));
  assert.strictEqual(ran, 0, '输入控件里被抢了');
});

t('P8 焦点在普通元素上时无修饰键也能触发', () => {
  const sb = sandbox();
  let ran = 0;
  sb.PageHotkeys.register('p8', [
    { id: 'x', combo: 'Ctrl+A', label: '全选', run: () => { ran++; } },
  ]);
  const hit = sb.PageHotkeys.handleKey(key('a', { ctrl: true, target: { tagName: 'DIV' } }));
  assert.ok(hit);
  assert.strictEqual(ran, 1);
});

/* ---- 3. 非法组合与冲突 ---- */
t('P9 同一页撞键：保留先注册的，后一个进 conflicts', () => {
  /* 锁的是：后绑的静默覆盖先绑的 —— 用户不知道哪个生效。 */
  const sb = sandbox();
  const hits = [];
  const r = sb.PageHotkeys.register('p9', [
    { id: 'first', combo: 'Ctrl+Enter', label: 'A', run: () => hits.push('first') },
    { id: 'second', combo: 'Ctrl+Enter', label: 'B', run: () => hits.push('second') },
  ]);
  assert.strictEqual(r.conflicts.length, 1, '没报冲突');
  sb.PageHotkeys.handleKey(key('Enter', { ctrl: true }));
  assert.deepStrictEqual(hits, ['first'], '后注册的覆盖了先注册的');
});

t('P10 无修饰键的单键被拒绝（会干扰正常输入）', () => {
  /* 锁的是：允许单键做快捷键 —— 用户一打字就误触发。 */
  const sb = sandbox();
  let ran = 0;
  const r = sb.PageHotkeys.register('p10', [
    { id: 'bad', combo: 'F5', label: '刷新', run: () => { ran++; } },
  ]);
  assert.ok(r.conflicts.some((x) => /不合法/.test(x)), '非法组合没被拒绝：' + JSON.stringify(r.conflicts));
  sb.PageHotkeys.handleKey(key('F5'));
  assert.strictEqual(ran, 0, '非法组合居然能触发');
});

t('P11 系统保留键被拒绝', () => {
  /* 锁的是：允许 Alt+F4 —— 根本到不了应用，按了没反应。 */
  const sb = sandbox();
  const r = sb.PageHotkeys.register('p11', [
    { id: 'close', combo: 'Alt+F4', label: '关闭', run: () => {} },
  ]);
  assert.ok(r.conflicts.length >= 1, 'Alt+F4 没被拒绝');
});

t('P12 一个组合非法不影响同页其它合法组合', () => {
  /* 锁的是：整表校验失败就一个都不注册 —— 用户写错一个丢掉整页快捷键。 */
  const sb = sandbox();
  let ran = 0;
  sb.PageHotkeys.register('p12', [
    { id: 'bad', combo: 'F5', label: '坏', run: () => {} },
    { id: 'good', combo: 'Ctrl+S', label: '好', run: () => { ran++; } },
  ]);
  const hit = sb.PageHotkeys.handleKey(key('s', { ctrl: true }));
  assert.ok(hit, '合法组合也被连累丢掉了');
  assert.strictEqual(ran, 1);
});

/* ---- 4. 页面切换 ---- */
t('P13 重新 register 会替换上一页的表', () => {
  const sb = sandbox();
  const hits = [];
  sb.PageHotkeys.register('pageA', [
    { id: 'a', combo: 'Ctrl+A', label: 'A', run: () => hits.push('A') },
  ]);
  sb.PageHotkeys.register('pageB', [
    { id: 'b', combo: 'Ctrl+B', label: 'B', run: () => hits.push('B') },
  ]);
  sb.PageHotkeys.handleKey(key('a', { ctrl: true }));
  assert.deepStrictEqual(hits, [], '上一页的快捷键还在生效');
  sb.PageHotkeys.handleKey(key('b', { ctrl: true }));
  assert.deepStrictEqual(hits, ['B']);
});

t('P14 dispose 只清自己那一份（旧页 dispose 不误清新页）', () => {
  /* 锁的是：切页时序里旧页的 dispose 晚于新页 register ——
   * 那会把新页刚注册的表清掉，快捷键整页失效。 */
  const sb = sandbox();
  const rA = sb.PageHotkeys.register('A', [{ id: 'a', combo: 'Ctrl+A', label: 'A', run: () => {} }]);
  sb.PageHotkeys.register('B', [{ id: 'b', combo: 'Ctrl+B', label: 'B', run: () => {} }]);
  rA.dispose();   // 旧页晚到的 dispose
  assert.strictEqual(sb.PageHotkeys.pageName(), 'B', '新页被旧页的 dispose 清掉了');
  assert.strictEqual(sb.PageHotkeys.list().length, 1, '新页快捷键丢失');
});

t('P15 clear() 能彻底清空', () => {
  const sb = sandbox();
  sb.PageHotkeys.register('x', [{ id: 'a', combo: 'Ctrl+A', label: 'A', run: () => {} }]);
  sb.PageHotkeys.clear();
  assert.strictEqual(sb.PageHotkeys.list().length, 0);
  assert.ok(!sb.PageHotkeys.handleKey(key('a', { ctrl: true })));
});

/* ---- 5. 诊断与健壮性 ---- */
t('P16 list() 返回当前页的组合，供设置页展示', () => {
  const sb = sandbox();
  sb.PageHotkeys.register('x', [
    { id: 'a', combo: 'Ctrl+1', label: '一', run: () => {} },
    { id: 'b', combo: 'Ctrl+2', label: '二', run: () => {} },
  ]);
  const got = sb.PageHotkeys.list();
  assert.strictEqual(got.length, 2);
  assert.ok(got.some((x) => x.label === '一'));
});

t('P17 动作抛错不影响后续按键', () => {
  const sb = sandbox();
  let ran = 0;
  sb.PageHotkeys.register('x', [
    { id: 'boom', combo: 'Ctrl+1', label: '炸', run: () => { throw new Error('x'); } },
    { id: 'ok', combo: 'Ctrl+2', label: '好', run: () => { ran++; } },
  ]);
  assert.doesNotThrow(() => sb.PageHotkeys.handleKey(key('1', { ctrl: true })));
  sb.PageHotkeys.handleKey(key('2', { ctrl: true }));
  assert.strictEqual(ran, 1);
});

t('P18 畸形输入不抛', () => {
  const sb = sandbox();
  assert.doesNotThrow(() => {
    sb.PageHotkeys.register('x', null);
    sb.PageHotkeys.register('x', [null, undefined, 42, {}]);
    sb.PageHotkeys.handleKey({ key: 'a' });   // 缺字段的事件
  });
});

t('P19 没有注册任何页面时按键直接放行', () => {
  const sb = sandbox();
  assert.ok(!sb.PageHotkeys.handleKey(key('a', { ctrl: true })));
});

t('P20 空组合/超长组合被忽略', () => {
  const sb = sandbox();
  sb.PageHotkeys.register('x', [
    { id: 'e', combo: '', label: '空', run: () => {} },
    { id: 'l', combo: 'Ctrl+' + 'A'.repeat(60), label: '长', run: () => {} },
  ]);
  assert.strictEqual(sb.PageHotkeys.list().length, 0);
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
