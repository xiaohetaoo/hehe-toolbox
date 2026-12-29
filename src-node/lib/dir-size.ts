/* 目录体积快速统计（TypeScript 源）。 */
import statBatch = require('./stat-batch');
interface DirentLike { name: string; isSymbolicLink(): boolean; isDirectory(): boolean }
interface StatLike { size: number }
interface FspLike {
  stat(p: string): Promise<{ isFile(): boolean; size: number }>;
  readdir(p: string, opts: { withFileTypes: true }): Promise<DirentLike[]>;
}
export interface DirSizeDeps { fsp: FspLike; path: { join: (...parts: string[]) => string } }
export interface DirSizeResult { size: number; files: number; truncated: boolean }
export function makeDirSize(deps: DirSizeDeps): (p: string, maxFiles?: number) => Promise<DirSizeResult> {
  const { fsp, path } = deps;
  return async function dirSizeFast(p: string, maxFiles = 50000): Promise<DirSizeResult> {
    let size = 0, files = 0;
    try { const st = await fsp.stat(p); if (st.isFile()) return { size: st.size, files: 1, truncated: false }; } catch (err) { return { size: 0, files: 0, truncated: false }; }
    const stack: string[] = [p];
    while (stack.length) {
      const cur = stack.pop() as string;
      let entries: DirentLike[];
      try { entries = await fsp.readdir(cur, { withFileTypes: true }); } catch (err) { continue; }
      const filePaths: string[] = [];
      for (const d of entries) {
        const full = path.join(cur, d.name);
        if (d.isSymbolicLink()) continue;
        if (d.isDirectory()) stack.push(full);
        else filePaths.push(full);
      }
      const stats = await statBatch.statEach(fsp, filePaths) as Map<string, StatLike>;
      for (const fp of filePaths) {
        const st = stats.get(fp);
        if (st) { size += st.size; files++; }
        if (files > maxFiles) return { size, files, truncated: true };
      }
    }
    return { size, files, truncated: false };
  };
}