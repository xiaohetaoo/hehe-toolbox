/* 目录树扫描祖先体积聚合（TypeScript 源）。 */
import path = require('path');
export function sepPrefixOf(root: string): string { return root.endsWith(path.sep) ? root : root + path.sep; }
export function addFileSizeToAncestors(dirSize: Map<string, number>, scanRoot: string, filePath: string, size: number): void {
  const sepPrefix = sepPrefixOf(scanRoot);
  let cur = path.dirname(filePath);
  while (cur === scanRoot || cur.startsWith(sepPrefix) || cur === path.parse(cur).root) {
    if (dirSize.has(cur)) { const prev = dirSize.get(cur); if (prev !== undefined) dirSize.set(cur, prev + size); }
    if (cur === path.parse(cur).root || cur === scanRoot) break;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
}