'use strict';
/* 恢复出厂设置：路径、默认数据、备份与清理。
 *
 * 这个模块只做「文件层面的事」，不依赖 Electron，方便用纯 Node 测试。
 * 主进程负责把它接到 IPC、清 Chromium 会话和重启应用。
 *
 * 【为什么先备份再删】
 * 用户点恢复出厂设置，通常是想把界面恢复干净，不代表愿意丢掉自己写的笔记、
 * 收藏或剪贴板图片。这里把可能含有人工内容的 hehe-data.json、notes、
 * clip-img 复制到 userData/factory-reset-backup-*，再重置数据并移除原目录。
 * 备份失败就整体中止，绝不先删后报错。
 *
 * 【哪些目录不碰】
 *   bin/         已下载的 FFmpeg 等外部依赖，删了要重新下载，且不属于用户数据
 *   hosts-backup/ hosts 修改前的系统备份，删了用户无法一键恢复
 *   shots/        诊断截图，可能包含用户屏幕内容
 *   logs/         崩溃日志可以清（用户点恢复出厂设置时通常也希望清掉）
 *   preview-tmp/  临时预览文件
 *   update/       已下载的更新安装包
 */
const fs = require('fs');
const path = require('path');
const storeMigrations = require('./store-migrations');

const BACKUP_PREFIX = 'factory-reset-backup-';
/* store-load 解析失败时会把原文件另存为 hehe-data.json.corrupt-*.json。
 * 这些副本同样含用户数据，恢复出厂设置不能把它们留在数据目录里。 */
const CORRUPT_PREFIX = 'hehe-data.json.corrupt-';
/* 这些是应用自己的缓存/诊断目录，恢复出厂设置时直接清掉。 */
const CACHE_DIRS = ['logs', 'preview-tmp', 'update'];
/* 这些目录可能含用户内容：先备份，重置成功后从原位置移除。 */
const USER_DIRS = ['clip-img', 'notes'];
/* 这些目录不能碰：外部依赖、系统备份、诊断截图。 */
const PRESERVED_DIRS = ['bin', 'hosts-backup', 'shots'];

/** 返回一份全新的默认 store。
 *
 * 故意不写成共享常量：调用方拿到的数组/对象如果被后续逻辑修改，
 * 下一次恢复出厂设置会带着上一次的脏数据。每次调用都重新构造。 */
function defaultStore() {
  return {
    schemaVersion: storeMigrations.CURRENT_SCHEMA_VERSION,
    settings: {},
    favorites: [],
    recents: [],
    quicklaunch: [],
    commands: [],
    clipHistory: [],
    notes: [],
    autostartBackup: [],
  };
}

/** 所有路径都基于传入的 userData，不接受外部任意路径，避免误删。 */
function paths(userData) {
  const root = path.resolve(String(userData || ''));
  const at = (name) => path.join(root, name);
  return {
    root,
    dataFile: at('hehe-data.json'),
    cacheDirs: CACHE_DIRS.map(at),
    userDirs: USER_DIRS.map(at),
    preservedDirs: PRESERVED_DIRS.map(at),
  };
}

/** 备份目录名：本地时间可读，且同一秒内多次调用也不会撞名。 */
function backupName(now) {
  const d = now instanceof Date ? now : new Date(now || Date.now());
  const pad = (n) => String(n).padStart(2, '0');
  const day = d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate());
  const time = pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
  return BACKUP_PREFIX + day + '-' + time;
}

function uniqueBackupDir(root, now) {
  const base = backupName(now);
  let candidate = path.join(root, base);
  let i = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(root, base + '-' + i);
    i++;
  }
  return candidate;
}

function exists(p) {
  try { return fs.existsSync(p); } catch (e) { return false; }
}

function copyFileSafe(src, dest) {
  fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
}

/** 数据目录里由 store-load 留下的损坏副本。读不到目录时按没有处理。 */
function corruptNames(root) {
  try {
    return fs.readdirSync(root).filter((name) => name.startsWith(CORRUPT_PREFIX));
  } catch (e) {
    return [];
  }
}

/** 把用户数据复制到独立备份目录。
 *
 * 返回 null 表示没有需要备份的内容（全新安装）。只要有一项复制失败，
 * 就抛错；调用方据此中止恢复，不会继续删除原数据。
 */
function backupUserData(userData, now) {
  const p = paths(userData);
  const targets = [];
  if (exists(p.dataFile)) targets.push({ src: p.dataFile, name: 'hehe-data.json', file: true });
  for (const name of corruptNames(p.root)) {
    targets.push({ src: path.join(p.root, name), name, file: true });
  }
  for (const dir of p.userDirs) {
    if (exists(dir)) targets.push({ src: dir, name: path.basename(dir), file: false });
  }
  if (!targets.length) return null;

  const dir = uniqueBackupDir(p.root, now);
  fs.mkdirSync(dir, { recursive: true });
  try {
    for (const t of targets) {
      const dest = path.join(dir, t.name);
      if (t.file) copyFileSafe(t.src, dest);
      else fs.cpSync(t.src, dest, { recursive: true, errorOnExist: true, force: false });
    }
  } catch (e) {
    /* 复制失败：把半成品备份清掉，避免用户误以为已经有完整备份。
     * 原数据仍在原位 —— 这是「先备份再删」的关键。 */
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e2) {}
    throw e;
  }
  return { dir, copied: targets.map((t) => t.name) };
}

/** 删除数据文件本身。下一次启动时 loadStore 会按全新安装创建默认数据。
 *
 * 不直接写一份默认 JSON：store 的默认结构由 store-load / store-migrations
 * 维护，这里复制一份默认值反而会在未来新增字段时漏掉。删除后让启动路径
 * 自己走 ENOENT 分支，语义最接近「全新安装」。 */
function removeStoreFile(userData) {
  const file = paths(userData).dataFile;
  if (!exists(file)) return false;
  fs.rmSync(file, { force: true, maxRetries: 3, retryDelay: 100 });
  return true;
}
function clearCacheDirs(userData) {
  const failed = [];
  for (const dir of paths(userData).cacheDirs) {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); }
    catch (e) { failed.push(dir); }
  }
  return failed;
}

/** 移除已经备份过的用户目录。返回未能删除的路径。 */
function removeUserDataDirs(userData) {
  const failed = [];
  for (const dir of paths(userData).userDirs) {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); }
    catch (e) { failed.push(dir); }
  }
  return failed;
}

/** 删除已经备份过的损坏数据副本。返回未能删除的路径。 */
function removeCorruptCopies(userData) {
  const root = paths(userData).root;
  const failed = [];
  for (const name of corruptNames(root)) {
    try {
      fs.rmSync(path.join(root, name), { force: true, maxRetries: 3, retryDelay: 100 });
    } catch (e) {
      failed.push(path.join(root, name));
    }
  }
  return failed;
}

module.exports = {
  BACKUP_PREFIX,
  CORRUPT_PREFIX,
  CACHE_DIRS,
  USER_DIRS,
  PRESERVED_DIRS,
  defaultStore,
  paths,
  backupName,
  backupUserData,
  removeStoreFile,
  removeCorruptCopies,
  clearCacheDirs,
  removeUserDataDirs,
};
