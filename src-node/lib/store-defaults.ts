export interface DefaultStore {
  schemaVersion: number;
  settings: Record<string, unknown>;
  favorites: unknown[];
  recents: unknown[];
  recentsPinned: unknown[];
  quicklaunch: unknown[];
  commands: unknown[];
  clipHistory: unknown[];
  notes: unknown[];
  autostartBackup: unknown[];
  opHistory: unknown[];
  calcHistory: unknown[];
  [key: string]: unknown;
}

export function makeDefaultStore(schemaVersion?: number): DefaultStore {
  return {
    schemaVersion: schemaVersion as number,
    settings: {},
    favorites: [],
    recents: [],
    recentsPinned: [],
    quicklaunch: [],
    commands: [],
    clipHistory: [],
    notes: [],
    autostartBackup: [],
    opHistory: [],
    calcHistory: [],
  };
}

export function typeOfKey(key: string): 'array' | 'object' | 'scalar' {
  const v = makeDefaultStore(0)[key];
  if (Array.isArray(v)) return 'array';
  if (v && typeof v === 'object') return 'object';
  return 'scalar';
}