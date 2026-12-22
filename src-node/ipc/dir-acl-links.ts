/* 设计说明与历史注记见 docs/dev-notes/ipc-dir-acl-links.md */

type Rec = Record<string, unknown>;
type Group = Record<string, string>;
interface ChannelsLike { ACL_LINKS: Group; DIR_MOVE: Group }
interface DirentLike { name: string; isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean }
interface Locker { pid: number; name?: string; type?: string; procName?: string; path?: string; mem?: number }
interface LockerQueryResult { paths: string[]; missing: string[]; lockers: Locker[]; [k: string]: unknown }
interface LinksLike {
  linkStat(p: string): { isLink: boolean };
  dirSize(p: string): Promise<{ truncated: boolean; bytes: number }>;
  isVolumeRootOnly(p: string): boolean;
  removeLinkOnly(p: string): Promise<{ target?: string; method?: string }>;
  classifyLink(p: string, info: { target?: string; [k: string]: unknown }): { kind: string; reason?: string; target?: string; notLink?: boolean; crossVolume?: boolean };
  LINK_KINDS: Record<string, { label: string; [k: string]: unknown }>;
}
interface DirMoveLike {
  validateMove(o: Rec): { ok: boolean; reason: string; [k: string]: unknown };
  movePlan(src: string, dst: string): unknown;
}
interface AclSummary { entries?: unknown[]; hasFull?: boolean; hasDeny?: boolean; [k: string]: unknown }
interface AclRepairLike {
  parseIcacls(raw: string, me: string | undefined, opts: { path: string }): AclSummary;
  principalEq(a: string, b: string): boolean;
  diagnose(o: Rec): Rec;
  buildRepairCommands(o: { path: string; isDir: boolean; recursive: boolean; user: string }): { steps: Array<{ tool: string; args: string[] }> };
}
interface PathGuardLike {
  isDriveRelativePath(p: string): boolean;
  isProtectedForModify(p: string): { protected: boolean; reason?: string; kind?: string };
}
interface TempNamesLike { dirmoveBak(p: string): string }
interface UnlockSafetyLike {
  partitionLockers(list: Array<Locker | undefined>, o: { selfPid: number; parentChain: number[] }): { killable: Locker[]; blocked: unknown[] };
  unlockSummary(o: { killed: unknown[]; failed: unknown[]; blocked: unknown[]; stillLocked: boolean; recheckFailed: boolean }): unknown;
}
interface CollectLinksResult { links: string[]; scanned: number; truncated: boolean; bytes: number }
type CollectLinksFn = (root: string, opts?: Rec) => Promise<CollectLinksResult>;
interface DirAclDeps {
  handle: (channel: string, listener: (...args: never[]) => unknown) => void;
  ps: (cmd: string, timeout?: number) => Promise<{ stdout?: string; stderr?: string; code?: number | null }>;
  runCmd: (cmd: string, args: string[], opts?: { timeout?: number; allowNonZero?: boolean }) => Promise<{ code?: number | null; stdout?: string; stderr?: string }>;
  pathExists: (p: string) => Promise<boolean>;
  shortErr: (e: unknown) => string;
  PS_PATH_BATCH: number;
  send: (channel: string, data?: unknown) => void;
  killProc?: (pid: number) => Promise<boolean>;
}
interface DirAclCtx { nextJobSeq(): number }
interface CopyStats { files: number; dirs: number; skippedFiles: number; skippedDirs: number; disappeared: string[]; links: string[]; skippedDisappeared?: number }
interface CreatedState { count: number; failed: Array<{ link: string; error: string }>; fileLinks: number; innerRewritten: number; srcReadableLinks: string[] }
interface VerifyState { files: number; bytes: number; toHash: Array<{ sp: string; dp: string }> }
interface AclFacts { owner: string | null; ownerIsMe: boolean | null; acl: AclSummary | null; aclRaw: string | null; me: string | null }
interface LinkItem { path: string; kind: string; reason?: string; target: string | null; linkType: string | null; notLink: boolean; crossVolume: boolean }

const path = require('path') as typeof import('path');
const fs = require('fs') as typeof import('fs');
const crypto = require('crypto') as typeof import('crypto');
const fsp = fs.promises;

const links = require('../lib/links') as LinksLike;
const dirMove = require('../lib/dir-move') as DirMoveLike;
const aclRepair = require('../lib/acl-repair') as AclRepairLike;
const pathGuard = require('../lib/path-guard') as PathGuardLike;
const rmLockers = require('../lib/rm-lockers') as { FILES_CS: string };
const tempNames = require('../lib/temp-names') as TempNamesLike;
const dirMoveCh = require('../lib/channels').CHANNELS as ChannelsLike;

/**
 * 注册这两个域的 IPC handler。
 * @param {object} ctx 闭包状态，见 ipc/ctx.js
 * @param {object} deps main.js 提供的通用助手与常量
 * @param {(ch:string, fn:Function)=>void} deps.handle 统一 IPC 包装（含高危门禁与结构化错误）
 * @param {Function} deps.send 向发起调用的窗口推送（ALS 三档路由版；不能用 ctx.send）
 * @param {Function} deps.ps PowerShell 执行
 * @param {Function} deps.runCmd 通用命令执行
 * @param {Function} deps.pathExists 异步存在性判断
 * @param {Function} deps.shortErr 错误信息缩短
 * @param {number} deps.PS_PATH_BATCH 路径批量分块大小
 * @param {(pid:number)=>Promise<boolean>} [deps.killProc] 结束进程（由 main.js 注入，
 *   与 PROC.KILL 共用同一份安全判据）。「文件占用解锁」用它；
 *   测试可以不给，此时解锁通道会明确报「能力未注入」。
 */
