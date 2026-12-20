'use strict';
/* 阶段2：存储升级/降级/半写崩溃/恢复出厂/旧版本兼容 + 启动/渲染/写盘性能预算。
 * 全部只碰临时目录；读盘检查走 harness.readText，不引入裸 readFileSync。 */
const os = require('os');
const path = require('path');
const fs = require('fs');
const { performance } = require('perf_hooks');
const { t, done, assert, readText } = require('./lib/harness');
const StoreLoad = require('../lib/store-load');
const StorePersist = require('../lib/store-persist');
const StoreMigrations = require('../lib/store-migrations');
const FactoryReset = require('../lib/factory-reset');
const ChunkRender = require('../lib/chunk-render');

const DEFAULTS = { schemaVersion: 1, settings: {}, favorites: [], recents: [], clipHistory: [], notes: [], opHistory: [] };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-phase2-'));
const cases = [];
process.on('exit', () => { try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) {} });
function dir(tag) {
  const d = path.join(root, tag);
  fs.mkdirSync(d, { recursive: true });
  cases.push(d);
  return d;
}

t('P2-1 旧版本 v0 主文件（无 schemaVersion、无侧车）正常升级且保留旧字段', () => {
  const d = dir('legacy');
  const file = path.join(d, 'hehe-data.json');
  fs.writeFileSync(file, JSON.stringify({ favorites: ['old-a'], legacyFlag: true, settings: { theme: 'dark' } }));
  const r = StoreLoad.loadWithRecovery(file, DEFAULTS);
  assert.strictEqual(r.loadFailed, false);
  assert.strictEqual(r.readOnly, false);
  assert.strictEqual(r.data.schemaVersion, StoreMigrations.CURRENT_SCHEMA_VERSION);
  assert.deepStrictEqual(r.data.favorites, ['old-a']);
  assert.strictEqual(r.data.legacyFlag, true);
  assert.deepStrictEqual(r.data.clipHistory, []);
});

t('P2-2 旧版主文件 + 新版侧车同时存在时合并还原大数组', () => {
  const d = dir('mixed');
  const file = path.join(d, 'hehe-data.json');
  fs.writeFileSync(file, JSON.stringify({ settings: { lang: 'zh' } }));
  fs.writeFileSync(StorePersist.bulkFileOf(file), JSON.stringify({ clipHistory: [{ id: 1 }], notes: [{ n: 1 }], opHistory: [] }));
  const r = StoreLoad.loadWithRecovery(file, DEFAULTS);
  assert.strictEqual(r.loadFailed, false);
  assert.deepStrictEqual(r.data.settings, { lang: 'zh' });
  assert.deepStrictEqual(r.data.clipHistory, [{ id: 1 }]);
  assert.deepStrictEqual(r.data.notes, [{ n: 1 }]);
  assert.strictEqual(r.data.schemaVersion, StoreMigrations.CURRENT_SCHEMA_VERSION);
});

t('P2-3 高版本数据降级打开：只读保留新字段，写保护拒绝保存', () => {
  const d = dir('future');
  const file = path.join(d, 'hehe-data.json');
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 999, settings: { futureKey: 1 } }));
  const r = StoreLoad.loadWithRecovery(file, DEFAULTS);
  assert.strictEqual(r.readOnly, true);
  assert.strictEqual(r.futureVersion, 999);
  assert.strictEqual(r.loadFailed, true);
  assert.strictEqual(r.data.schemaVersion, 999);
  assert.deepStrictEqual(r.data.settings, { futureKey: 1 });
  assert.throws(() => StoreLoad.assertWritable(r.loadFailed, r.futureVersion), /版本/);
  assert.strictEqual(fs.existsSync(file + '.corrupt'), false);
});

t('P2-4 侧车半写截断：按损坏处理，另存侧车副本，主数据与旧副本不被覆盖', () => {
  const d = dir('halfwrite');
  const file = path.join(d, 'hehe-data.json');
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, favorites: ['keep'] }));
  const bulk = StorePersist.bulkFileOf(file);
  fs.writeFileSync(bulk, '{"clipHistory":[{"id":1}');
  fs.writeFileSync(bulk + '.tmp-999', '{"notes":');
  const r = StoreLoad.loadWithRecovery(file, DEFAULTS);
  assert.strictEqual(r.loadFailed, true);
  assert.ok(r.corruptCopy && fs.existsSync(r.corruptCopy), '侧车损坏必须留副本');
  assert.ok(r.corruptCopy.startsWith(bulk + '.corrupt-'), '损坏副本应来自侧车路径');
  assert.deepStrictEqual(r.data.favorites, []);
  assert.strictEqual(readText(file), JSON.stringify({ schemaVersion: 1, favorites: ['keep'] }));
});

