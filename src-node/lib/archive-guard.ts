/* 归档安全预检：写入任何字节之前拒绝危险条目（路径穿越、ADS、设备名、压缩炸弹等）。 */

import path = require('path');

const DEVICE_NAMES = new Set<string>([
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
]);

export interface ArchiveLimits {
  maxEntries: number;
  maxDepth: number;
  maxTotalBytes: number;
  maxRatio: number;
  maxEntryBytes: number;
}

export const MAX_ENTRY_PATH_LEN = 4096;
export const MAX_ENTRY_SEGMENT_LEN = 255;

export const DEFAULT_LIMITS: ArchiveLimits = {
  maxEntries: 100000,
  maxDepth: 64,
  maxTotalBytes: 8 * 1024 * 1024 * 1024,
  maxRatio: 1000,
  maxEntryBytes: 2 * 1024 * 1024 * 1024,
};

export interface CodedError extends Error { code?: string; advice?: string }
export interface EntryProblem { code: string; reason: string }
export interface EntryInput {
  name?: unknown;
  isDir?: unknown;
  size?: unknown;
  compressedSize?: unknown;
  isSymlink?: unknown;
  isHardLink?: unknown;
  isSpecial?: unknown;
}
export interface NormalizedEntry { name: string; isDir: boolean; size: number }
export interface InspectResult { ok: true; entries: NormalizedEntry[]; totalBytes: number }

export function err(code: string, message: string, advice?: string): CodedError {
  const e: CodedError = Object.assign(new Error(message), { code });
  if (advice) return Object.assign(e, { advice });
  return e;
}

