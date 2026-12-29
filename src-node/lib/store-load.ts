import fs = require('fs');
import path = require('path');
import storeShape = require('./store-shape');
import storeMigrations = require('./store-migrations');
import storePersist = require('./store-persist');

export type StoreRecord = Record<string, unknown>;

export interface LoadResult {
  data: StoreRecord;
  loadFailed: boolean;
  corruptCopy: string | null;
  futureVersion: number;
  fixed: string[];
  readOnly: boolean;
  error: Error | null;
}

function cloneDefaults(defaults: unknown): StoreRecord {
  try {
    const parsed: unknown = JSON.parse(JSON.stringify(defaults || {}));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as StoreRecord;
    return {};
  } catch (e) {
    if (defaults && typeof defaults === 'object' && !Array.isArray(defaults)) {
      return Object.assign({}, defaults as StoreRecord);
    }
    return {};
  }
}

export function safeReviver(k: string, v: unknown): unknown {
  if (k === '__proto__' || k === 'constructor' || k === 'prototype') return undefined;
  return v;
}

function backupCorrupt(file: string): string | null {
  try {
    const raw = fs.readFileSync(file);
    const stamp = new Date().toISOString().replace(/[:T.]/g, '-').slice(0, 23);
    const bak = file + '.corrupt-' + stamp + '.json';
    fs.writeFileSync(bak, raw);
    pruneCorruptBackups(file, 3);
    return bak;
  } catch (e) {
    return null;
  }
}

function pruneCorruptBackups(file: string, keep: number): void {
  const dir = path.dirname(file);
  const prefix = path.basename(file) + '.corrupt-';
  let names: string[];
  try { names = fs.readdirSync(dir); } catch (e) { return; }
  const entries: { p: string; m: number }[] = [];
  for (const name of names) {
    if (!name.startsWith(prefix)) continue;
    const p = path.join(dir, name);
    try { entries.push({ p, m: fs.statSync(p).mtimeMs }); } catch (e) { /* 已消失 */ }
  }
  entries.sort((a, b) => b.m - a.m);
  for (const ent of entries.slice(keep)) {
    try { fs.unlinkSync(ent.p); } catch (e) { /* 被占用就留给下次 */ }
  }
}

function corruptLoadResult(file: string, fallback: StoreRecord, e: unknown): LoadResult {
  return {
    data: fallback,
    loadFailed: true,
    corruptCopy: backupCorrupt(file),
    futureVersion: 0,
    fixed: [],
    readOnly: false,
    error: e instanceof Error ? e : new Error(String(e)),
  };
}

function loadBulkSidecar(bulkFile: string, fallback: StoreRecord): { bulk: StoreRecord | null; errorResult: LoadResult | null } {
  try {
    const rawBulk = fs.readFileSync(bulkFile, 'utf8');
    const parsedBulk: unknown = JSON.parse(rawBulk, safeReviver);
    if (!parsedBulk || typeof parsedBulk !== 'object' || Array.isArray(parsedBulk)) {
      throw new Error('侧车数据根不是对象');
    }
    return { bulk: parsedBulk as StoreRecord, errorResult: null };
  } catch (e) {
    const code = e && typeof e === 'object' && 'code' in e ? (e as { code?: unknown }).code : undefined;
    if (code === 'ENOENT') return { bulk: null, errorResult: null };
    return { bulk: null, errorResult: corruptLoadResult(bulkFile, fallback, e) };
  }
}

function applyBulkKeys(migration: { data: StoreRecord | null }, bulk: StoreRecord): void {
  if (!migration.data) return;
  for (const key of storePersist.BULK_KEYS) {
    if (Object.prototype.hasOwnProperty.call(bulk, key)) migration.data[key] = bulk[key];
  }
}

export function loadWithRecovery(file: string, defaults: StoreRecord): LoadResult {
  const fallback = cloneDefaults(defaults);
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'), safeReviver);
    const migration = storeMigrations.migrateStore(parsed);
    if (!migration.ok || !migration.data) throw new Error('数据文件根不是对象');

    const bulkRead = loadBulkSidecar(storePersist.bulkFileOf(file), fallback);
    if (bulkRead.errorResult) return bulkRead.errorResult;
    if (bulkRead.bulk) applyBulkKeys(migration, bulkRead.bulk);

    const shape = storeShape.sanitizeStoreShape(migration.data, defaults);
    if (!shape.data) throw new Error('数据文件根不是对象');
    return {
      data: shape.data,
      loadFailed: !!migration.readOnly,
      corruptCopy: null,
      futureVersion: migration.readOnly ? migration.fromVersion : 0,
      fixed: shape.fixed || [],
      readOnly: !!migration.readOnly,
      error: null,
    };
  } catch (e) {
    const code = e && typeof e === 'object' && 'code' in e ? (e as { code?: unknown }).code : undefined;
    if (code === 'ENOENT') {
      return {
        data: fallback, loadFailed: false, corruptCopy: null,
        futureVersion: 0, fixed: [], readOnly: false, error: null,
      };
    }
    return corruptLoadResult(file, fallback, e);
  }
}

export function assertWritable(loadFailed: boolean, futureVersion: number): void {
  if (!loadFailed) return;
  throw new Error(futureVersion
    ? '数据文件来自更高版本（v' + futureVersion + '），当前程序只读，请升级后再修改'
    : '数据文件损坏，当前已停止写入；请修复或删除数据文件后重启');
}

export function getOwnPath(obj: unknown, key: unknown, def: unknown): unknown {
  if (typeof key !== 'string' || !key) return def;
  let cur: unknown = obj;
  for (const p of key.split('.')) {
    if (!p || p === '__proto__' || p === 'constructor' || p === 'prototype') return def;
    if (cur == null || typeof cur !== 'object' || !Object.prototype.hasOwnProperty.call(cur, p)) return def;
    cur = (cur as StoreRecord)[p];
  }
  return cur === undefined ? def : cur;
}