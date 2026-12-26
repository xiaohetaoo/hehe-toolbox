'use strict';
/* 目录搬家 / 权限 / 链接 IPC 域行为测试（ipc/dir-acl-links.js）：
 * 通过 require.cache 注入假助手与假规则库、真实临时目录与假进程/假 PowerShell，
 * 覆盖 WHO_LOCKS、WHO_LOCKS_DIR、UNLOCK、LINK_SCAN、LINK_REMOVE、DIR_MOVE、
 * ACL_DIAGNOSE、ACL_REPAIR 及搬家事务的各个失败回滚分支。 */
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { createSuite, assert } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const CH = require('../lib/channels').CHANNELS;
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-dir-acl-test-'));

const origFsp = {
  mkdir: fsp.mkdir, rename: fsp.rename, rm: fsp.rm, readdir: fsp.readdir,
  stat: fsp.stat, symlink: fsp.symlink, writeFile: fsp.writeFile, copyFile: fsp.copyFile,
};
const origReadlinkSync = fs.readlinkSync;
const stubPaths = {
  helper: require.resolve('../ipc/dir-acl-links-helpers'),
  flow: require.resolve('../lib/flow-state'),
  links: require.resolve('../lib/links'),
  dirMove: require.resolve('../lib/dir-move'),
  aclRepair: require.resolve('../lib/acl-repair'),
  pathGuard: require.resolve('../lib/path-guard'),
  tempNames: require.resolve('../lib/temp-names'),
  target: require.resolve('../ipc/dir-acl-links'),
};
const savedCache = new Map();
let state;
let handlers;
let api;

function setStub(p, exports) {
  if (!savedCache.has(p)) savedCache.set(p, require.cache[p]);
  require.cache[p] = { id: p, filename: p, loaded: true, exports };
}

function makeState() {
  return {
    jobSeq: 0,
    psCalls: [],
    psImpl: async () => ({ stdout: '0' }),
    runCmdCalls: [],
    runCmdImpl: async () => ({ stdout: '', code: 0 }),
    pathExistsImpl: async (p) => fs.existsSync(p),
    shortErr: (e) => String((e && e.message) || e),
    sendEvents: [],
    sendThrow: false,
    killCalls: [],
    killImpl: async () => { },
    flowCalls: [],
    flowDispatched: [],
    flowGate: null,
    h: {
      collectLinks: async () => ({ links: [], scanned: 0, truncated: false, bytes: 0 }),
      rmQueryLockers: async () => ({ paths: [], missing: [], lockers: [] }),
      copyTreeExcludingLinks: async () => ({ files: 0, dirs: 0, links: [], skippedFiles: 0, skippedDirs: 0, skippedDisappeared: 0, disappeared: [] }),
      restoreLinksIntoTarget: async () => ({ failed: [], srcReadableLinks: [], fileLinks: 0, innerRewritten: 0 }),
      linkTargetAbs: () => '',
      isInsideTree: () => false,
      collectLockProbe: async () => ({ files: [], error: null }),
      linkNatures: async () => ({ natures: new Map(), error: null }),
      getFreeBytes: () => ({ free: 1000 }),
      verifyCopy: async () => ({ ok: true, files: 0, hashed: 0, bytes: 0, skippedFiles: 0, skippedDirs: 0, skippedList: [] }),
      verifyInnerLinksReadable: async () => ({ ok: true, sampled: 1 }),
      verifyLinkReadable: async () => ({ ok: true, sampled: 1 }),
      readLinkTargets: () => new Map(),
      queryLinkTypes: async () => ({ typeByName: new Map(), typeQueryError: null }),
      buildLinkGroups: () => ({}),
      readAclFacts: async () => ({ owner: 'DOM\\me', me: 'DOM\\me', ownerIsMe: true, acl: { entries: [], hasFull: true, hasDeny: false } }),
      restoreBak: async () => ({ ok: true }),
      protectedRepairMessage: () => '',
      buildRepairResult: (after, me, recursive, log) => ({ ok: true, after, me, recursive, log }),
      runRepairPlan: async () => ({ failure: null, log: ['done'] }),
    },
    links: {
      linkStat: () => ({ isLink: false }),
      dirSize: async () => ({ bytes: 10, truncated: false }),
      isVolumeRootOnly: () => false,
      removeLinkOnly: async () => ({ target: '', method: 'rmdir' }),
      classifyLink: () => ({ kind: 'ok', reason: '', target: '' }),
    },
    linkKinds: { ok: { label: '正常链接' }, dead: { label: '僵尸链接' }, empty: { label: '空分组' } },
    dirMove: {
      validateMove: () => ({ ok: true, code: null, reason: '', advice: '', freeBytesUnknown: false, needBytesUnknown: false }),
      movePlan: (src, dst) => ({ src, dst, steps: ['copy', 'verify', 'rename', 'link'] }),
    },
    aclRepair: {
      diagnose: () => ({ ok: true, codes: [], messages: [], needAdmin: false, risk: '', repairPossible: true }),
      buildRepairCommands: () => ({ steps: [{ tool: 'takeown' }, { tool: 'icacls' }], note: 'n' }),
    },
    pg: {
      isDriveRelativePath: () => false,
      isProtectedForModify: () => ({ protected: false, reason: '', kind: '' }),
    },
    tempNames: { dirmoveBak: (src) => src + '.hehe-bak' },
  };
}

function resetState() {
  state = makeState();
}

function buildStubs() {
  const helperNames = [
    'collectLinks', 'rmQueryLockers', 'copyTreeExcludingLinks', 'restoreLinksIntoTarget',
    'linkTargetAbs', 'isInsideTree', 'collectLockProbe', 'linkNatures', 'getFreeBytes',
    'verifyCopy', 'verifyInnerLinksReadable', 'verifyLinkReadable', 'readLinkTargets',
    'queryLinkTypes', 'buildLinkGroups', 'readAclFacts', 'restoreBak', 'protectedRepairMessage',
    'buildRepairResult', 'runRepairPlan',
  ];
  const helperApi = {};
  for (const k of helperNames) helperApi[k] = (...a) => state.h[k](...a);
  setStub(stubPaths.helper, { createDirAclHelpers: () => helperApi });
  setStub(stubPaths.flow, {
    withFlow: async (name, fn) => {
      state.flowCalls.push(name);
      if (state.flowGate) {
        const gate = state.flowGate;
        state.flowGate = null;
        gate.entered();
        await gate.wait();
      }
      const flow = { dispatch: (s) => state.flowDispatched.push(s) };
      return fn(flow);
    },
  });
  setStub(stubPaths.links, {
    linkStat: (p) => state.links.linkStat(p),
    dirSize: (p) => state.links.dirSize(p),
    isVolumeRootOnly: (p) => state.links.isVolumeRootOnly(p),
    removeLinkOnly: (p, o) => state.links.removeLinkOnly(p, o),
    classifyLink: (p, info) => state.links.classifyLink(p, info),
    get LINK_KINDS() { return state.linkKinds; },
  });
  setStub(stubPaths.dirMove, {
    validateMove: (p) => state.dirMove.validateMove(p),
    movePlan: (s, d) => state.dirMove.movePlan(s, d),
  });
  setStub(stubPaths.aclRepair, {
    diagnose: (p) => state.aclRepair.diagnose(p),
    buildRepairCommands: (p) => state.aclRepair.buildRepairCommands(p),
  });
  setStub(stubPaths.pathGuard, {
    isDriveRelativePath: (p) => state.pg.isDriveRelativePath(p),
    isProtectedForModify: (p) => state.pg.isProtectedForModify(p),
  });
  setStub(stubPaths.tempNames, { dirmoveBak: (src) => state.tempNames.dirmoveBak(src) });
  delete require.cache[stubPaths.target];
}

function setup(opts = {}) {
  resetState();
  handlers = new Map();
  const ctx = { nextJobSeq: () => { state.jobSeq += 1; return state.jobSeq; } };
  const deps = {
    handle: (ch, fn) => handlers.set(ch, fn),
    ps: (script, timeout) => { state.psCalls.push({ script, timeout }); return state.psImpl(script, timeout); },
    runCmd: (...a) => { state.runCmdCalls.push(a); return state.runCmdImpl(...a); },
    pathExists: (p) => state.pathExistsImpl(p),
    shortErr: (e) => state.shortErr(e),
    PS_PATH_BATCH: 100,
    send: (ch, data) => {
      if (state.sendThrow) throw new Error('send fail');
      state.sendEvents.push({ ch, data });
    },
    killProc: (pid) => { state.killCalls.push(pid); return state.killImpl(pid); },
  };
  if (opts.noKill) delete deps.killProc;
  const register = require('../ipc/dir-acl-links');
  api = register(ctx, deps);
}

const call = (ch, ...args) => handlers.get(ch)({}, ...args);
const stages = () => state.sendEvents.map((e) => JSON.parse(e.data.data));

function withFsp(patch, fn) {
  const keys = Object.keys(patch);
  const originals = {};
  for (const k of keys) { originals[k] = fsp[k]; fsp[k] = patch[k]; }
  return Promise.resolve().then(fn).finally(() => { for (const k of keys) fsp[k] = originals[k]; });
}

function withReadlinkSync(impl, fn) {
  fs.readlinkSync = impl;
  return Promise.resolve().then(fn).finally(() => { fs.readlinkSync = origReadlinkSync; });
}

function withFastTimers(fn) {
  const orig = global.setTimeout;
  global.setTimeout = (cb) => { cb(); return 0; };
  return Promise.resolve().then(fn).finally(() => { global.setTimeout = orig; });
}


function makeWork(name) {
  return fs.mkdtempSync(path.join(base, name + '-'));
}

function adminPs(adminOut, userOut, parentImpl) {
  return async (script) => {
    if (script.includes('IsInRole')) return { stdout: adminOut };
    if (script.includes('WindowsIdentity]::GetCurrent().Name')) return { stdout: userOut };
    if (script.includes('ParentProcessId') && parentImpl) return parentImpl(script);
    return { stdout: '' };
  };
}

