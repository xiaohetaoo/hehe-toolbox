'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["SettingsExtraPure"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.STAGE_KEYS = void 0;
  exports.migrationErrorText = migrationErrorText;
  exports.exportConfigFileName = exportConfigFileName;
  exports.collectClipImages = collectClipImages;
  exports.STAGE_KEYS = {
      'main-start': 'startup.mark.mainStart',
      'electron-loaded': 'startup.mark.electronLoaded',
      'deps-loaded': 'startup.mark.depsLoaded',
      'create-window-start': 'startup.mark.createWindowStart',
      'window-created': 'startup.mark.windowCreated',
      'renderer-loaded': 'startup.mark.rendererLoaded',
      'ready-to-show': 'startup.mark.readyToShow',
      'app-ready': 'startup.mark.appReady',
      'store-loaded': 'startup.mark.storeLoaded',
      'dom-interactive': 'startup.mark.domInteractive',
      'dom-content-loaded': 'startup.mark.domContentLoaded',
      'page-load': 'startup.mark.pageLoad',
  };
  function migrationErrorText(T, code) {
      const map = {
          BAD_FORMAT: T('migrate.errFormat'),
          BAD_VERSION: T('migrate.errVersion'),
          FUTURE_VERSION: T('migrate.errFuture'),
          NO_DATA: T('migrate.errData'),
          BAD_FIELD: T('migrate.errField'),
          NEED_PASSPHRASE: T('migrate.errPass'),
          BAD_PASSPHRASE_OR_DATA: T('migrate.errPassBad'),
          TOO_LARGE: T('migrate.errLarge'),
          WEAK_PASSPHRASE: T('migrate.errWeak'),
          NO_WEBCRYPTO: T('migrate.errCrypto'),
      };
      return map[String(code)] || T('migrate.errGeneric');
  }
  function exportConfigFileName(now) {
      const d = now instanceof Date ? now : new Date();
      const stamp = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      return 'hehe-config-' + stamp + '.json';
  }
  function collectClipImages(prevClip) {
      const out = [];
      if (!Array.isArray(prevClip))
          return out;
      for (const it of prevClip) {
          if (!it || typeof it !== 'object')
              continue;
          const rec = it;
          if (rec.type === 'image' && typeof rec.file === 'string' && rec.file)
              out.push(rec.file);
      }
      return out;
  }

  return exports;
});
