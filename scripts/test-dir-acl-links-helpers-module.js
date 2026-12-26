'use strict';
/* 目录搬家/链接/ACL 底层助手行为测试（ipc/dir-acl-links-helpers.js）：
 * 直接注入假 ps/runCmd/pathExists/shortErr 与真实临时目录，
 * 覆盖锁查询、目录复制、链接重建与校验、ACL 读取、权限诊断辅助与修复计划执行。 */
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { createSuite, assert } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const { createDirAclHelpers } = require('../ipc/dir-acl-links-helpers');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-dir-acl-helpers-'));
let seq = 0;
function makeWork(name) {
  const d = path.join(base, name + '-' + (++seq));
  fs.mkdirSync(d, { recursive: true });
  return d;
}
const state = {
  psImpl: async () => ({ stdout: '' }),
  runImpl: async () => ({ code: 0, stdout: '', stderr: '' }),
  existsImpl: async (p) => fs.existsSync(p),
  shortErrImpl: (e) => (e && e.message ? e.message : String(e)),
  psCalls: [],
  runCalls: [],
};
function setup(batch) {
  state.psCalls = [];
  state.runCalls = [];
  state.psImpl = async () => ({ stdout: '' });
  state.runImpl = async () => ({ code: 0, stdout: '', stderr: '' });
  state.existsImpl = async (p) => fs.existsSync(p);
  state.shortErrImpl = (e) => (e && e.message ? e.message : String(e));
  return createDirAclHelpers({
    ps: async (...args) => { state.psCalls.push(args); return state.psImpl(...args); },
    runCmd: async (...args) => { state.runCalls.push(args); return state.runImpl(...args); },
    pathExists: (p) => state.existsImpl(p),
    shortErr: (e) => state.shortErrImpl(e),
    PS_PATH_BATCH: batch || 2,
  });
}
async function withFsp(patch, fn) {
  const saved = {};
  for (const k of Object.keys(patch)) { saved[k] = fsp[k]; fsp[k] = patch[k]; }
  try { return await fn(); }
  finally { for (const k of Object.keys(patch)) fsp[k] = saved[k]; }
}
async function withFsPatch(patch, fn) {
  const saved = {};
  for (const k of Object.keys(patch)) { saved[k] = fs[k]; fs[k] = patch[k]; }
  try { return await fn(); }
  finally { for (const k of Object.keys(patch)) fs[k] = saved[k]; }
}
async function withNativeRealpath(fn, custom) {
  const orig = fs.realpathSync.native;
  fs.realpathSync.native = custom;
  try { return await fn(); }
  finally { fs.realpathSync.native = orig; }
}

t('DAH1 lockerQ 与 parseLockerOut', async () => {
  const h = setup(2);
  assert.strictEqual(h.lockerQ("C:\\O'Brien\\x"), "'C:\\O''Brien\\x'");
  assert.deepStrictEqual(h.parseLockerOut('ERR\tboom\t42\n'), { rows: [], err: '错误码 42' });
  const parsed = h.parseLockerOut('\n10\tapp.exe\tservice\nbad\tx\tapp\n0\tz\tapp\n20\t\t\n30\tfoo\tcustom\n');
  assert.deepStrictEqual(parsed, {
    rows: [
      { pid: 10, name: 'app.exe', type: 'service' },
      { pid: 20, name: '', type: 'app' },
      { pid: 30, name: 'foo', type: 'custom' },
    ],
    err: null,
  });
});

t('DAH2 queryLockerRows 分批、错误聚合与结果合并', async () => {
  const h = setup(2);
  const queries = [];
  let call = 0;
  state.psImpl = async (cmd) => {
    queries.push(cmd);
    call++;
    if (call === 1) return { stdout: '1\tA\tapp\n' };
    if (call === 2) throw new Error('ps-err');
    return { stdout: 'ERR\tbad\t7\n' };
  };
  const res = await h.queryLockerRows(['a', 'b', 'c', 'd', 'e'], 'ADD\n');
  assert.deepStrictEqual(res, {
    rows: [{ pid: 1, name: 'A', type: 'app' }],
    errors: ['ps-err', '错误码 7'],
  });
  assert.strictEqual(queries.length, 3);
  assert.ok(queries[0].startsWith('ADD\n[HeheFiles.Util]::Lockers(@('));
  assert.ok(queries[0].includes("'a','b'"));
  assert.ok(queries[2].includes("'e'"));
  assert.strictEqual(state.psCalls[0][1], 45000);
  assert.deepStrictEqual(await h.queryLockerRows([], 'X'), { rows: [], errors: [] });
});

t('DAH3 applyLockerProcessInfo 匹配与容错', async () => {
  const h = setup(2);
  const rows = [{ pid: 10 }, { pid: 20 }, { pid: 30 }];
  h.applyLockerProcessInfo('\nbad\tx\n99\tignored\n10\tApp.exe\tC:\\App\\a.exe\t123\n20\t\t\tnotnum\n30\tOnlyName\n', rows);
  assert.deepStrictEqual(rows[0], { pid: 10, procName: 'App.exe', path: 'C:\\App\\a.exe', mem: 123 });
  assert.deepStrictEqual(rows[1], { pid: 20, mem: 0 });
  assert.deepStrictEqual(rows[2], { pid: 30, procName: 'OnlyName' });
});

t('DAH4 rmQueryLockers 参数归一、路径缺失与整批查询失败', async () => {
  let h = setup();
  await assert.rejects(() => h.rmQueryLockers(''), /没有要查询的路径/);
  await assert.rejects(() => h.rmQueryLockers(['', '  ', 5]), /没有要查询的路径/);
  state.existsImpl = async () => false;
  await assert.rejects(() => h.rmQueryLockers('a'), /路径不存在：a/);
  state.existsImpl = async (p) => p === 'a' || p === 'b';
  state.shortErrImpl = (e) => '短:' + e.message;
  let failCall = 0;
  state.psImpl = async () => {
    failCall++;
    if (failCall === 1) throw new Error('boom');
    return { stdout: 'ERR\tbad\t9\n' };
  };
  await assert.rejects(() => h.rmQueryLockers(['a', 'b']), /Restart Manager 查询失败（短:boom）/);
  assert.strictEqual(state.psCalls.length, 1);
  assert.ok(state.psCalls[0][0].includes('Add-Type -TypeDefinition'));
  assert.ok(state.psCalls[0][0].includes("'a','b'"));

  h = setup(2);
  state.existsImpl = async (p) => p === 'a' || p === 'b' || p === 'c';
  let failIdx = 0;
  state.psImpl = async () => {
    failIdx++;
    if (failIdx === 1) throw new Error('e1');
    return { stdout: 'ERR\tbad\t2\n' };
  };
  await assert.rejects(() => h.rmQueryLockers(['a', 'b', 'c']), /Restart Manager 查询失败（e1；错误码 2）/);
});

