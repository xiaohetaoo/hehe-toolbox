'use strict';
/* 事务性批量重命名引擎测试：真实临时目录 + 故障注入 fsp 包装。 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { t, done } = require('./lib/harness');
const { makeFsTx } = require('../lib/fs-tx');

const fsp = fs.promises;
function mk() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fstx-'));
  return dir;
}
function rm(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 }); } catch (e) {}
}
function names(dir) { return fs.readdirSync(dir).sort(); }

function faultFsp(shouldFail) {
  const calls = [];
  return {
    calls,
    lstat: fsp.lstat.bind(fsp),
    rename: async (a, b) => {
      calls.push([a, b]);
      if (shouldFail(a, b, calls)) {
        const e = new Error('注入失败');
        e.code = 'EIO';
        throw e;
      }
      return fsp.rename(a, b);
    },
  };
}

t('TX1 同目录交换重命名全量成功，文件内容正确互换且无临时残留', async () => {
  const dir = mk();
  try {
    const a = path.join(dir, 'a.txt'), b = path.join(dir, 'b.txt');
    fs.writeFileSync(a, 'AAA'); fs.writeFileSync(b, 'BBB');
    const log = [];
    const tx = makeFsTx({ fsp: fsp, path, isWin: true, nonce: 'n1', journal: async (r) => { log.push(r); } });
    const r = await tx.run([{ from: a, to: b }, { from: b, to: a }]);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.renamed, 2);
    assert.strictEqual(await fsp.readFile(a, 'utf8'), 'BBB');
    assert.strictEqual(await fsp.readFile(b, 'utf8'), 'AAA');
    assert.deepStrictEqual(names(dir), ['a.txt', 'b.txt']);
    assert.ok(log.length >= 5);
    assert.deepStrictEqual(log[log.length - 1], []);
    assert.ok(log.some((snap) => snap.some((x) => x.state === 'staged')));
    assert.ok(log.some((snap) => snap.some((x) => x.state === 'committed')));
  } finally { rm(dir); }
});

t('TX2 预检拒绝相对路径/跨目录/重复源/重复目标/计划外占用，且零副作用', async () => {
  const dir = mk();
  try {
    const a = path.join(dir, 'a.txt'), b = path.join(dir, 'b.txt'), c = path.join(dir, 'c.txt');
    const sub = path.join(dir, 'sub');
    fs.mkdirSync(sub);
    fs.writeFileSync(a, 'A'); fs.writeFileSync(b, 'B'); fs.writeFileSync(c, 'C');
    const tx = makeFsTx({ fsp: fsp, path, isWin: true, nonce: 'n2' });
    for (const plan of [
      [],
      [{ from: 'a.txt', to: 'b.txt' }],
      [{ from: a, to: path.join(sub, 'a.txt') }],
      [{ from: a, to: b }],
      [{ from: a, to: c }],
      [{ from: a, to: path.join(dir, 'x.txt') }, { from: b, to: path.join(dir, 'x.txt') }],
      [{ from: a, to: path.join(dir, 'x.txt') }, { from: a, to: path.join(dir, 'y.txt') }],
    ]) {
      const r = await tx.run(plan);
      assert.strictEqual(r.ok, false);
      assert.ok(r.validationErrors && r.validationErrors.length, '应给出预检错误');
    }
    const rRel = await tx.run([{ from: 'a.txt', to: 'b.txt' }]);
    assert.ok(rRel.validationErrors.some((x) => x.includes('需要绝对路径')), '相对路径必须给出明确的绝对路径错误');
    assert.deepStrictEqual(names(dir), ['a.txt', 'b.txt', 'c.txt', 'sub']);
    assert.strictEqual(await fsp.readFile(a, 'utf8'), 'A');
  } finally { rm(dir); }
});

t('TX3 暂存阶段失败自动撤回已暂存文件，原目录无残留', async () => {
  const dir = mk();
  try {
    const a = path.join(dir, 'a.txt'), b = path.join(dir, 'b.txt');
    fs.writeFileSync(a, 'A'); fs.writeFileSync(b, 'B');
    let stagedCount = 0;
    const bad = faultFsp((from, to) => {
      if (to.includes('.hehe-tx-')) {
        stagedCount++;
        if (stagedCount === 2) return true;
      }
      return false;
    });
    const log = [];
    const tx = makeFsTx({ fsp: bad, path, isWin: true, nonce: 'n3', journal: async (r) => { log.push(r); } });
    const r = await tx.run([{ from: a, to: path.join(dir, 'a2.txt') }, { from: b, to: path.join(dir, 'b2.txt') }]);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.renamed, 0);
    assert.strictEqual(r.failures.length, 1);
    assert.strictEqual(r.failures[0].phase, 'stage');
    assert.deepStrictEqual(r.unresolved, []);
    assert.deepStrictEqual(names(dir), ['a.txt', 'b.txt']);
    assert.strictEqual(await fsp.readFile(a, 'utf8'), 'A');
    assert.strictEqual(await fsp.readFile(b, 'utf8'), 'B');
    assert.deepStrictEqual(log[log.length - 1], []);
  } finally { rm(dir); }
});

t('TX4 提交阶段失败逆序回滚全部已提交项，结果保持原状', async () => {
  const dir = mk();
  try {
    const a = path.join(dir, 'a.txt'), b = path.join(dir, 'b.txt');
    fs.writeFileSync(a, 'A'); fs.writeFileSync(b, 'B');
    let commitCalls = 0;
    const bad = faultFsp((from, to) => {
      if (from.includes('.hehe-tx-')) {
        commitCalls++;
        if (commitCalls === 2) return true;
      }
      return false;
    });
    const log = [];
    const tx = makeFsTx({ fsp: bad, path, isWin: true, nonce: 'n4', journal: async (r) => { log.push(r); } });
    const r = await tx.run([{ from: a, to: path.join(dir, 'a2.txt') }, { from: b, to: path.join(dir, 'b2.txt') }]);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.renamed, 0);
    assert.strictEqual(r.failures[0].phase, 'commit');
    assert.deepStrictEqual(r.rollbackFailures, []);
    assert.deepStrictEqual(r.unresolved, []);
    assert.deepStrictEqual(names(dir), ['a.txt', 'b.txt']);
    assert.strictEqual(await fsp.readFile(a, 'utf8'), 'A');
    assert.strictEqual(await fsp.readFile(b, 'utf8'), 'B');
    assert.deepStrictEqual(log[log.length - 1], []);
  } finally { rm(dir); }
});

t('TX5 回滚本身失败时保留未解决记录供 recover 恢复', async () => {
  const dir = mk();
  try {
    const a = path.join(dir, 'a.txt'), b = path.join(dir, 'b.txt');
    fs.writeFileSync(a, 'A'); fs.writeFileSync(b, 'B');
    let commitCalls = 0, rollbackBlocked = 0;
    const bad = faultFsp((from, to) => {
      if (from.includes('.hehe-tx-') && to.endsWith('b2.txt')) { commitCalls++; if (commitCalls === 1) return true; }
      if (to.endsWith(path.sep + 'a.txt')) { rollbackBlocked++; if (rollbackBlocked === 1) return true; }
      return false;
    });
    const log = [];
    const tx = makeFsTx({ fsp: bad, path, isWin: true, nonce: 'n5', journal: async (r) => { log.push(r); } });
    const r = await tx.run([{ from: a, to: path.join(dir, 'a2.txt') }, { from: b, to: path.join(dir, 'b2.txt') }]);
    assert.strictEqual(r.ok, false);
    assert.ok(r.rollbackFailures.length >= 1);
    assert.ok(r.unresolved.length >= 1, '回滚失败必须留下来供恢复');
    const saved = log[log.length - 1];
    assert.ok(saved.length >= 1);
    const good = makeFsTx({ fsp: fsp, path, isWin: true, nonce: 'rec' });
    const rec = await good.recover(saved);
    assert.ok(rec.restored >= 1);
    assert.deepStrictEqual(names(dir), ['a.txt', 'b.txt']);
    assert.strictEqual(await fsp.readFile(a, 'utf8'), 'A');
    assert.strictEqual(await fsp.readFile(b, 'utf8'), 'B');
  } finally { rm(dir); }
});

t('TX6 recover 对 staged/committed/两边都在/两边都不在 四种状态处理正确', async () => {
  const dir = mk();
  try {
    const fromA = path.join(dir, 'a.txt'), tmpA = path.join(dir, '.t-a');
    const fromB = path.join(dir, 'b.txt'), tmpB = path.join(dir, '.t-b'), toB = path.join(dir, 'b2.txt');
    const fromC = path.join(dir, 'c.txt'), tmpC = path.join(dir, '.t-c'), toC = path.join(dir, 'c2.txt');
    fs.writeFileSync(tmpA, 'A-tmp'); fs.writeFileSync(toB, 'B2'); fs.writeFileSync(tmpC, 'C-tmp'); fs.writeFileSync(toC, 'C-to');
    const tx = makeFsTx({ fsp: fsp, path, isWin: true, nonce: 'n6' });
    const r = await tx.recover([
      { from: fromA, to: path.join(dir, 'a2.txt'), tmp: tmpA, state: 'staged' },
      { from: fromB, to: toB, tmp: tmpB, state: 'committed' },
      { from: fromC, to: toC, tmp: tmpC, state: 'staged' },
      { from: path.join(dir, 'gone.txt'), to: path.join(dir, 'gone2.txt'), tmp: path.join(dir, '.t-g'), state: 'staged' },
    ]);
    assert.strictEqual(r.restored, 2);
    assert.strictEqual(r.failed.length, 1);
    assert.ok(/同时存在/.test(r.failed[0].err));
    assert.strictEqual(await fsp.readFile(fromA, 'utf8'), 'A-tmp');
    assert.ok(!fs.existsSync(tmpA));
    assert.strictEqual(await fsp.readFile(fromB, 'utf8'), 'B2');
    assert.ok(!fs.existsSync(toB));
    assert.ok(fs.existsSync(tmpC) && fs.existsSync(toC), '歧义状态不得擅自覆盖');
    assert.ok(!fs.existsSync(fromC));
  } finally { rm(dir); }
});
t('TX7 仅大小写不同的重命名允许执行且不误报源目标相同', async () => {
  const dir = mk();
  try {
    const a = path.join(dir, 'photo.txt'), A = path.join(dir, 'Photo.txt');
    fs.writeFileSync(a, 'case');
    const tx = makeFsTx({ fsp: fsp, path, isWin: true, nonce: 'n7' });
    const r = await tx.run([{ from: a, to: A }]);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.renamed, 1);
    assert.strictEqual(await fsp.readFile(A, 'utf8'), 'case');
  } finally { rm(dir); }
});

t('TX8 事务 IPC：路径闸门、原子落盘与崩溃日志恢复', async () => {
  const dir = mk();
  const ud = path.join(dir, 'ud');
  try {
    const handlers = {};
    const reg = require('../ipc/fs-tx-rename');
    reg.register({ handle: (ch, fn) => { handlers[ch] = fn; }, fsp, path, pathGuard: require('../lib/path-guard'), userDataDir: () => ud });
    const fn = handlers['fs:tx-rename'];
    assert.strictEqual(typeof fn, 'function');
    const a = path.join(dir, 'a.txt'), b = path.join(dir, 'b.txt');
    fs.writeFileSync(a, 'ABC');
    const res = await fn(null, [{ from: a, to: b }]);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(await fsp.readFile(b, 'utf8'), 'ABC');
    assert.deepStrictEqual(JSON.parse(await fsp.readFile(path.join(ud, 'rename-tx-journal.json'), 'utf8')), []);
    let rejected = false;
    try { await fn(null, [{ from: 'rel.txt', to: 'rel2.txt' }]); } catch (e) { rejected = /绝对路径/.test(e.message); }
    assert.strictEqual(rejected, true);
    const c = path.join(dir, 'c.txt'), tmpC = path.join(dir, '.hehe-tx-crash-1.txt');
    fs.writeFileSync(tmpC, 'C');
    await fsp.writeFile(path.join(ud, 'rename-tx-journal.json'), JSON.stringify([
      { from: c, to: path.join(dir, 'c2.txt'), tmp: tmpC, state: 'staged', seq: 1 },
    ]));
    const rec = await fn(null, null);
    assert.strictEqual(rec.ok, true);
    assert.strictEqual(rec.restored, 1);
    assert.strictEqual(await fsp.readFile(c, 'utf8'), 'C');
    assert.ok(!fs.existsSync(tmpC));
  } finally { rm(dir); }
});
done();