/* store 数据文件的结构规整（纯函数）。 */

import { normalize as normalizeSuperDrop } from './super-drop-prefs';
import { normalize as normalizeTray } from './tray-actions';

export interface SanitizeResult {
  data: Record<string, unknown> | null;
  fixed: string[];
}

function defaultFor(value: unknown): unknown {
  if (Array.isArray(value)) return [];
  if (value && typeof value === 'object') return {};
  return value;
}

function fixEntry(out: Record<string, unknown>, defs: Record<string, unknown>, k: string, fixed: string[]): void {
  if (!Object.prototype.hasOwnProperty.call(out, k)) {
    out[k] = defaultFor(defs[k]);
    return;
  }
  const v = out[k];
  if (Array.isArray(defs[k])) {
    if (!Array.isArray(v)) { fixed.push(k); out[k] = []; }
    return;
  }
  if (defs[k] === null || typeof defs[k] !== 'object') {
    if (typeof v !== typeof defs[k]) { fixed.push(k); out[k] = defs[k]; }
    return;
  }
  if (v === null || typeof v !== 'object' || Array.isArray(v)) {
    fixed.push(k);
    out[k] = {};
  }
}

function normalizeObjectPref(
  settings: Record<string, unknown>,
  fixed: string[],
  key: string,
  normalize: (raw: unknown) => unknown,
): void {
  const pathKey = 'settings.' + key;
  if (!Object.prototype.hasOwnProperty.call(settings, key)) return;
  const raw = settings[key];
  const clean = normalize(raw);
  if (JSON.stringify(raw) !== JSON.stringify(clean)) {
    fixed.push(pathKey);
    settings[key] = clean;
  }
}

function normalizeSettings(out: Record<string, unknown>, fixed: string[]): void {
  const s = out.settings;
  if (!s || typeof s !== 'object' || Array.isArray(s)) return;
  const settings = s as Record<string, unknown>;
  if (Object.prototype.hasOwnProperty.call(settings, 'prefs')) {
    const p = settings.prefs;
    if (p === null || typeof p !== 'object' || Array.isArray(p)) {
      fixed.push('settings.prefs');
      settings.prefs = {};
    }
  }
  normalizeObjectPref(settings, fixed, 'superDropApps', normalizeSuperDrop);
  normalizeObjectPref(settings, fixed, 'trayActions', normalizeTray);
}

export function sanitizeStoreShape(parsed: unknown, defaults: unknown): SanitizeResult {
  const fixed: string[] = [];
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { data: null, fixed: ['<root>'] };
  }
  const out: Record<string, unknown> = Object.assign({}, parsed as Record<string, unknown>);
  const defs: Record<string, unknown> = defaults && typeof defaults === 'object' && !Array.isArray(defaults)
    ? defaults as Record<string, unknown>
    : {};
  for (const k of Object.keys(defs)) fixEntry(out, defs, k, fixed);
  normalizeSettings(out, fixed);
  return { data: out, fixed };
}