function defaultCopyStub(log) {
  return async (srcAbs, dstAbs, linksList) => {
    log.push({ srcAbs, dstAbs, linksList });
    await origFsp.mkdir(dstAbs, { recursive: true });
    await origFsp.writeFile(path.join(dstAbs, 'copied.txt'), 'ok');
    return { files: 1, dirs: 0, links: [], skippedFiles: 0, skippedDirs: 0, skippedDisappeared: 0, disappeared: [] };
  };
}

function hookMoveHappy(work, srcAbs) {
  srcAbs = srcAbs || path.resolve(path.join(work, 'src'));
  const dstAbs = path.resolve(path.join(work, 'dst'));
  const bakPath = srcAbs + '.hehe-bak';
  state.h.collectLinks = async () => ({ links: [], scanned: 1, truncated: false });
  state.h.copyTreeExcludingLinks = defaultCopyStub([]);
  state.h.verifyCopy = async () => ({ ok: true, files: 1, hashed: 1, bytes: 2, skippedFiles: 0, skippedDirs: 0, skippedList: [] });
  state.h.verifyLinkReadable = async () => ({ ok: true, sampled: 1 });
  state.h.verifyInnerLinksReadable = async () => ({ ok: true, sampled: 1 });
  state.h.restoreBak = async (bak, src) => { state.restoreBakArgs = [bak, src]; return { ok: true }; };
  return { srcAbs, dstAbs, bakPath };
}

buildStubs();
setup();

t('DACL1 注册通道与 requireMovePaths 校验', async () => {
  setup();
  const expected = [
    CH.DIR_MOVE.PRECHECK, CH.DIR_MOVE.MOVE,
    CH.ACL_LINKS.WHO_LOCKS, CH.ACL_LINKS.WHO_LOCKS_DIR, CH.ACL_LINKS.UNLOCK,
    CH.ACL_LINKS.LINK_SCAN, CH.ACL_LINKS.LINK_REMOVE,
    CH.ACL_LINKS.ACL_DIAGNOSE, CH.ACL_LINKS.ACL_REPAIR,
  ];
  for (const ch of expected) assert.ok(handlers.has(ch), '缺少通道 ' + ch);
  assert.strictEqual(typeof api.isRunningAsAdmin, 'function');
  await assert.rejects(() => call(CH.DIR_MOVE.PRECHECK, {}), /源目录和目标目录都必须是非空路径/);
  await assert.rejects(() => call(CH.DIR_MOVE.PRECHECK, { src: 123, dst: 'x' }), /源目录和目标目录都必须是非空路径/);
  await assert.rejects(() => call(CH.DIR_MOVE.PRECHECK, { src: '   ', dst: 'x' }), /源目录和目标目录都必须是非空路径/);
  await assert.rejects(() => call(CH.DIR_MOVE.MOVE, null), /源目录和目标目录都必须是非空路径/);
  state.pg.isDriveRelativePath = (p) => p === 'D:foo' || p === 'D:bar';
  await assert.rejects(() => call(CH.DIR_MOVE.PRECHECK, { src: 'D:foo', dst: 'E:\\ok' }), /盘符相对路径有歧义/);
  await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src: 'C:\\ok', dst: 'D:bar' }), /盘符相对路径有歧义/);
});

t('DACL2 PRECHECK 正常目录汇总、链接统计、保护字段与锁探测', async () => {
  setup();
  const work = makeWork('precheck-ok');
  const src = path.join(work, 'src');
  const dst = path.join(work, 'dst');
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, 'a.txt'), 'x');
  const bakSentinel = path.join(work, 'bak-sentinel');
  fs.writeFileSync(bakSentinel, 'b');
  state.tempNames.dirmoveBak = () => bakSentinel;
  const srcAbs = path.resolve(src);
  const dstAbs = path.resolve(dst);
  const innerLink = path.join(srcAbs, 'inner.lnk');
  const outerLink = path.join(srcAbs, 'outer.lnk');
  const throwLink = path.join(srcAbs, 'throw.lnk');
  let collectArgs;
  state.h.collectLinks = async (root, opts) => {
    collectArgs = { root, opts };
    return { links: [innerLink, outerLink, throwLink], scanned: 3, truncated: false, bytes: 123 };
  };
  state.h.linkTargetAbs = (l) => {
    if (l === throwLink) throw new Error('bad link');
    if (l === innerLink) return path.join(srcAbs, 'inside.txt');
    return 'Z:\\outside\\x';
  };
  state.h.isInsideTree = (child, parent) => child.startsWith(parent + path.sep);
  state.h.collectLockProbe = async (p) => {
    state.probeArg = p;
    return { files: ['f1'], error: null };
  };
  state.h.rmQueryLockers = async (files) => {
    state.rmArg = files;
    return { lockers: [{ pid: 10, name: 'A.exe' }, { pid: 0, procName: 'Svc' }, { pid: 3 }] };
  };
  state.h.linkNatures = async (list) => {
    state.natureArg = list;
    return { natures: new Map([['a', 'file'], ['b', 'dir'], ['c', 'file']]), error: 'nature-warn' };
  };
  state.h.getFreeBytes = () => ({ free: 999, unknown: false });
  state.pg.isProtectedForModify = (p) => {
    if (path.resolve(p) === srcAbs) return { protected: true, reason: 'sys-dir', kind: 'critical' };
    if (path.resolve(p) === dstAbs) return { protected: true, reason: 'dst-dir', kind: 'system' };
    return { protected: false, reason: '', kind: '' };
  };
  let validateArgs;
  state.dirMove.validateMove = (p) => {
    validateArgs = p;
    return { ok: true, code: null, reason: '', advice: '' };
  };
  state.dirMove.movePlan = (s, d) => ({ src: s, dst: d, plan: 'mv' });
  const res = await call(CH.DIR_MOVE.PRECHECK, { src, dst });
  assert.deepStrictEqual(collectArgs, { root: srcAbs, opts: { wantSize: true } });
  assert.strictEqual(state.probeArg, srcAbs);
  assert.deepStrictEqual(state.rmArg, ['f1']);
  assert.deepStrictEqual(state.natureArg, [innerLink, outerLink, throwLink]);
  assert.strictEqual(validateArgs.src, srcAbs);
  assert.strictEqual(validateArgs.dst, dstAbs);
  assert.strictEqual(validateArgs.srcExists, true);
  assert.strictEqual(validateArgs.srcIsDir, true);
  assert.strictEqual(validateArgs.srcIsLink, false);
  assert.strictEqual(validateArgs.srcIsRoot, false);
  assert.strictEqual(validateArgs.srcIsCritical, true);
  assert.strictEqual(validateArgs.srcProtectedReason, 'sys-dir');
  assert.strictEqual(validateArgs.srcProtectedKind, 'critical');
  assert.strictEqual(validateArgs.dstExists, false);
  assert.strictEqual(validateArgs.needBytes, 123);
  assert.deepStrictEqual(validateArgs.freeBytes, { free: 999, unknown: false });
  assert.deepStrictEqual(validateArgs.lockedPaths, ['10:A.exe', '0:Svc', '3:']);
  assert.strictEqual(validateArgs.allowSameVolume, false);
  assert.strictEqual(validateArgs.bakExists, true);
  assert.strictEqual(validateArgs.bakPath, bakSentinel);
  assert.strictEqual(validateArgs.dstProtected, true);
  assert.strictEqual(validateArgs.dstProtectedReason, 'dst-dir');
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.src, srcAbs);
  assert.strictEqual(res.dst, dstAbs);
  assert.strictEqual(res.srcExists, true);
  assert.strictEqual(res.srcIsDir, true);
  assert.strictEqual(res.srcIsLink, false);
  assert.strictEqual(res.srcIsRoot, false);
  assert.strictEqual(res.srcIsCritical, true);
  assert.strictEqual(res.srcProtectedKind, 'critical');
  assert.strictEqual(res.srcProtectedReason, 'sys-dir');
  assert.strictEqual(res.dstProtected, true);
  assert.strictEqual(res.dstProtectedKind, 'system');
  assert.strictEqual(res.dstProtectedReason, 'dst-dir');
  assert.strictEqual(res.lockCheckError, null);
  assert.strictEqual(res.linkCount, 3);
  assert.strictEqual(res.fileLinkCount, 2);
  assert.strictEqual(res.innerLinkCount, 1);
  assert.strictEqual(res.linkNaturesError, 'nature-warn');
  assert.strictEqual(res.dstExists, false);
  assert.strictEqual(res.needBytes, 123);
  assert.deepStrictEqual(res.freeBytes, { free: 999, unknown: false });
  assert.deepStrictEqual(res.lockedPaths, ['10:A.exe', '0:Svc', '3:']);
  assert.deepStrictEqual(res.plan, { src: srcAbs, dst: dstAbs, plan: 'mv' });
});

