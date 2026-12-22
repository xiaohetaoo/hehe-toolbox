/* 常见格式打开检查：把「这台电脑能不能顺利打开常见文件」算成一组可读结果。
 *
 * ============ 这个模块只做纯计算 ============
 * 不读 fs、不碰 Electron、不查注册表。输入是 SUPER.DETECT 的检测表
 * （appId → 可执行文件路径），输出是每个常见格式的「超级拖拽会怎么处理」。
 * 这样同一份判断既能在渲染层工具页里显示，也能被 Node 单测直接跑；
 * 更重要的是，主进程的 SUPER.INFO 也复用它挑主按钮，避免出现
 * 「检查页说能打开、真拖进去却提示安装」的两套逻辑。
 *
 * UMD 形态与 file-kind.js 一致：浏览器挂 window.OpenCheck，Node 走 module.exports。
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.OpenCheck = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null), function () {
  'use strict';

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

  const GROUPS = ['docs', 'images', 'media', 'archives', 'text', 'books'];
  const SYSTEM = '__system__';
  const PATH_RE = /^(?:[A-Za-z]:[\\/]|\\\\)/;
  const EXE_RE = /\.(?:exe|com)$/i;

  function customOf(value) {
    return !!value
      && typeof value === 'object'
      && !Array.isArray(value)
      && value.type === 'custom'
      && typeof value.path === 'string'
      && value.path.length <= 1024
      && PATH_RE.test(value.path)
      && EXE_RE.test(value.path)
      && typeof value.name === 'string'
      && value.name.trim().length > 0
      && value.name.length <= 80
      ? { type: 'custom', path: value.path, name: value.name }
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

  /* 系统默认或自定义 exe：先于目录内显式选择判断，但脚本/程序/压缩包仍受限。 */
  function specialPreference(kind, prefValue) {
    const canChoose = canChoosePreferred(kind);
    const unsafeDefault = !!(kind && kind.unsafeDefault);
    if (canChoose && prefValue === SYSTEM && !unsafeDefault) return { system: true, custom: null };
    const custom = canChoose ? customOf(prefValue) : null;
    return custom ? { system: false, custom } : null;
  }

  function preferredCandidate(kind, prefValue, recommendedId, get) {
    const preferredId = kind && kind.id && typeof prefValue === 'string' ? prefValue : null;
    if (!preferredId) return null;
    if (!canChoosePreferred(kind)) return null;
    if (preferredId !== recommendedId && (kind.altApps || []).indexOf(preferredId) === -1) return null;
    return get(preferredId) ? preferredId : null;
  }

  function chooseAlternative(kind, recommendedId, map, get) {
    if (!recommendedId || kind.risk === 'script' || kind.risk === 'executable') return null;
    for (const id of (kind.altApps || [])) {
      if (!id || id === recommendedId || !get(id) || !appAvailable(get(id), map, id)) continue;
      if (kind.id === 'archive' && id === 'explorer') continue;
      return id;
    }
    return null;
  }

  /**
   * 从「推荐 + 备选 + 已检测」里挑出超级拖拽真正会用的主程序。
   * 返回 id 而不是 app 对象，方便主进程继续用 appInfo 组装对外字段。
   */
  function pickRecommendedId(kind, get) {
    if (!kind || !kind.appId) return null;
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

    if (!installed) {
      const altId = chooseAlternative(kind, recommendedId, map, get);
      if (altId) {
        return { recommendedId, primaryId: altId, installed: true, alternative: true, system: false, custom: null };
      }
    }
    return { recommendedId, primaryId: recommendedId, installed, alternative: false, system: false, custom: null };
  }

  function statusOf(kind, choice, app, customMissing) {
    if (customMissing) return 'manual';
    if (kind && kind.id === 'archive') return 'ok';
    if (choice.system) return 'default';
    if (choice.custom) return 'ok';
    if (!app) return 'unknown';
    if (choice.installed) return 'ok';
    if (appCanInstall(app)) return 'install';
    return app.builtin ? 'default' : 'manual';
  }

  function valueOf(obj, key, fallback) {
    return (obj && obj[key]) || fallback;
  }

  function appNameOf(custom, app, key) {
    if (custom) return custom.name;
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
    if (status === 'ok') summary.ready++;
    else if (status === 'default') summary.default++;
    else if (status === 'install') summary.install++;
    else if (status === 'manual') summary.manual++;
    else summary.unknown++;
  }

  /**
   * 生成检查结果。依赖由调用方注入，便于单测，也避免 lib 反向 require。
   * missingCustom：调用方验证过的「自定义程序已丢失」格式，不能静默回退推荐软件。
   */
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
      const customMissing = !!(choice.custom && missingCustom[kind && kind.id]);
      const status = statusOf(kind, choice, app, customMissing);
      const row = rowOf(f, kind, choice, app, status, customMissing);
      row.builtinArchive = !!(kind && kind.id === 'archive');
      rows.push(row);
      tally(summary, status);
    }
    return { rows, summary };
  }

  return { FORMATS, GROUPS, choosePrimary, report };
});