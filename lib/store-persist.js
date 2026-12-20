'use strict';
/* 数据持久化：大数组拆入侧车文件 + 合并异步原子写盘。
 *
 * 【为什么拆】clipHistory / notes / opHistory 会随使用增长到几百 KB～几 MB，
 * 以前每次拨开关、记一条剪贴板都要同步 JSON.stringify 整份 store 并写盘，
 * 主进程事件循环被卡住，所有 IPC、窗口交互一起顿一下。
 * 现在主文件只放设置/收藏等小字段，大数组单独放 hehe-data.bulk.json；
 * 写盘由 350ms 合并 + 异步写文件完成，同步 rename 保原子性。
 *
 * 【为什么 rename 仍是同步的】writeFile 异步期间不占主线程；rename 只做目录项替换，
 * 微秒级。用同步 rename 可以让「异步写在飞行中、恢复出厂/退出同步 flush」不会
 * 交叉覆盖：flushSync 递增 epoch，异步写在 rename 前检查 epoch，过期就丢弃临时文件。
 */
const fs = require('fs');
const fsp = require('fs/promises');
const crypto = require('crypto');

const BULK_KEYS = ['clipHistory', 'notes', 'opHistory'];
const DEFAULT_DEBOUNCE_MS = 350;

function bulkFileOf(file) {
  return file.replace(/\.json$/i, '') + '.bulk.json';
}

function splitStore(data) {
  const main = {};
  const bulk = {};
  const src = data && typeof data === 'object' ? data : {};
  for (const key of Object.keys(src)) {
    if (BULK_KEYS.includes(key)) bulk[key] = src[key];
    else main[key] = src[key];
  }
  return { main, bulk };
}

function tmpPathFor(file) {
  return file + '.tmp-' + process.pid + '-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex');
}

function dropTmp(tmp) {
  try { fs.unlinkSync(tmp); } catch (e) { /* 已不存在 */ }
}

function writeSyncAtomic(file, text) {
  const tmp = tmpPathFor(file);
  try {
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  } catch (e) {
    dropTmp(tmp);
    throw e;
  }
}

async function writeAsyncAtomic(file, text, isStale) {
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

/**
 * @param {{getFile: () => string, getData: () => any, debounceMs?: number,
 *          onError?: (e: Error) => void}} opts
 */
function createStoreWriter(opts) {
  const resolveFile = () => {
    const f = typeof opts.getFile === 'function' ? opts.getFile() : opts.getFile;
    if (typeof f !== 'string' || !f) throw new Error('store file path missing');
    return f;
  };
  const debounceMs = typeof opts.debounceMs === 'number' ? opts.debounceMs : DEFAULT_DEBOUNCE_MS;
  let timer = null;
  let epoch = 0;
  let dirty = false;
  let pumping = null;
  let waiters = [];

  function snapshots() {
    const split = splitStore(opts.getData());
    return { main: JSON.stringify(split.main), bulk: JSON.stringify(split.bulk) };
  }

  async function pumpOnce(file, myEpoch) {
    const snap = snapshots();
    if (myEpoch !== epoch) return;
    const okBulk = await writeAsyncAtomic(bulkFileOf(file), snap.bulk, () => myEpoch !== epoch);
    if (!okBulk || myEpoch !== epoch) return;
    await writeAsyncAtomic(file, snap.main, () => myEpoch !== epoch);
  }

  function pump() {
    if (pumping) return pumping;
    pumping = (async () => {
      let lastErr = null;
      while (dirty) {
        dirty = false;
        const myEpoch = epoch;
        try { await pumpOnce(resolveFile(), myEpoch); }
        catch (e) { lastErr = e; }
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

  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    dirty = true;
    return new Promise((resolve, reject) => {
      waiters.push({ resolve, reject });
      pump();
    });
  }

  function schedule() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      flush().catch((e) => {
        if (typeof opts.onError === 'function') {
          try { opts.onError(e); } catch (e2) {}
        }
      });
    }, debounceMs);
  }

  /** 同步落盘：用于恢复出厂设置前与退出时。会作废在飞的异步写。 */
  function flushSync() {
    if (timer) { clearTimeout(timer); timer = null; }
    dirty = false;
    epoch++;
    const file = resolveFile();
    const snap = snapshots();
    writeSyncAtomic(bulkFileOf(file), snap.bulk);
    writeSyncAtomic(file, snap.main);
  }

  function cancelPending() {
    if (timer) { clearTimeout(timer); timer = null; }
    dirty = false;
  }

  return { flush, schedule, flushSync, cancelPending };
}

module.exports = {
  BULK_KEYS,
  DEFAULT_DEBOUNCE_MS,
  bulkFileOf,
  splitStore,
  createStoreWriter,
};