'use strict';
/* 单个超大目录的 ZIP 压缩：超过 1GB 时改走内置 7za。
 *
 * ============ 为什么需要单独一条路 ============
 * 现有的 ZIP 压缩用 adm-zip：它把**每一个条目读进内存**再统一写盘。
 * 压缩一个 1GB 的目录，主进程峰值内存就是 1GB 起步；再往上会直接 OOM，
 * 而 OOM 的表现是主进程消失（所有窗口一起没），不是一条可读的错误。
 * 7za 是流式压的，内存占用与目录大小基本无关，且它本来就在安装包里
 * （7zip-bin，解压/7z 域一直在用），不增加任何体积。
 *
 * ============ 只接管一个很窄的子集 ============
 * 现有实现有两条被测试钉住的语义：顶层重名目录自动编号、同名文件加序号。
 * 7za 没有这套逻辑，硬接会破坏「同名不覆盖」。所以这里只在
 *   · 只有一个压缩源、且它是目录、且目录体积 > 1GB
 * 时接管；其余情况一律返回 null，走原来的 adm-zip 分支。
 * 单目录不需要编号，`basename/...` 的条目结构与 adm-zip 的
 * addLocalFolderPromise(p, { zipPath: basename }) 逐条一致（实测：
 * 都包含 src/、src/a.txt、src/sub/、src/sub/b.txt 这类目录条目）。
 *
 * ============ 写盘仍是「临时名 + 改名」 ============
 * 与 adm-zip 分支同一套约定：先写 tempNames.tempPathFor(outZip, 'ziptmp')，
 * 成功后再检查一次「输出已存在」，最后 rename。失败时删临时文件，
 * 目标路径保持原样。7za 的 -y 只作用于临时路径（它本来不存在）。
 */
const { execFile } = require('child_process');
const nodePath = require('path');

const LARGE_DIR_BYTES = 1024 * 1024 * 1024;
const COMPRESS_TIMEOUT_MS = 60 * 60 * 1000;
const ZIP_WORKER_MIN_BYTES = 2 * 1024 * 1024;

/** 单目录 + 超阈值 才交给 7za；其余返回 false（= 继续用 adm-zip）。 */
function shouldUse7za(opts) {
  const o = opts || {};
  if (Number(o.pathCount) !== 1) return false;
  if (!o.isDir) return false;
  return Number(o.bytes) > LARGE_DIR_BYTES;
}

/**
 * 统计目录体积，超过 limit 立即返回（不求精确总数，只回答"够不够大"）。
 * 不跟随符号链接/联接点：测量阶段跟随链接既慢又可能绕成环。
 * @returns {Promise<{bytes:number, overLimit:boolean}>}
 */
async function measureDirBytes(dir, fsp, path, limit) {
  const cap = Number.isFinite(limit) && limit > 0 ? limit : LARGE_DIR_BYTES;
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let ents;
    try { ents = await fsp.readdir(cur, { withFileTypes: true }); } catch (e) { continue; }
    for (const e of ents) {
      const p = path.join(cur, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) { stack.push(p); continue; }
      if (!e.isFile()) continue;
      try { total += (await fsp.stat(p)).size; } catch (e) { continue; }
      if (total > cap) return { bytes: total, overLimit: true };
    }
  }
  return { bytes: total, overLimit: false };
}

/**
 * 用 7za 压缩单个目录（cwd 设为父目录，条目因此是 basename/...）。
 * @returns {Promise<{outZip:string, size:number, engine:'7za'}>}
 */
