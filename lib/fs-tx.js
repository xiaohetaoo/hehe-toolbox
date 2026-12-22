'use strict';
/* 多文件批量重命名事务（可注入 fsp / path / 日志回调，便于真实文件与故障注入测试）。
 * 语义：全有或全无；暂存阶段、提交阶段任一步失败都会回滚；还原失败时保留记录供 recover()。
 */
function validateShape(plan, path, norm) {
  const errors = [];
  if (!Array.isArray(plan) || !plan.length) return ['重命名计划为空'];
  if (plan.length > 1000) return ['一次最多处理 1000 个文件'];
  const seenFrom = new Set(), seenTo = new Set();
  for (const item of plan) checkItemShape(item, path, norm, seenFrom, seenTo, errors);
  return errors;
}

function checkItemShape(item, path, norm, seenFrom, seenTo, errors) {
  if (!item || typeof item.from !== 'string' || typeof item.to !== 'string' || !item.from.trim() || !item.to.trim()) {
    errors.push('路径必须是非空字符串'); return;
  }
  const rf = path.resolve(item.from), rt = path.resolve(item.to);
  if (!path.isAbsolute(item.from) || !path.isAbsolute(item.to)) errors.push('需要绝对路径：' + item.from);
  if (norm(path.dirname(rf)) !== norm(path.dirname(rt))) errors.push('只允许同目录内重命名：' + item.to);
  if (path.resolve(item.from) === path.resolve(item.to)) errors.push('源与目标相同：' + item.from);
  if (seenFrom.has(norm(rf))) errors.push('源路径重复：' + item.from);
  if (seenTo.has(norm(rt))) errors.push('目标路径重复：' + item.to);
  seenFrom.add(norm(rf)); seenTo.add(norm(rt));
}

async function recoverRecord(raw, ctx) {
  if (!raw || raw.state === 'restored' || !raw.from) return 'skip';
  const rec = { from: raw.from, to: raw.to, tmp: raw.tmp, state: raw.state };
  const tmpExists = rec.tmp ? await ctx.pathExists(rec.tmp) : false;
  const toExists = rec.to ? await ctx.pathExists(rec.to) : false;
  if (tmpExists && toExists) return { ambiguous: rec };
  if (tmpExists) { await ctx.fsp.rename(rec.tmp, rec.from); return 'restored'; }
  if (toExists) { await ctx.fsp.rename(rec.to, rec.from); return 'restored'; }
  return 'skip';
}

