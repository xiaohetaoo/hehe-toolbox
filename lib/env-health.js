'use strict';
/* 环境体检：把「依赖是否就绪」与「PATH 是否健康」汇总成一个可读结论。
 *
 * 纯逻辑：不读盘、不探测进程。调用方传入已经检测好的条目：
 *   deps: [{ id, name, required, ok, note }]
 *   pathEntries: [{ path, exists }]
 * 这样同一份判断在设置页、测试与将来的 CLI 里不会漂移。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.EnvHealth = api;
})(/** @type {any} */ (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  function normPath(p) {
    return String(p == null ? '' : p).trim().replace(/^"|"$/g, '').replace(/[\\/]+$/, '').toLowerCase();
  }

  /** PATH 分析：去重、空项、不存在目录。 */
  function analyzePath(entries) {
    const list = Array.isArray(entries) ? entries : [];
    const seen = new Map();
    const duplicates = [];
    const missing = [];
    let valid = 0;
    for (const e of list) {
      const p = e && typeof e.path === 'string' ? e.path.trim() : '';
      if (!p) continue;
      const key = normPath(p);
      if (!key) continue;
      if (seen.has(key)) { duplicates.push(p); continue; }
      seen.set(key, true);
      if (e.exists === false) missing.push(p);
      else valid++;
    }
    return {
      total: seen.size,
      valid,
      duplicates: Array.from(new Set(duplicates)),
      missing: Array.from(new Set(missing)),
      ok: duplicates.length === 0 && missing.length === 0,
    };
  }

  /**
   * @param {{deps?: Array, pathEntries?: Array}} input
   */
  function summarize(input) {
    const deps = Array.isArray(input && input.deps) ? input.deps : [];
    const path = analyzePath(input && input.pathEntries);
    const required = deps.filter((d) => d && d.required);
    const ready = required.filter((d) => d && d.ok).length;
    const missing = required.filter((d) => d && !d.ok);
    const optionalMissing = deps.filter((d) => d && !d.required && !d.ok);
    return {
      deps: { total: deps.length, required: required.length, ready, missing },
      optionalMissing,
      path,
      ok: missing.length === 0 && path.ok,
    };
  }

  return { analyzePath, summarize, normPath };
});