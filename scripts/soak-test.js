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
const { EventEmitter } = require('events');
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

function activeResourceCounts() {
  try {
    const list = typeof process.getActiveResourcesInfo === 'function' ? process.getActiveResourcesInfo() : null;
    if (Array.isArray(list)) {
      const counts = {};
      for (const name of list) counts[name] = (counts[name] || 0) + 1;
      return counts;
    }
  } catch (e) { /* 旧 Node 无此接口 */ }
  return {};
}

function activeResourceTotal(counts) {
  let n = 0;
  for (const k of Object.keys(counts || {})) n += counts[k];
  return n;
}

/** 用最小二乘计算每 100 轮的斜率，忽略前 10% 预热样本。 */
function slopePer100(samples, field) {
  if (!Array.isArray(samples) || samples.length < 4) return 0;
  const skip = Math.floor(samples.length * 0.1);
  const pts = samples.slice(skip).filter((s) => typeof s[field] === 'number' && Number.isFinite(s[field]));
  if (pts.length < 3) return 0;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const p of pts) {
    sx += p.tick; sy += p[field]; sxx += p.tick * p.tick; sxy += p.tick * p[field];
  }
  const n = pts.length;
  const den = n * sxx - sx * sx;
  if (!den) return 0;
  const slope = (n * sxy - sx * sy) / den;
  return Math.round(slope * 100 * 100) / 100;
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

  /* 每轮显式挂/卸监听器与定时器，若清理回归会累积到下一轮并触发失败。 */
  const emitter = ctx.emitter || (ctx.emitter = new EventEmitter());
  if (emitter.listenerCount('soak-probe') !== 0) throw new Error('监听器未释放：' + emitter.listenerCount('soak-probe'));
  const probe = () => 1;
  emitter.on('soak-probe', probe);
  emitter.emit('soak-probe');
  emitter.removeListener('soak-probe', probe);
  if (emitter.listenerCount('soak-probe') !== 0) throw new Error('监听器移除失败');
  const timer = setInterval(() => {}, 60000);
  clearInterval(timer);
}

