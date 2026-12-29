/* 操作记录与可逆操作核心逻辑（TypeScript 源）。 */
export const MAX = 40;
export const UNDO_KINDS = ['hosts-restore', 'autostart-enable', 'ctxmenu-toggle', 'classic-menu'];
export interface JournalEntry {
  id: string; ts: number; kind: string; title: string; detail: string; undoKind: string;
  payload: Record<string, unknown> | null; undone: boolean; undoneAt: number;
}
interface RawEntry { id?: unknown; ts?: unknown; kind?: unknown; title?: unknown; detail?: unknown; undoKind?: unknown; payload?: unknown; undone?: unknown; undoneAt?: unknown }
function strOr(v: unknown, d: string): string { return typeof v === 'string' ? v : d; }
function numOr(v: unknown, d: number): number { return Number.isFinite(Number(v)) ? Number(v) : d; }
function shapeEntry(e: RawEntry): JournalEntry {
  return {
    id: String(e.id), ts: numOr(e.ts, 0), kind: strOr(e.kind, 'system'), title: String(e.title),
    detail: strOr(e.detail, ''), undoKind: strOr(e.undoKind, ''),
    payload: e.payload && typeof e.payload === 'object' ? e.payload as Record<string, unknown> : null,
    undone: !!e.undone, undoneAt: e.undone ? numOr(e.undoneAt, 0) : 0,
  };
}
export function normalize(list: unknown): JournalEntry[] {
  if (!Array.isArray(list)) return [];
  const out: JournalEntry[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const e = raw as RawEntry;
    if (typeof e.id !== 'string' || !e.id) continue;
    if (typeof e.title !== 'string' || !e.title) continue;
    out.push(shapeEntry(e));
    if (out.length >= MAX) break;
  }
  return out;
}
export function canUndo(entry: { undone?: unknown; payload?: unknown; undoKind?: unknown } | null | undefined): boolean {
  return !!(entry && !entry.undone && entry.payload && UNDO_KINDS.includes(String(entry.undoKind)));
}
function nextId(entry: RawEntry, ts: number): string {
  if (typeof entry.id === 'string' && entry.id) return entry.id;
  return 'op-' + ts + '-' + Math.random().toString(36).slice(2, 8);
}
export function push(list: unknown, entry: RawEntry | null | undefined, now?: unknown): JournalEntry[] {
  const cur = normalize(list);
  if (!entry || typeof entry !== 'object') return cur;
  const title = String(entry.title || '').trim();
  if (!title) return cur;
  const ts = numOr(now, Date.now());
  const merged = Object.assign({}, entry, { id: nextId(entry, ts), ts, title, undone: false, undoneAt: 0 }) as RawEntry;
  return [shapeEntry(merged), ...cur].slice(0, MAX);
}
export function markUndone(list: unknown, id: unknown, now?: unknown): JournalEntry[] {
  const ts = numOr(now, Date.now());
  return normalize(list).map((e) => (e.id === id && !e.undone ? Object.assign({}, e, { undone: true, undoneAt: ts }) : e));
}
export function remove(list: unknown, id: unknown): JournalEntry[] {
  return normalize(list).filter((e) => e.id !== id);
}