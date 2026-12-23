'use strict';
/* FFmpeg / FFprobe 定位与状态缓存（纯逻辑，注入 storeGet/binDir/fs/spawnSync 便于单测）。
 *
 * 依赖定位原本每次媒体任务都 spawnSync `where`，状态查询还要再启动
 * `ffmpeg -version`；机械盘上可达数百毫秒。这里做短期缓存，安装/移除/选择
 * 路径时由调用方 invalidate。 */
const path = require('path');
const { createProbeCache } = require('./startup-profiler');
const APP_VERSION = (() => { try { return String(require('../package.json').version || '0'); } catch (e) { return '0'; } })();
function makeProgressGate(minMs = 80, minDelta = 1.5) {
  let lastAt = 0, lastPct = -1;
  return function allow(pct) {
    const now = Date.now();
    if (lastAt && now - lastAt < minMs && pct - lastPct < minDelta) return false;
    lastAt = now;
    lastPct = pct;
    return true;
  };
}

function makeMediaLocator({ storeGet, binDir, fs, spawnSync, version = undefined, ttlMs = undefined, now = undefined }) {
  const cache = createProbeCache({
    version: typeof version === 'function' ? version : (typeof version === 'string' ? version : APP_VERSION),
    ttlMs: Number.isFinite(ttlMs) ? Number(ttlMs) : 60000,
    maxEntries: 16,
    now: typeof now === 'function' ? now : undefined,
  });
  let statusCache = null;
  function whereExe(name) {
    try {
      const r = spawnSync('where', [name], { windowsHide: true, timeout: 5000, encoding: 'utf8' });
      const ext = name.toLowerCase().endsWith('.exe') ? '' : '.exe';
      const p = (r.stdout || '').split(/\r?\n/).find((l) => l.trim().toLowerCase().endsWith(name.toLowerCase() + ext));
      return p ? p.trim() : null;
    } catch (e) { return null; }
  }
  function invalidate() {
    cache.clear();
    statusCache = null;
  }
  function findFfmpeg() {
    const custom = storeGet('settings.ffmpegPath', null);
    const key = 'ffmpeg|' + String(custom || '') + '|' + String(binDir() || '');
    const rec = cache.getRecord(key);
    if (rec) return rec.value;
    let found = null;
    if (custom && fs.existsSync(custom)) found = custom;
    else if (fs.existsSync(path.join(binDir(), 'ffmpeg.exe'))) found = path.join(binDir(), 'ffmpeg.exe');
    else found = whereExe('ffmpeg');
    cache.set(key, found);
    return found;
  }
  function findFfprobe() {
    const custom = storeGet('settings.ffprobePath', null);
    const key = 'ffprobe|' + String(custom || '') + '|' + String(binDir() || '');
    const rec = cache.getRecord(key);
    if (rec) return rec.value;
    let found = null;
    if (custom && fs.existsSync(custom)) found = custom;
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
  function cachedStatus(maxAgeMs = 30000) {
    return (statusCache && Date.now() - statusCache.at < maxAgeMs) ? statusCache.data : null;
  }
  function rememberStatus(data) { statusCache = { at: Date.now(), data }; }
  function stats() { return cache.stats(); }
  return { findFfmpeg, findFfprobe, invalidate, cachedStatus, rememberStatus, stats };
}

module.exports = { makeProgressGate, makeMediaLocator };