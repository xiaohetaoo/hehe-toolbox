/* 路径存在性判定（TypeScript 源）。 */
export interface AccessLike { access: (p: string) => Promise<unknown> }
export interface LstatLike { lstat: (p: string) => Promise<unknown> }
function errCode(err: unknown): string {
  return (err && typeof err === 'object' && 'code' in err) ? String((err as { code?: unknown }).code) : '';
}
export async function exists(fsp: AccessLike, p: string): Promise<boolean> {
  try { await fsp.access(p); return true; } catch (err) {
    const code = errCode(err);
    if (code === 'ENOENT' || code === 'ENOTDIR') return false;
    throw err;
  }
}
export async function lstatExists(fsp: LstatLike, p: string): Promise<boolean> {
  try { await fsp.lstat(p); return true; } catch (err) {
    const code = errCode(err);
    if (code === 'ENOENT' || code === 'ENOTDIR') return false;
    throw err;
  }
}