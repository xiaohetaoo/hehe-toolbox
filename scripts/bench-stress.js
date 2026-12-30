'use strict';
/* 重任务压力基准：大文件夹扫描（真实 worker）、批量媒体转码参数组装、压缩包条目安全校验。
 * 只做基准采样与基本结果校验，不写入用户数据；用法：
 *   node scripts/bench-stress.js [--runs=3] [--dirs=80] [--files-per-dir=12] [--media-iters=3000] [--archive-entries=4000] [--json]
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { performance } = require('perf_hooks');
const { runScanTree } = require('../lib/scan-tree-run.js');
const { createConvertArgs } = require('../ipc/media-convert-args.js');
const { inspectEntries } = require('../lib/archive-guard.js');

function argNum(name, def) {
  const hit = process.argv.find((x) => x.startsWith('--' + name + '='));
  if (!hit) return def;
  const n = Number(hit.slice(name.length + 3));
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : def;
}
const RUNS = argNum('runs', 3);
const DIRS = argNum('dirs', 80);
const FILES_PER_DIR = argNum('files-per-dir', 12);
const MEDIA_ITERS = argNum('media-iters', 3000);
const ARCHIVE_ENTRIES = argNum('archive-entries', 4000);
const JSON_OUT = process.argv.includes('--json');

function median(xs) {
  const a = xs.slice().sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
function p90(xs) {
  const a = xs.slice().sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.ceil(a.length * 0.9) - 1)];
}
function fmt(n) { return Number(n).toFixed(n >= 100 ? 0 : 2); }
function rssMb() { return process.memoryUsage().rss / (1024 * 1024); }

function makeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-bench-stress-'));
  let total = 0;
  for (let d = 0; d < DIRS; d++) {
    const dir = path.join(root, 'd' + String(d).padStart(3, '0'));
    fs.mkdirSync(dir, { recursive: true });
    for (let f = 0; f < FILES_PER_DIR; f++) {
      fs.writeFileSync(path.join(dir, 'f' + String(f).padStart(2, '0') + '.txt'), 'x'.repeat((f % 7) + 1));
      total++;
    }
  }
  return { root, total };
}

async function benchScan(root, expected) {
  const times = [];
  let peakRss = 0;
  for (let i = 0; i < RUNS; i++) {
    const cancelRef = { canceled: false, worker: null };
    const t0 = performance.now();
    const res = await runScanTree({
      root, maxDepth: 6, id: 'bench-' + i, cancelRef,
      send: () => {},
    });
    times.push(performance.now() - t0);
    peakRss = Math.max(peakRss, rssMb());
    if (res.files !== expected) throw new Error('扫描数量不符：' + res.files + ' != ' + expected);
  }
  return { name: '大文件夹扫描', runs: RUNS, unit: 'ms', median: median(times), p90: p90(times), note: expected + ' 个文件 / ' + DIRS + ' 个目录，worker 扫描', peakRssMb: peakRss };
}

async function benchMedia() {
  const conv = createConvertArgs({
    parseTimeSpec: (v) => { const n = Number(v); if (!Number.isFinite(n) || n < 0) throw new Error('bad time'); return n; },
    crfOrDefault: (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d),
    videoEncodeArgs: async (o) => ({ args: ['-c:v', o.vcodec || 'libx264', '-crf', String(o.crf == null ? 23 : o.crf), '-preset', o.preset || 'veryfast'], hw: false, encoder: 'cpu', family: null }),
  });
  const cases = [
    [{ format: 'mp4', vcodec: 'h264', crf: 24, fps: 30, scale: 1280 }, 'out.mp4'],
    [{ format: 'webm', crf: 32, fps: 24, mute: true, scale: 720 }, 'out.webm'],
    [{ format: 'gif', fps: 15, gifWidth: 480, ss: 1.5, to: 4 }, 'out.gif'],
    [{ format: 'mp3', acodec: 'libmp3lame', ss: 0, to: 60 }, 'out.mp3'],
  ];
  const times = [];
  let checksum = 0;
  for (let r = 0; r < RUNS; r++) {
    const t0 = performance.now();
    for (let i = 0; i < MEDIA_ITERS; i++) {
      const c = cases[i % cases.length];
      const built = await conv.buildConvertArgs('in' + i + '.mkv', c[1], c[0]);
      checksum += built.args.length;
    }
    times.push(performance.now() - t0);
  }
  if (!checksum) throw new Error('媒体参数基准无输出');
  return { name: '批量媒体转码参数组装', runs: RUNS, unit: 'ms', median: median(times), p90: p90(times), note: MEDIA_ITERS + ' 次/轮 × ' + RUNS + ' 轮，混合 mp4/webm/gif/mp3', checksum };
}

function benchArchive() {
  const entries = [];
  for (let i = 0; i < ARCHIVE_ENTRIES; i++) {
    const dir = i % 5 === 0;
    entries.push({ name: 'pack/sub' + (i % 40) + '/item' + i + (dir ? '/' : '.bin'), isDir: dir, size: dir ? 0 : 100 + (i % 997) });
  }
  const times = [];
  let totalBytes = 0;
  for (let r = 0; r < RUNS; r++) {
    const t0 = performance.now();
    const res = inspectEntries(entries, { maxEntries: ARCHIVE_ENTRIES + 10, maxTotalBytes: 1024 * 1024 * 1024 });
    times.push(performance.now() - t0);
    if (res.entries.length !== ARCHIVE_ENTRIES) throw new Error('条目数量不符：' + res.entries.length);
    totalBytes = res.totalBytes;
  }
  return { name: '压缩包条目安全校验', runs: RUNS, unit: 'ms', median: median(times), p90: p90(times), note: ARCHIVE_ENTRIES + ' 条目/轮 × ' + RUNS + ' 轮', totalBytes };
}

(async () => {
  const fx = makeFixture();
  try {
    const results = [];
    results.push(await benchScan(fx.root, fx.total));
    results.push(await benchMedia());
    results.push(benchArchive());
    if (JSON_OUT) {
      console.log(JSON.stringify({ generatedAt: new Date().toISOString(), fixtureFiles: fx.total, dirs: DIRS, results }, null, 2));
    } else {
      console.log('重任务压力基准（Node ' + process.version + '，CPU 核数 ' + os.cpus().length + '）');
      for (const r of results) {
        console.log('  ' + r.name.padEnd(14) + ' P50 ' + fmt(r.median).padStart(8) + ' ' + r.unit + '，P90 ' + fmt(r.p90).padStart(8) + ' ' + r.unit + '  (' + r.note + ')');
      }
    }
  } finally {
    try { fs.rmSync(fx.root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch (e) {}
  }
})().catch((e) => { console.error('压力基准失败：' + (e && e.stack || e)); process.exit(1); });