/* 启动耗时打点（TypeScript 源）。 */
export interface BootMark { name: string; at: number; ms: number }
export interface BootMarkOpts { t0?: number; file?: string | null }
export interface BootMarksHandle { mark: (name: unknown) => void; list: () => BootMark[] }
export function create(opts?: BootMarkOpts | null): BootMarksHandle {
  const t0 = Number(opts && opts.t0) || Date.now();
  const file = (opts && opts.file) || null;
  const marks: BootMark[] = [];
  function mark(name: unknown): void {
    const at = Date.now();
    const label = String(name);
    marks.push({ name: label, at, ms: at - t0 });
    if (!file) return;
    try {
      const nodeFs = require('fs') as typeof import('fs');
      nodeFs.appendFileSync(file, label + '\t' + (at - t0) + '\n');
    } catch (e) { /* 打点失败不能影响启动 */ }
  }
  return { mark, list: () => marks.slice() };
}