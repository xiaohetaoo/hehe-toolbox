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

const LARGE_DIR_BYTES = 1024 * 1024 * 1024;
const COMPRESS_TIMEOUT_MS = 60 * 60 * 1000;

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

module.exports = {
  LARGE_DIR_BYTES, shouldUse7za, measureDirBytes, compressDirWith7za, compressIfLarge,
};