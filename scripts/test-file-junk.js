'use strict';
/* fs-ops-junk 行为测试：注入临时目录与假 os，不扫描真实系统目录、不删除任何真实文件。 */
const fs = require('fs');
const osReal = require('os');
const path = require('path');
const { createSuite, assert } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const CH = require('../lib/channels').CHANNELS;
const { registerFsJunk } = require('../ipc/fs-ops-junk');

function makeTmp() { return fs.mkdtempSync(path.join(osReal.tmpdir(), 'hehe-junk-test-')); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {} }

function makeJunk(root, overrides = {}) {
  const handlers = new Map();
  const sendEvents = [];
  let defaultPathGuard = { checkDeletable: () => null };
  const deps = {
    handle: (ch, fn) => handlers.set(ch, fn),
    CH,
    fsp: fs.promises,
    path,
    os: { tmpdir: () => path.join(root, 'tmp'), homedir: () => path.join(root, 'home') },
    pathGuard: defaultPathGuard,
    dirSizeFast: async (p) => {
      let st;
      try { st = await fs.promises.lstat(p); } catch (e) { return { size: 0, files: 0, truncated: false }; }
      if (st.isFile()) return { size: st.size, files: 1, truncated: false };
      if (st.isSymbolicLink()) return { size: 0, files: 1, truncated: false };
      let size = 0, files = 0;
      for (const n of await fs.promises.readdir(p).catch(() => [])) {
        const r = await deps.dirSizeFast(path.join(p, n));
        size += r.size; files += r.files;
      }
      return { size, files, truncated: false };
    },
    isOwnTempName: (n) => /^hehe-/.test(n),
    fmtErr: (e) => String((e && e.message) || e),
    ...overrides,
  };
  registerFsJunk(deps);
  return { handlers, sendEvents, deps, setPathGuard: (g) => { deps.pathGuard = g; } };
}

t('JUNK1 扫描只收集本应用临时文件并忽略其他程序条目，含文件数与体积', async () => {
  const root = makeTmp();
  const oldEnv = { L: process.env.LOCALAPPDATA, S: process.env.SystemRoot, W: process.env.windir };
  try {
    const tmp = path.join(root, 'tmp');
    fs.mkdirSync(tmp, { recursive: true });
    fs.writeFileSync(path.join(tmp, 'hehe-a.tmp'), Buffer.alloc(10, 1));
    fs.mkdirSync(path.join(tmp, 'hehe-dir'));
    fs.writeFileSync(path.join(tmp, 'hehe-dir', 'b.bin'), Buffer.alloc(5, 2));
    fs.writeFileSync(path.join(tmp, 'other-app.tmp'), Buffer.alloc(100, 3));
    process.env.LOCALAPPDATA = path.join(root, 'local');
    process.env.SystemRoot = path.join(root, 'win');
    process.env.windir = path.join(root, 'win');
    const fx = makeJunk(root);
    const out = await fx.handlers.get(CH.FS.SCAN_JUNK)({}, {});
    const temp = out.find((x) => x.id === 'temp');
    assert.ok(temp, '应返回本应用临时文件项');
    assert.strictEqual(temp.files, 2);
    assert.strictEqual(temp.size, 15);
    assert.strictEqual(temp.targets.length, 2);
    assert.ok(temp.targets.every((p) => /^hehe-/.test(path.basename(p))), '只允许本应用前缀');
    assert.ok(!out.some((x) => x.id === 'chrome'), '不存在的目录不返回空项');
  } finally {
    process.env.LOCALAPPDATA = oldEnv.L; process.env.SystemRoot = oldEnv.S; process.env.windir = oldEnv.W;
    cleanup(root);
  }
});

t('JUNK2 未扫描、参数非法与扫描外路径都拒绝清理', async () => {
  const root = makeTmp();
  const oldEnv = { L: process.env.LOCALAPPDATA, S: process.env.SystemRoot, W: process.env.windir };
  try {
    process.env.LOCALAPPDATA = path.join(root, 'local');
    process.env.SystemRoot = path.join(root, 'win');
    process.env.windir = path.join(root, 'win');
    const tmp = path.join(root, 'tmp');
    fs.mkdirSync(tmp, { recursive: true });
    const f = path.join(tmp, 'hehe-a.tmp');
    fs.writeFileSync(f, 'abcd');
    const fx = makeJunk(root);
    const bad = await fx.handlers.get(CH.FS.CLEAN_JUNK)({}, 'not-array', true);
    assert.strictEqual(bad.cleaned, 0);
    assert.ok(bad.errors[0].includes('路径数组'));
    const noScan = await fx.handlers.get(CH.FS.CLEAN_JUNK)({}, [f], true);
    assert.strictEqual(noScan.cleaned, 0);
    assert.ok(noScan.errors[0].includes('先执行扫描'));
    const old = new Date(Date.now() - 48 * 3600 * 1000);
    fs.utimesSync(f, old, old);
    await fx.handlers.get(CH.FS.SCAN_JUNK)({}, {});
    const outside = await fx.handlers.get(CH.FS.CLEAN_JUNK)({}, [path.join(root, 'nope.txt')], true);
    assert.strictEqual(outside.cleaned, 0);
    assert.ok(outside.errors[0].includes('不在本次扫描结果内'));
    const ok = await fx.handlers.get(CH.FS.CLEAN_JUNK)({}, [f], true);
    assert.strictEqual(ok.cleaned, 1);
    assert.strictEqual(ok.bytes, 4);
    assert.strictEqual(fs.existsSync(f), false);
  } finally {
    process.env.LOCALAPPDATA = oldEnv.L; process.env.SystemRoot = oldEnv.S; process.env.windir = oldEnv.W;
    cleanup(root);
  }
});

