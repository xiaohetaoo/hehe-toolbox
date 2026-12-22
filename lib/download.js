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

function destAppearedError(dest, when) {
  const err = new Error('目标文件在' + when + '已出现，为避免覆盖已拒绝：' + dest);
  err.name = 'DEST_APPEARED';
  return err;
}

function destChangedError(dest, when) {
  const err = new Error('目标文件在' + when + '被替换，为避免覆盖新文件已拒绝：' + dest);
  err.name = 'DEST_CHANGED';
  return err;
}

function sameIdentity(st, sig) {
  if (!st || st.isDirectory()) return false;
  const sameIno = st.ino && sig.ino && st.ino === sig.ino && st.dev === sig.dev;
  if (sameIno) return true;
  return !st.ino && !sig.ino && st.size === sig.size && st.mtimeMs === sig.mtimeMs;
}

async function cancelBody(response) {
  if (response.body) await response.body.cancel().catch(() => {});
}

function parseContentRange(header) {
  const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(header || '');
  if (!m) return null;
  return { start: Number(m[1]), end: Number(m[2]), total: Number(m[3]) };
}

function isValidPartial(state, range, length, encoded, nextValidator) {
  if (!state.got || !state.validator || !range || encoded) return false;
  if (range.start !== state.got || range.total !== state.total) return false;
  if (range.end < state.got || range.end >= state.total) return false;
  if (length !== null && length !== range.end - state.got + 1) return false;
  return !nextValidator || nextValidator === state.validator;
}

function applyResponseMeta(response, state, headers, encoded, nextValidator) {
  if (response.status === 206) {
    const range = parseContentRange(headers.get('content-range'));
    const lengthHeader = headers.get('content-length');
    const length = lengthHeader === null ? null : Number(lengthHeader);
    if (!isValidPartial(state, range, length, encoded, nextValidator)) {
      state.got = 0; state.total = 0; state.validator = null;
      throw new Error('续传资源或范围已变化，将重新下载');
    }
    return;
  }
  if (response.status !== 200) throw new Error('下载源返回了不支持的状态 ' + response.status);
  const lengthHeader = headers.get('content-length');
  const length = lengthHeader === null ? null : Number(lengthHeader);
  state.got = 0;
  state.total = !encoded && Number.isSafeInteger(length) && length >= 0 ? length : 0;
  state.validator = encoded ? null : nextValidator;
}

/* 校验响应状态与续传区间，必要时重置偏移；返回读取器与总大小等上下文。 */
async function openResponseReader(response, state, url) {
  if (response.url) assertHttpUrl(response.url, '下载重定向地址');
  if (response.status === 416) {
    state.got = 0; state.total = 0; state.validator = null;
    await cancelBody(response);
    throw new Error('服务器拒绝续传，将从零重新下载');
  }
  if (!response.ok) {
    await cancelBody(response);
    throw new Error('下载源响应 ' + response.status);
  }
  const reader = response.body.getReader();
  const encoding = response.headers.get('content-encoding');
  const encoded = !!encoding && encoding.toLowerCase() !== 'identity';
  const nextValidator = entityValidator(response.headers);
  applyResponseMeta(response, state, response.headers, encoded, nextValidator);
  return reader;
}

/* 打开分片文件。孤儿分片先清理；续传前核对实际大小，避免静默新建空文件少写前半段。 */
async function openPartFile(tmp, state) {
  if (!state.owned) await fs.promises.rm(tmp, { force: true }).catch(() => {});
  const file = await fs.promises.open(tmp, state.owned ? (state.got ? 'a' : 'w') : 'wx');
  state.owned = true;
  if (state.got > 0) {
    const st = await fs.promises.stat(tmp).catch(() => null);
    if (!st || st.size !== state.got) {
      await file.close().catch(() => {});
      state.owned = false;
      state.got = 0; state.total = 0; state.validator = null;
      throw new Error('续传分片已丢失或被改动，将重新下载');
    }
  }
  return file;
}

