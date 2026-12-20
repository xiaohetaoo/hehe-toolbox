'use strict';
/* FFmpeg / FFprobe 定位与状态缓存（纯逻辑，注入 storeGet/binDir/fs/spawnSync 便于单测）。
 *
 * 依赖定位原本每次媒体任务都 spawnSync `where`，状态查询还要再启动
 * `ffmpeg -version`；机械盘上可达数百毫秒。这里做短期缓存，安装/移除/选择
 * 路径时由调用方 invalidate。 */
const path = require('path');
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

function makeMediaLocator({ storeGet, binDir, fs, spawnSync }) {
  let locCache = { at: 0, key: '', path: null };
  let ffprobeCache = null;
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
    locCache = { at: 0, key: '', path: null };
    ffprobeCache = null;
    statusCache = null;
  }
  function findFfmpeg() {
    const custom = storeGet('settings.ffmpegPath', null);
    const key = String(custom || '');
    if (locCache.key === key && Date.now() - locCache.at < 5000) return locCache.path;
    let found = null;
    if (custom && fs.existsSync(custom)) found = custom;
    else if (fs.existsSync(path.join(binDir(), 'ffmpeg.exe'))) found = path.join(binDir(), 'ffmpeg.exe');
    else found = whereExe('ffmpeg');
    locCache = { at: Date.now(), key, path: found };
    return found;
  }
  function findFfprobe() {
    const custom = storeGet('settings.ffprobePath', null);
    const key = String(custom || '');
    if (ffprobeCache && ffprobeCache.key === key && Date.now() - ffprobeCache.at < 5000) return ffprobeCache.path;
    let found = null;
    if (custom && fs.existsSync(custom)) found = custom;
    if (!found) {
      const ff = findFfmpeg();
      const sameDir = ff ? path.join(path.dirname(ff), 'ffprobe.exe') : null;
      if (sameDir && fs.existsSync(sameDir)) found = sameDir;
      else if (fs.existsSync(path.join(binDir(), 'ffprobe.exe'))) found = path.join(binDir(), 'ffprobe.exe');
      else found = whereExe('ffprobe');
    }
    ffprobeCache = { at: Date.now(), key, path: found };
    return found;
  }
  function cachedStatus(ttlMs = 30000) {
    return (statusCache && Date.now() - statusCache.at < ttlMs) ? statusCache.data : null;
  }
  function rememberStatus(data) { statusCache = { at: Date.now(), data }; }
  return { findFfmpeg, findFfprobe, invalidate, cachedStatus, rememberStatus };
}

module.exports = { makeProgressGate, makeMediaLocator };