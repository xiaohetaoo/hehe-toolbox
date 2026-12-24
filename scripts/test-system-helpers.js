'use strict';
/* main/system-helpers 行为测试：命令执行与编码/非零退出语义、路径存在与不重名目标、同盘改名与 EXDEV 跨盘文件/目录搬运的完整性保底。 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { t, done } = require('./lib/harness');
const helpers = require('../main/system-helpers');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-syshelp-'));
process.on('exit', () => { try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) {} });
const node = process.execPath;
function exdev() { const e = new Error('cross-device link not permitted'); e.code = 'EXDEV'; return e; }
let exdevChain = Promise.resolve();
function serial(fn) { const run = exdevChain.then(fn, fn); exdevChain = run.catch(() => {}); return run; }

t('SH1 runCmd 返回 stdout/退出码，支持 UTF-8 与 GBK 解码、非零码拒绝或放行', async () => {
  const ok = await helpers.runCmd(node, ['-e', 'process.stdout.write("hello-命令")'], { timeout: 10000 });
  assert.strictEqual(ok.code, 0);
  assert.strictEqual(ok.stdout, 'hello-命令');
  assert.strictEqual(ok.timedOut, false);
  const gbk = await helpers.runCmd(node, ['-e', 'process.stdout.write(Buffer.from([0xd6,0xd0]))'], { timeout: 10000, encoding: 'gbk' });
  assert.strictEqual(gbk.stdout, '中');
  await assert.rejects(() => helpers.runCmd(node, ['-e', 'process.exit(7)'], { timeout: 10000 }), (e) => e.code === 7 || e.code === '7' || /7/.test(String(e.code)));
  const soft = await helpers.runCmd(node, ['-e', 'process.stderr.write("bad");process.exit(3)'], { timeout: 10000, allowNonZero: true });
  assert.strictEqual(soft.code, 3);
  assert.ok(soft.stderr.includes('bad'));
});

t('SH2 pathExists 区分存在/不存在；uniqueTarget 生成不重名目标且不放行越界相对路径', async () => {
  const dir = path.join(root, 'unique'); fs.mkdirSync(dir, { recursive: true });
  const base = path.join(dir, 'a.txt');
  assert.strictEqual(await helpers.pathExists(base), false);
  fs.writeFileSync(base, '0');
  assert.strictEqual(await helpers.pathExists(base), true);
  fs.writeFileSync(path.join(dir, 'a(1).txt'), '1');
  fs.writeFileSync(path.join(dir, 'a(2).txt'), '2');
  const t3 = await helpers.uniqueTarget(dir, 'a.txt');
  assert.strictEqual(t3, path.join(dir, 'a(3).txt'));
  await assert.rejects(() => helpers.uniqueTarget(dir, '..\\escape.txt'));
});

t('SH3 moveFile 同盘直接 rename，源文件消失且目标内容一致', async () => {
  const dir = path.join(root, 'same'); fs.mkdirSync(dir, { recursive: true });
  const src = path.join(dir, 's.txt'), dst = path.join(dir, 'd.txt');
  fs.writeFileSync(src, 'payload');
  const r = await helpers.moveFile(src, dst);
  assert.deepStrictEqual(r, { moved: true, copied: false });
  assert.ok(!fs.existsSync(src));
  assert.strictEqual(await fs.promises.readFile(dst, 'utf8'), 'payload');
});

t('SH4 moveFile EXDEV 文件搬运：复制成功后删源；源删除失败时保留源并标记 srcLeftBehind', () => serial(async () => {
  const dir = path.join(root, 'exdev-file'); fs.mkdirSync(dir, { recursive: true });
  const origRename = fs.promises.rename;
  const origRm = fs.promises.rm;
  try {
    fs.promises.rename = async () => { throw exdev(); };
    const src = path.join(dir, 's.bin'), dst = path.join(dir, 'd.bin');
    fs.writeFileSync(src, Buffer.alloc(120, 7));
    const ok = await helpers.moveFile(src, dst);
    assert.deepStrictEqual(ok, { moved: true, copied: true, srcLeftBehind: false });
    assert.ok(!fs.existsSync(src));
    assert.strictEqual(fs.statSync(dst).size, 120);

    const src2 = path.join(dir, 'keep.bin'), dst2 = path.join(dir, 'keep-copy.bin');
    fs.writeFileSync(src2, 'abc');
    fs.promises.rm = async (p, opts) => {
      if (path.resolve(String(p)) === path.resolve(src2)) throw new Error('locked');
      return origRm.call(fs.promises, p, opts);
    };
    const left = await helpers.moveFile(src2, dst2);
    assert.deepStrictEqual(left, { moved: true, copied: true, srcLeftBehind: true });
    assert.ok(fs.existsSync(src2), '目标已就位但源删不掉时源必须保留');
    assert.ok(fs.existsSync(dst2));
  } finally {
    fs.promises.rename = origRename;
    fs.promises.rm = origRm;
  }
}));

t('SH5 moveFile EXDEV 文件复制不完整时报错、删除半成品且源保持不动', () => serial(async () => {
  const dir = path.join(root, 'exdev-partial'); fs.mkdirSync(dir, { recursive: true });
  const origRename = fs.promises.rename;
  const origCopy = fs.promises.copyFile;
  try {
    fs.promises.rename = async () => { throw exdev(); };
    fs.promises.copyFile = async (_s, dst) => { fs.writeFileSync(dst, 'x'); };
    const src = path.join(dir, 'source.bin'), dst = path.join(dir, 'dest.bin');
    fs.writeFileSync(src, Buffer.alloc(50, 1));
    await assert.rejects(() => helpers.moveFile(src, dst), /复制后大小不符/);
    assert.ok(!fs.existsSync(dst), '半成品目标必须删除');
    assert.strictEqual(fs.statSync(src).size, 50, '源文件不得被动');
  } finally {
    fs.promises.rename = origRename;
    fs.promises.copyFile = origCopy;
  }
}));

t('SH6 moveFile EXDEV 目录递归搬运并删除源目录', () => serial(async () => {
  const dir = path.join(root, 'exdev-dir'); fs.mkdirSync(dir, { recursive: true });
  const origRename = fs.promises.rename;
  try {
    fs.promises.rename = async () => { throw exdev(); };
    const src = path.join(dir, 'srcdir'), dst = path.join(dir, 'dstdir');
    fs.mkdirSync(path.join(src, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(src, 'sub', 'x.txt'), 'nested');
    const r = await helpers.moveFile(src, dst);
    assert.deepStrictEqual(r, { moved: true, copied: true, srcLeftBehind: false });
    assert.ok(!fs.existsSync(src));
    assert.strictEqual(await fs.promises.readFile(path.join(dst, 'sub', 'x.txt'), 'utf8'), 'nested');
  } finally {
    fs.promises.rename = origRename;
  }
}));

t('SH7 isOwnTempName 与 PS_PATH_BATCH 导出契约保持', () => {
  assert.strictEqual(typeof helpers.isOwnTempName, 'function');
  assert.strictEqual(helpers.PS_PATH_BATCH, 60);
  assert.strictEqual(helpers.isOwnTempName('normal-user-file.txt'), false);
});

done();
