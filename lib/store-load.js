'use strict';
/* hehe-data.json 的读取与损坏恢复。
 *
 * 从 main.js 抽出来的原因：这段代码同时处理 ENOENT、JSON 语法错误、
 * 结构异常、未来版本只读和损坏副本，任何一处顺序错了都可能把用户数据
 * 覆盖成空。把它放进纯 Node 模块后，可以单独构造临时文件测试，不用起
 * Electron；main.js 只保留「把结果写回全局状态」这一小段。
 */
const fs = require('fs');
const path = require('path');
const storeShape = require('./store-shape');
const storeMigrations = require('./store-migrations');
const storePersist = require('./store-persist');

function cloneDefaults(defaults) {
  try { return JSON.parse(JSON.stringify(defaults || {})); } catch (e) { return Object.assign({}, defaults || {}); }
}

/** JSON.parse 的 reviver：挡住原型污染键。 */
function safeReviver(k, v) {
  if (k === '__proto__' || k === 'constructor' || k === 'prototype') return undefined;
  return v;
}

function backupCorrupt(file) {
  try {
    const raw = fs.readFileSync(file);
    const stamp = new Date().toISOString().replace(/[:T.]/g, '-').slice(0, 23);
    const bak = file + '.corrupt-' + stamp + '.json';
    fs.writeFileSync(bak, raw);
    pruneCorruptBackups(file, 3);
    return bak;
  } catch (e) {
    return null;
  }
}

/* 【损坏副本也要有上限】
 * 数据文件持续损坏时（安全软件反复写坏 / 磁盘故障），每次启动都会复制
 * 一份完整用户数据；没有上限就会在 userData 里越堆越多，既占空间也扩大
 * 隐私面。保留最近 3 份足够定位问题，恢复出厂设置还会统一清理。
 * 清理失败不影响本次恢复 —— 读不到目录/文件被占用时直接跳过。 */
function pruneCorruptBackups(file, keep) {
  const dir = path.dirname(file);
  const prefix = path.basename(file) + '.corrupt-';
  let names;
  try { names = fs.readdirSync(dir); } catch (e) { return; }
  const entries = [];
  for (const name of names) {
    if (!name.startsWith(prefix)) continue;
    const p = path.join(dir, name);
    try { entries.push({ p, m: fs.statSync(p).mtimeMs }); } catch (e) { /* 已消失 */ }
  }
  entries.sort((a, b) => b.m - a.m);
  for (const ent of entries.slice(keep)) {
    try { fs.unlinkSync(ent.p); } catch (e) { /* 被占用就留给下次 */ }
  }
}

function corruptLoadResult(file, fallback, e) {
  return {
    data: fallback, loadFailed: true, corruptCopy: backupCorrupt(file),
    futureVersion: 0, fixed: [], readOnly: false,
    error: e instanceof Error ? e : new Error(String(e)),
  };
}

function loadBulkSidecar(bulkFile, fallback) {
  try {
    const rawBulk = fs.readFileSync(bulkFile, 'utf8');
    const parsedBulk = JSON.parse(rawBulk, safeReviver);
    if (!parsedBulk || typeof parsedBulk !== 'object' || Array.isArray(parsedBulk)) {
      throw new Error('侧车数据根不是对象');
    }
    return { bulk: parsedBulk, errorResult: null };
  } catch (e) {
    if (!e || e.code === 'ENOENT') return { bulk: null, errorResult: null };
    return { bulk: null, errorResult: corruptLoadResult(bulkFile, fallback, e) };
  }
}

function applyBulkKeys(migration, bulk) {
  for (const key of storePersist.BULK_KEYS) {
    if (Object.prototype.hasOwnProperty.call(bulk, key)) migration.data[key] = bulk[key];
  }
}

/**
 * 读取 store；永远返回对象，不向调用方抛（除非默认值本身不可复制）。
 * @param {string} file
 * @param {any} defaults
 * @returns {{data:any, loadFailed:boolean, corruptCopy:string|null,
 *   futureVersion:number, fixed:string[], readOnly:boolean, error:Error|null}}
 */
function loadWithRecovery(file, defaults) {
  const fallback = cloneDefaults(defaults);
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'), safeReviver);
    const migration = storeMigrations.migrateStore(parsed);
    if (!migration.ok) throw new Error('数据文件根不是对象');

    /* 大数组侧车：侧车缺失正常，侧车损坏则整体按损坏处理并另存副本。 */
    const bulkRead = loadBulkSidecar(storePersist.bulkFileOf(file), fallback);
    if (bulkRead.errorResult) return bulkRead.errorResult;
    if (bulkRead.bulk) applyBulkKeys(migration, bulkRead.bulk);

    /* 先迁移版本，再规整结构：未来版本只读判断必须发生在默认值补全前。 */
    const shape = storeShape.sanitizeStoreShape(migration.data, defaults);
    if (!shape.data) throw new Error('数据文件根不是对象');
    return {
      data: shape.data,
      loadFailed: !!migration.readOnly,
      corruptCopy: null,
      futureVersion: migration.readOnly ? migration.fromVersion : 0,
      fixed: shape.fixed || [],
      readOnly: !!migration.readOnly,
      error: null,
    };
  } catch (e) {
    if (e && e.code === 'ENOENT') {
      /* 首次运行是正常的：没有文件就用默认结构，不标记损坏。 */
      return {
        data: fallback, loadFailed: false, corruptCopy: null,
        futureVersion: 0, fixed: [], readOnly: false, error: null,
      };
    }
    return corruptLoadResult(file, fallback, e);
  }
}

/**
 * 只读态写保护：损坏/未来版本时拒绝任何写入。
 * 放在这里而不是 main.js，是为了让「读取判定」和「写入拒绝」共用同一套状态语义，
 * 也方便用纯 Node 测试。
 * @param {boolean} loadFailed
 * @param {number} futureVersion
 */
function assertWritable(loadFailed, futureVersion) {
  if (!loadFailed) return;
  throw new Error(futureVersion
    ? '数据文件来自更高版本（v' + futureVersion + '），当前程序只读，请升级后再修改'
    : '数据文件损坏，当前已停止写入；请修复或删除数据文件后重启');
}

/* 按点路径读 store 的自有属性；拒绝原型链关键字与空段。
 * STORE.GET 允许渲染层传任意键，不能让它摸到 Object.prototype / 函数对象。 */
function getOwnPath(obj, key, def) {
  if (typeof key !== 'string' || !key) return def;
  let cur = obj;
  for (const p of key.split('.')) {
    if (!p || p === '__proto__' || p === 'constructor' || p === 'prototype') return def;
    if (cur == null || typeof cur !== 'object' || !Object.prototype.hasOwnProperty.call(cur, p)) return def;
    cur = cur[p];
  }
  return cur === undefined ? def : cur;
}

module.exports = { loadWithRecovery, assertWritable, safeReviver, getOwnPath };