t('JUNK3 24 小时内使用过的本应用临时文件、非本应用文件名与路径闸门拒绝清理', async () => {
  const root = makeTmp();
  const oldEnv = { L: process.env.LOCALAPPDATA, S: process.env.SystemRoot, W: process.env.windir };
  try {
    process.env.LOCALAPPDATA = path.join(root, 'local');
    process.env.SystemRoot = path.join(root, 'win');
    process.env.windir = path.join(root, 'win');
    const tmp = path.join(root, 'tmp');
    fs.mkdirSync(tmp, { recursive: true });
    const fresh = path.join(tmp, 'hehe-fresh.tmp');
    fs.writeFileSync(fresh, '12345');
    const other = path.join(tmp, 'other.txt');
    fs.writeFileSync(other, 'x');
    const fx = makeJunk(root);
    await fx.handlers.get(CH.FS.SCAN_JUNK)({}, {});
    const r1 = await fx.handlers.get(CH.FS.CLEAN_JUNK)({}, [fresh], true);
    assert.strictEqual(r1.cleaned, 0);
    assert.ok(r1.errors[0].includes('24 小时内使用过'));
    /* 即使扫描缓存被伪造命中其他程序文件，也按 %TEMP% 白名单拒绝。 */
    const r2 = await fx.handlers.get(CH.FS.CLEAN_JUNK)({}, [other], true);
    assert.strictEqual(r2.cleaned, 0);
    /* 路径闸门拒绝时错误带出原因。 */
    const fx2 = makeJunk(root, { pathGuard: { checkDeletable: () => ({ code: 'PROTECTED', reason: '测试保护' }) } });
    const old = new Date(Date.now() - 48 * 3600 * 1000);
    fs.utimesSync(fresh, old, old);
    await fx2.handlers.get(CH.FS.SCAN_JUNK)({}, {});
    const r3 = await fx2.handlers.get(CH.FS.CLEAN_JUNK)({}, [fresh], true);
    assert.strictEqual(r3.cleaned, 0);
    assert.ok(r3.errors[0].includes('测试保护'));
    assert.strictEqual(fs.existsSync(fresh), true);
  } finally {
    process.env.LOCALAPPDATA = oldEnv.L; process.env.SystemRoot = oldEnv.S; process.env.windir = oldEnv.W;
    cleanup(root);
  }
});

t('JUNK4 keepRoot=false 拒绝删除目录本身，keepRoot=true 只清空目录内容并统计体积', async () => {
  const root = makeTmp();
  const oldEnv = { L: process.env.LOCALAPPDATA, S: process.env.SystemRoot, W: process.env.windir };
  try {
    const home = path.join(root, 'home');
    const dl = path.join(home, 'Downloads');
    fs.mkdirSync(dl, { recursive: true });
    const oldFile = path.join(dl, 'setup.exe');
    fs.writeFileSync(oldFile, Buffer.alloc(8, 1));
    const old = new Date(Date.now() - 48 * 3600 * 1000);
    fs.utimesSync(oldFile, old, old);
    process.env.LOCALAPPDATA = path.join(root, 'local');
    process.env.SystemRoot = path.join(root, 'win');
    process.env.windir = path.join(root, 'win');
    const tmp = path.join(root, 'tmp');
    const oldDir = path.join(tmp, 'hehe-olddir');
    fs.mkdirSync(oldDir, { recursive: true });
    fs.writeFileSync(path.join(oldDir, 'child.txt'), 'abc');
    const fx = makeJunk(root);
    const out = await fx.handlers.get(CH.FS.SCAN_JUNK)({}, {});
    const inst = out.find((x) => x.id === 'installers');
    assert.ok(inst, '应发现 Downloads 下深层安装包');
    assert.strictEqual(inst.defaultOff, true);
    assert.deepStrictEqual(inst.targets, [oldFile]);
    const okFile = await fx.handlers.get(CH.FS.CLEAN_JUNK)({}, inst.targets, true);
    assert.strictEqual(okFile.cleaned, 1);
    assert.strictEqual(okFile.bytes, 8);
    assert.strictEqual(fs.existsSync(oldFile), false);
    fs.utimesSync(oldDir, old, old);
    await fx.handlers.get(CH.FS.SCAN_JUNK)({}, {});
    const denied = await fx.handlers.get(CH.FS.CLEAN_JUNK)({}, [oldDir], false);
    assert.strictEqual(denied.cleaned, 0);
    assert.ok(denied.errors[0].includes('不支持删除根目录本身'));
    assert.strictEqual(fs.existsSync(path.join(oldDir, 'child.txt')), true);
    const ok = await fx.handlers.get(CH.FS.CLEAN_JUNK)({}, [oldDir], true);
    assert.strictEqual(ok.cleaned, 1);
    assert.strictEqual(ok.bytes, 3);
    assert.strictEqual(fs.existsSync(oldDir), true, 'keepRoot 不应删除目录');
    assert.strictEqual(fs.existsSync(path.join(oldDir, 'child.txt')), false);
  } finally {
    process.env.LOCALAPPDATA = oldEnv.L; process.env.SystemRoot = oldEnv.S; process.env.windir = oldEnv.W;
    cleanup(root);
  }
});

done();