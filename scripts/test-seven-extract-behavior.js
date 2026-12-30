'use strict';
/* seven-zip 解压行为测试：真实 staging/合并/回滚流程，替代仅抽源码的旧断言。 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createSuite } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const register = require('../ipc/seven-zip');
const CH = require('../lib/channels').CHANNELS;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-seven-extract-'));
process.on('exit', () => { try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) {} });

function listing(files) {
  return files.map(([name, size, isDir]) => isDir
    ? `Path = ${name}\nFolder = +\nSize = 0\nAttributes = D`
    : `Path = ${name}\nSize = ${size}\nAttributes = A`).join('\n\n') + '\n\n';
}
function makeCtx(opts = {}) {
  const handlers = new Map();
  let idx = 0;
  const ctx = {
    handle(ch, fn) { handlers.set(ch, fn); },
    runCmd: async (bin, args) => {
      if (args[0] === 'l') {
        if (opts.listFail) return { code: 1, stdout: '', stderr: opts.listFail };
        return { code: 0, stdout: opts.listing || listing([['a.txt', 3]]), stderr: '' };
      }
      if (opts.extractFail) return { code: 2, stdout: '', stderr: opts.extractFail };
      const outArg = args.find((x) => x.startsWith('-o'));
      const staging = outArg.slice(2);
      idx++;
      const scenario = opts.scenario || (() => {});
      scenario(staging, idx);
      return { code: 0, stdout: '', stderr: '' };
    },
  };
  register(ctx);
  return handlers;
}
async function newArchive(name) {
  const p = path.join(root, name);
  fs.writeFileSync(p, Buffer.alloc(100, 1));
  return p;
}
function stubExtract(scenario, failMsg) {
  const ap = require('../lib/archive-process');
  const orig = ap.extractLimited;
  ap.extractLimited = async (_bin, _args, o) => {
    if (failMsg) return { code: 2, stdout: '', stderr: failMsg };
    if (scenario) scenario(o.root);
    return { code: 0, stdout: '', stderr: '' };
  };
  return () => { ap.extractLimited = orig; };
}
t('SX1 解压成功：staging 合并到目标目录、目录结构保留、临时目录清理', async () => {
  const handlers = makeCtx({
    listing: listing([['dir', 0, true], ['dir/a.txt', 3]]),
    scenario: (staging) => { fs.mkdirSync(path.join(staging, 'dir'), { recursive: true }); fs.writeFileSync(path.join(staging, 'dir', 'a.txt'), 'abc'); },
  });
  const restore = stubExtract((s) => { fs.mkdirSync(path.join(s, 'dir'), { recursive: true }); fs.writeFileSync(path.join(s, 'dir', 'a.txt'), 'abc'); });
  try {
  const archive = await newArchive('ok.7z');
  const out = path.join(root, 'out-ok');
  const r = await handlers.get(CH.SEVEN.EXTRACT)(null, { archive, outDir: out });
  assert.strictEqual(r.outDir, out);
  assert.strictEqual(r.entries, 1);
  assert.strictEqual(await fs.promises.readFile(path.join(out, 'dir', 'a.txt'), 'utf8'), 'abc');
  assert.ok(!fs.readdirSync(out).some((n) => n.startsWith('.hehe-')), 'staging 必须清理');
  } finally { restore(); }
});

t('SX2 uniqueOutDir 复用已有目录的编号名；参数校验/受保护目录/编号耗尽均拒绝', async () => {
  const handlers = makeCtx({
    listing: listing([['a.txt', 3]]),
    scenario: (staging) => { fs.writeFileSync(path.join(staging, 'a.txt'), 'abc'); },
  });
  const restore = stubExtract((s) => { fs.writeFileSync(path.join(s, 'a.txt'), 'abc'); });
  try {
  const archive = await newArchive('unique.7z');
  const base = path.join(root, 'u-out');
  fs.mkdirSync(base, { recursive: true }); fs.mkdirSync(base + ' (1)', { recursive: true });
  const r = await handlers.get(CH.SEVEN.EXTRACT)(null, { archive, outDir: base, uniqueOutDir: true });
  assert.strictEqual(r.outDir, base + ' (2)');
  assert.ok(fs.existsSync(path.join(base + ' (2)', 'a.txt')));
  const ex = handlers.get(CH.SEVEN.EXTRACT);
  await assert.rejects(() => ex(null, undefined), /解压目标目录不能为空/);
  await assert.rejects(() => ex(null, { archive, outDir: 'C:\\Windows\\System32' }), /受保护|PROTECTED/i);
  const full = path.join(root, 'u-full');
  fs.mkdirSync(full, { recursive: true });
  for (let i = 1; i <= 100; i++) fs.mkdirSync(full + ' (' + i + ')', { recursive: true });
  await assert.rejects(() => ex(null, { archive, outDir: full, uniqueOutDir: true }), /不重名/);
  } finally { restore(); }
});

t('SX3 列表失败、解压失败、清理阶段异常与密码脱敏', async () => {
  const archive = await newArchive('fail.7z');
  const lf = makeCtx({ listFail: 'damaged' });
  await assert.rejects(() => lf.get(CH.SEVEN.EXTRACT)(null, { archive, outDir: path.join(root, 'o-lf') }), /无法读取压缩包目录：damaged/);
  const restore = stubExtract(null, 'crc error');
  try {
  const ef = makeCtx({ extractFail: 'crc error' });
  await assert.rejects(() => ef.get(CH.SEVEN.EXTRACT)(null, { archive, outDir: path.join(root, 'o-ef') }), /解压失败：crc error/);
  assert.strictEqual(fs.existsSync(path.join(root, 'o-ef')), false, '失败回滚必须把本次新建的空输出目录也回收掉');
  } finally { restore(); }
  const h = new Map();
  register({ handle: (c, f) => h.set(c, f), runCmd: async () => { throw Object.assign(new Error('spawn -- -pLeak123'), { code: 'EACCES' }); } });
  await assert.rejects(() => h.get(CH.SEVEN.EXTRACT)(null, { archive, outDir: path.join(root, 'o-leak'), password: 'Leak123' }),
    (e) => e.code === 'EACCES' && !e.message.includes('Leak123'));
});

t('SX4 预检回滚：大小不一致与符号链接都必须拒绝且不污染目标', async () => {
  const archive = await newArchive('verify.7z');
  const restore = stubExtract((s) => { fs.writeFileSync(path.join(s, 'a.txt'), 'ab'); });
  try {
  const mismatch = makeCtx({
    listing: listing([['a.txt', 3]]),
    scenario: (staging) => { fs.writeFileSync(path.join(staging, 'a.txt'), 'ab'); },
  });
  await assert.rejects(() => mismatch.get(CH.SEVEN.EXTRACT)(null, { archive, outDir: path.join(root, 'o-mis') }), /清单或大小与预检不一致/);
  restore();
  } catch (e) { restore(); throw e; }
  const restoreSym = stubExtract((s) => { fs.writeFileSync(path.join(s, 'a.txt'), 'abc'); fs.symlinkSync(root, path.join(s, 'link'), 'junction'); });
  try {
  const sym = makeCtx({
    listing: listing([['a.txt', 3]]),
    scenario: (staging) => {
      fs.writeFileSync(path.join(staging, 'a.txt'), 'abc');
      fs.symlinkSync(root, path.join(staging, 'link'), 'junction');
    },
  });
  await assert.rejects(() => sym.get(CH.SEVEN.EXTRACT)(null, { archive, outDir: path.join(root, 'o-sym') }), /符号链接|SYMLINK|预检/);
  const outSym = path.join(root, 'o-sym');
  assert.ok(!fs.existsSync(outSym) || fs.readdirSync(outSym).length === 0);
  } finally { restoreSym(); }
});

t('SX6 已存在的输出目录：成功保留复用，失败回滚不删用户原有目录', async () => {
  const archive = await newArchive('exist.7z');
  const out = path.join(root, 'o-exist');
  fs.mkdirSync(out, { recursive: true });
  let restore = stubExtract((s) => { fs.mkdirSync(path.join(s, 'dir'), { recursive: true }); fs.writeFileSync(path.join(s, 'dir', 'a.txt'), 'abc'); });
  try {
    const h = makeCtx({ listing: listing([['dir', 0, true], ['dir/a.txt', 3]]) });
    const r = await h.get(CH.SEVEN.EXTRACT)(null, { archive, outDir: out });
    assert.strictEqual(r.outDir, out);
    assert.strictEqual(await fs.promises.readFile(path.join(out, 'dir', 'a.txt'), 'utf8'), 'abc');
    restore();
    const out2 = path.join(root, 'o-exist-fail');
    fs.mkdirSync(out2, { recursive: true });
    restore = stubExtract(null, 'crc boom');
    await assert.rejects(() => h.get(CH.SEVEN.EXTRACT)(null, { archive, outDir: out2 }), /解压失败：crc boom/);
    assert.strictEqual(fs.existsSync(out2), true, '用户原有目录失败时不能被回滚删除');
    assert.deepStrictEqual(fs.readdirSync(out2), []);
  } finally { restore(); }
});

t('SX5 合并中途失败：已搬出文件搬回、占位清理、新建目录回收与回滚异常兜底', async () => {
  const archive = await newArchive('merge.7z');
  const two = listing([['a.txt', 3], ['b.txt', 3]]);
  const out = path.join(root, 'o-merge');
  const restore = stubExtract((s) => { fs.writeFileSync(path.join(s, 'a.txt'), 'aaa'); fs.writeFileSync(path.join(s, 'b.txt'), 'bbb'); });
  const origOpen = fs.promises.open, origRename = fs.promises.rename;
  let opens = 0;
  try {
    const h = makeCtx({
      listing: two,
      scenario: (staging) => { fs.writeFileSync(path.join(staging, 'a.txt'), 'aaa'); fs.writeFileSync(path.join(staging, 'b.txt'), 'bbb'); },
    });
    fs.promises.open = async (p, ...rest) => {
      if (path.extname(String(p)) === '.txt') { opens++; if (opens >= 2) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); }
      return origOpen.call(fs.promises, p, ...rest);
    };
    await assert.rejects(() => h.get(CH.SEVEN.EXTRACT)(null, { archive, outDir: out }), /disk full/);
    assert.ok(!fs.existsSync(out) || fs.readdirSync(out).length === 0, '已搬出的 a.txt 应搬回并随 staging 清理');
    fs.promises.open = origOpen;
    opens = 0;
    fs.promises.rename = async (src, dst) => {
      if (path.basename(String(dst)) === 'a.txt' && !String(src).includes('.hehe-')) throw new Error('rollback rename blocked');
      return origRename.call(fs.promises, src, dst);
    };
    let open2 = 0;
    fs.promises.open = async (p, ...rest) => {
      if (path.extname(String(p)) === '.txt') { open2++; if (open2 >= 2) throw new Error('merge failed'); }
      return origOpen.call(fs.promises, p, ...rest);
    };
    const out2 = path.join(root, 'o-merge-keep');
    await assert.rejects(() => h.get(CH.SEVEN.EXTRACT)(null, { archive, outDir: out2 }), /merge failed/);
    assert.ok(fs.existsSync(path.join(out2, 'a.txt')), '搬不回去的文件保留在目标目录');
  } finally {
    fs.promises.open = origOpen; fs.promises.rename = origRename; restore();
  }
});
done();
