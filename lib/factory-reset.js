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
/* 删除失败时的兜底后缀。见 removePath 的说明：Windows 上安全软件可能让
 * unlink/rmSync 返回成功但目录项仍在；rename 通常仍可用，于是先把原路径
 * 改名，应用重启后看到的就是「没有这份数据」，残留文件由后续清理或用户删除。 */
const TRASH_MARK = '.factory-reset-trash-';
/* store-load 解析失败时会把原文件另存为 hehe-data.json.corrupt-*.json。
 * 这些副本同样含用户数据，恢复出厂设置不能把它们留在数据目录里。 */
const CORRUPT_PREFIX = 'hehe-data.json.corrupt-';
const BULK_CORRUPT_PREFIX = 'hehe-data.bulk.json.corrupt-';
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
    recentsPinned: [],
    quicklaunch: [],
    commands: [],
    clipHistory: [],
    notes: [],
    autostartBackup: [],
  };
}

/** 所有路径都基于传入的 userData，不接受外部任意路径，避免误删。
 *
 * 【两道入参防御】这个模块的每个函数最终都会 rm 掉 root 下的固定名字目录
 * （notes / clip-img / logs …）。如果 root 算错，删的就是别处的东西：
 *   · 空串 —— path.resolve('') 得到**当前工作目录**，正好是项目根，
 *     而项目根里真有 reports/logs 这类同名目录；
 *   · 盘符根 —— C:\logs、C:\notes 在少数机器上确实存在（用户自己建的）。
 * 正常调用永远传 app.getPath('userData')（绝对且带目录名），
 * 这两条只是把「异常入参」挡在门外，不改任何正常路径的行为。 */