export function normalizeName(name: unknown): string {
  let s = String(name == null ? '' : name).replace(/\\/g, '/');
  s = s.replace(/^\.\//, '');
  return s;
}

function checkEntrySegment(seg: string, name: string): EntryProblem | null {
  if (seg.length > MAX_ENTRY_SEGMENT_LEN) {
    return { code: 'NAME_TOO_LONG', reason: `条目名分段过长（${seg.length} 字符，上限 ${MAX_ENTRY_SEGMENT_LEN}）：` + name };
  }
  if (/[. ]$/.test(seg)) {
    return { code: 'TRAILING_DOT', reason: '条目名以点或空格结尾（Windows 会截断）：' + name };
  }
  const base = seg.split('.')[0]!.trim().toLowerCase();
  if (DEVICE_NAMES.has(base)) {
    return { code: 'DEVICE_NAME', reason: '条目名是 Windows 保留设备名：' + name };
  }
  if (/[<>"|?*\x00-\x1f]/.test(seg)) {
    return { code: 'ILLEGAL_CHAR', reason: '条目名含 Windows 非法字符（含控制字符）：' + name };
  }
  return null;
}

export function checkEntryName(rawName: unknown): EntryProblem | null {
  const name = normalizeName(rawName);
  if (!name || name === '.' || name === './') return null;
  if (name.length > MAX_ENTRY_PATH_LEN) {
    return { code: 'NAME_TOO_LONG', reason: `条目路径过长（${name.length} 字符，上限 ${MAX_ENTRY_PATH_LEN}）` };
  }

  if (name.startsWith('//')) {
    return { code: 'UNC_PATH', reason: '压缩包含 UNC 网络路径条目：' + name };
  }
  if (/^[a-zA-Z]:/.test(name) || name.startsWith('/')) {
    return { code: 'ABS_PATH', reason: '压缩包含绝对路径条目：' + name };
  }
  const segs = name.split('/');
  if (segs.some((s) => s === '..')) {
    return { code: 'PATH_TRAVERSAL', reason: '压缩包含向上穿越的路径：' + name };
  }
  if (name.includes(':')) {
    return { code: 'ADS', reason: '压缩包含 NTFS 附加数据流（ADS）：' + name };
  }
  for (const seg of segs) {
    if (!seg) continue;
    const bad = checkEntrySegment(seg, name);
    if (bad) return bad;
  }
  return null;
}

interface InspectContext {
  out: NormalizedEntry[];
  seenLower: Map<string, string>;
  fileDirs: Map<string, string>;
  dirLike: Map<string, string>;
  totalBytes: number;
}

function assertEntryKindAndName(raw: EntryInput, rawName: string): void {
  if (raw.isSymlink) throw err('SYMLINK', '压缩包含符号链接条目：' + rawName, '本工具只解压普通文件与目录');
  if (raw.isHardLink) throw err('HARDLINK', '压缩包含硬链接条目：' + rawName, '本工具只解压普通文件与目录');
  if (raw.isSpecial) throw err('SPECIAL_ENTRY', '压缩包含设备/FIFO 等特殊条目：' + rawName, '本工具只解压普通文件与目录');
  const bad = checkEntryName(rawName);
  if (bad) throw err(bad.code, bad.reason, '该压缩包可能被构造过，建议不要解压');
}


function registerEntryName(name: string, raw: EntryInput, rawName: string, ctx: InspectContext): void {
  const lower = name.toLowerCase();
  const seen = ctx.seenLower.get(lower);
  if (seen !== undefined && seen !== name) {
    throw err('CASE_CONFLICT', `压缩包含大小写冲突的条目：${seen} 与 ${rawName}`, 'Windows 上两者会互相覆盖，已拒绝');
  }
  if (seen !== undefined && !raw.isDir && ctx.fileDirs.has(lower)) {
    throw err('DUPLICATE_ENTRY', `压缩包含重复的文件条目：${rawName}`, '同名条目重复出现，无法确定以哪一份为准，已拒绝');
  }
  ctx.seenLower.set(lower, name);
}

function assertNoFileDirConflict(name: string, raw: EntryInput, rawName: string, ctx: InspectContext): void {
  const lower = name.toLowerCase();
  const segs = name.split('/');
  for (let i = 1; i < segs.length; i++) {
    const prefix = segs.slice(0, i).join('/').toLowerCase();
    if (ctx.fileDirs.has(prefix)) {
      throw err('FILE_DIR_CONFLICT', `条目 ${ctx.fileDirs.get(prefix)} 已作为文件，但 ${rawName} 需要它为目录`);
    }
  }
  if (!raw.isDir && ctx.dirLike.has(lower)) {
    throw err('FILE_DIR_CONFLICT', `条目 ${rawName} 是文件，但已有条目需要它为目录`, 'Windows 上无法同时是文件与目录，已拒绝');
  }
  if (raw.isDir && ctx.fileDirs.has(lower)) {
    throw err('FILE_DIR_CONFLICT', `条目 ${rawName} 是目录，但已有条目把它当作文件`, 'Windows 上无法同时是文件与目录，已拒绝');
  }
}

function registerEntryDirs(name: string, raw: EntryInput, ctx: InspectContext): void {
  const lower = name.toLowerCase();
  if (!raw.isDir) ctx.fileDirs.set(lower, name);
  else ctx.dirLike.set(lower, name);
  const segs = name.split('/');
  for (let i = 1; i < segs.length; i++) ctx.dirLike.set(segs.slice(0, i).join('/').toLowerCase(), name);
}

function parseEntrySize(raw: EntryInput, name: string): number {
  const rawSize = raw.size;
  if (typeof rawSize !== 'number' && typeof rawSize !== 'string') {
    throw err('BAD_SIZE', '条目缺少可解析的解压大小：' + name);
  }
  if (typeof rawSize === 'string' && !rawSize.trim()) {
    throw err('BAD_SIZE', '条目解压大小为空：' + name);
  }
  const size = Number(rawSize);
  if (!Number.isFinite(size)) throw err('BAD_SIZE', '条目解压大小不是有限数：' + name);
  if (size < 0) throw err('NEGATIVE_SIZE', '条目声明了负的大小：' + name);
  return size;
}

function assertEntrySizeLimits(raw: EntryInput, name: string, size: number, L: ArchiveLimits, ctx: InspectContext): void {
  if (size > L.maxEntryBytes) {
    throw err('TOO_LARGE', `单条声明解压大小过大（${(size / 1073741824).toFixed(1)} GB，上限 ${(L.maxEntryBytes / 1073741824).toFixed(0)} GB）：` + name,
      '疑似压缩炸弹，已拒绝');
  }
  const csize = Number(raw.compressedSize);
  if (Number.isFinite(csize) && csize > 0 && size > 0) {
    const ratio = size / csize;
    if (ratio > L.maxRatio) {
      throw err('BOMB_RATIO', `条目压缩比异常（${Math.round(ratio)}:1，上限 ${L.maxRatio}:1）：` + name,
        '高度疑似压缩炸弹，已拒绝解压');
    }
  }
  ctx.totalBytes += size;
  if (ctx.totalBytes > L.maxTotalBytes) {
    throw err('TOO_LARGE', `累计解压大小超过上限（${(L.maxTotalBytes / 1073741824).toFixed(0)} GB）`,
      '疑似压缩炸弹，已拒绝');
  }
}

function inspectOneEntry(raw: EntryInput | null | undefined, L: ArchiveLimits, ctx: InspectContext): void {
  if (!raw || typeof raw !== 'object') {
    throw err('BAD_ENTRY', '压缩包条目结构无效（不是对象）');
  }
  const rawName = normalizeName(raw.name);
  assertEntryKindAndName(raw, rawName);
  const segs = rawName.split('/').filter((s) => s !== '' && s !== '.');
  if (!segs.length) return;
  if (segs.length > L.maxDepth) {
    throw err('TOO_DEEP', `目录层级过深（${segs.length} 层，上限 ${L.maxDepth}）：` + rawName);
  }
  const name = segs.join('/');
  registerEntryName(name, raw, rawName, ctx);
  assertNoFileDirConflict(name, raw, rawName, ctx);
  registerEntryDirs(name, raw, ctx);
  let size = 0;
  if (!raw.isDir) {
    size = parseEntrySize(raw, name);
    assertEntrySizeLimits(raw, name, size, L, ctx);
  }
  ctx.out.push({ name: name.replace(/\/+$/, ''), isDir: !!raw.isDir, size });
}

export function inspectEntries(entries: unknown, limits: Partial<ArchiveLimits> = {}): InspectResult {
  const L: ArchiveLimits = Object.assign({}, DEFAULT_LIMITS, limits);
  const list: EntryInput[] = Array.isArray(entries) ? entries as EntryInput[] : [];
  if (list.length > L.maxEntries) {
    throw err('TOO_MANY_ENTRIES', `压缩包条目过多（${list.length} 条，上限 ${L.maxEntries}）`, '请确认来源可信，或在设置中调整限额');
  }
  const ctx: InspectContext = {
    out: [], seenLower: new Map(), fileDirs: new Map(), dirLike: new Map(), totalBytes: 0,
  };
  for (const raw of list) inspectOneEntry(raw, L, ctx);
  return { ok: true, entries: ctx.out, totalBytes: ctx.totalBytes };
}

export function resolveTarget(root: string, relName: string): string {
  const absRoot = path.resolve(root);
  const target = path.resolve(path.join(absRoot, relName));
  const prefix = absRoot.endsWith(path.sep) ? absRoot : absRoot + path.sep;
  if (target !== absRoot && !target.startsWith(prefix)) {
    throw err('ESCAPE', '条目将写到目标目录之外：' + relName, '可能是构造过的压缩包');
  }
  return target;
}

function parseSevenBlock(block: string): EntryInput {
  const fields: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const line of block.split(/\r?\n/)) {
    const split = line.indexOf(' = ');
    if (split < 1) throw err('BAD_LISTING', '无法安全解析压缩包目录');
    const key = line.slice(0, split);
    if (Object.prototype.hasOwnProperty.call(fields, key)) throw err('BAD_LISTING', '压缩包目录含重复字段');
    fields[key] = line.slice(split + 3);
  }
  const attrs = fields.Attributes || '';
  const isDir = fields.Folder === '+' || /^D/.test(attrs);
  const size = Number(fields.Size);
  if (!fields.Path || (!isDir && (!/^\d+$/.test(fields.Size || '') || !Number.isSafeInteger(size)))) {
    throw err('BAD_LISTING', '压缩包条目缺少有效路径或大小');
  }
  return {
    name: fields.Path, isDir, size: isDir ? 0 : size,
    compressedSize: /^\d+$/.test(fields['Packed Size'] || '') ? Number(fields['Packed Size']) : undefined,
    isSymlink: !!fields['Symbolic Link'] || /(^|\s)l[rwx-]{9}/.test(attrs),
    isHardLink: !!fields['Hard Link'], isSpecial: fields.Anti === '+',
  };
}

export function inspectSevenListing(text: unknown, archiveBytes: number, limits: Partial<ArchiveLimits> = {}): InspectResult {
  const entries: EntryInput[] = [];
  for (const block of String(text).trim().split(/\r?\n\s*\r?\n/)) {
    if (block.trim()) entries.push(parseSevenBlock(block));
  }
  const verdict = inspectEntries(entries, limits);
  const cap: ArchiveLimits = { ...DEFAULT_LIMITS, ...limits };
  if (archiveBytes > 0 && verdict.totalBytes / archiveBytes > cap.maxRatio) {
    throw err('BOMB_RATIO', '压缩包累计压缩比异常，已拒绝解压');
  }
  return verdict;
}