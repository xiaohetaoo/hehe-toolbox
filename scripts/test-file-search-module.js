'use strict';
/* 全局文件搜索域行为测试：真实临时目录 + 假子进程覆盖 NTFS USN 索引构建/查询、Everything es.exe、快速扫描、环境探测缓存与任务取消。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const cp = require('child_process');
const { createSuite, assert } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const CH = require('../lib/channels').CHANNELS;

function makeFakeProc(pid) {
  const proc = new EventEmitter();
  proc.pid = pid || 4321;
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  proc.killed = false;
  return proc;
}

const state = {
  spawnCalls: [],
  spawnFactory: null,
  runCmdImpl: null,
  runCmdCalls: [],
  psImpl: null,
  psCalls: [],
  spawnDetachedCalls: [],
  sendThrows: false,
};
const origSpawn = cp.spawn;
cp.spawn = (cmd, args, opts) => {
  state.spawnCalls.push({ cmd, args, opts });
  if (state.spawnFactory) return state.spawnFactory(cmd, args, opts);
  return makeFakeProc();
};

const register = require('../ipc/file-search');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-file-search-test-'));
const handlers = new Map();
const events = [];
const jobs = new Map();
let seq = 0;
let latestCancelable = null;
const api = register({
  handle: (ch, fn) => handlers.set(ch, fn),
  send: (ch, payload) => {
    if (state.sendThrows) throw new Error('send boom');
    events.push({ ch, payload });
  },
  runCmd: async (cmd, args, opts) => {
    state.runCmdCalls.push({ cmd, args, opts });
    if (state.runCmdImpl) return state.runCmdImpl(cmd, args, opts);
    return { code: 0, stdout: '', stderr: '' };
  },
  ps: async (script, timeout) => {
    state.psCalls.push({ script, timeout });
    if (state.psImpl) return state.psImpl(script, timeout);
    return { stdout: '[]' };
  },
  spawnDetached: (...args) => state.spawnDetachedCalls.push(args),
  jobs,
  jobSeqRef: { inc: () => ++seq },
  setLatestCancelable: (fn) => { latestCancelable = fn; },
});
const call = (ch, ...args) => handlers.get(ch)({}, ...args);
function reset() {
  state.spawnCalls = [];
  state.spawnFactory = null;
  state.runCmdImpl = null;
  state.runCmdCalls = [];
  state.psImpl = null;
  state.psCalls = [];
  state.spawnDetachedCalls = [];
  state.sendThrows = false;
  events.length = 0;
  jobs.clear();
  latestCancelable = null;
}
function tick(ms) { return new Promise((r) => setTimeout(r, ms || 0)); }
function streamEvents(id) {
  return events
    .filter((e) => e.ch === 'job:stream' && e.payload && e.payload.id === id)
    .map((e) => JSON.parse(e.payload.data));
}
async function waitJobsEmpty(ms) {
  const start = Date.now();
  while (jobs.size && Date.now() - start < (ms || 2000)) await tick(5);
}

function buildUsnLines(segments, extra) {
  const lines = [];
  let parent = 5;
  for (let i = 0; i < segments.length; i++) {
    const frn = 100 + i;
    lines.push(`F\t${frn}\t${parent}\t16\t${segments[i]}`);
    parent = frn;
  }
  for (const e of (extra || [])) lines.push(`F\t${e.frn}\t${e.parent}\t${e.attr || 0}\t${e.name}`);
  return { lines, rootFrn: parent };
}

t('FSRCH1 SEARCH.ENV：卷信息/管理员/es 探测、缓存与 force、失败降级和 warm', async () => {
  reset();
  const oldPf = process.env.ProgramFiles;
  const oldPf86 = process.env['ProgramFiles(x86)'];
  process.env.ProgramFiles = path.join(base, 'pf-none');
  process.env['ProgramFiles(x86)'] = path.join(base, 'pf86-none');
  try {
    state.runCmdImpl = async (cmd, args) => {
      if (cmd === 'net') return { code: 0, stdout: '' };
      if (cmd === 'where') return { code: 0, stdout: 'C:\\Tools\\Everything\\es.exe\r\n\r\n' };
      return { code: 1, stdout: '' };
    };
    state.psImpl = async () => ({ stdout: JSON.stringify([
      { DeviceID: 'C:', VolumeName: '系统', Size: '1000', FreeSpace: '400' },
      { DeviceID: 'D:', VolumeName: null, Size: null, FreeSpace: null },
    ]) });
    const env1 = await call(CH.SEARCH.ENV, {});
    assert.strictEqual(env1.admin, true);
    assert.strictEqual(env1.es, 'C:\\Tools\\Everything\\es.exe');
    assert.deepStrictEqual(env1.volumes, [
      { drive: 'C:', label: '系统', size: 1000, free: 400 },
      { drive: 'D:', label: '', size: 0, free: 0 },
    ]);
    const callsAfter1 = state.runCmdCalls.length + state.psCalls.length;
    const envCached = await call(CH.SEARCH.ENV, {});
    assert.deepStrictEqual(envCached, env1);
    assert.strictEqual(state.runCmdCalls.length + state.psCalls.length, callsAfter1);
    const envForce = await call(CH.SEARCH.ENV, { force: true });
    assert.deepStrictEqual(envForce, env1);
    assert.ok(state.runCmdCalls.length + state.psCalls.length > callsAfter1);

    state.psImpl = async () => ({ stdout: JSON.stringify({ DeviceID: 'E:', VolumeName: '单对象', Size: '200', FreeSpace: '100' }) });
    const single = await call(CH.SEARCH.ENV, { force: true });
    assert.deepStrictEqual(single.volumes, [{ drive: 'E:', label: '单对象', size: 200, free: 100 }]);

    state.runCmdImpl = async () => { throw new Error('cmd boom'); };
    state.psImpl = async () => { throw new Error('ps boom'); };
    const degraded = await call(CH.SEARCH.ENV, { force: true });
    assert.deepStrictEqual(degraded, { admin: false, es: null, volumes: [] });

    const pf = path.join(base, 'pf-with-es');
    fs.mkdirSync(path.join(pf, 'Everything'), { recursive: true });
    const esFile = path.join(pf, 'Everything', 'es.exe');
    fs.writeFileSync(esFile, '');
    process.env.ProgramFiles = pf;
    state.runCmdImpl = async (cmd) => {
      if (cmd === 'net') return { code: 1 };
      throw new Error('where should not be called when es exists');
    };
    const withSyncEs = await call(CH.SEARCH.ENV, { force: true });
    assert.strictEqual(withSyncEs.es, esFile);
    assert.strictEqual(withSyncEs.admin, false);

    await api.warm();
  } finally {
    if (oldPf === undefined) delete process.env.ProgramFiles; else process.env.ProgramFiles = oldPf;
    if (oldPf86 === undefined) delete process.env['ProgramFiles(x86)']; else process.env['ProgramFiles(x86)'] = oldPf86;
  }
});

t('FSRCH2 SEARCH.ES：未安装拒绝、空查询、es 输出解析与 stat 补齐', async () => {
  reset();
  const oldPf = process.env.ProgramFiles;
  const oldPf86 = process.env['ProgramFiles(x86)'];
  process.env.ProgramFiles = path.join(base, 'pf-none');
  process.env['ProgramFiles(x86)'] = path.join(base, 'pf86-none');
  try {
    state.runCmdImpl = async (cmd) => {
      if (cmd === 'where') return { code: 1, stdout: '' };
      return { code: 0, stdout: '' };
    };
    await assert.rejects(() => call(CH.SEARCH.ES, { q: 'x' }), /未找到 es\.exe/);

    state.runCmdImpl = async (cmd) => {
      if (cmd === 'where') throw new Error('where boom');
      return { code: 0, stdout: '' };
    };
    await assert.rejects(() => call(CH.SEARCH.ES, { q: 'x' }), /未找到 es\.exe/);

    const esDir = path.join(base, 'es-root');
    const esFile = path.join(esDir, 'file.txt');
    const esSub = path.join(esDir, 'sub');
    fs.mkdirSync(esSub, { recursive: true });
    fs.writeFileSync(esFile, 'es-file-data');
    state.runCmdImpl = async (cmd, args) => {
      if (cmd === 'where') return { code: 0, stdout: 'C:\\Tools\\es.exe\r\n' };
      if (String(cmd).toLowerCase().endsWith('es.exe')) {
        return { code: 0, stdout: '\r\n' + esFile + '\r\n' + esSub + '\r\n' + path.join(esDir, 'missing.txt') + '\r\n' };
      }
      return { code: 0, stdout: '' };
    };
    const empty = await call(CH.SEARCH.ES, { q: '   ' });
    assert.deepStrictEqual(empty, { rows: [], total: 0, ms: 0 });
    const res = await call(CH.SEARCH.ES, { q: '  report  ', limit: 5000 });
    const esCall = state.runCmdCalls.find((c) => String(c.cmd).toLowerCase().endsWith('es.exe'));
    assert.deepStrictEqual(esCall.args, ['-n', '2000', 'report']);
    assert.strictEqual(esCall.opts.timeout, 15000);
    assert.strictEqual(esCall.opts.encoding, 'utf8');
    assert.strictEqual(res.total, 3);
    const byPath = (p) => res.rows.find((r) => r.path === p);
    const fileRow = byPath(esFile);
    assert.strictEqual(fileRow.dir, false);
    assert.strictEqual(fileRow.size, fs.statSync(esFile).size);
    assert.ok(fileRow.mtime > 0);
    const dirRow = byPath(esSub);
    assert.strictEqual(dirRow.dir, true);
    assert.strictEqual(dirRow.size, 0);
    assert.strictEqual(dirRow.mtime, 0);
    const missingRow = byPath(path.join(esDir, 'missing.txt'));
    assert.strictEqual(missingRow.dir, false);
    assert.strictEqual(missingRow.size, 0);

    state.runCmdCalls = [];
    const defLimit = await call(CH.SEARCH.ES, { q: 'a' });
    const call2 = state.runCmdCalls.find((c) => String(c.cmd).toLowerCase().endsWith('es.exe'));
    assert.strictEqual(call2.args[1], '300');
    assert.strictEqual(defLimit.total, 3);
  } finally {
    if (oldPf === undefined) delete process.env.ProgramFiles; else process.env.ProgramFiles = oldPf;
    if (oldPf86 === undefined) delete process.env['ProgramFiles(x86)']; else process.env['ProgramFiles(x86)'] = oldPf86;
  }
});

t('FSRCH3 SEARCH.BUILD 协议：F/P/D/E 行解析、流式中文、取消杀进程与错误映射', async () => {
  reset();
  await assert.rejects(() => call(CH.SEARCH.BUILD, 'C'), /无效的盘符/);
  await assert.rejects(() => call(CH.SEARCH.BUILD, ''), /无效的盘符/);
  await assert.rejects(() => call(CH.SEARCH.BUILD, '1:'), /无效的盘符/);
  assert.strictEqual(state.spawnCalls.length, 0);

  // 错误映射：E 5 管理员、E 38 非 NTFS、非零退出码带 stderr、无记录、spawn error
  async function buildWithProc(emitFn) {
    reset();
    const proc = makeFakeProc(5001);
    state.spawnFactory = () => proc;
    const p = call(CH.SEARCH.BUILD, 'C:');
    await tick(5);
    emitFn(proc);
    return p;
  }
  await assert.rejects(() => buildWithProc((proc) => {
    proc.stdout.emit('data', Buffer.from('E\t5\r\n'));
    proc.emit('exit', 0);
  }), /需要管理员权限/);
  assert.strictEqual(jobs.size, 0);
  await assert.rejects(() => buildWithProc((proc) => {
    proc.stdout.emit('data', Buffer.from('E\t38\n'));
    proc.emit('exit', 0);
  }), /NTFS 索引失败（Win32 错误 38）/);
  await assert.rejects(() => buildWithProc((proc) => {
    proc.stderr.emit('data', Buffer.from('first line\nlast line\n'));
    proc.emit('exit', 2);
  }), /索引进程退出码 2：first line last line/);
  await assert.rejects(() => buildWithProc((proc) => {
    proc.stdout.emit('data', Buffer.from('F\t1\t5\tbadline\n'));
    proc.emit('exit', 0);
  }), /未读取到任何文件记录/);
  await assert.rejects(() => buildWithProc((proc) => {
    proc.emit('error', new Error('spawn fail'));
  }), /spawn fail/);
  assert.strictEqual(jobs.size, 0);

  // 成功路径：中文文件名跨 chunk、点条目忽略、进度推送与取消调用 taskkill
  reset();
  const proc = makeFakeProc(7788);
  state.spawnFactory = () => proc;
  const p = call(CH.SEARCH.BUILD, 'd:');
  await tick(5);
  assert.strictEqual(state.spawnCalls.length, 1);
  assert.strictEqual(state.spawnCalls[0].opts.windowsHide, true);
  assert.ok(state.spawnCalls[0].args.join(' ').includes("[HeheUsn.Enumerator]::Run('D:')"));
  assert.ok(/\n'@\n/.test(state.spawnCalls[0].args[state.spawnCalls[0].args.length - 1]),
    'PowerShell here-string 结束符必须位于行首（不能带缩进）');
  assert.strictEqual(typeof latestCancelable, 'function');
  latestCancelable();
  assert.deepStrictEqual(state.spawnDetachedCalls[0], ['taskkill', ['/pid', '7788', '/t', '/f']]);
  const text = 'P\t123\r\nF\t100\t5\t16\tFolder\r\nF\t101\t100\t0\t.\r\nF\t102\t100\t0\t..\r\n' +
    'F\t103\t100\t0\t中文文件.txt\r\nF\t104\t999\t0\t孤儿.txt\r\nF\tbad\nD\t2\r\n';
  const buf = Buffer.from(text, 'utf8');
  const cut = buf.indexOf(Buffer.from('中', 'utf8')) + 1; // 切在中文多字节中间
  proc.stdout.emit('data', buf.subarray(0, cut));
  proc.stdout.emit('data', buf.subarray(cut));
  proc.emit('exit', 0);
  const r = await p;
  assert.deepStrictEqual(r, { drive: 'D:', count: 3 });
  assert.strictEqual(jobs.size, 0);
  const prog = streamEvents('usn' + seq).find((x) => x.buildCount === 123);
  assert.ok(prog);
  const status = call(CH.SEARCH.INDEX_STATUS);
  assert.strictEqual(status['D:'].count, 3);
  assert.ok(status['D:'].builtAt > 0);
  const q1 = await call(CH.SEARCH.QUERY, { q: '中文', drive: 'd:' });
  assert.strictEqual(q1.total, 1);
  assert.strictEqual(q1.rows[0].path, 'D:\\Folder\\中文文件.txt');
  assert.strictEqual(q1.rows[0].dir, false);
  assert.strictEqual(q1.rows[0].frn, undefined);
  const q2 = await call(CH.SEARCH.QUERY, { q: '孤儿', drive: 'D:' });
  assert.strictEqual(q2.rows[0].path, 'D:\\(已删除)\\孤儿.txt');
  const q3 = await call(CH.SEARCH.QUERY, { q: 'folder' });
  assert.strictEqual(q3.total, 1);
  assert.strictEqual(q3.rows[0].path, 'D:\\Folder');
  assert.strictEqual(q3.rows[0].dir, true);
});

t('FSRCH4 SEARCH.QUERY：真实路径 stat、盘符过滤/回退、limit 截断、空查询与 FREE', async () => {
  reset();
  const root = path.join(base, 'idx-root');
  const sub = path.join(root, 'sub dir');
  fs.mkdirSync(sub, { recursive: true });
  const target = path.join(sub, '中文报告.txt');
  fs.writeFileSync(target, '0123456789');
  const parsed = path.parse(path.resolve(root));
  const drive = parsed.root.replace(/[\\/]+$/, '').toUpperCase(); // 例如 C:
  const rel = path.resolve(root).slice(parsed.root.length).split(path.sep).filter(Boolean);
  const rootFrn = 100 + rel.length - 1;
  const { lines } = buildUsnLines(rel, [
    { frn: 900, parent: rootFrn, attr: 16, name: 'sub dir' },
    { frn: 901, parent: 900, attr: 0, name: '中文报告.txt' },
    { frn: 902, parent: 900, attr: 0, name: 'other.bin' },
    { frn: 903, parent: 900, attr: 0, name: 'another.bin' },
  ]);
  const proc = makeFakeProc(9001);
  state.spawnFactory = () => proc;
  const p = call(CH.SEARCH.BUILD, drive);
  await tick(5);
  proc.stdout.emit('data', Buffer.from(lines.join('\r\n') + '\r\nD\t' + lines.length + '\r\n', 'utf8'));
  proc.emit('exit', 0);
  const built = await p;
  assert.strictEqual(built.drive, drive);

  assert.deepStrictEqual(await call(CH.SEARCH.QUERY, { q: '   ', drive }), { rows: [], total: 0, ms: 0 });
  const withStat = await call(CH.SEARCH.QUERY, { q: '中文', drive: drive.toLowerCase(), stat: true });
  assert.strictEqual(withStat.total, 1);
  assert.strictEqual(withStat.rows[0].path, target);
  assert.strictEqual(withStat.rows[0].size, 10);
  assert.ok(withStat.rows[0].mtime > 0);
  assert.strictEqual(withStat.rows[0].dir, false);
  const dirQ = await call(CH.SEARCH.QUERY, { q: 'sub dir', stat: true });
  assert.strictEqual(dirQ.total, 1);
  assert.strictEqual(dirQ.rows[0].dir, true);
  assert.strictEqual(dirQ.rows[0].size, undefined);
  const unknownDrive = await call(CH.SEARCH.QUERY, { q: 'sub dir', drive: 'Z:' });
  assert.strictEqual(unknownDrive.total, 1);
  const limited = await call(CH.SEARCH.QUERY, { q: 'bin', drive, limit: 1 });
  assert.strictEqual(limited.total, 1);
  const limitInvalid = await call(CH.SEARCH.QUERY, { q: 'bin', drive, limit: 'abc' });
  assert.strictEqual(limitInvalid.total, 2);

  assert.strictEqual(call(CH.SEARCH.FREE), true);
  assert.deepStrictEqual(call(CH.SEARCH.INDEX_STATUS), {});
  assert.strictEqual((await call(CH.SEARCH.QUERY, { q: '中文' })).total, 0);
});

t('FSRCH5 SEARCH.QUICK：真实目录递归、批次与 token、limit 截断、参数拒绝与取消', async () => {
  reset();
  assert.deepStrictEqual(call(CH.SEARCH.QUICK, { root: base, q: '   ' }), { id: null });

  const bad = call(CH.SEARCH.QUICK, { root: 'relative/path', q: 'match' });
  assert.ok(bad.id && bad.id.startsWith('qs'));
  const badDone = streamEvents(bad.id).find((x) => x.done);
  assert.match(badDone.error, /请先选择要搜索的目录/);
  assert.strictEqual(jobs.size, 0);

  const quickRoot = path.join(base, 'quick-root');
  fs.mkdirSync(path.join(quickRoot, 'nested'), { recursive: true });
  fs.writeFileSync(path.join(quickRoot, 'Match-One.txt'), 'a');
  fs.writeFileSync(path.join(quickRoot, 'nested', 'match-two.txt'), 'b');
  fs.writeFileSync(path.join(quickRoot, 'skip.txt'), 'c');
  fs.mkdirSync(path.join(quickRoot, 'match-dir'));
  const id = call(CH.SEARCH.QUICK, { root: quickRoot, q: 'match', limit: 100, clientToken: 'tok-1' }).id;
  assert.ok(id && id.startsWith('qs'));
  await waitJobsEmpty(3000);
  assert.strictEqual(jobs.size, 0);
  const jobEvents = events.filter((e) => e.ch === 'job:stream' && e.payload && e.payload.id === id);
  assert.ok(jobEvents.every((e) => e.payload.qsToken === 'tok-1'));
  const decoded = jobEvents.map((e) => JSON.parse(e.payload.data));
  const rows = decoded.filter((x) => x.rows).flatMap((x) => x.rows);
  assert.strictEqual(rows.length, 3);
  assert.ok(rows.some((r) => r.name === 'Match-One.txt' && r.dir === false));
  assert.ok(rows.some((r) => r.name === 'match-two.txt' && r.path.startsWith(quickRoot)));
  assert.ok(rows.some((r) => r.name === 'match-dir' && r.dir === true));
  const doneEv = decoded.find((x) => x.done);
  assert.strictEqual(doneEv.matched, 3);
  assert.ok(doneEv.scanned >= 4);
  assert.strictEqual(doneEv.canceled, false);

  // limit 截断
  const lim = call(CH.SEARCH.QUICK, { root: quickRoot, q: 'match', limit: 1 }).id;
  await waitJobsEmpty(3000);
  const limDone = streamEvents(lim).find((x) => x.done);
  assert.strictEqual(limDone.matched, 1);

  // 批次 >=25 时中途 flush
  const manyRoot = path.join(base, 'many-root');
  fs.mkdirSync(manyRoot, { recursive: true });
  for (let i = 0; i < 27; i++) fs.writeFileSync(path.join(manyRoot, `hit-${String(i).padStart(2, '0')}.txt`), '');
  const manyId = call(CH.SEARCH.QUICK, { root: manyRoot, q: 'hit-', limit: 100, clientToken: '' }).id;
  await waitJobsEmpty(3000);
  const manyEv = events.filter((e) => e.ch === 'job:stream' && e.payload && e.payload.id === manyId);
  assert.ok(manyEv.every((e) => e.payload.qsToken === undefined));
  const batches = manyEv.map((e) => JSON.parse(e.payload.data)).filter((x) => x.rows);
  assert.ok(batches.some((x) => x.rows.length === 25));
  const totalRows = batches.reduce((n, x) => n + x.rows.length, 0);
  assert.strictEqual(totalRows, 27);

  // 立即取消
  const cancelId = call(CH.SEARCH.QUICK, { root: quickRoot, q: 'match', limit: 100 }).id;
  assert.ok(jobs.has(cancelId));
  jobs.get(cancelId).cancel();
  await waitJobsEmpty(2000);
  const canceledDone = streamEvents(cancelId).find((x) => x.done);
  assert.strictEqual(canceledDone.canceled, true);
  assert.strictEqual(canceledDone.matched, 0);

  // 不存在绝对目录：readdir 失败静默完成
  const missingId = call(CH.SEARCH.QUICK, { root: path.join(base, 'no-such-dir'), q: 'x' }).id;
  await waitJobsEmpty(2000);
  const missingDone = streamEvents(missingId).find((x) => x.done);
  assert.strictEqual(missingDone.matched, 0);
  assert.strictEqual(missingDone.scanned, 0);
});

t('FSRCH6 SEARCH.QUICK 发送抛错不阻塞任务清理', async () => {
  reset();
  const root = path.join(base, 'throw-root');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'a.txt'), '');
  state.sendThrows = true;
  const id = call(CH.SEARCH.QUICK, { root, q: 'a' }).id;
  assert.ok(id);
  await waitJobsEmpty(3000);
  assert.strictEqual(jobs.size, 0);
  state.sendThrows = false;

  // 清理临时目录并恢复 child_process.spawn
  try { fs.rmSync(base, { recursive: true, force: true }); } catch (e) {}
  cp.spawn = origSpawn;
});

done();