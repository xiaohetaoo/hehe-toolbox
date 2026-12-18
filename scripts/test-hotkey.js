'use strict';
/* lib/hotkey.js 的行为测试。
 * 快捷键功能的失败方式几乎全是"设了但不生效"，所以这里穷举
 * 各种输入形态与冲突组合。 */
const assert = require('assert');
const H = require('../lib/hotkey');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

/* ---- 1. 事件规范化 ---- */
t('K1 字母键统一大写（Ctrl+k 与 Ctrl+K 等价）', () => {
  assert.strictEqual(H.normalize({ ctrlKey: true, key: 'k', code: 'KeyK' }), 'Ctrl+K');
  assert.strictEqual(H.normalize({ ctrlKey: true, key: 'K', code: 'KeyK' }), 'Ctrl+K');
});

t('K2 修饰键顺序固定（Ctrl→Alt→Shift→Meta）', () => {
  const a = H.normalize({ shiftKey: true, ctrlKey: true, key: 'v', code: 'KeyV' });
  assert.strictEqual(a, 'Ctrl+Shift+V');
  /* 不同的按下顺序必须得到同一个结果 */
  const b = H.normalize({ ctrlKey: true, shiftKey: true, key: 'v', code: 'KeyV' });
  assert.strictEqual(b, 'Ctrl+Shift+V');
});

t('K3 数字键与功能键', () => {
  assert.strictEqual(H.normalize({ ctrlKey: true, code: 'Digit1', key: '1' }), 'Ctrl+1');
  assert.strictEqual(H.normalize({ altKey: true, code: 'F5', key: 'F5' }), 'Alt+F5');
});

t('K4 特殊键名规范化（空格/Esc/方向键）', () => {
  assert.strictEqual(H.normalize({ ctrlKey: true, key: ' ', code: 'Space' }), 'Ctrl+Space');
  assert.strictEqual(H.normalize({ key: 'Escape', code: 'Escape' }), 'Escape');
  assert.strictEqual(H.normalize({ ctrlKey: true, code: 'ArrowUp', key: 'ArrowUp' }), 'Ctrl+ArrowUp');
});

t('K5 只按修饰键不算组合键', () => {
  assert.strictEqual(H.normalize({ ctrlKey: true, key: 'Control', code: 'ControlLeft' }), '');
  assert.strictEqual(H.normalize({ shiftKey: true, key: 'Shift', code: 'ShiftLeft' }), '');
});

t('K6 code 优先于 key（不受输入法影响）', () => {
  /* 中文输入法下 key 可能是 'Process' 之类，code 仍是 KeyK */
  assert.strictEqual(H.normalize({ ctrlKey: true, key: 'Process', code: 'KeyK' }), 'Ctrl+K');
});

/* ---- 2. 字符串规范化 ---- */
t('K7 字符串形式容错（空格/大小写/简写）', () => {
  assert.strictEqual(H.normalizeString('ctrl + shift + k'), 'Ctrl+Shift+K');
  assert.strictEqual(H.normalizeString('CTRL+K'), 'Ctrl+K');
  assert.strictEqual(H.normalizeString('alt+f4'), 'Alt+F4');
  assert.strictEqual(H.normalizeString('win+k'), 'Meta+K');
});

t('K8 空/无效字符串返回空', () => {
  for (const bad of ['', '   ', null, undefined, '+++', 'ctrl+']) {
    assert.strictEqual(H.normalizeString(bad), '', '输入 ' + JSON.stringify(bad));
  }
});

/* ---- 3. 匹配 ---- */
t('K9 matches 只在完全相等时为真', () => {
  assert.ok(H.matches({ ctrlKey: true, key: 'k', code: 'KeyK' }, 'Ctrl+K'));
  assert.ok(!H.matches({ ctrlKey: true, shiftKey: true, key: 'k', code: 'KeyK' }, 'Ctrl+K'));
  assert.ok(!H.matches({ key: 'k', code: 'KeyK' }, 'Ctrl+K'));
});

