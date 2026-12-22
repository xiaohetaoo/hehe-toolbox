'use strict';
/* 文件事务日志启动恢复扫描与幂等性（真实临时目录）：
 * 恢复中断可重试、恢复完成幂等、冲突保留现场不丢原文件、损坏日志保留、日志写失败零副作用。 */
const { t, done, assert } = require('./lib/harness');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const reg = require('../ipc/fs-tx-rename');
const { makeFsTx } = require('../lib/fs-tx');
const pathGuard = require('../lib/path-guard');

function mk() { return fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-txrec-')); }
function rm(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {} }
function faultFsp(opts) {
  const failRename = opts && opts.failRename;
  const failWrite = opts && opts.failWrite;
  return {
    lstat: (p) => fsp.lstat(p),
    mkdir: (p, o) => fsp.mkdir(p, o),
    readFile: (p, enc) => fsp.readFile(p, enc),
    writeFile: async (p, data, enc) => {
      if (failWrite && failWrite(p, data)) {
        throw Object.assign(new Error('注入日志写失败'), { code: 'EIO' });
      }
      return fsp.writeFile(p, data, enc);
    },
    rm: (p, o) => fsp.rm(p, o),
    rename: async (a, b) => {
      if (failRename && failRename(a, b)) {
        throw Object.assign(new Error('注入改名失败'), { code: 'EIO' });
      }
      return fsp.rename(a, b);
    },
  };
}
function registerWith(userDataDir, f) {
  return reg.register({
    handle: () => {},
    fsp: f || fsp,
    path,
    pathGuard,
    userDataDir: () => userDataDir,
  });
}

t('TXR1 启动恢复扫描：中断后可重试，恢复成功清空日志，重复调用幂等且原文件不丢', async () => {
  const dir = mk();
  const ud = path.join(dir, 'ud');
  try {
    fs.mkdirSync(ud, { recursive: true });
    const from = path.join(dir, 'a.txt');
    const to = path.join(dir, 'a2.txt');
    const tmp = path.join(dir, '.hehe-tx-old-1.txt');
    fs.writeFileSync(tmp, 'ORIGINAL');
    const journalPath = path.join(ud, 'rename-tx-journal.json');
    fs.writeFileSync(journalPath, JSON.stringify([{ from, to, tmp, state: 'staged', seq: 1 }]));

    let interrupted = false;
    const bad = faultFsp({
      failRename: (a, b) => {
        if (!interrupted && a === tmp && b === from) { interrupted = true; return true; }
        return false;
      },
    });
    const r1 = await registerWith(ud, bad).recoverPending();
    assert.strictEqual(r1.ok, false, '恢复中断应返回未完成');
    assert.strictEqual(r1.failed.length, 1);
    assert.strictEqual(r1.failed[0].code, 'EIO', '应保留底层错误码');
    assert.strictEqual(await fsp.readFile(tmp, 'utf8'), 'ORIGINAL', '中断后暂存文件不得丢失');
    assert.strictEqual(fs.existsSync(from), false);
    assert.notDeepStrictEqual(JSON.parse(await fsp.readFile(journalPath, 'utf8')), [], '未完成时日志必须保留');

    const h = registerWith(ud);
    const r2 = await h.recoverPending();
    assert.strictEqual(r2.ok, true);
    assert.strictEqual(r2.restored, 1);
    assert.strictEqual(await fsp.readFile(from, 'utf8'), 'ORIGINAL', '恢复后原文件内容完整');
    assert.strictEqual(fs.existsSync(tmp), false, '恢复后不应残留暂存文件');
    assert.deepStrictEqual(JSON.parse(await fsp.readFile(journalPath, 'utf8')), []);

    const r3 = await h.recoverPending();
    assert.strictEqual(r3.ok, true, '日志清空后再次恢复应幂等成功');
    assert.strictEqual(r3.restored, 0);
    assert.strictEqual(await fsp.readFile(from, 'utf8'), 'ORIGINAL');
  } finally { rm(dir); }
});

t('TXR2 原路径被外部文件占用：保留暂存文件与日志，第二次仍幂等失败，解除占用后可恢复', async () => {
  const dir = mk();
  const ud = path.join(dir, 'ud');
  try {
    fs.mkdirSync(ud, { recursive: true });
    const from = path.join(dir, 'note.txt');
    const to = path.join(dir, 'note2.txt');
    const tmp = path.join(dir, '.hehe-tx-c-1.txt');
    fs.writeFileSync(from, 'USER-NEW');
    fs.writeFileSync(tmp, 'OLD-DATA');
    const journalPath = path.join(ud, 'rename-tx-journal.json');
    fs.writeFileSync(journalPath, JSON.stringify([{ from, to, tmp, state: 'staged', seq: 1 }]));
    const h = registerWith(ud);
    const a = await h.recoverPending();
    assert.strictEqual(a.ok, false);
    assert.strictEqual(a.remaining.length, 1);
    assert.strictEqual(a.failed[0].code, 'FS_TX_CONFLICT');
    assert.strictEqual(await fsp.readFile(from, 'utf8'), 'USER-NEW', '不能覆盖外部新文件');
    assert.strictEqual(await fsp.readFile(tmp, 'utf8'), 'OLD-DATA', '暂存数据必须保留');
    const b = await h.recoverPending();
    assert.strictEqual(b.ok, false, '冲突未解除时重复恢复不得误判成功');
    assert.strictEqual(b.failed[0].code, 'FS_TX_CONFLICT');
    assert.strictEqual(await fsp.readFile(tmp, 'utf8'), 'OLD-DATA');
    fs.unlinkSync(from);
    const c = await h.recoverPending();
    assert.strictEqual(c.ok, true);
    assert.strictEqual(c.restored, 1);
    assert.strictEqual(await fsp.readFile(from, 'utf8'), 'OLD-DATA', '解除冲突后完整恢复原数据');
    assert.deepStrictEqual(JSON.parse(await fsp.readFile(journalPath, 'utf8')), []);
  } finally { rm(dir); }
});

t('TXR3 损坏日志返回稳定错误码并保留日志原文，重复调用不清空', async () => {
  const dir = mk();
  const ud = path.join(dir, 'ud');
  try {
    fs.mkdirSync(ud, { recursive: true });
    const journalPath = path.join(ud, 'rename-tx-journal.json');
    fs.writeFileSync(journalPath, '{broken json');
    const h = registerWith(ud);
    const a = await h.recoverPending();
    assert.strictEqual(a.ok, false);
    assert.strictEqual(a.failed[0].code, 'FS_TX_JOURNAL_CORRUPT');
    assert.ok(/损坏/.test(a.failed[0].err), '中文提示应说明日志损坏');
    assert.strictEqual(await fsp.readFile(journalPath, 'utf8'), '{broken json', '损坏日志不得被清空或覆盖');
    const b = await h.recoverPending();
    assert.strictEqual(b.failed[0].code, 'FS_TX_JOURNAL_CORRUPT');
    assert.strictEqual(await fsp.readFile(journalPath, 'utf8'), '{broken json');
  } finally { rm(dir); }
});

t('TXR4 日志写失败零副作用并带错误码；重命名失败保留底层错误码与中文说明', async () => {
  const dir = mk();
  const ud = path.join(dir, 'ud');
  try {
    fs.mkdirSync(ud, { recursive: true });
    const a = path.join(dir, 'x.txt');
    fs.writeFileSync(a, 'X');
    let writes = 0;
    const failWrite = () => { writes += 1; return true; };
    const badLog = faultFsp({ failWrite });
    const h = registerWith(ud, badLog);
    const handler = (() => {
      let fn = null;
      reg.register({
        handle: (ch, f) => { if (ch === 'fs:tx-rename') fn = f; },
        fsp: badLog, path, pathGuard, userDataDir: () => ud,
      });
      return fn;
    })();
    const res = await handler(null, [{ from: a, to: path.join(dir, 'x2.txt') }]);
    assert.ok(writes >= 1);
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.failures[0].code, 'EIO', '应保留日志写入失败的底层错误码');
    assert.ok(/事务日志/.test(res.failures[0].err));
    assert.strictEqual(await fsp.readFile(a, 'utf8'), 'X', '日志写失败时原文件不能移动');
    assert.strictEqual(fs.existsSync(path.join(dir, 'x2.txt')), false);
    void h;

    const b = path.join(dir, 'b.txt');
    fs.writeFileSync(b, 'B');
    const tx = makeFsTx({
      fsp: faultFsp({ failRename: (from) => from === b }),
      path, isWin: true, nonce: 'z1', journal: async () => {},
    });
    const r = await tx.run([{ from: b, to: path.join(dir, 'b2.txt') }]);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.failures[0].code, 'EIO');
    assert.strictEqual(r.failures[0].phase, 'stage');
    assert.strictEqual(await fsp.readFile(b, 'utf8'), 'B');
  } finally { rm(dir); }
});

done();