t('DAH5 rmQueryLockers 成功合并、进程补全、去重与服务进程跳过', async () => {
  let h = setup(2);
  state.existsImpl = async (p) => p !== 'c';
  let getProcessCmd = '';
  state.psImpl = async (cmd, timeout) => {
    if (cmd.includes('Lockers')) {
      if (cmd.includes("'c'")) return { stdout: '30\tother.exe\tapp\n' };
      return { stdout: '10\tapp.exe\tapp\n20\tsvc.exe\tservice\n10\tapp.exe\tapp\n' };
    }
    if (cmd.includes('Get-Process')) {
      getProcessCmd = cmd;
      assert.strictEqual(timeout, 8000);
      return { stdout: '10\tapp.exe\tC:\\App\\a.exe\t12345\n30\tother.exe\tC:\\O\\o.exe\t99\n' };
    }
    throw new Error('unexpected ' + cmd);
  };
  const res = await h.rmQueryLockers(['a', 'b', 'c']);
  assert.deepStrictEqual(res.paths, ['a', 'b', 'c']);
  assert.deepStrictEqual(res.missing, ['c']);
  assert.deepStrictEqual(res.lockers, [
    { pid: 10, name: 'app.exe', type: 'app', procName: 'app.exe', path: 'C:\\App\\a.exe', mem: 12345 },
    { pid: 20, name: 'svc.exe', type: 'service' },
    { pid: 30, name: 'other.exe', type: 'app', procName: 'other.exe', path: 'C:\\O\\o.exe', mem: 99 },
  ]);
  assert.ok(getProcessCmd.includes('@(10,10,30)'));
  assert.strictEqual(state.psCalls.length, 3);
  assert.strictEqual(state.psCalls[1][1], 45000);

  h = setup(2);
  state.existsImpl = async () => true;
  state.psImpl = async (cmd) => {
    if (cmd.includes('Lockers')) return { stdout: '10\tsvc.exe\tservice\n' };
    throw new Error('Get-Process must not run for service-only rows');
  };
  const svc = await h.rmQueryLockers(['s']);
  assert.strictEqual(svc.lockers.length, 1);
  assert.strictEqual(state.psCalls.length, 1);

  h = setup(2);
  state.existsImpl = async () => true;
  let n = 0;
  state.psImpl = async (cmd) => {
    if (cmd.includes('Lockers')) {
      n++;
      if (n === 1) throw new Error('chunk1');
      return { stdout: '4\tok.exe\tapp\n' };
    }
    throw new Error('process info fail');
  };
  const partial = await h.rmQueryLockers(['a', 'b', 'c']);
  assert.deepStrictEqual(partial.lockers, [{ pid: 4, name: 'ok.exe', type: 'app' }]);
  assert.ok(state.psCalls[2][0].includes('Get-Process'));

  h = setup(2);
  state.existsImpl = async () => true;
  let pcall = 0;
  state.psImpl = async () => {
    pcall++;
    if (pcall === 1) throw new Error('only-first-fails');
    return { stdout: '' };
  };
  const partialNoRows = await h.rmQueryLockers(['a', 'b', 'c']);
  assert.deepStrictEqual(partialNoRows.lockers, []);
  assert.deepStrictEqual(partialNoRows.missing, []);
});

t('DAH6 relKey 与 buildLinkKeySet', async () => {
  const h = setup();
  const work = makeWork('relkey');
  const root = path.join(work, 'root');
  fs.mkdirSync(path.join(root, 'A', 'B'), { recursive: true });
  const nested = path.join(root, 'A', 'B', 'x.txt');
  assert.strictEqual(h.relKey(root, nested), 'A/B/x.txt');
  assert.strictEqual(h.relKey(root, root), '');
  assert.strictEqual(h.relKey(root, path.join(work, 'outside.txt')), '../outside.txt');
  const set = h.buildLinkKeySet(root, [nested, path.join(root, 'A', 'B', 'X.TXT')]);
  assert.ok(set.has('a/b/x.txt'));
  assert.strictEqual(set.size, 1);
});

t('DAH7 copyTreeExcludingLinks：跳过清单、兜底跳过链接、复制目录与文件', async () => {
  const h = setup();
  const work = makeWork('copy-ok');
  const src = path.join(work, 'src');
  const dst = path.join(work, 'dst');
  const ext = path.join(work, 'ext');
  fs.mkdirSync(path.join(src, 'sub'), { recursive: true });
  fs.mkdirSync(ext, { recursive: true });
  fs.writeFileSync(path.join(src, 'root.txt'), 'root');
  fs.writeFileSync(path.join(src, 'sub', 'a.txt'), 'aaa');
  fs.writeFileSync(path.join(src, 'listed.txt'), 'should skip');
  fs.writeFileSync(path.join(ext, 'outside.txt'), 'outside');
  const junction = path.join(src, 'jn');
  fs.symlinkSync(ext, junction, 'junction');
  const skipped = path.join(src, 'listed.txt');
  const res = await h.copyTreeExcludingLinks(src, dst, [skipped]);
  assert.strictEqual(res.files, 2);
  assert.strictEqual(res.dirs, 1);
  assert.strictEqual(res.skippedFiles, 0);
  assert.strictEqual(res.skippedDirs, 0);
  assert.strictEqual(res.skippedDisappeared, 0);
  assert.deepStrictEqual(res.disappeared, []);
  assert.deepStrictEqual(res.links, [junction]);
  assert.strictEqual(await fsp.readFile(path.join(dst, 'sub', 'a.txt'), 'utf8'), 'aaa');
  assert.strictEqual(fs.existsSync(path.join(dst, 'listed.txt')), false);
  assert.strictEqual(fs.existsSync(path.join(dst, 'jn')), false);
});

