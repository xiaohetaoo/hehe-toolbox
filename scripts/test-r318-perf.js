'use strict';
/* R318 性能优化回归：
 *   · 存储侧车拆分、异步合并写盘、同步 flush 作废在飞写、损坏侧车恢复
 *   · 恢复出厂设置备份/删除侧车；哈希文本分片与直接哈希一致
 *   · 分批渲染（首帧同步 + 每帧追加 + 取消）；依赖定位/状态缓存；
 *   · 样式与首屏懒加载的静态约束。 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const harness = require('./lib/harness');
const { t, done } = harness;
const StoreLoad = require('../lib/store-load');
const StorePersist = require('../lib/store-persist');
const FactoryReset = require('../lib/factory-reset');
const ChunkRender = require('../lib/chunk-render');
const MediaDetect = require('../lib/media-detect');
const { hashTextMulti } = require('../lib/hash-text');
const { makeDefaultStore } = require('../lib/store-defaults');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function tempDir(tag) {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-r318-' + tag + '-'));
}
function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
}

t('R318-1 侧车拆分：大数组进 bulk，主文件只留设置等小字段', () => {
  const data = { schemaVersion: 1, settings: { theme: 'dark' }, clipHistory: [{ t: 1 }], notes: [{ n: 1 }], opHistory: [] };
  const split = StorePersist.splitStore(data);
  assert.deepStrictEqual(Object.keys(split.main).sort(), ['schemaVersion', 'settings']);
  assert.deepStrictEqual(Object.keys(split.bulk).sort(), ['clipHistory', 'notes', 'opHistory']);
  assert.strictEqual(StorePersist.bulkFileOf('C:\\x\\hehe-data.json'), 'C:\\x\\hehe-data.bulk.json');
});

t('R318-2 异步写盘：主文件/侧车分别落盘且紧凑 JSON，读取时合并还原', async () => {
  const dir = tempDir('persist');
  const file = path.join(dir, 'hehe-data.json');
  const data = makeDefaultStore(1);
  data.settings = { lang: 'en' };
  data.clipHistory = [{ type: 'text', content: 'hello', time: 1 }];
  data.notes = [{ id: 'n1' }];
  data.opHistory = [{ id: 'o1' }];
  try {
    const writer = StorePersist.createStoreWriter({ getFile: () => file, getData: () => data, debounceMs: 20 });
    await writer.flush();
    const mainRaw = harness.readText(file);
    const bulkRaw = harness.readText(StorePersist.bulkFileOf(file));
    assert.ok(!mainRaw.includes('clipHistory'), '主文件不应再包含 clipHistory');
    assert.ok(!mainRaw.includes('notes'), '主文件不应再包含 notes');
    assert.ok(!mainRaw.includes('\n'), '主文件使用紧凑 JSON');
    assert.ok(bulkRaw.includes('hello'));
    const loaded = StoreLoad.loadWithRecovery(file, makeDefaultStore(1));
    assert.strictEqual(loaded.loadFailed, false, 'loadFailed=' + loaded.loadFailed + ' err=' + (loaded.error && loaded.error.message) + ' main=' + mainRaw.slice(0, 160) + ' bulk=' + bulkRaw.slice(0, 160));
    assert.deepStrictEqual(loaded.data.clipHistory, data.clipHistory);
    assert.deepStrictEqual(loaded.data.notes, data.notes);
    assert.deepStrictEqual(loaded.data.opHistory, data.opHistory);
    assert.strictEqual(loaded.data.settings.lang, 'en');
    const leftovers = fs.readdirSync(dir).filter((n) => n.includes('.tmp-'));
    assert.deepStrictEqual(leftovers, [], '写入成功不应残留临时文件');
  } finally { rmDir(dir); }
});

t('R318-3 schedule 合并多次变更，只落盘最后一次内存快照', async () => {
  const dir = tempDir('coalesce');
  const file = path.join(dir, 'hehe-data.json');
  const data = makeDefaultStore(1);
  try {
    const writer = StorePersist.createStoreWriter({ getFile: () => file, getData: () => data, debounceMs: 25 });
    data.settings = { a: 1 }; writer.schedule();
    data.settings = { a: 2 }; writer.schedule();
    data.settings = { a: 3 }; writer.schedule();
    let disk = null;
    for (let i = 0; i < 80; i++) {
      await sleep(25);
      if (!fs.existsSync(file)) continue;
      try {
        const cur = JSON.parse(harness.readText(file));
        if (cur && cur.settings && cur.settings.a === 3) { disk = cur; break; }
      } catch (e) { /* 写盘中的半截文件，继续等下一次落盘 */ }
    }
    assert.ok(disk, '600ms 内未等到合并后的落盘结果');
    assert.deepStrictEqual(disk.settings, { a: 3 });
  } finally { rmDir(dir); }
});