t('DACL3 PRECHECK 异常降级：截断、linkNatures 抛错、探针报错与锁查询抛错', async () => {
  setup();
  const work = makeWork('precheck-degrade');
  const src = path.join(work, 'src');
  const dst = path.join(work, 'dst');
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, 'a.txt'), 'x');
  state.h.collectLinks = async () => ({ links: ['l1'], scanned: 1, truncated: true, bytes: 50 });
  state.h.linkNatures = async () => { throw new Error('nat boom'); };
  state.h.linkTargetAbs = () => { throw new Error('target boom'); };
  state.h.collectLockProbe = async () => ({ files: ['f'], error: 'probe bad' });
  let validateArgs;
  state.dirMove.validateMove = (p) => { validateArgs = p; return { ok: true }; };
  const res = await call(CH.DIR_MOVE.PRECHECK, { src, dst });
  assert.strictEqual(validateArgs.needBytes, null);
  assert.strictEqual(validateArgs.lockedPaths.length, 0);
  assert.strictEqual(res.needBytes, null);
  assert.strictEqual(res.linkNaturesError, 'nat boom');
  assert.strictEqual(res.fileLinkCount, 0);
  assert.strictEqual(res.innerLinkCount, 0);
  assert.strictEqual(res.lockCheckError, 'probe bad');
  assert.strictEqual(res.lockedPaths.length, 0);

  state.h.collectLockProbe = async () => ({ files: ['f'], error: null });
  state.h.rmQueryLockers = async () => { throw new Error('lock boom'); };
  const res2 = await call(CH.DIR_MOVE.PRECHECK, { src, dst });
  assert.strictEqual(res2.lockCheckError, 'lock boom');
  assert.strictEqual(res2.lockedPaths.length, 0);

  const fileSrc = path.join(work, 'file.txt');
  fs.writeFileSync(fileSrc, 'f');
  let collectCalled = false;
  state.h.collectLinks = async () => { collectCalled = true; return { links: [], scanned: 0, truncated: false, bytes: 0 }; };
  state.h.linkTargetAbs = () => '';
  state.h.linkNatures = async () => ({ natures: new Map(), error: null });
  const fileRes = await call(CH.DIR_MOVE.PRECHECK, { src: fileSrc, dst });
  assert.strictEqual(collectCalled, false);
  assert.strictEqual(fileRes.srcIsDir, false);
  assert.strictEqual(fileRes.srcExists, true);
  assert.strictEqual(fileRes.needBytes, null);
  assert.strictEqual(fileRes.linkCount, 0);
});

t('DACL4 PRECHECK 校验失败原样返回', async () => {
  setup();
  const work = makeWork('precheck-fail');
  const src = path.join(work, 'src');
  fs.mkdirSync(src, { recursive: true });
  state.h.collectLockProbe = async () => ({ files: [], error: null });
  state.dirMove.validateMove = () => ({ ok: false, code: 'SPACE', reason: '空间不足' });
  state.links.isVolumeRootOnly = (p) => p === path.resolve(src);
  state.dirMove.validateMove = () => ({ ok: false, code: 'SPACE', reason: '空间不足' });
  const res = await call(CH.DIR_MOVE.PRECHECK, { src, dst: path.join(work, 'dst') });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.reason, '空间不足');
  assert.strictEqual(res.srcIsRoot, true);
  let collectCalled = false;
  state.h.collectLinks = async () => { collectCalled = true; return { links: [], scanned: 0, truncated: false, bytes: 0 }; };
  state.links.linkStat = () => ({ isLink: true });
  const linkRes = await call(CH.DIR_MOVE.PRECHECK, { src, dst: path.join(work, 'dst') });
  assert.strictEqual(linkRes.srcIsLink, true);
  assert.strictEqual(linkRes.needBytes, null);
  assert.strictEqual(collectCalled, false);
});

t('DACL5 WHO_LOCKS 与 WHO_LOCKS_DIR', async () => {
  setup();
  state.h.rmQueryLockers = async () => ({ paths: ['a'], missing: [], lockers: [] });
  const none = await call(CH.ACL_LINKS.WHO_LOCKS, ['a']);
  assert.ok(none.advice.includes('没有进程占用这些文件'));
  assert.deepStrictEqual(none.lockers, []);
  state.h.rmQueryLockers = async () => ({
    paths: ['a'], missing: [],
    lockers: [{ pid: 1, name: 'a.exe' }, { pid: 2, name: 'a.exe' }, { pid: 3, procName: 'b.exe' }, { pid: 9 }],
  });
  const some = await call(CH.ACL_LINKS.WHO_LOCKS, ['a']);
  assert.ok(some.advice.includes('a.exe、b.exe、PID 9'));
  assert.ok(some.advice.startsWith('被以下进程占用：'));

  const work = makeWork('locks-dir');
  const missing = path.join(work, 'nope');
  await assert.rejects(() => call(CH.ACL_LINKS.WHO_LOCKS_DIR, missing), /目录不存在/);
  const file = path.join(work, 'f.txt');
  fs.writeFileSync(file, 'x');
  await assert.rejects(() => call(CH.ACL_LINKS.WHO_LOCKS_DIR, file), /不是目录/);

  const emptyDir = path.join(work, 'empty');
  fs.mkdirSync(emptyDir);
  let rmCalls = 0;
  state.h.rmQueryLockers = async () => { rmCalls++; return { paths: [], missing: [], lockers: [] }; };
  const emptyRes = await call(CH.ACL_LINKS.WHO_LOCKS_DIR, emptyDir);
  assert.strictEqual(rmCalls, 0);
  assert.strictEqual(emptyRes.scanned, 0);
  assert.strictEqual(emptyRes.total, 0);
  assert.strictEqual(emptyRes.skipped, 0);
  assert.ok(emptyRes.advice.includes('目录是空的'));

  const mixed = path.join(work, 'mixed');
  fs.mkdirSync(mixed);
  fs.writeFileSync(path.join(mixed, 'a.txt'), 'a');
  fs.writeFileSync(path.join(mixed, 'b.txt'), 'b');
  fs.mkdirSync(path.join(mixed, 'sub'));
  let gotPaths;
  state.h.rmQueryLockers = async (paths) => { gotPaths = paths; return { paths, missing: [], lockers: [] }; };
  const mixedRes = await call(CH.ACL_LINKS.WHO_LOCKS_DIR, mixed);
  assert.strictEqual(mixedRes.scanned, 2);
  assert.strictEqual(mixedRes.total, 3);
  assert.strictEqual(mixedRes.skipped, 1);
  assert.strictEqual(gotPaths.length, 2);
  assert.ok(mixedRes.advice.includes('已检查 2 个普通文件，跳过 1 项子目录/链接'));
  state.h.rmQueryLockers = async (paths) => ({ paths, missing: [], lockers: [{ pid: 3, name: 'x' }] });
  const lockedRes = await call(CH.ACL_LINKS.WHO_LOCKS_DIR, mixed);
  assert.ok(lockedRes.advice.includes('目录内有 1 个进程占用的文件。'));
  assert.ok(lockedRes.advice.includes('另有 1 项子目录/链接未纳入查询'));

  const onlyDir = path.join(work, 'onlydir');
  fs.mkdirSync(onlyDir);
  fs.mkdirSync(path.join(onlyDir, 'sub'));
  const onlyRes = await call(CH.ACL_LINKS.WHO_LOCKS_DIR, onlyDir);
  assert.strictEqual(onlyRes.scanned, 0);
  assert.ok(onlyRes.advice.includes('目录内没有可查询的普通文件（共 1 项，其中 1 项是子目录或链接）'));

  const deniedDir = path.join(work, 'denied');
  fs.mkdirSync(deniedDir);
  await withFsp({ readdir: async (p, o) => {
    if (path.resolve(p) === path.resolve(deniedDir)) throw Object.assign(new Error('EACCES boom'), { code: 'EACCES' });
    return origFsp.readdir(p, o);
  } }, async () => {
    await assert.rejects(() => call(CH.ACL_LINKS.WHO_LOCKS_DIR, deniedDir), /读取目录失败：EACCES boom/);
  });

  const many = path.join(work, 'many');
  fs.mkdirSync(many);
  for (let i = 0; i < 201; i++) fs.writeFileSync(path.join(many, 'f' + String(i).padStart(3, '0') + '.txt'), 'x');
  state.h.rmQueryLockers = async (paths) => ({ paths, missing: [], lockers: [] });
  const manyRes = await call(CH.ACL_LINKS.WHO_LOCKS_DIR, many);
  assert.strictEqual(manyRes.total, 201);
  assert.strictEqual(manyRes.scanned, 200);
  assert.strictEqual(manyRes.skipped, 0);
});

t('DACL6 UNLOCK 参数校验与 killProc 未注入', async () => {
  setup();
  await assert.rejects(() => call(CH.ACL_LINKS.UNLOCK), /没有要解锁的路径/);
  await assert.rejects(() => call(CH.ACL_LINKS.UNLOCK, { paths: ['', 123], pids: [10] }), /没有要解锁的路径/);
  await assert.rejects(() => call(CH.ACL_LINKS.UNLOCK, { path: 'C:\\a' }), /没有指定要结束的进程/);
  await assert.rejects(() => call(CH.ACL_LINKS.UNLOCK, { path: 'C:\\a', pids: ['x', 0, -1, 1.5] }), /没有指定要结束的进程/);
  setup({ noKill: true });
  await assert.rejects(() => call(CH.ACL_LINKS.UNLOCK, { path: 'C:\\a', pids: [123] }), /结束进程的能力未注入/);
});

