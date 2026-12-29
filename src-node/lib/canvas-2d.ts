/* 渲染层 2D 画布统一入口（TypeScript 源）。 */
interface CanvasLike { getContext?: (kind: string) => CanvasRenderingContext2D | null }
export function get(canvas: unknown): CanvasRenderingContext2D {
  const c = canvas as CanvasLike | null;
  if (!canvas || !c || typeof c.getContext !== 'function') throw new Error('当前环境不支持画布');
  let ctx: CanvasRenderingContext2D | null = null;
  try { ctx = c.getContext('2d'); } catch (e) { /* 交由下面统一报错 */ }
  if (!ctx) throw new Error('无法创建 2D 画布（可能显存不足或画布过大）');
  return ctx;
}