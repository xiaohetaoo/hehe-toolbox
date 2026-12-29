'use strict';
/* 启动状态落地（渲染层，TypeScript 源）。 */
(function () {
  interface Hooks {
    keepAlive?: (v: unknown) => void;
    user?: (v: UserData) => void;
    recentsPinned?: (v: string[]) => void;
    danger?: (v: DangerData) => void;
  }
  interface UserData { favorites: string[]; recents: string[]; hotkeys: Record<string, unknown>; toolOrder: Record<string, unknown> }
  interface CapInfo { id: string; [key: string]: unknown }
  interface DangerPayload { caps?: unknown; enabled?: unknown; toolCaps?: unknown }
  interface DangerData { enabled: unknown[]; info: Record<string, CapInfo>; toolCaps: Record<string, unknown> }
  interface SettingsObj { prefs: Record<string, unknown>; hotkeys: Record<string, unknown> }
  interface Snapshot {
    ok?: unknown;
    keepAlive?: unknown;
    settings?: unknown;
    favorites?: unknown;
    recents?: unknown;
    hiddenTools?: unknown;
    toolOrder?: unknown;
    recentsPinned?: unknown;
    danger?: DangerousSnapshot;
  }
  interface DangerousSnapshot extends DangerPayload { caps?: unknown }
  const objectOr = <T>(value: unknown, fallback: T): T => (value && typeof value === 'object' && !Array.isArray(value)) ? value as T : fallback;
  const stringList = (value: unknown): string[] => (Array.isArray(value) ? value : []).filter((x): x is string => typeof x === 'string');
  function userData(fav: unknown, rec: unknown, hotkeys: unknown, toolOrder: unknown): UserData {
    return {
      favorites: stringList(fav), recents: stringList(rec),
      hotkeys: objectOr<Record<string, unknown>>(hotkeys, {}),
      toolOrder: objectOr<Record<string, unknown>>(toolOrder, {}),
    };
  }
  function danger(payload: DangerPayload | null | undefined): DangerData {
    if (!payload || typeof payload !== 'object') return { enabled: [], info: {}, toolCaps: {} };
    const info: Record<string, CapInfo> = {};
    for (const c of (Array.isArray(payload.caps) ? payload.caps : [])) {
      const cap = c as CapInfo | null;
      if (cap && typeof cap.id === 'string') info[cap.id] = cap;
    }
    return {
      enabled: Array.isArray(payload.enabled) ? payload.enabled : [],
      info, toolCaps: objectOr<Record<string, unknown>>(payload.toolCaps, {}),
    };
  }
  function validSnapshot(snap: Snapshot | null | undefined): SettingsObj | null {
    if (!snap || snap.ok !== true) return null;
    const settings = objectOr<SettingsObj | null>(snap.settings, null);
    if (!settings || !objectOr<Record<string, unknown> | null>(settings.prefs, null) || !objectOr<Record<string, unknown> | null>(settings.hotkeys, null)) return null;
    if (!Array.isArray(snap.favorites) || !Array.isArray(snap.recents)) return null;
    if (!Array.isArray(snap.hiddenTools)) return null;
    if (!objectOr<Record<string, unknown> | null>(snap.toolOrder, null)) return null;
    const d = objectOr<DangerousSnapshot | null>(snap.danger, null);
    if (!d || !Array.isArray(d.caps) || !Array.isArray(d.enabled) || !objectOr<Record<string, unknown> | null>(d.toolCaps, null)) return null;
    return settings;
  }
  function applySnapshotHooks(snap: Snapshot, settings: SettingsObj, hooks: Hooks | null | undefined): void {
    const h = hooks || {};
    if (typeof h.keepAlive === 'function') h.keepAlive(snap.keepAlive);
    const prefs = window.Prefs as (typeof window.Prefs & { applyFromStore?: (v: unknown) => void }) | undefined;
    if (prefs && typeof prefs.applyFromStore === 'function') prefs.applyFromStore(settings.prefs);
    if (typeof h.user === 'function') h.user(userData(snap.favorites, snap.recents, settings.hotkeys, snap.toolOrder));
    if (typeof h.recentsPinned === 'function') h.recentsPinned(stringList(snap.recentsPinned));
    if (typeof h.danger === 'function') h.danger(danger(snap.danger));
    const menu = window.CardMenu as { setHiddenList?: (v: unknown) => void } | undefined;
    if (menu && typeof menu.setHiddenList === 'function') menu.setHiddenList(snap.hiddenTools);
  }
  function snapshot(snap: Snapshot | null | undefined, hooks?: Hooks | null): boolean {
    const settings = validSnapshot(snap);
    if (!settings || !snap) return false;
    applySnapshotHooks(snap, settings, hooks);
    return true;
  }
  Object(window).BootApply = { userData, danger, snapshot };
})();