t('DACL7 UNLOCK 全部失效、不可杀进程与父链收集分支', async () => {
  const parentPid = process.ppid;
  setup();
  state.h.rmQueryLockers = async () => ({ lockers: [{ pid: 5000, name: 'other.exe' }] });
  const r = await call(CH.ACL_LINKS.UNLOCK, { paths: ['C:\\t'], pids: [999] });
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.missing, [999]);
  assert.strictEqual(r.stillLocked, true);
  assert.strictEqual(r.reason, '这些进程已经不在占用列表里了（可能已自行退出）：999');
  assert.strictEqual(state.killCalls.length, 0);

  // 4 种父链收集终止方式：非法值、与当前相同、ps 抛错、环路
  const variants = [
    async () => ({ stdout: 'abc' }),
    async () => ({ stdout: String(parentPid) }),
    async () => { throw new Error('ps fail'); },
    async (script) => ({ stdout: script.includes('ProcessId=' + parentPid) ? '99999' : String(parentPid) }),
  ];
  for (const variant of variants) {
    setup();
    state.h.rmQueryLockers = async () => ({ lockers: [{ pid: parentPid, procName: 'parent.exe' }] });
    state.psImpl = variant;
    const res = await call(CH.ACL_LINKS.UNLOCK, { path: 'C:\\t', pids: [String(parentPid)] });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.killed.length, 0);
    assert.strictEqual(res.blocked.length, 1);
    assert.ok(res.blocked[0].reason.includes('上级进程'));
    assert.ok(res.summary.includes('不允许结束'));
  }

  setup();
  let queryN = 0;
  state.h.rmQueryLockers = async () => {
    queryN++;
    if (queryN > 1) return { lockers: [] };
    return { lockers: [{ pid: parentPid, procName: 'parent.exe' }, { pid: process.pid, name: 'self.exe' }, { pid: 5000, name: 'app.exe' }, { pid: 500, name: 'low.exe' }] };
  };
  state.psImpl = async (script) => {
    if (script.includes('ProcessId=' + parentPid)) return { stdout: '2222' };
    if (script.includes('ProcessId=2222')) return { stdout: String(parentPid) };
    return { stdout: '' };
  };
  state.killImpl = async () => { };
  const res = await call(CH.ACL_LINKS.UNLOCK, { paths: ['C:\\t'], pids: [parentPid, process.pid, 5000, 500] });
  assert.strictEqual(res.ok, true);
  assert.deepStrictEqual(res.killed, [{ pid: 5000, name: 'app.exe' }]);
  assert.strictEqual(res.blocked.length, 3);
  assert.ok(res.blocked.some((x) => x.reason.includes('本程序自己')));
  assert.ok(res.blocked.some((x) => x.reason.includes('上级进程')));
  assert.ok(res.blocked.some((x) => x.reason.includes('低号段')));
  assert.deepStrictEqual(res.remaining, []);
  assert.strictEqual(res.stillLocked, false);
  assert.strictEqual(res.recheckFailed, false);
  assert.ok(res.summary.includes('已结束 1 个进程'));
  assert.ok(queryN >= 2, '应在结束后重新查询占用');
});

t('DACL8 UNLOCK 结束失败、占用未解与复核失败重试', async () => {
  setup();
  state.h.rmQueryLockers = async () => ({ lockers: [{ pid: 6001, procName: 'x.exe' }] });
  state.killImpl = async () => { throw new Error('denied'); };
  const failRes = await call(CH.ACL_LINKS.UNLOCK, { path: 'C:\\a', pids: [6001] });
  assert.strictEqual(failRes.ok, false);
  assert.deepStrictEqual(failRes.killed, []);
  assert.deepStrictEqual(failRes.failed, [{ pid: 6001, name: 'x.exe', error: 'denied' }]);
  assert.ok(failRes.summary.includes('1 个结束失败'));

  setup();
  let q1 = 0;
  state.h.rmQueryLockers = async () => {
    q1++;
    if (q1 === 1) return { lockers: [{ pid: 6000, name: 'app.exe' }] };
    if (q1 === 2) throw new Error('rm1');
    return { lockers: [{ pid: 6000, procName: 'app2.exe' }] };
  };
  state.killImpl = async () => { };
  state.psImpl = async () => { throw new Error('ps fail'); };
  await withFastTimers(async () => {
    const res = await call(CH.ACL_LINKS.UNLOCK, { path: 'C:\\a', pids: [6000] });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.stillLocked, true);
    assert.strictEqual(res.recheckFailed, false);
    assert.deepStrictEqual(res.remaining, [{ pid: 6000, name: 'app2.exe' }]);
    assert.ok(res.summary.includes('文件仍然被占用'));
  });

  setup();
  let q2 = 0;
  state.h.rmQueryLockers = async () => {
    q2++;
    if (q2 === 1) return { lockers: [{ pid: 6002, procName: 'a.exe' }, { pid: 6003 }] };
    throw new Error('rm down');
  };
  state.killImpl = async () => { };
  state.psImpl = async () => ({ stdout: '' });
  await withFastTimers(async () => {
    const res = await call(CH.ACL_LINKS.UNLOCK, { path: 'C:\\a', pids: [6002, 6003] });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.stillLocked, false);
    assert.strictEqual(res.recheckFailed, true);
    assert.deepStrictEqual(res.killed, [{ pid: 6002, name: 'a.exe' }, { pid: 6003, name: 'PID 6003' }]);
    assert.ok(res.summary.includes('复核时没查到占用状态'));
  });

  setup();
  let q3 = 0;
  state.h.rmQueryLockers = async () => {
    q3++;
    if (q3 === 1) return { lockers: [{ pid: 6100, name: 'locked.exe' }] };
    return { lockers: [{ pid: 6100, procName: 'locked2.exe' }] };
  };
  state.killImpl = async () => { };
  state.psImpl = async () => ({ stdout: '' });
  await withFastTimers(async () => {
    const res = await call(CH.ACL_LINKS.UNLOCK, { path: 'C:\\a', pids: [6100] });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.stillLocked, true);
    assert.strictEqual(res.recheckFailed, false);
    assert.deepStrictEqual(res.remaining, [{ pid: 6100, name: 'locked2.exe' }]);
  });
});

t('DACL9 LINK_SCAN 路径校验、空结果与分类统计', async () => {
  setup();
  const work = makeWork('link-scan');
  await assert.rejects(() => call(CH.ACL_LINKS.LINK_SCAN, path.join(work, 'nope')), /目录不存在/);
  const file = path.join(work, 'f.txt');
  fs.writeFileSync(file, 'x');
  await assert.rejects(() => call(CH.ACL_LINKS.LINK_SCAN, file), /不是目录/);

  const dir = path.join(work, 'dir');
  fs.mkdirSync(dir);
  let collectOpts;
  state.h.collectLinks = async (root, opts) => {
    collectOpts = { root, opts };
    return { links: [], scanned: 2, truncated: true };
  };
  state.h.queryLinkTypes = async () => ({ typeByName: new Map(), typeQueryError: 'tq-warn' });
  state.h.buildLinkGroups = () => ({});
  const emptyRes = await call(CH.ACL_LINKS.LINK_SCAN, dir, { maxDepth: 2 });
  assert.deepStrictEqual(collectOpts.opts, { maxDepth: 2 });
  assert.strictEqual(emptyRes.root, dir);
  assert.strictEqual(emptyRes.scanned, 2);
  assert.strictEqual(emptyRes.truncated, true);
  assert.strictEqual(emptyRes.total, 0);
  assert.deepStrictEqual(emptyRes.counts, {});
  assert.deepStrictEqual(emptyRes.groups, {});
  assert.strictEqual(emptyRes.typeQueryError, 'tq-warn');
  assert.strictEqual(emptyRes.advice, '这个目录里没有找到任何链接（目录联接或符号链接）。');
  assert.strictEqual(emptyRes.kinds, state.linkKinds);

  const p1 = 'C:\\Dir\\A.LNK';
  const p2 = 'C:\\Dir\\b';
  const found = [p1, p2];
  const targetByName = new Map([[p1.toLowerCase(), 'C:\\TargetA'], [p2.toLowerCase(), 'C:\\TargetB']]);
  const typeByName = new Map([[p1.toLowerCase(), 'Junction'], [p2.toLowerCase(), 'Symlink']]);
  state.h.collectLinks = async () => ({ links: found, scanned: 5, truncated: false });
  state.h.readLinkTargets = (list) => { state.readTargetsArg = list; return targetByName; };
  state.h.queryLinkTypes = async (list, map) => { state.queryTypesArgs = { list, map }; return { typeByName, typeQueryError: null }; };
  state.links.classifyLink = (p, info) => {
    state.classifyArgs = state.classifyArgs || [];
    state.classifyArgs.push({ p, info });
    if (p === p1) return { kind: 'dead', reason: 'target missing', target: 'C:\\Fallback', notLink: false, crossVolume: true };
    return { kind: 'ok', reason: '', notLink: true, crossVolume: false };
  };
  let itemsSeen;
  state.h.buildLinkGroups = (items) => {
    itemsSeen = items;
    return { dead: [items[0]], ok: [items[1]], empty: [] };
  };
  const res = await call(CH.ACL_LINKS.LINK_SCAN, dir);
  assert.deepStrictEqual(state.readTargetsArg, found);
  assert.deepStrictEqual(state.queryTypesArgs, { list: found, map: targetByName });
  assert.strictEqual(state.classifyArgs[0].info.target, 'C:\\TargetA');
  assert.strictEqual(state.classifyArgs[0].info.type, 'Junction');
  assert.strictEqual(state.classifyArgs[1].info.target, 'C:\\TargetB');
  assert.strictEqual(state.classifyArgs[1].info.type, 'Symlink');
  assert.strictEqual(itemsSeen.length, 2);
  assert.deepStrictEqual(itemsSeen[0], {
    path: p1, kind: 'dead', reason: 'target missing', target: 'C:\\Fallback',
    linkType: 'Junction', notLink: false, crossVolume: true,
  });
  assert.deepStrictEqual(itemsSeen[1], {
    path: p2, kind: 'ok', reason: '', target: 'C:\\TargetB',
    linkType: 'Symlink', notLink: true, crossVolume: false,
  });
  assert.strictEqual(res.total, 2);
  assert.deepStrictEqual(res.counts, { dead: 1, ok: 1, empty: 0 });
  assert.strictEqual(res.typeQueryError, null);
  assert.strictEqual(res.advice, '共 2 个链接：僵尸链接 1、正常链接 1');
  assert.strictEqual(res.groups.dead.length, 1);
});

