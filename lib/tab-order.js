'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["TabOrder"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.EMPTY_INSET = exports.LINE_GAP_RIGHT = exports.LINE_GAP_LEFT = void 0;
  exports.computeDropTarget = computeDropTarget;
  exports.applyDrop = applyDrop;
  /* 标签拖拽落点计算（TypeScript 源）。 */
  exports.LINE_GAP_LEFT = -2;
  exports.LINE_GAP_RIGHT = 1;
  exports.EMPTY_INSET = 16;
  function computeDropTarget(rects, clientX, barLeft) {
      const list = (Array.isArray(rects) ? rects : []);
      let index = list.length;
      for (let i = 0; i < list.length; i++) {
          const r = list[i];
          if (!r)
              continue;
          if (clientX < r.left + r.width / 2) {
              index = i;
              break;
          }
      }
      let x;
      const at = list[index];
      if (index < list.length && at) {
          x = at.left + exports.LINE_GAP_LEFT;
      }
      else if (list.length) {
          const last = list[list.length - 1];
          x = last.right + exports.LINE_GAP_RIGHT;
      }
      else {
          x = (typeof barLeft === 'number' ? barLeft : 0) + exports.EMPTY_INSET;
      }
      return { index, x };
  }
  function applyDrop(ids, movingId, targetIndex) {
      const list = Array.isArray(ids) ? ids.slice() : [];
      const from = list.indexOf(movingId);
      if (from < 0)
          return list;
      list.splice(from, 1);
      const to = Math.max(0, Math.min(list.length, Number(targetIndex) || 0));
      list.splice(to, 0, movingId);
      return list;
  }

  return exports;
});