function paths(userData) {
  const raw = String(userData || '').trim();
  if (!raw) throw new Error('恢复出厂设置：缺少数据目录');
  const root = path.resolve(raw);
  if (root === path.parse(root).root) throw new Error('恢复出厂设置：数据目录不能是盘符根：' + root);
  const at = (name) => path.join(root, name);
  return {
    root,
    dataFile: at('hehe-data.json'),
    bulkFile: at('hehe-data.bulk.json'),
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

/** 把路径改名到同目录下的 trash 名。
 * 返回新路径；改名失败会抛错。 */
function moveToTrash(p) {
  const dest = p + TRASH_MARK + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
  fs.renameSync(p, dest);
  return dest;
}

/** 删除文件或目录；删不掉时退化为「改名移走」。
 *
 * 【为什么需要兜底】真机 E2E 发现：在 Electron 主进程里 unlink/rmSync
 * 可能返回成功，但目录项仍然存在（安全软件拦截删除却吞掉错误）。产品
 * 的恢复出厂设置不能因此把旧数据继续当成当前数据 —— 先把原路径改名，
 * 重启后启动路径看到的就是 ENOENT，等价于全新安装。改名后的残留带有
 * TRASH_MARK，后续可清理。
 *
 * @param {string} p
 * @param {{dir?:boolean}} [opts]
 * @returns {{ok:boolean, trashed?:string}}
 */
function removePath(p, opts) {
  const isDir = !!(opts && opts.dir);
  try {
    if (isDir) fs.rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    else fs.unlinkSync(p);
  } catch (e) { /* 落到下面的存在性检查；删不掉不等于没删，先看结果 */ }
  if (!exists(p)) return { ok: true };
  const trashed = moveToTrash(p);
  /* 改名后原路径已经消失；再尝试清掉 trash。清不掉也不影响重置语义。 */
  try {
    if (isDir) fs.rmSync(trashed, { recursive: true, force: true, maxRetries: 2, retryDelay: 60 });
    else fs.unlinkSync(trashed);
  } catch (e) {}
  return { ok: true, trashed };
}

/** 数据目录里由 store-load 留下的损坏副本。读不到目录时按没有处理。 */
function corruptNames(root) {
  try {
    return fs.readdirSync(root).filter((name) =>
      name.startsWith(CORRUPT_PREFIX) || name.startsWith(BULK_CORRUPT_PREFIX));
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
  if (exists(p.bulkFile)) targets.push({ src: p.bulkFile, name: 'hehe-data.bulk.json', file: true });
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
  const p = paths(userData);
  let removed = false;
  for (const file of [p.dataFile, p.bulkFile]) {
    if (!exists(file)) continue;
    removePath(file, { dir: false });
    removed = true;
  }
  return removed;
}
function clearCacheDirs(userData) {
  const failed = [];
  for (const dir of paths(userData).cacheDirs) {
    if (!exists(dir)) continue;
    try { removePath(dir, { dir: true }); }
    catch (e) { failed.push(dir + ' (' + ((e && e.code) || 'unknown') + ')'); }
  }
  return failed;
}

/** 移除已经备份过的用户目录。返回未能删除的路径。 */
function removeUserDataDirs(userData) {
  const failed = [];
  for (const dir of paths(userData).userDirs) {
    if (!exists(dir)) continue;
    try { removePath(dir, { dir: true }); }
    catch (e) { failed.push(dir + ' (' + ((e && e.code) || 'unknown') + ')'); }
  }
  return failed;
}

/** 删除已经备份过的损坏数据副本。返回未能删除的路径。 */
function removeCorruptCopies(userData) {
  const root = paths(userData).root;
  const failed = [];
  for (const name of corruptNames(root)) {
    try {
      removePath(path.join(root, name), { dir: false });
    } catch (e) {
      failed.push(path.join(root, name));
    }
  }
  return failed;
}

/** 只保留最近 N 份恢复出厂备份，避免每次重置都在 userData 里留一份大目录。
 * 排序用 mtime，同毫秒再按目录名倒序；备份名本身带时间，只是第二排序。
 * 删除失败不回滚重置（重置已经完成），由调用方记录日志。
 * @param {string} userData
 * @param {number} [keep=3]
 * @param {string} [protectedDir] 本次刚生成的备份目录；即使时钟被回拨、mtime
 *   排序把它排到末尾，也不能把它当成旧备份删掉。
 * @returns {{removed:string[], failed:string[]}}
 */
function pruneBackups(userData, keep = 3, protectedDir) {
  const root = paths(userData).root;
  let names;
  try {
    names = fs.readdirSync(root).filter((name) =>
      name.startsWith(BACKUP_PREFIX) && !name.includes(TRASH_MARK));
  } catch (e) {
    return { removed: [], failed: [] };
  }
  const protectedName = protectedDir ? path.basename(protectedDir) : '';
  const rows = names.map((name) => {
    const full = path.join(root, name);
    let mtimeMs = 0;
    try { mtimeMs = fs.statSync(full).mtimeMs; } catch (e) {}
    return { name, full, mtimeMs };
  }).sort((a, b) => (b.mtimeMs - a.mtimeMs) || b.name.localeCompare(a.name));
  const removed = [], failed = [];
  const protectedRow = protectedName ? rows.find((row) => row.name === protectedName) : null;
  const otherSlots = Math.max(0, keep - (protectedRow ? 1 : 0));
  let keptOther = 0;
  for (const row of rows) {
    /* 本次备份始终保留，并且占用一个保留名额，避免「protected 另外算」把
     * 实际保留下来的份数变成 keep+1。 */
    if (protectedRow && row.name === protectedName) continue;
    if (keptOther < otherSlots) {
      keptOther++;
      continue;
    }
    try {
      removePath(row.full, { dir: true });
      removed.push(row.full);
    } catch (e) {
      failed.push(row.full);
    }
  }
  return { removed, failed };
}

/** 清理上一次删除失败留下的 trash 残留。
 * 只尝试真正删除，不再改名（否则会 trash 套 trash）。删不掉就返回路径，
 * 由调用方记录；不影响本次重置。
 *
 * 【只认本应用产生的名字】旧实现用 `name.includes(TRASH_MARK)`，用户在数据
 * 目录里放一个名字恰好含这段字符的普通文件也会被删除。这里按 moveToTrash
 * 可能产生的来源做白名单：数据文件、损坏副本、用户目录、缓存目录、旧备份。
 */
function isTrashName(name) {
  /* moveToTrash 的后缀固定为 -<digits>-<1~5 位 base36>；按完整形状匹配，
   * 避免把用户自建的“notes.factory-reset-trash-notes.txt”之类当成残留删掉。 */
  if (!/\.factory-reset-trash-\d+-[a-z0-9]{0,5}$/.test(name)) return false;
  const base = name.slice(0, name.indexOf(TRASH_MARK));
  const fixed = ['hehe-data.json', 'hehe-data.bulk.json', 'notes', 'clip-img', 'logs', 'preview-tmp', 'update'];
  if (fixed.includes(base)) return true;
  if (/^hehe-data\.json\.corrupt-.*\.json$/.test(base)) return true;
  if (/^hehe-data\.bulk\.json\.corrupt-.*\.json$/.test(base)) return true;
  return base.startsWith(BACKUP_PREFIX) && /^factory-reset-backup-\d{8}-\d{6}(?:-\d+)?$/.test(base);
}
function cleanupTrash(userData) {
  const root = paths(userData).root;
  let names;
  try {
    names = fs.readdirSync(root).filter(isTrashName);
  } catch (e) {
    return { removed: [], failed: [] };
  }
  const removed = [], failed = [];
  for (const name of names) {
    const full = path.join(root, name);
    try {
      fs.rmSync(full, { recursive: true, force: true, maxRetries: 2, retryDelay: 60 });
      removed.push(full);
    } catch (e) {
      failed.push(full);
    }
  }
  return { removed, failed };
}

module.exports = {
  BACKUP_PREFIX,
  TRASH_MARK,
  CORRUPT_PREFIX,
  CACHE_DIRS,
  USER_DIRS,
  PRESERVED_DIRS,
  defaultStore,
  paths,
  backupName,
  backupUserData,
  pruneBackups,
  cleanupTrash,
  removePath,
  moveToTrash,
  removeStoreFile,
  removeCorruptCopies,
  clearCacheDirs,
  removeUserDataDirs,
};
