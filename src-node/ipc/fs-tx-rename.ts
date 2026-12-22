/* 批量重命名事务 IPC 入口：把渲染层计划交给 lib/fs-tx.js，执行前后做路径闸门校验，
 * 并把未完成事务落盘到 userData，供应用崩溃/断电后恢复。 */

import { CHANNELS } from '../lib/channels';
import { makeFsTx } from '../lib/fs-tx';

interface PathLike {
  dirname(p: string): string;
  join(...parts: string[]): string;
  isAbsolute(p: string): boolean;
  resolve(p: string): string;
  basename(p: string): string;
  extname(p: string): string;
  readonly sep: string;
}
interface FspLike {
  lstat(p: string): Promise<unknown>;
  mkdir(p: string, opts: { recursive: boolean }): Promise<unknown>;
  writeFile(p: string, data: string, encoding: string): Promise<unknown>;
  rename(a: string, b: string): Promise<unknown>;
  rm(p: string, opts: { force: boolean }): Promise<unknown>;
  readFile(p: string, encoding: string): Promise<string>;
}
interface GuardProblem { code: string; reason: string }
interface PathGuardLike {
  isDriveRelativePath(p: string): boolean;
  err(code: string, message: string, advice?: string): Error;
  checkFileName(name: string): GuardProblem | null;
  checkDeletable(p: string, follow: boolean): GuardProblem | null;
  checkOverwritable(p: string): GuardProblem | null;
}
interface NormalizeDeps {
  path: PathLike;
  pathGuard: PathGuardLike;
}
interface RegisterDeps extends NormalizeDeps {
  handle: (channel: string, listener: (e: unknown, raw?: unknown) => unknown) => void;
  fsp: FspLike;
  userDataDir: () => string;
}
interface RawItem { from?: unknown; to?: unknown }
interface CodedError extends Error { code?: string }

export interface TxJournal {
  last(): unknown[];
  write(records: unknown): Promise<void>;
  read(): Promise<unknown[]>;
  clear(): Promise<void>;
}

function errText(e: unknown): string {
  const m = e && typeof e === 'object' ? (e as { message?: unknown }).message : undefined;
  return (m ? String(m) : '') || String(e);
}

function normalizeItem(item: unknown, deps: NormalizeDeps): { from: string; to: string } {
  const { path, pathGuard } = deps;
  const it = item as RawItem | null | undefined;
  if (!it || typeof it.from !== 'string' || typeof it.to !== 'string' || !it.from.trim() || !it.to.trim()) {
    throw new Error('重命名计划的路径必须是非空字符串');
  }
  const from = it.from.trim(), to = it.to.trim();
  for (const [label, value] of [['源路径', from], ['目标路径', to]]) {
    if (pathGuard.isDriveRelativePath(value)) {
      throw pathGuard.err('DRIVE_RELATIVE', label + '是盘符相对路径（如 D:foo），含义不明确，请使用 D:\\... 这样的完整路径');
    }
  }
  if (!path.isAbsolute(from) || !path.isAbsolute(to)) throw new Error('重命名路径必须是绝对路径：' + from);
  const rf = path.resolve(from), rt = path.resolve(to);
  if (path.dirname(rf).toLowerCase() !== path.dirname(rt).toLowerCase()) {
    throw new Error('重命名只允许在同一目录内修改文件名，不能移动到其它目录：' + to);
  }
  const nameBad = pathGuard.checkFileName(path.basename(rt));
  if (nameBad) throw pathGuard.err(nameBad.code, nameBad.reason);
  const srcGuard = pathGuard.checkDeletable(rf, false);
  if (srcGuard) throw pathGuard.err(srcGuard.code, srcGuard.reason, '请换一个源路径（不要指向系统目录或盘符根）');
  const dstGuard = pathGuard.checkOverwritable(rt);
  if (dstGuard) throw pathGuard.err(dstGuard.code, dstGuard.reason, '请换一个目标路径（不要指向系统目录或盘符根）');
  return { from: rf, to: rt };
}

export function normalizePlan(raw: unknown, deps: NormalizeDeps): Array<{ from: string; to: string }> {
  if (!Array.isArray(raw) || !raw.length) throw new Error('重命名计划为空');
  if (raw.length > 1000) throw new Error('一次最多处理 1000 个文件');
  return (raw as unknown[]).map((item) => normalizeItem(item, deps));
}

