/* FFmpeg / FFprobe 定位与状态缓存（TypeScript 源）。 */
import path = require('path');
import profiler = require('./startup-profiler');
interface FsLike { existsSync(p: string): boolean }
interface SpawnResult { stdout?: string | null }
interface LocatorDeps {
  storeGet: (key: string, def?: unknown) => unknown;
  binDir: () => string;
  fs: FsLike;
  spawnSync: (cmd: string, args: string[], opts: { windowsHide: boolean; timeout: number; encoding: string }) => SpawnResult;
  version?: string | (() => string);
  ttlMs?: number;
  now?: () => number;
}
const APP_VERSION = (() => { try { return String((require('../package.json') as { version?: unknown }).version || '0'); } catch (e) { return '0'; } })();
export function makeProgressGate(minMs = 80, minDelta = 1.5): (pct: number) => boolean {
  let lastAt = 0, lastPct = -1;
  return function allow(pct: number): boolean {
    const now = Date.now();
    if (lastAt && now - lastAt < minMs && pct - lastPct < minDelta) return false;
    lastAt = now;
    lastPct = pct;
    return true;
  };
}
export function makeMediaLocator(deps: LocatorDeps): {
  findFfmpeg: () => string | null;
  findFfprobe: () => string | null;
  invalidate: () => void;
  cachedStatus: (maxAgeMs?: number) => unknown;
  rememberStatus: (data: unknown) => void;
  stats: () => unknown;
} {
  const { storeGet, binDir, fs, spawnSync, version, ttlMs, now } = deps;
  const cache = profiler.createProbeCache<string | null>({
    version: typeof version === 'function' ? version : (typeof version === 'string' ? version : APP_VERSION),
    ttlMs: Number.isFinite(ttlMs) ? Number(ttlMs) : 60000,
    maxEntries: 16,
    now: typeof now === 'function' ? now : undefined,
  });
  let statusCache: { at: number; data: unknown } | null = null;
  function whereExe(name: string): string | null {
    try {
      const r = spawnSync('where', [name], { windowsHide: true, timeout: 5000, encoding: 'utf8' });
      const ext = name.toLowerCase().endsWith('.exe') ? '' : '.exe';
      const p = (r.stdout || '').split(/\r?\n/).find((l) => l.trim().toLowerCase().endsWith(name.toLowerCase() + ext));
      return p ? p.trim() : null;
    } catch (e) { return null; }
  }
  function invalidate(): void { cache.clear(); statusCache = null; }
  function findFfmpeg(): string | null {
    const custom = storeGet('settings.ffmpegPath', null);
    const key = 'ffmpeg|' + String(custom || '') + '|' + String(binDir() || '');
    const rec = cache.getRecord(key);
    if (rec) return rec.value;
    let found: string | null = null;
    if (custom && fs.existsSync(String(custom))) found = String(custom);
    else if (fs.existsSync(path.join(binDir(), 'ffmpeg.exe'))) found = path.join(binDir(), 'ffmpeg.exe');
    else found = whereExe('ffmpeg');
    cache.set(key, found);
    return found;
  }
  function findFfprobe(): string | null {
    const custom = storeGet('settings.ffprobePath', null);
    const key = 'ffprobe|' + String(custom || '') + '|' + String(binDir() || '');
    const rec = cache.getRecord(key);
    if (rec) return rec.value;
    let found: string | null = null;
    if (custom && fs.existsSync(String(custom))) found = String(custom);
    if (!found) {
      const ff = findFfmpeg();
      const sameDir = ff ? path.join(path.dirname(ff), 'ffprobe.exe') : null;
      if (sameDir && fs.existsSync(sameDir)) found = sameDir;
      else if (fs.existsSync(path.join(binDir(), 'ffprobe.exe'))) found = path.join(binDir(), 'ffprobe.exe');
      else found = whereExe('ffprobe');
    }
    cache.set(key, found);
    return found;
  }
  function cachedStatus(maxAgeMs = 30000): unknown {
    return (statusCache && Date.now() - statusCache.at < maxAgeMs) ? statusCache.data : null;
  }
  function rememberStatus(data: unknown): void { statusCache = { at: Date.now(), data }; }
  function stats(): unknown { return cache.stats(); }
  return { findFfmpeg, findFfprobe, invalidate, cachedStatus, rememberStatus, stats };
}