'use strict';
/* 批量 stat（lib/stat-batch.js）与目录体积（lib/dir-size.js）的行为契约。
 *
 * 这两块是 R242 提速的核心：walkDir / dirSizeFast / fs:list / 查重收尾
 * 都换成了「有界并发 stat」。并发本身没有可观察输出，所以测试钉的是
 * **语义必须与串行版逐条一致**：
 *   · 结果按入参顺序（Map 插入序）；
 *   · 单个 stat 失败：statSizes 记 0、statEach 记 null，都不抛；
 *   · 并发数被夹在 1..64，默认 16，永远不会无限并发；
 *   · dirSizeFast 不跟随符号链接、文件目标直接返回、maxFiles 截断语义不变。
 */
const assert = require('assert');
const path = require('path');
const { t, done } = require('./lib/harness');
const { statSizes, statEach, DEFAULT_CONCURRENCY } = require('../lib/stat-batch');
const { makeDirSize } = require('../lib/dir-size');
const { buildDirEntries } = require('../lib/dir-entries');

/* 假 fsp：stat 过程中记录同时在飞的请求数，用来验证并发确实有上限。
 * 用 await Promise.resolve() 让出一次微任务，足以让同一批的调用全部进场。 */
function makeFakeFsp(map) {
  const gauge = { cur: 0, max: 0, calls: 0 };
  return {
    gauge,
    fsp: {
      stat: async (p) => {
        gauge.calls++;
        gauge.cur++;
        if (gauge.cur > gauge.max) gauge.max = gauge.cur;
        await Promise.resolve();
        gauge.cur--;
        if (!(p in map)) { const e = new Error('ENOENT: ' + p); e.code = 'ENOENT'; throw e; }
        return map[p];
      },
    },
  };
}

const statOf = (size, extra) => Object.assign({ size, mtimeMs: size * 10, isFile: () => false, isDirectory: () => true }, extra);

t('SB1 statSizes 按入参顺序返回，失败记 0', async () => {
  const { fsp } = makeFakeFsp({ a: statOf(10), b: statOf(20), d: statOf(40) });
  const r = await statSizes(fsp, ['a', 'missing', 'b', 'd']);
  assert.deepStrictEqual([...r.keys()], ['a', 'missing', 'b', 'd'], 'Map 顺序必须与入参一致');
  assert.deepStrictEqual([...r.values()], [10, 0, 20, 40], '读不到的文件按 0 计，不能抛');
});

t('SB2 statEach 返回完整 Stat，失败记 null（区分 0 字节与读不到）', async () => {
  const { fsp } = makeFakeFsp({ a: { size: 0, mtimeMs: 5, isDirectory: false } });
  const r = await statEach(fsp, ['a', 'gone']);
  assert.strictEqual(r.get('a').mtimeMs, 5);
  assert.strictEqual(r.get('a').isDirectory, false);
  assert.strictEqual(r.get('gone'), null);
  assert.ok(r.has('gone'), '失败项也要有键，调用方按 key 取');
});

t('SB3 默认并发是 16，且永远不会超过上限', async () => {
  const map = {};
  const paths = [];
  for (let i = 0; i < 64; i++) { const p = 'p' + i; paths.push(p); map[p] = statOf(i); }
  const { fsp, gauge } = makeFakeFsp(map);
  await statSizes(fsp, paths);
  assert.strictEqual(DEFAULT_CONCURRENCY, 16);
  assert.strictEqual(gauge.max, 16, '64 个路径应被切成 4 批 × 16');
  assert.strictEqual(gauge.calls, 64);
});

t('SB4 并发参数被夹在 1..64', async () => {
  const map = {};
  const paths = [];
  for (let i = 0; i < 30; i++) { const p = 'q' + i; paths.push(p); map[p] = statOf(i); }
  const a = makeFakeFsp(map);
  await statSizes(a.fsp, paths, 0);
  assert.strictEqual(a.gauge.max, 1, '0 应夹到 1（串行）');
  const b = makeFakeFsp(map);
  await statSizes(b.fsp, paths, 1000);
  assert.ok(b.gauge.max <= 64, '超过 64 要夹到 64，实际 ' + b.gauge.max);
  const c = makeFakeFsp(map);
  await statSizes(c.fsp, paths, 'abc');
  assert.strictEqual(c.gauge.max, DEFAULT_CONCURRENCY, '非数字回退默认值');
});

t('SB5 空列表不触发任何 stat', async () => {
  const { fsp, gauge } = makeFakeFsp({});
  assert.strictEqual((await statSizes(fsp, [])).size, 0);
  assert.strictEqual((await statEach(fsp, null)).size, 0);
  assert.strictEqual(gauge.calls, 0);
});

/* 目录体积：用假 readdir/stat 拼一棵树，不碰真实磁盘 */
function makeTreeFsp(tree, stats) {
  const { fsp, gauge } = makeFakeFsp(stats);
  return {
    gauge,
    fsp: Object.assign({}, fsp, {
      readdir: async (p) => {
        if (!(p in tree)) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; }
        return tree[p];
      },
    }),
  };
}
const dirent = (name, kind) => ({
  name,
  isDirectory: () => kind === 'dir',
  isSymbolicLink: () => kind === 'link',
});

