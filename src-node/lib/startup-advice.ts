/* 开机加速建议（TypeScript 源）。 */
type AdviceLevel = 'keep' | 'optional' | 'review';
interface AdviceItem { name: string; source: string; cmd: string; level: AdviceLevel; canDisable: boolean }
interface StartupDir { label?: unknown; items?: Array<{ name?: unknown } | null | undefined> }
interface StartupInv {
  startupDirs?: StartupDir[];
  tasks?: Array<{ name?: unknown; path?: unknown } | null | undefined>;
  services?: Array<{ displayName?: unknown; name?: unknown } | null | undefined>;
}
interface RunEntry { name?: unknown; cmd?: unknown }
const KEEP_RE = /\b(security|defender|antivirus|ctfmon|realtek|audio|touchpad|synaptics|elan|nvidia|amd|intel|display|bluetooth|wireless|wifi|driver)\b|杀毒|安全卫士|火绒|360安全|输入法|声卡|显卡|蓝牙|网卡/i;
const OPTIONAL_RE = /(update|updater|升级|更新|helper|tray|托盘|cloud|sync|同步|网盘|crash|report|反馈|telemetry|music|itunes|steam|game|qq|wechat|微信|钉钉|feishu|disk|鲁大师|驱动人生|驱动精灵|驱动总裁)/i;
const UPDATER_FIRST_RE = /(驱动人生|驱动精灵|驱动总裁|鲁大师|update|updater|升级|更新)/i;
export function classify(name: unknown, cmd: unknown): AdviceLevel {
  const text = String(name || '') + ' ' + String(cmd || '');
  if (UPDATER_FIRST_RE.test(text)) return 'optional';
  if (KEEP_RE.test(text)) return 'keep';
  if (OPTIONAL_RE.test(text)) return 'optional';
  return 'review';
}
function pushItem(items: AdviceItem[], seen: Set<string>, name: unknown, source: string, cmd: unknown, canDisable: boolean): void {
  const n = String(name || '').trim();
  if (!n) return;
  const key = source + '\u0000' + n;
  if (seen.has(key)) return;
  seen.add(key);
  items.push({ name: n, source, cmd: String(cmd || ''), level: classify(n, cmd), canDisable: !!canDisable });
}
function collectRun(run: RunEntry[] | null | undefined, items: AdviceItem[], seen: Set<string>): void {
  for (const r of (Array.isArray(run) ? run : [])) pushItem(items, seen, r && r.name, 'run', r && r.cmd, true);
}
function collectDirs(dirs: StartupDir[] | undefined, items: AdviceItem[], seen: Set<string>): void {
  for (const d of (dirs || [])) for (const it of (d.items || [])) pushItem(items, seen, it && it.name, String(d.label || 'startup'), '', false);
}
function collectRows(rows: Array<{ name?: unknown; path?: unknown } | null | undefined> | undefined, source: string, items: AdviceItem[], seen: Set<string>): void {
  for (const t of (rows || [])) pushItem(items, seen, t && t.name, source, t && t.path, false);
}
function collectServices(rows: StartupInv['services'], items: AdviceItem[], seen: Set<string>): void {
  for (const s of (rows || [])) pushItem(items, seen, s && s.displayName, 'service', s && s.name, false);
}
export function analyze(inv: StartupInv | null | undefined, run: RunEntry[] | null | undefined): { total: number; keep: number; optional: number; review: number; items: AdviceItem[] } {
  const items: AdviceItem[] = [];
  const seen = new Set<string>();
  const invObj = inv || {};
  collectRun(run, items, seen);
  collectDirs(invObj.startupDirs, items, seen);
  collectRows(invObj.tasks, 'task', items, seen);
  collectServices(invObj.services, items, seen);
  const count: Record<AdviceLevel, number> = { keep: 0, optional: 0, review: 0 };
  for (const it of items) count[it.level]++;
  const rank: Record<AdviceLevel, number> = { optional: 0, review: 1, keep: 2 };
  const ordered = items.slice().sort((a, b) => (rank[a.level] - rank[b.level]) || 0);
  return { total: items.length, keep: count.keep, optional: count.optional, review: count.review, items: ordered };
}
