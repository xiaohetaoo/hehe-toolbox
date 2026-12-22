/* 超级拖拽「每种格式默认用哪个软件打开」偏好：归一化与校验。 */

export const KEY = 'settings.superDropApps';
export const SYSTEM = '__system__';
export const CUSTOM = '__custom__';

const APP_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const PATH_RE = /^(?:[A-Za-z]:[\\/]|\\\\)/;
const EXE_RE = /\.(?:exe|com)$/i;

export interface CustomApp { type: 'custom'; path: string; name: string }
export interface KindLike {
  id?: string;
  appId?: string;
  altApps?: string[];
  risk?: string;
  unsafeDefault?: boolean;
}
export type PrefValue = string | CustomApp;
export type PrefMap = Record<string, PrefValue>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function isSystem(value: unknown): boolean {
  return value === SYSTEM;
}

export function isCustom(value: unknown): value is CustomApp {
  if (!isRecord(value)) return false;
  return value.type === 'custom'
    && typeof value.path === 'string'
    && value.path.length <= 1024
    && PATH_RE.test(value.path)
    && EXE_RE.test(value.path)
    && typeof value.name === 'string'
    && value.name.trim().length > 0
    && value.name.length <= 80;
}

export function custom(pathValue: unknown, name?: unknown): CustomApp {
  const p = String(pathValue || '');
  const base = p.split(/[\\/]/).pop() || '程序';
  const n = String(name || base.replace(/\.(?:exe|com)$/i, '')).trim().slice(0, 80) || '程序';
  return { type: 'custom', path: p, name: n };
}

export function normalize(raw: unknown): PrefMap {
  const out: PrefMap = {};
  if (!isRecord(raw)) return out;
  for (const kindId of Object.keys(raw)) {
    if (!APP_ID_RE.test(kindId)) continue;
    const value = raw[kindId];
    if (typeof value === 'string') {
      if (value === SYSTEM || APP_ID_RE.test(value)) out[kindId] = value;
      continue;
    }
    if (isCustom(value)) out[kindId] = custom(value.path, value.name);
  }
  return out;
}

export function get(map: unknown, kindId: string): PrefValue | null {
  const m = normalize(map);
  return Object.prototype.hasOwnProperty.call(m, kindId) ? m[kindId]! : null;
}

export function set(map: unknown, kindId: unknown, value: unknown, recommendedId?: string): PrefMap {
  const out = normalize(map);
  const id = String(kindId || '');
  if (!APP_ID_RE.test(id)) return out;
  if (!value || (typeof value === 'string' && value === recommendedId)) {
    delete out[id];
    return out;
  }
  if (typeof value === 'string') {
    if (value === SYSTEM || APP_ID_RE.test(value)) out[id] = value;
    return out;
  }
  if (isCustom(value)) out[id] = custom(value.path, value.name);
  return out;
}

export function appIds(kind: KindLike | null | undefined): string[] {
  const out: string[] = [];
  if (kind && kind.appId) out.push(kind.appId);
  for (const id of ((kind && kind.altApps) || [])) {
    if (id && out.indexOf(id) === -1) out.push(id);
  }
  return out;
}

export function isAllowed(kind: KindLike | null | undefined, value: unknown): boolean {
  return !!value && typeof value === 'string' && appIds(kind).indexOf(value) !== -1;
}

export function canChoose(kind: KindLike | null | undefined): boolean {
  return !!kind && kind.risk !== 'script' && kind.risk !== 'executable'
    && kind.id !== 'archive' && kind.id !== 'folder';
}

export function isValidFor(kind: KindLike | null | undefined, value: unknown): boolean {
  if (!canChoose(kind)) return false;
  if (typeof value === 'string') {
    if (value === SYSTEM) return !kind!.unsafeDefault;
    return isAllowed(kind, value);
  }
  return isCustom(value);
}


export function normalizeStoreWrite(key: unknown, value: unknown): unknown {
  const parts = String(key).split('.');
  if (parts[0] !== 'settings' || parts[1] !== 'superDropApps') return value;
  if (parts.length !== 2) {
    throw Object.assign(new Error('该存储路径由主进程管理，不能从页面修改'), { code: 'STORE_KEY_SUB' });
  }
  return normalize(value);
}