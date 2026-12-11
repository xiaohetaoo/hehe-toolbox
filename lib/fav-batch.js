'use strict';
/* 收藏页批量管理的纯逻辑。
 *
 * ============ 为什么单独拆一个模块 ============
 * 批量操作的风险集中在「集合运算」上：删错一个、留错一个，用户不会立刻发现，
 * 而收藏是用户自己攒出来的东西，丢了很难记起原来有哪些。
 *
 * 这些逻辑（全选/半选/反选/批量移除/批量隐藏）都能用纯函数表达，
 * 所以拆出来放到 Node 里直接测，不依赖 Electron 与 DOM。
 *
 * ============ 三个必须守住的不变量 ============
 *
 * ① **顺序不能变**：批量移除后，剩下收藏的相对顺序必须与原来一致。
 *    收藏顺序是用户用拖拽排出来的（CardDrag.attachFavorites），
 *    用 filter 之外的方式重排会把它弄乱。
 *
 * ② **只动可见项**：被「隐藏卡片」藏起来的工具不渲染在收藏页上，
 *    但它们在 state.favorites 里仍然存在。批量操作只能处理**看得见**的那些 ——
 *    否则用户按「全选」再「移除」，会把一堆他根本看不到的收藏也删掉。
 *
 * ③ **去重**：state.favorites 理论上不会重复，但 store 是外部文件，
 *    手改过就可能出现重复 id。去重按「首次出现」保留，与原有顺序一致。
 *
 * ============ 2026-12-10：整份包进 IIFE ============
 * 浏览器里所有 <script> 共享同一个全局词法作用域，顶层的
 * `const api` / `function removeIds` 会与别的脚本撞名 ——
 * 实测 lib/fav-batch-ui.js 就是因为同样写了 `const api` 而整体
 * SyntaxError（window.FavBatchUI 是 undefined，界面毫无反应，
 * 而 Node 侧测试全绿）。与 card-menu / sort-tools / settings-panel
 * 一致：包 IIFE，只把 api 挂到全局。
 */