t('DAH8 copyTreeExcludingLinks：消失文件/目录、错误映射、上限与兜底', async () => {
  const h = setup();
  const work = makeWork('copy-err');
  const src = path.join(work, 'src');
  const dst = path.join(work, 'dst');
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, 'a.txt'), 'a');
  for (const [code, why] of [['EBUSY', '文件正被其它程序占用'], ['EPERM', '没有权限或被安全软件拦截'], ['EACCES', '没有读取权限']]) {
    const fault = Object.assign(new Error('fault ' + code), { code });
    await withFsp({ copyFile: async () => { throw fault; } }, async () => {
      const err = await h.copyTreeExcludingLinks(src, dst, []).then(() => null, (e) => e);
      assert.ok(err);
      assert.ok(err.message.includes('复制失败（a.txt）：' + why));
      assert.ok(err.message.includes('本次搬家已回滚，源目录未受影响'));
      assert.strictEqual(err.cause, fault);
    });
  }
  await withFsp({ copyFile: async () => { throw Object.assign(new Error('raw'), { code: 'EIO' }); } }, async () => {
    await assert.rejects(() => h.copyTreeExcludingLinks(src, dst, []), /raw/);
  });

  const src2 = path.join(work, 'src2');
  const dst2 = path.join(work, 'dst2');
  fs.mkdirSync(src2, { recursive: true });
  for (let i = 0; i < 21; i++) fs.writeFileSync(path.join(src2, 'f' + i + '.txt'), 'x');
  await withFsp({
    copyFile: async () => { throw Object.assign(new Error('gone'), { code: 'ENOENT' }); },
    unlink: async () => { throw new Error('unlink boom'); },
  }, async () => {
    const res = await h.copyTreeExcludingLinks(src2, dst2, []);
    assert.strictEqual(res.files, 0);
    assert.strictEqual(res.skippedFiles, 21);
    assert.strictEqual(res.skippedDisappeared, 21);
    assert.strictEqual(res.disappeared.length, 20);
  });

  const src3 = path.join(work, 'src3');
  const dst3 = path.join(work, 'dst3');
  fs.mkdirSync(src3, { recursive: true });
  const sub = path.join(src3, 'sub');
  fs.mkdirSync(sub);
  const origReaddir = fsp.readdir;
  await withFsp({ readdir: async (p, o) => { if (path.resolve(String(p)) === path.resolve(sub)) throw Object.assign(new Error('ENOENT: gone dir'), { code: 'ENOENT' }); return origReaddir(p, o); } }, async () => {
    const res = await h.copyTreeExcludingLinks(src3, dst3, []);
    assert.strictEqual(res.skippedDirs, 1);
    assert.strictEqual(res.skippedDisappeared, 1);
    assert.deepStrictEqual(res.disappeared, ['sub']);
    assert.strictEqual(fs.existsSync(path.join(dst3, 'sub')), false);
  });

  const src4 = path.join(work, 'src4');
  const dst4 = path.join(work, 'dst4');
  const sub4 = path.join(src4, 'sub');
  fs.mkdirSync(src4, { recursive: true });
  fs.mkdirSync(sub4, { recursive: true });
  fs.mkdirSync(path.join(dst4, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(dst4, 'sub', 'keep.txt'), 'keep');
  await withFsp({ readdir: async (p, o) => { if (path.resolve(String(p)) === path.resolve(sub4)) throw Object.assign(new Error('ENOENT: gone dir'), { code: 'ENOENT' }); return origReaddir(p, o); } }, async () => {
    const res = await h.copyTreeExcludingLinks(src4, dst4, []);
    assert.strictEqual(res.skippedDirs, 1);
    assert.strictEqual(await fsp.readFile(path.join(dst4, 'sub', 'keep.txt'), 'utf8'), 'keep');
  });

  const srcDirErr = path.join(work, 'src-dir-err');
  const subErr = path.join(srcDirErr, 'sub');
  fs.mkdirSync(subErr, { recursive: true });
  await withFsp({ readdir: async (p, o) => { if (path.resolve(String(p)) === path.resolve(subErr)) throw Object.assign(new Error('sub denied'), { code: 'EACCES' }); return origReaddir(p, o); } }, async () => {
    await assert.rejects(() => h.copyTreeExcludingLinks(srcDirErr, path.join(work, 'dst-dir-err'), []), /读取目录失败（.*sub）：sub denied/);
  });

  const src5 = path.join(work, 'src5');
  const dst5 = path.join(work, 'dst5');
  fs.mkdirSync(src5, { recursive: true });
  await withFsp({ readdir: async () => { throw Object.assign(new Error('read boom'), { code: 'EACCES' }); } }, async () => {
    await assert.rejects(() => h.copyTreeExcludingLinks(src5, dst5, []), /读取目录失败（.*）：read boom/);
  });

  const src6 = path.join(work, 'src6');
  const dst6 = path.join(work, 'dst6');
  fs.mkdirSync(src6, { recursive: true });
  await withFsp({
    readdir: async () => [{ name: 'weird', isSymbolicLink: () => false, isDirectory: () => false, isFile: () => false }],
  }, async () => {
    const res = await h.copyTreeExcludingLinks(src6, dst6, []);
    assert.strictEqual(res.files, 0);
    assert.strictEqual(res.dirs, 0);
    assert.strictEqual(res.skippedFiles, 0);
    assert.strictEqual(res.skippedDirs, 0);
    assert.deepStrictEqual(res.links, []);
  });
});

t('DAH9 restoreLinksIntoTarget：目录链接、内链改写、嵌套与已有目录清理', async () => {
  const h = setup();
  const work = makeWork('restore-dir');
  const src = path.join(work, 'src');
  const dst = path.join(work, 'dst');
  const ext = path.join(work, 'ext');
  fs.mkdirSync(src, { recursive: true });
  fs.mkdirSync(path.join(src, 'inner'), { recursive: true });
  fs.mkdirSync(ext, { recursive: true });
  fs.writeFileSync(path.join(ext, 'x.txt'), 'x');
  const extLink = path.join(src, 'extlink');
  fs.symlinkSync(ext, extLink, 'junction');
  const dirLinkTypes = [];
  const origSymlink = fsp.symlink;
  const r1 = await withFsp({
    symlink: async (target, dest, type) => { dirLinkTypes.push(type); return origSymlink(target, dest, type); }
  }, () => h.restoreLinksIntoTarget(src, dst, [extLink], new Map([[extLink.toLowerCase(), 'dir']])));
  assert.deepStrictEqual(dirLinkTypes, ['junction']);
  assert.strictEqual(r1.created, 1);
  assert.strictEqual(r1.failed.length, 0);
  assert.strictEqual(r1.fileLinks, 0);
  assert.strictEqual(r1.innerRewritten, 0);
  assert.deepStrictEqual(r1.srcReadableLinks, [extLink]);
  assert.strictEqual(fs.statSync(path.join(dst, 'extlink')).isDirectory(), true);

  const dst2 = path.join(work, 'dst2');
  fs.mkdirSync(path.join(dst2, 'inner'), { recursive: true });
  const innerLink = path.join(src, 'innerlink');
  fs.symlinkSync(path.join(src, 'inner'), innerLink, 'junction');
  const r2 = await h.restoreLinksIntoTarget(src, dst2, [innerLink], new Map([[innerLink.toLowerCase(), 'dir']]));
  assert.strictEqual(r2.created, 1);
  assert.strictEqual(r2.innerRewritten, 1);
  const gotTarget = fs.readlinkSync(path.join(dst2, 'innerlink'));
  assert.strictEqual(path.resolve(gotTarget), path.resolve(path.join(dst2, 'inner')));

  const dst3 = path.join(work, 'dst3');
  fs.mkdirSync(path.join(dst3, 'sub', 'extlink'), { recursive: true });
  fs.writeFileSync(path.join(dst3, 'sub', 'extlink', 'old.txt'), 'old');
  const nestedLink = path.join(src, 'sub', 'extlink');
  fs.mkdirSync(path.dirname(nestedLink), { recursive: true });
  fs.symlinkSync(ext, nestedLink, 'junction');
  const r3 = await h.restoreLinksIntoTarget(src, dst3, [nestedLink]);
  assert.strictEqual(r3.created, 1);
  assert.strictEqual(fs.existsSync(path.join(dst3, 'sub', 'extlink', 'old.txt')), false);
  assert.strictEqual(fs.existsSync(path.join(dst3, 'sub', 'extlink', 'x.txt')), true);
});

