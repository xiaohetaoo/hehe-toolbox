/* 批量重命名事务（可注入 fsp / path / 日志回调，便于真实文件与故障注入测试）。
 *
 * 语义：全有或全无。暂存（from→tmp）与提交（tmp→to）都**先写日志、再 rename**：
 *   pending    什么都没动
 *   staging    准备把 from 挪到 tmp（rename 可能发生，也可能没有）
 *   staged     文件在 tmp
 *   committing 准备把 tmp 挪到 to（rename 可能发生，也可能没有）
 *   committed  文件在 to
 * 计划允许交换（a→b, b→a）与链式（a→b, b→c），所以还原时不能按固定顺序直接 rename：
 * 目标 from 仍被另一个待还原项占着时，先把占用者挪回它自己已腾空的暂存名，再逐个还原。
 * 任何还原都绝不覆盖已存在的文件；无法安全还原的项保留在日志里交给人工处理。
 */

export type TxState = 'pending' | 'staging' | 'staged' | 'committing' | 'committed' | 'restored' | 'blocked';

export interface TxSnapshot {
  from: string;
  to: string;
  tmp: string;
  state: TxState;
}

export interface TxRecord extends TxSnapshot {
  seq: number;
}

export interface TxRunFailure {
  from: string;
  to: string;
  phase: string;
  err: string;
  code?: string;
}

export interface TxRestoreFailure {
  from: string;
  to: string;
  path: string;
  err: string;
  code?: string;
}

export interface TxRunResult {
  ok: boolean;
  renamed: number;
  validationErrors?: string[];
  failures: TxRunFailure[];
  rollbackFailures?: TxRestoreFailure[];
  unresolved?: TxSnapshot[];
}

export interface TxRecoverResult {
  restored: number;
  failed: TxRestoreFailure[];
  remaining: TxSnapshot[];
}

export interface TxPathOps {
  resolve(p: string): string;
  dirname(p: string): string;
  isAbsolute(p: string): boolean;
  extname(p: string): string;
  readonly sep: string;
}

export interface TxFsp {
  lstat(p: string): Promise<unknown>;
  rename(a: string, b: string): Promise<unknown>;
}

export interface FsTxDeps {
  fsp: TxFsp;
  path: TxPathOps;
  isWin?: boolean;
  prefix?: string;
  nonce?: string;
  journal?: (records: TxSnapshot[]) => Promise<unknown>;
}

interface CodedError extends Error { code?: string }
interface ExistingState { tmp: boolean; to: boolean; from: boolean }
interface RecoverCtx { entries: TxSnapshot[]; leftover: TxSnapshot[]; failed: TxRestoreFailure[] }
type StateHandler = (rec: TxSnapshot, ex: ExistingState, ctx: RecoverCtx) => Promise<void>;
interface RawRecord { from?: unknown; to?: unknown; tmp?: unknown; state?: unknown }

export const TX_TRANSITIONS: Record<TxState, readonly TxState[]> = {
  pending: ['staging'],
  staging: ['staged', 'pending'],
  staged: ['committing', 'restored', 'blocked'],
  committing: ['committed', 'staged'],
  committed: ['restored', 'staged'],
  restored: [],
  /* 上次回滚受阻（blocked）留下的暂存项/目标项，下次恢复时按磁盘实况归位到 staged 或 committed 重试。 */
  blocked: ['staged', 'committed'],
};

export function canTransitionTx(from: TxState, to: TxState): boolean {
  const allowed = TX_TRANSITIONS[from];
  return !!allowed && allowed.includes(to);
}

export function transitionTx(rec: TxSnapshot, to: TxState): TxSnapshot {
  if (!canTransitionTx(rec.state, to)) {
    console.warn('[fs-tx] 拒绝非法状态转移：' + rec.state + ' → ' + to);
    throw Object.assign(new Error('非法的事务状态转移：' + rec.state + ' → ' + to), { code: 'FS_TX_BAD_TRANSITION' });
  }
  rec.state = to;
  return rec;
}

