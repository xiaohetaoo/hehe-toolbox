export interface AclEntry {
  principal: string;
  perms: string;
  deny: boolean;
  mine?: boolean;
}

export interface AclInfo {
  entries: AclEntry[];
  hasFull: boolean;
  hasWrite: boolean;
  anyFull: boolean;
  hasDeny: boolean;
  deniedForMe: boolean;
  raw: string;
}

export interface DiagnoseInput {
  exists?: boolean;
  isDir?: boolean;
  ownerIsMe?: boolean | null;
  ownerName?: string;
  acl?: {
    entries?: AclEntry[];
    hasFull?: boolean;
    hasWrite?: boolean;
    anyFull?: boolean;
    hasDeny?: boolean;
    deniedForMe?: boolean;
    raw?: string;
  } | null;
  accessError?: string;
  isAdmin?: boolean;
  childCount?: number;
  lockedPaths?: string[];
  lockCheckError?: string;
  hasWrite?: boolean;
}

export interface Diagnosis {
  ok: boolean;
  codes: string[];
  messages: string[];
  needAdmin: boolean;
  risk: string;
  repairPossible: boolean;
}

export interface RepairCommandStep {
  tool: string;
  args: string[];
  desc: string;
}

export interface RepairPlan {
  steps: RepairCommandStep[];
  note: string;
}

const PROBLEM: Record<string, string> = {
  OWNER: '当前所有者不是你，因此你无法修改它的权限',
  DENY: '存在显式的「拒绝」权限项，覆盖了你的访问',
  NO_READ: '你缺少读取权限',
  NO_WRITE: '你缺少写入/删除权限',
  NO_DELETE: '你缺少删除权限（常见于父目录缺少「删除子项」）',
  ADMIN: '修复需要管理员权限（这一项必须提升权限才能改）',
  LOCKED: '文件正被进程占用（这是占用问题，不是权限问题）',
  UNKNOWN: '无法确定具体缺哪条权限',
};

export function principalEq(principal: unknown, userName: unknown): boolean {
  const a = String(principal || '').trim();
  const b = String(userName || '').trim();
  if (!a || !b) return false;

  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  if (la === lb) return true;
  if (NON_USER_PREFIXES.test(a)) return false;

  const stripDomain = (v: string): string => {
    const i = v.lastIndexOf('\\');
    return i === -1 ? v : v.slice(i + 1);
  };
  const shortA = stripDomain(la);
  const shortB = stripDomain(lb);
  if (shortA === shortB && shortA) return true;

  return false;
}

const NON_USER_PREFIXES = /^(BUILTIN|NT AUTHORITY|NT SERVICE|CREATOR OWNER|CREATOR GROUP|APPLICATION PACKAGE AUTHORITY|ALL APPLICATION PACKAGES|ALL RESTRICTED APPLICATION PACKAGES|MANDATORY LABEL)\\/i;

const AUTHORITY_HEADS = [
  'NT AUTHORITY', 'NT SERVICE', 'APPLICATION PACKAGE AUTHORITY',
  'CREATOR OWNER', 'CREATOR GROUP',
  'ALL APPLICATION PACKAGES', 'ALL RESTRICTED APPLICATION PACKAGES',
  'BUILTIN',
  'MANDATORY LABEL',
];

export function tailLooksLikePath(tail: unknown): boolean {
  for (const w of String(tail || '').split(/\s+/)) {
    if (!w) continue;
    if (/^S-1(-\d+){2,}$/i.test(w)) return true;
    if (/[\\/:]/.test(w)) return true;
    if (w.indexOf('.') > 0 && /\.[A-Za-z0-9]{1,6}$/.test(w)) return true;
  }
  return false;
}

function isPlausibleDomainPrincipal(toPosix: string): boolean {
  const parts = toPosix.split('/');
  if (parts.length !== 2) return false;
  const head = parts[0], tail = parts[1];
  if (!head || !tail) return false;
  if (/^[A-Za-z]:$/.test(head)) return false;
  if (/[:/]/.test(head)) return false;
  if (tail.indexOf(':') !== -1 || tail.indexOf('/') !== -1) return false;
  if (/\s/.test(tail) && tailLooksLikePath(tail)) return false;
  if (/\s/.test(head)) {
    const hl = head.toUpperCase();
    return AUTHORITY_HEADS.some((k) => hl === k);
  }
  return true;
}

export function isPlausiblePrincipal(cand: unknown): boolean {
  const c = String(cand || '').trim();
  if (!c) return false;
  const toPosix = c.replace(/\\/g, '/');
  if (toPosix.indexOf('/') !== -1) return isPlausibleDomainPrincipal(toPosix);
  if (/^S-1-/i.test(c)) return false;
  if (/^[A-Za-z][A-Za-z0-9 _-]*$/.test(c) && !/^[A-Za-z]:/.test(c)) return true;
  return false;
}

