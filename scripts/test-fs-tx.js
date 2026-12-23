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

t('TX6 recover 对 staged/committed/原路径被占/两边都不在 四种状态处理正确', async () => {
  const dir = mk();
  try {
    const fromA = path.join(dir, 'a.txt'), tmpA = path.join(dir, '.t-a');
    const fromB = path.join(dir, 'b.txt'), tmpB = path.join(dir, '.t-b'), toB = path.join(dir, 'b2.txt');
    const fromC = path.join(dir, 'c.txt'), tmpC = path.join(dir, '.t-c'), toC = path.join(dir, 'c2.txt');
    fs.writeFileSync(tmpA, 'A-tmp'); fs.writeFileSync(toB, 'B2'); fs.writeFileSync(tmpC, 'C-tmp'); fs.writeFileSync(fromC, 'NEW-USER-FILE');
    const tx = makeFsTx({ fsp: fsp, path, isWin: true, nonce: 'n6' });
    const r = await tx.recover([
      { from: fromA, to: path.join(dir, 'a2.txt'), tmp: tmpA, state: 'staged' },
      { from: fromB, to: toB, tmp: tmpB, state: 'committed' },
      { from: fromC, to: toC, tmp: tmpC, state: 'staged' },
      { from: path.join(dir, 'gone.txt'), to: path.join(dir, 'gone2.txt'), tmp: path.join(dir, '.t-g'), state: 'staged' },
    ]);
    assert.strictEqual(r.restored, 2);
    assert.strictEqual(r.failed.length, 1);
    assert.ok(/占用/.test(r.failed[0].err));
    assert.deepStrictEqual(r.remaining.map((x) => x.from), [fromC], '冲突记录必须留在 remaining 里，不能在清日志时丢掉');
    assert.strictEqual(await fsp.readFile(fromA, 'utf8'), 'A-tmp');
    assert.ok(!fs.existsSync(tmpA));
    assert.strictEqual(await fsp.readFile(fromB, 'utf8'), 'B2');
    assert.ok(!fs.existsSync(toB));
    /* 原路径被占用：不覆盖新文件，也不动暂存文件。 */
    assert.strictEqual(await fsp.readFile(fromC, 'utf8'), 'NEW-USER-FILE');
    assert.ok(!fs.existsSync(toC));
    assert.strictEqual(await fsp.readFile(tmpC, 'utf8'), 'C-tmp');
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

/* ---------- 评审回归：交换/链式计划与崩溃窗口 ---------- */

function snapshotDir(dir) {
  const out = {};
  for (const n of names(dir)) {
    const p = path.join(dir, n);
    if (fs.statSync(p).isFile()) out[n] = fs.readFileSync(p, 'utf8');   // 读的是用例自己刚写的临时夹具，不是项目源码
  }
  return out;
}
function txFault(shouldFail) {
  const calls = [];
  return {
    calls,
    lstat: fsp.lstat.bind(fsp),
    rename: async (a, b) => {
      calls.push([path.basename(a), path.basename(b)]);
      if (shouldFail(a, b, calls)) { const e = new Error('注入失败'); e.code = 'EIO'; throw e; }
      return fsp.rename(a, b);
    },
  };
}
/* 把计划里每个文件写成唯一内容，便于断言「内容跟着文件名走」。 */
function seed(dir, map) { for (const [n, v] of Object.entries(map)) fs.writeFileSync(path.join(dir, n), v); }
const swapPlan = (dir) => [
  { from: path.join(dir, 'a.txt'), to: path.join(dir, 'b.txt') },
  { from: path.join(dir, 'b.txt'), to: path.join(dir, 'a.txt') },
];
const chainPlan = (dir) => [
  { from: path.join(dir, 'a.txt'), to: path.join(dir, 'b.txt') },
  { from: path.join(dir, 'b.txt'), to: path.join(dir, 'c.txt') },
  { from: path.join(dir, 'c.txt'), to: path.join(dir, 'd.txt') },
];

t('TX9 交换重命名：提交第二项失败时回滚必须原样还原两份文件，不覆盖', async () => {
  const dir = mk();
  try {
    seed(dir, { 'a.txt': 'AAA', 'b.txt': 'BBB' });
    let n = 0;
    const bad = txFault((from, to) => { if (from.includes('.hehe-tx-')) { n++; if (n === 2) return true; } return false; });
    const log = [];
    const tx = makeFsTx({ fsp: bad, path, isWin: true, nonce: 's9', journal: async (r) => { log.push(r); } });
    const r = await tx.run(swapPlan(dir));
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.failures[0].phase, 'commit');
    assert.deepStrictEqual(r.rollbackFailures, [], '回滚不应有任何失败');
    assert.deepStrictEqual(r.unresolved, []);
    assert.deepStrictEqual(snapshotDir(dir), { 'a.txt': 'AAA', 'b.txt': 'BBB' });
    assert.deepStrictEqual(log[log.length - 1], [], '回滚干净后日志必须清空');
  } finally { rm(dir); }
});

t('TX10 交换/链式重命名：提交任意一项失败都能完整回滚', async () => {
  for (const [label, planFn, files] of [
    ['swap', swapPlan, { 'a.txt': 'AAA', 'b.txt': 'BBB' }],
    ['chain', chainPlan, { 'a.txt': 'AAA', 'b.txt': 'BBB', 'c.txt': 'CCC' }],
    ['reverse-swap', (dir) => [{ from: path.join(dir, 'b.txt'), to: path.join(dir, 'a.txt') }, { from: path.join(dir, 'a.txt'), to: path.join(dir, 'b.txt') }], { 'a.txt': 'AAA', 'b.txt': 'BBB' }],
  ]) {
    for (let failAt = 1; failAt <= Object.keys(files).length; failAt++) {
      const dir = mk();
      try {
        seed(dir, files);
        let n = 0;
        const bad = txFault((from, to) => { if (from.includes('.hehe-tx-')) { n++; if (n === failAt) return true; } return false; });
        const log = [];
        const tx = makeFsTx({ fsp: bad, path, isWin: true, nonce: 'c' + failAt, journal: async (r) => { log.push(r); } });
        const r = await tx.run(planFn(dir));
        assert.strictEqual(r.ok, false, label + ' 第 ' + failAt + ' 项失败应返回 ok=false');
        assert.deepStrictEqual(r.rollbackFailures, [], label + ' 第 ' + failAt + ' 项失败回滚失败：' + JSON.stringify(r.rollbackFailures));
        assert.deepStrictEqual(r.unresolved, []);
        assert.deepStrictEqual(snapshotDir(dir), files, label + ' 第 ' + failAt + ' 项失败后内容被破坏：' + JSON.stringify(snapshotDir(dir)));
        assert.deepStrictEqual(log[log.length - 1], []);
      } finally { rm(dir); }
    }
  }
});

t('TX11 崩溃恢复：pending 日志一律跳过，绝不把别人的源文件改回旧名', async () => {
  const dir = mk();
  try {
    seed(dir, { 'a.txt': 'AAA', 'b.txt': 'BBB' });
    const tx = makeFsTx({ fsp, path, isWin: true });
    const before = snapshotDir(dir);
    const r = await tx.recover([
      { from: path.join(dir, 'a.txt'), to: path.join(dir, 'b.txt'), tmp: '', state: 'pending' },
      { from: path.join(dir, 'b.txt'), to: path.join(dir, 'c.txt'), tmp: '', state: 'pending' },
    ]);
    assert.strictEqual(r.restored, 0);
    assert.deepStrictEqual(r.failed, []);
    assert.deepStrictEqual(r.remaining, []);
    assert.deepStrictEqual(snapshotDir(dir), before, 'pending 记录必须零副作用');
  } finally { rm(dir); }
});

t('TX12 崩溃恢复：staging/committing 预写状态按磁盘实况还原（交换与链式）', async () => {
  // 场景 A：第一项已挪到 tmp（staging 已发生），其余 pending；交换计划
  {
    const dir = mk();
    try {
      seed(dir, { '.hehe-tx-x-1.txt': 'AAA', 'b.txt': 'BBB' });
      const r = await makeFsTx({ fsp, path, isWin: true }).recover([
        { from: path.join(dir, 'a.txt'), to: path.join(dir, 'b.txt'), tmp: path.join(dir, '.hehe-tx-x-1.txt'), state: 'staging' },
        { from: path.join(dir, 'b.txt'), to: path.join(dir, 'a.txt'), tmp: '', state: 'pending' },
      ]);
      assert.strictEqual(r.restored, 1);
      assert.deepStrictEqual(r.failed, []);
      assert.deepStrictEqual(snapshotDir(dir), { 'a.txt': 'AAA', 'b.txt': 'BBB' });
    } finally { rm(dir); }
  }
  // 场景 B：全部暂存完成、提交第一项后崩溃（第二项为 committing 但 rename 未发生）
  {
    const dir = mk();
    try {
      seed(dir, { 'b.txt': 'AAA', '.hehe-tx-x-2.txt': 'BBB' });
      const r = await makeFsTx({ fsp, path, isWin: true }).recover([
        { from: path.join(dir, 'a.txt'), to: path.join(dir, 'b.txt'), tmp: path.join(dir, '.hehe-tx-x-1.txt'), state: 'committed' },
        { from: path.join(dir, 'b.txt'), to: path.join(dir, 'a.txt'), tmp: path.join(dir, '.hehe-tx-x-2.txt'), state: 'committing' },
      ]);
      assert.strictEqual(r.restored, 2, JSON.stringify(r));
      assert.deepStrictEqual(r.failed, []);
      assert.deepStrictEqual(snapshotDir(dir), { 'a.txt': 'AAA', 'b.txt': 'BBB' });
    } finally { rm(dir); }
  }
  // 场景 C：链式计划全部提交后崩溃（committed 成链，逆序还原不覆盖）
  {
    const dir = mk();
    try {
      seed(dir, { 'b.txt': 'AAA', 'c.txt': 'BBB', 'd.txt': 'CCC' });
      const r = await makeFsTx({ fsp, path, isWin: true }).recover([
        { from: path.join(dir, 'a.txt'), to: path.join(dir, 'b.txt'), tmp: path.join(dir, '.hehe-tx-x-1.txt'), state: 'committed' },
        { from: path.join(dir, 'b.txt'), to: path.join(dir, 'c.txt'), tmp: path.join(dir, '.hehe-tx-x-2.txt'), state: 'committed' },
        { from: path.join(dir, 'c.txt'), to: path.join(dir, 'd.txt'), tmp: path.join(dir, '.hehe-tx-x-3.txt'), state: 'committed' },
      ]);
      assert.strictEqual(r.restored, 3);
      assert.deepStrictEqual(r.failed, []);
      assert.deepStrictEqual(snapshotDir(dir), { 'a.txt': 'AAA', 'b.txt': 'BBB', 'c.txt': 'CCC' });
    } finally { rm(dir); }
  }
  // 场景 D：全部暂存后（交换计划，两个 tmp 都在），恢复必须先经暂存名还原，绝不覆盖彼此的 from
  {
    const dir = mk();
    try {
      /* 真实暂存态：两个原路径都已腾空，内容分别在自己的 tmp 里（tmp1=原 a，tmp2=原 b）。 */
      seed(dir, { '.hehe-tx-x-1.txt': 'AAA', '.hehe-tx-x-2.txt': 'BBB' });
      const r = await makeFsTx({ fsp, path, isWin: true }).recover([
        { from: path.join(dir, 'a.txt'), to: path.join(dir, 'b.txt'), tmp: path.join(dir, '.hehe-tx-x-1.txt'), state: 'staged' },
        { from: path.join(dir, 'b.txt'), to: path.join(dir, 'a.txt'), tmp: path.join(dir, '.hehe-tx-x-2.txt'), state: 'staged' },
      ]);
      assert.strictEqual(r.restored, 2, JSON.stringify(r));
      assert.deepStrictEqual(r.failed, []);
      assert.deepStrictEqual(snapshotDir(dir), { 'a.txt': 'AAA', 'b.txt': 'BBB' });
    } finally { rm(dir); }
  }
});

t('TX13 崩溃恢复：未知状态/损坏记录不猜测，保留为 remaining', async () => {
  const dir = mk();
  try {
    seed(dir, { 'b.txt': 'BBB' });
    const r = await makeFsTx({ fsp, path, isWin: true }).recover([
      { from: path.join(dir, 'a.txt'), to: path.join(dir, 'b.txt'), tmp: path.join(dir, '.t-a'), state: 'mystery' },
      { from: path.join(dir, 'b.txt'), to: path.join(dir, 'c.txt'), tmp: '', state: 'pending' },
      null,
      { from: '', state: 'committed' },
    ]);
    assert.strictEqual(r.restored, 0);
    assert.strictEqual(r.failed.length, 1);
    assert.strictEqual(r.remaining.length, 1);
    assert.deepStrictEqual(snapshotDir(dir), { 'b.txt': 'BBB' });
  } finally { rm(dir); }
});

t('TX14 事务 IPC：歧义/失败记录保留日志；损坏日志报错且不清空', async () => {
  const dir = mk();
  const ud = path.join(dir, 'ud');
  try {
    const handlers = {};
    require('../ipc/fs-tx-rename').register({ handle: (ch, fn) => { handlers[ch] = fn; }, fsp, path, pathGuard: require('../lib/path-guard'), userDataDir: () => ud });
    const fn = handlers['fs:tx-rename'];
    const jfile = path.join(ud, 'rename-tx-journal.json');
    // 1) 歧义记录：日志原样保留，返回 ok=false
    fs.mkdirSync(ud, { recursive: true });
    seed(dir, { 'b.txt': 'AAA', 'a.txt': 'NEW', 'tmp-a.txt': 'TMP' });
    const pending = [{ from: path.join(dir, 'a.txt'), to: path.join(dir, 'b.txt'), tmp: path.join(dir, 'tmp-a.txt'), state: 'committed' }];
    await fsp.writeFile(jfile, JSON.stringify(pending));
    const r1 = await fn(null, null);
    assert.strictEqual(r1.ok, false);
    assert.strictEqual(r1.failed.length, 1);
    assert.strictEqual(r1.remaining.length, 1);
    assert.deepStrictEqual(JSON.parse(await fsp.readFile(jfile, 'utf8')), pending, '未能全部还原时不得清空日志');
    assert.deepStrictEqual(snapshotDir(dir), { 'a.txt': 'NEW', 'b.txt': 'AAA', 'tmp-a.txt': 'TMP' });
    // 2) 损坏日志：返回失败而不是静默当成空日志，原文件保留
    await fsp.writeFile(jfile, '{broken json');
    const r2 = await fn(null, null);
    assert.strictEqual(r2.ok, false);
    assert.ok(/日志/.test(r2.failed[0].err));
    assert.strictEqual(await fsp.readFile(jfile, 'utf8'), '{broken json');
    // 3) 全部还原成功后日志清空（新目录：原路径干净，tmp 是待还原文件）
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(ud, { recursive: true });
    seed(dir, { 'tmp-b.txt': 'ORIGINAL-B' });
    await fsp.writeFile(jfile, JSON.stringify([{ from: path.join(dir, 'b.txt'), to: path.join(dir, 'b2.txt'), tmp: path.join(dir, 'tmp-b.txt'), state: 'staged' }]));
    const r3 = await fn(null, null);
    assert.strictEqual(r3.ok, true, JSON.stringify(r3));
    assert.strictEqual(r3.restored, 1);
    assert.strictEqual(await fsp.readFile(path.join(dir, 'b.txt'), 'utf8'), 'ORIGINAL-B');
    assert.deepStrictEqual(JSON.parse(await fsp.readFile(jfile, 'utf8')), []);
    // 4) 交换计划 committed 成环：恢复能断开并原样还原
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(ud, { recursive: true });
    seed(dir, { 'a.txt': 'BBB', 'b.txt': 'AAA' });
    await fsp.writeFile(jfile, JSON.stringify([
      { from: path.join(dir, 'a.txt'), to: path.join(dir, 'b.txt'), tmp: path.join(dir, '.hehe-tx-swap-1.txt'), state: 'committed' },
      { from: path.join(dir, 'b.txt'), to: path.join(dir, 'a.txt'), tmp: path.join(dir, '.hehe-tx-swap-2.txt'), state: 'committed' },
    ]));
    const r4 = await fn(null, null);
    assert.strictEqual(r4.ok, true, JSON.stringify(r4));
    assert.strictEqual(r4.restored, 2);
    assert.deepStrictEqual(snapshotDir(dir), { 'a.txt': 'AAA', 'b.txt': 'BBB' });
    assert.deepStrictEqual(JSON.parse(await fsp.readFile(jfile, 'utf8')), []);
    // 5) staged 但原路径被外部占用：不覆盖、保留 tmp 与日志，返回 ok=false 且 remaining 非空
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(ud, { recursive: true });
    seed(dir, { 'a.txt': 'EXTERNAL-NEW', '.hehe-tx-old-1.txt': 'ORIGINAL-A' });
    const conflict = [{ from: path.join(dir, 'a.txt'), to: path.join(dir, 'a2.txt'), tmp: path.join(dir, '.hehe-tx-old-1.txt'), state: 'staged' }];
    await fsp.writeFile(jfile, JSON.stringify(conflict));
    const r5 = await fn(null, null);
    assert.strictEqual(r5.ok, false, JSON.stringify(r5));
    assert.strictEqual(r5.restored, 0);
    assert.strictEqual(r5.failed.length, 1);
    assert.strictEqual(r5.remaining.length, 1);
    assert.deepStrictEqual(snapshotDir(dir), { 'a.txt': 'EXTERNAL-NEW', '.hehe-tx-old-1.txt': 'ORIGINAL-A' });
    assert.deepStrictEqual(JSON.parse(await fsp.readFile(jfile, 'utf8')), conflict, '冲突未解决时日志必须保留');
    // 6) 已提交但 from 被占（成环但暂存名缺失）：无法还原时保留日志并报告 remaining
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(ud, { recursive: true });
    seed(dir, { 'a.txt': 'BBB', 'b.txt': 'AAA' });
    const stuck = [
      { from: path.join(dir, 'a.txt'), to: path.join(dir, 'b.txt'), tmp: '', state: 'committed' },
      { from: path.join(dir, 'b.txt'), to: path.join(dir, 'a.txt'), tmp: '', state: 'committed' },
    ];
    await fsp.writeFile(jfile, JSON.stringify(stuck));
    const r6 = await fn(null, null);
    assert.strictEqual(r6.ok, false, JSON.stringify(r6));
    assert.strictEqual(r6.restored, 0);
    assert.strictEqual(r6.remaining.length, 2);
    assert.deepStrictEqual(snapshotDir(dir), { 'a.txt': 'BBB', 'b.txt': 'AAA' });
    assert.deepStrictEqual(JSON.parse(await fsp.readFile(jfile, 'utf8')), stuck, '成环无法还原时日志必须保留');
  } finally { rm(dir); }
});
t('TX15 崩溃恢复：已提交记录残留 tmp 且原路径为空时先还原 to→from，tmp 原样保留', async () => {
  const dir = mk();
  try {
    seed(dir, { 'b.txt': 'NEW-CONTENT', '.hehe-tx-x-1.txt': 'STALE-TMP' });
    const r = await makeFsTx({ fsp, path, isWin: true }).recover([
      { from: path.join(dir, 'a.txt'), to: path.join(dir, 'b.txt'), tmp: path.join(dir, '.hehe-tx-x-1.txt'), state: 'committed' },
    ]);
    assert.strictEqual(r.restored, 1, JSON.stringify(r));
    assert.deepStrictEqual(r.failed, []);
    assert.deepStrictEqual(snapshotDir(dir), { 'a.txt': 'NEW-CONTENT', '.hehe-tx-x-1.txt': 'STALE-TMP' });
  } finally { rm(dir); }
});
t('TX16 回滚遇 blocked 暂存项必须写入未解决日志，解锁后重启恢复可找回原文件', async () => {
  const dir = mk();
  try {
    const a = path.join(dir, 'a.txt'), b = path.join(dir, 'b.txt'), c = path.join(dir, 'c.txt');
    seed(dir, { 'a.txt': 'AAA', 'b.txt': 'BBB', 'c.txt': 'CCC' });
    let bCommitFailed = false, cStillLocked = true;
    const bad = txFault((from, to) => {
      if (path.basename(to) === 'b2.txt' && from.includes('.hehe-tx-')) { bCommitFailed = true; return true; }
      if (bCommitFailed && path.basename(to) === 'c.txt' && from.includes('.hehe-tx-') && cStillLocked) return true;
      return false;
    });
    let journal = [];
    const tx = makeFsTx({ fsp: bad, path, isWin: true, nonce: 'blk1', journal: async (r) => { journal = r.map((x) => ({ ...x })); } });
    const r = await tx.run([{ from: a, to: path.join(dir, 'a2.txt') }, { from: b, to: path.join(dir, 'b2.txt') }, { from: c, to: path.join(dir, 'c2.txt') }]);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.unresolved.length, 1, 'blocked 项必须留在 unresolved 里，不能被过滤掉');
    assert.strictEqual(journal.length, 1);
    assert.strictEqual(journal[0].state, 'blocked');
    assert.strictEqual(journal[0].tmp, r.unresolved[0].tmp);
    assert.strictEqual(snapshotDir(dir)[path.basename(journal[0].tmp)], 'CCC', '暂存文件内容还在');
    assert.ok(!fs.existsSync(c));
    // 解锁后重启恢复
    cStillLocked = false;
    const rec = await makeFsTx({ fsp, path, isWin: true, nonce: 'good-blk' }).recover(journal);
    assert.strictEqual(rec.restored, 1);
    assert.deepStrictEqual(rec.failed, []);
    assert.deepStrictEqual(snapshotDir(dir), { 'a.txt': 'AAA', 'b.txt': 'BBB', 'c.txt': 'CCC' });
  } finally { rm(dir); }
});

t('TX17 部分恢复后日志只保留未解决项：外部新建在旧目标路径的文件不被二次恢复挪动', async () => {
  const dir = mk();
  const ud = path.join(dir, 'ud');
  try {
    fs.mkdirSync(ud, { recursive: true });
    const handlers = {};
    require('../ipc/fs-tx-rename').register({ handle: (ch, fn) => { handlers[ch] = fn; }, fsp, path, pathGuard: require('../lib/path-guard'), userDataDir: () => ud });
    const fn = handlers['fs:tx-rename'];
    const from1 = path.join(dir, 'a1.txt'), to1 = path.join(dir, 'a1-new.txt'), tmp1 = path.join(dir, '.hehe-tx-1.txt');
    const from2 = path.join(dir, 'a2.txt'), to2 = path.join(dir, 'a2-new.txt'), tmp2 = path.join(dir, '.hehe-tx-2.txt');
    fs.writeFileSync(tmp1, 'ORIG1'); fs.writeFileSync(to2, 'ORIG2'); fs.writeFileSync(tmp2, 'STALE2');
    fs.writeFileSync(from2, 'EXTERNAL-NEW');
    const jfile = path.join(ud, 'rename-tx-journal.json');
    await fsp.writeFile(jfile, JSON.stringify([
      { from: from1, to: to1, tmp: tmp1, state: 'staged' },
      { from: from2, to: to2, tmp: tmp2, state: 'committed' },
    ]));
    const r1 = await fn(null, null);
    assert.strictEqual(r1.ok, false);
    assert.strictEqual(r1.restored, 1);
    const saved = JSON.parse(await fsp.readFile(jfile, 'utf8'));
    assert.strictEqual(saved.length, 1, '已还原的 a1 不得继续留在日志里');
    assert.strictEqual(saved[0].from, from2);
    fs.writeFileSync(to1, 'BRAND-NEW-FILE');
    await fn(null, null);
    assert.strictEqual(fs.existsSync(tmp1), false, '不得把外部新文件挪进已还原项的旧临时名');
    assert.strictEqual(await fsp.readFile(to1, 'utf8'), 'BRAND-NEW-FILE');
    assert.strictEqual(await fsp.readFile(from1, 'utf8'), 'ORIG1');
  } finally { rm(dir); }
});

t('TX18 事务互斥：恢复进行中发起的新 run() 必须排队等待，新事务日志不被恢复清空', async () => {
  const dir = mk();
  const ud = path.join(dir, 'ud');
  try {
    fs.mkdirSync(ud, { recursive: true });
    const jfile = path.join(ud, 'rename-tx-journal.json');
    const oldA = path.join(dir, 'old.txt'), oldTmp = path.join(dir, '.hehe-tx-old.txt');
    fs.writeFileSync(oldTmp, 'OLD');
    fs.writeFileSync(jfile, JSON.stringify([{ from: oldA, to: path.join(dir, 'old2.txt'), tmp: oldTmp, state: 'staged' }]));
    let gateResolve, runGateResolve;
    const gate = new Promise((r) => { gateResolve = r; });
    const runGate = new Promise((r) => { runGateResolve = r; });
    let gateUsed = false;
    const slowFsp = Object.assign({}, fsp, {
      lstat: async (p) => { if (p === oldTmp && !gateUsed) { gateUsed = true; await gate; } return fsp.lstat(p); },
      rename: async (a, b) => { if (path.basename(b) === 'b2.txt' && a.includes('.hehe-tx-')) await runGate; return fsp.rename(a, b); },
    });
    const handlers = {};
    require('../ipc/fs-tx-rename').register({ handle: (ch, fn) => { handlers[ch] = fn; }, fsp: slowFsp, path, pathGuard: require('../lib/path-guard'), userDataDir: () => ud });
    const fn = handlers['fs:tx-rename'];
    const recP = fn(null, null);
    await new Promise((r) => setTimeout(r, 50));
    const b1 = path.join(dir, 'b1.txt'), b2 = path.join(dir, 'b2.txt');
    fs.writeFileSync(b1, 'B1');
    const runP = fn(null, [{ from: b1, to: b2 }]);
    await new Promise((r) => setTimeout(r, 120));
    assert.strictEqual(fs.existsSync(b2), false, '恢复持锁期间新事务不得抢先执行');
    assert.strictEqual(JSON.parse(await fsp.readFile(jfile, 'utf8')).length, 1, '恢复持锁期间日志不得被改写');
    gateResolve();
    const recR = await recP;
    assert.strictEqual(recR.ok, true);
    await new Promise((r) => setTimeout(r, 150));
    const midJournal = JSON.parse(await fsp.readFile(jfile, 'utf8'));
    assert.ok(midJournal.length >= 1, '新事务暂存后日志必须有它的记录，不能被恢复清空');
    assert.ok(midJournal.some((x) => x.from === b1));
    runGateResolve();
    const runR = await runP;
    assert.strictEqual(runR.ok, true);
    assert.strictEqual(await fsp.readFile(b2, 'utf8'), 'B1');
    assert.strictEqual(await fsp.readFile(oldA, 'utf8'), 'OLD');
    assert.deepStrictEqual(JSON.parse(await fsp.readFile(jfile, 'utf8')), []);
  } finally { rm(dir); }
});
done();