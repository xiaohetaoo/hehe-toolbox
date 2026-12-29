/* readdir 条目与 stat 结果拼装（TypeScript 源）。 */
export interface DirentLike { name: string; isDirectory: () => boolean; isSymbolicLink: () => boolean }
export interface StatLike { size: number; mtimeMs: number }
export interface DirEntry { name: string; path: string; isDir: boolean; isLink: boolean; size: number; mtime: number }
export function buildDirEntries(entries: DirentLike[], fulls: string[], stats: Map<string, StatLike | null | undefined>): DirEntry[] {
  return entries.map((d, i) => {
    const full = fulls[i];
    const st = stats.get(full);
    return { name: d.name, path: full, isDir: d.isDirectory(), isLink: d.isSymbolicLink(), size: st ? st.size : 0, mtime: st ? st.mtimeMs : 0 };
  });
}