t('DACL10 LINK_REMOVE 跳过非僵尸、dryRun、清理失败与建议文案', async () => {
  setup();
  await assert.rejects(() => call(CH.ACL_LINKS.LINK_REMOVE, []), /没有要清理的链接/);
  await assert.rejects(() => call(CH.ACL_LINKS.LINK_REMOVE, ['', null, 5]), /没有要清理的链接/);
  const p1 = 'C:\\links\\normal';
  const p2 = 'C:\\links\\dead-dry';
  const p3 = 'C:\\links\\dead-ok';
  const p4 = 'C:\\links\\dead-fail';
  const p5 = 'C:\\links\\dead-single';
  const p6 = 'C:\\links\\normal-single';
  state.links.classifyLink = (p, info) => {
    state.classifyRemove = state.classifyRemove || [];
    state.classifyRemove.push({ p, target: info.target });
    if (p === p1 || p === p6) return { kind: 'ok', reason: 'still valid', target: 'T' };
    return { kind: 'dead', reason: 'gone', target: p + '-target' };
  };
  state.links.removeLinkOnly = async (p) => {
    if (p === p4) throw new Error('busy');
    return { target: p + '-real', method: 'junction' };
  };
  await withReadlinkSync((p) => {
    if (p === p2) throw new Error('not a link');
    return 'T-' + p;
  }, async () => {
    const dry = await call(CH.ACL_LINKS.LINK_REMOVE, p2, { dryRun: true });
    assert.deepStrictEqual(dry.removed, [{ path: p2, dryRun: true, target: p2 + '-target' }]);
    assert.deepStrictEqual(dry.skipped, []);
    assert.deepStrictEqual(dry.failed, []);
    assert.strictEqual(dry.advice, '已清理 1 个僵尸链接（只删链接本身，未触碰任何目标数据）');
    assert.ok(state.classifyRemove.some((x) => x.p === p2 && x.target === ''));

    const mixed = await call(CH.ACL_LINKS.LINK_REMOVE, [p1, p3, p4]);
    assert.deepStrictEqual(mixed.skipped, [{ path: p1, kind: 'ok', reason: 'still valid' }]);
    assert.deepStrictEqual(mixed.removed, [{ path: p3, target: p3 + '-real', method: 'junction' }]);
    assert.deepStrictEqual(mixed.failed, [{ path: p4, target: p4 + '-target', error: 'busy' }]);
    assert.strictEqual(mixed.advice, '已清理 1 个僵尸链接（只删链接本身，未触碰任何目标数据）；1 个失败（多为被程序占用或权限不足，可关闭相关程序后重试）；跳过 1 个非僵尸链接');

    const skippedOnly = await call(CH.ACL_LINKS.LINK_REMOVE, p6);
    assert.deepStrictEqual(skippedOnly.removed, []);
    assert.strictEqual(skippedOnly.advice, '没有可清理的僵尸链接（1 个链接不属于僵尸类）');

    const failOnly = await call(CH.ACL_LINKS.LINK_REMOVE, [p4]);
    assert.deepStrictEqual(failOnly.removed, []);
    assert.strictEqual(failOnly.advice, '没能清理任何链接；1 个失败（多为被程序占用或权限不足，可关闭相关程序后重试）');

    const single = await call(CH.ACL_LINKS.LINK_REMOVE, p5);
    assert.deepStrictEqual(single.removed, [{ path: p5, target: p5 + '-real', method: 'junction' }]);
  });
});

t('DACL11 ACL_DIAGNOSE 缺失路径、文件/目录、锁定与读取失败', async () => {
  setup();
  await assert.rejects(() => call(CH.ACL_LINKS.ACL_DIAGNOSE, ''), /没有指定路径/);

  const work = makeWork('acl-diag');
  const missing = path.join(work, 'missing');
  state.psImpl = adminPs('1', 'DOM\\me');
  let readCalled = false;
  state.h.readAclFacts = async () => { readCalled = true; return {}; };
  let diagArg;
  state.aclRepair.diagnose = (a) => { diagArg = a; return { ok: false, codes: ['NOT_EXIST'], messages: ['x'], needAdmin: false, risk: '无', repairPossible: false }; };
  const missRes = await call(CH.ACL_LINKS.ACL_DIAGNOSE, missing);
  assert.strictEqual(readCalled, false);
  assert.strictEqual(diagArg.exists, false);
  assert.strictEqual(diagArg.isDir, false);
  assert.strictEqual(diagArg.childCount, -1);
  assert.strictEqual(diagArg.isAdmin, true);
  assert.deepStrictEqual(diagArg.lockedPaths, []);
  assert.strictEqual(diagArg.accessError, '');
  assert.strictEqual(missRes.path, missing);
  assert.strictEqual(missRes.isAdmin, true);
  assert.strictEqual(missRes.owner, null);
  assert.strictEqual(missRes.me, null);
  assert.strictEqual(missRes.ownerIsMe, null);
  assert.deepStrictEqual(missRes.aclEntries, []);
  assert.strictEqual(missRes.hasFull, false);
  assert.strictEqual(missRes.hasDeny, false);
  assert.deepStrictEqual(missRes.codes, ['NOT_EXIST']);

  const file = path.join(work, 'f.txt');
  fs.writeFileSync(file, 'f');
  setup();
  state.psImpl = adminPs('0', 'DOM\\me');
  const entries = Array.from({ length: 25 }, (_, i) => ({ i }));
  state.h.readAclFacts = async () => ({ owner: 'DOM\\me', me: 'DOM\\me', ownerIsMe: true, acl: { entries, hasFull: true, hasDeny: true } });
  state.h.rmQueryLockers = async (paths) => {
    state.diagLockPaths = paths;
    return { lockers: [{ pid: 12, name: 'App.exe' }, { pid: 13, procName: 'Proc' }] };
  };
  let diagFile;
  state.aclRepair.diagnose = (a) => { diagFile = a; return { ok: false, codes: ['OWNER'], messages: ['m'], needAdmin: true, risk: '中', repairPossible: false }; };
  const fileRes = await call(CH.ACL_LINKS.ACL_DIAGNOSE, file);
  assert.deepStrictEqual(state.diagLockPaths, [file]);
  assert.strictEqual(diagFile.exists, true);
  assert.strictEqual(diagFile.isDir, false);
  assert.strictEqual(diagFile.childCount, -1);
  assert.deepStrictEqual(diagFile.lockedPaths, ['12:App.exe', '13:']);
  assert.strictEqual(diagFile.isAdmin, false);
  assert.strictEqual(fileRes.isAdmin, false);
  assert.strictEqual(fileRes.owner, 'DOM\\me');
  assert.strictEqual(fileRes.me, 'DOM\\me');
  assert.strictEqual(fileRes.ownerIsMe, true);
  assert.strictEqual(fileRes.aclEntries.length, 20);
  assert.strictEqual(fileRes.hasFull, true);
  assert.strictEqual(fileRes.hasDeny, true);
  assert.strictEqual(fileRes.lockCheckError, null);

  const dir = path.join(work, 'dir');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'a'), '1');
  fs.writeFileSync(path.join(dir, 'b'), '2');
  fs.writeFileSync(path.join(dir, 'c'), '3');
  setup();
  state.psImpl = adminPs('1', 'DOM\\me');
  state.h.readAclFacts = async () => ({ owner: 'O', me: '', ownerIsMe: true, acl: null });
  let dirLockCalled = false;
  state.h.rmQueryLockers = async () => { dirLockCalled = true; return { lockers: [] }; };
  let diagDir;
  state.aclRepair.diagnose = (a) => { diagDir = a; return { ok: true, codes: [], messages: [], needAdmin: false, risk: '低', repairPossible: true }; };
  const dirRes = await call(CH.ACL_LINKS.ACL_DIAGNOSE, dir);
  assert.strictEqual(dirLockCalled, false);
  assert.strictEqual(diagDir.isDir, true);
  assert.strictEqual(diagDir.childCount, 3);
  assert.strictEqual(dirRes.me, null);
  assert.deepStrictEqual(dirRes.aclEntries, []);
  assert.strictEqual(dirRes.hasFull, false);

  setup();
  state.psImpl = adminPs('1', 'DOM\\me');
  state.h.readAclFacts = async () => ({ owner: 'O', me: 'M', ownerIsMe: true, acl: { entries: [], hasFull: false, hasDeny: false } });
  state.h.rmQueryLockers = async () => { throw new Error('lock down'); };
  await withFsp({ readdir: async (p, o) => {
    if (path.resolve(p) === path.resolve(dir)) throw new Error('readdir boom');
    return origFsp.readdir(p, o);
  } }, async () => {
    const res = await call(CH.ACL_LINKS.ACL_DIAGNOSE, dir);
    assert.strictEqual(res.lockCheckError, null);
    let diagChild;
    state.aclRepair.diagnose = (a) => { diagChild = a; return { ok: true }; };
    const res2 = await call(CH.ACL_LINKS.ACL_DIAGNOSE, dir);
    assert.strictEqual(diagChild.childCount, -1);
    assert.strictEqual(res2.lockCheckError, null);
  });

  const weird = path.join(work, 'weird');
  fs.writeFileSync(weird, 'w');
  setup();
  state.psImpl = adminPs('1', 'DOM\\me');
  state.h.readAclFacts = async () => ({ owner: 'O', me: 'M', ownerIsMe: true, acl: { entries: [], hasFull: false, hasDeny: false } });
  state.h.rmQueryLockers = async () => { throw new Error('rm fail'); };
  await withFsp({ stat: async (p, o) => {
    if (path.resolve(p) === path.resolve(weird)) throw new Error('stat boom');
    return origFsp.stat(p, o);
  } }, async () => {
    const res = await call(CH.ACL_LINKS.ACL_DIAGNOSE, weird);
    assert.strictEqual(res.lockCheckError, 'rm fail');
  });
});