t('K10 空 combo 永远不匹配', () => {
  assert.ok(!H.matches({ ctrlKey: true, key: 'k' }, ''));
  assert.ok(!H.matches({ ctrlKey: true, key: 'k' }, null));
});

/* ---- 4. 保留键 ---- */
t('K11 系统占用的组合被识别为保留', () => {
  assert.ok(H.isReserved('Alt+F4'));
  assert.ok(H.isReserved('Ctrl+Shift+Escape'));
  assert.ok(H.isReserved('Meta+L'));
  assert.ok(!H.isReserved('Ctrl+K'));
});

/* ---- 5. 合法性校验 ---- */
t('K12 正常配置校验通过', () => {
  const r = H.validate({ commandPalette: 'Ctrl+K', clipActions: 'Ctrl+Shift+V' });
  assert.ok(r.ok, '不该报错：' + JSON.stringify(r.errors));
});

t('K13 冲突（两个动作同一键）被报出，且指明与谁冲突', () => {
  const r = H.validate({ a: 'Ctrl+K', b: 'Ctrl+K' });
  assert.ok(!r.ok);
  const dup = r.errors.find((e) => e.reason.startsWith('duplicate-with:'));
  assert.ok(dup, '没有报出冲突');
  assert.ok(dup.reason.includes('a'), '冲突理由没指明对方：' + dup.reason);
});

t('K14 冲突判定不受写法影响（ctrl+k 与 Ctrl+K 算同一个）', () => {
  const r = H.validate({ a: 'ctrl+k', b: 'Ctrl+K' });
  assert.ok(!r.ok, '不同写法被判成不冲突了');
});

t('K15 单个键（无修饰键）被拒 —— 会干扰正常输入', () => {
  const r = H.validate({ x: 'K' });
  assert.ok(!r.ok);
  assert.strictEqual(r.errors[0].reason, 'needs-modifier');
});

t('K16 系统保留键被拒', () => {
  const r = H.validate({ x: 'Alt+F4' });
  assert.ok(!r.ok);
  assert.strictEqual(r.errors[0].reason, 'reserved');
});

t('K17 无法识别的写法被拒', () => {
  for (const bad of ['Ctrl+NotAKey', 'Ctrl+F13', 'Ctrl+F99']) {
    const r = H.validate({ x: bad });
    assert.ok(!r.ok, bad + ' 不该通过');
    assert.strictEqual(r.errors[0].reason, 'unrecognized');
  }
  assert.strictEqual(H.normalizeString('Ctrl+f12'), 'Ctrl+F12');
});

t('K18 空值动作被忽略（表示"不绑定"）', () => {
  const r = H.validate({ a: 'Ctrl+K', b: '' });
  assert.ok(r.ok, '空值不该报错：' + JSON.stringify(r.errors));
});

/* ---- 6. 展示 ---- */
t('K19 display 把 Meta 显示成 Win', () => {
  assert.strictEqual(H.display('Meta+K'), 'Win+K');
  assert.strictEqual(H.display('Ctrl+Shift+V'), 'Ctrl+Shift+V');
});

/* ---- 7. 往返一致性 ---- */
t('K20 事件 → 字符串 → 匹配 全程一致', () => {
  const ev = { ctrlKey: true, altKey: true, key: 'j', code: 'KeyJ' };
  const combo = H.normalize(ev);
  assert.strictEqual(combo, 'Ctrl+Alt+J');
  assert.ok(H.matches(ev, combo), '规范化后匹配不上自己');
  assert.ok(H.matches(ev, H.normalizeString(combo)), '字符串形式匹配不上');
});

t('K21 畸形输入不抛', () => {
  for (const bad of [null, undefined, {}, { key: '' }, { code: '' }, 0, '']) {
    assert.doesNotThrow(() => H.normalize(bad), '输入 ' + JSON.stringify(bad));
    assert.doesNotThrow(() => H.validate(bad || {}));
  }
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
