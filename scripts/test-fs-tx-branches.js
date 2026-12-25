'use strict';
const assert = require('assert');
const path = require('path');
const { makeFsTx, canTransitionTx, transitionTx, validateShape, TX_TRANSITIONS } = require('../lib/fs-tx');

const out = [];
let failed = 0;
async function t(name, fn) {
  try { await fn(); out.push('PASS  ' + name); }
  catch (e) { failed++; out.push('FAIL  ' + name + '\n      ' + (e && e.message ? e.message : String(e))); }
}

function err(code, message) {
  const e = new Error(message || code);
  if (code) e.code = code;
  return e;
}

function fakeFs(initial, hooks) {
  const map = new Map((initial || []).map((p) => [p, 'content:' + path.basename(p)]));
  const h = hooks || {};
  return {
    map,
    async lstat(p) {
      if (h.lstat) return h.lstat(p, map);
      if (!map.has(p)) throw err('ENOENT', 'no ' + p);
      return { isFile: () => true };
    },
    async rename(a, b) {
      if (h.rename) return h.rename(a, b, map);
      if (!map.has(a)) throw err('ENOENT', 'no ' + a);
      if (map.has(b)) throw err('EEXIST', 'exists ' + b);
      map.set(b, map.get(a));
      map.delete(a);
    },
  };
}

const base = path.resolve('C:/tmp/fs-tx-branches');
const P = (name) => path.join(base, name);
const PATH_OPS = path;

function txOf(fsLike, extra) {
  return makeFsTx(Object.assign({ fsp: fsLike, path: PATH_OPS, isWin: true, prefix: '.tx-', nonce: 'n1' }, extra || {}));
}