t('DACL12 isRunningAsAdmin 缓存与未知/异常结果不缓存', async () => {
  setup();
  state.psImpl = async () => ({ stdout: '1' });
  assert.strictEqual(await api.isRunningAsAdmin(), true);
  assert.strictEqual(await api.isRunningAsAdmin(), true);
  assert.strictEqual(state.psCalls.length, 1);
  assert.strictEqual(state.psCalls[0].timeout, 15000);
  assert.ok(state.psCalls[0].script.includes('WindowsIdentity'));

  setup();
  state.psImpl = async () => ({ stdout: '0' });
  assert.strictEqual(await api.isRunningAsAdmin(), false);
  assert.strictEqual(await api.isRunningAsAdmin(), false);
  assert.strictEqual(state.psCalls.length, 1);

  setup();
  const outs = ['weird', '1'];
  state.psImpl = async () => ({ stdout: outs.shift() });
  assert.strictEqual(await api.isRunningAsAdmin(), null);
  assert.strictEqual(await api.isRunningAsAdmin(), true);
  assert.strictEqual(await api.isRunningAsAdmin(), true);
  assert.strictEqual(state.psCalls.length, 2);

  setup();
  let first = true;
  state.psImpl = async () => {
    if (first) { first = false; throw new Error('ps fail'); }
    return { stdout: '0' };
  };
  assert.strictEqual(await api.isRunningAsAdmin(), null);
  assert.strictEqual(await api.isRunningAsAdmin(), false);
  assert.strictEqual(state.psCalls.length, 2);
});

t('DACL13 ACL_REPAIR 校验、保护、管理员与用户名分支', async () => {
  setup();
  await assert.rejects(() => call(CH.ACL_LINKS.ACL_REPAIR, {}), /没有指定路径/);
  const work = makeWork('acl-repair');
  const missing = path.join(work, 'missing');
  await assert.rejects(() => call(CH.ACL_LINKS.ACL_REPAIR, { target: missing }), /路径不存在/);
  const file = path.join(work, 'f.txt');
  fs.writeFileSync(file, 'x');
  state.pg.isProtectedForModify = () => ({ protected: true, reason: 'r', kind: 'critical' });
  state.h.protectedRepairMessage = () => '系统关键目录，拒绝修复';
  await assert.rejects(() => call(CH.ACL_LINKS.ACL_REPAIR, { target: file }), /系统关键目录，拒绝修复/);
  assert.strictEqual(state.psCalls.length, 0);

  setup();
  state.psImpl = adminPs('0', 'DOM\\me');
  await assert.rejects(() => call(CH.ACL_LINKS.ACL_REPAIR, { target: file }), /修复权限需要管理员权限/);

  setup();
  state.psImpl = async () => { throw new Error('ps fail'); };
  await assert.rejects(() => call(CH.ACL_LINKS.ACL_REPAIR, { target: file }), /无法确认当前是否以管理员身份运行/);

  setup();
  state.psImpl = adminPs('1', '   ');
  await assert.rejects(() => call(CH.ACL_LINKS.ACL_REPAIR, { target: file }), /无法取得当前用户名/);

  setup();
  state.psImpl = async (script) => {
    if (script.includes('IsInRole')) return { stdout: '1' };
    if (script.includes('WindowsIdentity]::GetCurrent().Name')) throw new Error('name fail');
    return { stdout: '' };
  };
  await assert.rejects(() => call(CH.ACL_LINKS.ACL_REPAIR, { target: file }), /无法取得当前用户名/);

  setup();
  state.psImpl = adminPs('1', '  DOM\\me  ');
  let buildArg;
  const plan = { steps: ['s1', 's2'], note: 'n' };
  state.aclRepair.buildRepairCommands = (p) => { buildArg = p; return plan; };
  let repairArg;
  state.h.runRepairPlan = async (steps, me) => { repairArg = { steps, me }; return { failure: { ok: false, code: 'REPAIR_FAIL' } }; };
  let readAfter = 0;
  state.h.readAclFacts = async () => { readAfter++; return {}; };
  const failRes = await call(CH.ACL_LINKS.ACL_REPAIR, { target: file, recursive: true });
  assert.deepStrictEqual(buildArg, { path: file, isDir: false, recursive: false, user: 'DOM\\me' });
  assert.deepStrictEqual(repairArg, { steps: ['s1', 's2'], me: 'DOM\\me' });
  assert.deepStrictEqual(failRes, { ok: false, code: 'REPAIR_FAIL' });
  assert.strictEqual(readAfter, 0);

  const dir = path.join(work, 'dir');
  fs.mkdirSync(dir);
  setup();
  state.psImpl = adminPs('1', 'DOM\\me');
  state.aclRepair.buildRepairCommands = (p) => { buildArg = p; return plan; };
  state.h.runRepairPlan = async (steps, me) => { repairArg = { steps, me }; return { failure: null, log: ['ok1'] }; };
  const afterObj = { owner: 'DOM\\me' };
  state.h.readAclFacts = async () => afterObj;
  let resultArgs;
  state.h.buildRepairResult = (...a) => { resultArgs = a; return { ok: true, built: true }; };
  const okRes = await call(CH.ACL_LINKS.ACL_REPAIR, { target: dir, recursive: true });
  assert.deepStrictEqual(buildArg, { path: dir, isDir: true, recursive: true, user: 'DOM\\me' });
  assert.deepStrictEqual(resultArgs, [afterObj, 'DOM\\me', true, ['ok1']]);
  assert.deepStrictEqual(okRes, { ok: true, built: true });

  setup();
  state.psImpl = adminPs('1', 'me');
  state.aclRepair.buildRepairCommands = () => plan;
  state.h.runRepairPlan = async () => ({ failure: null, log: [] });
  state.h.readAclFacts = async () => { throw new Error('read after fail'); };
  state.h.buildRepairResult = (...a) => { resultArgs = a; return { ok: true, nullAfter: true }; };
  const afterFailRes = await call(CH.ACL_LINKS.ACL_REPAIR, { target: file });
  assert.strictEqual(resultArgs[0], null);
  assert.strictEqual(resultArgs[2], false);
  assert.deepStrictEqual(afterFailRes, { ok: true, nullAfter: true });
});

t('DACL14 MOVE 成功全流程：链接合并去重、事件、状态流转与目录联接', async () => {
  setup();
  const work = makeWork('move-ok');
  const src = path.join(work, 'src');
  const dst = path.join(work, 'dst');
  fs.mkdirSync(src);
  fs.writeFileSync(path.join(src, 'a.txt'), 'x');
  const srcAbs = path.resolve(src);
  const dstAbs = path.resolve(dst);
  const bakPath = srcAbs + '.hehe-bak';
  const lA = 'C:\\Work\\A.LNK';
  const lB = 'C:\\Work\\B.LNK';
  const lC = 'C:\\Work\\C.LNK';
  state.h.collectLinks = async (root) => {
    state.collectLinksArgs = root;
    return { links: [lA, lB], scanned: 2, truncated: false };
  };
  let copyArgs;
  state.h.copyTreeExcludingLinks = async (s, d, linksList) => {
    copyArgs = { s, d, linksList };
    await origFsp.mkdir(d, { recursive: true });
    await origFsp.writeFile(path.join(d, 'copied.txt'), 'hi');
    return { files: 1, dirs: 1, links: ['c:\\work\\a.lnk', lC], skippedFiles: 1, skippedDirs: 1, skippedDisappeared: 2, disappeared: ['gone1'] };
  };
  let natureArg;
  state.h.linkNatures = async (list) => {
    natureArg = list;
    return { natures: new Map([['a', 'file']]), error: 'ln-warn' };
  };
  let restoreArgs;
  state.h.restoreLinksIntoTarget = async (s, d, linksList, natures) => {
    restoreArgs = { s, d, linksList, natures };
    return { failed: [], srcReadableLinks: ['inner-readable'], fileLinks: 1, innerRewritten: 2 };
  };
  let verifyCopyArg;
  state.h.verifyCopy = async (s, d) => {
    verifyCopyArg = [s, d];
    return { ok: true, files: 1, hashed: 1, bytes: 4, skippedFiles: 1, skippedDirs: 1, skippedList: ['gone2', 'gone3'] };
  };
  state.h.verifyLinkReadable = async (s, d) => { state.verifyLinkArgs = [s, d]; return { ok: true, sampled: 2 }; };
  state.h.verifyInnerLinksReadable = async (d, s, list) => { state.verifyInnerArgs = [d, s, list]; return { ok: true, sampled: 3 }; };
  state.h.collectLockProbe = async () => ({ files: [], error: null });
  let validateArgs;
  state.dirMove.validateMove = (p) => { validateArgs = p; return { ok: true }; };
  state.h.getFreeBytes = () => ({ free: 10 });
  state.dirMove.movePlan = (s, d) => ({ src: s, dst: d, plan: 'ok' });
  const res = await call(CH.DIR_MOVE.MOVE, { src, dst, jobId: 'job-42' });
  assert.strictEqual(validateArgs.src, srcAbs);
  assert.strictEqual(validateArgs.dst, dstAbs);
  assert.strictEqual(validateArgs.srcExists, true);
  assert.strictEqual(validateArgs.srcIsDir, true);
  assert.strictEqual(validateArgs.srcIsLink, false);
  assert.strictEqual(validateArgs.needBytes, 10);
  assert.strictEqual(validateArgs.freeBytes.free, 10);
  assert.strictEqual(state.collectLinksArgs, srcAbs);
  assert.deepStrictEqual(copyArgs.linksList, [lA, lB]);
  assert.deepStrictEqual(natureArg, [lA, lB, lC]);
  assert.strictEqual(restoreArgs.s, srcAbs);
  assert.strictEqual(restoreArgs.d, dstAbs);
  assert.deepStrictEqual(restoreArgs.linksList, [lA, lB, lC]);
  assert.strictEqual(restoreArgs.natures.get('a'), 'file');
  assert.deepStrictEqual(verifyCopyArg, [srcAbs, dstAbs]);
  assert.deepStrictEqual(state.verifyLinkArgs, [srcAbs, dstAbs]);
  assert.deepStrictEqual(state.verifyInnerArgs, [dstAbs, srcAbs, ['inner-readable']]);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.src, srcAbs);
  assert.strictEqual(res.dst, dstAbs);
  assert.strictEqual(res.bakRemoved, false);
  assert.strictEqual(res.bakRetained, true);
  assert.strictEqual(res.bakPath, bakPath);
  assert.ok(res.advice.includes('搬家完成'));
  assert.ok(res.advice.includes(bakPath));
  assert.deepStrictEqual(state.flowCalls, ['dir-move']);
  assert.deepStrictEqual(state.flowDispatched, ['plan', 'move', 'complete']);
  assert.ok(fs.existsSync(bakPath));
  assert.ok(fs.statSync(dstAbs).isDirectory());
  assert.ok(fs.statSync(srcAbs).isDirectory());
  assert.ok(fs.lstatSync(srcAbs).isSymbolicLink());
  const ev = stages();
  assert.deepStrictEqual(ev.map((x) => x.stage), [
    'check', 'copy', 'check', 'copy', 'verify', 'verify', 'rename', 'rename',
    'link', 'link', 'linkcheck', 'linkcheck', 'dropbak', 'done',
  ]);
  assert.strictEqual(ev[0].ok, true);
  assert.strictEqual(ev[1].started, true);
  assert.deepStrictEqual(ev[2], { stage: 'check', ok: true, linkNaturesError: 'ln-warn' });
  const copyOk = ev[3];
  assert.strictEqual(copyOk.ok, true);
  assert.strictEqual(copyOk.links, 3);
  assert.strictEqual(copyOk.fileLinks, 1);
  assert.strictEqual(copyOk.innerRewritten, 2);
  assert.strictEqual(copyOk.files, 1);
  assert.strictEqual(copyOk.dirs, 1);
  assert.strictEqual(copyOk.skippedDisappeared, 2);
  assert.strictEqual(copyOk.skippedFiles, 1);
  assert.strictEqual(copyOk.skippedDirs, 1);
  assert.deepStrictEqual(copyOk.skippedExamples, ['gone1']);
  const verifyOk = ev[5];
  assert.strictEqual(verifyOk.ok, true);
  assert.strictEqual(verifyOk.files, 1);
  assert.strictEqual(verifyOk.hashed, 1);
  assert.strictEqual(verifyOk.bytes, 4);
  assert.strictEqual(verifyOk.skippedFiles, 2);
  assert.strictEqual(verifyOk.skippedDirs, 2);
  assert.strictEqual(verifyOk.skippedDisappeared, 4);
  assert.deepStrictEqual(verifyOk.skippedExamples, ['gone1', 'gone2', 'gone3']);
  assert.deepStrictEqual(ev[10], { stage: 'linkcheck', ok: null, started: true });
  assert.deepStrictEqual(ev[11], { stage: 'linkcheck', ok: true, sampled: 2, innerSampled: 3 });
  assert.deepStrictEqual(ev[12], { stage: 'dropbak', ok: true, retained: true, bakPath });
  assert.deepStrictEqual(ev[13], { stage: 'done', ok: true });
  assert.ok(state.sendEvents.every((e) => e.ch === 'job:stream' && e.data.id === 'job-42' && JSON.parse(e.data.data).stage));
});