async function compressDirWith7za(opts) {
  const { dir, outZip, fsp, path, tempNames } = opts;
  const execFileImpl = opts.execFileImpl || execFile;
  /* 7zip-bin 的 path7za 在打包后位于 resources/app.asar.unpacked，
   * 与 ipc/seven-zip.js 取的是同一个入口；拿不到就退回 adm-zip，
   * 让原来的内存问题如实暴露，而不是在这里抛一个用户看不懂的错。 */
  let bin = null;
  try { bin = require('7zip-bin').path7za; } catch (e) { bin = null; }
  if (!bin) return null;

  const tmp = tempNames.tempPathFor(outZip, 'ziptmp');
  const cwd = path.dirname(dir);
  const base = path.basename(dir);
  try {
    await new Promise((resolve, reject) => {
      execFileImpl(bin, ['a', '-tzip', '-y', '-bso0', '-bsp0', tmp, base], {
        cwd, windowsHide: true, timeout: COMPRESS_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024,
      }, (err, stdout, stderr) => {
        if (err) {
          const detail = String(stderr || '').trim() || err.message || '未知错误';
          reject(new Error('7za 压缩失败：' + detail));
          return;
        }
        resolve();
      });
    });
    /* 与 adm-zip 分支同样的二次检查：从检查到写完这段窗口里，
     * 目标路径可能被别的程序创建出来 —— 不能静默覆盖。 */
    const existed = await fsp.stat(outZip).then(() => true, () => false);
    if (existed) throw new Error('输出文件已存在，为避免覆盖已拒绝：' + outZip);
    await fsp.rename(tmp, outZip);
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
  return { outZip, size: (await fsp.stat(outZip)).size, engine: '7za' };
}

/** 判断压缩是否值得放到 worker：多源压缩直接放；单源在超过 2MB 时放。
 * 小压缩留在主线程，避免 worker 启动开销反而拖慢响应。 */
async function shouldUseWorkerCompress(opts) {
  const o = opts || {};
  const paths = o.paths;
  if (!Array.isArray(paths) || !paths.length) return false;
  if (paths.length > 1) return true;
  const p = paths[0];
  if (typeof p !== 'string' || !p.trim()) return false;
  const fsp = o.fsp || require('fs/promises');
  const pathMod = o.path || nodePath;
  try {
    const st = await fsp.stat(p);
    if (st.isDirectory()) {
      const r = await measureDirBytes(p, fsp, pathMod, ZIP_WORKER_MIN_BYTES);
      return r.overLimit;
    }
    return Number(st.size) >= ZIP_WORKER_MIN_BYTES;
  } catch (e) {
    return false;
  }
}

/** 在 worker_threads 中压缩；不可用或低于阈值返回 null，调用方继续走主线程。 */
async function compressInWorker(opts) {
  const o = opts || {};
  const { paths, outZip, tempNames } = o;
  if (!Array.isArray(paths) || !outZip || !tempNames) return null;
  if (o.force !== true) {
    const should = await shouldUseWorkerCompress({ paths, fsp: o.fsp, path: o.path });
    if (!should) return null;
  }
  const runner = require('./zip-worker-run');
  const tmpPath = tempNames.tempPathFor(outZip, 'ziptmp');
  try {
    const res = await runner.runZipWorker(
      { op: 'compress', paths, outZip, tmpPath },
      { useWorker: o.useWorker, timeoutMs: o.timeoutMs }
    );
    if (!res) return null;
    return { outZip: res.outZip || outZip, size: res.size, engine: 'worker' };
  } catch (err) {
    await require('fs/promises').rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  }
}

/** 记录 outDir 下已存在的条目（相对路径，含目录与文件）；不存在时返回空集合。
 * 只用于超时/异常时的差集回滚——worker 正常自己 catch 的回滚路径不受此影响。 */
async function snapshotTree(fsp, pathMod, rootDir) {
  const set = new Set();
  async function walk(abs, rel) {
    let ents;
    try { ents = await fsp.readdir(abs, { withFileTypes: true }); } catch (e) { return; }
    for (const ent of ents) {
      const childRel = rel ? rel + '/' + ent.name : ent.name;
      set.add(childRel);
      if (ent.isDirectory() && !ent.isSymbolicLink()) await walk(pathMod.join(abs, ent.name), childRel);
    }
  }
  await walk(rootDir, '');
  return set;
}

/** 回滚本次 worker 新写入的条目（worker 被 terminate 强杀时它自己的 rollbackZipExtract 不会跑）。
 * 规则：只删快照里不存在的文件；目录从深到浅用 rmdir（非空即不删），绝不触碰解压前已存在的文件。 */
async function cleanupNewEntries(fsp, pathMod, rootDir, before) {
  const after = await snapshotTree(fsp, pathMod, rootDir);
  const files = [], dirs = [];
  for (const rel of after) {
    if (before.has(rel)) continue;
    let st;
    try { st = await fsp.lstat(pathMod.join(rootDir, rel)); } catch (e) { continue; }
    if (st.isDirectory()) dirs.push(rel); else files.push(rel);
  }
  for (const rel of files) {
    try { await fsp.rm(pathMod.join(rootDir, rel), { force: true }); } catch (e) { /* 尽量继续 */ }
  }
  dirs.sort((a, b) => b.split('/').length - a.split('/').length);
  for (const rel of dirs) {
    try { await fsp.rmdir(pathMod.join(rootDir, rel)); } catch (e) { /* 非空或已被占用则保留 */ }
  }
  // 若 outDir 本身是本次解压新建的（快照为空且现在目录里已被清空），一并移除空目录
  if (before.size === 0) {
    try { await fsp.rmdir(rootDir); } catch (e) { /* 非空说明有外部文件，保留 */ }
  }
}

/** 在 worker_threads 中解压；不可用或压缩包小于阈值返回 null，调用方继续走主线程。 */
async function extractInWorker(opts) {
  const o = opts || {};
  const { zipPath, outDir } = o;
  if (typeof zipPath !== 'string' || typeof outDir !== 'string') return null;
  if (o.force !== true) {
    let st;
    try { st = await require('fs/promises').stat(zipPath); } catch (e) { return null; }
    if (!st.isFile() || Number(st.size) < ZIP_WORKER_MIN_BYTES) return null;
  }
  const runner = require('./zip-worker-run');
  const fsp = require('fs/promises');
  // 注意：res == null（worker 未接管）时不能清理——主线程马上要接着往同一个 outDir 写。
  // 只有 runZipWorker reject（超时/异常退出/worker 内报错）才说明 worker 真的动过磁盘。
  let res;
  const before = await snapshotTree(fsp, nodePath, outDir);
  try {
    res = await runner.runZipWorker(
      { op: 'extract', zipPath, outDir },
      { useWorker: o.useWorker, timeoutMs: o.timeoutMs }
    );
  } catch (err) {
    await cleanupNewEntries(fsp, nodePath, outDir, before);
    throw err;
  }
  if (!res) return null;
  return { outDir: res.outDir || outDir, entries: Number(res.entries) || 0, engine: 'worker' };
}

/** 入口：满足条件才接管，否则返回 null（调用方继续走 adm-zip）。 */
async function compressIfLarge(opts) {
  const { paths, outZip, fsp, path, tempNames } = opts;
  if (!Array.isArray(paths) || paths.length !== 1) return null;
  const dir = paths[0];
  let st;
  try { st = await fsp.stat(dir); } catch (e) { return null; }
  if (!st.isDirectory()) return null;
  const { bytes } = await measureDirBytes(dir, fsp, path, LARGE_DIR_BYTES);
  if (!shouldUse7za({ pathCount: 1, isDir: true, bytes })) return null;
  return compressDirWith7za({ dir, outZip, fsp, path, tempNames, execFileImpl: opts.execFileImpl });
}

/** 压缩分流入口：超大单目录交给 7za，其余满足条件的交给 worker，
 * 都不接管返回 null（调用方继续走主线程 adm-zip）。 */
async function compressIfNeeded(opts) {
  const large = await compressIfLarge(opts);
  if (large) return large;
  const worker = await compressInWorker(opts);
  if (worker) return worker;
  return null;
}

module.exports = {
  LARGE_DIR_BYTES, ZIP_WORKER_MIN_BYTES, shouldUse7za, measureDirBytes, compressDirWith7za, compressIfLarge,
  shouldUseWorkerCompress, compressInWorker, extractInWorker, compressIfNeeded,
};