'use strict';
/* 操作记录与可逆操作的核心逻辑（纯函数，UMD）。
 *
 * 记录用户做过的、会改系统状态的操作（Hosts、开机自启、右键菜单、经典右键），
 * 并描述如何撤销。页面只负责调用对应 IPC，判断「能不能撤销 / 怎么记录 / 怎么
 * 标记已撤销」都在这里，便于单测。
 */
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

  function normalize(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const e of list) {
      if (!e || typeof e !== 'object') continue;
      if (typeof e.id !== 'string' || !e.id) continue;
      if (typeof e.title !== 'string' || !e.title) continue;
      out.push({
        id: e.id,
        ts: Number.isFinite(Number(e.ts)) ? Number(e.ts) : 0,
        kind: typeof e.kind === 'string' ? e.kind : 'system',
        title: e.title,
        detail: typeof e.detail === 'string' ? e.detail : '',
        undoKind: typeof e.undoKind === 'string' ? e.undoKind : '',
        payload: e.payload && typeof e.payload === 'object' ? e.payload : null,
        undone: !!e.undone,
        undoneAt: e.undone ? (Number.isFinite(Number(e.undoneAt)) ? Number(e.undoneAt) : 0) : 0,
      });
      if (out.length >= MAX) break;
    }
    return out;
  }

  function canUndo(entry) {
    return !!(entry && !entry.undone && entry.payload && UNDO_KINDS.includes(entry.undoKind));
  }

  function push(list, entry, now) {
    const cur = normalize(list);
    if (!entry || typeof entry !== 'object') return cur;
    const title = String(entry.title || '').trim();
    if (!title) return cur;
    const ts = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    const id = typeof entry.id === 'string' && entry.id
      ? entry.id
      : 'op-' + ts + '-' + Math.random().toString(36).slice(2, 8);
    const next = {
      id,
      ts,
      kind: typeof entry.kind === 'string' ? entry.kind : 'system',
      title,
      detail: typeof entry.detail === 'string' ? entry.detail : '',
      undoKind: typeof entry.undoKind === 'string' ? entry.undoKind : '',
      payload: entry.payload && typeof entry.payload === 'object' ? entry.payload : null,
      undone: false,
      undoneAt: 0,
    };
    return [next, ...cur].slice(0, MAX);
  }

  function markUndone(list, id, now) {
    const ts = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    return normalize(list).map((e) => (e.id === id && !e.undone ? Object.assign({}, e, { undone: true, undoneAt: ts }) : e));
  }

  function remove(list, id) {
    return normalize(list).filter((e) => e.id !== id);
  }

  return { MAX, UNDO_KINDS, normalize, canUndo, push, markUndone, remove };
});