t('DACL15 MOVE 预检失败、锁警告、大小未知与文件/缺失源分支', async () => {
  setup();
  const work = makeWork('move-pre');
  const src = path.join(work, 'src');
  const dst = path.join(work, 'dst');
  fs.mkdirSync(src);
  const srcAbs = path.resolve(src);
  let sizeArg;
  state.links.dirSize = async (p) => { sizeArg = p; return { bytes: 100, truncated: true }; };
  state.h.collectLockProbe = async () => ({ files: ['f'], error: null });
  state.h.rmQueryLockers = async () => ({ lockers: [{ pid: 5, name: 'x' }] });
  let validateArgs;
  state.dirMove.validateMove = (p) => { validateArgs = p; return { ok: false, reason: '空间不足/被占用' }; };
  await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src, dst }), /空间不足\/被占用/);
  assert.strictEqual(sizeArg, srcAbs);
  assert.strictEqual(validateArgs.needBytes, null);
  assert.deepStrictEqual(validateArgs.lockedPaths, ['5:x']);
  const ev = stages();
  assert.strictEqual(ev[0].stage, 'check');
  assert.strictEqual(ev[0].ok, false);
  assert.strictEqual(ev[0].error, '空间不足/被占用');
  const raw0 = state.sendEvents[0].data;
  assert.ok(raw0.id.startsWith('dirmv'));

  setup();
  const src2 = path.join(work, 'src2');
  const dst2 = path.join(work, 'dst2');
  fs.mkdirSync(src2);
  state.links.dirSize = async () => { throw new Error('size boom'); };
  state.h.collectLockProbe = async () => ({ files: ['f'], error: null });
  state.h.rmQueryLockers = async () => { throw new Error('lock err'); };
  state.dirMove.validateMove = () => ({ ok: true });
  fs.mkdirSync(dst2);
  state.h.collectLockProbe = async () => ({ files: ['f'], error: null });
  await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src: src2, dst: dst2 }), /复制失败（源目录未受影响）：目标位置已存在/);
  const ev2 = stages();
  assert.ok(ev2.some((x) => x.stage === 'check' && x.lockCheckError === 'lock err'));
  assert.ok(ev2.some((x) => x.stage === 'copy' && x.ok === false && x.error.includes('目标位置已存在')));

  setup();
  const fileSrc = path.join(work, 'file-src.txt');
  fs.writeFileSync(fileSrc, 'f');
  let sizeCalled = false;
  state.links.dirSize = async () => { sizeCalled = true; return { bytes: 1, truncated: false }; };
  let probeCalled = false;
  state.h.collectLockProbe = async () => { probeCalled = true; return { files: [], error: null }; };
  state.dirMove.validateMove = (p) => { validateArgs = p; return { ok: false, reason: '不是目录' }; };
  await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src: fileSrc, dst: path.join(work, 'd3') }), /不是目录/);
  assert.strictEqual(sizeCalled, false);
  assert.strictEqual(probeCalled, false);
  assert.strictEqual(validateArgs.needBytes, 0);
  assert.strictEqual(validateArgs.srcExists, true);
  assert.strictEqual(validateArgs.srcIsDir, false);

  setup();
  const linkSrc = path.join(work, 'link-src');
  fs.mkdirSync(linkSrc);
  let linkSizeCalled = false;
  state.links.dirSize = async () => { linkSizeCalled = true; return { bytes: 5, truncated: false }; };
  let linkProbeCalled = false;
  state.h.collectLockProbe = async () => { linkProbeCalled = true; return { files: [], error: null }; };
  state.links.linkStat = (p) => ({ isLink: p === path.resolve(linkSrc) });
  state.dirMove.validateMove = (p) => { validateArgs = p; return { ok: false, reason: '链接源' }; };
  await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src: linkSrc, dst: path.join(work, 'd3b') }), /链接源/);
  assert.strictEqual(linkSizeCalled, false);
  assert.strictEqual(linkProbeCalled, false);
  assert.strictEqual(validateArgs.needBytes, 0);
  assert.strictEqual(validateArgs.srcIsDir, true);
  assert.strictEqual(validateArgs.srcIsLink, true);

  setup();
  state.dirMove.validateMove = (p) => { validateArgs = p; return { ok: false, reason: '源不存在' }; };
  await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src: path.join(work, 'missing'), dst: path.join(work, 'd4') }), /源不存在/);
  assert.strictEqual(validateArgs.needBytes, null);
  assert.strictEqual(validateArgs.srcExists, false);
});

t('DACL16 MOVE 复制失败：目标已存在、mkdir 竞态/权限、链接重建失败与回滚异常', async () => {
  setup();
  const work = makeWork('move-copyfail');
  const src = path.join(work, 'src');
  fs.mkdirSync(src);
  state.h.collectLockProbe = async () => ({ files: [], error: null });
  const dstExisting = path.join(work, 'dst-existing');
  fs.mkdirSync(dstExisting);
  fs.writeFileSync(path.join(dstExisting, 'keep.txt'), 'keep');
  let copyCalled = false;
  state.h.copyTreeExcludingLinks = async () => { copyCalled = true; return {}; };
  await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src, dst: dstExisting }), /复制失败（源目录未受影响）：目标位置已存在，为避免覆盖已拒绝/);
  assert.strictEqual(copyCalled, false);
  assert.ok(fs.existsSync(path.join(dstExisting, 'keep.txt')));
  assert.deepStrictEqual(stages().map((x) => x.stage), ['check', 'copy', 'copy']);
  assert.strictEqual(stages()[2].ok, false);

  setup();
  state.h.collectLockProbe = async () => ({ files: [], error: null });
  const dstRace = path.join(work, 'dst-race');
  await withFsp({ mkdir: async (p, o) => {
    if (path.resolve(p) === path.resolve(dstRace) && !o) throw Object.assign(new Error('exists'), { code: 'EEXIST' });
    return origFsp.mkdir(p, o);
  } }, async () => {
    await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src, dst: dstRace }), /复制失败（源目录未受影响）：目标位置已存在，为避免覆盖已拒绝/);
  });

  setup();
  state.h.collectLockProbe = async () => ({ files: [], error: null });
  const dstDenied = path.join(work, 'dst-denied');
  await withFsp({ mkdir: async (p, o) => {
    if (path.resolve(p) === path.resolve(dstDenied) && !o) throw Object.assign(new Error('EACCES boom'), { code: 'EACCES' });
    return origFsp.mkdir(p, o);
  } }, async () => {
    await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src, dst: dstDenied }), /复制失败（源目录未受影响）：创建目标目录失败：EACCES boom/);
  });

  setup();
  state.h.collectLockProbe = async () => ({ files: [], error: null });
  const dstScanFail = path.join(work, 'dst-scanfail');
  state.h.collectLinks = async () => { throw new Error('scan boom'); };
  await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src, dst: dstScanFail }), /复制失败（源目录未受影响）：scan boom/);
  assert.ok(!fs.existsSync(dstScanFail), '失败后应回滚删除目标目录');

  setup();
  state.h.collectLockProbe = async () => ({ files: [], error: null });
  const dstRoTarget = path.join(work, 'dst-rmfail');
  state.h.collectLinks = async () => { throw new Error('scan boom'); };
  await withFsp({ rm: async (p, o) => {
    if (path.resolve(p) === path.resolve(dstRoTarget)) throw new Error('rm denied');
    return origFsp.rm(p, o);
  } }, async () => {
    await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src, dst: dstRoTarget }), /复制失败（源目录未受影响）：scan boom/);
  });
  assert.ok(fs.existsSync(dstRoTarget));

  setup();
  state.h.collectLockProbe = async () => ({ files: [], error: null });
  const dstLinkFail = path.join(work, 'dst-linkfail');
  state.h.collectLinks = async () => ({ links: ['l1'], scanned: 1, truncated: false });
  state.h.copyTreeExcludingLinks = defaultCopyStub([]);
  state.h.linkNatures = async () => ({ natures: new Map(), error: null });
  state.h.restoreLinksIntoTarget = async () => ({
    failed: [{ link: 'C:\\dst\\bad.lnk', error: '拒绝访问' }], srcReadableLinks: [], fileLinks: 0, innerRewritten: 0,
  });
  await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src, dst: dstLinkFail }), /复制失败（源目录未受影响）：目标侧重建链接失败（1 个）：bad\.lnk —— 拒绝访问/);
  assert.ok(!fs.existsSync(dstLinkFail));

  setup();
  state.h.collectLockProbe = async () => ({ files: [], error: null });
  const dstThrow = path.join(work, 'dst-throw');
  state.h.collectLinks = async () => ({ links: [], scanned: 0, truncated: false });
  state.h.copyTreeExcludingLinks = async () => { throw new Error('disk full'); };
  await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src, dst: dstThrow }), /复制失败（源目录未受影响）：disk full/);
  assert.ok(!fs.existsSync(dstThrow));

  setup();
  state.h.collectLockProbe = async () => ({ files: [], error: null });
  state.sendThrow = true;
  const dstSendThrow = path.join(work, 'dst-sendthrow');
  fs.mkdirSync(dstSendThrow);
  await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src, dst: dstSendThrow }), /复制失败（源目录未受影响）：目标位置已存在/);
  assert.strictEqual(state.sendEvents.length, 0);
});