async function writeResponseBody(reader, file, state, ctrl, id, label, send) {
  for (;;) {
    const { done, value } = await reader.read();
    if (ctrl.signal.aborted) throw new Error('ABORTED');
    if (done) break;
    await file.writeFile(value);
    state.got += value.length;
    const now = Date.now();
    if (now - state.lastEmit > 400) {
      state.lastEmit = now;
      send('job:stream', { id, data: JSON.stringify({ pct: state.total ? Math.min(99, state.got / state.total * 100) : 0, mb: state.got / 1048576, totalMB: state.total / 1048576, label }) });
    }
  }
  if (!state.got || (state.total > 0 && state.got !== state.total)) throw new Error('下载内容为空或体积不符');
}

/* 下载期间目标发生身份变化：不能覆盖，更不能把目录当旧文件让位。 */
function assertDestUnchanged(after, destExisted, destSig, dest) {
  if (!destExisted) {
    if (after) throw destAppearedError(dest, '下载期间');
    return;
  }
  if (!after) return;
  if (after.isDirectory()) {
    const changed = new Error('目标路径在下载期间变成了目录，为避免移动目录已拒绝：' + dest);
    changed.name = 'DEST_CHANGED';
    throw changed;
  }
  if (!sameIdentity(after, destSig)) throw destChangedError(dest, '下载期间');
}

async function rollbackOrThrow(bak, dest) {
  try { await fs.promises.rename(bak, dest); }
  catch (e4) {
    const fatal = new Error('下载写入失败且原文件回滚失败，原文件已保全在：' + bak + '（请手动改回原名）');
    fatal.name = 'DEST_ROLLBACK_FAILED';
    throw fatal;
  }
}

async function renameAfterBackup(tmp, dest, bak, moved) {
  try { await fs.promises.rename(tmp, dest); }
  catch (e3) {
    if (moved) await rollbackOrThrow(bak, dest);
    throw e3;
  }
}

/* 目标是已存在文件时 Windows 的 rename 不覆盖：旧文件先让位，新文件上位失败就恢复。 */
async function commitRenamed(tmp, dest, destExisted, destSig, renameErr) {
  const bak = dest + '.hehe-dlbak-' + Date.now();
  const cur = await lstatIfExists(dest);
  if (!destExisted) {
    if (cur) throw destAppearedError(dest, '下载收尾期间');
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
    throw renameErr;
  }
  if (cur && !sameIdentity(cur, destSig)) throw destChangedError(dest, '下载收尾期间');
  let moved = false;
  try { await fs.promises.rename(dest, bak); moved = true; } catch (e2) { /* 目标不存在或不让动 */ }
  if (moved) {
    const bakStat = await fs.promises.lstat(bak).catch(() => null);
    if (!bakStat || !sameIdentity(bakStat, destSig)) {
      try { await fs.promises.rename(bak, dest); }
      catch (e4) {
        const fatal = new Error('下载收尾时目标被替换且无法恢复，原文件已保全在：' + bak + '（请手动改回原名）');
        fatal.name = 'DEST_ROLLBACK_FAILED';
        throw fatal;
      }
      throw destChangedError(dest, '下载收尾期间');
    }
  }
  await renameAfterBackup(tmp, dest, bak, moved);
  if (moved) await fs.promises.rm(bak, { force: true }).catch(() => {});
}

async function commitDownload(tmp, dest, destExisted, destSig) {
  try {
    await fs.promises.rename(tmp, dest);
  } catch (renameErr) {
    await commitRenamed(tmp, dest, destExisted, destSig, renameErr);
  }
}

async function cleanupPart(tmp, state, pause) {
  if (!state.owned) return;
  for (let attempt = 0; attempt < 5; attempt++) {
    try { await fs.promises.rm(tmp, { force: true }); return; }
    catch (e) { if (attempt === 4) throw e; await pause(200); }
  }
}

function buildHeaders(state) {
  const headers = { 'Accept-Encoding': 'identity' };
  if (state.got > 0) { headers.Range = 'bytes=' + state.got + '-'; headers['If-Range'] = state.validator; }
  return headers;
}

function isFinalDestError(error) {
  return error.name === 'DEST_APPEARED' || error.name === 'DEST_CHANGED' ||
    error.name === 'DEST_ROLLBACK_FAILED';
}

