'use strict';
/* 保活策略的纯逻辑：上限夹取、淘汰顺序、哪些视图值得保活。
 *
 * js/app.js 仍负责 DOM 与清理函数，但「谁最旧、上限是多少」不再散在
 * 渲染流程里。这样可以在 node 里直接测边界，不启 Electron。
 */
(function (root, factory) {
  const API = factory();
  if (typeof module === 'object' && module.exports) module.exports = API;
  else {
    /** @type {any} */
    const g = root;
    g.KeepAlivePolicy = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  /**
   * 把设置值夹到合法范围。
   * @param {any} value
   * @param {{min?:number,max?:number,fallback?:number}} [opts]
   * @returns {number}
   */
  function clampLimit(value, opts) {
    const o = opts || {};
    const min = Number.isFinite(o.min) ? o.min : 1;
    const max = Number.isFinite(o.max) ? o.max : 10;
    const fallback = Number.isFinite(o.fallback) ? o.fallback : 6;
    let n = (value === null || value === undefined || value === '') ? NaN : Number(value);
    if (!Number.isFinite(n)) n = fallback;
    n = Math.round(n);
    if (n < min) n = min;
    if (n > max) n = max;
    return n;
  }

  /**
   * 从 Map/普通对象里找 stamp 最小的 key。相同 stamp 时取先遇到的，
   * 与 Map 的插入顺序一致（先打开的优先淘汰）。
   * @param {Map<string,{stamp:number}>|Record<string,{stamp:number}>} records
   * @returns {string|null}
   */
  function oldestKey(records) {
    let oldest = null;
    let oldestStamp = Infinity;
    const entries = records instanceof Map ? records.entries() : Object.entries(records || {});
    for (const [key, rec] of entries) {
      const stamp = rec && Number.isFinite(rec.stamp) ? rec.stamp : 0;
      if (oldest === null || stamp < oldestStamp) {
        oldest = key;
        oldestStamp = stamp;
      }
    }
    return oldest;
  }

  /**
   * 只有工具页保活；首页/收藏/模块/设置都是可重建展示页。
   * @param {{type?:string,toolId?:string}|null|undefined} view
   * @returns {boolean}
   */
  function shouldKeepAlive(view) {
    return !!(view && view.type === 'tool' && view.toolId);
  }

  return { clampLimit, oldestKey, shouldKeepAlive };
});