function makeFsTx(deps) {
  const d = deps || {};
  const fsp = d.fsp;
  const path = d.path;
  const isWin = d.isWin !== undefined ? !!d.isWin : process.platform === 'win32';
  const prefix = d.prefix || '.hehe-tx-';
  const nonce = d.nonce || String(Date.now());
  const journal = typeof d.journal === 'function' ? d.journal : async () => {};
  const norm = (p) => (isWin ? String(p).toLowerCase() : String(p));
  const snapshot = (records) => records.map((r) => ({ from: r.from, to: r.to, tmp: r.tmp, state: r.state }));
  const fail = (message) => Object.assign(new Error(message), { code: 'FS_TX_INVALID' });

  async function pathExists(p) {
    try { await fsp.lstat(p); return true; }
    catch (e) { if (e && e.code === 'ENOENT') return false; throw e; }
  }

  async function validate(plan) {
    const errors = validateShape(plan, path, norm);
    if (errors.length) return errors;
    const sources = new Set(plan.map((x) => norm(path.resolve(x.from))));
    for (const item of plan) {
      const rf = path.resolve(item.from), rt = path.resolve(item.to);
      if (!(await pathExists(rf))) { errors.push('源文件不存在：' + item.from); continue; }
      if (!sources.has(norm(rt)) && await pathExists(rt)) errors.push('目标已存在且不在本次计划内：' + item.to);
    }
    return errors;
  }

  async function tempName(from, seq) {
    const dir = path.dirname(from);
    const cand = dir + (dir.endsWith(path.sep) ? '' : path.sep) + prefix + nonce + '-' + seq + path.extname(from);
    if (await pathExists(cand)) throw fail('临时名冲突：' + cand);
    return cand;
  }

  async function save(records) {
    try { await journal(snapshot(records)); } catch (e) { /* 日志回调失败不掩盖文件操作结果 */ }
  }

  async function restoreOne(rec, restoreFailures) {
    const src = rec.state === 'committed' ? rec.to : rec.tmp;
    try { await fsp.rename(src, rec.from); rec.state = 'restored'; }
    catch (e) { restoreFailures.push({ from: rec.from, to: rec.to, path: src, err: e && e.message || String(e) }); }
  }

  async function abortStage(records, failedRec, err) {
    const restoreFailures = [];
    for (let i = records.length - 1; i >= 0; i--) {
      if (records[i].state === 'staged') await restoreOne(records[i], restoreFailures);
    }
    const unresolved = restoreFailures.length ? records.filter((r) => r.state === 'staged') : [];
    await save(unresolved);
    return {
      ok: false, renamed: 0,
      failures: [{ from: failedRec.from, to: failedRec.to, phase: 'stage', err: err && err.message || String(err) }],
      rollbackFailures: restoreFailures, unresolved: snapshot(unresolved),
    };
  }

  async function abortCommit(records, failedIndex, err) {
    const failedRec = records[failedIndex];
    const restoreFailures = [];
    if (failedRec.state === 'staged') await restoreOne(failedRec, restoreFailures);
    for (let i = records.length - 1; i >= 0; i--) {
      if (i === failedIndex) continue;
      const st = records[i].state;
      if (st === 'staged' || st === 'committed') await restoreOne(records[i], restoreFailures);
    }
    const unresolved = records.filter((r) => r.state === 'staged' || r.state === 'committed');
    await save(unresolved);
    return {
      ok: false, renamed: 0,
      failures: [{ from: failedRec.from, to: failedRec.to, phase: 'commit', err: err && err.message || String(err) }],
      rollbackFailures: restoreFailures, unresolved: snapshot(unresolved),
    };
  }

  async function run(plan) {
    const invalid = await validate(plan);
    if (invalid.length) return { ok: false, renamed: 0, validationErrors: invalid, failures: [] };
    const records = plan.map((x, i) => ({
      from: path.resolve(x.from), to: path.resolve(x.to), tmp: '', state: 'pending', seq: i + 1,
    }));
    await save(records);
    for (const rec of records) {
      try {
        rec.tmp = await tempName(rec.from, rec.seq);
        await fsp.rename(rec.from, rec.tmp);
        rec.state = 'staged';
      } catch (e) { return abortStage(records, rec, e); }
      await save(records);
    }
    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      try {
        await fsp.rename(rec.tmp, rec.to);
        rec.state = 'committed';
      } catch (e) { return abortCommit(records, i, e); }
      await save(records);
    }
    await save([]);
    return { ok: true, renamed: records.length, failures: [] };
  }

  async function recover(records) {
    if (!Array.isArray(records)) return { restored: 0, failed: [] };
    const failed = [];
    let restored = 0;
    const ctx = { fsp, pathExists };
    for (const raw of records) {
      try {
        const res = await recoverRecord(raw, ctx);
        if (res === 'restored') restored++;
        else if (typeof res === 'object' && res.ambiguous) failed.push({ from: raw.from, to: raw.to, path: raw.tmp, err: '临时文件与目标文件同时存在' });
      } catch (e) {
        failed.push({ from: raw.from, to: raw.to, path: raw.state === 'committed' ? raw.to : raw.tmp, err: e && e.message || String(e) });
      }
    }
    return { restored, failed };
  }

  return { validate, run, recover };
}

module.exports = { makeFsTx, validateShape };