/* 网络体检（TypeScript 源）。 */
interface AdapterFlags { name: string; ipv4: boolean; gateway: boolean; dns: boolean }
interface AdapterLike { name?: unknown; ipv4?: unknown; gateway?: unknown; dns?: unknown }
interface ProbeLike { open?: unknown }
function has(arr: unknown): boolean {
  return Array.isArray(arr) && arr.some((v) => String(v || '').trim() !== '');
}
function adapterFlags(a: AdapterLike): AdapterFlags {
  return { name: String(a.name || ''), ipv4: has(a.ipv4), gateway: has(a.gateway), dns: has(a.dns) };
}
function collectIssues(adapters: unknown[], active: AdapterFlags[], probes: unknown): { issues: string[]; internet: boolean | null } {
  const issues: string[] = [];
  if (!adapters.length) issues.push('NO_ADAPTER');
  else if (!active.length) issues.push('NO_IPV4');
  if (active.length && active.every((a) => !a.gateway)) issues.push('NO_GATEWAY');
  if (active.length && active.every((a) => !a.dns)) issues.push('NO_DNS');
  let internet: boolean | null = null;
  if (Array.isArray(probes) && probes.length) {
    internet = probes.some((p) => p && (p as ProbeLike).open === true);
    if (!internet) issues.push('NO_INTERNET');
  }
  return { issues, internet };
}
function levelOf(issues: string[]): 'ok' | 'bad' | 'warn' {
  if (!issues.length) return 'ok';
  const bad = issues.includes('NO_ADAPTER') || issues.includes('NO_IPV4') || issues.includes('NO_INTERNET');
  return bad ? 'bad' : 'warn';
}
export function summarize(ifaces: unknown, probes: unknown): { hasAdapter: boolean; activeCount: number; internet: boolean | null; issues: string[]; level: 'ok' | 'bad' | 'warn' } {
  const base = (ifaces || {}) as { adapters?: unknown };
  const adapters = Array.isArray(base.adapters) ? base.adapters as AdapterLike[] : [];
  const active = adapters.filter((a) => a && (has(a.ipv4) || has(a.gateway) || has(a.dns))).map(adapterFlags);
  const result = collectIssues(adapters, active, probes);
  return {
    hasAdapter: adapters.length > 0, activeCount: active.length,
    internet: result.internet, issues: result.issues, level: levelOf(result.issues),
  };
}