'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["SettingsFormat"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.hotkeyErrorText = hotkeyErrorText;
  /* 设置页快捷键错误文案（TypeScript 源）。 */
  function hotkeyErrorText(errors, T) {
      const first = Array.isArray(errors) && errors[0] && typeof errors[0] === 'object' ? errors[0] : null;
      const reason = String((first && first.reason) || '');
      return reason === 'reserved' ? T('settings.hotkeyReserved')
          : reason === 'needs-modifier' ? T('settings.hotkeyNeedMod')
              : reason.startsWith('duplicate') ? T('settings.hotkeyDup')
                  : T('settings.hotkeyBad');
  }

  return exports;
});