export function pickPrincipal(raw: unknown): string {
  const v = String(raw || '').trim();
  if (!v) return '';

  if (!/\s/.test(v)) return v;

  const positions = [0];
  for (let i = 0; i < v.length; i++) if (/\s/.test(v[i])) positions.push(i + 1);

  for (const at of positions) {
    const cand = v.slice(at).trim();
    if (isPlausiblePrincipal(cand)) return cand;
  }

  const idx = v.search(/\s(\S+)$/);
  return idx !== -1 ? v.slice(idx).trim() : v;
}

export function stripPathHint(raw: unknown, hint: unknown): string {
  if (!hint) return '';
  const toBs = (v: unknown): string => String(v).replace(/\//g, '\\').replace(/\\+$/, '');
  const a = toBs(raw);
  const h = toBs(hint);
  if (!h || a.length <= h.length) return '';
  if (a.slice(0, h.length).toLowerCase() !== h.toLowerCase()) return '';
  const rest = a.slice(h.length);
  if (!/^[\\\/\s]/.test(rest)) return '';
  return rest.replace(/^[\\\/\s]+/, '').trim();
}

function icaclsPrincipalCol(lines: string[], aceRe: RegExp): number {
  let principalCol = 0;
  for (const raw of lines) {
    const ind = (raw.match(/^\s*/) || [''])[0].length;
    if (ind <= 0) continue;
    if (!aceRe.test(raw.trim())) continue;
    principalCol = principalCol ? Math.min(principalCol, ind) : ind;
  }
  return principalCol;
}

function principalByColumn(line: string, principalCol: number, aceRe: RegExp): string {
  if (!(principalCol > 0 && principalCol < line.length && /\s/.test(line[principalCol - 1]))) return '';
  const cut = line.slice(principalCol);
  const m2 = aceRe.exec(cut.trim());
  if (!m2) return '';
  return String(m2[1] || '').trim().replace(/:$/, '').trim();
}

function choosePrincipal(line: string, rawPrincipal: string, hint: string, principalCol: number, aceRe: RegExp): string {
  const lead = (line.match(/^\s*/) || [''])[0].length;
  const byCol = lead === 0 ? principalByColumn(line, principalCol, aceRe) : '';
  const byHint = lead === 0 ? stripPathHint(rawPrincipal, hint) : '';
  if (byCol && (!/\s/.test(byCol) || isPlausiblePrincipal(byCol))) return byCol;
  if (byHint && (!/\s/.test(byHint) || isPlausiblePrincipal(byHint))) return byHint;
  return pickPrincipal(rawPrincipal);
}

function acePermsFromGroups(groups: string[]): string {
  const flags = ['I', 'OI', 'CI', 'IO', 'DENY', 'NP'];
  for (const g of groups) {
    if (flags.indexOf(g) !== -1) continue;
    if (/^[A-Z]{1,4}$/.test(g)) return g;
  }
  return '';
}

function updateAclState(
  state: { hasFull: boolean; hasWrite: boolean; anyFull: boolean; hasDeny: boolean; deniedForMe: boolean },
  entry: AclEntry,
  perms: string,
  deny: boolean,
  userName?: string,
): void {
  if (deny) state.hasDeny = true;
  if (!deny && perms === 'F') state.anyFull = true;
  if (!userName || !principalEq(entry.principal, userName)) return;
  entry.mine = true;
  if (deny) { state.deniedForMe = true; return; }
  if (perms === 'F') state.hasFull = true;
  if (perms === 'F' || perms === 'M' || perms === 'W') state.hasWrite = true;
}

export function parseIcacls(stdout: unknown, userName?: string, opts?: { path?: string } | null): AclInfo {
  const text = String(stdout || '');
  const hint = (opts && opts.path) ? String(opts.path) : '';
  const entries: AclEntry[] = [];
  const state = { hasFull: false, hasWrite: false, anyFull: false, hasDeny: false, deniedForMe: false };
  const lines = text.split(/\r?\n/);
  const ACE_RE = /^(.*?)\s*\(([^)]*)\)((?:\([^)]*\))*)$/;
  const principalCol = icaclsPrincipalCol(lines, ACE_RE);

  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    const m = ACE_RE.exec(t);
    if (!m) continue;
    let principal = (m[1] || '').trim().replace(/:$/, '').trim();
    principal = choosePrincipal(line, principal, hint, principalCol, ACE_RE);
    if (!principal) continue;

    const groups = [String(m[2])].concat((m[3] || '').match(/\(([^)]*)\)/g) || [])
      .map((g) => String(g).replace(/[()]/g, '').trim().toUpperCase());
    const deny = groups.indexOf('DENY') !== -1;
    const perms = acePermsFromGroups(groups);
    const entry: AclEntry = { principal, perms, deny };
    entries.push(entry);
    updateAclState(state, entry, perms, deny, userName);
  }

  return { entries, hasFull: state.hasFull, hasWrite: state.hasWrite, anyFull: state.anyFull, hasDeny: state.hasDeny, deniedForMe: state.deniedForMe, raw: text };
}

