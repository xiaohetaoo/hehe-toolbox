/* 本机已有开发环境的解析（TypeScript 源）。 */
export interface PyInstall { version: string; path: string; isDefault: boolean }
export function parsePyLauncher(text: unknown): PyInstall[] {
  const out: PyInstall[] = [];
  for (const raw of String(text == null ? '' : text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^-V:(\d+(?:\.\d+)*)\s*(\*)?\s+(.+)$/.exec(line) || /^-(\d+(?:\.\d+)*)(?:-\d+)?\s*(\*)?\s+(.+)$/.exec(line);
    if (!m) continue;
    const exe = m[3].trim().replace(/^"(.*)"$/, '$1');
    if (!/python\.exe$/i.test(exe)) continue;
    out.push({ version: m[1], path: exe, isDefault: !!m[2] });
  }
  return out;
}
export function parseWherePaths(text: unknown): string[] {
  return String(text == null ? '' : text).split(/\r?\n/).map((s) => s.trim().replace(/^"(.*)"$/, '$1')).filter((s) => s && /^[A-Za-z]:[\\/]/.test(s));
}
export function parseNodeVersion(text: unknown): string {
  const m = /v?(\d+\.\d+\.\d+)/.exec(String(text == null ? '' : text));
  return m ? m[1] : '';
}
export function parseJavaVersion(text: unknown): string {
  const s = String(text == null ? '' : text);
  const m = /(?:openjdk|java)\s+version\s+"([^"]+)"/i.exec(s) || /version\s+"([^"]+)"/i.exec(s);
  return m ? m[1].trim() : '';
}
export function parseGccVersion(text: unknown): string {
  const m = /(\d+\.\d+\.\d+)/.exec(String(text == null ? '' : text));
  return m ? m[1] : '';
}
export function summarize(id: string, facts?: { paths?: string[]; version?: string; source?: string } | null): { id: string; found: boolean; version: string; path: string; paths: string[]; source: string } {
  const paths = (facts && facts.paths) || [];
  const version = String((facts && facts.version) || '').trim();
  const found = !!(paths.length || version);
  return { id, found, version, path: paths[0] || '', paths, source: String((facts && facts.source) || '') };
}