t('DAH10 restoreLinksIntoTarget：文件链接、已有文件清理与失败分支', async () => {
  const h = setup();
  const work = makeWork('restore-file');
  const src = path.join(work, 'src');
  const dst = path.join(work, 'dst');
  fs.mkdirSync(src, { recursive: true });
  fs.mkdirSync(dst, { recursive: true });
  const extFile = path.join(work, 'ext-file.txt');
  fs.writeFileSync(extFile, 'hello');
  const fileLink = path.join(src, 'flink');
  fs.writeFileSync(fileLink, 'src-real');
  const origReadlink = fs.readlinkSync;
  const symlinkCalls = [];
  const patchedSymlink = async (target, dest, type) => {
    symlinkCalls.push({ target, dest, type });
    await origFspMkdir(path.dirname(dest), { recursive: true });
    await origFspCopyFile(target, dest);
  };
  const origFspMkdir = fsp.mkdir;
  const origFspCopyFile = fsp.copyFile;
  await withFsPatch({ readlinkSync: (p) => (p === fileLink ? extFile : origReadlink(p)) }, async () => {
    await withFsp({ symlink: patchedSymlink }, async () => {
      const res = await h.restoreLinksIntoTarget(src, dst, [fileLink], new Map([[fileLink.toLowerCase(), 'file']]));
      assert.strictEqual(res.created, 1, 'first created: ' + JSON.stringify(res));
      assert.strictEqual(res.fileLinks, 1, 'first fileLinks');
      assert.deepStrictEqual(res.failed, []);
      assert.strictEqual(symlinkCalls[0].type, undefined);
      assert.strictEqual(await fsp.readFile(path.join(dst, 'flink'), 'utf8'), 'hello');
    });
  });

  const fileLink2 = path.join(src, 'flink2');
  fs.writeFileSync(fileLink2, 'src-real-2');
  fs.writeFileSync(path.join(dst, 'flink2'), 'old');
  await withFsPatch({ readlinkSync: (p) => (p === fileLink2 ? extFile : origReadlink(p)) }, async () => {
    await withFsp({ symlink: patchedSymlink }, async () => {
      const res = await h.restoreLinksIntoTarget(src, dst, [fileLink2], new Map([[fileLink2.toLowerCase(), 'file']]));
      assert.strictEqual(res.created, 1, 'second created: ' + JSON.stringify(res));
      assert.strictEqual(await fsp.readFile(path.join(dst, 'flink2'), 'utf8'), 'hello');
    });
  });

  const missingLink = path.join(src, 'missing-link');
  await withFsPatch({ readlinkSync: (p) => (p === missingLink ? extFile : origReadlink(p)) }, async () => {
    await withFsp({ symlink: patchedSymlink }, async () => {
      const res = await h.restoreLinksIntoTarget(src, dst, [missingLink], new Map());
      assert.strictEqual(res.created, 0, 'missing created: ' + JSON.stringify(res));
      assert.strictEqual(res.failed.length, 1, 'missing failed: ' + JSON.stringify(res));
      assert.ok(res.failed[0].error.includes('无法判断这个链接指向目录还是文件'));
    });
  });

  const extDir = path.join(work, 'extdir');
  fs.mkdirSync(extDir, { recursive: true });
  const dirLink = path.join(src, 'dirlink');
  fs.symlinkSync(extDir, dirLink, 'junction');
  await withFsp({ symlink: async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); } }, async () => {
    const res = await h.restoreLinksIntoTarget(src, dst, [dirLink]);
    assert.strictEqual(res.created, 0);
    assert.strictEqual(res.failed.length, 1);
    assert.strictEqual(res.failed[0].link, dirLink);
  });

  const unopenableDst = path.join(work, 'unopenable-dst');
  await withFsp({ symlink: async () => {} }, async () => {
    const res = await h.restoreLinksIntoTarget(src, unopenableDst, [dirLink]);
    assert.strictEqual(res.created, 0);
    assert.strictEqual(res.failed.length, 1);
    assert.ok(res.failed[0].error.includes('重建后的链接打不开'));
  });

  const clearDst = path.join(work, 'clear-dst');
  const clearChild = path.join(clearDst, 'dirlink');
  fs.mkdirSync(clearChild, { recursive: true });
  const origRmSync = fs.rmSync;
  await withFsPatch({ rmSync: (...args) => { if (path.resolve(String(args[0])) === path.resolve(clearChild)) throw new Error('rm boom'); return origRmSync(...args); } }, async () => {
    const res = await h.restoreLinksIntoTarget(src, clearDst, [dirLink]);
    assert.strictEqual(res.created, 0);
    assert.strictEqual(res.failed.length, 1);
    assert.ok(res.failed[0].error.includes('目标侧已有同名项且无法清除'));
  });

  const mixedDst = path.join(work, 'mixed-dst');
  const resMixed = await h.restoreLinksIntoTarget(src, mixedDst, [dirLink], undefined);
  assert.strictEqual(resMixed.created, 1, 'mixed created: ' + JSON.stringify(resMixed));
  assert.strictEqual(resMixed.failed.length, 0, 'mixed failed: ' + JSON.stringify(resMixed));
});

t('DAH11 linkTargetAbs、normalizeForComparePath 与 isInsideTree', async () => {
  const h = setup();
  const work = makeWork('paths');
  const src = path.join(work, 'src');
  const nested = path.join(src, 'a', 'b');
  fs.mkdirSync(nested, { recursive: true });
  const file = path.join(nested, 'f.txt');
  fs.writeFileSync(file, 'x');
  const ext = path.join(work, 'ext');
  fs.mkdirSync(ext);
  const link = path.join(src, 'ln');
  fs.symlinkSync(ext, link, 'junction');
  assert.strictEqual(path.resolve(h.linkTargetAbs(link)), path.resolve(ext));

  const origReadlink = fs.readlinkSync;
  await withFsPatch({ readlinkSync: (p) => (p === 'sub\\fake-link' ? '..\\target' : (p === 'abs-link' ? 'C:\\abs\\target' : origReadlink(p))) }, async () => {
    assert.strictEqual(h.linkTargetAbs('sub\\fake-link'), path.resolve(path.dirname('sub\\fake-link'), '..\\target'));
    assert.strictEqual(h.linkTargetAbs('abs-link'), path.resolve('C:\\abs\\target'));
  });

  assert.strictEqual(h.normalizeForComparePath(file), fs.realpathSync.native(file));
  const missingUnderDir = path.join(nested, 'missing.txt');
  assert.strictEqual(h.normalizeForComparePath(missingUnderDir), path.join(fs.realpathSync.native(nested), 'missing.txt'));
  const missingAll = path.join(work, 'no-such', 'x.txt');
  assert.strictEqual(h.normalizeForComparePath(missingAll), path.resolve(missingAll));
  assert.strictEqual(h.normalizeForComparePath('no-such-dir/no-such-file.txt'), path.resolve('no-such-dir/no-such-file.txt'));
  assert.strictEqual(h.normalizeForComparePath(file), h.normalizeForComparePath(file.toUpperCase()));

  assert.strictEqual(h.isInsideTree(src, src), true);
  assert.strictEqual(h.isInsideTree(file, src), true);
  assert.strictEqual(h.isInsideTree(path.join(src, '..backup', 'x'), src), true);
  assert.strictEqual(h.isInsideTree(work, src), false);
  assert.strictEqual(h.isInsideTree(path.join(work, 'src2', 'x'), src), false);
  assert.strictEqual(h.isInsideTree(ext, src), false);
});