export function validateShape(plan: unknown, path: TxPathOps, norm: (p: string) => string): string[] {
  const errors: string[] = [];
  if (!Array.isArray(plan) || !plan.length) return ['重命名计划为空'];
  if (plan.length > 1000) return ['一次最多处理 1000 个文件'];
  const seenFrom = new Set<string>(), seenTo = new Set<string>();
  for (const item of plan as unknown[]) checkItemShape(item, path, norm, seenFrom, seenTo, errors);
  return errors;
}

function checkItemShape(item: unknown, path: TxPathOps, norm: (p: string) => string, seenFrom: Set<string>, seenTo: Set<string>, errors: string[]): void {
  const it = item as RawRecord | null | undefined;
  if (!it || typeof it.from !== 'string' || typeof it.to !== 'string' || !it.from.trim() || !it.to.trim()) {
    errors.push('路径必须是非空字符串'); return;
  }
  const from = it.from, to = it.to;
  const rf = path.resolve(from), rt = path.resolve(to);
  if (!path.isAbsolute(from) || !path.isAbsolute(to)) errors.push('需要绝对路径：' + from);
  if (norm(path.dirname(rf)) !== norm(path.dirname(rt))) errors.push('只允许同目录内重命名：' + to);
  if (path.resolve(from) === path.resolve(to)) errors.push('源与目标相同：' + from);
  if (seenFrom.has(norm(rf))) errors.push('源路径重复：' + from);
  if (seenTo.has(norm(rt))) errors.push('目标路径重复：' + to);
  seenFrom.add(norm(rf)); seenTo.add(norm(rt));
}

function errText(e: unknown): string {
  const m = e && typeof e === 'object' ? (e as { message?: unknown }).message : undefined;
  return (m ? String(m) : '') || String(e);
}

function errCode(e: unknown, fallback: string): string {
  const c = e && typeof e === 'object' ? (e as { code?: unknown }).code : undefined;
  return typeof c === 'string' && c ? c : fallback;
}

