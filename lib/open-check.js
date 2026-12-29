'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["OpenCheck"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.GROUPS = exports.FORMATS = void 0;
  exports.choosePrimary = choosePrimary;
  exports.report = report;
  const FORMATS = [
      { id: 'pdf', group: 'docs', kindId: 'pdf', ext: 'pdf', exts: ['pdf'] },
      { id: 'word', group: 'docs', kindId: 'word', ext: 'docx', exts: ['docx', 'doc'] },
      { id: 'spreadsheet', group: 'docs', kindId: 'spreadsheet', ext: 'xlsx', exts: ['xlsx', 'xls', 'csv'] },
      { id: 'slides', group: 'docs', kindId: 'slides', ext: 'pptx', exts: ['pptx', 'ppt'] },
      { id: 'image', group: 'images', kindId: 'image', ext: 'jpg', exts: ['jpg', 'png', 'webp'] },
      { id: 'vector', group: 'images', kindId: 'vector', ext: 'svg', exts: ['svg'] },
      { id: 'video', group: 'media', kindId: 'video', ext: 'mp4', exts: ['mp4', 'mkv', 'mov'] },
      { id: 'audio', group: 'media', kindId: 'audio', ext: 'mp3', exts: ['mp3', 'wav', 'flac'] },
      { id: 'archive', group: 'archives', kindId: 'archive', ext: 'zip', exts: ['zip', '7z', 'rar'] },
      { id: 'text', group: 'text', kindId: 'text', ext: 'txt', exts: ['txt', 'md', 'log'] },
      { id: 'code', group: 'text', kindId: 'code', ext: 'js', exts: ['json', 'js', 'ts'] },
      { id: 'ebook', group: 'books', kindId: 'ebook', ext: 'epub', exts: ['epub', 'mobi'] },
  ];
  exports.FORMATS = FORMATS;
  const GROUPS = ['docs', 'images', 'media', 'archives', 'text', 'books'];
  exports.GROUPS = GROUPS;
  const SYSTEM = '__system__';
  const PATH_RE = /^(?:[A-Za-z]:[\\/]|\\\\)/;
  const EXE_RE = /\.(?:exe|com)$/i;
  function customOf(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value))
          return null;
      const rec = value;
      const path = rec.path;
      const name = rec.name;
      return rec.type === 'custom'
          && typeof path === 'string'
          && path.length <= 1024
          && PATH_RE.test(path)
          && EXE_RE.test(path)
          && typeof name === 'string'
          && name.trim().length > 0
          && name.length <= 80
          ? { type: 'custom', path, name }
          : null;
  }
  function appCanInstall(app) {
      return !!(app && app.wingetId);
  }
  function appAvailable(app, detected, id) {
      return !!(id && (detected[id] || (app && app.alwaysAvailable)));
  }
  function canChoosePreferred(kind) {
      return !!kind && kind.risk !== 'script' && kind.risk !== 'executable'
          && kind.id !== 'archive' && kind.id !== 'folder';
  }
  function specialPreference(kind, prefValue) {
      const canChoose = canChoosePreferred(kind);
      const unsafeDefault = !!(kind && kind.unsafeDefault);
      if (canChoose && prefValue === SYSTEM && !unsafeDefault)
          return { system: true, custom: null };
      const custom = canChoose ? customOf(prefValue) : null;
      return custom ? { system: false, custom } : null;
  }
  function preferredCandidate(kind, prefValue, recommendedId, get) {
      const preferredId = kind && kind.id && typeof prefValue === 'string' ? prefValue : null;
      if (!preferredId)
          return null;
      if (!canChoosePreferred(kind))
          return null;
      if (preferredId !== recommendedId && (kind.altApps || []).indexOf(preferredId) === -1)
          return null;
      return get(preferredId) ? preferredId : null;
  }
  function chooseAlternative(kind, recommendedId, map, get) {
      if (!recommendedId || kind.risk === 'script' || kind.risk === 'executable')
          return null;
      for (const id of (kind.altApps || [])) {
          if (!id || id === recommendedId || !get(id) || !appAvailable(get(id), map, id))
              continue;
          if (kind.id === 'archive' && id === 'explorer')
              continue;
          return id;
      }
      return null;
  }
  function pickRecommendedId(kind, get) {
      if (!kind || !kind.appId)
          return null;
      return get(kind.appId) ? kind.appId : null;
  }
  function baseChoice(kind, map, get) {
      const recommendedId = pickRecommendedId(kind, get);
      const installed = !!(recommendedId && appAvailable(get(recommendedId), map, recommendedId));
      return { recommendedId, installed };
  }
  function choosePrimary(kind, detected, appOf, preferred) {
      const map = detected || {};
      const get = typeof appOf === 'function' ? appOf : () => null;
      const base = baseChoice(kind, map, get);
      const recommendedId = base.recommendedId;
      const installed = base.installed;
      const pref = preferred && typeof preferred === 'object' ? preferred : {};
      const prefValue = kind && kind.id ? pref[kind.id] : null;
      const special = specialPreference(kind, prefValue);
      if (special) {
          return {
              recommendedId, primaryId: null, installed: true,
              alternative: false, system: special.system, custom: special.custom,
          };
      }
      const preferredId = preferredCandidate(kind, prefValue, recommendedId, get);
      if (preferredId) {
          return {
              recommendedId, primaryId: preferredId,
              installed: appAvailable(get(preferredId), map, preferredId),
              alternative: preferredId !== recommendedId, system: false, custom: null,
          };
      }
      if (!installed && kind) {
          const altId = chooseAlternative(kind, recommendedId, map, get);
          if (altId) {
              return { recommendedId, primaryId: altId, installed: true, alternative: true, system: false, custom: null };
          }
      }
      return { recommendedId, primaryId: recommendedId, installed, alternative: false, system: false, custom: null };
  }
  function statusOf(kind, choice, app, customMissing) {
      if (customMissing)
          return 'manual';
      if (kind && kind.id === 'archive')
          return 'ok';
      if (choice.system)
          return 'default';
      if (choice.custom)
          return 'ok';
      if (!app)
          return 'unknown';
      if (choice.installed)
          return 'ok';
      if (appCanInstall(app))
          return 'install';
      return app.builtin ? 'default' : 'manual';
  }
  function valueOf(obj, key, fallback) {
      const v = obj ? obj[key] : undefined;
      return v || fallback;
  }
  function appNameOf(custom, app, key) {
      if (custom)
          return custom.name;
      return valueOf(app, key, '');
  }
  function rowOf(f, kind, choice, app, status, customMissing) {
      const custom = choice.custom || null;
      return {
          id: f.id,
          group: f.group,
          kindId: valueOf(kind, 'id', f.kindId),
          exts: f.exts.slice(),
          labelZh: valueOf(kind, 'labelZh', f.id),
          labelEn: valueOf(kind, 'labelEn', f.id),
          icon: valueOf(kind, 'icon', 'file'),
          status,
          customMissing,
          builtinArchive: !!(kind && kind.id === 'archive'),
          appId: choice.primaryId,
          recommendedId: choice.recommendedId,
          alternative: choice.alternative,
          system: !!choice.system,
          custom: custom ? { type: 'custom', path: custom.path, name: custom.name } : null,
          alwaysAvailable: !!(app && app.alwaysAvailable),
          canInstall: appCanInstall(app),
          officialUrl: valueOf(app, 'officialUrl', ''),
          appNameZh: appNameOf(custom, app, 'nameZh'),
          appNameEn: appNameOf(custom, app, 'nameEn'),
          appNoteZh: valueOf(app, 'noteZh', ''),
          appNoteEn: valueOf(app, 'noteEn', ''),
      };
  }
  function tally(summary, status) {
      summary.total++;
      if (status === 'ok')
          summary.ready++;
      else if (status === 'default')
          summary.default++;
      else if (status === 'install')
          summary.install++;
      else if (status === 'manual')
          summary.manual++;
      else
          summary.unknown++;
  }
  function report(detected, deps, preferred, opts) {
      const kindOf = deps && deps.kindOf;
      const appOf = deps && deps.appOf;
      if (typeof kindOf !== 'function' || typeof appOf !== 'function') {
          throw new Error('OpenCheck.report 需要 kindOf 与 appOf');
      }
      const missingCustom = (opts && opts.missingCustom) || {};
      const rows = [];
      const summary = { total: 0, ready: 0, default: 0, install: 0, manual: 0, unknown: 0 };
      for (const f of FORMATS) {
          const kind = kindOf('demo.' + f.ext);
          const choice = choosePrimary(kind, detected, appOf, preferred);
          const app = choice.primaryId ? appOf(choice.primaryId) : null;
          const kindId = kind && kind.id;
          const customMissing = !!(choice.custom && kindId && missingCustom[kindId]);
          const status = statusOf(kind, choice, app, customMissing);
          const row = rowOf(f, kind, choice, app, status, customMissing);
          row.builtinArchive = !!(kind && kind.id === 'archive');
          rows.push(row);
          tally(summary, status);
      }
      return { rows, summary };
  }

  return exports;
});
