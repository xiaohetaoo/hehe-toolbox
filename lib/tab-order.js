'use strict';
/* 标签拖拽的落点计算（从 js/app.js 抽出的纯逻辑）。
 *
 * ============ 为什么值得抽 ============
 * 这段判据有明确的手感考量，但埋在 3400 行的 app.js 里，改它要担心
 * 碰坏别的东西。抽出来之后：
 *   · 它是纯函数（输入几何数据，输出索引），可以单独写测试
 *   · 手感参数（用中线还是左边缘）现在是一个可读的常量，不是散在循环里
 *
 * ============ 判据为什么是「中线」 ============
 * 用左边缘的话，指针停在某个标签的左半边时要等到完全越过它才算落点后移，
 * 观感上总慢半拍。中线是浏览器标签栏与文件管理器都用的手感 ——
 * 指针一过半就换位，跟手。
 *
 * ============ 为什么不直接搬 DOM 那段 ============
 * 原实现里混着 querySelectorAll 与 getBoundingClientRect —— 那是 DOM 操作，
 * 搬进 lib/ 会让这个模块只能在浏览器里跑，也没法单独测。
 * 所以拆成两层：
 *   · 本模块：纯计算（给定每个标签的几何 rect，算出落点索引与指示线位置）
 *   · 调用方：负责从 DOM 取 rect，传给这里
 */

(function (root, /** @type {any} */ api) {
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  /** @type {any} */
  const g = root;
  if (g) g.TabOrder = api;

  /** 指示线相对落点的偏移（视觉上贴着标签边缘，不留缝也不压字） */
  const LINE_GAP_LEFT = -2;
  const LINE_GAP_RIGHT = 1;
  /** 空标签栏时指示线的初始位置（从容器左边缩进一点，不要贴死） */
  const EMPTY_INSET = 16;

  /**
   * 计算拖拽落点。
   *
   * @param {Array<{id: string, left: number, right: number, width: number}>} rects
   *   按 DOM 顺序排列的标签几何信息（**不含**正在拖的那个）
   * @param {number} clientX 指针的 x 坐标
   * @param {number} barLeft 标签栏容器的左边界（空栏时算指示线位置用）
   * @returns {{index: number, x: number}}
   *   index —— 落点插到第几位（0 起；等于 rects.length 表示放到末尾）
   *   x     —— 指示线的横坐标
   */
  api.computeDropTarget = function computeDropTarget(rects, clientX, barLeft) {
    const list = Array.isArray(rects) ? rects : [];
    let index = list.length;

    /* 找第一个「指针没过它中线」的标签 —— 落点就在它前面 */
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (!r) continue;
      if (clientX < r.left + r.width / 2) { index = i; break; }
    }

    /* 指示线位置：贴着落点前一个标签的右边缘，或落点后一个标签的左边缘 */
    let x;
    if (index < list.length && list[index]) {
      x = list[index].left + LINE_GAP_LEFT;
    } else if (list.length) {
      x = list[list.length - 1].right + LINE_GAP_RIGHT;
    } else {
      x = (typeof barLeft === 'number' ? barLeft : 0) + EMPTY_INSET;
    }

    return { index, x };
  };

  /** 落点索引 → 移动后的 id 数组（用于持久化或重排） */
  /**
   * @param {string[]} ids 当前顺序（含被拖的那个）
   * @param {string} movingId 被拖的 id
   * @param {number} targetIndex 落点（相对"去掉被拖项之后"的列表）
   * @returns {string[]} 新的顺序
   */
  api.applyDrop = function applyDrop(ids, movingId, targetIndex) {
    const list = Array.isArray(ids) ? ids.slice() : [];
    const from = list.indexOf(movingId);
    if (from < 0) return list;
    list.splice(from, 1);
    const to = Math.max(0, Math.min(list.length, Number(targetIndex) || 0));
    list.splice(to, 0, movingId);
    return list;
  };

  api.LINE_GAP_LEFT = LINE_GAP_LEFT;
  api.LINE_GAP_RIGHT = LINE_GAP_RIGHT;
  api.EMPTY_INSET = EMPTY_INSET;
})(typeof globalThis !== 'undefined' ? globalThis : this, {});