export function createJournal(file: string, fsp: FspLike, path: Pick<PathLike, 'dirname'>): TxJournal {
  let last: unknown[] = [];
  const journal: TxJournal = {
    last: () => last,
    async write(records: unknown): Promise<void> {
      last = Array.isArray(records) ? records : [];
      const dir = path.dirname(file);
      await fsp.mkdir(dir, { recursive: true });
      const tmp = file + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 8);
      try {
        await fsp.writeFile(tmp, JSON.stringify(last), 'utf8');
        await fsp.rename(tmp, file);
      } catch (e) {
        try { await fsp.rm(tmp, { force: true }); } catch (e2) { /* ignore */ }
        throw e;
      }
    },
    /* 区分「没有日志」与「日志损坏」：前者是干净状态，后者必须报出来并保留原文件，
     * 不能悄悄当成空日志清掉。 */
    async read(): Promise<unknown[]> {
      let text: string;
      try { text = await fsp.readFile(file, 'utf8'); }
      catch (e) {
        if (e && typeof e === 'object' && (e as { code?: unknown }).code === 'ENOENT') return [];
        throw e;
      }
      let data: unknown;
      try { data = JSON.parse(text); }
      catch (e) {
        const err: CodedError = Object.assign(new Error('事务日志损坏，无法自动恢复未完成的重命名（日志已保留）：' + errText(e)), { code: 'FS_TX_JOURNAL_CORRUPT' });
        throw err;
      }
      if (!Array.isArray(data)) throw Object.assign(new Error('事务日志格式不正确（日志已保留）'), { code: 'FS_TX_JOURNAL_CORRUPT' });
      return data as unknown[];
    },
    async clear(): Promise<void> { await this.write([]); },
  };
  return journal;
}

export interface TxRecoverSummary {
  ok: boolean;
  restored: number;
  failed: Array<{ from: string; to: string; path: string; err: string; code?: string }>;
  remaining: unknown[];
}

export interface TxRenameIpcHandle {
  recoverPending(): Promise<TxRecoverSummary>;
  journalPath: string;
}

export function register(deps: RegisterDeps): TxRenameIpcHandle {
  const { handle, fsp, path, userDataDir } = deps;
  const journalPath = path.join(userDataDir(), 'rename-tx-journal.json');
  const journal = createJournal(journalPath, fsp, path);
  const makeTx = () => makeFsTx({
    fsp, path, isWin: process.platform === 'win32',
    nonce: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    journal: (records) => journal.write(records),
  });

  /* 启动恢复扫描与 IPC 手动恢复共用同一入口：日志为空是干净状态，幂等返回成功；
   * 只有全部还原（没有失败、也没有歧义留下的记录）才清空日志，否则保留现场供重试或人工处理。 */
  async function recoverPending(): Promise<TxRecoverSummary> {
    let pending: unknown[];
    try { pending = await journal.read(); }
    catch (err) {
      return {
        ok: false, restored: 0,
        failed: [{ from: '', to: '', path: journalPath, err: errText(err), code: errCode(err, 'FS_TX_JOURNAL_CORRUPT') }],
        remaining: [],
      };
    }
    if (!pending.length) return { ok: true, restored: 0, failed: [], remaining: [] };
    const res = await makeTx().recover(pending);
    const remaining = Array.isArray(res.remaining) ? res.remaining : [];
    if (!res.failed.length && !remaining.length) await journal.clear();
    return { ok: res.failed.length === 0 && remaining.length === 0, restored: res.restored, failed: res.failed, remaining };
  }

  handle(CHANNELS.FS.TX_RENAME, async (e, raw) => {
    if (raw == null) return recoverPending();
    const plan = normalizePlan(raw, deps);
    const tx = makeTx();
    const result = await tx.run(plan);
    if (result.validationErrors && result.validationErrors.length) {
      const e0 = Object.assign(new Error(result.validationErrors[0]), {
        code: 'FS_TX_INVALID', validationErrors: result.validationErrors,
      });
      throw e0;
    }
    if (result.ok) return result;
    /* 回滚成功时 fs-tx 已经把日志清空；有未解决项则保留日志，界面可再次调用恢复。 */
    return result;
  });

  return { recoverPending, journalPath };
}

function errCode(err: unknown, fallback: string): string {
  const c = err && typeof err === 'object' ? (err as { code?: unknown }).code : undefined;
  return typeof c === 'string' && c ? c : fallback;
}