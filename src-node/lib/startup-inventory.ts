/* 开机自启「其他来源」归一化（TypeScript 源）。 */
import path = require('path');
const STARTUP_FILE_RE = /\.(lnk|exe|bat|cmd|vbs|js|url)$/i;
export function asArray(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  return v == null || v === '' ? [] : [v];
}
function pickTask(raw: unknown): { name: string; path: string; state: string } | null {
  const t = raw as Record<string, unknown> | null | undefined;
  if (!t || !(t.TaskName || t.taskName)) return null;
  const name = String(t.TaskName || t.taskName || '');
  const taskPath = String(t.TaskPath || t.taskPath || '\\');
  if (!name || /^\\\\?Microsoft(\\|$)/i.test(taskPath)) return null;
  return { name, path: taskPath, state: String(t.State || t.state || '') };
}
export function normalizeTasks(rows: unknown): Array<{ name: string; path: string; state: string }> {
  const list: Array<{ name: string; path: string; state: string }> = [];
  for (const raw of asArray(rows)) {
    const item = pickTask(raw);
    if (item) list.push(item);
  }
  return list.sort((a, b) => (a.path + a.name).localeCompare(b.path + b.name));
}
function firstString(obj: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = obj[k];
    if (v) return String(v);
  }
  return '';
}
function pickService(raw: unknown): { name: string; displayName: string; state: string; startMode: string } | null {
  const s = raw as Record<string, unknown> | null | undefined;
  if (!s) return null;
  const name = firstString(s, ['Name', 'name']);
  if (!name) return null;
  const startMode = firstString(s, ['StartMode', 'startMode']);
  if (startMode && !/^auto/i.test(startMode)) return null;
  const displayName = firstString(s, ['DisplayName', 'displayName', 'Name', 'name']);
  return { name, displayName: displayName || name, state: firstString(s, ['State', 'state']), startMode };
}
export function normalizeServices(rows: unknown): Array<{ name: string; displayName: string; state: string; startMode: string }> {
  const list: Array<{ name: string; displayName: string; state: string; startMode: string }> = [];
  for (const raw of asArray(rows)) {
    const item = pickService(raw);
    if (item) list.push(item);
  }
  return list.sort((a, b) => a.displayName.localeCompare(b.displayName));
}
function isStartupEntry(e: { name?: unknown; isDirectory?: () => boolean; isFile?: () => boolean } | null | undefined): e is { name?: unknown; isDirectory?: () => boolean; isFile?: () => boolean } {
  if (!e || !e.name || String(e.name).toLowerCase() === 'desktop.ini') return false;
  if (typeof e.isDirectory === 'function' && e.isDirectory()) return false;
  if (typeof e.isFile === 'function' && !e.isFile()) return false;
  return STARTUP_FILE_RE.test(String(e.name));
}
export function normalizeStartupFolder(entries: unknown, dir: unknown): Array<{ name: string; path: string }> {
  const list: Array<{ name: string; path: string }> = [];
  for (const raw of asArray(entries)) {
    const e = raw as { name?: unknown; isDirectory?: () => boolean; isFile?: () => boolean } | null | undefined;
    if (!isStartupEntry(e)) continue;
    list.push({ name: String(e && e.name), path: path.join(String(dir || ''), String(e && e.name)) });
  }
  return list.sort((a, b) => a.name.localeCompare(b.name));
}
export { STARTUP_FILE_RE };
