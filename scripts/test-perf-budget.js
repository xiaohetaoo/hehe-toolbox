'use strict';
/* 性能预算强制门禁：
 *   1. 首屏与打包资产字节预算（静态、确定性）；
 *   2. 核心热路径耗时预算（宽松阈值，只抓明显退化）；
 *   3. bench-startup.js --gate 复用同一份启动耗时预算。 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const harness = require('./lib/harness');
const { t, done } = harness;
const budget = require('./perf-budget.json');
const ROOT = path.resolve(__dirname, '..');

t('PERF-BUDGET-1 静态资产体积不超过预算', () => {
  for (const [rel, max] of Object.entries(budget.staticBytes)) {
    const file = path.join(ROOT, rel);
    assert.ok(fs.existsSync(file), '预算中的资产不存在：' + rel);
    const size = fs.statSync(file).size;
    assert.ok(size <= max, rel + ' 体积 ' + size + ' B 超过预算 ' + max + ' B');
  }
});

t('PERF-BUDGET-2 配置存储加载 5000 条记录耗时在预算内', () => {
  const StoreLoad = require('../lib/store-load');
  const { makeDefaultStore } = require('../lib/store-defaults');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-perf-budget-'));
  const file = path.join(dir, 'hehe-data.json');
  const bulk = path.join(dir, 'hehe-data.bulk.json');
  try {
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, settings: { theme: 'dark' } }));
    const bulkData = {
      clipHistory: Array.from({ length: 5000 }, (_, i) => ({ type: 'text', content: 'clip-' + i, time: i })),
      notes: Array.from({ length: 5000 }, (_, i) => ({ id: 'n' + i, text: 'note-' + i, time: i })),
      opHistory: Array.from({ length: 5000 }, (_, i) => ({ id: 'o' + i, desc: 'op-' + i, time: i })),
    };
    fs.writeFileSync(bulk, JSON.stringify(bulkData));
    const started = process.hrtime.bigint();
    const loaded = StoreLoad.loadWithRecovery(file, makeDefaultStore(1));
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    assert.strictEqual(loaded.loadFailed, false);
    assert.strictEqual(loaded.data.notes.length, 5000);
    const max = budget.runtimeMs['store-load-5000'];
    assert.ok(ms <= max, '加载耗时 ' + ms.toFixed(1) + ' ms 超过预算 ' + max + ' ms');
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
  }
});

t('PERF-BUDGET-3 2MB 文本多算法哈希耗时在预算内', async () => {
  const { hashTextMulti } = require('../lib/hash-text');
  const text = '核'.repeat(700000);
  const started = process.hrtime.bigint();
  const out = await hashTextMulti(text, ['sha256'], ['sha256']);
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  assert.strictEqual(out.sha256.length, 64);
  const max = budget.runtimeMs['hash-text-2mb'];
  assert.ok(ms <= max, '哈希耗时 ' + ms.toFixed(1) + ' ms 超过预算 ' + max + ' ms');
});

t('PERF-BUDGET-4 长列表首帧分批渲染耗时不超预算', () => {
  const ChunkRender = require('../lib/chunk-render');
  let appended = 0;
  const container = {
    ownerDocument: null,
    appendChild(row) { if (row) appended++; },
  };
  const started = process.hrtime.bigint();
  ChunkRender.render({
    container,
    total: 5000,
    chunkSize: 60,
    buildRow: (i) => ({ id: i }),
    schedule: () => {},
  });
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  assert.strictEqual(appended, 60, '首帧应只同步追加一批');
  const max = budget.runtimeMs['chunk-render-first-batch-5000'];
  assert.ok(ms <= max, '首帧渲染耗时 ' + ms.toFixed(1) + ' ms 超过预算 ' + max + ' ms');
});

t('PERF-BUDGET-5 启动耗时预算表与基准指标一致', () => {
  assert.ok(budget.startupMs && Object.keys(budget.startupMs).length >= 4);
  for (const [name, rule] of Object.entries(budget.startupMs)) {
    assert.ok(typeof rule.median === 'number' && rule.median > 0, name + ' 缺少 median 预算');
    assert.ok(typeof rule.p90 === 'number' && rule.p90 >= rule.median, name + ' 的 p90 预算应不小于 median');
  }
  const bench = harness.readText('scripts/bench-startup.js');
  assert.ok(bench.includes('--gate'), 'bench-startup 缺少 --gate 预算强制入口');
});

t('PERF-BUDGET-6 启动门禁按基线+噪声容差判定，无基线时才退回绝对预算', () => {
  const { checkGate } = require('./bench-startup.js');
  const withBase = { baseline: { noiseTolerancePct: 10, startupP50Ms: { 'home-rendered': 1000 }, startupP90Ms: { 'home-rendered': 1100 } } };
  assert.strictEqual(checkGate({ 'home-rendered': { median: 1100, p90: 1210 } }, withBase).length, 0, '基线 110% 以内应放行');
  assert.ok(checkGate({ 'home-rendered': { median: 1101, p90: 1210 } }, withBase).length === 1, 'P50 超过基线+10% 应拦截');
  assert.ok(checkGate({ 'home-rendered': { median: 1000, p90: 1211 } }, withBase).length === 1, 'P90 超过基线+10% 应拦截');
  const fallback = { startupMs: { x: { median: 100, p90: 200 } } };
  assert.strictEqual(checkGate({ x: { median: 100, p90: 200 } }, fallback).length, 0);
  assert.ok(checkGate({ x: { median: 101, p90: 200 } }, fallback).length === 1, '无基线时退回绝对值预算');
});

done();