t('DAH12 collectLockProbe、linkNature 与 linkNatures', async () => {
  let h = setup(2);
  const work = makeWork('locks');
  const dir = path.join(work, 'dir');
  fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a');
  fs.writeFileSync(path.join(dir, 'b.txt'), 'b');
  const probe = await h.collectLockProbe(dir);
  assert.strictEqual(probe.error, null);
  assert.deepStrictEqual(probe.files.map((p) => path.basename(p)).sort(), ['a.txt', 'b.txt']);
  const bad = await h.collectLockProbe(path.join(work, 'missing'));
  assert.ok(bad.error.startsWith('读取目录失败：'));
  assert.deepStrictEqual(bad.files, []);

  const limitDir = path.join(work, 'limit');
  fs.mkdirSync(limitDir);
  for (let i = 0; i < 65; i++) fs.writeFileSync(path.join(limitDir, 'f' + i + '.txt'), '');
  const capped = await h.collectLockProbe(limitDir);
  assert.strictEqual(capped.files.length, 64);

  const file = path.join(work, 'nature-file.txt');
  fs.writeFileSync(file, 'f');
  assert.strictEqual(h.linkNature(dir), 'dir');
  assert.strictEqual(h.linkNature(file), 'file');
  assert.strictEqual(h.linkNature(path.join(work, 'nope')), 'unknown');

  const extDir = path.join(work, 'ext');
  fs.mkdirSync(extDir);
  const link = path.join(work, 'ln');
  fs.symlinkSync(extDir, link, 'junction');
  const n0 = await h.linkNatures([file, dir]);
  assert.strictEqual(n0.error, null);
  assert.strictEqual(n0.natures.get(file.toLowerCase()), 'file');
  assert.strictEqual(n0.natures.get(dir.toLowerCase()), 'dir');
  assert.strictEqual(state.psCalls.length, 0);

  h = setup(2);
  const u1 = "C:\\O'Brien\\u1";
  const u2 = 'C:\\Unknown\\u2';
  const u3 = 'C:\\Unknown\\u3';
  const linkQueries = [];
  let call = 0;
  state.psImpl = async (cmd, timeout) => {
    linkQueries.push(cmd);
    call++;
    if (call === 2) throw new Error('linkn boom');
    assert.strictEqual(timeout, 15000);
    return {
      stdout: '\n' + u1.toUpperCase() + '\tdirectory, reparsepoint\n' +
        u2 + '\tArchive\n' +
        'singlecol\n' +
        'emptyattr\t\n',
    };
  };
  const n1 = await h.linkNatures([u1, u2, u3]);
  assert.strictEqual(linkQueries.length, 2);
  assert.ok(linkQueries[0].includes("O''Brien"));
  assert.strictEqual(n1.natures.get(u1.toLowerCase()), 'dir');
  assert.strictEqual(n1.natures.get(u2.toLowerCase()), 'file');
  assert.strictEqual(n1.natures.has(u3.toLowerCase()), false);
  assert.strictEqual(n1.natures.size, 2);
  assert.strictEqual(n1.error, '1 批链接性质查询失败：linkn boom');

  h = setup(1);
  state.shortErrImpl = (e) => 'E:' + e.message;
  state.psImpl = async () => { throw new Error('batch'); };
  const n2 = await h.linkNatures(['x', 'y']);
  assert.strictEqual(n2.error, '2 批链接性质查询失败：E:batch；E:batch');
  assert.strictEqual(n2.natures.size, 0);
});

t('DAH13 getFreeBytes 正常、异常与不可用分支', async () => {
  const h = setup();
  const work = makeWork('free');
  const origStatfs = fs.statfsSync;
  try {
    let seen = null;
    fs.statfsSync = (p) => { seen = p; return { bavail: 10, bsize: 4096 }; };
    assert.strictEqual(h.getFreeBytes(path.join(work, 'x')), 40960);
    assert.strictEqual(seen, path.parse(path.join(work, 'x')).root);
    fs.statfsSync = () => { throw new Error('statfs boom'); };
    assert.strictEqual(h.getFreeBytes(path.join(work, 'x')), null);
    fs.statfsSync = undefined;
    assert.strictEqual(h.getFreeBytes(path.join(work, 'x')), null);
  } finally {
    fs.statfsSync = origStatfs;
  }
});

t('DAH14 readAclFacts 成功与三类失败组合', async () => {
  const h = setup();
  const target = "C:\\Tmp\\O'Brien\\x";
  const calls = [];
  state.psImpl = async (cmd) => {
    calls.push(cmd);
    if (cmd.includes('WindowsIdentity')) return { stdout: 'DOMAIN\\Alice\n' };
    if (cmd.includes('Get-Acl')) return { stdout: 'domain\\alice\n' };
    if (cmd.startsWith('icacls')) return { stdout: target + ' DOMAIN\\Alice:(F)\n' };
    throw new Error('unexpected ' + cmd);
  };
  const ok = await h.readAclFacts(target);
  assert.strictEqual(ok.me, 'DOMAIN\\Alice');
  assert.strictEqual(ok.owner, 'domain\\alice');
  assert.strictEqual(ok.ownerIsMe, true);
  assert.strictEqual(ok.acl.hasFull, true);
  assert.ok(calls[1].includes("O''Brien"));
  assert.ok(calls[2].includes("O''Brien"));

  setup();
  state.psImpl = async (cmd) => {
    if (cmd.includes('WindowsIdentity')) throw new Error('id boom');
    if (cmd.includes('Get-Acl')) return { stdout: 'DOMAIN\\Bob' };
    return { stdout: target + ' DOMAIN\\Bob:(M)' };
  };
  const noMe = await h.readAclFacts(target);
  assert.strictEqual(noMe.me, null);
  assert.strictEqual(noMe.owner, 'DOMAIN\\Bob');
  assert.strictEqual(noMe.ownerIsMe, null);
  assert.strictEqual(noMe.acl.hasFull, false);

  setup();
  state.psImpl = async (cmd) => {
    if (cmd.includes('WindowsIdentity')) return { stdout: '' };
    if (cmd.includes('Get-Acl')) throw new Error('acl boom');
    return { stdout: '' };
  };
  const noOwner = await h.readAclFacts(target);
  assert.strictEqual(noOwner.me, null);
  assert.strictEqual(noOwner.owner, null);
  assert.strictEqual(noOwner.ownerIsMe, null);
  assert.strictEqual(noOwner.acl.hasFull, false);

  setup();
  state.psImpl = async (cmd) => {
    if (cmd.includes('WindowsIdentity')) return { stdout: 'DOMAIN\\Alice' };
    if (cmd.includes('Get-Acl')) return { stdout: '   \n' };
    return { stdout: target + ' DOMAIN\\Alice:(F)' };
  };
  const emptyOwner = await h.readAclFacts(target);
  assert.strictEqual(emptyOwner.me, 'DOMAIN\\Alice');
  assert.strictEqual(emptyOwner.owner, null);
  assert.strictEqual(emptyOwner.ownerIsMe, null);
  assert.strictEqual(emptyOwner.acl.hasFull, true);

  setup();
  state.psImpl = async (cmd) => {
    if (cmd.includes('WindowsIdentity')) return { stdout: 'DOMAIN\\Alice' };
    if (cmd.includes('Get-Acl')) return { stdout: 'DOMAIN\\Alice' };
    throw new Error('icacls boom');
  };
  const noAcl = await h.readAclFacts(target);
  assert.strictEqual(noAcl.me, 'DOMAIN\\Alice');
  assert.strictEqual(noAcl.owner, 'DOMAIN\\Alice');
  assert.strictEqual(noAcl.ownerIsMe, true);
  assert.strictEqual(noAcl.acl, null);
  assert.strictEqual(noAcl.aclRaw, null);
});

t('DAH15 restoreBak 四种结果', async () => {
  const h = setup();
  const work = makeWork('restore-bak');
  const bak = path.join(work, 'src.hehe-bak');
  const src = path.join(work, 'src');
  assert.deepStrictEqual(await h.restoreBak(bak, src), { ok: false, reason: '备份目录不存在' });
  fs.mkdirSync(bak);
  fs.mkdirSync(src);
  assert.deepStrictEqual(await h.restoreBak(bak, src), { ok: false, reason: '原路径已被占用，无法改名回去' });
  fs.rmdirSync(src);
  assert.deepStrictEqual(await h.restoreBak(bak, src), { ok: true });
  assert.strictEqual(fs.existsSync(src), true);
  assert.strictEqual(fs.existsSync(bak), false);

  fs.mkdirSync(bak);
  fs.rmdirSync(src);
  await withFsp({ rename: async () => { throw new Error('rename boom'); } }, async () => {
    assert.deepStrictEqual(await h.restoreBak(bak, src), { ok: false, reason: 'rename boom' });
  });
});

