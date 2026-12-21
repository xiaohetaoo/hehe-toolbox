'use strict';
/* 可配置时长的浸泡测试（soak test）。
 *
 * 默认跑 8 小时：每秒执行一轮核心纯函数 + 临时文件读写删除负载，周期输出心跳，
 * 结束时输出 JSON 摘要，检查错误数、堆增长与活动句柄增长。用于发现长跑下的
 * 内存泄漏、句柄泄漏和偶发异常。
 *
 * 用法：
 *   npm run soak                                # 默认 8 小时，每秒一轮
 *   node scripts/soak-test.js --minutes 30      # 30 分钟
 *   node scripts/soak-test.js --seconds 5 --interval 200
 *   node scripts/soak-test.js --out reports/soak-last.json
 */
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const guard = require('../lib/archive-guard');
const pathGuard = require('../lib/path-guard');
const safeName = require('../lib/safe-name');
const csv = require('../lib/csv-table');
const netParse = require('../lib/net-parse');

const DEFAULT_INTERVAL_MS = 1000;
const DEFAULT_MAX_HEAP_GROWTH_MB = 64;
const MAX_ERROR_SAMPLES = 20;

function makeRng(seed) {
  let x = (seed >>> 0) || 0x9E3779B9;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 0x100000000;
  };
}

function mb(bytes) {
  return Math.round((bytes / 1024 / 1024) * 100) / 100;
}

function memoryMb() {
  const m = process.memoryUsage();
  return { heap: mb(m.heapUsed), rss: mb(m.rss), external: mb(m.external) };
}

function activeHandleCount() {
  try {
    const handles = typeof process._getActiveHandles === 'function' ? process._getActiveHandles() : [];
    return Array.isArray(handles) ? handles.length : 0;
  } catch (e) { return 0; }
}

function expectThrow(fn, label) {
  let threw = false;
  try { fn(); } catch (e) { threw = !!e; }
  if (!threw) throw new Error(label + ' 未被拒绝');
}

function safeSegment(rng) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789_-';
  let out = '';
  const len = 3 + Math.floor(rng() * 8);
  for (let i = 0; i < len; i++) out += chars[Math.floor(rng() * chars.length)];
  return out;
}

async function defaultWorkload(tick, ctx) {
  const rng = ctx.rng;
  const name = safeSegment(rng) + '/' + safeSegment(rng) + '.txt';
  const ok = guard.inspectEntries([{ name, size: 16 }]);
  if (!ok.ok || ok.entries.length !== 1) throw new Error('archive-guard 正常条目未放行');
  expectThrow(() => guard.inspectEntries([{ name: '../' + safeSegment(rng), size: 1 }]), 'archive-guard 穿越条目');
  expectThrow(() => pathGuard.resolveInside(ctx.root, '../' + safeSegment(rng)), 'path-guard 穿越路径');
  const inside = pathGuard.resolveInside(ctx.root, name);
  if (!inside.startsWith(ctx.root + path.sep)) throw new Error('resolveInside 结果越界');
  const file = safeName.fromTitle('测试标题 ' + tick + ' <script>?');
  if (!file || /[<>?]/.test(file) || file.length > 120) throw new Error('safe-name 产物非法：' + file);
  const cell = '=SUM(' + tick + ')';
  const neutral = csv.neutralizeFormula(cell);
  if (!neutral.startsWith("'=")) throw new Error('公式未中和');
  const parsed = csv.parseRows('h1,h1,__proto__\na,b,c');
  const detail = csv.rowsToObjectsDetailed(parsed);
  if (!detail.rows.length || Object.keys(detail.rows[0]).length !== 3) throw new Error('CSV 列丢失');
  const conns = netParse.parseNetstat('  TCP  127.0.0.1:80  127.0.0.1:0  LISTENING  123');
  if (conns.length !== 1) throw new Error('netstat 解析失败');

  const tmpFile = path.join(ctx.tmpDir, 'tick-' + tick + '.bin');
  await fsp.writeFile(tmpFile, Buffer.alloc(1024, tick & 0xff));
  const st = await fsp.stat(tmpFile);
  if (st.size !== 1024) throw new Error('临时文件写入大小异常');
  await fsp.rm(tmpFile, { force: true });
}

