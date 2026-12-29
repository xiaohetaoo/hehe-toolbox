/* 工具卡片的「显示顺序」模型（TypeScript 源，纯函数）。 */
interface SortToolsLike { applyCustomOrder: <T>(list: T[], customOrder: string[] | null | undefined, opts: Record<string, unknown>) => T[] }
export interface CardLayoutOpts { sortTools?: SortToolsLike; nameOf?: (t: unknown) => string; initialOf?: (t: unknown) => string; [key: string]: unknown }
interface LayoutGlobal { SortTools?: SortToolsLike }
const layoutRoot = (typeof globalThis !== 'undefined' ? globalThis : {}) as unknown as LayoutGlobal;

function sorterOf(opts?: CardLayoutOpts | null): SortToolsLike | null {
  const o = opts || {};
  if (o.sortTools && typeof o.sortTools.applyCustomOrder === 'function') return o.sortTools;
  if (layoutRoot.SortTools && typeof layoutRoot.SortTools.applyCustomOrder === 'function') return layoutRoot.SortTools;
  return null;
}

export function orderAll<T>(tools: T[] | null | undefined, customOrder: string[] | null | undefined, opts?: CardLayoutOpts | null): T[] {
  const list = Array.isArray(tools) ? tools.slice() : [];
  const sorter = sorterOf(opts);
  if (!sorter) return list;
  const o: Record<string, unknown> = Object.assign({}, opts || {});
  delete o.sortTools;
  return sorter.applyCustomOrder(list, customOrder, o);
}

export function visibleOrder<T>(tools: T[] | null | undefined, customOrder: string[] | null | undefined, isVisible?: ((tool: T) => boolean) | null, opts?: CardLayoutOpts | null): T[] {
  const visible = typeof isVisible === 'function' ? isVisible : () => true;
  return orderAll(tools, customOrder, opts).filter((t) => {
    try { return !!visible(t); } catch (e) { return true; }
  });
}

export function idsOf(tools: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of (Array.isArray(tools) ? tools : [])) {
    const id = t && typeof t === 'object' && 'id' in t ? (t as { id?: unknown }).id : t;
    if (typeof id !== 'string' || !id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function mergeVisibleOrder(fullOrder: string[], visibleIds: string[]): string[] {
  const full = idsOf(fullOrder);
  const visible = idsOf(visibleIds);
  const visibleSet = new Set(visible);
  const out: string[] = [];
  let vi = 0;
  for (const id of full) {
    if (!visibleSet.has(id)) { out.push(id); continue; }
    if (vi < visible.length) out.push(visible[vi++]);
  }
  while (vi < visible.length) out.push(visible[vi++]);
  return out;
}