(function (root) {
'use strict';

/**
 * 把可能来自外部文件的收藏数组整理成规范形式：
 * 只留字符串、去空串、去重（保留首次出现的位置）。
 *
 * @param {any} raw
 * @returns {string[]}
 */
function normalizeFavorites(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const x of raw) {
    if (typeof x !== 'string' || !x) continue;
    if (seen.has(x)) continue;
    seen.add(x);
    out.push(x);
  }
  return out;
}

/**
 * 从收藏里移除一批 id。
 *
 * 【为什么用 filter 而不是 splice 循环】splice 按索引删多个元素时，
 * 每删一个后面的索引就前移，很容易漏删或越界。filter 一次扫描，顺序天然保留。
 *
 * @param {string[]} favorites  交给 normalizeFavorites 处理过的数组
 * @param {Iterable<string>} idsToRemove
 * @returns {string[]} 新的收藏数组（不修改入参）
 */
function removeIds(favorites, idsToRemove) {
  const kill = new Set(idsToRemove || []);
  return normalizeFavorites(favorites).filter((id) => !kill.has(id));
}

/**
 * 把一批 id 加回收藏（用于「撤销」）。
 *
 * 【顺序规则】回插到它们**原本的位置**，而不是简单 unshift 到最前面。
 * 用户点了「撤销」期望的是「恢复原样」，不是「全部跑到最前面」。
 *
 * @param {string[]} favorites    当前收藏
 * @param {string[]} snapshot     操作前的完整收藏快照（用来还原位置）
 * @param {Iterable<string>} idsToRestore  要恢复的 id
 * @returns {string[]}
 */
function restoreIds(favorites, snapshot, idsToRestore) {
  const want = new Set(idsToRestore || []);
  const cur = normalizeFavorites(favorites);
  const have = new Set(cur);
  const base = normalizeFavorites(snapshot);

  /* 按快照顺序重建：快照里有且要恢复的 → 放回去；当前已有的 → 保留。 */
  const out = [];
  for (const id of base) {
    if (want.has(id) && !have.has(id)) out.push(id);
    else if (have.has(id)) out.push(id);
    /* 其余（快照有、当前没有、也不在恢复列表里）—— 它是操作后被单独删掉的，不恢复 */
  }
  /* 当前有但快照里没有的（操作后新加的）—— 追加到末尾，不能丢 */
  for (const id of cur) {
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

/**
 * 计算「全选」复选框的三态。
 *
 * 三态是批量操作最容易做错的地方：只看「全选了没有」而不看「部分选中」，
 * 复选框会显示成未选，用户点一下以为全选、实际变成全不选。
 *
 * @param {string[]} allIds   页面上可见的全部 id
 * @param {Iterable<string>} selectedIds
 * @returns {'none'|'partial'|'all'}
 */
function selectionState(allIds, selectedIds) {
  const all = normalizeFavorites(allIds);
  if (!all.length) return 'none';
  const sel = new Set(selectedIds || []);
  let hit = 0;
  for (const id of all) if (sel.has(id)) hit++;
  if (hit === 0) return 'none';
  if (hit === all.length) return 'all';
  return 'partial';
}

/**
 * 点「全选」时的下一步选中集合。
 *
 * 【语义】状态是 all → 清空；否则 → 全选。
 * 为什么不区分 none / partial：partial 时点全选应该是「补齐成全选」，
 * 这是用户最符合直觉的期望（而不是"再点一下就全不选"）。
 *
 * @param {string[]} allIds
 * @param {Iterable<string>} selectedIds
 * @returns {string[]}
 */
function toggleSelectAll(allIds, selectedIds) {
  const all = normalizeFavorites(allIds);
  return selectionState(all, selectedIds) === 'all' ? [] : all.slice();
}

/**
 * 反选：选中的变没选，没选的变选中。只影响 allIds 范围内的项。
 *
 * @param {string[]} allIds
 * @param {Iterable<string>} selectedIds
 * @returns {string[]}
 */
function invertSelection(allIds, selectedIds) {
  const all = normalizeFavorites(allIds);
  const sel = new Set(selectedIds || []);
  return all.filter((id) => !sel.has(id));
}

/**
 * 把选中集合裁剪到「当前可见」范围内。
 *
 * 【为什么需要】用户在收藏页勾了几个，然后去设置里隐藏了其中一个、
 * 再回到收藏页 —— 那个 id 已经不可见了。如果不清掉，点「移除」会
 * 删掉一个用户看不到的收藏，而且界面上没有任何提示。
 *
 * @param {Iterable<string>} selectedIds
 * @param {string[]} visibleIds
 * @returns {string[]} 保持入参顺序的子集
 */
function pruneSelection(selectedIds, visibleIds) {
  const vis = new Set(normalizeFavorites(visibleIds));
  const out = [];
  const seen = new Set();
  for (const id of (selectedIds || [])) {
    if (typeof id !== 'string' || !id || seen.has(id)) continue;
    seen.add(id);
    if (vis.has(id)) out.push(id);
  }
  return out;
}

/** 给按钮/提示用的文案数量（超出就报「N 项」而不是逐个列名字） */
function countLabel(n) {
  const k = Number(n) || 0;
  return k > 0 ? String(k) : '0';
}

const api = {
  normalizeFavorites,
  removeIds,
  restoreIds,
  selectionState,
  toggleSelectAll,
  invertSelection,
  pruneSelection,
  countLabel,
};

/* UMD 双环境导出（与本项目其它 lib/ 模块一致）：
 *   · Node：module.exports —— 供 scripts/test-fav-batch.js 直接 require
 *   · 浏览器：挂 window.FavBatch —— 渲染进程没有 require（nodeIntegration 关着） */
if (typeof module === 'object' && module && module.exports) module.exports = api;
if (root) /** @type {any} */ (root).FavBatch = api;

})(typeof globalThis !== 'undefined' ? globalThis : this);
