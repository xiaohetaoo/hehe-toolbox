'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["SettingsSpec"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports._PREF_GROUPS = exports._SECTIONS = void 0;
  exports.sections = sections;
  exports.prefGroups = prefGroups;
  exports._SECTIONS = [
      { id: 'general', nameKey: 'settings.general', icon: 'settings' },
      { id: 'tray', nameKey: 'settings.trayMenu', icon: 'list' },
      { id: 'superdrop', nameKey: 'settings.superDrop', icon: 'upload' },
      { id: 'deps', nameKey: 'settings.deps', icon: 'download' },
      { id: 'defaults', nameKey: 'settings.defaults', icon: 'grid' },
      { id: 'appearance', nameKey: 'settings.appearance', icon: 'sun' },
      { id: 'danger', nameKey: 'settings.danger', icon: 'alert' },
      { id: 'data', nameKey: 'settings.data', icon: 'shield' },
      { id: 'hidden', nameKey: 'settings.hidden', icon: 'eye-off' },
      { id: 'about', nameKey: 'settings.about', icon: 'info' },
  ];
  exports._PREF_GROUPS = [
      {
          title: 'settings.prefGroup.clip',
          keys: ['clipHistoryLimit', 'clipTextLimitKB'],
      },
      {
          title: 'settings.prefGroup.home',
          keys: ['recentLimit'],
      },
      {
          title: 'settings.prefGroup.toolDefaults',
          keys: ['imgCompressQuality', 'recFps'],
      },
      {
          title: 'settings.prefGroup.update',
          keys: ['updateTtlHours', 'updateCheckOnStart', 'autoUpdate'],
      },
      {
          title: 'settings.prefGroup.notify',
          keys: ['jobDoneNotify'],
      },
      {
          title: 'settings.prefGroup.advanced',
          keys: ['dragMaxDepth', 'dragMaxFiles', 'rulerMinLen', 'crashLogKeep'],
      },
  ];
  function sections(T) {
      return exports._SECTIONS.map((s) => ({ id: s.id, name: T(s.nameKey), icon: s.icon }));
  }
  function prefGroups() {
      return exports._PREF_GROUPS.map((g2) => ({ title: g2.title, keys: g2.keys.slice() }));
  }

  return exports;
});
