/* 工具卡片排序规则（TypeScript 源）。 */
export interface SortKey { key: string; group: number }
export interface ToolLike { id?: unknown; name?: unknown; nameEn?: unknown }
export interface SortOpts<T> { nameOf?: (t: T) => string; initialOf?: (zh: string) => string }
export function sortKeyOf(name: unknown, initialOf?: ((zh: string) => string) | null): SortKey {
  const s = String(name || '').trim();
  if (!s) return { key: '\uffff', group: 2 };
  const first = s[0];
  if (/[0-9]/.test(first)) return { key: s.toLowerCase(), group: 1 };
  if (/[A-Za-z]/.test(first)) return { key: s.toLowerCase(), group: 0 };
  let ini = '';
  try { ini = typeof initialOf === 'function' ? String(initialOf(first) || '') : ''; } catch (e) { ini = ''; }
  ini = ini.trim().toLowerCase();
  if (ini && /^[a-z]$/.test(ini)) return { key: ini + '\u0000' + s, group: 0 };
  return { key: '\uffff' + s, group: 2 };
}
export function sortDefault<T = ToolLike>(tools: unknown, opts?: SortOpts<T> | null): T[] {
  const o = opts || {};
  const nameOf: (t: T) => string = typeof o.nameOf === 'function' ? o.nameOf : (t: T) => String((t as { name?: unknown } | null | undefined) && (t as { name?: unknown }).name || '');
  const initialOf = o.initialOf;
  return (Array.isArray(tools) ? (tools as T[]).slice() : []).sort((a, b) => {
    const ka = sortKeyOf(nameOf(a), initialOf);
    const kb = sortKeyOf(nameOf(b), initialOf);
    if (ka.group !== kb.group) return ka.group - kb.group;
    if (ka.key < kb.key) return -1;
    if (ka.key > kb.key) return 1;
    return 0;
  });
}
export function applyCustomOrder<T = ToolLike>(tools: unknown, custom: unknown, opts?: SortOpts<T> | null): T[] {
  const list = Array.isArray(tools) ? (tools as T[]).slice() : [];
  const order = Array.isArray(custom) ? (custom as unknown[]).filter((x): x is string => typeof x === 'string') : [];
  if (!order.length) return sortDefault<T>(list, opts);
  const pos = new Map<string, number>();
  order.forEach((id, i) => { if (!pos.has(id)) pos.set(id, i); });
  const inCustom: T[] = [];
  const rest: T[] = [];
  for (const t of list) {
    const id = t ? (t as { id?: unknown }).id : undefined;
    if (t && pos.has(id as string)) inCustom.push(t);
    else rest.push(t);
  }
  inCustom.sort((a, b) => (pos.get((a as { id?: string }).id as string) as number) - (pos.get((b as { id?: string }).id as string) as number));
  return inCustom.concat(sortDefault<T>(rest, opts));
}
export function reorder(currentIds: unknown, dragId: string, targetIndex: unknown): string[] {
  const list = Array.isArray(currentIds) ? (currentIds as string[]).slice() : [];
  const from = list.indexOf(dragId);
  if (from < 0) return list;
  list.splice(from, 1);
  const to = Math.max(0, Math.min(list.length, Math.floor(Number(targetIndex) || 0)));
  list.splice(to, 0, dragId);
  return list;
}
export function storeKeyOf(moduleId: unknown): string { return 'toolOrder.' + String(moduleId || ''); }