function parseArgs(argv) {
  const out = {
    minutes: 480,
    seconds: null,
    intervalMs: DEFAULT_INTERVAL_MS,
    maxTicks: Infinity,
    maxHeapGrowthMb: DEFAULT_MAX_HEAP_GROWTH_MB,
    outPath: '',
    quiet: false,
    seed: 20261221,
    heartbeatMs: 60000,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--minutes' && next()) out.minutes = Number(argv[i]);
    else if (a === '--seconds' && next()) out.seconds = Number(argv[i]);
    else if (a === '--interval' && next()) out.intervalMs = Number(argv[i]);
    else if (a === '--max-ticks' && next()) out.maxTicks = Number(argv[i]);
    else if (a === '--max-heap-growth-mb' && next()) out.maxHeapGrowthMb = Number(argv[i]);
    else if (a === '--out' && next()) out.outPath = path.resolve(argv[i]);
    else if (a === '--seed' && next()) out.seed = Number(argv[i]);
    else if (a === '--heartbeat-ms' && next()) out.heartbeatMs = Number(argv[i]);
    else if (a === '--quiet') out.quiet = true;
  }
  if (!Number.isFinite(out.minutes) || out.minutes < 0) out.minutes = 480;
  if (out.seconds != null && (!Number.isFinite(out.seconds) || out.seconds < 0)) out.seconds = null;
  if (!Number.isFinite(out.intervalMs) || out.intervalMs < 0) out.intervalMs = DEFAULT_INTERVAL_MS;
  if (!Number.isFinite(out.maxHeapGrowthMb) || out.maxHeapGrowthMb <= 0) out.maxHeapGrowthMb = DEFAULT_MAX_HEAP_GROWTH_MB;
  if (!Number.isFinite(out.maxTicks) || out.maxTicks <= 0) out.maxTicks = Infinity;
  return out;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 运行浸泡循环。可注入 workload 与时钟，便于测试。
 * @param {any} [options]
 */
async function runSoak(options) {
  const opt = Object.assign({
    durationMs: 1000,
    intervalMs: DEFAULT_INTERVAL_MS,
    maxTicks: Infinity,
    maxHeapGrowthMb: DEFAULT_MAX_HEAP_GROWTH_MB,
    seed: 20261221,
    quiet: true,
    heartbeatMs: 60000,
    workload: defaultWorkload,
    now: () => Date.now(),
  }, options || {});
  const startedAt = new Date(opt.now()).toISOString();
  const started = opt.now();
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'hehe-soak-'));
  const root = path.resolve(os.tmpdir(), 'hehe-soak-root');
  const ctx = { rng: makeRng(opt.seed), tmpDir, root };
  const errors = [];
  let errorCount = 0;
  const earlyHeap = [];
  const recentHeap = [];
  let rssMax = 0;
  let ticks = 0;
  let lastHeartbeat = started;
  const handlesBefore = activeHandleCount();
  try {
    while (ticks < opt.maxTicks) {
      const tickStarted = opt.now();
      if (tickStarted - started >= opt.durationMs) break;
      try {
        await opt.workload(ticks, ctx);
      } catch (e) {
        errorCount += 1;
        errors.push({ tick: ticks, message: String(e && e.message || e).slice(0, 240) });
        if (errors.length > MAX_ERROR_SAMPLES) errors.shift();
      }
      ticks += 1;
      const mem = memoryMb();
      rssMax = Math.max(rssMax, mem.rss);
      if (ticks <= 5) earlyHeap.push(mem.heap);
      recentHeap.push(mem.heap);
      if (recentHeap.length > 20) recentHeap.shift();
      if (!opt.quiet && opt.heartbeatMs > 0 && opt.now() - lastHeartbeat >= opt.heartbeatMs) {
        lastHeartbeat = opt.now();
        console.log('[soak] ticks=' + ticks + ' heap=' + mem.heap + 'MB rss=' + mem.rss + 'MB errors=' + errors.length);
      }
      if (ticks >= opt.maxTicks) break;
      const remaining = opt.durationMs - (opt.now() - started);
      if (remaining <= 0) break;
      await sleep(Math.min(Math.max(0, opt.intervalMs), remaining));
    }
  } finally {
    try { await fsp.rm(tmpDir, { recursive: true, force: true }); } catch (e) { /* 清理失败不覆盖主结果 */ }
  }
  if (typeof global.gc === 'function') { try { global.gc(); } catch (e) { /* 忽略 */ } }
  const endMem = memoryMb();
  recentHeap.push(endMem.heap);
  const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
  const heapGrowthMb = Math.round((endMem.heap - avg(earlyHeap.length ? earlyHeap : [endMem.heap])) * 100) / 100;
  const handlesAfter = activeHandleCount();
  const handleGrowth = handlesAfter - handlesBefore;
  const reasons = [];
  if (errors.length) reasons.push('运行期出现 ' + errorCount + ' 条错误');
  if (heapGrowthMb > opt.maxHeapGrowthMb) reasons.push('堆增长 ' + heapGrowthMb + 'MB 超过上限 ' + opt.maxHeapGrowthMb + 'MB');
  if (handleGrowth > 2) reasons.push('活动句柄增长 ' + handleGrowth + ' 超过上限 2');
  const summary = {
    schemaVersion: 1,
    startedAt,
    endedAt: new Date(opt.now()).toISOString(),
    durationMs: opt.now() - started,
    ticks,
    intervalMs: opt.intervalMs,
    errors: errorCount,
    errorSamples: errors,
    heapStartAvgMb: Math.round(avg(earlyHeap) * 100) / 100,
    heapEndMb: endMem.heap,
    heapGrowthMb,
    maxHeapGrowthMb: opt.maxHeapGrowthMb,
    rssMaxMb: rssMax,
    handlesBefore,
    handlesAfter,
    handleGrowth,
    pass: reasons.length === 0,
    reasons,
  };
  return summary;
}

function cliDurationMs(args) {
  if (args.seconds != null) return args.seconds * 1000;
  return args.minutes * 60 * 1000;
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  const durationMs = cliDurationMs(args);
  const startedWall = Date.now();
  runSoak({
    durationMs,
    intervalMs: args.intervalMs,
    maxTicks: args.maxTicks,
    maxHeapGrowthMb: args.maxHeapGrowthMb,
    seed: args.seed,
    quiet: args.quiet,
    heartbeatMs: args.heartbeatMs,
  }).then((summary) => {
    summary.wallMs = Date.now() - startedWall;
    if (args.outPath) {
      fs.mkdirSync(path.dirname(args.outPath), { recursive: true });
      fs.writeFileSync(args.outPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');
    }
    console.log(JSON.stringify(summary, null, 2));
    if (!summary.pass) {
      console.error('FAIL  浸泡测试未通过：' + summary.reasons.join('；'));
      process.exit(1);
    }
    console.log('PASS  浸泡测试通过（' + summary.ticks + ' 轮，' + Math.round(summary.durationMs / 1000) + ' 秒）');
  }).catch((e) => {
    console.error('浸泡测试异常：' + (e && e.stack || e));
    process.exit(1);
  });
}

module.exports = { runSoak, parseArgs, defaultWorkload, makeRng, activeHandleCount, memoryMb };