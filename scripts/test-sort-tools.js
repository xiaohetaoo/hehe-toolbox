'use strict';
/* lib/sort-tools.js 的行为测试。
 *
 * ============ 锁的是什么 ============
 * 排序这种"看起来简单"的东西，坑都在细节：
 *   · 中文按 Unicode 排是乱的（「大」U+5927 < 「磁」U+78C1，但拼音 D > C）
 *   · 数字开头该排在哪
 *   · 用户拖过一次之后，新增的工具不能插到他排好的中间
 *   · 拖到末尾时的索引越界
 * 这些都得真的构造数据验证，不能只看源码。
 */
const assert = require('assert');
const S = require('../lib/sort-tools');
const P = require('../lib/pinyin');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

/** 简写：按中文名排序 */
const byZh = (arr) => S.sortDefault(arr, { nameOf: (t) => t.name, initialOf: P.initialOf });

/* ---- 1. 中文按拼音，不是按 Unicode ---- */
t('ST1 中文按拼音首字母排序，不是 Unicode 顺序', () => {
  /* 【这是本模块存在的理由】按 Unicode：「大」(U+5927) 会排在「磁」(U+78C1)
   * 前面；按拼音 D 应该排在 C 后面。 */
  const input = [
    { id: '1', name: '大文件查找' },
    { id: '2', name: '磁盘分析' },
  ];
  const out = byZh(input).map((x) => x.name);
  assert.deepStrictEqual(out, ['磁盘分析', '大文件查找'],
    '拼音序应为 C(磁) 在 D(大) 前，实际：' + out.join(' / '));

  /* 反证：纯 Unicode 排序会得到相反结果 */
  const unicode = input.slice().sort((a, b) => (a.name > b.name ? 1 : -1)).map((x) => x.name);
  assert.notDeepStrictEqual(unicode, out, '如果 Unicode 序和拼音序相同，这条测试就没有意义了');
});

t('ST2 首字母相同时按原名次级排序（结果稳定）', () => {
  const input = [
    { id: 'a', name: '窗口管理' },
    { id: 'b', name: '磁盘分析' },
  ];
  const out1 = byZh(input).map((x) => x.name);
  const out2 = byZh(input.slice().reverse()).map((x) => x.name);
  assert.deepStrictEqual(out1, out2, '同一组数据换个输入顺序，结果应该一样');
});

t('ST3 真实工具名按拼音排（C/D/F/J/L/Q/S/Y）', () => {
  /* 用系统与硬件模块的真实工具名，人工核对过顺序 */
  const tools = [
    { id: 'a', name: '进程管理' }, { id: 'b', name: '磁盘空间分析' },
    { id: 'c', name: '服务与电源' }, { id: 'd', name: '硬件信息总览' },
    { id: 'e', name: '定时任务' }, { id: 'f', name: '垃圾清理' },
  ];
  const out = byZh(tools).map((x) => x.name);
  assert.deepStrictEqual(out, [
    '磁盘空间分析',  // C
    '定时任务',      // D
    '服务与电源',    // F
    '进程管理',      // J
    '垃圾清理',      // L
    '硬件信息总览',  // Y
  ], '实际：' + out.join(' / '));
});

/* ---- 2. 英文按字母 ---- */
t('ST4 英文按字母序，大小写不敏感', () => {
  const input = [
    { id: '1', name: 'zip' }, { id: '2', name: 'Add' },
    { id: '3', name: 'base64' }, { id: '4', name: 'Convert' },
  ];
  const out = S.sortDefault(input, { nameOf: (t) => t.name, initialOf: P.initialOf }).map((x) => x.name);
  assert.deepStrictEqual(out, ['Add', 'base64', 'Convert', 'zip']);
});

t('ST5 中英混排时英文在前（A-Z 都能排上）', () => {
  /* 英文名按字母排，中文名按拼音排，两者共用 A-Z 空间。
   * 「Add」(A) 应排在「磁盘」(C) 前，「base64」(B) 也在前。 */
  const input = [
    { id: '1', name: '磁盘分析' },   // C
    { id: '2', name: 'Add' },        // A
    { id: '3', name: 'base64' },     // B
  ];
  const out = S.sortDefault(input, { nameOf: (t) => t.name, initialOf: P.initialOf }).map((x) => x.name);
  assert.deepStrictEqual(out, ['Add', 'base64', '磁盘分析'], '实际：' + out.join(' / '));
});

/* ---- 3. 特殊字符 ---- */
t('ST6 数字开头的排在字母后面', () => {
  /* 用户找工具不会从数字开始找，所以数字往后放 */
  const input = [
    { id: '1', name: '7z 压缩包' },
    { id: '2', name: '磁盘分析' },
    { id: '3', name: 'Add' },
  ];
  const out = S.sortDefault(input, { nameOf: (t) => t.name, initialOf: P.initialOf }).map((x) => x.name);
  assert.strictEqual(out[out.length - 1], '7z 压缩包', '数字开头的应排最后，实际：' + out.join(' / '));
});

t('ST7 空名字 / 认不出的字符排最后，不抛错', () => {
  const input = [
    { id: '1', name: '' },
    { id: '2', name: '🎉' },
    { id: '3', name: '磁盘分析' },
  ];
  let out = null;
  assert.doesNotThrow(() => { out = S.sortDefault(input, { nameOf: (t) => t.name, initialOf: P.initialOf }); });
  assert.strictEqual(out[0].name, '磁盘分析', '正常中文名应排第一');
});

