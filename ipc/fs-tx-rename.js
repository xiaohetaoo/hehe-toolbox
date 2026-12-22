'use strict';
/* 批量重命名事务 IPC 入口：把渲染层计划交给 lib/fs-tx.js，执行前后做路径闸门校验，
 * 并把未完成事务落盘到 userData，供应用崩溃/断电后恢复。 */
const CH = require('../lib/channels').CHANNELS;
const { makeFsTx } = require('../lib/fs-tx');

function normalizeItem(item, deps) {
  const { path, pathGuard } = deps;
  if (!item || typeof item.from !== 'string' || typeof item.to !== 'string' || !item.from.trim() || !item.to.trim()) {
    throw new Error('重命名计划的路径必须是非空字符串');
  }
  const from = item.from.trim(), to = item.to.trim();
  for (const [label, value] of [['源路径', from], ['目标路径', to]]) {
    if (pathGuard.isDriveRelativePath(value)) {
      throw pathGuard.err('DRIVE_RELATIVE', label + '是盘符相对路径（如 D:foo），含义不明确，请使用 D:\\... 这样的完整路径');
    }
  }
  if (!path.isAbsolute(from) || !path.isAbsolute(to)) throw new Error('重命名路径必须是绝对路径：' + from);
  const rf = path.resolve(from), rt = path.resolve(to);
  if (path.dirname(rf).toLowerCase() !== path.dirname(rt).toLowerCase()) {
    throw new Error('重命名只允许在同一目录内修改文件名，不能移动到其它目录：' + to);
  }
  const nameBad = pathGuard.checkFileName(path.basename(rt));
  if (nameBad) throw pathGuard.err(nameBad.code, nameBad.reason);
  const srcGuard = pathGuard.checkDeletable(rf, false);
  if (srcGuard) throw pathGuard.err(srcGuard.code, srcGuard.reason, '请换一个源路径（不要指向系统目录或盘符根）');
  const dstGuard = pathGuard.checkOverwritable(rt);
  if (dstGuard) throw pathGuard.err(dstGuard.code, dstGuard.reason, '请换一个目标路径（不要指向系统目录或盘符根）');
  return { from: rf, to: rt };
}

function normalizePlan(raw, deps) {
  if (!Array.isArray(raw) || !raw.length) throw new Error('重命名计划为空');
  if (raw.length > 1000) throw new Error('一次最多处理 1000 个文件');
  return raw.map((item) => normalizeItem(item, deps));
}

function createJournal(file, fsp, path) {
  let last = [];
  return {
    last: () => last,
    async write(records) {
      last = Array.isArray(records) ? records : [];
      const dir = path.dirname(file);
      await fsp.mkdir(dir, { recursive: true });
      const tmp = file + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 8);
      try {
        await fsp.writeFile(tmp, JSON.stringify(last), 'utf8');
        await fsp.rename(tmp, file);
      } catch (e) {
        try { await fsp.rm(tmp, { force: true }); } catch (e2) {}
        throw e;
      }
    },
    async read() {
      try {
        const text = await fsp.readFile(file, 'utf8');
        const data = JSON.parse(text);
        return Array.isArray(data) ? data : [];
      } catch (e) {
        if (e && e.code === 'ENOENT') return [];
        return [];
      }
    },
    async clear() { await this.write([]); },
  };
}

function register(deps) {
  const { handle, fsp, path, userDataDir } = deps;
  const journalPath = path.join(userDataDir(), 'rename-tx-journal.json');
  const journal = createJournal(journalPath, fsp, path);
  const makeTx = () => makeFsTx({
    fsp, path, isWin: process.platform === 'win32',
    nonce: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    journal: (records) => journal.write(records),
  });

  handle(CH.FS.TX_RENAME, async (e, raw) => {
    if (raw == null) {
      const pending = await journal.read();
      if (!pending.length) return { ok: true, restored: 0, failed: [] };
      const res = await makeTx().recover(pending);
      if (!res.failed.length) await journal.clear();
      return { ok: res.failed.length === 0, restored: res.restored, failed: res.failed };
    }
    const plan = normalizePlan(raw, deps);
    const tx = makeTx();
    const result = await tx.run(plan);
    if (result.validationErrors && result.validationErrors.length) {
      const e0 = Object.assign(new Error(result.validationErrors[0]), {
        code: 'FS_TX_INVALID', validationErrors: result.validationErrors,
      });
      throw e0;
    }
    if (result.ok) return result;
    /* 回滚成功时 fs-tx 已经把日志清空；有未解决项则保留日志，界面可再次调用恢复。 */
    return result;
  });
}

module.exports = { register, normalizePlan, createJournal };