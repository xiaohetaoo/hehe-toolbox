'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["OpJournalCore"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.UNDO_KINDS = exports.MAX = void 0;
  exports.normalize = normalize;
  exports.canUndo = canUndo;
  exports.push = push;
  exports.markUndone = markUndone;
  exports.remove = remove;
  /* 操作记录与可逆操作核心逻辑（TypeScript 源）。 */
  exports.MAX = 40;
  exports.UNDO_KINDS = ['hosts-restore', 'autostart-enable', 'ctxmenu-toggle', 'classic-menu'];
  function strOr(v, d) { return typeof v === 'string' ? v : d; }
  function numOr(v, d) { return Number.isFinite(Number(v)) ? Number(v) : d; }
  function shapeEntry(e) {
      return {
          id: String(e.id), ts: numOr(e.ts, 0), kind: strOr(e.kind, 'system'), title: String(e.title),
          detail: strOr(e.detail, ''), undoKind: strOr(e.undoKind, ''),
          payload: e.payload && typeof e.payload === 'object' ? e.payload : null,
          undone: !!e.undone, undoneAt: e.undone ? numOr(e.undoneAt, 0) : 0,
      };
  }
  function normalize(list) {
      if (!Array.isArray(list))
          return [];
      const out = [];
      for (const raw of list) {
          if (!raw || typeof raw !== 'object')
              continue;
          const e = raw;
          if (typeof e.id !== 'string' || !e.id)
              continue;
          if (typeof e.title !== 'string' || !e.title)
              continue;
          out.push(shapeEntry(e));
          if (out.length >= exports.MAX)
              break;
      }
      return out;
  }
  function canUndo(entry) {
      return !!(entry && !entry.undone && entry.payload && exports.UNDO_KINDS.includes(String(entry.undoKind)));
  }
  function nextId(entry, ts) {
      if (typeof entry.id === 'string' && entry.id)
          return entry.id;
      return 'op-' + ts + '-' + Math.random().toString(36).slice(2, 8);
  }
  function push(list, entry, now) {
      const cur = normalize(list);
      if (!entry || typeof entry !== 'object')
          return cur;
      const title = String(entry.title || '').trim();
      if (!title)
          return cur;
      const ts = numOr(now, Date.now());
      const merged = Object.assign({}, entry, { id: nextId(entry, ts), ts, title, undone: false, undoneAt: 0 });
      return [shapeEntry(merged), ...cur].slice(0, exports.MAX);
  }
  function markUndone(list, id, now) {
      const ts = numOr(now, Date.now());
      return normalize(list).map((e) => (e.id === id && !e.undone ? Object.assign({}, e, { undone: true, undoneAt: ts }) : e));
  }
  function remove(list, id) {
      return normalize(list).filter((e) => e.id !== id);
  }

  return exports;
});
