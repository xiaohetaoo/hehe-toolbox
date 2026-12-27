/* 文件/文件夹选择器的最近目录记忆（渲染层 localStorage，按工具 + 选择类型隔离）。
 * 不依赖主进程：api.invoke 在调用 DIALOG.OPEN/DIALOG.SAVE 前后走这里，
 * 自动补默认目录并记住最近成功的位置；filePicker 用 listForPicker 显示快捷入口。 */
(function () {
  'use strict';
  const PREFIX = 'hehe-recent-dirs.v1.';
  const MAX_TOOL = 6;
  const MAX_GLOBAL = 8;
  const w = /** @type {any} */ (window);

  function sep() { return w.navigator && /win/i.test(w.navigator.platform || '') ? '\\' : '/'; }
  function isAbs(p) {
    const s = String(p || '');
    return /^[A-Za-z]:[\\/]/.test(s) || /^\\\\/.test(s) || /^\//.test(s);
  }
  function stripTrail(p) {
    let s = String(p || '').trim();
    if (!s) return '';
    s = s.replace(/[\\/]+$/, '');
    if (/^[A-Za-z]:$/.test(s)) s += sep();
    return s;
  }
  function dirname(p) {
    const s = stripTrail(p);
    if (!s) return '';
    if (w.PathText && typeof w.PathText.dirname === 'function') {
      try { return stripTrail(w.PathText.dirname(s)) || s; } catch (e) { /* 回退 */ }
    }
    const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
    if (i < 0) return '';
    if (i === 0) return s[0];
    const head = s.slice(0, i);
    return /^[A-Za-z]:$/.test(head) ? head + sep() : head;
  }
  function join(dir, name) {
    const d = stripTrail(dir);
    const n = String(name || '').replace(/^[\\/]+/, '');
    if (!d) return n;
    if (!n) return d;
    return d + sep() + n;
  }
  function baseName(p) {
    const s = stripTrail(p);
    if (!s) return '';
    if (w.PathText && typeof w.PathText.basename === 'function') {
      try { return w.PathText.basename(s); } catch (e) { /* 回退 */ }
    }
    const parts = s.split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] || s;
  }
  function currentToolId(explicit) {
    return String(explicit || w.__renderingTool || 'global');
  }
  function read(key) {
    try {
      const raw = JSON.parse(localStorage.getItem(PREFIX + key) || '[]');
      if (!Array.isArray(raw)) return [];
      return raw.filter((x) => typeof x === 'string' && isAbs(x)).slice(0, MAX_GLOBAL);
    } catch (e) { return []; }
  }
  function write(key, items) {
    try { localStorage.setItem(PREFIX + key, JSON.stringify(items.slice(0, MAX_GLOBAL))); } catch (e) { /* 存储满时静默降级 */ }
  }
  function normKey(s) { return String(s || '').replace(/[\\/]+/g, '/').replace(/\/+$/, '').toLowerCase(); }

  function push(key, dir, max) {
    const d = stripTrail(dir);
    if (!d || !isAbs(d)) return;
    const prev = read(key);
    const next = [d, ...prev.filter((x) => normKey(x) !== normKey(d))].slice(0, max || MAX_GLOBAL);
    write(key, next);
  }

  /** 记住一次成功选择：kind='file'|'folder'|'save'；dirOrFile 对 file/save 是文件路径。 */
  function remember(kind, dirOrFile, toolId) {
    const tid = currentToolId(toolId);
    let dir = dirOrFile;
    if (kind !== 'folder') dir = dirname(dirOrFile);
    if (!dir || !isAbs(dir)) return;
    push(tid + ':' + kind, dir, MAX_TOOL);
    push('*:' + kind, dir, MAX_GLOBAL);
  }

  /** 合并该工具自己的历史 + 全局历史，供默认目录与快捷入口使用。 */
  function list(kind, toolId) {
    const tid = currentToolId(toolId);
    const out = [];
    const seen = new Set();
    for (const d of [...read(tid + ':' + kind), ...read('*:' + kind)]) {
      const k = normKey(d);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(d);
    }
    return out;
  }

  function kindOfOpen(opts) {
    const props = (opts && Array.isArray(opts.properties)) ? opts.properties : ['openFile'];
    return props.includes('openDirectory') && !props.includes('openFile') ? 'folder' : 'file';
  }

  /** DIALOG.OPEN 前：无 defaultPath 时用最近目录起步。返回新 opts 与元信息。 */
  function prepareOpen(opts, toolId) {
    const src = (opts && typeof opts === 'object') ? Object.assign({}, opts) : {};
    const tid = currentToolId(toolId);
    const kind = kindOfOpen(src);
    const dirs = list(kind, tid);
    if (!src.defaultPath && dirs.length) src.defaultPath = dirs[0];
    return { opts: src, kind, toolId: tid };
  }

  /** DIALOG.SAVE 前：相对文件名拼到最近保存目录；无默认名则直接打开该目录。 */
  function prepareSave(opts, toolId) {
    const src = (opts && typeof opts === 'object') ? Object.assign({}, opts) : {};
    const tid = currentToolId(toolId);
    const dirs = list('save', tid);
    const fallback = dirs.length ? dirs : (list('file', tid).length ? list('file', tid) : list('folder', tid));
    const recent = fallback[0] || '';
    if (src.defaultPath) {
      if (!isAbs(src.defaultPath) && recent) src.defaultPath = join(recent, src.defaultPath);
    } else if (recent) {
      src.defaultPath = recent;
    }
    return { opts: src, kind: 'save', toolId: tid };
  }

  /** 弹窗成功后记录本次目录（OPEN 返回数组，SAVE 返回字符串）。 */
  function rememberResult(kind, result, toolId) {
    if (kind === 'save') {
      if (typeof result === 'string' && result) remember('save', result, toolId);
      return;
    }
    const paths = Array.isArray(result) ? result.filter((x) => typeof x === 'string' && x) : [];
    if (!paths.length) return;
    remember(kind, paths[0], toolId);
  }

  /** filePicker 的快捷目录：按选择器类型挑合适的历史（最多 3 个）。 */
  function listForPicker(directory, pickProps, toolId) {
    const tid = currentToolId(toolId);
    const props = Array.isArray(pickProps) ? pickProps : null;
    const kinds = [];
    if (directory || (props && props.includes('openDirectory') && !props.includes('openFile'))) kinds.push('folder');
    else if (props && props.includes('openDirectory')) kinds.push('folder', 'file');
    else kinds.push('file');
    const out = [];
    const seen = new Set();
    for (const k of kinds) {
      for (const d of list(k, tid)) {
        const nk = normKey(d);
        if (seen.has(nk)) continue;
        seen.add(nk);
        out.push(d);
        if (out.length >= 3) return out;
      }
    }
    return out;
  }

  w.RecentDirs = {
    PREFIX, isAbs, dirname, join, baseName,
    remember, list, prepareOpen, prepareSave, rememberResult, listForPicker,
    _clearAll() {
      try {
        const ks = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith(PREFIX)) ks.push(k);
        }
        ks.forEach((k) => localStorage.removeItem(k));
      } catch (e) { /* ignore */ }
    },
  };
})();