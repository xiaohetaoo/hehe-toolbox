'use strict';
/* 渲染层 2D 画布统一入口（UMD，挂 window.Canvas2d）。
 * 浏览器在显存不足、画布尺寸过大或运行环境禁用 2D 时 getContext('2d') 可能返回 null；
 * 直接 .drawImage/.fillRect 会抛出难以定位的 TypeError。统一在这里给出可读错误。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  const g = root;
  if (g) g.Canvas2d = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  function get(canvas) {
    if (!canvas || typeof canvas.getContext !== 'function') throw new Error('当前环境不支持画布');
    let ctx = null;
    try { ctx = canvas.getContext('2d'); } catch (e) {}
    if (!ctx) throw new Error('无法创建 2D 画布（可能显存不足或画布过大）');
    return ctx;
  }
  return { get };
});