async function readDestInfo(dest) {
  const destLst = await lstatIfExists(dest);
  const destExisted = !!destLst;
  const destSig = destLst ? {
    dev: destLst.dev, ino: destLst.ino, size: destLst.size, mtimeMs: destLst.mtimeMs,
    dir: destLst.isDirectory(),
  } : null;
  if (destSig && destSig.dir) throw new Error('目标路径是目录，不能作为下载文件：' + dest);
  return { destExisted, destSig };
}

async function handleAttemptFailure(error, ctx, state, attempt) {
  if (ctx.ctrl.signal.aborted || error.message === 'ABORTED') throw new Error('下载已取消');
  /* 目标在下载期间被别的程序创建/替换：换一次也一样，重试只会拖时间。 */
  if (isFinalDestError(error)) throw error;
  /* 【stat 可能因分片被外部删掉而 ENOENT】
   * 读不到大小只意味着没有可续的偏移，按 got=0 从头重试即可，
   * 但绝不能让它覆盖真正的失败原因。 */
  if (state.owned) {
    try {
      state.got = (await fs.promises.stat(ctx.tmp)).size;
    } catch (statErr) {
      state.got = 0;
      state.owned = false;
    }
  }
  if (attempt === 5) throw new Error('下载失败（已重试 6 次）：' + error.message);
  ctx.send('job:stream', { id: ctx.id, data: JSON.stringify({ stage: 'retry', attempt: attempt + 1, label: ctx.label, reason: error.message }) });
  await ctx.pause(1500);
}

async function runAttempt(ctx, state, attempt) {
  let file = null, reader = null;
  try {
    if (ctx.ctrl.signal.aborted) throw new Error('ABORTED');
    if (!state.validator || !state.total) state.got = 0;
    const response = await ctx.request(ctx.url, { signal: ctx.ctrl.signal, redirect: 'follow', headers: buildHeaders(state) });
    reader = await openResponseReader(response, state, ctx.url);
    file = await openPartFile(ctx.tmp, state);
    await writeResponseBody(reader, file, state, ctx.ctrl, ctx.id, ctx.label, ctx.send);
    await file.close(); file = null;
    const after = await lstatIfExists(ctx.dest);
    assertDestUnchanged(after, ctx.destExisted, ctx.destSig, ctx.dest);
    await commitDownload(ctx.tmp, ctx.dest, ctx.destExisted, ctx.destSig);
    state.owned = false;
    return { size: state.got };
  } catch (error) {
    // Release both handles before inspecting the offset or retrying on Windows.
    if (reader) { await reader.cancel().catch(() => {}); reader = null; }
    if (file) { await file.close().catch(() => {}); file = null; }
    await handleAttemptFailure(error, ctx, state, attempt);
    return null;
  } finally {
    if (reader) await reader.cancel().catch(() => {});
    if (file) await file.close().catch(() => {});
  }
}

/** 流式下载，只在同一已验证的 HTTP 表示内重试；依赖可注入以便本地测试。 */
async function download(url, dest, id, ctrl, label, dependencies = {}) {
  assertHttpUrl(url);
  const ctx = {
    url, dest, id, ctrl, label,
    request: dependencies.fetch || fetch,
    send: dependencies.send || (() => {}),
    pause: dependencies.pause || (ms => new Promise(resolve => setTimeout(resolve, ms))),
    tmp: tempNames.downloadPart(dest),
    destExisted: false,
    destSig: null,
  };
  const info = await readDestInfo(dest);
  ctx.destExisted = info.destExisted;
  ctx.destSig = info.destSig;
  const state = { owned: false, got: 0, total: 0, validator: null, lastEmit: 0 };
  try {
    for (let attempt = 0; attempt < 6; attempt++) {
      const result = await runAttempt(ctx, state, attempt);
      if (result) return result;
    }
    throw new Error('下载失败');
  } finally {
    /* 清理失败不能盖掉真正的失败原因。 */
    try { await cleanupPart(ctx.tmp, state, ctx.pause); } catch (e) { /* 交给下一次下载处理 */ }
  }
}

module.exports = { download, entityValidator, lstatIfExists, assertHttpUrl };