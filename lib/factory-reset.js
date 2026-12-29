"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PRESERVED_DIRS = exports.USER_DIRS = exports.CACHE_DIRS = exports.CORRUPT_PREFIX = exports.TRASH_MARK = exports.BACKUP_PREFIX = void 0;
exports.defaultStore = defaultStore;
exports.paths = paths;
exports.backupName = backupName;
exports.moveToTrash = moveToTrash;
exports.removePath = removePath;
exports.backupUserData = backupUserData;
exports.removeStoreFile = removeStoreFile;
exports.clearCacheDirs = clearCacheDirs;
exports.removeUserDataDirs = removeUserDataDirs;
exports.removeCorruptCopies = removeCorruptCopies;
exports.pruneBackups = pruneBackups;
exports.cleanupTrash = cleanupTrash;
const fs = require("fs");
const path = require("path");
const storeMigrations = require("./store-migrations");
const BACKUP_PREFIX = 'factory-reset-backup-';
exports.BACKUP_PREFIX = BACKUP_PREFIX;
const TRASH_MARK = '.factory-reset-trash-';
exports.TRASH_MARK = TRASH_MARK;
const CORRUPT_PREFIX = 'hehe-data.json.corrupt-';
exports.CORRUPT_PREFIX = CORRUPT_PREFIX;
const BULK_CORRUPT_PREFIX = 'hehe-data.bulk.json.corrupt-';
const CACHE_DIRS = ['logs', 'preview-tmp', 'update'];
exports.CACHE_DIRS = CACHE_DIRS;
const USER_DIRS = ['clip-img', 'notes'];
exports.USER_DIRS = USER_DIRS;
const PRESERVED_DIRS = ['bin', 'hosts-backup', 'shots'];
exports.PRESERVED_DIRS = PRESERVED_DIRS;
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
function paths(userData) {
    const raw = String(userData || '').trim();
    if (!raw)
        throw new Error('恢复出厂设置：缺少数据目录');
    const root = path.resolve(raw);
    if (root === path.parse(root).root)
        throw new Error('恢复出厂设置：数据目录不能是盘符根：' + root);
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
    try {
        return fs.existsSync(p);
    }
    catch (e) {
        return false;
    }
}
function copyFileSafe(src, dest) {
    fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
}
function moveToTrash(p) {
    const dest = p + TRASH_MARK + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    fs.renameSync(p, dest);
    return dest;
}
function removePath(p, opts) {
    const isDir = !!(opts && opts.dir);
    try {
        if (isDir)
            fs.rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        else
            fs.unlinkSync(p);
    }
    catch (e) { }
    if (!exists(p))
        return { ok: true };
    const trashed = moveToTrash(p);
    try {
        if (isDir)
            fs.rmSync(trashed, { recursive: true, force: true, maxRetries: 2, retryDelay: 60 });
        else
            fs.unlinkSync(trashed);
    }
    catch (e) { }
    return { ok: true, trashed };
}
function corruptNames(root) {
    try {
        return fs.readdirSync(root).filter((name) => name.startsWith(CORRUPT_PREFIX) || name.startsWith(BULK_CORRUPT_PREFIX));
    }
    catch (e) {
        return [];
    }
}
function backupUserData(userData, now) {
    const p = paths(userData);
    const targets = [];
    if (exists(p.dataFile))
        targets.push({ src: p.dataFile, name: 'hehe-data.json', file: true });
    if (exists(p.bulkFile))
        targets.push({ src: p.bulkFile, name: 'hehe-data.bulk.json', file: true });
    for (const name of corruptNames(p.root)) {
        targets.push({ src: path.join(p.root, name), name, file: true });
    }
    for (const dir of p.userDirs) {
        if (exists(dir))
            targets.push({ src: dir, name: path.basename(dir), file: false });
    }
    if (!targets.length)
        return null;
    const dir = uniqueBackupDir(p.root, now);
    fs.mkdirSync(dir, { recursive: true });
    try {
        for (const t of targets) {
            const dest = path.join(dir, t.name);
            if (t.file)
                copyFileSafe(t.src, dest);
            else
                fs.cpSync(t.src, dest, { recursive: true, errorOnExist: true, force: false });
        }
    }
    catch (e) {
        try {
            fs.rmSync(dir, { recursive: true, force: true });
        }
        catch (e2) { }
        throw e;
    }
    return { dir, copied: targets.map((t) => t.name) };
}
function removeStoreFile(userData) {
    const p = paths(userData);
    let removed = false;
    for (const file of [p.dataFile, p.bulkFile]) {
        if (!exists(file))
            continue;
        removePath(file, { dir: false });
        removed = true;
    }
    return removed;
}
function clearCacheDirs(userData) {
    const failed = [];
    for (const dir of paths(userData).cacheDirs) {
        if (!exists(dir))
            continue;
        try {
            removePath(dir, { dir: true });
        }
        catch (e) {
            failed.push(dir + ' (' + (e.code || 'unknown') + ')');
        }
    }
    return failed;
}
function removeUserDataDirs(userData) {
    const failed = [];
    for (const dir of paths(userData).userDirs) {
        if (!exists(dir))
            continue;
        try {
            removePath(dir, { dir: true });
        }
        catch (e) {
            failed.push(dir + ' (' + (e.code || 'unknown') + ')');
        }
    }
    return failed;
}
function removeCorruptCopies(userData) {
    const root = paths(userData).root;
    const failed = [];
    for (const name of corruptNames(root)) {
        try {
            removePath(path.join(root, name), { dir: false });
        }
        catch (e) {
            failed.push(path.join(root, name));
        }
    }
    return failed;
}
function pruneBackups(userData, keep = 3, protectedDir) {
    const root = paths(userData).root;
    let names;
    try {
        names = fs.readdirSync(root).filter((name) => name.startsWith(BACKUP_PREFIX) && !name.includes(TRASH_MARK));
    }
    catch (e) {
        return { removed: [], failed: [] };
    }
    const protectedName = protectedDir ? path.basename(protectedDir) : '';
    const rows = names.map((name) => {
        const full = path.join(root, name);
        let mtimeMs = 0;
        try {
            mtimeMs = fs.statSync(full).mtimeMs;
        }
        catch (e) { }
        return { name, full, mtimeMs };
    }).sort((a, b) => (b.mtimeMs - a.mtimeMs) || b.name.localeCompare(a.name));
    const removed = [], failed = [];
    const protectedRow = protectedName ? rows.find((row) => row.name === protectedName) : null;
    const otherSlots = Math.max(0, keep - (protectedRow ? 1 : 0));
    let keptOther = 0;
    for (const row of rows) {
        if (protectedRow && row.name === protectedName)
            continue;
        if (keptOther < otherSlots) {
            keptOther++;
            continue;
        }
        try {
            removePath(row.full, { dir: true });
            removed.push(row.full);
        }
        catch (e) {
            failed.push(row.full);
        }
    }
    return { removed, failed };
}
function isTrashName(name) {
    if (!/\.factory-reset-trash-\d+-[a-z0-9]{0,5}$/.test(name))
        return false;
    const base = name.slice(0, name.indexOf(TRASH_MARK));
    const fixed = ['hehe-data.json', 'hehe-data.bulk.json', 'notes', 'clip-img', 'logs', 'preview-tmp', 'update'];
    if (fixed.includes(base))
        return true;
    if (/^hehe-data\.json\.corrupt-.*\.json$/.test(base))
        return true;
    if (/^hehe-data\.bulk\.json\.corrupt-.*\.json$/.test(base))
        return true;
    return base.startsWith(BACKUP_PREFIX) && /^factory-reset-backup-\d{8}-\d{6}(?:-\d+)?$/.test(base);
}
function cleanupTrash(userData) {
    const root = paths(userData).root;
    let names;
    try {
        names = fs.readdirSync(root).filter(isTrashName);
    }
    catch (e) {
        return { removed: [], failed: [] };
    }
    const removed = [], failed = [];
    for (const name of names) {
        const full = path.join(root, name);
        try {
            fs.rmSync(full, { recursive: true, force: true, maxRetries: 2, retryDelay: 60 });
            removed.push(full);
        }
        catch (e) {
            failed.push(full);
        }
    }
    return { removed, failed };
}
