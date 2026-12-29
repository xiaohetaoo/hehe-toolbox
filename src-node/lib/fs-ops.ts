/* 文件命名/提交纯逻辑（TypeScript 源）。 */
import fs = require('fs');
import path = require('path');
const tempNames = require('./temp-names') as { tempPathFor: (finalOut: string, tag: string) => string };
export const tempPathFor = tempNames.tempPathFor;
export function uniquePath(p: string, exists: (x: string) => boolean = (x) => fs.existsSync(x)): string {
  if (!exists(p)) return p;
  const dir = path.dirname(p);
  const ext = path.extname(p);
  const base = path.basename(p, ext);
  for (let i = 1; i < 1000; i++) {
    const np = path.join(dir, base + '(' + i + ')' + ext);
    if (!exists(np)) return np;
  }
  return path.join(dir, base + '-' + Date.now() + ext);
}
export function concatFileLine(p: unknown): string {
  const s = String(p == null ? '' : p).replace(/\\/g, '/');
  return "file '" + s.replace(/'/g, "'\\''") + "'";
}
export async function placeUnique(src: string, root: string, relName: string): Promise<string> {
  const guard = require('./path-guard') as { resolveInside(root: string, rel: string): string };
  const base = guard.resolveInside(root, relName);
  const dir = path.dirname(base);
  const ext = path.extname(base);
  const stem = path.basename(base, ext);
  for (let i = 0; i < 10000; i++) {
    const cand = i === 0 ? base : path.join(dir, stem + '(' + i + ')' + ext);
    let fh: fs.promises.FileHandle;
    try {
      fh = await fs.promises.open(cand, 'wx');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw e;
    }
    try { await fh.close(); } catch (e) { /* 关不掉也能继续 */ }
    try {
      await fs.promises.rename(src, cand);
      return cand;
    } catch (e) {
      await fs.promises.rm(cand, { force: true }).catch(() => {});
      throw e;
    }
  }
  throw new Error('无法生成不重名的目标路径：' + relName);
}