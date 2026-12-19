'use strict';
/* 设置页快捷键错误文案（从 lib/settings-panel.js 拆出，UMD）。 */
(function (root, api) {
  /** @type {any} */
  const out = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  const g = /** @type {any} */ (root);
  if (g) g.SettingsFormat = api;
  function hotkeyErrorText(errors, T) {
    const reason = (Array.isArray(errors) && errors[0] && errors[0].reason) || '';
    return reason === 'reserved' ? T('settings.hotkeyReserved')
      : reason === 'needs-modifier' ? T('settings.hotkeyNeedMod')
        : String(reason).startsWith('duplicate') ? T('settings.hotkeyDup')
          : T('settings.hotkeyBad');
  }
  out.hotkeyErrorText = hotkeyErrorText;
})(typeof globalThis !== 'undefined' ? globalThis : this, {});