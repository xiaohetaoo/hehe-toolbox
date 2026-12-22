/* store 数据文件的结构规整（纯函数）。 */

import { normalize as normalizeSuperDrop } from './super-drop-prefs';
import { normalize as normalizeTray } from './tray-actions';

export interface SanitizeResult {
  data: Record<string, unknown> | null;
  fixed: string[];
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
  for (const k of Object.keys(defs)) {
    const isArr = Array.isArray(defs[k]);
    const has = Object.prototype.hasOwnProperty.call(out, k);
    if (!has) {
      const defVal = defs[k];
      out[k] = Array.isArray(defVal) ? [] : (defVal && typeof defVal === 'object' ? {} : defVal);
      continue;
    }
    const v = out[k];
    if (isArr) {
      if (!Array.isArray(v)) { fixed.push(k); out[k] = []; }
    } else if (defs[k] === null || typeof defs[k] !== 'object') {
      if (typeof v !== typeof defs[k]) { fixed.push(k); out[k] = defs[k]; }
    } else if (v === null || typeof v !== 'object' || Array.isArray(v)) {
      fixed.push(k);
      out[k] = {};
    }
  }
  const s = out.settings;
  if (s && typeof s === 'object' && !Array.isArray(s)) {
    const settings = s as Record<string, unknown>;
    if (Object.prototype.hasOwnProperty.call(settings, 'prefs')) {
      const p = settings.prefs;
      if (p === null || typeof p !== 'object' || Array.isArray(p)) {
        fixed.push('settings.prefs');
        settings.prefs = {};
      }
    }
    if (Object.prototype.hasOwnProperty.call(settings, 'superDropApps')) {
      const raw = settings.superDropApps;
      const clean = normalizeSuperDrop(raw);
      if (JSON.stringify(raw) !== JSON.stringify(clean)) {
        fixed.push('settings.superDropApps');
        settings.superDropApps = clean;
      }
    }
    if (Object.prototype.hasOwnProperty.call(settings, 'trayActions')) {
      const raw = settings.trayActions;
      const clean = normalizeTray(raw);
      if (JSON.stringify(raw) !== JSON.stringify(clean)) {
        fixed.push('settings.trayActions');
        settings.trayActions = clean;
      }
    }
  }
  return { data: out, fixed };
}