(async () => {
  await t('B01 状态转移表：合法路径放行，非法与未知状态拒绝', async () => {
    assert.strictEqual(canTransitionTx('pending', 'staging'), true);
    assert.strictEqual(canTransitionTx('restored', 'staged'), false);
    assert.strictEqual(canTransitionTx('no-such', 'staged'), false);
    const rec = { from: P('a'), to: P('b'), tmp: P('t'), state: 'pending' };
    assert.strictEqual(transitionTx(rec, 'staging'), rec);
    assert.strictEqual(rec.state, 'staging');
    assert.throws(() => transitionTx(rec, 'committed'), (e) => e.code === 'FS_TX_BAD_TRANSITION');
    assert.deepStrictEqual(Object.keys(TX_TRANSITIONS), ['pending', 'staging', 'staged', 'committing', 'committed', 'restored', 'blocked']);
  });

  await t('B02 计划形状校验：空计划、上限、坏条目、相对路径、跨目录、同路径、重复源/目标', async () => {
    assert.deepStrictEqual(validateShape(null, path, (x) => x), ['重命名计划为空']);
    assert.deepStrictEqual(validateShape([], path, (x) => x), ['重命名计划为空']);
    assert.deepStrictEqual(validateShape(new Array(1001).fill({ from: 'a', to: 'b' }), path, (x) => x), ['一次最多处理 1000 个文件']);
    const bad = validateShape([
      null,
      { from: '  ', to: P('b') },
      { from: 'rel.txt', to: P('b') },
      { from: P('a'), to: P('b') },
      { from: P('a'), to: P('a') },
      { from: P('a'), to: P('c') },
      { from: P('d'), to: P('c') },
    ], path, (x) => String(x).toLowerCase());
    for (const frag of ['路径必须是非空字符串', '需要绝对路径', '只允许同目录内重命名', '源与目标相同', '源路径重复', '目标路径重复']) {
      assert.ok(bad.some((m) => m.includes(frag)), '缺少错误：' + frag + ' / ' + JSON.stringify(bad));
    }
    assert.ok(validateShape([
      { from: P('a'), to: P('b') },
      { from: P('c'), to: path.join(base, 'sub', 'x') },
    ], path, (x) => String(x).toLowerCase()).some((m) => m.includes('只允许同目录内重命名')));
    const sameFile = path.join(base, 'sub') + path.sep;
    assert.deepStrictEqual(validateShape([{ from: P('a'), to: path.join(base, 'sub', 'x') }], path, (x) => x), ['只允许同目录内重命名：' + path.join(base, 'sub', 'x')]);
    assert.strictEqual(validateShape([{ from: P('a'), to: P('b') }], path, (x) => x).length, 0);
    assert.ok(sameFile.length > 0);
  });

  await t('B03 run 预检失败不写日志，且按形状错误返回', async () => {
    let journals = 0;
    const tx = txOf(fakeFs([]), { journal: async () => { journals++; } });
    const r1 = await tx.run(null);
    assert.strictEqual(r1.ok, false);
    assert.ok(r1.validationErrors.includes('重命名计划为空'));
    const r2 = await tx.run([{ from: P('missing'), to: P('b') }]);
    assert.ok(r2.validationErrors[0].includes('源文件不存在'));
    const r3 = await tx.run([{ from: P('a'), to: P('b') }]);
    assert.ok(r3.validationErrors[0].includes('源文件不存在'));
    assert.strictEqual(journals, 0);
  });

  await t('B04 run 初始日志写失败：零副作用并返回 FS_TX_JOURNAL_WRITE', async () => {
    const fsLike = fakeFs([P('a')]);
    const tx = txOf(fsLike, { journal: async () => { throw err('EACCES', 'disk full'); } });
    const r = await tx.run([{ from: P('a'), to: P('b') }]);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.failures[0].code, 'EACCES');
    assert.ok(r.failures[0].err.includes('disk full'));
    assert.strictEqual(fsLike.map.has(P('a')), true);
    assert.strictEqual(fsLike.map.has(P('b')), false);
    assert.strictEqual(fsLike.map.has(P('.tx-n1-1')), false);
    const txNoCode = txOf(fakeFs([P('a')]), { journal: async () => { throw new Error('plain failure'); } });
    const r2 = await txNoCode.run([{ from: P('a'), to: P('b') }]);
    assert.strictEqual(r2.failures[0].code, 'FS_TX_JOURNAL_WRITE');
  });

  await t('B05 临时名冲突触发 stage 失败；失败时恢复日志写失败不掩盖原始错误', async () => {
    const tmp = P('.tx-n1-1');
    const fsLike = fakeFs([P('a'), tmp]);
    let calls = 0;
    const tx = txOf(fsLike, {
      journal: async (records) => {
        calls++;
        if (calls === 1) return;
        if (records.length === 0) throw err('EIO', 'cannot clear');
        throw err('EIO', 'abort journal fail');
      },
    });
    const r = await tx.run([{ from: P('a'), to: P('b') }]);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.failures[0].code, 'FS_TX_INVALID');
    assert.ok(r.failures[0].err.includes('临时名冲突'));
    assert.ok(calls === 2);
    assert.strictEqual(fsLike.map.has(P('a')), true);
  });

  await t('B06 日志无法清空导致提交后整体回滚，文件与日志一起还原', async () => {
    const fsLike = fakeFs([P('a'), P('c')]);
    const tx = txOf(fsLike, {
      journal: async (records) => {
        if (records.length === 0) throw err('EIO', 'clear failed');
      },
    });
    const r = await tx.run([{ from: P('a'), to: P('b') }, { from: P('c'), to: P('d') }]);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.failures[0].phase, 'commit');
    assert.ok(r.failures[0].err.includes('无法清空事务日志'));
    assert.strictEqual(fsLike.map.has(P('a')), true);
    assert.strictEqual(fsLike.map.has(P('c')), true);
    assert.strictEqual(fsLike.map.has(P('b')), false);
    assert.strictEqual(fsLike.map.has(P('d')), false);
  });

  await t('B07 自定义前缀/nonce 与 isWin=false 的路径大小写敏感行为', async () => {
    const fsLike = fakeFs([P('a.txt')]);
    const tx = txOf(fsLike, { isWin: false, prefix: '.my-', nonce: 'N2' });
    const r = await tx.run([{ from: P('a.txt'), to: P('A.txt') }]);
    assert.strictEqual(r.ok, true);
    assert.ok(fsLike.map.has(P('A.txt')));
    const r2 = await tx.run([{ from: P('A.txt'), to: P('B.txt') }]);
    assert.strictEqual(r2.ok, true);
    const leftover = [...fsLike.map.keys()].filter((k) => k.includes('.my-'));
    assert.deepStrictEqual(leftover, []);
  });

  await t('B08 恢复输入容错：非数组、空项、缺 from、restored/pending 均跳过', async () => {
    const tx = txOf(fakeFs([]));
    assert.deepStrictEqual(await tx.recover(null), { restored: 0, failed: [], remaining: [] });
    assert.deepStrictEqual(await tx.recover({}), { restored: 0, failed: [], remaining: [] });
    const r = await tx.recover([null, 1, 'x', {}, { state: 'staged' }, { from: P('a'), state: 'restored' }, { from: P('b'), state: 'pending' }]);
    assert.deepStrictEqual(r, { restored: 0, failed: [], remaining: [] });
  });

  await t('B09 恢复分类：staging(tmp 在/不在)、staged(tmp 缺+to 在 / 全缺 / 被占)、committing 两分支', async () => {
    const files = [P('s1.t'), P('s2.d'), P('s3.t'), P('s3.a'), P('s4.d'), P('c1.t'), P('c2.b')];
    const fsLike = fakeFs(files);
    const tx = txOf(fsLike);
    const records = [
      { from: P('s1.a'), to: P('s1.b'), tmp: P('s1.t'), state: 'staging' },
      { from: P('s2.a'), to: P('s2.b'), tmp: P('s2.t'), state: 'staging' },
      { from: P('s3.a'), to: P('s3.b'), tmp: P('s3.t'), state: 'staged' },
      { from: P('s4.a'), to: P('s4.d'), tmp: P('s4.t'), state: 'staged' },
      { from: P('s5.a'), to: P('s5.b'), tmp: P('s5.t'), state: 'staged' },
      { from: P('c1.a'), to: P('c1.b'), tmp: P('c1.t'), state: 'committing' },
      { from: P('c2.a'), to: P('c2.b'), tmp: P('c2.t'), state: 'committing' },
      { from: P('c3.a'), to: P('c3.b'), tmp: P('c3.t'), state: 'committing' },
      { from: P('s6.a'), to: P('s6.d'), tmp: '', state: 'staged' },
    ];
    const r = await tx.recover(records);
    assert.strictEqual(r.restored, 4, JSON.stringify(r));
    assert.ok(r.failed.some((f) => f.code === 'FS_TX_CONFLICT' && f.from === P('s3.a')), JSON.stringify(r));
    assert.ok(fsLike.map.has(P('s1.a')) && fsLike.map.has(P('s4.a')) && fsLike.map.has(P('c1.a')) && fsLike.map.has(P('c2.a')));
    assert.ok(fsLike.map.has(P('s3.a')) && fsLike.map.has(P('s3.t')));
    assert.ok(!fsLike.map.has(P('c3.a')) && !fsLike.map.has(P('c3.b')));
  });

  await t('B10 恢复分类：committed 的 6 种磁盘组合与未知状态', async () => {
    const records = [];
    const files = [];
    const add = (tag, disk) => {
      records.push({ from: P(tag + '.a'), to: P(tag + '.b'), tmp: P(tag + '.t'), state: 'committed' });
      if (disk.a) files.push(P(tag + '.a'));
      if (disk.b) files.push(P(tag + '.b'));
      if (disk.t) files.push(P(tag + '.t'));
    };
    add('m1', { a: true });
    add('m2', { a: true, b: true, t: true });
    add('m3', { b: true });
    add('m4', { t: true });
    add('m5', { b: true, t: true });
    add('m6', { a: true, b: true });
    const fsLike = fakeFs(files);
    const tx = txOf(fsLike);
    records.push({ from: P('u.a'), to: P('u.b'), tmp: P('u.t'), state: 'weird' });
    const r = await tx.recover(records);
    assert.strictEqual(r.restored, 2, JSON.stringify(r));
    assert.ok(r.failed.some((f) => f.from === P('m2.a') && f.code === 'FS_TX_CONFLICT'));
    assert.ok(r.failed.some((f) => f.from === P('m4.a') && f.code === 'FS_TX_CONFLICT'));
    assert.ok(r.failed.some((f) => f.from === P('m6.a') && f.code === 'FS_TX_CONFLICT'));
    assert.ok(r.failed.some((f) => f.from === P('u.a') && f.code === 'FS_TX_CONFLICT'));
    assert.ok(fsLike.map.has(P('m2.a')) && fsLike.map.has(P('m2.b')) && fsLike.map.has(P('m2.t')));
    assert.ok(fsLike.map.has(P('m3.a')) && !fsLike.map.has(P('m3.b')));
    assert.ok(fsLike.map.has(P('m5.a')) && !fsLike.map.has(P('m5.b')));
    assert.ok(fsLike.map.has(P('m5.t')));
    assert.ok(r.remaining.some((x) => x.from === P('m2.a')));
    assert.ok(fsLike.map.has(P('m6.a')) && fsLike.map.has(P('m6.t')) && !fsLike.map.has(P('m6.b')));
  });

  await t('B11 恢复单条分类抛错被隔离：记录 FS_TX_RECOVER_FAILED 且不影响其它条目', async () => {
    const fsLike = fakeFs([P('ok.b')], {
      lstat(p) {
        if (p === P('bad.a')) throw new Error('permission denied');
        if (p === P('bad.b') || p === P('bad.t')) throw err('ENOENT');
        if (p === P('ok.b')) return {};
        throw err('ENOENT');
      },
    });
    const tx = txOf(fsLike, { journal: async () => {} });
    const r = await tx.recover([
      { from: P('bad.a'), to: P('bad.b'), tmp: P('bad.t'), state: 'staged' },
      { from: P('ok.a'), to: P('ok.b'), tmp: P('ok.t'), state: 'staged' },
    ]);
    assert.ok(r.failed.some((f) => f.from === P('bad.a') && f.code === 'FS_TX_RECOVER_FAILED' && f.err.includes('permission denied')), JSON.stringify(r));
    assert.ok(r.remaining.some((x) => x.from === P('bad.a')));
    assert.strictEqual(r.restored, 1);
    assert.ok(fsLike.map.has(P('ok.a')));
  });

  await t('B12 恢复还原阶段故障：committed rename 失败、无可用暂存名、park rename 失败、staged rename 失败', async () => {
    const tx = txOf(fakeFs([P('r1.b'), P('r2.a'), P('r2.b'), P('r3.a'), P('r3.b'), P('r4.t')]), { journal: async () => {} });
    let r = await tx.recover([
      { from: P('r1.a'), to: P('r1.b'), tmp: P('r1.t'), state: 'committed' },
      { from: P('r2.a'), to: P('r2.b'), tmp: '', state: 'committed' },
      { from: P('r3.a'), to: P('r3.b'), tmp: P('r3.t'), state: 'committed' },
      { from: P('r4.a'), to: P('r4.b'), tmp: P('r4.t'), state: 'staged' },
    ]);
    assert.strictEqual(r.restored, 2, JSON.stringify(r));
    assert.ok(r.failed.some((f) => f.code === 'FS_TX_NO_TMP' && f.from === P('r2.a')), JSON.stringify(r));
    assert.ok(r.failed.some((f) => f.from === P('r3.a') && f.code === 'FS_TX_CONFLICT'), JSON.stringify(r));

    const fs2 = fakeFs([P('r3.a'), P('r3.b'), P('r4.t')], {
      rename(a, b, map) {
        if (a === P('r3.b')) throw err('EACCES', 'locked');
        if (a === P('r4.t')) throw err('EIO', 'io fail');
        map.set(b, map.get(a)); map.delete(a);
      },
    });
    const tx2 = txOf(fs2, { journal: async () => {} });
    let r2 = await tx2.recover([
      { from: P('r3.a'), to: P('r3.b'), tmp: P('r3.t'), state: 'committed' },
      { from: P('r4.a'), to: P('r4.b'), tmp: P('r4.t'), state: 'staged' },
    ]);
    assert.ok(r2.failed.some((f) => f.from === P('r3.a') && f.code === 'EACCES' && f.err.includes('无法暂存待还原文件')), JSON.stringify(r2));
    assert.ok(r2.failed.some((f) => f.from === P('r4.a') && f.code === 'EIO' && f.err.includes('io fail')), JSON.stringify(r2));
    assert.ok(fs2.map.has(P('r3.b')) && fs2.map.has(P('r4.t')));

    const fs3 = fakeFs([P('r5.b')], { rename() { throw err('EBUSY', 'busy'); } });
    const r3 = await txOf(fs3, { journal: async () => {} }).recover([
      { from: P('r5.a'), to: P('r5.b'), tmp: P('r5.t'), state: 'committed' },
    ]);
    assert.ok(r3.failed.some((f) => f.from === P('r5.a') && f.code === 'EBUSY' && f.err.includes('busy')), JSON.stringify(r3));
    assert.strictEqual(r3.remaining.length, 1);
  });

  await t('B13 恢复阶段 lstat 异常的兜底：分类后 lstat 抛错视为占用，park 遇 tmp 已占跳过避免覆盖', async () => {
    const qA = P('q.a');
    const qT = P('q.t');
    let qAStatCalls = 0;
    let qTStatCalls = 0;
    const fsLike = fakeFs([P('q.b')], {
      lstat(p, map) {
        if (p === qA) {
          qAStatCalls++;
          if (qAStatCalls === 1) throw err('ENOENT');
          throw err('EPERM', 'stat blocked');
        }
        if (p === qT) {
          qTStatCalls++;
          if (qTStatCalls === 1) throw err('ENOENT');
          return {};
        }
        if (map.has(p)) return {};
        throw err('ENOENT');
      },
    });
    const r = await txOf(fsLike, { journal: async () => {} }).recover([
      { from: qA, to: P('q.b'), tmp: qT, state: 'committed' },
    ]);
    assert.ok(r.failed.some((f) => f.from === qA && f.code === 'FS_TX_NO_TMP'), JSON.stringify(r));
    assert.ok(fsLike.map.has(P('q.b')) && !fsLike.map.has(qT), JSON.stringify([...fsLike.map.keys()]));
    assert.ok(qAStatCalls >= 2 && qTStatCalls >= 2);
  });

  const fsTxRename = require('../ipc/fs-tx-rename');

  function nodeFs(initial, hooks) {
    const map = new Map((initial || []).map((p) => (Array.isArray(p) ? p : [p, 'data:' + path.basename(p)])));
    const h = hooks || {};
    const need = (p) => { if (!map.has(p)) throw err('ENOENT', 'no ' + p); };
    return {
      map,
      async lstat(p) { if (h.lstat) return h.lstat(p, map); need(p); return {}; },
      async mkdir(p) { if (h.mkdir) return h.mkdir(p); return {}; },
      async writeFile(p, data) { if (h.writeFile) return h.writeFile(p, data, map); map.set(p, data); },
      async readFile(p) { if (h.readFile) return h.readFile(p, map); need(p); return map.get(p); },
      async rename(a, b) { if (h.rename) return h.rename(a, b, map); need(a); map.set(b, map.get(a)); map.delete(a); },
      async rm(p) { if (h.rm) return h.rm(p, map); map.delete(p); },
    };
  }

  const guardOk = {
    isDriveRelativePath: () => false,
    err: (code, message, advice) => Object.assign(new Error(message + (advice ? ' / ' + advice : '')), { code }),
    checkFileName: () => null,
    checkDeletable: () => null,
    checkOverwritable: () => null,
  };
  const ndeps = (over) => Object.assign({ path, pathGuard: guardOk }, over || {});

  await t('B14 normalizePlan：空计划、上限、字段校验、盘符相对路径、非绝对、跨目录与路径闸门', async () => {
    assert.throws(() => fsTxRename.normalizePlan(null, ndeps()), /重命名计划为空/);
    assert.throws(() => fsTxRename.normalizePlan([], ndeps()), /重命名计划为空/);
    assert.throws(() => fsTxRename.normalizePlan(new Array(1001).fill({ from: P('a'), to: P('b') }), ndeps()), /最多处理 1000/);
    for (const bad of [null, 1, {}, { from: ' ', to: P('b') }, { from: P('a'), to: 2 }]) {
      assert.throws(() => fsTxRename.normalizePlan([bad], ndeps()), /非空字符串/);
    }
    const driveGuard = Object.assign({}, guardOk, { isDriveRelativePath: (v) => /^[A-Za-z]:[^\\/]/.test(v) });
    assert.throws(() => fsTxRename.normalizePlan([{ from: 'D:foo', to: P('b') }], ndeps({ pathGuard: driveGuard })), (e) => e.code === 'DRIVE_RELATIVE');
    assert.throws(() => fsTxRename.normalizePlan([{ from: P('a'), to: 'D:bar' }], ndeps({ pathGuard: driveGuard })), (e) => e.code === 'DRIVE_RELATIVE');
    assert.throws(() => fsTxRename.normalizePlan([{ from: 'rel', to: P('b') }], ndeps()), /绝对路径/);
    assert.throws(() => fsTxRename.normalizePlan([{ from: P('a'), to: path.join(base, 'sub', 'b') }], ndeps()), /同一目录/);
    const badName = Object.assign({}, guardOk, { checkFileName: () => ({ code: 'BAD_NAME', reason: '名字非法' }) });
    assert.throws(() => fsTxRename.normalizePlan([{ from: P('a'), to: P('b') }], ndeps({ pathGuard: badName })), (e) => e.code === 'BAD_NAME');
    const badDel = Object.assign({}, guardOk, { checkDeletable: () => ({ code: 'SYS_DIR', reason: '系统目录' }) });
    assert.throws(() => fsTxRename.normalizePlan([{ from: P('a'), to: P('b') }], ndeps({ pathGuard: badDel })), (e) => e.code === 'SYS_DIR' && e.message.includes('请换一个源路径'));
    const badOver = Object.assign({}, guardOk, { checkOverwritable: () => ({ code: 'ROOT_TARGET', reason: '根目录' }) });
    assert.throws(() => fsTxRename.normalizePlan([{ from: P('a'), to: P('b') }], ndeps({ pathGuard: badOver })), (e) => e.code === 'ROOT_TARGET' && e.message.includes('请换一个目标路径'));
    const ok = fsTxRename.normalizePlan([{ from: ' ' + P('a') + ' ', to: P('b') + ' ' }], ndeps());
    assert.deepStrictEqual(ok, [{ from: P('a'), to: P('b') }]);
  });

  await t('B15 createJournal：原子写、临时文件清理、写失败清理失败兜底、读损坏/格式错/ENOENT/其它错误', async () => {
    const file = P('journal.json');
    let hook = {};
    const f1 = nodeFs([], hook);
    const j1 = fsTxRename.createJournal(file, f1, path);
    assert.deepStrictEqual(j1.last(), []);
    await j1.write('not-array');
    assert.deepStrictEqual(j1.last(), []);
    await j1.write([{ a: 1 }]);
    assert.deepStrictEqual(JSON.parse(f1.map.get(file)), [{ a: 1 }]);
    await j1.clear();
    assert.deepStrictEqual(JSON.parse(f1.map.get(file)), []);
    assert.deepStrictEqual(await j1.read(), []);

    const fWriteFail = nodeFs([], { writeFile: () => { throw err('ENOSPC', 'disk full'); } });
    const j2 = fsTxRename.createJournal(file, fWriteFail, path);
    await assert.rejects(() => j2.write([1]), /disk full/);
    const fRmFail = nodeFs([], {
      writeFile: () => { throw err('ENOSPC', 'disk full'); },
      rm: () => { throw err('EACCES', 'rm denied'); },
    });
    await assert.rejects(() => fsTxRename.createJournal(file, fRmFail, path).write([1]), /disk full/);
    const fRenameFail = nodeFs([], { rename: () => { throw err('EPERM', 'rename denied'); } });
    await assert.rejects(() => fsTxRename.createJournal(file, fRenameFail, path).write([1]), /rename denied/);

    const fNone = nodeFs([]);
    assert.deepStrictEqual(await fsTxRename.createJournal(file, fNone, path).read(), []);
    const fOther = nodeFs([], { readFile: () => { throw err('EACCES', 'read denied'); } });
    await assert.rejects(() => fsTxRename.createJournal(file, fOther, path).read(), /read denied/);
    const fBadJson = nodeFs([[file, '{bad']]);
    await assert.rejects(() => fsTxRename.createJournal(file, fBadJson, path).read(), (e) => e.code === 'FS_TX_JOURNAL_CORRUPT');
    const fBadShape = nodeFs([[file, '{"a":1}']]);
    await assert.rejects(() => fsTxRename.createJournal(file, fBadShape, path).read(), (e) => e.code === 'FS_TX_JOURNAL_CORRUPT');
    const fPlainErr = nodeFs([], { readFile: () => { throw new Error('plain read fail'); } });
    await assert.rejects(() => fsTxRename.createJournal(file, fPlainErr, path).read(), /plain read fail/);
  });

  await t('B16 register 恢复扫描：空日志干净返回、损坏日志返回失败码、恢复成功清日志、残留保留日志', async () => {
    const userDir = P('userdata');
    const jp = path.join(userDir, 'rename-tx-journal.json');
    const harness = (fspLike) => {
      const handlers = {};
      const api = fsTxRename.register({
        handle: (channel, listener) => { handlers[channel] = listener; },
        fsp: fspLike, path, pathGuard: guardOk, userDataDir: () => userDir,
      });
      return { api, handlers };
    };
    const h1 = harness(nodeFs([]));
    assert.strictEqual(h1.api.journalPath, jp);
    assert.deepStrictEqual(await h1.api.recoverPending(), { ok: true, restored: 0, failed: [], remaining: [] });

    const h2 = harness(nodeFs([], { readFile: () => { throw err('EACCES', 'denied'); } }));
    const rr = await h2.api.recoverPending();
    assert.strictEqual(rr.ok, false);
    assert.strictEqual(rr.failed[0].code, 'EACCES');
    assert.strictEqual(rr.failed[0].path, jp);

    const h3 = harness(nodeFs([], { readFile: () => { throw new Error('plain corrupt'); } }));
    const r3 = await h3.api.recoverPending();
    assert.strictEqual(r3.failed[0].code, 'FS_TX_JOURNAL_CORRUPT');

    const f4 = nodeFs([
      [jp, JSON.stringify([{ from: P('ok.a'), to: P('ok.b'), tmp: P('ok.t'), state: 'staged' }])],
      [P('ok.t'), 'content'],
    ]);
    const h4 = harness(f4);
    const r4 = await h4.api.recoverPending();
    assert.deepStrictEqual(r4, { ok: true, restored: 1, failed: [], remaining: [] });
    assert.ok(f4.map.has(P('ok.a')) && !f4.map.has(P('ok.t')));
    assert.strictEqual(f4.map.get(jp), '[]');

    const f5 = nodeFs([
      [jp, JSON.stringify([{ from: P('bad.a'), to: P('bad.b'), tmp: P('bad.t'), state: 'staged' }, { from: P('bad.a'), to: P('bad.b'), tmp: P('bad.t'), state: 'staged' }])],
      [P('bad.a'), 'occupied'], [P('bad.t'), 'content'],
    ]);
    const h5 = harness(f5);
    const r5 = await h5.api.recoverPending();
    assert.strictEqual(r5.ok, false);
    assert.ok(r5.failed.length >= 1 && r5.remaining.length >= 1);
    assert.ok(f5.map.has(P('bad.t')));
    assert.notStrictEqual(f5.map.get(jp), '[]');
  });

  await t('B17 register 通道：raw 为空走恢复；缺源文件抛 FS_TX_INVALID 带 validationErrors；成功与失败结果透传', async () => {
    const userDir = P('userdata2');
    const handlers = {};
    const files = [P('a.txt'), P('c.txt')];
    const fspLike = nodeFs(files);
    const api = fsTxRename.register({
      handle: (channel, listener) => { handlers[channel] = listener; },
      fsp: fspLike, path, pathGuard: guardOk, userDataDir: () => userDir,
    });
    const channel = require('../lib/channels').CHANNELS.FS.TX_RENAME;
    const listener = handlers[channel];
    assert.strictEqual(typeof listener, 'function');
    const rec = await listener(null, null);
    assert.deepStrictEqual(rec, { ok: true, restored: 0, failed: [], remaining: [] });

    await assert.rejects(
      () => listener(null, [{ from: P('missing.txt'), to: P('missing2.txt') }]),
      (e) => e.code === 'FS_TX_INVALID' && Array.isArray(e.validationErrors) && e.validationErrors.length > 0
    );
    const okRun = await listener(null, [{ from: P('a.txt'), to: P('b.txt') }]);
    assert.strictEqual(okRun.ok, true);
    assert.strictEqual(okRun.renamed, 1);
    assert.ok(fspLike.map.has(P('b.txt')));

    const conflictRun = listener(null, [{ from: P('c.txt'), to: P('b.txt') }]);
    await assert.rejects(
      () => conflictRun,
      (e) => e.code === 'FS_TX_INVALID' && Array.isArray(e.validationErrors) && e.validationErrors.some((m) => m.includes('目标已存在'))
    );

    const failStop = nodeFs([P('x.txt')], {
      rename(a, b, map) {
        if (b.includes('.hehe-tx-')) throw err('EACCES', 'tmp rename denied');
        map.set(b, map.get(a)); map.delete(a);
      },
    });
    const handlers2 = {};
    const api2 = fsTxRename.register({
      handle: (channel2, l2) => { handlers2[channel2] = l2; },
      fsp: failStop, path, pathGuard: guardOk, userDataDir: () => userDir,
    });
    const res = await handlers2[channel](null, [{ from: P('x.txt'), to: P('y.txt') }]);
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.failures[0].code, 'EACCES');
    assert.strictEqual(api2.journalPath, path.join(userDir, 'rename-tx-journal.json'));
    assert.ok(api);
  });

  await t('B16 非 Windows 路径规范化与字符串异常/非对象错误码回退', async () => {
    const fsA = fakeFs([P('a')]);
    const txA = txOf(fsA, { isWin: false });
    const rA = await txA.run([{ from: P('a'), to: P('c') }]);
    assert.strictEqual(rA.ok, true, JSON.stringify(rA));
    assert.strictEqual(fsA.map.has(P('c')), true);
    const txB = txOf(fakeFs([P('a')]), { journal: async () => { throw 'plain-string-failure'; } });
    const rB = await txB.run([{ from: P('a'), to: P('c') }]);
    assert.strictEqual(rB.ok, false);
    assert.ok(rB.failures && rB.failures[0], JSON.stringify(rB));
    assert.strictEqual(rB.failures[0].code, 'FS_TX_JOURNAL_WRITE');
    assert.ok(rB.failures[0].err.includes('plain-string-failure'));
  });
  console.log(out.join('\n'));
  console.log('\n结果: ' + (out.length - failed) + ' 通过 / ' + failed + ' 失败');
  process.exit(failed ? 1 : 0);
})();