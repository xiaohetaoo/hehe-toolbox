'use strict';
/* 操作记录与可逆操作核心逻辑（纯函数，UMD）：记录、撤销判定与列表规范化。 */
(function (root, factory) {
  const API = factory();
  if (typeof module === 'object' && module.exports) module.exports = API;
  else {
    /** @type {any} */
    const g = root;
    g.OpJournalCore = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const MAX = 40;
  const UNDO_KINDS = ['hosts-restore', 'autostart-enable', 'ctxmenu-toggle', 'classic-menu'];
  function strOr(v, d) { return typeof v === 'string' ? v : d; }
  function numOr(v, d) { return Number.isFinite(Number(v)) ? Number(v) : d; }
  function shapeEntry(e) {
    return {
      id: e.id,
      ts: numOr(e.ts, 0),
      kind: strOr(e.kind, 'system'),
      title: e.title,
      detail: strOr(e.detail, ''),
      undoKind: strOr(e.undoKind, ''),
      payload: e.payload && typeof e.payload === 'object' ? e.payload : null,
      undone: !!e.undone,
      undoneAt: e.undone ? numOr(e.undoneAt, 0) : 0,
    };
  }
  function normalize(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const e of list) {
      if (!e || typeof e !== 'object') continue;
      if (typeof e.id !== 'string' || !e.id) continue;
      if (typeof e.title !== 'string' || !e.title) continue;
      out.push(shapeEntry(e));
      if (out.length >= MAX) break;
    }
    return out;
  }
  function canUndo(entry) {
    return !!(entry && !entry.undone && entry.payload && UNDO_KINDS.includes(entry.undoKind));
  }
  function nextId(entry, ts) {
    if (typeof entry.id === 'string' && entry.id) return entry.id;
    return 'op-' + ts + '-' + Math.random().toString(36).slice(2, 8);
  }
  function push(list, entry, now) {
    const cur = normalize(list);
    if (!entry || typeof entry !== 'object') return cur;
    const title = String(entry.title || '').trim();
    if (!title) return cur;
    const ts = numOr(now, Date.now());
    const merged = Object.assign({}, entry, { id: nextId(entry, ts), ts, title, undone: false, undoneAt: 0 });
    return [shapeEntry(merged), ...cur].slice(0, MAX);
  }
  function markUndone(list, id, now) {
    const ts = numOr(now, Date.now());
    return normalize(list).map((e) => (e.id === id && !e.undone ? Object.assign({}, e, { undone: true, undoneAt: ts }) : e));
  }
  function remove(list, id) {
    return normalize(list).filter((e) => e.id !== id);
  }
  return { MAX, UNDO_KINDS, normalize, canUndo, push, markUndone, remove };
});