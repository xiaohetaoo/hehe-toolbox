'use strict';
const fs = require('fs');
const tempNames = require('./temp-names');

async function lstatIfExists(file, fsp = fs.promises) {
  try { return await fsp.lstat(file); }
  catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null;
    throw e;
  }
}

function entityValidator(headers) {
  const etag = headers.get('etag');
  if (etag && !/^W\//i.test(etag)) return etag;
  const modified = headers.get('last-modified');
  return modified && Number.isFinite(Date.parse(modified)) ? modified : null;
}

/* 下载入口只接受 http/https，禁止 data:/file:/blob: 等可读本地或内联内容的协议。
 * 重定向后的最终 URL 也要复查，避免 https 跳到 file/data。 */
function assertHttpUrl(raw, label) {
  let u;
  try { u = new URL(String(raw)); } catch (e) { throw new Error((label || '下载地址') + '无效'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error((label || '下载地址') + '仅支持 http/https');
  }
  if (!u.hostname) throw new Error((label || '下载地址') + '缺少主机名');
  return u;
}

/** Stream retries only within the same validated HTTP representation.
 * Dependencies are injectable so tests use local servers and bounded delays.
 */
async function download(url, dest, id, ctrl, label, dependencies = {}) {
  assertHttpUrl(url);
  const request = dependencies.fetch || fetch;
  const send = dependencies.send || (() => {});
  const pause = dependencies.pause || (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const tmp = tempNames.downloadPart(dest);
  /* 【下载开始那一刻目标的身份，决定收尾时能不能覆盖】
   * 调用方（NET.DOWNLOAD）在起任务前已用 checkOverwritable/ existsSync 问过用户；
   * 但下载可能持续几分钟，这期间用户完全可能在资源管理器里新建/替换同名文件。
   * 旧收尾直接 rename，Windows 上会静默覆盖那个新文件。这里把「开始时已存在」
   * 记为唯一允许覆盖的依据，并记下文件身份（inode + 大小 + mtime）；
   * 下载期间同一路径若被换成目录或另一个文件，收尾必须拒绝，不能把目录当
   * “旧文件”改名让位 —— 那会把用户整个目录挪到 .hehe-dlbak-* 再换成文件。 */
  const destLst = await lstatIfExists(dest);
  const destExisted = !!destLst;
  const destSig = destLst ? {
    dev: destLst.dev, ino: destLst.ino, size: destLst.size, mtimeMs: destLst.mtimeMs,
    dir: destLst.isDirectory(),
  } : null;
  if (destSig && destSig.dir) throw new Error('目标路径是目录，不能作为下载文件：' + dest);

  let owned = false, got = 0, total = 0, validator = null, lastEmit = 0;
  const cleanup = async () => {
    if (!owned) return;
    for (let attempt = 0; attempt < 5; attempt++) {
      try { await fs.promises.rm(tmp, { force: true }); return; }
      catch (e) { if (attempt === 4) throw e; await pause(200); }
    }
  };
  try {
    for (let attempt = 0; attempt < 6; attempt++) {
      let file = null, reader = null;
      try {
        if (ctrl.signal.aborted) throw new Error('ABORTED');
        // Unvalidated partial data cannot be resumed safely.
        if (!validator || !total) got = 0;
        const headers = { 'Accept-Encoding': 'identity' };
        if (got > 0) { headers.Range = 'bytes=' + got + '-'; headers['If-Range'] = validator; }
        const response = await request(url, { signal: ctrl.signal, redirect: 'follow', headers });
        if (response.url) assertHttpUrl(response.url, '下载重定向地址');
        if (response.status === 416) {
          got = 0; total = 0; validator = null;
          if (response.body) await response.body.cancel().catch(() => {});
          throw new Error('服务器拒绝续传，将从零重新下载');
        }
        if (!response.ok) {
          if (response.body) await response.body.cancel().catch(() => {});
          throw new Error('下载源响应 ' + response.status);
        }
        reader = response.body.getReader();
        const encoding = response.headers.get('content-encoding');
        const encoded = !!encoding && encoding.toLowerCase() !== 'identity';
        const nextValidator = entityValidator(response.headers);
        const lengthHeader = response.headers.get('content-length');
        const length = lengthHeader === null ? null : Number(lengthHeader);
        if (response.status === 206) {
          const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') || '');
          if (!got || !validator || !range || encoded || Number(range[1]) !== got ||
              Number(range[3]) !== total || Number(range[2]) < got || Number(range[2]) >= total ||
              (length !== null && length !== Number(range[2]) - got + 1) ||
              (nextValidator && nextValidator !== validator)) {
            got = 0; total = 0; validator = null;
            throw new Error('续传资源或范围已变化，将重新下载');
          }
        } else if (response.status === 200) {
          got = 0;
          total = !encoded && Number.isSafeInteger(length) && length >= 0 ? length : 0;
          validator = encoded ? null : nextValidator;
        } else {
          throw new Error('下载源返回了不支持的状态 ' + response.status);
        }
        /* 【孤儿分片必须先清掉】
         * owned=false 表示这份 .part 不是本进程本轮建的 —— 典型来源是
         * 上一次进程被强杀/崩溃后留在盘上的分片。此时用 'wx' 打开会直接
         * EEXIST，而重试 6 次每轮都是同一个 EEXIST，用户看到的是
         * 「下载失败（已重试 6 次）：EEXIST」—— 明明什么都没下，却怎么点都失败。
         * 没有 owned 就没有可续的偏移，先删掉从头来。 */
        if (!owned) await fs.promises.rm(tmp, { force: true }).catch(() => {});
        file = await fs.promises.open(tmp, owned ? (got ? 'a' : 'w') : 'wx');
        owned = true;
        /* 续传前必须核对分片实际大小：外部清理工具/另一个实例可能在
         * stat 与 open 之间把分片删掉，`open('a')` 会静默新建一个空文件，
         * 接着只写入剩余字节 —— 最终体积刚好等于 total，内容却少了前半段。
         * 大小不符就丢掉这次续传偏移，下一轮从头下载。 */
        if (got > 0) {
          const st = await fs.promises.stat(tmp).catch(() => null);
          if (!st || st.size !== got) {
            await file.close().catch(() => {}); file = null;
            owned = false;
            got = 0; total = 0; validator = null;
            throw new Error('续传分片已丢失或被改动，将重新下载');
          }
        }
        while (true) {
          const { done, value } = await reader.read();
          if (ctrl.signal.aborted) throw new Error('ABORTED');
          if (done) break;
          await file.writeFile(value);
          got += value.length;
          const now = Date.now();
          if (now - lastEmit > 400) {
            lastEmit = now;
            send('job:stream', { id, data: JSON.stringify({ pct: total ? Math.min(99, got / total * 100) : 0, mb: got / 1048576, totalMB: total / 1048576, label }) });
          }
        }
        if (!got || (total > 0 && got !== total)) throw new Error('下载内容为空或体积不符');
        await file.close(); file = null;
        /* 下载期间目标发生了身份变化：不能覆盖，更不能把目录当旧文件让位。
         * - 开始时不存在，结束时出现（文件/目录/链接）→ 拒绝；
         * - 开始时是文件，期间被替换成目录 → 拒绝；
         * - 开始时是文件，期间被换成另一个文件（inode/大小/mtime 变化）→ 拒绝；
         * - 开始时是文件，期间被删除 → 允许写入（没有旧内容可保护）。
         * 同一文件被其他程序 touch 导致 mtime 变化时，inode 相同仍放行；
         * 只有拿不到 inode 的极少数平台才退回 size+mtime 比较。 */
        const after = await lstatIfExists(dest);
        if (!destExisted) {
          if (after) {
            const noClobber = new Error('目标文件在下载期间已出现，为避免覆盖已拒绝：' + dest);
            noClobber.name = 'DEST_APPEARED';
            throw noClobber;
          }
        } else if (after) {
          if (after.isDirectory()) {
            const changed = new Error('目标路径在下载期间变成了目录，为避免移动目录已拒绝：' + dest);
            changed.name = 'DEST_CHANGED';
            throw changed;
          }
          const sameIno = after.ino && destSig.ino && after.ino === destSig.ino && after.dev === destSig.dev;
          const sameMeta = !after.ino && after.size === destSig.size && after.mtimeMs === destSig.mtimeMs;
          if (!sameIno && !sameMeta) {
            const changed = new Error('目标文件在下载期间被替换，为避免覆盖新文件已拒绝：' + dest);
            changed.name = 'DEST_CHANGED';
            throw changed;
          }
        }
        /* 【目标是已存在的文件时不能直接 rename】
         * Windows 的 rename 不覆盖（EEXIST/EPERM），而"下载到同名文件"是最常见
         * 的场景（用户确认覆盖、或重复下载同一文件）。原实现直接 rename，
         * 于是每次都失败、还白白重试 6 遍把整个文件重新下一遍。
         * 与 ipc/fs-ops.js 的 writeFileAtomic 同一套做法：旧文件先让位，
         * 新文件上位失败就把旧文件改回去 —— 任何一步失败都不会两份都没。 */
        try {
          await fs.promises.rename(tmp, dest);
        } catch (renameErr) {
          const bak = dest + '.hehe-dlbak-' + Date.now();
          /* 【让位前再核对一次目标身份】after 检查与 rename 之间仍有窗口：
           * 开始时不存在却在这时出现、或旧文件被换成另一个文件，都不能把
           * 新目标改名成 .hehe-dlbak-* 再删掉。 */
          const cur = await lstatIfExists(dest);
          if (!destExisted) {
            if (cur) {
              const appeared = new Error('目标文件在下载收尾期间已出现，为避免覆盖已拒绝：' + dest);
              appeared.name = 'DEST_APPEARED';
              throw appeared;
            }
            /* 开始时没有旧文件，就没有需要让位的对象；rename 失败只能是
             * 权限/占用/路径问题，不能走「把目标改名再删」的分支。 */
            await fs.promises.rm(tmp, { force: true }).catch(() => {});
            throw renameErr;
          }
          if (cur) {
            const sameIno2 = cur.ino && destSig.ino && cur.ino === destSig.ino && cur.dev === destSig.dev;
            const sameMeta2 = !cur.ino && cur.size === destSig.size && cur.mtimeMs === destSig.mtimeMs;
            if (cur.isDirectory() || (!sameIno2 && !sameMeta2)) {
              const changed = new Error('目标文件在下载收尾期间被替换，为避免覆盖新文件已拒绝：' + dest);
              changed.name = 'DEST_CHANGED';
              throw changed;
            }
          }
          let moved = false;
          try { await fs.promises.rename(dest, bak); moved = true; } catch (e2) { /* 目标不存在或不让动 */ }
          /* 【让位之后再验一次】检查与 rename 之间仍可能被换掉；至少要保证
           * 被移到 bak 的确实是开始时的那个旧文件，不能把别人刚放下的新文件删掉。 */
          if (moved) {
            const bakStat = await fs.promises.lstat(bak).catch(() => null);
            const sameIno3 = !!bakStat && !!bakStat.ino && !!destSig.ino && bakStat.ino === destSig.ino && bakStat.dev === destSig.dev;
            const sameMeta3 = !!bakStat && !bakStat.ino && bakStat.size === destSig.size && bakStat.mtimeMs === destSig.mtimeMs;
            if (!bakStat || (!sameIno3 && !sameMeta3)) {
              try { await fs.promises.rename(bak, dest); }
              catch (e4) {
                const fatal = new Error('下载收尾时目标被替换且无法恢复，原文件已保全在：' + bak + '（请手动改回原名）');
                fatal.name = 'DEST_ROLLBACK_FAILED';
                throw fatal;
              }
              const changed = new Error('目标文件在下载收尾期间被替换，为避免覆盖新文件已拒绝：' + dest);
              changed.name = 'DEST_CHANGED';
              throw changed;
            }
          }
          try {
            await fs.promises.rename(tmp, dest);
          } catch (e3) {
            if (moved) {
              try { await fs.promises.rename(bak, dest); }
              catch (e4) {
                /* 原文件已经让位、新文件又没上位、连改回原名也失败：
                 * 不能再静默重试 —— 原文件此刻只存在于 .hehe-dlbak-* 下，
                 * 必须把路径明确告诉用户，否则等同于“下载把原文件弄丢了”。 */
                const fatal = new Error('下载写入失败且原文件回滚失败，原文件已保全在：' + bak + '（请手动改回原名）');
                fatal.name = 'DEST_ROLLBACK_FAILED';
                throw fatal;
              }
            }
            throw e3;
          }
          if (moved) await fs.promises.rm(bak, { force: true }).catch(() => {});
        }
        owned = false;
        return { size: got };
      } catch (error) {
        // Release both handles before inspecting the offset or retrying on Windows.
        if (reader) { await reader.cancel().catch(() => {}); reader = null; }
        if (file) { await file.close().catch(() => {}); file = null; }
        if (ctrl.signal.aborted || error.message === 'ABORTED') throw new Error('下载已取消');
        /* 目标在下载期间被别的程序创建/替换：换一次也一样，重试只会拖时间。 */
        if (error.name === 'DEST_APPEARED' || error.name === 'DEST_CHANGED' ||
            error.name === 'DEST_ROLLBACK_FAILED') throw error;
        /* 【stat 可能因分片被外部删掉而 ENOENT】
         * 这里唯一的目的是「断了之后从已下载的偏移续传」。
         * 读不到大小只意味着"没有可续的偏移"，按 got=0 从头重试即可 ——
         * 但**绝不能让它覆盖真正的失败原因**（规则第 5 条：坏了要说清为什么）。
         * 原来裸 await stat：分片被清理工具/另一个实例删掉时，
         * 抛出的 ENOENT 会盖掉 error（真正的死因），用户看到的是
         * 「下载失败：ENOENT: no such file or directory」而无从判断。 */
        if (owned) {
          try {
            got = (await fs.promises.stat(tmp)).size;
          } catch (statErr) {
            /* 分片没了：把偏移归零，让下一轮从头下；死因保留在 error 里 */
            got = 0;
            owned = false;
          }
        }
        if (attempt === 5) throw new Error('下载失败（已重试 6 次）：' + error.message);
        send('job:stream', { id, data: JSON.stringify({ stage: 'retry', attempt: attempt + 1, label, reason: error.message }) });
        await pause(1500);
      } finally {
        if (reader) await reader.cancel().catch(() => {});
        if (file) await file.close().catch(() => {});
      }
    }
    throw new Error('下载失败');
  } finally {
    /* 【清理失败不能盖掉真正的失败原因】
     * cleanup 会重试 5 次，仍失败时 throw。若这里不吞，用户看到的是
     * “EPERM: .part 删不掉”，而不是网络/磁盘/取消这类真正的原因；
     * 残留分片下一次下载会按 owned=false 重新清掉。 */
    try { await cleanup(); } catch (e) { /* 交给下一次下载处理 */ }
  }
}

module.exports = { download, entityValidator, lstatIfExists, assertHttpUrl };
