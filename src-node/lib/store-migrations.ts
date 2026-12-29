export type StoreRecord = Record<string, unknown>;

export const CURRENT_SCHEMA_VERSION = 1;

export interface MigrateOneResult {
  data: StoreRecord;
  to: number;
  changed: boolean;
}

export interface MigrateStoreResult {
  ok: boolean;
  data: StoreRecord | null;
  fromVersion: number;
  toVersion: number;
  migrated: boolean;
  readOnly: boolean;
  reason?: string;
}

export function migrateOne(data: StoreRecord, from: number): MigrateOneResult {
  const next: StoreRecord = Object.assign({}, data);
  if (from === 0) {
    next.schemaVersion = 1;
    return { data: next, to: 1, changed: true };
  }
  return { data: next, to: from, changed: false };
}

export function migrateStore(raw: unknown): MigrateStoreResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false, data: null, fromVersion: 0, toVersion: CURRENT_SCHEMA_VERSION,
      migrated: false, readOnly: false, reason: 'root',
    };
  }
  const rawObj = raw as StoreRecord;
  const rawVersion = rawObj.schemaVersion;
  let from = 0;
  if (rawVersion !== undefined) {
    if (typeof rawVersion !== 'number' || !Number.isInteger(rawVersion) || rawVersion < 0) {
      from = 0;
    } else {
      from = rawVersion;
    }
  }

  if (from > CURRENT_SCHEMA_VERSION) {
    return {
      ok: true, data: rawObj, fromVersion: from, toVersion: CURRENT_SCHEMA_VERSION,
      migrated: false, readOnly: true, reason: 'future',
    };
  }

  let data: StoreRecord = rawObj;
  let to = from;
  let migrated = false;
  while (to < CURRENT_SCHEMA_VERSION) {
    const step = migrateOne(data, to);
    if (step.to === to) {
      data = Object.assign({}, data, { schemaVersion: CURRENT_SCHEMA_VERSION });
      to = CURRENT_SCHEMA_VERSION;
      migrated = true;
      break;
    }
    data = step.data;
    to = step.to;
    migrated = migrated || step.changed;
  }

  if (data.schemaVersion !== CURRENT_SCHEMA_VERSION) {
    data = Object.assign({}, data, { schemaVersion: CURRENT_SCHEMA_VERSION });
    migrated = true;
  }

  return {
    ok: true, data, fromVersion: from, toVersion: CURRENT_SCHEMA_VERSION,
    migrated, readOnly: false,
  };
}