t('DAH16 verifyCopy 正常、跳过消失项、目录/文件缺失与哈希失败', async () => {
  const h = setup();
  const work = makeWork('verify');
  const src = path.join(work, 'src');
  const dst = path.join(work, 'dst');
  fs.mkdirSync(path.join(src, 'sub'), { recursive: true });
  fs.mkdirSync(path.join(dst, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(src, 'a.txt'), 'abc');
  fs.writeFileSync(path.join(dst, 'a.txt'), 'abc');
  fs.writeFileSync(path.join(src, 'sub', 'b.txt'), '12345');
  fs.writeFileSync(path.join(dst, 'sub', 'b.txt'), '12345');
  const ok = await h.verifyCopy(src, dst);
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(ok.files, 2);
  assert.strictEqual(ok.hashed, 2);
  assert.strictEqual(ok.bytes, 8);
  assert.strictEqual(ok.skippedFiles, 0);
  assert.strictEqual(ok.skippedDirs, 0);
  assert.strictEqual(ok.skippedDisappeared, 0);
  assert.deepStrictEqual(ok.skippedList, []);

  const srcOnlyDir = path.join(work, 'src-only-dir');
  fs.mkdirSync(path.join(srcOnlyDir, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(srcOnlyDir, 'sub', 'b.txt'), '12345');
  const missingDst = path.join(work, 'missing-dst');
  await assert.rejects(() => h.verifyCopy(srcOnlyDir, missingDst), /目标缺少目录：/);

  const dstNoFile = path.join(work, 'dst-nofile');
  fs.mkdirSync(path.join(dstNoFile, 'sub'), { recursive: true });
  await assert.rejects(() => h.verifyCopy(src, dstNoFile), /目标缺少文件：/);

  const dstSize = path.join(work, 'dst-size');
  fs.mkdirSync(path.join(dstSize, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(dstSize, 'a.txt'), 'abcd');
  fs.writeFileSync(path.join(dstSize, 'sub', 'b.txt'), '12345');
  await assert.rejects(() => h.verifyCopy(src, dstSize), /大小不一致：a\.txt/);

  await withFsp({ readdir: async (p, o) => { if (path.resolve(String(p)) === path.resolve(src)) throw Object.assign(new Error('gone root'), { code: 'ENOENT' }); return fsp.readdir(p, o); } }, async () => {
    const res = await h.verifyCopy(src, dst);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.files, 0);
    assert.strictEqual(res.skippedDirs, 1);
    assert.strictEqual(res.skippedDisappeared, 1);
    assert.deepStrictEqual(res.skippedList, ['']);
  });

  await withFsp({ readdir: async () => { throw Object.assign(new Error('read boom'), { code: 'EACCES' }); } }, async () => {
    await assert.rejects(() => h.verifyCopy(src, dst), /读取源目录失败：.*read boom/);
  });

  const dstMismatch = path.join(work, 'dst-mismatch');
  fs.mkdirSync(path.join(dstMismatch, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(dstMismatch, 'a.txt'), 'abd');
  fs.writeFileSync(path.join(dstMismatch, 'sub', 'b.txt'), '12345');
  await assert.rejects(() => h.verifyCopy(src, dstMismatch), /内容校验失败（哈希不一致）：a\.txt/);

  const origStat = fsp.stat;
  const srcA = path.join(src, 'a.txt');
  await withFsp({ stat: async (p, o) => { if (path.resolve(String(p)) === path.resolve(srcA)) throw Object.assign(new Error('gone'), { code: 'ENOENT' }); return origStat(p, o); } }, async () => {
    const res = await h.verifyCopy(src, dst);
    assert.strictEqual(res.files, 1);
    assert.strictEqual(res.hashed, 1);
    assert.strictEqual(res.skippedFiles, 1);
    assert.ok(res.skippedList.includes('a.txt'));
  });
  await withFsp({ stat: async (p, o) => { if (path.resolve(String(p)) === path.resolve(srcA)) throw new Error('stat gone'); return origStat(p, o); } }, async () => {
    const dstNoA = path.join(work, 'dst-no-a');
    fs.mkdirSync(path.join(dstNoA, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(dstNoA, 'sub', 'b.txt'), '12345');
    await assert.rejects(() => h.verifyCopy(src, dstNoA), /读取源文件失败：.*a\.txt/);
  });

  const origCreateReadStream = fs.createReadStream;
  function fakeErrorStream(err) {
    const ee = new EventEmitter();
    process.nextTick(() => ee.emit('error', err));
    return ee;
  }
  await withFsPatch({ createReadStream: (p) => (path.resolve(String(p)) === path.resolve(srcA) ? fakeErrorStream(Object.assign(new Error('hash gone'), { code: 'ENOENT' })) : origCreateReadStream(p)) }, async () => {
    const res = await h.verifyCopy(src, dst);
    assert.strictEqual(res.files, 2);
    assert.strictEqual(res.hashed, 1);
    assert.strictEqual(res.skippedFiles, 1);
  });
  await withFsPatch({ createReadStream: (p) => (path.resolve(String(p)) === path.resolve(srcA) ? fakeErrorStream(Object.assign(new Error('hash denied'), { code: 'EACCES' })) : origCreateReadStream(p)) }, async () => {
    await assert.rejects(() => h.verifyCopy(src, dst), /hash denied/);
  });

  const dstBadDir = path.join(work, 'dst-bad-dir');
  fs.mkdirSync(dstBadDir);
  fs.writeFileSync(path.join(dstBadDir, 'sub'), 'not a dir');
  await assert.rejects(() => h.verifyCopy(srcOnlyDir, dstBadDir), /目标缺少目录：.*sub/);

  await withFsp({
    readdir: async () => [{ name: 'linklike', isSymbolicLink: () => true, isDirectory: () => true, isFile: () => false }],
  }, async () => {
    const res = await h.verifyCopy(srcOnlyDir, path.join(work, 'dst-linklike'));
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.files, 0);
  });

  const srcWeird = path.join(work, 'src-weird');
  const dstWeird = path.join(work, 'dst-weird');
  fs.mkdirSync(srcWeird);
  fs.mkdirSync(dstWeird);
  await withFsp({
    readdir: async () => [{ name: 'pipe', isSymbolicLink: () => false, isDirectory: () => false, isFile: () => false }],
  }, async () => {
    const res = await h.verifyCopy(srcWeird, dstWeird);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.files, 0);
    assert.strictEqual(res.skippedDisappeared, 0);
  });
});

t('DAH17 hashFile 与 readHeadBytes', async () => {
  const h = setup();
  const work = makeWork('hash');
  const f1 = path.join(work, 'a.txt');
  const f2 = path.join(work, 'b.txt');
  const f3 = path.join(work, 'c.txt');
  fs.writeFileSync(f1, 'same');
  fs.writeFileSync(f2, 'same');
  fs.writeFileSync(f3, 'diff');
  const a = await h.hashFile(f1);
  assert.strictEqual(a, parseInt(require('crypto').createHash('sha256').update('same').digest('hex').slice(0, 8), 16));
  assert.strictEqual(typeof a, 'number');
  assert.strictEqual(a, await h.hashFile(f2));
  assert.notStrictEqual(a, await h.hashFile(f3));
  await assert.rejects(() => h.hashFile(path.join(work, 'missing.txt')), /ENOENT/);
  assert.strictEqual(await h.readHeadBytes(f1, 4096), 4);
  assert.strictEqual(await h.readHeadBytes(f1, 2), 2);
  await assert.rejects(() => h.readHeadBytes(path.join(work, 'missing.txt'), 10), /ENOENT/);
});

t('DAH18 verifyInnerLinksReadable 空、成功、缺失与链接目标展示', async () => {
  const h = setup();
  const work = makeWork('inner-links');
  const src = path.join(work, 'src');
  const dst = path.join(work, 'dst');
  fs.mkdirSync(path.join(src, 'sub'), { recursive: true });
  fs.mkdirSync(path.join(dst, 'sub'), { recursive: true });
  const srcLink = path.join(src, 'sub', 'l.txt');
  const dstLink = path.join(dst, 'sub', 'l.txt');
  fs.writeFileSync(srcLink, 'x');
  fs.writeFileSync(dstLink, 'x');
  assert.deepStrictEqual(await h.verifyInnerLinksReadable(dst, src, null), { ok: true, reason: '', sampled: 0, checked: 0 });
  assert.deepStrictEqual(await h.verifyInnerLinksReadable(dst, src, []), { ok: true, reason: '', sampled: 0, checked: 0 });
  const ok = await h.verifyInnerLinksReadable(dst, src, [srcLink]);
  assert.deepStrictEqual(ok, { ok: true, reason: '', sampled: 1, checked: 1 });

  const missingDst = path.join(work, 'dst-missing');
  const miss = await h.verifyInnerLinksReadable(missingDst, src, [srcLink]);
  assert.strictEqual(miss.ok, false);
  assert.strictEqual(miss.sampled, 0);
  assert.strictEqual(miss.checked, 1);
  assert.ok(miss.reason.includes('未知目标'));

  const dstJ = path.join(work, 'dst-j');
  fs.mkdirSync(path.join(dstJ, 'sub'), { recursive: true });
  const ext = path.join(work, 'ext');
  fs.mkdirSync(ext);
  const j = path.join(dstJ, 'sub', 'l.txt');
  fs.symlinkSync(ext, j, 'junction');
  const rawTarget = fs.readlinkSync(j);
  const origStatSync = fs.statSync;
  await withFsPatch({ statSync: (p, o) => { if (path.resolve(String(p)) === path.resolve(j)) throw new Error('cannot stat'); return origStatSync(p, o); } }, async () => {
    const bad = await h.verifyInnerLinksReadable(dstJ, src, [srcLink]);
    assert.strictEqual(bad.ok, false);
    assert.ok(bad.reason.includes('它指向 ' + rawTarget));
    assert.strictEqual(bad.checked, 1);
  });
});

t('DAH19 verifyLinkReadable 各类失败与成功抽样', async () => {
  const h = setup();
  const work = makeWork('verify-link');
  const regFile = path.join(work, 'plain.txt');
  fs.writeFileSync(regFile, 'plain');
  assert.deepStrictEqual(await h.verifyLinkReadable(path.join(work, 'missing'), regFile), { ok: false, reason: '原路径不是链接' });
  assert.deepStrictEqual(await h.verifyLinkReadable(regFile, regFile), { ok: false, reason: '原路径不是链接' });

  const targetDir = path.join(work, 'target');
  fs.mkdirSync(path.join(targetDir, 'subdir'), { recursive: true });
  for (let i = 0; i < 4; i++) fs.writeFileSync(path.join(targetDir, 'f' + i + '.txt'), 'data' + i);
  const link = path.join(work, 'link');
  fs.symlinkSync(targetDir, link, 'junction');
  const ok = await h.verifyLinkReadable(link, targetDir);
  assert.deepStrictEqual(ok, { ok: true, sampled: 3 });
  const okUpper = await h.verifyLinkReadable(link, targetDir.toUpperCase());
  assert.strictEqual(okUpper.ok, true);
  const wrong = await h.verifyLinkReadable(link, path.join(work, 'other'));
  assert.strictEqual(wrong.ok, false);
  assert.ok(wrong.reason.startsWith('链接指向了非预期位置：'));

  const emptyTarget = path.join(work, 'empty-target');
  fs.mkdirSync(emptyTarget);
  const emptyLink = path.join(work, 'empty-link');
  fs.symlinkSync(emptyTarget, emptyLink, 'junction');
  assert.deepStrictEqual(await h.verifyLinkReadable(emptyLink, emptyTarget), { ok: true, sampled: 0 });

  const oneTarget = path.join(work, 'one-target');
  fs.mkdirSync(path.join(oneTarget, 'nested'), { recursive: true });
  fs.writeFileSync(path.join(oneTarget, 'only.txt'), 'only');
  const oneLink = path.join(work, 'one-link');
  fs.symlinkSync(oneTarget, oneLink, 'junction');
  assert.deepStrictEqual(await h.verifyLinkReadable(oneLink, oneTarget), { ok: true, sampled: 1 });

  await withNativeRealpath(async () => {
    const res = await h.verifyLinkReadable(link, targetDir);
    assert.strictEqual(res.ok, false);
    assert.ok(res.reason.startsWith('链接无法解析：resolve boom'));
  }, () => { throw new Error('resolve boom'); });

  const origReaddir = fsp.readdir;
  await withFsp({ readdir: async (p, o) => { if (String(p) === link) throw new Error('readdir boom'); return origReaddir(p, o); } }, async () => {
    const res = await h.verifyLinkReadable(link, targetDir);
    assert.deepStrictEqual(res, { ok: false, reason: '通过链接列目录失败：readdir boom' });
  });

  const origOpen = fsp.open;
  await withFsp({ open: async (p, flags) => {
    if (String(p).includes(path.join(link, 'f'))) throw new Error('open boom');
    return origOpen(p, flags);
  } }, async () => {
    const res = await h.verifyLinkReadable(link, targetDir);
    assert.strictEqual(res.ok, false);
    assert.ok(res.reason.startsWith('通过链接读取文件失败：'));
  });
});

t('DAH20 readLinkTargets 与 queryLinkTypes', async () => {
  let h = setup(2);
  const work = makeWork('link-types');
  const ext = path.join(work, 'ext');
  fs.mkdirSync(ext);
  const link = path.join(work, 'j');
  fs.symlinkSync(ext, link, 'junction');
  const missing = path.join(work, 'missing');
  const targets = h.readLinkTargets([link, missing]);
  assert.ok(String(targets.get(link.toLowerCase())).includes(path.basename(ext)));
  assert.strictEqual(targets.get(missing.toLowerCase()), null);

  const p1 = 'C:\\Links\\L1';
  const p2 = 'C:\\Links\\L2';
  const p3 = "C:\\O'Brien\\L3";
  const targetByName = new Map([[p2.toLowerCase(), 'KEEP']]);
  const queries = [];
  let call = 0;
  state.psImpl = async (cmd, timeout) => {
    queries.push(cmd);
    call++;
    if (call === 2) throw new Error('chunk boom');
    assert.strictEqual(timeout, 15000);
    return {
      stdout: '\n' +
        p1 + '\tJunction\tC:\\Target1\tWithTab\n' +
        p2 + '\tSymbolicLink\tC:\\Target2\n' +
        'C:\\Links\\L0\t\tC:\\T0\n' +
        'singlecol\n' +
        p1 + '\tJunction\n',
    };
  };
  const res = await h.queryLinkTypes([p1, p2, p3], targetByName);
  assert.strictEqual(res.typeByName.get(p1.toLowerCase()), 'Junction');
  assert.strictEqual(res.typeByName.get(p2.toLowerCase()), 'SymbolicLink');
  assert.strictEqual(res.typeByName.get('C:\\Links\\L0'.toLowerCase()), '');
  assert.strictEqual(targetByName.get(p1.toLowerCase()), 'C:\\Target1\tWithTab');
  assert.strictEqual(targetByName.get(p2.toLowerCase()), 'KEEP');
  assert.strictEqual(targetByName.get('C:\\Links\\L0'.toLowerCase()), 'C:\\T0');
  assert.strictEqual(res.typeQueryError, 'chunk boom');
  assert.ok(queries[0].includes("O''Brien") === false);
  assert.ok(queries[1].includes("O''Brien"));
  assert.strictEqual(res.typeByName.has(p3.toLowerCase()), false);

  h = setup(1);
  state.psImpl = async () => { throw new Error('one'); };
  const allFail = await h.queryLinkTypes(['a', 'b'], new Map());
  assert.strictEqual(allFail.typeQueryError, 'one；one');

  const outer = await h.queryLinkTypes(null, new Map());
  assert.ok(outer.typeQueryError.length > 0);
  assert.strictEqual(outer.typeByName.size, 0);
});

t('DAH21 buildLinkGroups、protectedRepairMessage、repairGained 与 buildRepairResult', async () => {
  const h = setup();
  const items = [
    { kind: 'ok', id: 1 }, { kind: 'dead', id: 2 }, { kind: 'loop', id: 3 },
    { kind: 'system', id: 4 }, { kind: 'crossvol', id: 5 }, { kind: 'opaque', id: 6 },
    { kind: 'weird', id: 7 },
  ];
  const groups = h.buildLinkGroups(items);
  assert.strictEqual(groups.ok.length, 2);
  assert.strictEqual(groups.dead.length, 1);
  assert.strictEqual(groups.ok[1].id, 7);
  assert.strictEqual(groups.crossvol.length, 1);

  assert.strictEqual(h.protectedRepairMessage({ protected: false }), null);
  assert.strictEqual(h.protectedRepairMessage({ protected: true, reason: '系统目录', kind: 'SYSTEM' }).includes('即便有管理员权限也不该'), true);
  assert.strictEqual(h.protectedRepairMessage({ protected: true, reason: '用户主目录', kind: 'OWN_HOME' }).includes('请直接选中那个文件'), true);
  assert.strictEqual(h.protectedRepairMessage({ protected: true, reason: '他人主目录', kind: 'OTHER_HOME' }).includes('请用那个账号登录后操作'), true);
  assert.strictEqual(h.protectedRepairMessage({ protected: true, reason: '其他', kind: 'OTHER' }), '拒绝：其他。');

  assert.strictEqual(h.repairGained(null), false);
  assert.strictEqual(h.repairGained({ ownerIsMe: false, acl: { hasFull: true } }), false);
  assert.strictEqual(h.repairGained({ ownerIsMe: true, acl: null }), false);
  assert.strictEqual(h.repairGained({ ownerIsMe: true, acl: { hasFull: false } }), false);
  assert.strictEqual(h.repairGained({ ownerIsMe: true, acl: { hasFull: true } }), true);

  const steps = [{ tool: 'takeown', ok: true }];
  const r1 = h.buildRepairResult({ owner: 'Alice', ownerIsMe: true, acl: { hasFull: true } }, 'DOMAIN\\Alice', true, steps);
  assert.deepStrictEqual(r1, {
    ok: true, steps, user: 'DOMAIN\\Alice', recursive: true, gained: true,
    owner: 'Alice', ownerIsMe: true,
    advice: '已取得所有权并授予完全控制。现在可以重新尝试删除或修改这个路径。',
  });
  const r2 = h.buildRepairResult({ owner: 'Alice', ownerIsMe: false, acl: { hasFull: false } }, 'DOMAIN\\Alice', false, []);
  assert.strictEqual(r2.gained, false);
  assert.ok(r2.advice.startsWith('命令已执行完毕，但复核时没有读到完全控制权限'));
  const r3 = h.buildRepairResult(null, 'me', false, []);
  assert.strictEqual(r3.gained, false);
  assert.strictEqual(r3.owner, null);
  assert.strictEqual(r3.ownerIsMe, null);
});

t('DAH22 runRepairPlan 成功、非零退出、命令缺失与异常', async () => {
  const h = setup();
  assert.deepStrictEqual(await h.runRepairPlan([], 'me'), { log: [], failure: null });

  const steps = [
    { tool: 'takeown', args: ['/F', 'x'] },
    { tool: 'icacls', args: ['x', '/grant', 'me:F'] },
  ];
  state.runImpl = async (tool) => {
    if (tool === 'takeown') return { code: 0, stdout: 'ok-out', stderr: ' err\n' };
    return { code: 0, stdout: 'START' + 'a'.repeat(400), stderr: '' };
  };
  const r1 = await h.runRepairPlan(steps, 'me');
  assert.strictEqual(r1.failure, null);
  assert.strictEqual(r1.log.length, 2);
  assert.deepStrictEqual(r1.log[0], { tool: 'takeown', ok: true, text: 'ok-out err' });
  assert.strictEqual(r1.log[1].text, 'a'.repeat(300));
  assert.deepStrictEqual(state.runCalls[0], ['takeown', ['/F', 'x'], { timeout: 60000, allowNonZero: true }]);

  setup();
  state.runImpl = async (tool) => {
    if (tool === 'takeown') return { code: 0, stdout: 'fine', stderr: '' };
    return { code: 2, stdout: 'line1\nline2\n', stderr: 'last reason' };
  };
  const r2 = await h.runRepairPlan(steps, 'me');
  assert.strictEqual(r2.failure.ok, false);
  assert.strictEqual(r2.failure.user, 'me');
  assert.strictEqual(r2.log[1].ok, false);
  assert.strictEqual(r2.log[1].text, 'line1\nline2\nlast reason');
  assert.strictEqual(r2.failure.steps, r2.log);
  assert.strictEqual(r2.failure.advice, '修复中止。icacls 执行失败：last reason');

  setup();
  state.runImpl = async () => ({ code: 5, stdout: '', stderr: '' });
  const r3 = await h.runRepairPlan(steps, 'me');
  assert.strictEqual(r3.failure.advice, '修复中止。takeown 执行失败：退出码 5');

  setup();
  state.runImpl = async () => { throw Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }); };
  const r4 = await h.runRepairPlan(steps, 'me');
  assert.strictEqual(r4.failure.advice, '修复中止。系统里找不到 takeown 命令。');

  setup();
  state.runImpl = async () => { throw new Error('cmd boom'); };
  const r5 = await h.runRepairPlan(steps, 'me');
  assert.strictEqual(r5.failure.advice, '修复中止。cmd boom');
});

t('DAH23 collectLinks 包装与临时目录清理', async () => {
  const h = setup();
  const work = makeWork('collect');
  const sub = path.join(work, 'sub');
  fs.mkdirSync(sub);
  fs.writeFileSync(path.join(work, 'a.txt'), '123');
  fs.writeFileSync(path.join(sub, 'b.txt'), '45');
  const res = await h.collectLinks(work, { wantSize: true });
  assert.strictEqual(res.links.length, 0);
  assert.strictEqual(res.files, 2);
  assert.strictEqual(res.bytes, 5);
  assert.strictEqual(res.dirs, 2);
  const missing = await h.collectLinks(path.join(work, 'missing'));
  assert.strictEqual(missing.scanned, 0);
  assert.deepStrictEqual(missing.links, []);
});

t('DAH24 清理临时目录', async () => {
  fs.rmSync(base, { recursive: true, force: true });
  assert.strictEqual(fs.existsSync(base), false);
});

done();