t('DACL17 MOVE 校验/改名/建链接/链接检查失败与回退文案', async () => {
  setup();
  const work = makeWork('move-stage-fail');
  const src = path.join(work, 'src');
  fs.mkdirSync(src);
  fs.writeFileSync(path.join(src, 'a.txt'), 'a');
  const mkSrc = (n) => {
    const p = path.join(work, n);
    fs.mkdirSync(p, { recursive: true });
    fs.writeFileSync(path.join(p, 'a.txt'), 'a');
    return p;
  };
  state.h.collectLockProbe = async () => ({ files: [], error: null });

  let dst = path.join(work, 'dst-verify');
  state.h.copyTreeExcludingLinks = defaultCopyStub([]);
  state.h.verifyCopy = async () => ({ ok: false, reason: 'hash mismatch' });
  await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src, dst }), /校验失败（已删除目标副本，源目录未受影响）：hash mismatch/);
  assert.ok(!fs.existsSync(dst));
  assert.ok(fs.existsSync(src));
  assert.ok(stages().some((x) => x.stage === 'verify' && x.ok === false));

  setup();
  state.h.collectLockProbe = async () => ({ files: [], error: null });
  dst = path.join(work, 'dst-verify-throw');
  state.h.copyTreeExcludingLinks = defaultCopyStub([]);
  state.h.verifyCopy = async () => { throw new Error('verify boom'); };
  await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src, dst }), /校验失败（已删除目标副本，源目录未受影响）：verify boom/);
  assert.ok(!fs.existsSync(dst));

  setup();
  state.h.collectLockProbe = async () => ({ files: [], error: null });
  dst = path.join(work, 'dst-rename');
  state.h.copyTreeExcludingLinks = defaultCopyStub([]);
  state.h.verifyCopy = async () => ({ ok: true, files: 1, hashed: 1, bytes: 1, skippedFiles: 0, skippedDirs: 0, skippedList: [] });
  await withFsp({ rename: async (oldP, newP) => {
    if (path.resolve(oldP) === path.resolve(src)) throw Object.assign(new Error('rename denied'), { code: 'EACCES' });
    return origFsp.rename(oldP, newP);
  } }, async () => {
    await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src, dst }), /源目录改名失败（已删除目标副本，源目录未变）：rename denied/);
  });
  assert.ok(!fs.existsSync(dst));
  assert.ok(fs.existsSync(src));
  assert.ok(stages().some((x) => x.stage === 'rename' && x.ok === false));

  setup();
  state.h.collectLockProbe = async () => ({ files: [], error: null });
  dst = path.join(work, 'dst-create-junction');
  const s4 = mkSrc('src-linkfail');
  const happy = hookMoveHappy(work, path.resolve(s4));
  let restoreArgs;
  state.h.restoreBak = async (bak, s) => { restoreArgs = [bak, s]; return { ok: true }; };
  await withFsp({ symlink: async (target, p, type) => {
    if (path.resolve(p) === happy.srcAbs) throw new Error('symlink denied');
    return origFsp.symlink(target, p, type);
  } }, async () => {
    await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src: s4, dst }), /建链接失败（已把源目录改回原名，原路径可正常打开，数据未丢）：symlink denied/);
  });
  assert.deepStrictEqual(restoreArgs, [happy.bakPath, happy.srcAbs]);
  assert.ok(stages().some((x) => x.stage === 'link' && x.ok === false && x.restored === true));

  setup();
  state.h.collectLockProbe = async () => ({ files: [], error: null });
  dst = path.join(work, 'dst-junction-missing');
  const s5 = mkSrc('src-junctionmissing');
  const happy2 = hookMoveHappy(work, path.resolve(s5));
  state.h.restoreBak = async (bak, s) => { state.restoreArgs2 = [bak, s]; return { ok: false }; };
  await withFsp({ symlink: async () => 0 }, async () => {
    await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src: s5, dst }), /建链接失败（且回退失败：原始数据完整保存在 .*，请手动把它改名为 .*）：创建目录联接后路径仍不存在/);
  });
  assert.deepStrictEqual(state.restoreArgs2, [happy2.bakPath, happy2.srcAbs]);
  assert.ok(fs.existsSync(happy2.bakPath));
  const linkFailEv = stages().find((x) => x.stage === 'link' && x.ok === false);
  assert.strictEqual(linkFailEv.restored, false);

  setup();
  state.h.collectLockProbe = async () => ({ files: [], error: null });
  dst = path.join(work, 'dst-linkcheck');
  const s6 = mkSrc('src-linkcheck');
  const happy3 = hookMoveHappy(work, path.resolve(s6));
  state.h.verifyLinkReadable = async () => ({ ok: false, reason: 'link unreadable' });
  state.links.removeLinkOnly = async (p) => { state.removedLink = p; return { target: happy3.dstAbs, method: 'junction' }; };
  state.h.restoreBak = async () => ({ ok: true });
  await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src: s6, dst }), /链接验证未通过（已拆除链接并把源目录改回原名，原路径可正常打开）：link unreadable/);
  assert.strictEqual(state.removedLink, happy3.srcAbs);
  const lcEv = stages().find((x) => x.stage === 'linkcheck' && x.ok === false);
  assert.strictEqual(lcEv.linkRemoved, true);
  assert.strictEqual(lcEv.restored, true);

  setup();
  state.h.collectLockProbe = async () => ({ files: [], error: null });
  dst = path.join(work, 'dst-linkcheck2');
  const s7 = mkSrc('src-linkcheck2');
  const happy4 = hookMoveHappy(work, path.resolve(s7));
  state.h.verifyLinkReadable = async () => ({ ok: true, sampled: 1 });
  state.h.verifyInnerLinksReadable = async () => ({ ok: false, reason: 'inner bad' });
  state.links.removeLinkOnly = async () => { throw new Error('remove fail'); };
  state.h.restoreBak = async () => ({ ok: false });
  await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src: s7, dst }), /链接验证未通过（且回退失败：数据完整保存在 .*，请手动改名为 .*）：inner bad/);
  const lcEv2 = stages().find((x) => x.stage === 'linkcheck' && x.ok === false);
  assert.strictEqual(lcEv2.linkRemoved, false);
  assert.strictEqual(lcEv2.restored, false);
  assert.ok(fs.existsSync(happy4.bakPath));
});

t('DACL18 MOVE 并发闸：运行中拒绝第二次并在失败后复位', async () => {
  setup();
  const work = makeWork('move-busy');
  const src = path.join(work, 'src');
  const dst = path.join(work, 'dst');
  fs.mkdirSync(src);
  state.dirMove.validateMove = () => ({ ok: false, reason: 'gate fail' });
  let enteredResolve;
  const entered = new Promise((r) => { enteredResolve = r; });
  let release;
  const gate = new Promise((r) => { release = r; });
  state.flowGate = { entered: enteredResolve, wait: () => gate };
  const first = call(CH.DIR_MOVE.MOVE, { src, dst });
  await entered;
  await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src, dst }), /已有搬家任务在进行/);
  release();
  await assert.rejects(() => first, /gate fail/);
  await assert.rejects(() => call(CH.DIR_MOVE.MOVE, { src: '', dst: '' }), /源目录和目标目录都必须是非空路径/);
});

t('DACL19 清理：恢复 require.cache、fs 临时补丁与临时目录', async () => {
  fs.readlinkSync = origReadlinkSync;
  for (const [p, orig] of savedCache.entries()) {
    if (orig) require.cache[p] = orig;
    else delete require.cache[p];
  }
  delete require.cache[stubPaths.target];
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 });
  assert.strictEqual(fs.existsSync(base), false);
});

done();