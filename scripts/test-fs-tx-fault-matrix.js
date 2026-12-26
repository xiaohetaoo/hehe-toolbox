/*
 * 文件事务完整故障注入矩阵：
 * 对「2 个文件重命名」在每一次 rename 调用与每一次事务日志写入处各注入一次 EIO，
 * 断言原文件内容不丢、不覆盖、不残留临时文件，最后用最后一次成功日志做恢复且二次恢复幂等。
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { t, done } = require('./lib/harness');
const { makeFsTx } = require('../lib/fs-tx.js');

const fsp = fs.promises;
function mk() { return fs.mkdtempSync(path.join(os.tmpdir(), 'fstx-matrix-')); }
function rm(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 }); } catch (e) {} }
function list(dir) { return fs.readdirSync(dir).sort(); }
function eio(msg) { const e = new Error(msg || '注入失败'); e.code = 'EIO'; return e; }

async function readAll(dir) {
  const out = {};
  for (const n of list(dir)) out[n] = await fsp.readFile(path.join(dir, n), 'utf8');
  return out;
}

async function runCase(kind, failAt) {
  const dir = mk();
  try {
    const a = path.join(dir, 'a.txt'), a2 = path.join(dir, 'a2.txt');
    const b = path.join(dir, 'b.txt'), b2 = path.join(dir, 'b2.txt');
    fs.writeFileSync(a, 'A'); fs.writeFileSync(b, 'B');
    let renameCalls = 0, journalCalls = 0, injected = false;
    const badFsp = {
      lstat: fsp.lstat.bind(fsp),
      rename: async (from, to) => {
        renameCalls += 1;
        if (kind === 'rename' && renameCalls === failAt && !injected) { injected = true; throw eio('rename#' + failAt); }
        return fsp.rename(from, to);
      },
    };
    let lastGood = [];
    const journal = async (records) => {
      journalCalls += 1;
      if (kind === 'journal' && journalCalls === failAt && !injected) { injected = true; throw eio('journal#' + failAt); }
      lastGood = JSON.parse(JSON.stringify(records || []));
    };
    const tx = makeFsTx({ fsp: badFsp, path, isWin: true, nonce: 'm-' + kind + '-' + failAt, journal });
    const r = await tx.run([{ from: a, to: a2 }, { from: b, to: b2 }]);
    const files = await readAll(dir);
    const values = Object.values(files).sort();
    assert.strictEqual(r.ok, false, kind + '#' + failAt + ' 注入失败后事务必须报告失败');
    assert.deepStrictEqual(values, ['A', 'B'], kind + '#' + failAt + ' 原文件内容丢失或被覆盖：' + JSON.stringify(files));
    assert.ok(!Object.keys(files).some((n) => n.includes('.hehe-tx-')), kind + '#' + failAt + ' 留下了临时文件：' + Object.keys(files).join(','));
    assert.deepStrictEqual(list(dir), ['a.txt', 'b.txt'], kind + '#' + failAt + ' 回滚后必须回到原文件名：' + list(dir).join(','));

    /* 用最后一次成功写下的日志模拟崩溃重启恢复：不得把外部文件挪走，二次恢复幂等。 */
    const recoverTx = makeFsTx({ fsp, path, isWin: true, nonce: 'm-rec-' + kind + '-' + failAt });
    const r1 = await recoverTx.recover(lastGood);
    assert.strictEqual(r1.failed.length, 0, kind + '#' + failAt + ' 恢复不应有失败项：' + JSON.stringify(r1.failed));
    const after = await readAll(dir);
    assert.deepStrictEqual(Object.values(after).sort(), ['A', 'B'], kind + '#' + failAt + ' 恢复后内容异常');
    const snapshotAfter = JSON.stringify(after);
    const r2 = await recoverTx.recover(r1.remaining || []);
    assert.strictEqual(r2.restored, 0, kind + '#' + failAt + ' 二次恢复不应再移动文件');
    assert.strictEqual(JSON.stringify(await readAll(dir)), snapshotAfter, kind + '#' + failAt + ' 恢复不幂等');
    return { kind, failAt, phase: (r.failures && r.failures[0] && r.failures[0].phase) || '' };
  } finally { rm(dir); }
}

t('TXM1 故障注入矩阵：4 个 rename 调用点逐点失败都能完整回滚并保留原文件', async () => {
  const summary = [];
  for (let k = 1; k <= 4; k++) summary.push(await runCase('rename', k));
  assert.strictEqual(summary.length, 4);
});

t('TXM2 故障注入矩阵：6 次事务日志写入点逐点失败都能完整回滚并保留原文件', async () => {
  const summary = [];
  for (let j = 1; j <= 6; j++) summary.push(await runCase('journal', j));
  assert.strictEqual(summary.length, 6);
});

t('TXM3 失败后崩溃恢复幂等：对真实崩溃磁盘现场重复 recover 两次结果一致且不丢数据', async () => {
  const dir = mk();
  try {
    const a = path.join(dir, 'a.txt'), a2 = path.join(dir, 'a2.txt');
    const b = path.join(dir, 'b.txt'), b2 = path.join(dir, 'b2.txt');
    fs.writeFileSync(a, 'A'); fs.writeFileSync(b, 'B');
    /* 模拟：a 已 staged 到临时名、b 已 committed 到目标、随后进程崩溃（日志保留 staging/staged 预写状态）。 */
    const tmpA = path.join(dir, '.hehe-tx-1-x'), tmpB = path.join(dir, '.hehe-tx-2-x');
    fs.renameSync(a, tmpA);
    fs.renameSync(b, b2);
    const journal = [
      { from: a, to: a2, tmp: tmpA, state: 'staged' },
      { from: b, to: b2, tmp: tmpB, state: 'staged' },
    ];
    const tx = makeFsTx({ fsp, path, isWin: true, nonce: 'm3' });
    const r1 = await tx.recover(journal);
    assert.strictEqual(r1.failed.length, 0);
    const files1 = await readAll(dir);
    assert.deepStrictEqual(Object.values(files1).sort(), ['A', 'B'], '恢复后内容丢失：' + JSON.stringify(files1));
    assert.deepStrictEqual(list(dir), ['a.txt', 'b.txt']);
    const r2 = await tx.recover(r1.remaining || []);
    assert.strictEqual(r2.restored, 0, '第二遍恢复不该重复搬动');
    assert.deepStrictEqual(await readAll(dir), files1, '第二遍恢复改变了磁盘');
  } finally { rm(dir); }
});

done();