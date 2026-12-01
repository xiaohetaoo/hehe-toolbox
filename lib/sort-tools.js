'use strict';
/* 工具卡片的排序规则。
 *
 * ============ 解决什么 ============
 * 原来卡片顺序是「注册顺序」—— 也就是代码里 register() 的先后。
 * 那对开发者有意义（跟文件组织对应），对用户毫无意义：
 * 用户在一个模块里找工具，靠的是名字。而中文名字的直接排序
 * （按 Unicode）也不对：「磁盘」的「磁」和「大小」的「大」，
 * Unicode 顺序和用户脑子里的拼音顺序完全不同。
 *
 * ============ 两条排序 ============
 *   默认：中文按拼音首字母（A-Z），英文按字母（A-Z），数字排最后
 *   自定义：用户拖拽过的顺序，优先级最高
 *
 * 【为什么默认排序也要能覆盖】
 * 用户拖过一次之后，他不希望下次进来又变回字母序。但也不能让他
 * 一旦拖过就永远没有「恢复默认」的退路 —— 所以自定义顺序是**稀疏的**：
 * 只记录被拖动过的工具，没动过的仍按默认序插在后面。
 *
 * 不过实测更符合直觉的做法是：一旦开始拖，就把整组顺序固化下来。
 * 否则「我拖了 A 到第一位，但 B 还在 A 前面」这种事会让用户困惑。
 * 所以这里用**完整快照**：拖拽时把当前整组顺序存下来。
 */

/**
 * 取一个工具名的排序键。
 *
 * 【为什么要用拼音】中文按 Unicode 排是乱的（「磁」U+78C1、「大」U+5927，
 * 于是「大」排在「磁」前面）。用户找东西时脑子里想的是发音。
 *
 * @param {string} name
 * @param {(zh:string)=>string} initialOf 取拼音首字母的函数（来自 lib/pinyin.js）
 * @returns {{key:string, group:number}} group: 0=英文/拼音, 1=数字, 2=其他
 */
function sortKeyOf(name, initialOf) {
  const s = String(name || '').trim();
  if (!s) return { key: '\uffff', group: 2 };
  const first = s[0];

  /* 数字开头：排在字母后面（用户找工具不会从数字开始找） */
  if (/[0-9]/.test(first)) {
    return { key: s.toLowerCase(), group: 1 };
  }
  /* 英文字母开头：直接用 */
  if (/[A-Za-z]/.test(first)) {
    return { key: s.toLowerCase(), group: 0 };
  }
  /* 中文开头：取拼音首字母 */
  let ini = '';
  try {
    ini = typeof initialOf === 'function' ? String(initialOf(first) || '') : '';
  } catch (e) { ini = ''; }
  ini = ini.trim().toLowerCase();
  if (ini && /^[a-z]$/.test(ini)) {
    /* 首字母相同的，再用原名做次级排序，保证稳定且可预期 */
    return { key: ini + '\u0000' + s, group: 0 };
  }
  /* 认不出的字符（表情、符号等）排最后 */
  return { key: '\uffff' + s, group: 2 };
}

/**
 * 按默认规则排序。
 * @param {Array<any>} tools 工具对象数组（需要 name/nameEn 字段）
 * @param {{nameOf?:(t:any)=>string, initialOf?:(zh:string)=>string}} [opts]
 * @returns {Array<any>} 新数组（不改原数组）
 */
function sortDefault(tools, opts) {
  /** @type {any} */
  const o = opts || {};
  const nameOf = typeof o.nameOf === 'function' ? o.nameOf : (t) => String(t && (t.name || ''));
  const initialOf = o.initialOf;

  return (Array.isArray(tools) ? tools.slice() : []).sort((a, b) => {
    const ka = sortKeyOf(nameOf(a), initialOf);
    const kb = sortKeyOf(nameOf(b), initialOf);
    if (ka.group !== kb.group) return ka.group - kb.group;
    /* 中文键是「首字母\0原名」，英文键是「原小写名」。
     * 直接字符串比较：首字母不同时比较首字母，相同时比较原名。 */
    if (ka.key < kb.key) return -1;
    if (ka.key > kb.key) return 1;
    return 0;
  });
}

/**
 * 应用自定义顺序。
 *
 * 【语义】custom 是完整快照（工具 id 数组）。
 *   · 在 custom 里的按 custom 的位置排
 *   · 不在 custom 里的（新加的工具）排在最后，按默认序
 * 这样「新增工具后不会插到用户排好的中间去」。
 *
 * @param {Array<any>} tools
 * @param {string[]} custom
 * @param {{nameOf?:(t:any)=>string, initialOf?:(zh:string)=>string}} [opts]
 *   同 sortDefault（用于给不在 custom 里的工具排序）
 * @returns {Array<any>}
 */
function applyCustomOrder(tools, custom, opts) {
  const list = Array.isArray(tools) ? tools.slice() : [];
  const order = Array.isArray(custom) ? custom.filter((x) => typeof x === 'string') : [];
  if (!order.length) return sortDefault(list, opts);

  const pos = new Map();
  order.forEach((id, i) => { if (!pos.has(id)) pos.set(id, i); });

  const inCustom = [];
  const rest = [];
  for (const t of list) {
    if (t && pos.has(t.id)) inCustom.push(t);
    else rest.push(t);
  }
  inCustom.sort((a, b) => pos.get(a.id) - pos.get(b.id));
  /* 不在自定义里的按默认序排在后面 */
  return inCustom.concat(sortDefault(rest, opts));
}

/**
 * 拖拽后计算新顺序。
 *
 * @param {string[]} currentIds 拖动前的完整 id 序
 * @param {string} dragId 被拖的那个
 * @param {number} targetIndex 放到第几位（0 起）
 * @returns {string[]} 新序
 */
function reorder(currentIds, dragId, targetIndex) {
  const list = Array.isArray(currentIds) ? currentIds.slice() : [];
  const from = list.indexOf(dragId);
  if (from < 0) return list;
  list.splice(from, 1);
  /* 【索引要夹紧】拖到末尾时 targetIndex 可能等于原长度，
   * 删掉一个元素后长度少 1，不夹紧会插到 undefined 后面。 */
  const to = Math.max(0, Math.min(list.length, Math.floor(Number(targetIndex) || 0)));
  list.splice(to, 0, dragId);
  return list;
}

/** 把一组顺序存成 store 用的键：按模块分开存，各模块互不影响 */
function storeKeyOf(moduleId) {
  return 'toolOrder.' + String(moduleId || '');
}

/* ============ 双环境导出（UMD 极简版）============
 * 【为什么不能直接写 module.exports】这个文件要同时被两处加载：
 *   · node 测试：require('../lib/sort-tools') → 走 module.exports
 *   · 浏览器：<script src="lib/sort-tools.js"> → 走 window.SortTools
 * 浏览器里根本没有 `module` 这个变量，直接写会在加载时抛
 * 「module is not defined」，整个页面白屏。
 * 这个坑真的踩过：test-lib-globals 与 test-home-search 同时红。
 *
 * 与 lib/pinyin.js 的写法保持一致。 */
(function (root, api) {
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  /* 【@type {any}】root 是 globalThis，直接取属性 tsc 会报
   * "Property 'SortTools' does not exist on type typeof globalThis"。
   * 这是项目里所有 UMD 模块的统一写法（见 lib/pinyin.js 等），
   * 目的是让同一个文件既能被 require 又能挂到 window 上。 */
  /** @type {any} */
  const g = root;
  if (g) g.SortTools = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, {
  sortKeyOf, sortDefault, applyCustomOrder, reorder, storeKeyOf,
});