function parseArgs(argv) {
  const out = {
    minutes: 120,
    seconds: null,
    intervalMs: DEFAULT_INTERVAL_MS,
    maxTicks: Infinity,
    rounds: 0,
    maxMinutes: 120,
    sampleEvery: 0,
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
    else if (a === '--rounds' && next()) out.rounds = Number(argv[i]);
    else if (a === '--max-minutes' && next()) out.maxMinutes = Number(argv[i]);
    else if (a === '--sample-every' && next()) out.sampleEvery = Number(argv[i]);
    else if (a === '--max-heap-growth-mb' && next()) out.maxHeapGrowthMb = Number(argv[i]);
    else if (a === '--out' && next()) out.outPath = path.resolve(argv[i]);
    else if (a === '--seed' && next()) out.seed = Number(argv[i]);
    else if (a === '--heartbeat-ms' && next()) out.heartbeatMs = Number(argv[i]);
    else if (a === '--quiet') out.quiet = true;
  }
  if (!Number.isFinite(out.minutes) || out.minutes < 0) out.minutes = 120;
  if (out.seconds != null && (!Number.isFinite(out.seconds) || out.seconds < 0)) out.seconds = null;
  if (!Number.isFinite(out.intervalMs) || out.intervalMs < 0) out.intervalMs = DEFAULT_INTERVAL_MS;
  if (!Number.isFinite(out.maxHeapGrowthMb) || out.maxHeapGrowthMb <= 0) out.maxHeapGrowthMb = DEFAULT_MAX_HEAP_GROWTH_MB;
  if (!Number.isFinite(out.maxTicks) || out.maxTicks <= 0) out.maxTicks = Infinity;
  if (!Number.isFinite(out.rounds) || out.rounds < 0) out.rounds = 0;
  if (!Number.isFinite(out.maxMinutes) || out.maxMinutes <= 0) out.maxMinutes = 120;
  if (!Number.isFinite(out.sampleEvery) || out.sampleEvery < 1) out.sampleEvery = 0;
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
    rounds: 0,
    sampleEvery: 0,
    maxHeapSlopeMbPer100: 1,
    maxHandleSlopePer100: 0.25,
    maxHeapGrowthMb: DEFAULT_MAX_HEAP_GROWTH_MB,
    seed: 20261221,
    quiet: true,
    heartbeatMs: 60000,
    workload: defaultWorkload,
    now: () => Date.now(),
  }, options || {});
  const targetTicks = Number(opt.rounds) > 0 ? Number(opt.rounds) : opt.maxTicks;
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
  const resourcesBefore = activeResourceCounts();
  const resourceTotalBefore = activeResourceTotal(resourcesBefore);
  const samples = [];
  const sampleEvery = opt.sampleEvery > 0
    ? opt.sampleEvery
    : Math.max(1, Math.ceil((Number.isFinite(targetTicks) ? targetTicks : 1000) / 20));
  try {
    while (ticks < targetTicks) {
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
      if (ticks === 1 || ticks % sampleEvery === 0 || ticks >= targetTicks) {
        const res = activeResourceCounts();
        if (samples.length < 200) {
          samples.push({
            tick: ticks,
            heap: mem.heap,
            rss: mem.rss,
            handles: activeHandleCount(),
            resources: activeResourceTotal(res),
          });
        }
      }
      if (!opt.quiet && opt.heartbeatMs > 0 && opt.now() - lastHeartbeat >= opt.heartbeatMs) {
        lastHeartbeat = opt.now();
        console.log('[soak] ticks=' + ticks + ' heap=' + mem.heap + 'MB rss=' + mem.rss + 'MB errors=' + errors.length);
      }
      if (ticks >= targetTicks) break;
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
  const resourcesAfter = activeResourceCounts();
  const resourceTotalAfter = activeResourceTotal(resourcesAfter);
  const resourceGrowth = resourceTotalAfter - resourceTotalBefore;
  const listenerLeaks = ctx.emitter ? ctx.emitter.listenerCount('soak-probe') : 0;
  const heapSlopeMbPer100 = slopePer100(samples, 'heap');
  const handleSlopePer100 = slopePer100(samples, 'handles');
  const resourceSlopePer100 = slopePer100(samples, 'resources');
  const slopeGateActive = samples.length >= 8 && ticks >= 50;
  const reasons = [];
  if (errors.length) reasons.push('运行期出现 ' + errorCount + ' 条错误');
  if (Number.isFinite(targetTicks) && ticks < targetTicks) reasons.push('未完成目标轮次 ' + ticks + '/' + targetTicks);
  if (heapGrowthMb > opt.maxHeapGrowthMb) reasons.push('堆增长 ' + heapGrowthMb + 'MB 超过上限 ' + opt.maxHeapGrowthMb + 'MB');
  if (handleGrowth > 2) reasons.push('活动句柄增长 ' + handleGrowth + ' 超过上限 2');
  if (listenerLeaks > 0) reasons.push('探针监听器残留 ' + listenerLeaks + ' 个');
  if (slopeGateActive && heapSlopeMbPer100 > opt.maxHeapSlopeMbPer100) {
    reasons.push('堆斜率 ' + heapSlopeMbPer100 + 'MB/100轮 超过上限 ' + opt.maxHeapSlopeMbPer100);
  }
  if (slopeGateActive && handleSlopePer100 > opt.maxHandleSlopePer100) {
    reasons.push('句柄斜率 ' + handleSlopePer100 + '/100轮 超过上限 ' + opt.maxHandleSlopePer100);
  }
  const summary = {
    schemaVersion: 2,
    startedAt,
    endedAt: new Date(opt.now()).toISOString(),
    durationMs: opt.now() - started,
    ticks,
    rounds: ticks,
    roundsTarget: Number.isFinite(targetTicks) ? targetTicks : null,
    intervalMs: opt.intervalMs,
    errors: errorCount,
    errorSamples: errors,
    heapStartAvgMb: Math.round(avg(earlyHeap) * 100) / 100,
    heapEndMb: endMem.heap,
    heapGrowthMb,
    maxHeapGrowthMb: opt.maxHeapGrowthMb,
    heapSlopeMbPer100,
    handleSlopePer100,
    resourceSlopePer100,
    maxHeapSlopeMbPer100: opt.maxHeapSlopeMbPer100,
    maxHandleSlopePer100: opt.maxHandleSlopePer100,
    slopeGateActive,
    sampleEvery,
    samples,
    rssMaxMb: rssMax,
    handlesBefore,
    handlesAfter,
    handleGrowth,
    resourcesBefore,
    resourcesAfter,
    resourceGrowth,
    listenerLeaks,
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
  const capMs = args.maxMinutes * 60 * 1000;
  const durationMs = Math.min(cliDurationMs(args), capMs);
  const startedWall = Date.now();
  runSoak({
    durationMs,
    intervalMs: args.intervalMs,
    maxTicks: args.rounds > 0 ? Infinity : args.maxTicks,
    rounds: args.rounds,
    sampleEvery: args.sampleEvery,
    maxHeapGrowthMb: args.maxHeapGrowthMb,
    seed: args.seed,
    quiet: args.quiet,
    heartbeatMs: args.heartbeatMs,
  }).then((summary) => {
    summary.wallMs = Date.now() - startedWall;
    summary.timeCapMs = capMs;
    summary.withinTimeCap = summary.wallMs <= capMs;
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