t('DS1 目标是文件时直接返回它的大小', async () => {
  const { fsp } = makeTreeFsp({}, { 'C:\\x\\a.db': { size: 123, isFile: () => true } });
  const r = await makeDirSize({ fsp, path })('C:\\x\\a.db');
  assert.deepStrictEqual(r, { size: 123, files: 1, truncated: false });
});

t('DS2 目录累加、跳过符号链接、读不到的文件跳过不计', async () => {
  const tree = {
    'C:\\r': [dirent('a.txt', 'file'), dirent('bad.txt', 'file'), dirent('link', 'link'), dirent('sub', 'dir')],
    'C:\\r\\sub': [dirent('b.txt', 'file')],
  };
  const stats = {
    'C:\\r': { size: 0, isFile: () => false },
    'C:\\r\\a.txt': { size: 10, isFile: () => true },
    'C:\\r\\sub\\b.txt': { size: 5, isFile: () => true },
  };
  const { fsp } = makeTreeFsp(tree, stats);
  const r = await makeDirSize({ fsp, path })('C:\\r', 50000);
  assert.strictEqual(r.size, 15, '10 + 5；读不到的坏文件不贡献体积');
  assert.strictEqual(r.files, 2, '读不到的文件不计数；符号链接也不计数');
  assert.strictEqual(r.truncated, false);
});

t('DS5 读不到的文件不占 maxFiles 名额（与串行版一致）', async () => {
  const tree = { 'C:\\u': [dirent('bad.bin', 'file'), dirent('ok.bin', 'file')] };
  const stats = {
    'C:\\u': { size: 0, isFile: () => false },
    'C:\\u\\ok.bin': { size: 8, isFile: () => true },
  };
  const { fsp } = makeTreeFsp(tree, stats);
  const r = await makeDirSize({ fsp, path })('C:\\u', 1);
  assert.strictEqual(r.files, 1, '坏文件不该把 files 顶过上限');
  assert.strictEqual(r.size, 8);
  assert.strictEqual(r.truncated, false, '只有 1 个可读文件，没超过 maxFiles=1');
});

t('DS3 超过 maxFiles 立即截断，files 停在 maxFiles+1', async () => {
  const tree = { 'C:\\t': [dirent('a.bin', 'file'), dirent('b.bin', 'file'), dirent('c.bin', 'file')] };
  const stats = {
    'C:\\t': { size: 0, isFile: () => false },
    'C:\\t\\a.bin': { size: 1, isFile: () => true },
    'C:\\t\\b.bin': { size: 2, isFile: () => true },
    'C:\\t\\c.bin': { size: 4, isFile: () => true },
  };
  const { fsp } = makeTreeFsp(tree, stats);
  const r = await makeDirSize({ fsp, path })('C:\\t', 1);
  assert.strictEqual(r.truncated, true);
  assert.strictEqual(r.files, 2, '截断点必须是 maxFiles + 1');
  assert.strictEqual(r.size, 3, '越过上限那一份的体积已经加进去了（1 + 2），与串行版一致');
});

t('DS4 根不存在时返回零值而不是抛错', async () => {
  const { fsp } = makeTreeFsp({}, {});
  const r = await makeDirSize({ fsp, path })('C:\\nope');
  assert.deepStrictEqual(r, { size: 0, files: 0, truncated: false });
});

t('SB6 shouldStop 每批检查一次：取消后不再启动新批次', async () => {
  const map = {};
  const paths = [];
  for (let i = 0; i < 40; i++) { const p = 's' + i; paths.push(p); map[p] = statOf(i); }
  const { fsp, gauge } = makeFakeFsp(map);
  const r = await statSizes(fsp, paths, 4, () => gauge.calls >= 8);
  assert.strictEqual(gauge.calls, 8, '第 3 批开头检测到取消就不该再 stat');
  assert.strictEqual(r.size, 8, '已完成的前两批要原样返回');
  assert.deepStrictEqual([...r.keys()], paths.slice(0, 8));
});

t('DE1 目录条目拼装：顺序不变、类型取 dirent、读不到记 0', () => {
  const entries = [
    { name: 'a.txt', isDirectory: () => false, isSymbolicLink: () => false },
    { name: 'sub', isDirectory: () => true, isSymbolicLink: () => false },
    { name: 'gone.bin', isDirectory: () => false, isSymbolicLink: () => false },
    { name: 'link', isDirectory: () => false, isSymbolicLink: () => true },
  ];
  const fulls = ['C:\\d\\a.txt', 'C:\\d\\sub', 'C:\\d\\gone.bin', 'C:\\d\\link'];
  const stats = new Map([
    ['C:\\d\\a.txt', { size: 12, mtimeMs: 99 }],
    ['C:\\d\\sub', { size: 0, mtimeMs: 55 }],
    ['C:\\d\\gone.bin', null],
    ['C:\\d\\link', { size: 7, mtimeMs: 1 }],
  ]);
  const out = buildDirEntries(entries, fulls, stats);
  assert.deepStrictEqual(out.map((x) => x.name), ['a.txt', 'sub', 'gone.bin', 'link'], '必须按 readdir 原序');
  assert.strictEqual(out[0].size, 12);
  assert.strictEqual(out[0].mtime, 99);
  assert.strictEqual(out[1].isDir, true);
  assert.strictEqual(out[2].size, 0, 'stat 失败按 0，不能让整次列目录失败');
  assert.strictEqual(out[2].mtime, 0);
  assert.strictEqual(out[3].isLink, true);
});

done();