function diagnoseCoreProblems(x: DiagnoseInput, codes: string[], messages: string[]): void {
  if (x.lockedPaths && x.lockedPaths.length) {
    codes.push('LOCKED');
    messages.push(PROBLEM.LOCKED + '（有 ' + x.lockedPaths.length + ' 个文件被占用）');
  }
  if (x.ownerIsMe === false) {
    codes.push('OWNER');
    messages.push(PROBLEM.OWNER + (x.ownerName ? '（当前所有者：' + x.ownerName + '）' : ''));
  } else if (x.ownerIsMe === null || x.ownerIsMe === undefined) {
    messages.push('无法读取所有者信息（Get-Acl 没有返回结果），' +
      '因此不能判断「所有者是不是你」—— 这不等于有问题。');
  }
}

function diagnoseAclProblems(x: DiagnoseInput, codes: string[], messages: string[]): void {
  const acl = x.acl || {};
  if (acl.deniedForMe) {
    codes.push('DENY');
    messages.push(PROBLEM.DENY);
  }
  if (!(acl.entries && acl.entries.length && !acl.deniedForMe)) return;
  if (!acl.hasWrite && !acl.hasFull) {
    codes.push('NO_WRITE');
    messages.push(PROBLEM.NO_WRITE);
  } else if (x.ownerIsMe === false && !x.isAdmin && codes.indexOf('OWNER') === -1) {
    codes.push('OWNER');
    messages.push(PROBLEM.OWNER + (x.ownerName ? '（当前所有者：' + x.ownerName + '）' : ''));
  }
}

function diagnoseAccessError(x: DiagnoseInput, codes: string[], messages: string[]): void {
  if (!x.accessError) return;
  const e = String(x.accessError);
  if (!/EPERM|EACCES|拒绝访问|Access is denied/i.test(e)) return;
  if (!codes.length) codes.push('UNKNOWN');
  messages.push('访问被拒绝：' + e);
}

function diagnoseRisk(x: DiagnoseInput): string {
  if (!x.isDir) return '这是一个文件，修复只作用于它本身';
  const n = x.childCount;
  return (typeof n === 'number' && n >= 0)
    ? '这是一个目录，修复会作用于它本身及其下全部 ' + n + ' 个条目'
    : '这是一个目录，修复会作用于它本身及其下所有子项（数量未知）';
}

export function diagnose(s?: DiagnoseInput | null): Diagnosis {
  const x = s || {};
  const codes: string[] = [];
  const messages: string[] = [];

  if (!x.exists) {
    return {
      ok: false, codes: ['NOT_EXIST'],
      messages: ['路径不存在或无法访问'],
      needAdmin: false, risk: '无',
      repairPossible: false,
    };
  }

  diagnoseCoreProblems(x, codes, messages);
  diagnoseAclProblems(x, codes, messages);
  diagnoseAccessError(x, codes, messages);

  const needAdmin = !x.isAdmin && (codes.indexOf('OWNER') !== -1 || codes.indexOf('DENY') !== -1);
  if (codes.indexOf('OWNER') !== -1 && !x.isAdmin) messages.push(PROBLEM.ADMIN);

  return {
    ok: codes.length === 0,
    codes,
    messages,
    needAdmin,
    risk: diagnoseRisk(x),
    repairPossible: !!(x.isAdmin || codes.indexOf('OWNER') === -1),
  };
}

export function buildRepairCommands(p?: { path?: string; isDir?: boolean; recursive?: boolean; user?: string } | null): RepairPlan {
  const x = p || {};
  const target = String(x.path || '');
  if (!target) throw new Error('没有指定目标路径');

  const user = String(x.user || '');
  if (!user) throw new Error('没有指定要授权的用户');

  const steps: RepairCommandStep[] = [];
  const recursive = !!x.recursive && !!x.isDir;

  const takeArgs = ['/F', target];
  if (recursive) takeArgs.push('/R', '/D', 'Y');
  steps.push({
    tool: 'takeown', args: takeArgs,
    desc: '把' + (recursive ? '该目录及其所有子项' : '该路径') + '的所有者改为当前用户',
  });

  const grantSpec = user + (recursive ? ':(OI)(CI)F' : ':F');
  const icaclsArgs = [target, '/grant', grantSpec];
  if (recursive) icaclsArgs.push('/T');
  icaclsArgs.push('/Q', '/C');
  steps.push({
    tool: 'icacls', args: icaclsArgs,
    desc: '给' + user + '授予完全控制权限' + (recursive ? '（含全部子项）' : ''),
  });

  return {
    steps,
    note: recursive
      ? '注意：递归模式会改动该目录下每一个条目 —— 只在你确实需要整棵树时使用'
      : '只作用于你选中的这一个路径',
  };
}

export function adviceForRejection(rejection?: { code?: string } | null): { retryable: boolean; advice: string } {
  const code = String((rejection && rejection.code) || '');
  if (code === 'CRITICAL' || code === 'SYSTEM_DIR' || code === 'WINDIR') {
    return {
      retryable: false,
      advice: '这是系统关键目录。即便提权也不建议修改它的权限 —— ' +
              '改错会导致系统更新失败或被安全软件拦截。请换个目标，或直接联系软件作者。',
    };
  }
  return {
    retryable: true,
    advice: '如果确认这是你自己的文件，可以用「权限修复」取得所有权后再试。' +
            '注意：给目录授权会连带其下所有子项。',
  };
}

export { PROBLEM };