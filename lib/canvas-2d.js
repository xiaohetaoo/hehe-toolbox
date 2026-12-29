'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["Canvas2d"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.get = get;
  function get(canvas) {
      const c = canvas;
      if (!canvas || !c || typeof c.getContext !== 'function')
          throw new Error('当前环境不支持画布');
      let ctx = null;
      try {
          ctx = c.getContext('2d');
      }
      catch (e) { /* 交由下面统一报错 */ }
      if (!ctx)
          throw new Error('无法创建 2D 画布（可能显存不足或画布过大）');
      return ctx;
  }

  return exports;
});
