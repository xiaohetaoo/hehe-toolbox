/* 文件工具页批量收尾助手（TypeScript 源）。 */
export interface FsListItem { path: string; name: string; isDir?: boolean; isLink?: boolean; size?: number; [key: string]: unknown }
export interface RenamePlanItem { path: string; newPath: string; size?: number; noExt: boolean }
export interface TxFailure { from: string; to: string; err: string; phase?: string }
export interface TxResult { failures?: TxFailure[]; rollbackFailures?: unknown[] }
export interface PageLike { isConnected?: boolean }
export interface ToastFn { (msg: string, kind: string): void }
export interface TFunc { (key: string, vars?: Record<string, unknown>): string }

export function canWriteOnPage(pg: PageLike, v: unknown): unknown { return v && pg.isConnected !== false; }
export function snapMatches(s: { dir?: string; from?: string; to?: string; rec?: boolean } | null | undefined, d: string, f: string, t: string, r: boolean): boolean {
  return !!(s && s.dir === d && s.from === f && s.to === t && s.rec === r);
}
export function txFailures(r: TxResult, T: TFunc, firstFrom?: string): Array<{ from: string; to: string; err: string }> {
  const list = (r.failures || []).map((f) => ({ from: f.from, to: f.to, err: f.err + (f.phase === 'stage' ? T('（暂存阶段）') : T('（提交阶段）')) }));
  if (r.rollbackFailures && r.rollbackFailures.length) {
    list.push({ from: firstFrom || '', to: '', err: T('回滚时有 ') + r.rollbackFailures.length + T(' 个文件未能还原，请重新打开本工具尝试自动恢复') });
  }
  return list;
}
export async function collectFiles(invoke: (channel: string, dir: string) => Promise<FsListItem[]>, listChannel: string, rootDir: string, recursive: boolean, alive: () => boolean): Promise<FsListItem[]> {
  const dirs: string[] = [rootDir];
  const items: FsListItem[] = [];
  let cursor = 0, active = 0;
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const done = () => { settled = true; resolve(); };
    const fail = (e: unknown) => { settled = true; reject(e); };
    const pump = () => {
      if (settled) return;
      if (!alive()) { if (active === 0) done(); return; }
      while (active < 4 && cursor < dirs.length) {
        const d = dirs[cursor++];
        if (d === undefined) break;
        active++;
        invoke(listChannel, d).then((list) => {
          active--;
          if (settled) return;
          if (!alive()) { if (active === 0) done(); return; }
          for (const item of list) {
            if (item.isLink) continue;
            if (item.isDir) { if (recursive) dirs.push(item.path); continue; }
            items.push(item);
          }
          pump();
        }, fail);
      }
      if (active === 0 && cursor >= dirs.length) done();
    };
    pump();
  });
  return items;
}
export async function runLimited<T>(items: T[], limit: number | undefined, worker: (item: T) => Promise<unknown> | unknown, shouldStop?: (() => boolean) | null): Promise<void> {
  let next = 0;
  const runner = async () => {
    while (next < items.length) {
      if (shouldStop && shouldStop()) return;
      const item = items[next++] as T;
      await worker(item);
    }
  };
  const runners: Promise<void>[] = [];
  const n = Math.max(1, Math.min(limit || 4, items.length));
  for (let i = 0; i < n; i++) runners.push(runner());
  await Promise.all(runners);
}
export function buildRenamePlan(list: FsListItem[], from: string, to: string, alive: () => boolean): RenamePlanItem[] | null {
  const nextPlan: RenamePlanItem[] = [];
  for (const item of list) {
    if (!alive()) return null;
    const dot = item.name.lastIndexOf('.');
    const hasExt = dot > 0;
    const ext = hasExt ? item.name.slice(dot + 1).toLowerCase() : '';
    if (from && ext !== from) continue;
    const base = hasExt ? item.path.slice(0, item.path.length - ext.length - 1) : item.path;
    nextPlan.push({ path: item.path, newPath: base + '.' + to, size: item.size, noExt: !hasExt });
  }
  return nextPlan;
}
export async function finishBatchOnPage(page: PageLike, ok: number, failures: unknown[], report: () => Promise<unknown> | unknown, toast: ToastFn, T: TFunc): Promise<boolean> {
  if (page.isConnected === false) return false;
  if (failures.length) await report();
  else toast(T('完成：成功 {v0} 个', { v0: ok }), 'success');
  return true;
}
