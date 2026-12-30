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
    fs.mkdirSync(path.join(tmp, 'hehe-empty'));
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
    assert.strictEqual(temp.targets.length, 3, '空的本应用临时目录也要能被扫描到');
    assert.ok(temp.targets.some((p) => path.basename(p) === 'hehe-empty'));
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

t('JUNK4 keepRoot 只清空普通目录内容；%TEMP% 下本应用自己的临时目录整目录删除', async () => {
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
    const emptyDir = path.join(tmp, 'hehe-empty-dir');
    fs.mkdirSync(emptyDir, { recursive: true });
    const werDir = path.join(root, 'local', 'Microsoft', 'Windows', 'WER', 'Report1');
    fs.mkdirSync(werDir, { recursive: true });
    fs.writeFileSync(path.join(werDir, 'err.txt'), 'err');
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
    fs.utimesSync(emptyDir, old, old);
    await fx.handlers.get(CH.FS.SCAN_JUNK)({}, {});
    const denied = await fx.handlers.get(CH.FS.CLEAN_JUNK)({}, [oldDir], false);
    assert.strictEqual(denied.cleaned, 0);
    assert.ok(denied.errors[0].includes('不支持删除根目录本身'));
    assert.strictEqual(fs.existsSync(path.join(oldDir, 'child.txt')), true);
    const ok = await fx.handlers.get(CH.FS.CLEAN_JUNK)({}, [oldDir], true);
    assert.strictEqual(ok.cleaned, 1);
    assert.strictEqual(ok.bytes, 3);
    assert.strictEqual(fs.existsSync(oldDir), false, '本应用自己的临时目录应整目录删除');
    const okEmpty = await fx.handlers.get(CH.FS.CLEAN_JUNK)({}, [emptyDir], true);
    assert.strictEqual(okEmpty.cleaned, 1);
    assert.strictEqual(okEmpty.bytes, 0);
    assert.strictEqual(fs.existsSync(emptyDir), false, '空的临时目录也不能留下空壳');
    /* 普通缓存根目录（如 WER）仍遵守 keepRoot：只清空里面，目录本身保留 */
    const wer = out.find((x) => x.id === 'wer');
    assert.ok(wer, '应扫描到 WER 目录');
    const okWer = await fx.handlers.get(CH.FS.CLEAN_JUNK)({}, wer.targets, true);
    assert.strictEqual(okWer.cleaned, 1);
    assert.strictEqual(okWer.bytes, 3);
    assert.strictEqual(fs.existsSync(wer.path), true, 'keepRoot 不应删除缓存根目录本身');
    assert.strictEqual(fs.existsSync(path.join(werDir, 'err.txt')), false);
  } finally {
    process.env.LOCALAPPDATA = oldEnv.L; process.env.SystemRoot = oldEnv.S; process.env.windir = oldEnv.W;
    cleanup(root);
  }
});

t('JUNK5 缓存清理只按目录名匹配，名为 Cache 的普通文件绝不进清理目标', async () => {
  const root = makeTmp();
  const oldEnv = { L: process.env.LOCALAPPDATA, S: process.env.SystemRoot, W: process.env.windir };
  try {
    process.env.LOCALAPPDATA = path.join(root, 'local');
    process.env.SystemRoot = path.join(root, 'win');
    process.env.windir = path.join(root, 'win');
    const ud = path.join(root, 'local', 'Google', 'Chrome', 'User Data');
    const cacheDir = path.join(ud, 'Default', 'Cache');
    const codeCacheDir = path.join(ud, 'Default', 'Code Cache');
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.mkdirSync(codeCacheDir, { recursive: true });
    fs.writeFileSync(path.join(cacheDir, 'data_0'), Buffer.alloc(10, 1));
    fs.writeFileSync(path.join(codeCacheDir, 'js_0'), Buffer.alloc(5, 2));
    const trapFile = path.join(ud, 'Default', 'Extensions', 'abc', 'Cache');
    fs.mkdirSync(path.dirname(trapFile), { recursive: true });
    fs.writeFileSync(trapFile, 'do not delete');
    const fx = makeJunk(root);
    const out = await fx.handlers.get(CH.FS.SCAN_JUNK)({}, {});
    const chrome = out.find((x) => x.id === 'chrome');
    assert.ok(chrome, '应扫描到 Chrome 缓存目录');
    assert.ok(chrome.targets.includes(cacheDir));
    assert.ok(chrome.targets.includes(codeCacheDir));
    assert.ok(!chrome.targets.includes(trapFile), '名为 Cache 的普通文件不能当缓存目录清理');
    assert.strictEqual(chrome.files, 2);
    assert.strictEqual(fs.existsSync(trapFile), true);
  } finally {
    process.env.LOCALAPPDATA = oldEnv.L; process.env.SystemRoot = oldEnv.S; process.env.windir = oldEnv.W;
    cleanup(root);
  }
});

