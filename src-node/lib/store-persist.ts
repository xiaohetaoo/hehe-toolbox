import fs = require('fs');
import fsp = require('fs/promises');
import crypto = require('crypto');

export type StoreRecord = Record<string, unknown>;

export interface SplitStore {
  main: StoreRecord;
  bulk: StoreRecord;
}

export interface StoreWriterOptions {
  getFile: (() => string) | string;
  getData: () => unknown;
  debounceMs?: number;
  onError?: (e: Error) => void;
}

export interface StoreWriter {
  flush: () => Promise<void>;
  schedule: () => void;
  flushSync: () => void;
  cancelPending: () => void;
}

export const BULK_KEYS: readonly string[] = ['clipHistory', 'notes', 'opHistory'];
export const DEFAULT_DEBOUNCE_MS = 350;

export function bulkFileOf(file: string): string {
  return file.replace(/\.json$/i, '') + '.bulk.json';
}

export function splitStore(data: unknown): SplitStore {
  const main: StoreRecord = {};
  const bulk: StoreRecord = {};
  const src: StoreRecord = data && typeof data === 'object' && !Array.isArray(data) ? data as StoreRecord : {};
  for (const key of Object.keys(src)) {
    if (BULK_KEYS.includes(key)) bulk[key] = src[key];
    else main[key] = src[key];
  }
  return { main, bulk };
}

function tmpPathFor(file: string): string {
  return file + '.tmp-' + process.pid + '-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex');
}

function dropTmp(tmp: string): void {
  try { fs.unlinkSync(tmp); } catch (e) { /* 已不存在 */ }
}

function writeSyncAtomic(file: string, text: string): void {
  const tmp = tmpPathFor(file);
  try {
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  } catch (e) {
    dropTmp(tmp);
    throw e;
  }
}

async function writeAsyncAtomic(file: string, text: string, isStale: () => boolean): Promise<boolean> {
  const tmp = tmpPathFor(file);
  try {
    await fsp.writeFile(tmp, text);
    if (isStale()) { dropTmp(tmp); return false; }
    fs.renameSync(tmp, file);
    return true;
  } catch (e) {
    dropTmp(tmp);
    throw e;
  }
}

export function createStoreWriter(opts: StoreWriterOptions): StoreWriter {
  const resolveFile = (): string => {
    const f = typeof opts.getFile === 'function' ? opts.getFile() : opts.getFile;
    if (typeof f !== 'string' || !f) throw new Error('store file path missing');
    return f;
  };
  const debounceMs = typeof opts.debounceMs === 'number' ? opts.debounceMs : DEFAULT_DEBOUNCE_MS;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let epoch = 0;
  let dirty = false;
  let pumping: Promise<void> | null = null;
  const waiters: { resolve: () => void; reject: (e: Error) => void }[] = [];

  function snapshots(): { main: string; bulk: string } {
    const split = splitStore(opts.getData());
    return { main: JSON.stringify(split.main), bulk: JSON.stringify(split.bulk) };
  }

  async function pumpOnce(file: string, myEpoch: number): Promise<void> {
    const snap = snapshots();
    if (myEpoch !== epoch) return;
    const okBulk = await writeAsyncAtomic(bulkFileOf(file), snap.bulk, () => myEpoch !== epoch);
    if (!okBulk || myEpoch !== epoch) return;
    await writeAsyncAtomic(file, snap.main, () => myEpoch !== epoch);
  }

  function pump(): Promise<void> {
    if (pumping) return pumping;
    pumping = (async () => {
      let lastErr: Error | null = null;
      while (dirty) {
        dirty = false;
        const myEpoch = epoch;
        try {
          await pumpOnce(resolveFile(), myEpoch);
        } catch (e) {
          lastErr = e instanceof Error ? e : new Error(String(e));
        }
      }
      pumping = null;
      const list = waiters.splice(0);
      for (const w of list) {
        if (lastErr) w.reject(lastErr);
        else w.resolve();
      }
    })();
    return pumping;
  }

  function flush(): Promise<void> {
    if (timer) { clearTimeout(timer); timer = null; }
    dirty = true;
    return new Promise<void>((resolve, reject) => {
      waiters.push({ resolve, reject });
      pump();
    });
  }

  function schedule(): void {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      flush().catch((e: unknown) => {
        const err = e instanceof Error ? e : new Error(String(e));
        if (typeof opts.onError === 'function') {
          try { opts.onError(err); } catch (e2) { /* 忽略回调异常 */ }
        }
      });
    }, debounceMs);
  }

  function flushSync(): void {
    if (timer) { clearTimeout(timer); timer = null; }
    dirty = false;
    epoch++;
    const file = resolveFile();
    const snap = snapshots();
    writeSyncAtomic(bulkFileOf(file), snap.bulk);
    writeSyncAtomic(file, snap.main);
  }

  function cancelPending(): void {
    if (timer) { clearTimeout(timer); timer = null; }
    dirty = false;
  }

  return { flush, schedule, flushSync, cancelPending };
}