export = function register(ctx: DirAclCtx, deps: DirAclDeps) {
  const { handle, ps, runCmd, pathExists, shortErr, PS_PATH_BATCH, send, killProc } = deps;
  const unlockSafety = require('../lib/unlock-safety') as UnlockSafetyLike;
  function nextJobId(prefix: string): string { return prefix + ctx.nextJobSeq(); }

let dirMoveBusy = false;

let _isAdminCache: boolean | null = null;
function lockerQ(s: unknown): string { return "'" + String(s).replace(/'/g, "''") + "'"; }
function parseLockerOut(out: string): { rows: Locker[]; err: string | null } {
  if (/^ERR\t/m.test(out)) { const parts = out.trim().split('\t'); return { rows: [], err: '错误码 ' + parts[2] }; }
  const rows: Locker[] = [];
  for (const line of out.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const p = line.split('\t'); const pid = parseInt(p[0], 10);
    if (!Number.isFinite(pid) || pid <= 0) continue;
    rows.push({ pid, name: p[1] || '', type: p[2] || 'app' });
  }
  return { rows, err: null };
}
async function queryLockerRows(list: string[], addType: string): Promise<{ rows: Locker[]; errors: string[] }> {
  const rows: Locker[] = []; const blockErrors: string[] = [];
  for (let i = 0; i < list.length; i += PS_PATH_BATCH) {
    const chunk = list.slice(i, i + PS_PATH_BATCH); const arr = chunk.map(lockerQ).join(','); let r: { stdout?: string };
    try { r = await ps(`${addType}[HeheFiles.Util]::Lockers(@(${arr}))`, 45000); } catch (err) { blockErrors.push(shortErr(err)); continue; }
    const parsed = parseLockerOut(String(r.stdout || ''));
    if (parsed.err) { blockErrors.push(parsed.err); continue; }
    for (const row of parsed.rows) rows.push(row);
  }
  return { rows, errors: blockErrors };
}
function applyLockerProcessInfo(stdout: string, rows: Locker[]): void {
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const seg = line.split('\t'); const pid = parseInt(seg[0], 10);
    if (!Number.isFinite(pid)) continue;
    const row = rows.find((r) => r.pid === pid);
    if (!row) continue;
    if (seg[1]) row.procName = seg[1];
    if (seg[2]) row.path = seg[2];
    if (seg[3]) row.mem = parseInt(seg[3], 10) || 0;
  }
}
async function rmQueryLockers(paths: string[] | string): Promise<LockerQueryResult> {
  const list = (Array.isArray(paths) ? paths : [paths]).filter((p) => typeof p === 'string' && p.trim());
  if (!list.length) throw new Error('没有要查询的路径');
  const missing: string[] = [];
  for (const p of list) { if (!(await pathExists(p))) missing.push(p); }
  if (missing.length === list.length) throw new Error('路径不存在：' + missing.join('、'));
  const addType = `Add-Type -TypeDefinition @'\n${rmLockers.FILES_CS}\n'@\n`;
  const queried = await queryLockerRows(list, addType);
  const rows = queried.rows; const blockErrors = queried.errors;
  if (blockErrors.length && blockErrors.length === Math.ceil(list.length / PS_PATH_BATCH) && !rows.length) {
    throw new Error('Restart Manager 查询失败（' + blockErrors.slice(0, 2).join('；') + '）');
  }
  const needPath = rows.filter((r) => r.type !== 'service');
  if (needPath.length) {
    const ids = needPath.map((r) => r.pid).join(',');
    try {
      const r2 = await ps(`foreach($id in @(${ids})){` + `$p=Get-Process -Id $id -ErrorAction SilentlyContinue;` +
        `if($p){ $path=''; try{$path=$p.Path}catch{}; ` + `@($p.Id, $p.ProcessName, $path, [int]$p.WorkingSet64) -join "\`t" } }`, Math.max(8000, needPath.length * 400));
      applyLockerProcessInfo(String(r2.stdout || ''), rows);
    } catch (err) { /* 整批取不到不影响主结果：pid 与名字已经有 */ }
  }
  const seen = new Set<string>(); const uniq: Locker[] = [];
  for (const item of rows) { const k = item.pid + '|' + item.type; if (seen.has(k)) continue; seen.add(k); uniq.push(item); }
  return { paths: list, missing, lockers: uniq };
}

const collectLinks = (require('../lib/collect-links') as (o: { fsp: typeof import('fs').promises; path: typeof import('path') }) => CollectLinksFn)({ fsp, path });

function relKey(root: string, full: string): string {
  const r = path.resolve(root);
  const f = path.resolve(full);
  return path.relative(r, f).split(path.sep).join('/');
}

function buildLinkKeySet(root: string, linkList: string[]): Set<string> {
  const set = new Set<string>();
  for (const l of linkList) set.add(relKey(root, l).toLowerCase());
  return set;
}

async function copyTreeExcludingLinks(srcAbs: string, dstAbs: string, linkList: string[]): Promise<CopyStats> {
  const skip = buildLinkKeySet(srcAbs, linkList);
  const stats: CopyStats = { files: 0, dirs: 0, skippedFiles: 0, skippedDirs: 0, disappeared: [], links: [] };
  const noteGone = (rel: string, kind: string): void => {
    if (kind === 'dir') stats.skippedDirs++;
    else stats.skippedFiles++;
    if (stats.disappeared.length < 20) stats.disappeared.push(rel);
  };
  /** 兼容汇总：两个计数之和（调用方与界面按这个判断「要不要提示」）。 */
  const totalGone = () => stats.skippedFiles + stats.skippedDirs;

  async function cleanGoneDir(dstDir: string, entName: string): Promise<void> {
    const dstDirGone = path.join(dstDir, entName);
    try { const left = await fsp.readdir(dstDirGone); if (left.length === 0) await fsp.rm(dstDirGone, { force: true }); } catch (e2) { /* 已经不在/没权限：不影响搬运，忽略即可 */ }
  }
  async function copyOneFile(srcChild: string, dstChild: string, childRel: string): Promise<void> {
    try { await fsp.copyFile(srcChild, dstChild); stats.files++; } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (err && code === 'ENOENT') {
        noteGone(childRel, 'file');
        /* 目标侧可能有这次 copy 留下的半成品，清掉以免校验阶段对不上 */
        try { await fsp.unlink(dstChild); } catch (e) {}
      } else if (err && (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES')) {
        const why = code === 'EBUSY' ? '文件正被其它程序占用' : (code === 'EACCES' ? '没有读取权限' : '没有权限或被安全软件拦截');
        const e2 = new Error('复制失败（' + childRel + '）：' + why + '。请关闭占用它的程序（或检查权限）后重试；本次搬家已回滚，源目录未受影响。');
        (e2 as unknown as { cause?: unknown }).cause = err; throw e2;
      } else throw err;
    }
  }
  async function copyOneDir(dstDir: string, ent: DirentLike, childRel: string): Promise<void> {
    try { await walk(childRel); stats.dirs++; } catch (err) {
      const msg = String((err && (err as { message?: string }).message) || '');
      if (err && ((err as { code?: string }).code === 'ENOENT' || /ENOENT/.test(msg))) { noteGone(childRel, 'dir'); await cleanGoneDir(dstDir, ent.name); }
      else throw err;
    }
  }
  async function walk(relPosix: string): Promise<void> {
    const srcDir = relPosix ? path.join(srcAbs, ...relPosix.split('/')) : srcAbs;
    const dstDir = relPosix ? path.join(dstAbs, ...relPosix.split('/')) : dstAbs;
    await fsp.mkdir(dstDir, { recursive: true });
    let ents: DirentLike[];
    try { ents = await fsp.readdir(srcDir, { withFileTypes: true }); } catch (err) { throw new Error('读取目录失败（' + srcDir + '）：' + (err as { message?: string }).message); }
    for (const ent of ents) {
      const childRel = relPosix ? relPosix + '/' + ent.name : ent.name;
      const srcChild = path.join(srcDir, ent.name); const dstChild = path.join(dstDir, ent.name);
      if (skip.has(childRel.toLowerCase())) continue;  // 链接：跳过，稍后重建
      if (ent.isSymbolicLink()) { stats.links.push(srcChild); continue; }  // 兜底：任何漏网的链接
      if (ent.isDirectory()) await copyOneDir(dstDir, ent, childRel);
      else if (ent.isFile()) await copyOneFile(srcChild, dstChild, childRel);
      /* 其它类型（设备/管道等）在普通目录里不常见，跳过即可 */
    }
  }

  await walk('');
  return Object.assign({}, stats, { skippedDisappeared: totalGone() });
}

async function restoreLinksIntoTarget(srcAbs: string, dstAbs: string, linkList: string[], natures: Map<string, string> | null | undefined): Promise<{ created: number; failed: Array<{ link: string; error: string }>; fileLinks: number; innerRewritten: number; srcReadableLinks: string[] }> {
  function clearExistingLinkChild(dstChild: string): void {
    try {
      const st = fs.lstatSync(dstChild);
      if (st.isDirectory() && !st.isSymbolicLink()) fs.rmSync(dstChild, { recursive: true, force: true });
      else fs.unlinkSync(dstChild);
    } catch (e) {
      throw new Error('目标侧已有同名项且无法清除（' + dstChild + '）：' + ((e && (e as { message?: unknown }).message) || e));
    }
  }

  async function rebuildOneLink(l: string, rel: string, srcRoot: string, dstRoot: string, nat: Map<string, string>, created: CreatedState): Promise<void> {
    let absTarget = linkTargetAbs(l);
    if (isInsideTree(absTarget, srcRoot)) {
      const srcNorm = normalizeForComparePath(srcRoot);
      const tgtNorm = normalizeForComparePath(absTarget);
      absTarget = path.join(dstRoot, path.relative(srcNorm, tgtNorm));
      created.innerRewritten++;
    }
    const dstChild = path.join(dstRoot, ...rel.split('/'));
    await fsp.mkdir(path.dirname(dstChild), { recursive: true });
    if (await pathExists(dstChild)) clearExistingLinkChild(dstChild);
    const isLive = (p: string) => { try { fs.statSync(p); return true; } catch (e) { return false; } };
    const srcReadable = isLive(l);
    if (srcReadable) created.srcReadableLinks.push(l);
    const kind = nat.get(l.toLowerCase()) || linkNature(l);
    if (kind === 'dir') await fsp.symlink(absTarget, dstChild, 'junction');
    else if (kind === 'file') { await fsp.symlink(absTarget, dstChild); created.fileLinks++; }
    else throw new Error('无法判断这个链接指向目录还是文件，拒绝重建（避免造出打不开的链接）');
    if (srcReadable && !isLive(dstChild)) {
      throw new Error('重建后的链接打不开（源侧是可读的）：' + dstChild);
    }
    created.count++;
  }


  const nat = natures || new Map<string, string>();
  const created: CreatedState = { count: 0, failed: [], fileLinks: 0, innerRewritten: 0, srcReadableLinks: [] };
  for (const l of linkList) {
    const rel = relKey(srcAbs, l);
    try {
      await rebuildOneLink(l, rel, srcAbs, dstAbs, nat, created);
    } catch (err) {
      created.failed.push({ link: l, error: (err as { message?: string }).message as string });
    }
  }
  return {
    created: created.count, failed: created.failed, fileLinks: created.fileLinks,
    innerRewritten: created.innerRewritten, srcReadableLinks: created.srcReadableLinks,
  };
}

function linkTargetAbs(linkPath: string): string {
  const raw = String(fs.readlinkSync(linkPath));
  return path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(path.dirname(linkPath), raw);
}

function normalizeForComparePath(p: unknown): string {
  let abs: string;
  try { abs = path.resolve(String(p || '')); } catch (e) { return String(p || ''); }
  try {
    return fs.realpathSync.native(abs);
  } catch (e) {
    try {
      const dir = path.dirname(abs);
      const base = path.basename(abs);
      return path.join(fs.realpathSync.native(dir), base);
    } catch (e2) { return abs; }
  }
}

function isInsideTree(absPath: string, rootAbs: string): boolean {
  const rel = path.relative(normalizeForComparePath(rootAbs), normalizeForComparePath(absPath));
  if (!rel) return true; // 自身；子目录 `..backup` 也以 `..` 开头，但它仍在源目录内
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

async function collectLockProbe(dir: string): Promise<{ files: string[]; error: string | null }> {
  let ents: DirentLike[];
  try { ents = await fsp.readdir(dir, { withFileTypes: true }); }
  catch (err) { return { files: [], error: '读取目录失败：' + (err as { message?: string }).message }; }
  const files: string[] = [];
  for (const ent of ents) {
    if (files.length >= 64) break;   // 只看前 64 个普通文件，够覆盖常见情形
    if (!ent.isFile()) continue;     // 目录/链接一律不注册（会让整批失败）
    files.push(path.join(dir, ent.name));
  }
  return { files, error: null };
}

function linkNature(p: string): string {
  try {
    const st = fs.statSync(p);
    return st.isDirectory() ? 'dir' : 'file';
  } catch (err) { return 'unknown'; }
}

async function linkNatures(list: string[]): Promise<{ natures: Map<string, string>; error: string | null }> {
  const out = new Map<string, string>();
  const unknown: string[] = [];
  for (const l of list) {
    const n = linkNature(l);
    if (n === 'unknown') unknown.push(l);
    else out.set(l.toLowerCase(), n);
  }
  if (!unknown.length) return { natures: out, error: null };

  const errors: string[] = [];
  for (let i = 0; i < unknown.length; i += PS_PATH_BATCH) {
    const chunk = unknown.slice(i, i + PS_PATH_BATCH);
    try {
      const q = (x: unknown): string => "'" + String(x).replace(/'/g, "''") + "'";
      const arr = chunk.map(q).join(',');
      const r = await ps(
        `Get-Item -LiteralPath @(${arr}) -Force -ErrorAction SilentlyContinue | ` +
        `ForEach-Object { @($_.FullName, ('' + $_.Attributes)) -join [char]9 }; exit 0`,
        Math.max(15000, chunk.length * 300));
      for (const line of String(r.stdout || '').split(/\r?\n/)) {
        if (!line.trim()) continue;
        const seg = line.split('\t');
        if (seg.length < 2) continue;
        const attrs = seg.slice(1).join('\t').trim();
        if (!attrs) continue;
        out.set(seg[0].trim().toLowerCase(), /Directory/i.test(attrs) ? 'dir' : 'file');
      }
    } catch (err) {
      errors.push(shortErr(err));
    }
  }
  return {
    natures: out,
    /* 部分批次失败时也带上：调用方要能说清「这不代表没有文件链接」 */
    error: errors.length ? (errors.length + ' 批链接性质查询失败：' + errors.slice(0, 2).join('；')) : null,
  };
}

function requireMovePaths(src: unknown, dst: unknown): { srcRaw: string; dstRaw: string } {
  if (typeof src !== 'string' || typeof dst !== 'string' || !src.trim() || !dst.trim()) {
    throw new Error('源目录和目标目录都必须是非空路径');
  }
  if (pathGuard.isDriveRelativePath(src) || pathGuard.isDriveRelativePath(dst)) {
    throw new Error('盘符相对路径有歧义（如 D:foo 指 D 盘当前目录），请写成 D:\\... 这样的完整路径');
  }
  return { srcRaw: src.trim(), dstRaw: dst.trim() };
}

function getFreeBytes(dstAbs: string): number | null {
  let freeBytes: number | null = null;
  try {
    if (typeof fs.statfsSync === 'function') { const sf = fs.statfsSync(path.parse(dstAbs).root || dstAbs); freeBytes = sf.bavail * sf.bsize; }
  } catch (err) {}
  return freeBytes;
}
async function probeLockedPaths(root: string, given?: { files: string[]; error: string | null }): Promise<{ lockedPaths: string[]; lockCheckError: string | null; probeError: string | null }> {
  const probe = given || await collectLockProbe(root);
  if (probe.error) return { lockedPaths: [], lockCheckError: null, probeError: probe.error };
  if (!probe.files.length) return { lockedPaths: [], lockCheckError: null, probeError: null };
  try {
    const lr = await rmQueryLockers(probe.files); const lockedPaths: string[] = [];
    if (lr && lr.lockers && lr.lockers.length) { for (const x of lr.lockers) lockedPaths.push((x.pid || 0) + ':' + (x.name || x.procName || '')); }
    return { lockedPaths, lockCheckError: null, probeError: null };
  } catch (err) { return { lockedPaths: [], lockCheckError: (err as { message?: string }).message as string, probeError: null }; }
}

async function dirMoveRun(opts: Rec | null | undefined): Promise<Rec> {
  const { src, dst, jobId: clientJob } = opts || {};
  const { srcRaw, dstRaw } = requireMovePaths(src, dst);
  const id = (clientJob as string) || nextJobId('dirmv');
  const srcAbs = path.resolve(srcRaw);
  const dstAbs = path.resolve(dstRaw);
  const emit = (stage: string, extra?: Rec) => {
    try { send('job:stream', { id, data: JSON.stringify(Object.assign({ stage }, extra || {})) }); } catch (err) {}
  };
  let innerLinkCheckList: string[] = [];
  let dstOwned = false;
  const rollbackDst = async () => {
    if (!dstOwned) return;      // 不是我们建的，绝不删
    dstOwned = false;
    try { await fsp.rm(dstAbs, { recursive: true, force: true }); } catch (e2) {}
  };
  const bakPath = tempNames.dirmoveBak(srcAbs);

  async function measurePrecheckBytes(srcDirReal: boolean, hasStat: boolean): Promise<number | null> {
    let needBytes: number | null = null;
    if (srcDirReal) {
      try { const ds = await links.dirSize(srcAbs); needBytes = ds.truncated ? null : ds.bytes; } catch (err) {}
    } else if (hasStat) needBytes = 0;
    return needBytes;
  }
  async function runPrecheck(): Promise<void> {
    const sst = await fsp.stat(srcAbs).catch(() => null);
    const lst = links.linkStat(srcAbs);
    const dstExists = await pathExists(dstAbs);
    const freeBytes = getFreeBytes(dstAbs);
    const srcDirReal = !!(sst && sst.isDirectory() && !lst.isLink);
    const needBytes = await measurePrecheckBytes(srcDirReal, !!sst);
    let lockedPaths: string[] = [];
    if (srcDirReal) {
      const lp = await probeLockedPaths(srcAbs);
      lockedPaths = lp.lockedPaths;
      if (lp.lockCheckError) emit('check', { ok: true, lockCheckError: lp.lockCheckError });
    }
    const v = dirMove.validateMove({
      src: srcAbs, dst: dstAbs,
      srcExists: !!sst, srcIsDir: !!sst && sst.isDirectory(),
      srcIsLink: lst.isLink, srcIsRoot: links.isVolumeRootOnly(String(src || '')) || links.isVolumeRootOnly(srcAbs),
      srcIsCritical: pathGuard.isProtectedForModify(srcAbs).protected,
      srcProtectedReason: pathGuard.isProtectedForModify(srcAbs).reason || '',
      srcProtectedKind: pathGuard.isProtectedForModify(srcAbs).kind || '',
      dstExists, needBytes, freeBytes, lockedPaths,
      allowSameVolume: false,
      bakExists: await pathExists(bakPath),
      bakPath,
      dstProtected: pathGuard.isProtectedForModify(dstAbs).protected,
      dstProtectedReason: pathGuard.isProtectedForModify(dstAbs).reason || '',
    });
    if (!v.ok) {
      emit('check', { ok: false, error: v.reason });
      throw new Error(v.reason);
    }
  }

  async function copyToTarget(): Promise<CopyStats> {
    emit('copy', { ok: null, started: true });
    try {
      if (await pathExists(dstAbs)) throw new Error('目标位置已存在，为避免覆盖已拒绝：' + dstAbs);
      try {
        await fsp.mkdir(path.dirname(dstAbs), { recursive: true });
        await fsp.mkdir(dstAbs);
        dstOwned = true;
      } catch (e) {
        if (e && (e as { code?: string }).code === 'EEXIST') throw new Error('目标位置已存在，为避免覆盖已拒绝：' + dstAbs);
        throw new Error('创建目标目录失败：' + (e && (e as { message?: unknown }).message ? (e as { message: unknown }).message : e));
      }
      const treeLinks = await collectLinks(srcAbs);
      const cpStats = await copyTreeExcludingLinks(srcAbs, dstAbs, treeLinks.links);
      const mergedLinks: string[] = [];
      const seenLinkKey = new Set<string>();
      for (const l of treeLinks.links.concat(cpStats.links || [])) {
        const k = String(l).toLowerCase();
        if (seenLinkKey.has(k)) continue;
        seenLinkKey.add(k);
        mergedLinks.push(l);
      }
      const ln = await linkNatures(mergedLinks);
      if (ln.error) emit('check', { ok: true, linkNaturesError: ln.error });
      const linkRestore = await restoreLinksIntoTarget(srcAbs, dstAbs, mergedLinks, ln.natures);
      innerLinkCheckList = linkRestore.srcReadableLinks || [];
      if (linkRestore.failed && linkRestore.failed.length) {
        const first = linkRestore.failed[0];
        throw new Error('目标侧重建链接失败（' + linkRestore.failed.length + ' 个）：' +
          path.basename(first.link) + ' —— ' + first.error);
      }
      emit('copy', { ok: true, links: mergedLinks.length, fileLinks: linkRestore.fileLinks,
        innerRewritten: linkRestore.innerRewritten,
        files: cpStats.files, dirs: cpStats.dirs,
        skippedDisappeared: cpStats.skippedDisappeared,
        skippedFiles: cpStats.skippedFiles, skippedDirs: cpStats.skippedDirs,
        skippedExamples: cpStats.disappeared });
      return cpStats;
    } catch (err) {
      await rollbackDst();
      emit('copy', { ok: false, error: (err as { message?: string }).message });
      throw new Error('复制失败（源目录未受影响）：' + (err as { message?: string }).message);
    }
  }

  async function verifyCopied(cpStats: CopyStats): Promise<void> {
    emit('verify', { ok: null, started: true });
    try {
      const vr = await verifyCopy(srcAbs, dstAbs);
      if (!vr.ok) throw new Error(vr.reason);
      const goneFiles = ((cpStats && cpStats.skippedFiles) || 0) + (vr.skippedFiles || 0);
      const goneDirs = ((cpStats && cpStats.skippedDirs) || 0) + (vr.skippedDirs || 0);
      emit('verify', {
        ok: true, files: vr.files, hashed: vr.hashed, bytes: vr.bytes,
        skippedFiles: goneFiles, skippedDirs: goneDirs,
        skippedDisappeared: goneFiles + goneDirs,
        skippedExamples: ((cpStats && cpStats.disappeared) || []).concat(vr.skippedList || []).slice(0, 20),
      });
    } catch (err) {
      await rollbackDst();
      emit('verify', { ok: false, error: (err as { message?: string }).message });
      throw new Error('校验失败（已删除目标副本，源目录未受影响）：' + (err as { message?: string }).message);
    }
  }

  async function renameSourceToBak(): Promise<void> {
    try {
      emit('rename', { ok: null, started: true });
      await fsp.rename(srcAbs, bakPath);
      emit('rename', { ok: true });
    } catch (err) {
      await rollbackDst();
      emit('rename', { ok: false, error: (err as { message?: string }).message });
      throw new Error('源目录改名失败（已删除目标副本，源目录未变）：' + (err as { message?: string }).message);
    }
  }

  async function createJunction(): Promise<void> {
    try {
      emit('link', { ok: null, started: true });
      await fsp.symlink(dstAbs, srcAbs, 'junction');
      if (!(await pathExists(srcAbs))) throw new Error('创建目录联接后路径仍不存在：' + srcAbs);
      emit('link', { ok: true });
    } catch (err) {
      const back = await restoreBak(bakPath, srcAbs);
      emit('link', { ok: false, error: (err as { message?: string }).message, restored: back.ok });
      throw new Error(
        '建链接失败' + (back.ok
          ? '（已把源目录改回原名，原路径可正常打开，数据未丢）'
          : '（且回退失败：原始数据完整保存在 ' + bakPath + '，请手动把它改名为 ' + srcAbs + '）') +
        '：' + (err as { message?: string }).message);
    }
  }

  async function checkMoveLinks(): Promise<void> {
    try {
      emit('linkcheck', { ok: null, started: true });
      const r = await verifyLinkReadable(srcAbs, dstAbs);
      if (!r.ok) throw new Error(r.reason);
      const inner = await verifyInnerLinksReadable(dstAbs, srcAbs, innerLinkCheckList);
      if (!inner.ok) throw new Error(inner.reason);
      emit('linkcheck', { ok: true, sampled: r.sampled, innerSampled: inner.sampled });
    } catch (err) {
      let linkRemoved = false;
      try { await links.removeLinkOnly(srcAbs); linkRemoved = true; } catch (e2) {}
      const back = await restoreBak(bakPath, srcAbs);
      emit('linkcheck', { ok: false, error: (err as { message?: string }).message, linkRemoved, restored: back.ok });
      throw new Error(
        '链接验证未通过' + (back.ok
          ? '（已拆除链接并把源目录改回原名，原路径可正常打开）'
          : '（且回退失败：数据完整保存在 ' + bakPath + '，请手动改名为 ' + srcAbs + '）') +
        '：' + (err as { message?: string }).message);
    }
  }

  await runPrecheck();
  const moveCtx = { srcPath: srcAbs, dstPath: dstAbs, bakPath, linkPath: srcAbs };
  void moveCtx;
  emit('check', { ok: true });
  const cpStats = await copyToTarget();
  await verifyCopied(cpStats);
  await renameSourceToBak();
  await createJunction();
  await checkMoveLinks();
  emit('dropbak', { ok: true, retained: true, bakPath });
  emit('done', { ok: true });
  return {
    ok: true, src: srcAbs, dst: dstAbs, bakRemoved: false, bakRetained: true, bakPath,
    advice: '搬家完成：原路径现在是指向新位置的目录联接，打开它看到的就是新位置的内容。' +
      '源备份已保留在 ' + bakPath + '，用于保护搬家期间的修改。请关闭相关程序并核对数据，确认无误后手动删除备份以释放源盘空间。',
  };
}

async function isRunningAsAdmin(): Promise<boolean | null> {
  if (_isAdminCache != null) return _isAdminCache;
  try {
    const r = await ps(`$id=[Security.Principal.WindowsIdentity]::GetCurrent();` +
      `$p=New-Object Security.Principal.WindowsPrincipal($id);` +
      `if($p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){'1'}else{'0'}`, 15000);
    const v = String(r.stdout || '').trim();
    if (v === '1' || v === '0') { _isAdminCache = (v === '1'); return _isAdminCache; }
    return null;   // 输出不是预期的 0/1：当作未知，不缓存
  } catch (err) { return null; }
}

async function readAclFacts(target: string): Promise<AclFacts> {
  const q = (s: string): string => "'" + String(s).replace(/'/g, "''") + "'";
  const out: AclFacts = { owner: null, ownerIsMe: null, acl: null, aclRaw: null, me: null };

  try {
    const r = await ps(`[Security.Principal.WindowsIdentity]::GetCurrent().Name`, 10000);
    const me = String(r.stdout || '').trim();
    if (me) out.me = me;
  } catch (err) { out.me = null; }

  try {
    const r = await ps(`(Get-Acl -LiteralPath ${q(target)}).Owner`, 15000);
    const owner = String(r.stdout || '').trim();
    if (owner) out.owner = owner;
  } catch (err) { /* 取不到就留 null */ }

  try {
    const r = await ps(`icacls ${q(target)}`, 15000);
    out.aclRaw = String(r.stdout || '');
    out.acl = aclRepair.parseIcacls(out.aclRaw, out.me || undefined, { path: target });
  } catch (err) { out.acl = null; }

  if (out.me && out.owner) {
    out.ownerIsMe = aclRepair.principalEq(out.owner, out.me);
  }
  return out;
}

async function restoreBak(bakPath: string, srcPath: string): Promise<{ ok: boolean; reason?: string }> {
  try {
    if (!(await pathExists(bakPath))) return { ok: false, reason: '备份目录不存在' };
    if (await pathExists(srcPath)) return { ok: false, reason: '原路径已被占用，无法改名回去' };
    await fsp.rename(bakPath, srcPath);
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: (err as { message?: string }).message };
  }
}

async function verifyCopy(srcDir: string, dstDir: string): Promise<{ ok: boolean; reason?: string; files: number; hashed: number; bytes: number; skippedFiles: number; skippedDirs: number; skippedDisappeared: number; skippedList: string[] }> {
  async function inspectVerifyEntries(sp: string, dp: string, noteGone: (rel: string, kind: string) => void, relBase: string, state: VerifyState): Promise<void> {
    const sst = await fsp.stat(sp).catch(() => null);
    const stDst = await fsp.stat(dp).catch(() => null);
    if (!sst) {
      if (stDst) { noteGone(path.relative(relBase, sp), 'file'); return; }
      throw new Error('读取源文件失败：' + sp);
    }
    if (!stDst) throw new Error('目标缺少文件：' + dp);
    if (sst.size !== stDst.size) {
      throw new Error('大小不一致：' + path.basename(sp) + '（源 ' + sst.size + ' / 目标 ' + stDst.size + '）');
    }
    state.files++;
    state.bytes += sst.size;
    state.toHash.push({ sp, dp });
  }

  async function hashVerifiedPairs(toHash: Array<{ sp: string; dp: string }>, noteGone: (rel: string, kind: string) => void, relBase: string): Promise<number> {
    let hashed = 0;
    for (const it of toHash) {
      let a: number, b: number;
      try { a = await hashFile(it.sp); }
      catch (e) {
        if (e && (e as { code?: string }).code === 'ENOENT') { noteGone(path.relative(relBase, it.sp), 'file'); continue; }
        throw e;
      }
      b = await hashFile(it.dp);
      if (a !== b) throw new Error('内容校验失败（哈希不一致）：' + path.basename(it.sp));
      hashed++;
    }
    return hashed;
  }


  const relBase = path.resolve(srcDir);
  const stack: Array<[string, string]> = [[relBase, path.resolve(dstDir)]];
  const state: VerifyState = { files: 0, bytes: 0, toHash: [] };
  const skipped = { files: 0, dirs: 0, list: [] as string[] };
  const noteGone = (rel: string, kind: string) => {
    if (kind === 'dir') skipped.dirs++; else skipped.files++;
    if (skipped.list.length < 20) skipped.list.push(rel);
  };
  while (stack.length) {
    const [s, d] = stack.pop()!;
    let ents: DirentLike[];
    try { ents = await fsp.readdir(s, { withFileTypes: true }); }
    catch (err) {
      if (err && (err as { code?: string }).code === 'ENOENT') { noteGone(path.relative(relBase, s), 'dir'); continue; }
      throw new Error('读取源目录失败：' + s + '（' + (err as { message?: string }).message + '）');
    }
    for (const ent of ents) {
      const sp = path.join(s, ent.name);
      const dp = path.join(d, ent.name);
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) {
        const dstStat = await fsp.stat(dp).catch(() => null);
        if (!dstStat || !dstStat.isDirectory()) throw new Error('目标缺少目录：' + dp);
        stack.push([sp, dp]); continue;
      }
      if (!ent.isFile()) continue;
      await inspectVerifyEntries(sp, dp, noteGone, relBase, state);
    }
  }
  const hashed = await hashVerifiedPairs(state.toHash, noteGone, relBase);
  return {
    ok: true, files: state.files, hashed, bytes: state.bytes,
    skippedFiles: skipped.files, skippedDirs: skipped.dirs,
    skippedDisappeared: skipped.files + skipped.dirs, skippedList: skipped.list,
  };
}

function hashFile(p: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const rs = fs.createReadStream(p);
    rs.on('data', (c) => h.update(c));
    rs.on('end', () => resolve(parseInt(h.digest('hex').slice(0, 8), 16)));
    rs.on('error', reject);
  });
}

async function verifyInnerLinksReadable(dstRoot: string, srcAbs: string, srcReadableLinks: unknown): Promise<{ ok: boolean; reason: string; sampled: number; checked: number }> {
  const list: string[] = Array.isArray(srcReadableLinks) ? (srcReadableLinks as string[]) : [];
  if (!list.length) return { ok: true, reason: '', sampled: 0, checked: 0 };

  const canRead = (p: string) => { try { fs.statSync(p); return true; } catch (e) { return false; } };
  for (const l of list) {
    const dstChild = path.join(dstRoot, ...relKey(srcAbs, l).split('/'));
    if (!canRead(dstChild)) {
      let tgt = '未知目标';
      try { tgt = fs.readlinkSync(dstChild); } catch (e) { /* 读不到就保持「未知目标」 */ }
      return {
        ok: false,
        reason: '目标树里的链接打不开：' + dstChild + '（它指向 ' + tgt + '）',
        sampled: 0, checked: list.length,
      };
    }
  }
  return { ok: true, reason: '', sampled: list.length, checked: list.length };
}

async function verifyLinkReadable(linkPath: string, expectTarget: string): Promise<{ ok: boolean; reason?: string; sampled?: number }> {
  const st = await fsp.lstat(linkPath).catch(() => null);
  if (!st || !st.isSymbolicLink()) return { ok: false, reason: '原路径不是链接' };
  let real: string;
  try { real = fs.realpathSync.native(linkPath); } catch (err) { return { ok: false, reason: '链接无法解析：' + (err as { message?: string }).message }; }
  const canon = (s: string | undefined): string => {
    const abs = path.resolve(String(s || ''));
    try { return fs.realpathSync.native(abs).toLowerCase(); }
    catch (e) { return abs.toLowerCase(); }
  };
  if (canon(real) !== canon(expectTarget)) {
    return { ok: false, reason: '链接指向了非预期位置：' + real };
  }
  let sampled = 0;
  try {
    const ents = await fsp.readdir(linkPath, { withFileTypes: true });
    for (const ent of ents) {
      if (sampled >= 3) break;
      if (!ent.isFile()) continue;
      const full = path.join(linkPath, ent.name);
      const got = await readHeadBytes(full, 4096).catch(() => null);
      if (got === null) return { ok: false, reason: '通过链接读取文件失败：' + ent.name };
      sampled++;
    }
  } catch (err) {
    return { ok: false, reason: '通过链接列目录失败：' + (err as { message?: string }).message };
  }
  return { ok: true, sampled };
}

async function readHeadBytes(file: string, n: number): Promise<number> {
  const fh = await fsp.open(file, 'r');
  try {
    const buf = Buffer.allocUnsafe(n);
    const r = await fh.read(buf, 0, n, 0);
    return r.bytesRead;
  } finally {
    await fh.close().catch(() => {});
  }
}

handle(dirMoveCh.ACL_LINKS.WHO_LOCKS, async (e: unknown, paths: string[]) => {
  const r = await rmQueryLockers(paths);
  if (!r.lockers.length) {
    return Object.assign(r, { advice: '没有进程占用这些文件。若仍然删不掉，可能是权限不足或路径被其它程序（如杀软）临时拦截。' });
  }
  const names = [...new Set(r.lockers.map((x) => x.name || x.procName || ('PID ' + x.pid)))];
  return Object.assign(r, {
    advice: '被以下进程占用：' + names.join('、') + '。确认是你自己的程序后可以结束它；系统服务请勿随意结束。',
  });
})

handle(dirMoveCh.ACL_LINKS.WHO_LOCKS_DIR, async (e: unknown, dir: string) => {
  if (!(await pathExists(dir))) throw new Error('目录不存在：' + dir);
  const st = await fsp.stat(dir).catch(() => null);
  if (!st || !st.isDirectory()) throw new Error('不是目录：' + dir);
  let files: string[] = [];
  let skipped = 0;
  let total = 0;
  try {
    const raw = await fsp.readdir(dir, { withFileTypes: true });
    total = raw.length;
    for (const ent of raw) {
      if (files.length >= 200) break;
      /* 用 Dirent 判断：不额外 stat，也不会跟随链接 */
      if (!ent.isFile()) { skipped++; continue; }
      files.push(path.join(dir, ent.name));
    }
  } catch (err) { throw new Error('读取目录失败：' + (err as { message?: string }).message); }

  if (!files.length) {
    return {
      paths: [], missing: [], lockers: [], scanned: 0, total, skipped,
      advice: total
        ? '目录内没有可查询的普通文件（共 ' + total + ' 项，其中 ' + skipped +
          ' 项是子目录或链接）。'
        : '目录是空的，没有被占用的文件。',
    };
  }
  const r = await rmQueryLockers(files);
  return Object.assign(r, {
    scanned: files.length, total, skipped,
    advice: r.lockers.length
      ? '目录内有 ' + r.lockers.length + ' 个进程占用的文件。' +
        (skipped ? '（另有 ' + skipped + ' 项子目录/链接未纳入查询）' : '')
      : '目录内没有检测到文件被占用（已检查 ' + files.length + ' 个普通文件' +
        (skipped ? '，跳过 ' + skipped + ' 项子目录/链接' : '') + '）。',
  });
})

handle(dirMoveCh.ACL_LINKS.UNLOCK, async (e: unknown, payload: unknown) => {
  const o = (payload || {}) as Rec;
  const paths = ((Array.isArray(o.paths) ? o.paths : [o.path]) as unknown[]).filter((x) => typeof x === 'string' && x.trim()) as string[];
  const wantPids = ((Array.isArray(o.pids) ? o.pids : []) as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (!paths.length) throw new Error("没有要解锁的路径");
  if (!wantPids.length) throw new Error("没有指定要结束的进程");
  if (typeof killProc !== "function") throw new Error("结束进程的能力未注入（内部错误）");
  async function collectParentChain(): Promise<number[]> {
    const parentChain: number[] = [];
    let pp = process.ppid;
    for (let i = 0; i < 8 && pp && pp > 0; i++) {
      parentChain.push(pp);
      try {
        const r = await ps(`(Get-CimInstance Win32_Process -Filter "ProcessId=${pp}").ParentProcessId`, 5000);
        const nxt = parseInt(String(r.stdout || "").trim(), 10);
        if (!Number.isFinite(nxt) || nxt === pp || parentChain.includes(nxt)) break;
        pp = nxt;
      } catch (err) { break; }
    }
    return parentChain;
  }
  async function killTargets(killable: Locker[]): Promise<{ killed: Array<{ pid: number; name: string }>; failed: Array<{ pid: number; name: string; error: string }> }> {
    const killed: Array<{ pid: number; name: string }> = [];
    const failed: Array<{ pid: number; name: string; error: string }> = [];
    for (const it of killable) {
      try {
        await (killProc as (pid: number) => Promise<boolean>)(it.pid);
        killed.push({ pid: it.pid, name: it.procName || it.name || ("PID " + it.pid) });
      } catch (err) {
        failed.push({ pid: it.pid, name: it.procName || it.name || ("PID " + it.pid), error: shortErr(err) });
      }
    }
    return { killed, failed };
  }
  async function recheckAfterKill(targetPaths: string[]): Promise<{ remaining: Locker[]; stillLocked: boolean; recheckFailed: boolean }> {
    let remaining: Locker[] = []; let stillLocked = false; let recheckFailed = false;
    await new Promise((r) => setTimeout(r, 350));   // 给系统一点回收句柄的时间
    try {
      const after = await rmQueryLockers(targetPaths);
      remaining = after.lockers || [];
      stillLocked = remaining.length > 0;
    } catch (err) {
      try {
        await new Promise((r) => setTimeout(r, 500));
        const after2 = await rmQueryLockers(targetPaths);
        remaining = after2.lockers || [];
        stillLocked = remaining.length > 0;
      } catch (err2) { recheckFailed = true; }
    }
    return { remaining, stillLocked, recheckFailed };
  }
  /* 重新查一遍占用：不接受渲染层"我查过了"的结论 */
  const cur = await rmQueryLockers(paths);
  const present = new Map<number, Locker>();
  for (const l of (cur.lockers || [])) present.set(Number(l.pid), l);
  const missing = wantPids.filter((pid) => !present.has(pid));
  const targets = wantPids.filter((pid) => present.has(pid));
  if (!targets.length) {
    return {
      ok: false,
      killed: [], failed: [], blocked: [], missing,
      stillLocked: (cur.lockers || []).length > 0,
      reason: missing.length
        ? "这些进程已经不在占用列表里了（可能已自行退出）：" + missing.join("、")
        : "没有可结束的进程",
    };
  }
  const parentChain = await collectParentChain();
  const { killable, blocked } = unlockSafety.partitionLockers(
    targets.map((pid) => present.get(pid)),
    { selfPid: process.pid, parentChain }
  );
  const { killed, failed } = await killTargets(killable);
  let stillLocked = false;
  let remaining: Locker[] = [];
  let recheckFailed = false;
  if (killed.length) {
    const rc = await recheckAfterKill(paths);
    remaining = rc.remaining;
    stillLocked = rc.stillLocked;
    recheckFailed = rc.recheckFailed;
  }
  return {
    ok: killed.length > 0 && !stillLocked && !recheckFailed,
    killed, failed, blocked, missing,
    stillLocked,
    recheckFailed,
    remaining: remaining.map((x) => ({ pid: x.pid, name: x.procName || x.name })),
    summary: unlockSafety.unlockSummary({ killed, failed, blocked, stillLocked, recheckFailed }),
  };
})
function readLinkTargets(found: string[]): Map<string, string | null> {
  const targetByName = new Map<string, string | null>();   // 小写路径 → 目标
  for (const p of found) {
    try { targetByName.set(p.toLowerCase(), fs.readlinkSync(p)); } catch (err) { targetByName.set(p.toLowerCase(), null); }
  }
  return targetByName;
}
async function queryLinkTypes(found: string[], targetByName: Map<string, string | null>): Promise<{ typeByName: Map<string, string>; typeQueryError: string | null }> {
  const typeByName = new Map<string, string>(); let typeQueryError: string | null = null;
  try {
    const q = lockerQ;
    for (let i = 0; i < found.length; i += PS_PATH_BATCH) {
      const chunk = found.slice(i, i + PS_PATH_BATCH);
      try {
        const arr = chunk.map(q).join(',');
        const r = await ps(`Get-Item -LiteralPath @(${arr}) -Force -ErrorAction SilentlyContinue | ` +
          `ForEach-Object { @($_.FullName, [string]$_.LinkType, [string]$_.Target) -join [char]9 }; exit 0`, Math.max(15000, chunk.length * 300));
        for (const line of String(r.stdout || '').split(/\r?\n/)) {
          if (!line.trim()) continue;
          const seg = line.split('\t'); if (seg.length < 2) continue;
          const key = seg[0].toLowerCase(); typeByName.set(key, seg[1] || '');
          if (!targetByName.get(key) && seg[2]) targetByName.set(key, seg.slice(2).join('\t'));
        }
      } catch (err) { typeQueryError = (typeQueryError ? typeQueryError + '；' : '') + shortErr(err); }
    }
  } catch (err) { typeQueryError = (err as { message?: string }).message as string; }
  return { typeByName, typeQueryError };
}
function buildLinkGroups(items: LinkItem[]): Record<string, LinkItem[]> {
  const groups: Record<string, LinkItem[]> = { ok: [], dead: [], loop: [], system: [], crossvol: [], opaque: [] };
  for (const it of items) { const k = groups[it.kind] ? it.kind : 'ok'; groups[k].push(it); }
  return groups;
}
handle(dirMoveCh.ACL_LINKS.LINK_SCAN, async (e: unknown, root: string, opts: Rec = {}) => {
  if (!(await pathExists(root))) throw new Error('目录不存在：' + root);
  const r0 = await fsp.stat(root).catch(() => null);
  if (!r0 || !r0.isDirectory()) throw new Error('不是目录：' + root);
  const { links: found, scanned, truncated } = await collectLinks(root, opts);
  const targetByName = readLinkTargets(found);
  const typed = await queryLinkTypes(found, targetByName);
  const typeByName = typed.typeByName;
  const typeQueryError = typed.typeQueryError;
  const items: LinkItem[] = [];
  for (const p of found) {
    const key = p.toLowerCase();
    const info = { type: typeByName.get(key) || '', target: targetByName.get(key) || '' };
    const cls = links.classifyLink(p, info);
    items.push({ path: p, kind: cls.kind, reason: cls.reason, target: cls.target || info.target || null, linkType: info.type || null, notLink: !!cls.notLink, crossVolume: !!cls.crossVolume });
  }
  const groups = buildLinkGroups(items);
  const counts: Record<string, number> = {};
  for (const k of Object.keys(groups)) counts[k] = groups[k].length;
  return { root, scanned, truncated, total: items.length, counts, groups, kinds: links.LINK_KINDS, typeQueryError,
    advice: items.length ? '共 ' + items.length + ' 个链接：' + Object.entries(counts).filter(([, n]) => n).map(([k, n]) => links.LINK_KINDS[k].label + ' ' + n).join('、') : '这个目录里没有找到任何链接（目录联接或符号链接）。' };
})

handle(dirMoveCh.ACL_LINKS.LINK_REMOVE, async (e: unknown, paths: unknown, opts: Rec = {}) => {
  const list = ((Array.isArray(paths) ? paths : [paths]) as unknown[]).filter((p) => typeof p === 'string' && p) as string[];
  if (!list.length) throw new Error('没有要清理的链接');

  const removed: Rec[] = [];
  const skipped: Rec[] = [];
  const failed: Rec[] = [];

  for (const p of list) {
    let target = '';
    try { target = fs.readlinkSync(p); } catch (err) { target = ''; }
    const info = { target };
    const cls = links.classifyLink(p, info);
    if (cls.kind !== 'dead') {
      skipped.push({ path: p, kind: cls.kind, reason: cls.reason });
      continue;
    }
    if (opts.dryRun) { removed.push({ path: p, dryRun: true, target: cls.target }); continue; }
    try {
      const r = await links.removeLinkOnly(p);
      removed.push({ path: p, target: r.target, method: r.method });
    } catch (err) {
      failed.push({ path: p, target: cls.target, error: shortErr(err) });
    }
  }
  const failNote = failed.length
    ? '；' + failed.length + ' 个失败（多为被程序占用或权限不足，可关闭相关程序后重试）'
    : '';
  return {
    removed, skipped, failed,
    advice: removed.length
      ? '已清理 ' + removed.length + ' 个僵尸链接（只删链接本身，未触碰任何目标数据）' +
        failNote +
        (skipped.length ? '；跳过 ' + skipped.length + ' 个非僵尸链接' : '')
      : (failed.length
        ? '没能清理任何链接' + failNote
        : '没有可清理的僵尸链接' + (skipped.length ? '（' + skipped.length + ' 个链接不属于僵尸类）' : '')),
  };
})

handle(dirMoveCh.DIR_MOVE.PRECHECK, async (e: unknown, opts: unknown) => {
  async function collectPrecheckTree(srcAbs: string, srcExists: boolean, srcIsDir: boolean, isLink: boolean): Promise<{ needBytes: number | null; treeLinks: string[] }> {
    let needBytes: number | null = null;
    let treeLinks: string[] = [];
    if (srcExists && srcIsDir && !isLink) {
      try {
        const walk = await collectLinks(srcAbs, { wantSize: true });
        needBytes = walk.truncated ? null : walk.bytes;
        treeLinks = walk.links;
      } catch (err) { needBytes = null; }
    }
    return { needBytes, treeLinks };
  }
  async function summarizePrecheckLinks(treeLinks: string[], srcAbs: string): Promise<{ fileLinkCount: number; linkNaturesError: string | null; innerLinkCount: number }> {
    let fileLinkCount = 0;
    let linkNaturesError: string | null = null;
    try {
      const ln = await linkNatures(treeLinks);
      linkNaturesError = ln.error;
      for (const [, n] of ln.natures) if (n === 'file') fileLinkCount++;
    } catch (err) { linkNaturesError = (err as { message?: string }).message as string; }
    let innerLinkCount = 0;
    for (const l of treeLinks) {
      try { if (isInsideTree(linkTargetAbs(l), srcAbs)) innerLinkCount++; } catch (err) { /* 读不到的链接不计数 */ }
    }
    return { fileLinkCount, linkNaturesError, innerLinkCount };
  }
  async function lockStateForPrecheck(srcAbs: string, srcExists: boolean, srcIsDir: boolean, isLink: boolean): Promise<{ lockedPaths: string[]; lockCheckError: string | null }> {
    if (!(srcExists && srcIsDir && !isLink)) return { lockedPaths: [], lockCheckError: null };
    const p = await probeLockedPaths(srcAbs, await collectLockProbe(srcAbs));
    if (p.probeError) return { lockedPaths: [], lockCheckError: p.probeError };
    return { lockedPaths: p.lockedPaths, lockCheckError: p.lockCheckError };
  }
  const { src, dst } = (opts || {}) as { src?: unknown; dst?: unknown };
  if (!dirMove) throw new Error('内部错误：搬家模块未加载');
  const { srcRaw, dstRaw } = requireMovePaths(src, dst);
  const srcAbs = path.resolve(srcRaw);
  const dstAbs = path.resolve(dstRaw);
  const sst = await fsp.stat(srcAbs).catch(() => null);
  const lst = links.linkStat(srcAbs);
  const srcExists = !!sst;
  const srcIsDir = !!sst && sst.isDirectory();
  const srcIsRoot = links.isVolumeRootOnly(String(src || '')) || links.isVolumeRootOnly(srcAbs);
  const protectedMod = pathGuard.isProtectedForModify(srcAbs);
  const srcIsCritical = protectedMod.protected;
  const dstProtectedMod = pathGuard.isProtectedForModify(dstAbs);
  const dstExists = await pathExists(dstAbs);
  const freeBytes = getFreeBytes(dstAbs);
  const treeSummary = await collectPrecheckTree(srcAbs, srcExists, srcIsDir, lst.isLink);
  const needBytes = treeSummary.needBytes;
  const treeLinks = treeSummary.treeLinks;
  const linkSummary = await summarizePrecheckLinks(treeLinks, srcAbs);
  const lockState = await lockStateForPrecheck(srcAbs, srcExists, srcIsDir, lst.isLink);
  const lockedPaths = lockState.lockedPaths;
  const lockCheckError = lockState.lockCheckError;
  const verdict = dirMove.validateMove({
    src: srcAbs, dst: dstAbs,
    srcExists, srcIsDir, srcIsLink: lst.isLink, srcIsRoot, srcIsCritical,
    srcProtectedReason: protectedMod.protected ? protectedMod.reason : '',
    srcProtectedKind: protectedMod.protected ? protectedMod.kind : '',
    dstExists, needBytes, freeBytes, lockedPaths,
    allowSameVolume: false,
    bakExists: await pathExists(tempNames.dirmoveBak(srcAbs)),
    bakPath: tempNames.dirmoveBak(srcAbs),
    dstProtected: dstProtectedMod.protected,
    dstProtectedReason: dstProtectedMod.protected ? dstProtectedMod.reason : '',
  });
  return Object.assign(verdict, {
    src: srcAbs, dst: dstAbs, srcExists, srcIsDir, srcIsLink: lst.isLink, srcIsRoot, srcIsCritical,
    srcProtectedKind: protectedMod.protected ? protectedMod.kind : null, srcProtectedReason: protectedMod.protected ? protectedMod.reason : null,
    dstProtected: dstProtectedMod.protected, dstProtectedKind: dstProtectedMod.protected ? dstProtectedMod.kind : null, dstProtectedReason: dstProtectedMod.protected ? dstProtectedMod.reason : null,
    lockCheckError, linkCount: treeLinks.length, fileLinkCount: linkSummary.fileLinkCount, innerLinkCount: linkSummary.innerLinkCount,
    linkNaturesError: linkSummary.linkNaturesError, dstExists, needBytes, freeBytes, lockedPaths, plan: dirMove.movePlan(srcAbs, dstAbs),
  });
})

handle(dirMoveCh.DIR_MOVE.MOVE, async (e: unknown, opts: unknown) => {
  const { src, dst, jobId: clientJob } = (opts || {}) as { src?: unknown; dst?: unknown; jobId?: unknown };
  if (dirMoveBusy) throw new Error('已有搬家任务在进行，请等待它完成后再试（或重启应用）。');
  dirMoveBusy = true;
  try {
    return await dirMoveRun({ src, dst, jobId: clientJob });
  } finally {
    /* 必须无条件复位：失败、成功、抛异常都要能再次搬家 */
    dirMoveBusy = false;
  }
})

function protectedRepairMessage(mod: { protected: boolean; reason?: string; kind?: string }): string | null {
  if (!mod.protected) return null;
  const prefix = '拒绝：' + mod.reason + '。';
  if (mod.kind === 'SYSTEM') return prefix + '即便有管理员权限也不该让工具去改系统目录的 ACL —— 改错会导致系统更新失败或被安全软件拦截，而且没有恢复路径。';
  if (mod.kind === 'OWN_HOME') return prefix + '如果你想修某个删不掉的文件，请直接选中那个文件或它所在的子文件夹。';
  if (mod.kind === 'OTHER_HOME') return prefix + '需要访问别的用户的数据时，请用那个账号登录后操作。';
  return prefix;
}
function repairGained(after: AclFacts | null): boolean { return !!after && !!after.ownerIsMe && !!(after.acl && after.acl.hasFull); }
function buildRepairResult(after: AclFacts | null, me: string, recursive: boolean, log: Rec[]): Rec {
  const gained = repairGained(after);
  return { ok: true, steps: log, user: me, recursive, gained,
    owner: after ? after.owner : null, ownerIsMe: after ? after.ownerIsMe : null,
    advice: gained ? '已取得所有权并授予完全控制。现在可以重新尝试删除或修改这个路径。' : '命令已执行完毕，但复核时没有读到完全控制权限 —— 可能被组策略或安全软件拦截了。' + '请用当前权限再试操作，或查看下方命令输出。' };
}
async function runRepairPlan(steps: Array<{ tool: string; args: string[] }>, me: string): Promise<{ log: Rec[]; failure: Rec | null }> {
  const log: Rec[] = [];
  for (const step of steps) {
    try {
      const r = await runCmd(step.tool, step.args, { timeout: 60000, allowNonZero: true });
      const text = (String(r.stdout || '') + String(r.stderr || '')).trim();
      if (r.code !== 0) { log.push({ tool: step.tool, ok: false, text: text.slice(-500) }); throw new Error(step.tool + ' 执行失败：' + (text.split(/\r?\n/).filter(Boolean).slice(-1)[0] || ('退出码 ' + r.code))); }
      log.push({ tool: step.tool, ok: true, text: text.slice(-300) });
    } catch (err) {
      return { log, failure: { ok: false, steps: log, user: me, advice: '修复中止。' + ((err as { code?: string }).code === 'ENOENT' ? '系统里找不到 ' + step.tool + ' 命令。' : (err as { message?: string }).message) } };
    }
  }
  return { log, failure: null };
}

handle(dirMoveCh.ACL_LINKS.ACL_DIAGNOSE, async (e: unknown, target: unknown) => {
  async function inspectDiagTarget(p: string): Promise<{ exists: boolean; isDir: boolean; childCount: number }> {
    const exists = await pathExists(p); let isDir = false, childCount = -1;
    if (exists) {
      const st = await fsp.stat(p).catch(() => null); isDir = !!st && st.isDirectory();
      if (isDir) { try { childCount = (await fsp.readdir(p)).length; } catch (err) { childCount = -1; } }
    }
    return { exists, isDir, childCount };
  }
  async function queryDiagLocks(p: string, exists: boolean, isDir: boolean): Promise<{ lockedPaths: string[]; lockCheckError: string | null }> {
    let lockedPaths: string[] = []; let lockCheckError: string | null = null;
    if (exists && !isDir) {
      try {
        const lr = await rmQueryLockers([p]);
        if (lr && lr.lockers && lr.lockers.length) lockedPaths = lr.lockers.map((x) => x.pid + ':' + (x.name || ''));
      } catch (err) { lockCheckError = (err as { message?: string }).message as string; }
    }
    return { lockedPaths, lockCheckError };
  }
  const p = String(target || '');
  if (!p) throw new Error('没有指定路径');
  const { exists, isDir, childCount } = await inspectDiagTarget(p);
  const facts = exists ? await readAclFacts(p) : ({ owner: null, ownerIsMe: null, acl: null } as AclFacts);
  const isAdmin = await isRunningAsAdmin();
  const lockInfo = await queryDiagLocks(p, exists, isDir);
  const lockedPaths = lockInfo.lockedPaths; const lockCheckError = lockInfo.lockCheckError;
  const diag = aclRepair.diagnose({ exists, isDir, childCount, ownerIsMe: facts.ownerIsMe, ownerName: facts.owner, acl: facts.acl, isAdmin, lockedPaths, accessError: '' });
  return Object.assign({ path: p, isAdmin, lockCheckError,
    owner: facts.owner, me: facts.me || null, ownerIsMe: facts.ownerIsMe,
    aclEntries: (facts.acl && facts.acl.entries || []).slice(0, 20), hasFull: !!(facts.acl && facts.acl.hasFull), hasDeny: !!(facts.acl && facts.acl.hasDeny),
  }, diag);
})

handle(dirMoveCh.ACL_LINKS.ACL_REPAIR, async (e: unknown, opts: Rec = {}) => {
  const target = String(opts.target || '');
  if (!target) throw new Error('没有指定路径');
  if (!(await pathExists(target))) throw new Error('路径不存在：' + target);
  const blockedMsg = protectedRepairMessage(pathGuard.isProtectedForModify(target));
  if (blockedMsg) throw new Error(blockedMsg);
  const st = await fsp.stat(target).catch(() => null);
  const isDir = !!st && st.isDirectory();
  const recursive = !!opts.recursive && isDir;
  const admin = await isRunningAsAdmin();
  if (admin === false) {
    throw new Error('修复权限需要管理员权限。请右键「以管理员身份运行」核核工具箱后重试。' + '（改所有者 takeown 这一步普通权限做不了）');
  }
  if (admin === null) {
    throw new Error('无法确认当前是否以管理员身份运行（权限查询失败），已拒绝执行以免白跑一趟。' + '请确认核核工具箱是「以管理员身份运行」后重试；若反复失败，可能是 PowerShell 被安全策略限制。');
  }
  const me = (await ps(`[Security.Principal.WindowsIdentity]::GetCurrent().Name`, 10000).then((r) => String(r.stdout || '').trim()).catch(() => '')) || '';
  if (!me) throw new Error('无法取得当前用户名，已放弃修复');
  const plan = aclRepair.buildRepairCommands({ path: target, isDir, recursive, user: me });
  const run = await runRepairPlan(plan.steps, me);
  if (run.failure) return run.failure;
  const log = run.log;
  /* 复核：修完再读一遍 ACL，确认真的拿到了完全控制 */
  const after = await readAclFacts(target).catch(() => null);
  return buildRepairResult(after, me, recursive, log);
})

  return { isRunningAsAdmin };
};