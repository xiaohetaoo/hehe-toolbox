'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["Pinyin"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.ANCHORS = void 0;
  exports.initialOf = initialOf;
  exports.toInitials = toInitials;
  exports.toInitialKey = toInitialKey;
  /* 拼音首字母（TypeScript 源）。 */
  exports.ANCHORS = [
      ['a', '吖'], ['b', '八'], ['c', '嚓'], ['d', '哒'], ['e', '俄'],
      ['f', '发'], ['g', '旮'], ['h', '哈'], ['j', '击'], ['k', '咖'],
      ['l', '垃'], ['m', '妈'], ['n', '拿'], ['o', '喔'], ['p', '趴'],
      ['q', '七'], ['r', '然'], ['s', '仨'], ['t', '他'], ['w', '挖'],
      ['x', '夕'], ['y', '丫'], ['z', '匝'],
  ];
  let collator = null;
  function cmp(a, b) {
      if (!collator) {
          try {
              collator = new Intl.Collator('zh-CN');
          }
          catch (e) {
              collator = { compare: (x, y) => x.localeCompare(y, 'zh-CN') };
          }
      }
      return collator.compare(a, b);
  }
  function initialOf(ch) {
      if (!/[\u4e00-\u9fa5]/.test(ch))
          return null;
      let best = null;
      for (let i = 0; i < exports.ANCHORS.length; i++) {
          if (cmp(exports.ANCHORS[i][1], ch) <= 0)
              best = exports.ANCHORS[i][0];
      }
      return best || 'a';
  }
  function toInitials(text) {
      const s = String(text == null ? '' : text);
      let out = '';
      for (const ch of s) {
          if (/[\u4e00-\u9fa5]/.test(ch))
              out += initialOf(ch);
          else
              out += ch;
      }
      return out;
  }
  function toInitialKey(text) {
      return toInitials(text).toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  return exports;
});
