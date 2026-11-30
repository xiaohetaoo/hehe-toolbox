'use strict';
const fs = require('fs');
const tempNames = require('./temp-names');

function entityValidator(headers) {
  const etag = headers.get('etag');
  if (etag && !/^W\//i.test(etag)) return etag;
  const modified = headers.get('last-modified');
  return modified && Number.isFinite(Date.parse(modified)) ? modified : null;
}

/** Stream retries only within the same validated HTTP representation.
 * Dependencies are injectable so tests use local servers and bounded delays.
 */
async function download(url, dest, id, ctrl, label, dependencies = {}) {
  const request = dependencies.fetch || fetch;
  const send = dependencies.send || (() => {});
  const pause = dependencies.pause || (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const tmp = tempNames.downloadPart(dest);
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
          let moved = false;
          try { await fs.promises.rename(dest, bak); moved = true; } catch (e2) { /* 目标不存在或不让动 */ }
          try {
            await fs.promises.rename(tmp, dest);
          } catch (e3) {
            if (moved) await fs.promises.rename(bak, dest).catch(() => {});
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
  } finally { await cleanup(); }
}

module.exports = { download, entityValidator };
