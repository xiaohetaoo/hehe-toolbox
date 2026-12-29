/* 启动快照的纯逻辑构建器（TypeScript 源）。 */
export type SnapshotGetter = (key: string, def: unknown) => unknown;
export interface SnapshotOpts {
  get?: SnapshotGetter;
  capIds?: string[];
  capName?: (id: string) => string;
  capDesc?: (id: string) => string;
  isEnabled?: (id: string) => boolean;
  toolCaps?: Record<string, string[]>;
  health?: Record<string, unknown> | null;
}
export interface CapInfo { id: string; name: string; desc: string; enabled: boolean }
export interface ToolCapsInfo { caps: string[]; enabled: boolean }
export interface BootSnapshot {
  ok: true;
  keepAlive: unknown;
  lang: string | null;
  health: Record<string, unknown> | null;
  settings: { prefs: Record<string, unknown>; hotkeys: Record<string, unknown> };
  favorites: unknown[];
  recents: unknown[];
  recentsPinned: unknown[];
  toolOrder: Record<string, unknown>;
  hiddenTools: unknown[];
  danger: { caps: CapInfo[]; enabled: string[]; toolCaps: Record<string, ToolCapsInfo> };
}
export interface SnapshotHandlerDeps {
  get?: SnapshotGetter;
  capIds?: string[];
  caps?: Record<string, { name?: string; desc?: string }>;
  isEnabled?: (id: string) => boolean;
  toolCaps?: Record<string, string[]>;
  health?: (() => Record<string, unknown>) | Record<string, unknown> | null;
}

function objectOr(value: unknown, fallback: Record<string, unknown>): Record<string, unknown> {
  return (value && typeof value === 'object' && !Array.isArray(value)) ? value as Record<string, unknown> : fallback;
}
function arrayOr(value: unknown, fallback: unknown[]): unknown[] {
  return Array.isArray(value) ? value : fallback;
}

export function buildSnapshot(opts?: SnapshotOpts | null): BootSnapshot {
  const o = opts || {};
  const get: SnapshotGetter = typeof o.get === 'function' ? o.get : (_key, def) => def;
  const capIds = Array.isArray(o.capIds) ? o.capIds.filter((id) => typeof id === 'string') : [];
  const isEnabled = typeof o.isEnabled === 'function' ? o.isEnabled : () => false;
  const capName = typeof o.capName === 'function' ? o.capName : (id: string) => id;
  const capDesc = typeof o.capDesc === 'function' ? o.capDesc : () => '';

  const caps: CapInfo[] = capIds.map((id) => ({ id, name: capName(id), desc: capDesc(id), enabled: !!isEnabled(id) }));
  const enabled = caps.filter((c) => c.enabled).map((c) => c.id);

  const toolCaps: Record<string, ToolCapsInfo> = {};
  const rawToolCaps = objectOr(o.toolCaps, {});
  for (const [toolId, list] of Object.entries(rawToolCaps)) {
    const capsOfTool = Array.isArray(list) ? (list as unknown[]).filter((id): id is string => typeof id === 'string') : [];
    toolCaps[toolId] = { caps: capsOfTool, enabled: capsOfTool.some((id) => !!isEnabled(id)) };
  }
  const rawLang = get('settings.lang', null);
  const lang = (typeof rawLang === 'string' && rawLang) ? rawLang : null;
  const health = (o.health && typeof o.health === 'object' && !Array.isArray(o.health)) ? o.health : null;

  return {
    ok: true,
    keepAlive: get('settings.keepAlive', 6),
    lang,
    health,
    settings: {
      prefs: objectOr(get('settings.prefs', null), {}),
      hotkeys: objectOr(get('settings.hotkeys', null), {}),
    },
    favorites: arrayOr(get('favorites', []), []),
    recents: arrayOr(get('recents', []), []),
    recentsPinned: arrayOr(get('recentsPinned', []), []),
    toolOrder: objectOr(get('toolOrder', null), {}),
    hiddenTools: arrayOr(get('hiddenTools', []), []),
    danger: { caps, enabled, toolCaps },
  };
}

export function handler(deps?: SnapshotHandlerDeps | null): () => BootSnapshot {
  const d = deps || {};
  return () => buildSnapshot({
    get: d.get,
    capIds: d.capIds,
    capName: (id) => (d.caps && d.caps[id] && d.caps[id].name) || id,
    capDesc: (id) => (d.caps && d.caps[id] && d.caps[id].desc) || '',
    isEnabled: d.isEnabled,
    toolCaps: d.toolCaps,
    health: d.health && typeof d.health === 'function' ? d.health() : d.health,
  });
}
