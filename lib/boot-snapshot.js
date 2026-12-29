'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["BootSnapshot"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.buildSnapshot = buildSnapshot;
  exports.handler = handler;
  function objectOr(value, fallback) {
      return (value && typeof value === 'object' && !Array.isArray(value)) ? value : fallback;
  }
  function arrayOr(value, fallback) {
      return Array.isArray(value) ? value : fallback;
  }
  function buildSnapshot(opts) {
      const o = opts || {};
      const get = typeof o.get === 'function' ? o.get : (_key, def) => def;
      const capIds = Array.isArray(o.capIds) ? o.capIds.filter((id) => typeof id === 'string') : [];
      const isEnabled = typeof o.isEnabled === 'function' ? o.isEnabled : () => false;
      const capName = typeof o.capName === 'function' ? o.capName : (id) => id;
      const capDesc = typeof o.capDesc === 'function' ? o.capDesc : () => '';
      const caps = capIds.map((id) => ({ id, name: capName(id), desc: capDesc(id), enabled: !!isEnabled(id) }));
      const enabled = caps.filter((c) => c.enabled).map((c) => c.id);
      const toolCaps = {};
      const rawToolCaps = objectOr(o.toolCaps, {});
      for (const [toolId, list] of Object.entries(rawToolCaps)) {
          const capsOfTool = Array.isArray(list) ? list.filter((id) => typeof id === 'string') : [];
          toolCaps[toolId] = { caps: capsOfTool, enabled: capsOfTool.some((id) => !!isEnabled(id)) };
      }
      const rawLang = get('settings.lang', null);
      const lang = (typeof rawLang === 'string' && rawLang) ? rawLang : null;
      const health = (o.health && typeof o.health === 'object' && !Array.isArray(o.health)) ? o.health : null;
      return {
          ok: true,
          keepAlive: get('settings.keepAlive', 6),
          lang,
          health,
          settings: {
              prefs: objectOr(get('settings.prefs', null), {}),
              hotkeys: objectOr(get('settings.hotkeys', null), {}),
          },
          favorites: arrayOr(get('favorites', []), []),
          recents: arrayOr(get('recents', []), []),
          recentsPinned: arrayOr(get('recentsPinned', []), []),
          toolOrder: objectOr(get('toolOrder', null), {}),
          hiddenTools: arrayOr(get('hiddenTools', []), []),
          danger: { caps, enabled, toolCaps },
      };
  }
  function handler(deps) {
      const d = deps || {};
      return () => buildSnapshot({
          get: d.get,
          capIds: d.capIds,
          capName: (id) => (d.caps && d.caps[id] && d.caps[id].name) || id,
          capDesc: (id) => (d.caps && d.caps[id] && d.caps[id].desc) || '',
          isEnabled: d.isEnabled,
          toolCaps: d.toolCaps,
          health: d.health && typeof d.health === 'function' ? d.health() : d.health,
      });
  }

  return exports;
});