export function makeFsTx(deps: FsTxDeps) {
  const d = deps || ({} as FsTxDeps);
  const fsp = d.fsp;
  const path = d.path;
  const isWin = d.isWin !== undefined ? !!d.isWin : process.platform === 'win32';
  const prefix = d.prefix || '.hehe-tx-';
  const nonce = d.nonce || String(Date.now());
  const journal: (records: TxSnapshot[]) => Promise<unknown> = typeof d.journal === 'function' ? d.journal : async () => {};
  const norm = (p: string): string => (isWin ? String(p).toLowerCase() : String(p));
  const snapshot = (records: TxSnapshot[]): TxSnapshot[] => records.map((r) => ({ from: r.from, to: r.to, tmp: r.tmp, state: r.state }));
  const fail = (message: string): CodedError => Object.assign(new Error(message), { code: 'FS_TX_INVALID' });

  async function pathExists(p: string): Promise<boolean> {
    try { await fsp.lstat(p); return true; }
    catch (e) {
      if (e && typeof e === 'object' && (e as { code?: unknown }).code === 'ENOENT') return false;
      throw e;
    }
  }

  /* 目标已存在时拒绝 rename：Node 在 Windows 上默认会静默覆盖同名文件。 */
  async function renameSafe(src: string, dst: string): Promise<void> {
    if (await pathExists(dst)) {
      throw Object.assign(new Error('目标已存在，为避免覆盖已拒绝：' + dst), { code: 'EEXIST' });
    }
    await fsp.rename(src, dst);
  }

  async function validate(plan: unknown): Promise<string[]> {
    const errors = validateShape(plan, path, norm);
    if (errors.length) return errors;
    const list = plan as Array<{ from: string; to: string }>;
    const sources = new Set(list.map((x) => norm(path.resolve(x.from))));
    for (const item of list) {
      const rf = path.resolve(item.from), rt = path.resolve(item.to);
      if (!(await pathExists(rf))) { errors.push('源文件不存在：' + item.from); continue; }
      if (!sources.has(norm(rt)) && await pathExists(rt)) errors.push('目标已存在且不在本次计划内：' + item.to);
    }
    return errors;
  }

  async function tempName(from: string, seq: number): Promise<string> {
    const dir = path.dirname(from);
    const cand = dir + (dir.endsWith(path.sep) ? '' : path.sep) + prefix + nonce + '-' + seq + path.extname(from);
    if (await pathExists(cand)) throw fail('临时名冲突：' + cand);
    return cand;
  }

  /* 把处于 committed 的记录还原到 from，直到没有可直接还原的项。
   * blocked 里的记录仍留在原处，不再重试。 */
  async function restoreCommitted(records: TxSnapshot[], blocked: Set<TxSnapshot>, restoreFailures: TxRestoreFailure[]): Promise<void> {
    for (;;) {
      const pending = records.filter((r) => r.state === 'committed' && !blocked.has(r));
      if (!pending.length) return;
      let progressed = false;
      for (const rec of pending) {
        let occupied = false;
        try { occupied = await pathExists(rec.from); } catch (e) { occupied = true; }
        if (occupied) continue;
        try { await fsp.rename(rec.to, rec.from); transitionTx(rec, 'restored'); }
        catch (e) { blocked.add(rec); restoreFailures.push({ from: rec.from, to: rec.to, path: rec.to, err: errText(e), code: errCode(e, 'FS_TX_RESTORE_FAILED') }); }
        progressed = true;
      }
      if (progressed) continue;
      /* 剩余 committed 项的目标互相占着：成环。把其中一项挪回它自己的暂存名
       * （提交时已腾空），环就断开，下一轮其余项即可还原。 */
      const parkOk = await parkOneCommitted(pending, blocked, restoreFailures);
      if (!parkOk) {
        for (const rec of pending) {
          blocked.add(rec);
          restoreFailures.push({ from: rec.from, to: rec.to, path: rec.to, err: '没有可用的暂存名，无法自动还原', code: 'FS_TX_NO_TMP' });
        }
        return;
      }
    }
  }

  async function parkOneCommitted(pending: TxSnapshot[], blocked: Set<TxSnapshot>, restoreFailures: TxRestoreFailure[]): Promise<boolean> {
    for (const rec of pending) {
      if (!rec.tmp || norm(rec.tmp) === norm(rec.to)) continue;
      let tmpOccupied = true;
      try { tmpOccupied = await pathExists(rec.tmp); } catch (e) { tmpOccupied = true; }
      if (tmpOccupied) continue;
      try { await fsp.rename(rec.to, rec.tmp); transitionTx(rec, 'staged'); }
      catch (e) {
        blocked.add(rec);
        restoreFailures.push({ from: rec.from, to: rec.to, path: rec.to, err: '无法暂存待还原文件：' + errText(e), code: errCode(e, 'FS_TX_RESTORE_FAILED') });
        return true;
      }
      return true;
    }
    return false;
  }

  /* 还原 staged 记录（文件在 tmp）。
   * 走到这里的记录：本次事务刚暂存的项、从 committed 挪回 tmp 的交换/环成员、恢复日志里的项。
   * from 被占用时一律不覆盖，但占用者若是另一个「文件还在 tmp」的待还原项（交换/环），
   * 就跳过它，等对方先还原腾出路径后再回来。这里每轮只还原「from 空闲」或「from 是本批
   * 已还原项」的记录，直到没有进展；剩下的是外部占用或死锁，记为失败并保留 tmp 与日志。 */
  async function restoreStaged(records: TxSnapshot[], restoreFailures: TxRestoreFailure[]): Promise<void> {
    const pending = records.filter((r) => r.state === 'staged');
    for (;;) {
      let progressed = false;
      for (const rec of pending) {
        if (rec.state !== 'staged') continue;
        try {
          if (!rec.tmp) throw new Error('缺少暂存路径');
          if (norm(rec.tmp) !== norm(rec.from) && await pathExists(rec.from)) continue;  // 稍后重试
          await fsp.rename(rec.tmp, rec.from);
          transitionTx(rec, 'restored');
          progressed = true;
        } catch (e) {
          transitionTx(rec, 'blocked');
          restoreFailures.push({ from: rec.from, to: rec.to, path: rec.tmp, err: errText(e), code: errCode(e, 'FS_TX_RESTORE_FAILED') });
          progressed = true;
        }
      }
      if (progressed) continue;
      for (const rec of pending) {
        if (rec.state !== 'staged') continue;
        transitionTx(rec, 'blocked');
        restoreFailures.push({ from: rec.from, to: rec.to, path: rec.tmp, err: '原路径被其它文件占用，无法自动还原', code: 'FS_TX_CONFLICT' });
      }
      return;
    }
  }

  /* 回滚内存中的本次事务。先把预写状态归位到文件真实所在位置。
   * 注意：restoreStaged 失败会把记录置为 'blocked'，这些记录**仍然是未解决项**，
   * 必须包含在 unresolved 里写回日志；漏掉它们会让日志被清成 []，
   * 文件却留在 .hehe-tx-* 临时名下，重启后无法找回原名（实测复现）。 */
  async function rollback(records: TxRecord[]): Promise<{ restoreFailures: TxRestoreFailure[]; unresolved: TxRecord[] }> {
    for (const rec of records) {
      if (rec.state === 'staging') { transitionTx(rec, 'pending'); rec.tmp = ''; }
      else if (rec.state === 'committing') transitionTx(rec, 'staged');
    }
    const restoreFailures: TxRestoreFailure[] = [];
    await restoreCommitted(records, new Set<TxSnapshot>(), restoreFailures);
    await restoreStaged(records, restoreFailures);
    return {
      restoreFailures,
      unresolved: records.filter((r) => r.state === 'staged' || r.state === 'committed' || r.state === 'blocked'),
    };
  }

  async function abort(records: TxRecord[], failedRec: TxRecord | undefined, phase: string, err: unknown): Promise<TxRunResult> {
    const { restoreFailures, unresolved } = await rollback(records);
    let journalErr: unknown = null;
    try { await journal(snapshot(unresolved)); } catch (e) { journalErr = e; }
    const failures: TxRunFailure[] = [{ from: failedRec ? failedRec.from : '', to: failedRec ? failedRec.to : '', phase, err: errText(err), code: errCode(err, phase === 'stage' ? 'FS_TX_STAGE_FAILED' : 'FS_TX_COMMIT_FAILED') }];
    if (journalErr) {
      /* 回滚未解决项没能写进日志：必须显式告知调用方现场可能只剩临时名，不能静默当作已持久化。 */
      failures.push({ from: '', to: '', phase, err: '回滚未解决项写入事务日志失败，请勿删除 .hehe-tx- 临时文件并检查磁盘：' + errText(journalErr), code: 'FS_TX_JOURNAL_WRITE' });
    }
    return {
      ok: false, renamed: 0,
      failures,
      rollbackFailures: restoreFailures, unresolved: snapshot(unresolved),
    };
  }

  async function run(plan: unknown): Promise<TxRunResult> {
    const invalid = await validate(plan);
    if (invalid.length) return { ok: false, renamed: 0, validationErrors: invalid, failures: [] };
    const list = plan as Array<{ from: string; to: string }>;
    const records: TxRecord[] = list.map((x, i) => ({
      from: path.resolve(x.from), to: path.resolve(x.to), tmp: '', state: 'pending', seq: i + 1,
    }));
    try { await journal(snapshot(records)); }
    catch (e) {
      return { ok: false, renamed: 0, failures: [{ from: '', to: '', phase: 'stage', err: '无法写入事务日志，未执行任何重命名：' + errText(e), code: errCode(e, 'FS_TX_JOURNAL_WRITE') }], rollbackFailures: [], unresolved: [] };
    }
    for (const rec of records) {
      try {
        rec.tmp = await tempName(rec.from, rec.seq);
        transitionTx(rec, 'staging');
        await journal(snapshot(records));          // 预写：崩溃后据此判断 from 是否已挪走
        await renameSafe(rec.from, rec.tmp);
        transitionTx(rec, 'staged');
      } catch (e) { return abort(records, rec, 'stage', e); }
    }
    for (const rec of records) {
      try {
        transitionTx(rec, 'committing');
        await journal(snapshot(records));          // 预写：崩溃后据此判断 tmp 是否已变成 to
        await renameSafe(rec.tmp, rec.to);
        transitionTx(rec, 'committed');
      } catch (e) { return abort(records, rec, 'commit', e); }
    }
    try { await journal([]); }
    catch (e) { return abort(records, records[records.length - 1], 'commit', new Error('重命名已全部完成但无法清空事务日志，已还原本次操作：' + errText(e))); }
    return { ok: true, renamed: records.length, failures: [] };
  }

  function conflict(rec: TxSnapshot, ctx: RecoverCtx, err: string, filePath?: string): void {
    ctx.failed.push({ from: rec.from, to: rec.to, path: filePath || rec.tmp || rec.to, err, code: 'FS_TX_CONFLICT' });
    ctx.leftover.push(rec);
  }

  /* 恢复日志里各状态的判定（每个状态一个小函数，语义见 classify 上方注释）。 */
  async function classifyStaging(rec: TxSnapshot, ex: ExistingState, ctx: RecoverCtx): Promise<void> {
    if (ex.tmp) ctx.entries.push({ ...rec, state: 'staged' });
  }
  async function classifyStaged(rec: TxSnapshot, ex: ExistingState, ctx: RecoverCtx): Promise<void> {
    if (!ex.tmp) {
      /* 仅当 tmp 不在、from 也空着、而 to 存在时，才是「旧版崩溃在提交后落盘前」的已提交窗口。
       * 若 from 已存在（文件已还原回去）而 to 又有文件，to 极可能是外部新文件，绝不能认领去挪动。 */
      if (ex.to && !ex.from) ctx.entries.push({ ...rec, state: 'committed' });
      return;
    }
    /* 原路径 from 又被外部程序占用（例如恢复前别的程序在原名下新建了文件）：
     * 即使 tmp 还在也不能直接 rename 回去覆盖；记为冲突并保留 tmp 与日志。 */
    if (norm(rec.tmp) !== norm(rec.from) && ex.from) { conflict(rec, ctx, '原路径已被其它文件占用，无法自动还原'); return; }
    ctx.entries.push(rec);
  }
  async function classifyCommitting(rec: TxSnapshot, ex: ExistingState, ctx: RecoverCtx): Promise<void> {
    if (ex.tmp) { ctx.entries.push({ ...rec, state: 'staged' }); return; }
    if (ex.to) { ctx.entries.push({ ...rec, state: 'committed' }); return; }
  }
  async function classifyCommitted(rec: TxSnapshot, ex: ExistingState, ctx: RecoverCtx): Promise<void> {
    if (!ex.tmp && !ex.to && ex.from) return;   // 已还原或 rename 未发生
    if (ex.tmp && ex.to) {
      /* 已提交记录却仍留着 tmp（异常现场）：from 为空时先还原确定已提交的 to→from，
       * 绝不只报歧义而让原路径缺失；tmp 原样保留。 */
      if (!ex.from) { ctx.entries.push({ ...rec, state: 'committed' }); return; }
      conflict(rec, ctx, '临时文件与目标文件同时存在'); return;
    }
    if (ex.to) { ctx.entries.push({ ...rec, state: 'committed' }); return; }
    if (ex.tmp) conflict(rec, ctx, '已提交记录指向的文件不在目标位置');
  }
  /* 上次回滚受阻（blocked）的记录：按当前磁盘实况归位。
   * 与正常 staged/committed 不同，blocked 本身不代表文件确切位置，先看 tmp 再看 to，最后看 from。 */
  async function classifyBlocked(rec: TxSnapshot, ex: ExistingState, ctx: RecoverCtx): Promise<void> {
    if (ex.tmp) {
      if (norm(rec.tmp) !== norm(rec.from) && ex.from) { conflict(rec, ctx, '原路径已被其它文件占用，无法自动还原'); return; }
      ctx.entries.push({ ...rec, state: 'staged' });
      return;
    }
    if (ex.to) {
      if (norm(rec.to) !== norm(rec.from) && ex.from) { conflict(rec, ctx, '原路径已被其它文件占用，无法自动还原'); return; }
      ctx.entries.push({ ...rec, state: 'committed' });
      return;
    }
    if (!ex.from) { conflict(rec, ctx, '暂存文件与目标文件均不存在，无法自动定位数据', rec.tmp || rec.to); }
  }
  const STATE_HANDLERS: Record<string, StateHandler> = { staging: classifyStaging, staged: classifyStaged, committing: classifyCommitting, committed: classifyCommitted, blocked: classifyBlocked };

  /* 按日志恢复。只信任能由「日志状态 + 磁盘实况」共同证明的位置：
   *   · pending 从未移动过文件，一律跳过（旧实现把它误当已提交，会覆盖别人的源文件）；
   *   · staging 时 tmp 在才算已暂存；committing 时 tmp 在说明 tmp→to 尚未发生；
   *   · 旧日志里 staged 但 tmp 不在、to 在（升级前的崩溃窗口）按已提交处理；
   *   · tmp 与 to 同时存在、或未知状态不猜测，记入 failed 并保留在 remaining 供人工处理。 */
  async function classify(raw: unknown, ctx: RecoverCtx): Promise<void> {
    if (!raw || typeof raw !== 'object') return;
    const r = raw as RawRecord;
    if (!r.from || r.state === 'restored' || r.state === 'pending') return;
    const rec: TxSnapshot = { from: String(r.from), to: r.to ? String(r.to) : '', tmp: r.tmp ? String(r.tmp) : '', state: String(r.state) as TxState };
    const handler = STATE_HANDLERS[rec.state];
    if (!handler) { conflict(rec, ctx, '未知的事务状态：' + rec.state, rec.tmp || rec.to); return; }
    const ex: ExistingState = {
      tmp: rec.tmp ? await pathExists(rec.tmp) : false,
      to: rec.to ? await pathExists(rec.to) : false,
      from: await pathExists(rec.from),
    };
    await handler(rec, ex, ctx);
  }

  function recordClassifyFailure(raw: unknown, e: unknown, ctx: RecoverCtx): void {
    const r = (raw && typeof raw === 'object' ? raw : null) as RawRecord | null;
    ctx.failed.push({ from: (r && r.from) as string, to: (r && r.to) as string, path: (r && r.tmp) as string, err: errText(e), code: errCode(e, 'FS_TX_RECOVER_FAILED') });
    ctx.leftover.push({ from: (r && r.from) as string, to: (r && r.to) as string, tmp: (r && r.tmp) as string, state: (r && r.state) as TxState });
  }

  async function recover(rawRecords: unknown): Promise<TxRecoverResult> {
    if (!Array.isArray(rawRecords)) return { restored: 0, failed: [], remaining: [] };
    const ctx: RecoverCtx = { entries: [], leftover: [], failed: [] };
    for (const raw of rawRecords as unknown[]) {
      try { await classify(raw, ctx); }
      catch (e) { recordClassifyFailure(raw, e, ctx); }
    }
    const { entries, leftover, failed } = ctx;
    const restoreFailures: TxRestoreFailure[] = [];
    await restoreCommitted(entries, new Set<TxSnapshot>(), restoreFailures);
    await restoreStaged(entries, restoreFailures);
    for (const f of restoreFailures) failed.push(f);
    let restored = 0;
    const remaining = leftover.slice();
    for (const rec of entries) {
      if (rec.state === 'restored') restored++;
      else remaining.push({ from: rec.from, to: rec.to, tmp: rec.tmp, state: rec.state });
    }
    return { restored, failed, remaining };
  }

  return { validate, run, recover };
}