t('ST8 initialOf 缺失或抛错时退化为不排序，但绝不抛', () => {
  /* 锁的是：拼音库没加载时整个页面崩 —— 排序是锦上添花，不该拖垮页面 */
  const input = [{ id: '1', name: '磁盘' }, { id: '2', name: '进程' }];
  assert.doesNotThrow(() => S.sortDefault(input, { nameOf: (t) => t.name }));
  assert.doesNotThrow(() => S.sortDefault(input, {
    nameOf: (t) => t.name,
    initialOf: () => { throw new Error('boom'); },
  }));
});

/* ---- 4. 自定义顺序 ---- */
t('ST9 有自定义顺序时按它排', () => {
  const tools = [
    { id: 'a', name: '磁盘分析' },
    { id: 'b', name: '进程管理' },
    { id: 'c', name: '服务电源' },
  ];
  const out = S.applyCustomOrder(tools, ['c', 'a', 'b'],
    { nameOf: (t) => t.name, initialOf: P.initialOf }).map((x) => x.id);
  assert.deepStrictEqual(out, ['c', 'a', 'b']);
});

t('ST10 新加的工具排在自定义顺序之后，不插到中间', () => {
  /* 锁的是：用户排好序后加了个新工具，它插到中间打乱用户的心智模型。 */
  const tools = [
    { id: 'a', name: '磁盘分析' },
    { id: 'b', name: '进程管理' },
    { id: 'new', name: 'Add' },     // 新增的
  ];
  const out = S.applyCustomOrder(tools, ['b', 'a'],
    { nameOf: (t) => t.name, initialOf: P.initialOf }).map((x) => x.id);
  assert.deepStrictEqual(out, ['b', 'a', 'new'], '新增的应在最后，实际：' + out.join(','));
});

t('ST11 自定义顺序里有已删除的工具 id 时不报错（忽略它）', () => {
  const tools = [{ id: 'a', name: '磁盘' }];
  const out = S.applyCustomOrder(tools, ['gone', 'a'],
    { nameOf: (t) => t.name, initialOf: P.initialOf }).map((x) => x.id);
  assert.deepStrictEqual(out, ['a']);
});

t('ST12 自定义顺序为空时退回默认排序', () => {
  const tools = [{ id: 'a', name: '磁盘' }, { id: 'b', name: 'Add' }];
  const out1 = S.applyCustomOrder(tools, [],
    { nameOf: (t) => t.name, initialOf: P.initialOf }).map((x) => x.id);
  const out2 = S.sortDefault(tools, { nameOf: (t) => t.name, initialOf: P.initialOf }).map((x) => x.id);
  assert.deepStrictEqual(out1, out2);
});

/* ---- 5. 拖拽换位 ---- */
t('ST13 reorder 把元素移到目标位置', () => {
  assert.deepStrictEqual(S.reorder(['a', 'b', 'c'], 'c', 0), ['c', 'a', 'b']);
  assert.deepStrictEqual(S.reorder(['a', 'b', 'c'], 'a', 2), ['b', 'c', 'a']);
});

t('ST14 reorder 拖到末尾不越界', () => {
  /* 锁的是：targetIndex 等于原长度时插到 undefined 后面 ——
   * 数组里出现空洞，渲染时报 Cannot read property of undefined。 */
  assert.deepStrictEqual(S.reorder(['a', 'b', 'c'], 'a', 3), ['b', 'c', 'a']);
  assert.deepStrictEqual(S.reorder(['a', 'b', 'c'], 'a', 99), ['b', 'c', 'a']);
});

t('ST15 reorder 目标索引为负时夹到 0', () => {
  assert.deepStrictEqual(S.reorder(['a', 'b'], 'b', -5), ['b', 'a']);
});

t('ST16 reorder 对不存在的 id 返回原序', () => {
  assert.deepStrictEqual(S.reorder(['a', 'b'], 'zzz', 0), ['a', 'b']);
});

t('ST17 reorder 后长度不变（不丢元素）', () => {
  const src = ['a', 'b', 'c', 'd', 'e'];
  for (let i = 0; i < src.length; i++) {
    for (let j = 0; j <= src.length; j++) {
      const out = S.reorder(src, src[i], j);
      assert.strictEqual(out.length, src.length, 'i=' + i + ' j=' + j + ' 长度变了');
      assert.deepStrictEqual(out.slice().sort(), src.slice().sort(), 'i=' + i + ' j=' + j + ' 元素丢失');
    }
  }
});

/* ---- 6. store 键 ---- */
t('ST18 每个模块独立存顺序（互不影响）', () => {
  assert.strictEqual(S.storeKeyOf('system'), 'toolOrder.system');
  assert.strictEqual(S.storeKeyOf('media'), 'toolOrder.media');
  /* 空模块名也不能撞键 */
  assert.notStrictEqual(S.storeKeyOf(''), S.storeKeyOf('system'));
});

t('ST19 畸形输入不抛', () => {
  for (const bad of [null, undefined, 42, 'str', {}]) {
    assert.doesNotThrow(() => S.sortDefault(bad, { nameOf: (t) => t && t.name, initialOf: P.initialOf }));
    assert.doesNotThrow(() => S.applyCustomOrder(bad, bad, { nameOf: (t) => t && t.name, initialOf: P.initialOf }));
    assert.doesNotThrow(() => S.reorder(bad, 'a', 1));
  }
});

t('ST20 排序不修改原数组', () => {
  /* 锁的是：直接 sort 原数组 —— registry 里的工具列表被就地打乱，
   * 下次渲染顺序就不对了。 */
  const input = [{ id: 'b', name: '进程' }, { id: 'a', name: '磁盘' }];
  const snapshot = input.map((x) => x.id);
  byZh(input);
  assert.deepStrictEqual(input.map((x) => x.id), snapshot, '原数组被修改了');
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
