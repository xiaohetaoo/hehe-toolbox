'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["SuperDropPrefs"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  /* 超级拖拽「每种格式默认用哪个软件打开」偏好：归一化与校验。 */
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.CUSTOM = exports.SYSTEM = exports.KEY = void 0;
  exports.isSystem = isSystem;
  exports.isCustom = isCustom;
  exports.custom = custom;
  exports.normalize = normalize;
  exports.get = get;
  exports.set = set;
  exports.appIds = appIds;
  exports.isAllowed = isAllowed;
  exports.canChoose = canChoose;
  exports.isValidFor = isValidFor;
  exports.normalizeStoreWrite = normalizeStoreWrite;
  exports.KEY = 'settings.superDropApps';
  exports.SYSTEM = '__system__';
  exports.CUSTOM = '__custom__';
  const APP_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
  const PATH_RE = /^(?:[A-Za-z]:[\\/]|\\\\)/;
  const EXE_RE = /\.(?:exe|com)$/i;
  function isRecord(value) {
      return !!value && typeof value === 'object' && !Array.isArray(value);
  }
  function isSystem(value) {
      return value === exports.SYSTEM;
  }
  function isCustom(value) {
      if (!isRecord(value))
          return false;
      return value.type === 'custom'
          && typeof value.path === 'string'
          && value.path.length <= 1024
          && PATH_RE.test(value.path)
          && EXE_RE.test(value.path)
          && typeof value.name === 'string'
          && value.name.trim().length > 0
          && value.name.length <= 80;
  }
  function custom(pathValue, name) {
      const p = String(pathValue || '');
      const base = p.split(/[\\/]/).pop() || '程序';
      const n = String(name || base.replace(/\.(?:exe|com)$/i, '')).trim().slice(0, 80) || '程序';
      return { type: 'custom', path: p, name: n };
  }
  function normalize(raw) {
      const out = {};
      if (!isRecord(raw))
          return out;
      for (const kindId of Object.keys(raw)) {
          if (!APP_ID_RE.test(kindId))
              continue;
          const value = raw[kindId];
          if (typeof value === 'string') {
              if (value === exports.SYSTEM || APP_ID_RE.test(value))
                  out[kindId] = value;
              continue;
          }
          if (isCustom(value))
              out[kindId] = custom(value.path, value.name);
      }
      return out;
  }
  function get(map, kindId) {
      const m = normalize(map);
      return Object.prototype.hasOwnProperty.call(m, kindId) ? m[kindId] : null;
  }
  function set(map, kindId, value, recommendedId) {
      const out = normalize(map);
      const id = String(kindId || '');
      if (!APP_ID_RE.test(id))
          return out;
      if (!value || (typeof value === 'string' && value === recommendedId)) {
          delete out[id];
          return out;
      }
      if (typeof value === 'string') {
          if (value === exports.SYSTEM || APP_ID_RE.test(value))
              out[id] = value;
          return out;
      }
      if (isCustom(value))
          out[id] = custom(value.path, value.name);
      return out;
  }
  function appIds(kind) {
      const out = [];
      if (kind && kind.appId)
          out.push(kind.appId);
      for (const id of ((kind && kind.altApps) || [])) {
          if (id && out.indexOf(id) === -1)
              out.push(id);
      }
      return out;
  }
  function isAllowed(kind, value) {
      return !!value && typeof value === 'string' && appIds(kind).indexOf(value) !== -1;
  }
  function canChoose(kind) {
      return !!kind && kind.risk !== 'script' && kind.risk !== 'executable'
          && kind.id !== 'archive' && kind.id !== 'folder';
  }
  function isValidFor(kind, value) {
      if (!canChoose(kind))
          return false;
      if (typeof value === 'string') {
          if (value === exports.SYSTEM)
              return !kind.unsafeDefault;
          return isAllowed(kind, value);
      }
      return isCustom(value);
  }
  function normalizeStoreWrite(key, value) {
      const parts = String(key).split('.');
      if (parts[0] !== 'settings' || parts[1] !== 'superDropApps')
          return value;
      if (parts.length !== 2) {
          throw Object.assign(new Error('该存储路径由主进程管理，不能从页面修改'), { code: 'STORE_KEY_SUB' });
      }
      return normalize(value);
  }

  return exports;
});
