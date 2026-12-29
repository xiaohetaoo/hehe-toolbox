/* 标签拖拽落点计算（TypeScript 源）。 */
export const LINE_GAP_LEFT = -2;
export const LINE_GAP_RIGHT = 1;
export const EMPTY_INSET = 16;
export interface TabRect { id?: string; left: number; right: number; width: number }
export function computeDropTarget(rects: unknown, clientX: number, barLeft: unknown): { index: number; x: number } {
  const list = (Array.isArray(rects) ? rects : []) as Array<TabRect | null | undefined>;
  let index = list.length;
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    if (!r) continue;
    if (clientX < r.left + r.width / 2) { index = i; break; }
  }
  let x: number;
  const at = list[index];
  if (index < list.length && at) {
    x = at.left + LINE_GAP_LEFT;
  } else if (list.length) {
    const last = list[list.length - 1] as TabRect;
    x = last.right + LINE_GAP_RIGHT;
  } else {
    x = (typeof barLeft === 'number' ? barLeft : 0) + EMPTY_INSET;
  }
  return { index, x };
}
export function applyDrop(ids: unknown, movingId: string, targetIndex: unknown): string[] {
  const list = Array.isArray(ids) ? (ids as string[]).slice() : [];
  const from = list.indexOf(movingId);
  if (from < 0) return list;
  list.splice(from, 1);
  const to = Math.max(0, Math.min(list.length, Number(targetIndex) || 0));
  list.splice(to, 0, movingId);
  return list;
}