t('R318-4 同步 flush 作废在飞异步写，旧数据不能覆盖新数据', async () => {
  const dir = tempDir('epoch');
  const file = path.join(dir, 'hehe-data.json');
  const data = makeDefaultStore(1);
  data.clipHistory = Array.from({ length: 200 }, (_, i) => ({ content: 'old'.repeat(2000) + i }));
  try {
    const writer = StorePersist.createStoreWriter({ getFile: () => file, getData: () => data, debounceMs: 10 });
    const stale = writer.flush();
    data.settings = { marker: 'new' };
    data.clipHistory = [];
    writer.flushSync();
    await stale;
    const loaded = StoreLoad.loadWithRecovery(file, makeDefaultStore(1));
    assert.strictEqual(loaded.data.settings.marker, 'new');
    assert.deepStrictEqual(loaded.data.clipHistory, []);
  } finally { rmDir(dir); }
});

t('R318-5 侧车损坏：标记读取失败、另存侧车副本，不误备主文件也不静默丢数据', () => {
  const dir = tempDir('badbulk');
  const file = path.join(dir, 'hehe-data.json');
  const bulk = StorePersist.bulkFileOf(file);
  try {
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, favorites: ['a'] }));
    fs.writeFileSync(bulk, '{broken');
    const r = StoreLoad.loadWithRecovery(file, makeDefaultStore(1));
    assert.strictEqual(r.loadFailed, true);
    assert.ok(r.corruptCopy && r.corruptCopy.includes('hehe-data.bulk.json.corrupt-'));
    assert.ok(fs.existsSync(r.corruptCopy));
    assert.ok(harness.readText(r.corruptCopy).includes('{broken'));
    assert.strictEqual(fs.readdirSync(dir).some((n) => n.startsWith('hehe-data.json.corrupt-')), false);
  } finally { rmDir(dir); }
});

t('R318-6 恢复出厂设置：侧车纳入备份并在重置时一起删除', () => {
  const dir = tempDir('reset');
  const file = path.join(dir, 'hehe-data.json');
  const bulk = StorePersist.bulkFileOf(file);
  try {
    fs.writeFileSync(file, '{"favorites":["a"]}');
    fs.writeFileSync(bulk, '{"clipHistory":[{"x":1}]}');
    const b = FactoryReset.backupUserData(dir, new Date(2026, 11, 20, 1, 2, 3));
    assert.ok(b && fs.existsSync(path.join(b.dir, 'hehe-data.bulk.json')), '备份缺少侧车文件');
    assert.strictEqual(harness.readText(path.join(b.dir, 'hehe-data.bulk.json')), '{"clipHistory":[{"x":1}]}');
    assert.strictEqual(FactoryReset.removeStoreFile(dir), true);
    assert.strictEqual(fs.existsSync(file), false);
    assert.strictEqual(fs.existsSync(bulk), false);
    assert.strictEqual(FactoryReset.removeStoreFile(dir), false);
  } finally { rmDir(dir); }
});

t('R318-7 分批渲染：首帧同步渲染一批，其余按调度器追加，完成后回调', () => {
  const children = [];
  const container = { ownerDocument: null, appendChild(n) { children.push(n); } };
  const queue = [];
  let doneCount = 0;
  ChunkRender.render({
    container, total: 5, chunkSize: 2, buildRow: (i) => ({ id: i }), schedule: (fn) => queue.push(fn), onDone: () => { doneCount++; },
  });
  assert.deepStrictEqual(children, [{ id: 0 }, { id: 1 }]);
  queue.shift()();
  assert.deepStrictEqual(children, [{ id: 0 }, { id: 1 }, { id: 2 }, { id: 3 }]);
  assert.strictEqual(doneCount, 0);
  queue.shift()();
  assert.deepStrictEqual(children.map((x) => x.id), [0, 1, 2, 3, 4]);
  assert.strictEqual(doneCount, 1);
});

t('R318-8 分批渲染：isCancelled 为真后不再追加也不回调', () => {
  const children = [];
  const container = { ownerDocument: null, appendChild(n) { children.push(n); } };
  const queue = [];
  let cancelled = false, doneCount = 0;
  ChunkRender.render({
    container, total: 10, chunkSize: 3, buildRow: (i) => ({ id: i }), schedule: (fn) => queue.push(fn),
    isCancelled: () => cancelled, onDone: () => { doneCount++; },
  });
  assert.deepStrictEqual(children.map((x) => x.id), [0, 1, 2]);
  cancelled = true;
  queue.shift()();
  assert.deepStrictEqual(children.map((x) => x.id), [0, 1, 2]);
  assert.strictEqual(doneCount, 0);
});

