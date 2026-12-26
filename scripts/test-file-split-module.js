'use strict';
/* fs-ops-split 行为测试：真实临时目录验证分片、排他创建、清单与合并，不触碰用户文件。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createSuite, assert } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const CH = require('../lib/channels').CHANNELS;
const pathGuard = require('../lib/path-guard');
const fsOps = require('../lib/fs-ops');
const { registerFsSplit } = require('../ipc/fs-ops-split');

function makeTmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-split-test-')); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {} }

function makeSplit(opts = {}) {
  const handlers = new Map();
  const events = [];
  let seq = 0;
  const jobs = new Map();
  registerFsSplit({
    handle: (ch, fn) => handlers.set(ch, fn),
    CH,
    ctx: { nextJobSeq: () => ++seq },
    jobs,
    setLatestCancelable: () => {},
    pathGuard,
    fsp: fs.promises,
    fs,
    path,
    send: (ch, data) => events.push({ ch, data }),
    writeFileAtomic: opts.writeFileAtomic || (async (p, content, enc) => { await fs.promises.writeFile(p, content, enc); }),
    fsOps,
  });
  return { handlers, events, jobs };
}

t('SPLIT1 分片生成排他分片与清单，合并按清单还原内容并给出真实体积', async () => {
  const root = makeTmp();
  try {
    const src = path.join(root, 'big.bin');
    const data = Buffer.alloc(2 * 1024 * 1024 + 128 * 1024, 7);
    fs.writeFileSync(src, data);
    const outDir = path.join(root, 'parts');
    const fx = makeSplit();
    const r = await fx.handlers.get(CH.FS.SPLIT_FILE)({}, src, 1, outDir);
    assert.strictEqual(r.parts, 3);
    assert.strictEqual(r.chunkSize, 1024 * 1024);
    assert.strictEqual(path.basename(r.manifestPath), 'big.bin.manifest.hehe.json');
    const man = JSON.parse(await fs.promises.readFile(r.manifestPath, 'utf8'));
    assert.deepStrictEqual(man, { tool: 'hehe-split', name: 'big.bin', size: data.length, chunkSize: 1024 * 1024, parts: 3 });
    assert.strictEqual(fs.statSync(path.join(outDir, 'big.bin.part1')).size, 1024 * 1024);
    assert.strictEqual(fs.statSync(path.join(outDir, 'big.bin.part2')).size, 1024 * 1024);
    assert.strictEqual(fs.statSync(path.join(outDir, 'big.bin.part3')).size, 128 * 1024);
    assert.ok(fx.events.some((e) => e.data && e.data.kind === 'split' && e.data.done === e.data.total));
    const merged = await fx.handlers.get(CH.FS.MERGE_PARTS)({}, path.join(outDir, 'big.bin.part1'));
    assert.strictEqual(merged.outPath, path.join(outDir, 'big.merged.bin'));
    assert.strictEqual(merged.size, data.length);
    assert.strictEqual(merged.parts, 3);
    assert.ok((await fs.promises.readFile(merged.outPath)).equals(data));
    assert.ok(fx.events.some((e) => e.data && e.data.kind === 'merge' && e.data.done === data.length));
  } finally { cleanup(root); }
});

t('SPLIT2 已有同名分片时排他创建拒绝覆盖并清掉本次半成品，原分片不受损', async () => {
  const root = makeTmp();
  try {
    const src = path.join(root, 'a.bin');
    fs.writeFileSync(src, Buffer.alloc(2 * 1024 * 1024 + 10, 3));
    const outDir = path.join(root, 'parts');
    fs.mkdirSync(outDir);
    const existing = path.join(outDir, 'a.bin.part2');
    fs.writeFileSync(existing, 'KEEP');
    const fx = makeSplit();
    await assert.rejects(() => fx.handlers.get(CH.FS.SPLIT_FILE)({}, src, 1, outDir), /已存在同名分片/);
    assert.strictEqual(await fs.promises.readFile(existing, 'utf8'), 'KEEP');
    assert.strictEqual(fs.existsSync(path.join(outDir, 'a.bin.part1')), false, '本次新建的半成品应清理');
    assert.strictEqual(fs.existsSync(path.join(outDir, 'a.bin.manifest.hehe.json')), false);
    await assert.rejects(() => fx.handlers.get(CH.FS.SPLIT_FILE)({}, src, 0, outDir), /分片大小无效/);
    await assert.rejects(() => fx.handlers.get(CH.FS.SPLIT_FILE)({}, '', 1, outDir), /源文件路径不能为空/);
    await assert.rejects(() => fx.handlers.get(CH.FS.SPLIT_FILE)({}, src, 1, ''), /分片输出目录不能为空/);
  } finally { cleanup(root); }
});

t('SPLIT3 合并拒绝缺片、损坏清单与非法数量，默认输出名冲突时自动编号', async () => {
  const root = makeTmp();
  try {
    const src = path.join(root, 'b.bin');
    fs.writeFileSync(src, Buffer.alloc(1024 * 1024 + 5, 1));
    const outDir = path.join(root, 'p');
    const fx = makeSplit();
    await fx.handlers.get(CH.FS.SPLIT_FILE)({}, src, 1, outDir);
    fs.writeFileSync(path.join(outDir, 'b.merged.bin'), 'occupied');
    const r1 = await fx.handlers.get(CH.FS.MERGE_PARTS)({}, path.join(outDir, 'b.bin.manifest.hehe.json'));
    assert.strictEqual(path.basename(r1.outPath), 'b.merged(1).bin');
    assert.strictEqual(r1.size, 1024 * 1024 + 5);
    assert.strictEqual(await fs.promises.readFile(path.join(outDir, 'b.merged.bin'), 'utf8'), 'occupied');
    fs.unlinkSync(path.join(outDir, 'b.bin.part2'));
    await assert.rejects(() => fx.handlers.get(CH.FS.MERGE_PARTS)({}, path.join(outDir, 'b.bin.part1')), /分片不完整/);
    await assert.rejects(() => fx.handlers.get(CH.FS.MERGE_PARTS)({}, path.join(root, 'no.manifest.hehe.json')), /找不到清单文件/);
    const badManifest = path.join(outDir, 'bad.manifest.hehe.json');
    fs.writeFileSync(badManifest, '{bad');
    await assert.rejects(() => fx.handlers.get(CH.FS.MERGE_PARTS)({}, badManifest), /清单文件损坏/);
    fs.writeFileSync(badManifest, JSON.stringify({ tool: 'other' }));
    await assert.rejects(() => fx.handlers.get(CH.FS.MERGE_PARTS)({}, badManifest), /清单文件无效/);
    fs.writeFileSync(badManifest, JSON.stringify({ tool: 'hehe-split', name: 'x', parts: 0, size: 1 }));
    await assert.rejects(() => fx.handlers.get(CH.FS.MERGE_PARTS)({}, badManifest), /分片数量非法/);
    await assert.rejects(() => fx.handlers.get(CH.FS.MERGE_PARTS)({}, path.join(root, 'b.bin.txt')), /请选择分片文件/);
  } finally { cleanup(root); }
});

t('SPLIT4 分片数达到两位时补零宽度随分片数增长，按 part01…part10 命名并可合并还原', async () => {
  const root = makeTmp();
  try {
    const src = path.join(root, 'ten.bin');
    const data = Buffer.alloc(9 * 1024 * 1024 + 512 * 1024, 5);
    fs.writeFileSync(src, data);
    const outDir = path.join(root, 'parts');
    const fx = makeSplit();
    const r = await fx.handlers.get(CH.FS.SPLIT_FILE)({}, src, 1, outDir);
    assert.strictEqual(r.parts, 10);
    const man = JSON.parse(await fs.promises.readFile(r.manifestPath, 'utf8'));
    assert.strictEqual(man.parts, 10);
    assert.strictEqual(fs.statSync(path.join(outDir, 'ten.bin.part01')).size, 1024 * 1024);
    assert.strictEqual(fs.statSync(path.join(outDir, 'ten.bin.part10')).size, 512 * 1024);
    assert.strictEqual(fs.existsSync(path.join(outDir, 'ten.bin.part1')), false);
    const merged = await fx.handlers.get(CH.FS.MERGE_PARTS)({}, path.join(outDir, 'ten.bin.part10'));
    assert.strictEqual(merged.size, data.length);
    assert.ok((await fs.promises.readFile(merged.outPath)).equals(data));
  } finally { cleanup(root); }
});

t('SPLIT5 清单写入失败时清理本次全部已写分片，不留下孤儿分片或半截清单', async () => {
  const root = makeTmp();
  try {
    const src = path.join(root, 'c.bin');
    fs.writeFileSync(src, Buffer.alloc(2 * 1024 * 1024 + 7, 9));
    const outDir = path.join(root, 'parts');
    const fx = makeSplit({ writeFileAtomic: async () => { throw new Error('模拟清单写入失败'); } });
    await assert.rejects(() => fx.handlers.get(CH.FS.SPLIT_FILE)({}, src, 1, outDir), /模拟清单写入失败/);
    const left = fs.readdirSync(outDir);
    assert.deepStrictEqual(left, [], '失败后输出目录应不残留分片或清单');
  } finally { cleanup(root); }
});

done();