'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["TrayActions"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  /* 托盘菜单快捷动作的纯数据与收敛规则。 */
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.all = all;
  exports.defaults = defaults;
  exports.isValid = isValid;
  exports.normalize = normalize;
  exports.label = label;
  exports.get = get;
  const ITEMS = [
      { id: 'snip', kind: 'snip', zh: '截图标注', en: 'Annotate screenshot', defaultOn: true },
      { id: 'pin', kind: 'pin', zh: '贴剪贴板图片', en: 'Pin clipboard image', defaultOn: true },
      { id: 'ocr', kind: 'ocr', zh: 'OCR 剪贴板图片', en: 'OCR clipboard image', defaultOn: true },
      { id: 'notes', kind: 'tool', toolId: 'local-notes', zh: '记事', en: 'Notes', defaultOn: true },
      { id: 'clipboard', kind: 'tool', toolId: 'clipboard-history', zh: '剪贴板历史', en: 'Clipboard history', defaultOn: false },
      { id: 'color', kind: 'tool', toolId: 'color-picker', zh: '屏幕取色', en: 'Screen color picker', defaultOn: false },
      { id: 'record', kind: 'tool', toolId: 'screen-rec', zh: '屏幕录制', en: 'Screen recording', defaultOn: false },
      { id: 'calculator', kind: 'tool', toolId: 'calculator', zh: '计算器', en: 'Calculator', defaultOn: false },
      { id: 'quicklaunch', kind: 'tool', toolId: 'quick-launch', zh: '快捷启动', en: 'Quick launch', defaultOn: false },
  ];
  const BY_ID = new Map(ITEMS.map((item) => [item.id, item]));
  const DEFAULT_IDS = ITEMS.filter((item) => item.defaultOn).map((item) => item.id);
  function copy(item) {
      return {
          id: item.id,
          kind: item.kind,
          toolId: item.toolId,
          zh: item.zh,
          en: item.en,
          defaultOn: !!item.defaultOn,
      };
  }
  function all() { return ITEMS.map(copy); }
  function defaults() { return DEFAULT_IDS.slice(); }
  function isValid(id) {
      return typeof id === 'string' && BY_ID.has(id);
  }
  function normalize(value) {
      if (!Array.isArray(value))
          return defaults();
      const out = [];
      const seen = new Set();
      for (const id of value) {
          if (!isValid(id) || seen.has(String(id)))
              continue;
          seen.add(String(id));
          out.push(String(id));
      }
      return out;
  }
  function label(item, lang) {
      if (!item)
          return '';
      return lang === 'en' ? item.en : item.zh;
  }
  function get(id) {
      const item = typeof id === 'string' ? BY_ID.get(id) : undefined;
      return item ? copy(item) : null;
  }

  return exports;
});
