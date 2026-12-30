'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["SettingsDepsHelpers"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.sdKindData = sdKindData;
  exports.sdAppIds = sdAppIds;
  exports.sdAppState = sdAppState;
  exports.sdAppLabel = sdAppLabel;
  exports.sdSelectedValue = sdSelectedValue;
  function sdKindData(appsModule, FK) {
      return appsModule.kindData(FK);
  }
  function sdAppIds(P, kind, id) {
      const raw = P ? P.appIds(kind) : [kind.appId].concat(kind.altApps || [])
          .filter((appId, i, arr) => appId && arr.indexOf(appId) === i);
      return raw.filter((appId) => !(id === 'archive' && appId === 'explorer'));
  }
  function sdAppState(T, isDesktop, detected, appId, app) {
      if (isDesktop && detected && detected[appId])
          return { installed: true, text: T('settings.superDropDetected') };
      if (isDesktop && app && app.alwaysAvailable)
          return { installed: true, text: T('settings.superDropBuiltin') };
      if (app && !app.builtin)
          return { installed: false, text: T('settings.superDropNotDetected') };
      if (app && app.builtin)
          return { installed: false, text: T('settings.superDropNotDetected') };
      return { installed: false, text: '' };
  }
  function sdAppLabel(T, appId, kind, appState, appName) {
      const role = appId === kind.appId
          ? T('settings.superDropRecommended')
          : T('settings.superDropAlternative');
      return role + ' · ' + appName(appId) + (appState.text ? ' · ' + appState.text : '');
  }
  function sdSelectedValue(P, savedValid, savedVal, appIds, kind) {
      if (savedValid) {
          return typeof savedVal === 'string' ? savedVal : (P ? P.CUSTOM : '__custom__');
      }
      return appIds.indexOf(kind.appId) !== -1 ? kind.appId : (P ? P.SYSTEM : '__system__');
  }

  return exports;
});