t('R318-9 大文本分片哈希与直接哈希一致（含跨分片代理对）', async () => {
  const long = 'a'.repeat(256 * 1024 - 1) + '😀' + 'b'.repeat(300 * 1024);
  for (const text of ['', 'hello', long]) {
    const got = await hashTextMulti(text, ['md5', 'sha1', 'sha256', 'bogus']);
    for (const algo of ['md5', 'sha1', 'sha256']) {
      const want = crypto.createHash(algo).update(text, 'utf8').digest('hex');
      assert.strictEqual(got[algo], want, algo + ' 不一致');
    }
    assert.ok(!('bogus' in got));
  }
});

t('R318-10 进度节流：时间与进度变化都小时丢弃，明显前进或超时后放行', () => {
  const realNow = Date.now;
  let now = 1000;
  Date.now = () => now;
  try {
    const allow = MediaDetect.makeProgressGate(80, 1.5);
    assert.strictEqual(allow(10), true);
    now = 1020;
    assert.strictEqual(allow(10.5), false);
    assert.strictEqual(allow(12), true);
    now = 1120;
    assert.strictEqual(allow(12.2), true);
    now = 1130;
    assert.strictEqual(allow(12.4), false);
  } finally { Date.now = realNow; }
});

t('R318-11 依赖定位缓存：重复查找不反复 spawn where，invalidate 后重新探测', () => {
  const existing = new Set(['C:\\tools\\ffmpeg.exe', 'C:\\tools\\ffprobe.exe']);
  const calls = [];
  const locator = MediaDetect.makeMediaLocator({
    storeGet: () => null,
    binDir: () => 'C:\\userdata\\bin',
    fs: { existsSync: (p) => existing.has(p) },
    spawnSync: (cmd, args) => {
      calls.push(args[0]);
      return args[0] === 'ffmpeg'
        ? { stdout: 'C:\\tools\\ffmpeg.exe\r\n' }
        : { stdout: 'C:\\tools\\ffprobe.exe\r\n' };
    },
  });
  assert.strictEqual(locator.findFfmpeg(), 'C:\\tools\\ffmpeg.exe');
  assert.strictEqual(locator.findFfmpeg(), 'C:\\tools\\ffmpeg.exe');
  assert.strictEqual(calls.filter((x) => x === 'ffmpeg').length, 1);
  assert.strictEqual(locator.findFfprobe(), 'C:\\tools\\ffprobe.exe');
  assert.strictEqual(calls.filter((x) => x === 'ffprobe').length, 0, '同目录有 ffprobe 时不应再 where');
  locator.rememberStatus({ ffmpeg: 'x' });
  assert.deepStrictEqual(locator.cachedStatus(), { ffmpeg: 'x' });
  locator.invalidate();
  assert.strictEqual(locator.cachedStatus(), null);
  locator.findFfmpeg();
  assert.strictEqual(calls.filter((x) => x === 'ffmpeg').length, 2);
});

t('R318-11b 探测缓存带版本号、TTL 与命中统计', () => {
  let clock = 1000;
  let version = 'v1';
  let spawns = 0;
  const locator = MediaDetect.makeMediaLocator({
    storeGet: () => null,
    binDir: () => 'C:\\userdata\\bin',
    fs: { existsSync: () => false },
    spawnSync: () => { spawns += 1; return { stdout: 'C:\\tools\\ffmpeg.exe\r\n' }; },
    version: () => version,
    ttlMs: 1000,
    now: () => clock,
  });
  assert.strictEqual(locator.findFfmpeg(), 'C:\\tools\\ffmpeg.exe');
  clock = 1500;
  assert.strictEqual(locator.findFfmpeg(), 'C:\\tools\\ffmpeg.exe');
  assert.strictEqual(spawns, 1, 'TTL 内应命中缓存');
  assert.strictEqual(locator.stats().hits, 1);
  clock = 2600;
  assert.strictEqual(locator.findFfmpeg(), 'C:\\tools\\ffmpeg.exe');
  assert.strictEqual(spawns, 2, '超过 TTL 应重新探测');
  assert.strictEqual(locator.stats().expired, 1);
  version = 'v2';
  assert.strictEqual(locator.findFfmpeg(), 'C:\\tools\\ffmpeg.exe');
  assert.strictEqual(spawns, 3, '版本号变化应使缓存失效');
  assert.strictEqual(locator.stats().versionMiss, 1);
});

t('R318-12 样式与首屏资源约束：无 transition:all，长列表启用 content-visibility，新脚本入 index', () => {
  const css = harness.readText('css/app.css');
  assert.ok(!/transition:\s*all/.test(css), '仍有 transition: all');
  assert.ok(css.includes('content-visibility: auto'), '长列表缺少 content-visibility');
  const html = harness.readText('index.html');
  assert.ok(html.includes('lib/chunk-render.js'));
  assert.ok(html.includes('js/perf-metrics.js'));
  assert.ok(!html.includes('<script src="lib/dedupe-delete.js">'), '工具专属脚本不应再同步占首屏');
  assert.ok(!html.includes('<script src="lib/net-diagnose.js">'));
  assert.ok(!html.includes('<script src="lib/holidays.js">'));
});

done();