t('P2-5 主文件半写截断后能重新写盘并被下次启动读回', async () => {
  const d = dir('rewrite');
  const file = path.join(d, 'hehe-data.json');
  fs.writeFileSync(file, '{"schemaVersion":1,"favorites":["a"');
  const bad = StoreLoad.loadWithRecovery(file, DEFAULTS);
  assert.strictEqual(bad.loadFailed, true);
  assert.ok(bad.corruptCopy && fs.existsSync(bad.corruptCopy));
  const data = FactoryReset.defaultStore();
  data.favorites = ['recovered'];
  data.clipHistory = [{ c: 'text' }];
  const writer = StorePersist.createStoreWriter({ getFile: () => file, getData: () => data, debounceMs: 5 });
  await writer.flush();
  const again = StoreLoad.loadWithRecovery(file, DEFAULTS);
  assert.strictEqual(again.loadFailed, false);
  assert.deepStrictEqual(again.data.favorites, ['recovered']);
  assert.deepStrictEqual(again.data.clipHistory, [{ c: 'text' }]);
});

t('P2-6 恢复出厂：备份后重置主文件与侧车，清理损坏副本，保留外部目录', () => {
  const d = dir('reset');
  const file = path.join(d, 'hehe-data.json');
  const bulk = StorePersist.bulkFileOf(file);
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, favorites: ['x'] }));
  fs.writeFileSync(bulk, JSON.stringify({ clipHistory: [{ c: 1 }], notes: [], opHistory: [] }));
  fs.writeFileSync(file + '.corrupt-20260101-000000-000.json', '{bad');
  fs.mkdirSync(path.join(d, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(d, 'notes', 'n.txt'), 'mine');
  fs.mkdirSync(path.join(d, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(d, 'bin', 'ffmpeg.exe'), 'bin');
  const backup = FactoryReset.backupUserData(d, new Date(2026, 11, 20, 1, 2, 3));
  assert.ok(backup && fs.existsSync(path.join(backup.dir, 'hehe-data.json')));
  assert.ok(fs.existsSync(path.join(backup.dir, 'hehe-data.bulk.json')));
  FactoryReset.removeStoreFile(d);
  const failed = FactoryReset.removeCorruptCopies(d);
  assert.deepStrictEqual(failed, [], '清理损坏副本不应失败');
  const remaining = fs.readdirSync(d).filter((n) => n.includes('.corrupt-') && !n.startsWith('factory-reset-backup-'));
  assert.deepStrictEqual(remaining, []);
  assert.strictEqual(fs.existsSync(file), false);
  assert.strictEqual(fs.existsSync(bulk), false);
  assert.strictEqual(readText(path.join(d, 'bin', 'ffmpeg.exe')), 'bin');
});

t('P2-7 性能预算：约 2MB 侧车读取恢复 < 500ms', () => {
  const d = dir('perf-load');
  const file = path.join(d, 'hehe-data.json');
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, favorites: [] }));
  const items = Array.from({ length: 20000 }, (_, i) => ({ id: i, content: 'x'.repeat(40), time: i }));
  fs.writeFileSync(StorePersist.bulkFileOf(file), JSON.stringify({ clipHistory: items, notes: [], opHistory: [] }));
  const t0 = performance.now();
  const r = StoreLoad.loadWithRecovery(file, DEFAULTS);
  const cost = performance.now() - t0;
  assert.strictEqual(r.loadFailed, false);
  assert.strictEqual(r.data.clipHistory.length, 20000);
  assert.ok(cost < 500, '读取恢复耗时 ' + cost.toFixed(1) + 'ms，超出 500ms 预算');
});

t('P2-8 性能预算：2 万条大数组落盘 < 1000ms 且不含 tmp 残留', async () => {
  const d = dir('perf-write');
  const file = path.join(d, 'hehe-data.json');
  const data = FactoryReset.defaultStore();
  data.clipHistory = Array.from({ length: 20000 }, (_, i) => ({ id: i, content: 'y'.repeat(40), time: i }));
  const writer = StorePersist.createStoreWriter({ getFile: () => file, getData: () => data, debounceMs: 5 });
  const t0 = performance.now();
  await writer.flush();
  const cost = performance.now() - t0;
  assert.ok(cost < 1000, '写盘耗时 ' + cost.toFixed(1) + 'ms，超出 1000ms 预算');
  const leftovers = fs.readdirSync(d).filter((n) => n.includes('.tmp-'));
  assert.deepStrictEqual(leftovers, []);
});

t('P2-9 性能预算：6000 行分批渲染构造完成 < 500ms，首帧同步只渲染一批', () => {
  const created = [];
  const container = { ownerDocument: null, appendChild(el) { created.push(el); } };
  const queue = [];
  let batches = 0, doneFlag = false;
  const t0 = performance.now();
  ChunkRender.render({
    container, total: 6000, chunkSize: 60,
    buildRow: (i) => ({ i }),
    schedule: (fn) => queue.push(fn),
    onBatch: () => { batches++; },
    onDone: () => { doneFlag = true; },
  });
  assert.strictEqual(created.length, 60, '首帧应只渲染一批');
  while (queue.length) queue.shift()();
  const cost = performance.now() - t0;
  assert.strictEqual(created.length, 6000);
  assert.strictEqual(batches, 100);
  assert.strictEqual(doneFlag, true);
  assert.ok(cost < 500, '分批渲染耗时 ' + cost.toFixed(1) + 'ms，超出 500ms 预算');
});

done();