t('JUNK6 目录清理部分失败时只统计真正释放的字节，且不谎报完成', async () => {
  const root = makeTmp();
  const oldEnv = { L: process.env.LOCALAPPDATA, S: process.env.SystemRoot, W: process.env.windir };
  try {
    process.env.LOCALAPPDATA = path.join(root, 'local');
    process.env.SystemRoot = path.join(root, 'win');
    process.env.windir = path.join(root, 'win');
    /* 用 WER 缓存根目录走通用 keepRoot 路径（%TEMP% 下 hehe-* 临时目录会被整目录删除，不走部分失败统计） */
    const dir = path.join(root, 'local', 'Microsoft', 'Windows', 'WER');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'free.bin'), Buffer.alloc(5, 1));
    fs.writeFileSync(path.join(dir, 'locked.bin'), Buffer.alloc(10, 2));
    const realFsp = fs.promises;
    const fspProxy = new Proxy(realFsp, {
      get(target, prop) {
        if (prop === 'rm') {
          return async (p, opts) => {
            if (String(p).endsWith('locked.bin')) throw Object.assign(new Error('EBUSY: locked'), { code: 'EBUSY' });
            return target.rm(p, opts);
          };
        }
        const v = target[prop];
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
    const fx = makeJunk(root, { fsp: fspProxy });
    await fx.handlers.get(CH.FS.SCAN_JUNK)({}, {});
    const r = await fx.handlers.get(CH.FS.CLEAN_JUNK)({}, [dir], true);
    assert.strictEqual(r.cleaned, 0, '有子项没删掉不能计为已完整清理');
    assert.strictEqual(r.bytes, 5, '只应统计真正释放的 5 字节，不能把 locked.bin 也算进去');
    assert.strictEqual(r.errors.length, 1);
    assert.ok(/locked\.bin/.test(r.errors[0]));
    assert.strictEqual(fs.existsSync(path.join(dir, 'locked.bin')), true);
    assert.strictEqual(fs.existsSync(path.join(dir, 'free.bin')), false);
  } finally {
    process.env.LOCALAPPDATA = oldEnv.L; process.env.SystemRoot = oldEnv.S; process.env.windir = oldEnv.W;
    cleanup(root);
  }
});

t('JUNK7 扫描期间消失的文件不会留在清理目标里；缩略图只匹配 thumbcache*.db', async () => {
  const root = makeTmp();
  const oldEnv = { L: process.env.LOCALAPPDATA, S: process.env.SystemRoot, W: process.env.windir };
  try {
    process.env.LOCALAPPDATA = path.join(root, 'local');
    process.env.SystemRoot = path.join(root, 'win');
    process.env.windir = path.join(root, 'win');
    const dl = path.join(root, 'home', 'Downloads');
    fs.mkdirSync(dl, { recursive: true });
    const realFile = path.join(dl, 'real.exe');
    const goneFile = path.join(dl, 'gone.exe');
    fs.writeFileSync(realFile, Buffer.alloc(7, 1));
    fs.writeFileSync(goneFile, Buffer.alloc(99, 2));
    const exp = path.join(root, 'local', 'Microsoft', 'Windows', 'Explorer');
    fs.mkdirSync(exp, { recursive: true });
    const thumb = path.join(exp, 'thumbcache_1.db');
    fs.writeFileSync(thumb, Buffer.alloc(6, 3));
    fs.writeFileSync(path.join(exp, 'thumbcache_note.txt'), 'keep');
    const realFsp = fs.promises;
    const fspProxy = new Proxy(realFsp, {
      get(target, prop) {
        if (prop === 'stat') {
          return async (p, opts) => {
            if (String(p).endsWith('gone.exe')) throw Object.assign(new Error('ENOENT: gone'), { code: 'ENOENT' });
            return target.stat(p, opts);
          };
        }
        const v = target[prop];
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
    const fx = makeJunk(root, { fsp: fspProxy });
    const out = await fx.handlers.get(CH.FS.SCAN_JUNK)({}, {});
    const inst = out.find((x) => x.id === 'installers');
    assert.ok(inst);
    assert.deepStrictEqual(inst.targets, [realFile], '扫描期间消失的 gone.exe 不应留在目标里');
    assert.strictEqual(inst.files, 1);
    assert.strictEqual(inst.size, 7);
    const th = out.find((x) => x.id === 'thumb');
    assert.ok(th);
    assert.deepStrictEqual(th.targets, [thumb]);
    assert.strictEqual(th.files, 1);
  } finally {
    process.env.LOCALAPPDATA = oldEnv.L; process.env.SystemRoot = oldEnv.S; process.env.windir = oldEnv.W;
    cleanup(root);
  }
});

done();