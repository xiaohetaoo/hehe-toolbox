'use strict';
/* 浸泡测试框架自测：用短时长与受控负载验证停止条件、错误统计与清理。 */
const assert = require('assert');
const fs = require('fs');
const { t, done } = require('./lib/harness');
const { runSoak, parseArgs } = require('./soak-test');

t('SH1 参数默认两小时且轮次/秒数/间隔可覆盖，超时上限可显式放宽', () => {
  const d = parseArgs([]);
  assert.strictEqual(d.minutes, 120);
  assert.strictEqual(d.maxMinutes, 120);
  assert.strictEqual(d.intervalMs, 1000);
  const o = parseArgs(['--seconds', '5', '--interval', '200', '--max-ticks', '4', '--rounds', '120', '--sample-every', '10', '--quiet']);
  assert.strictEqual(o.seconds, 5);
  assert.strictEqual(o.intervalMs, 200);
  assert.strictEqual(o.maxTicks, 4);
  assert.strictEqual(o.rounds, 120);
  assert.strictEqual(o.sampleEvery, 10);
  assert.strictEqual(o.quiet, true);
  const obs = parseArgs(['--minutes', '480', '--max-minutes', '480']);
  assert.strictEqual(obs.maxMinutes, 480);
  const bad = parseArgs(['--minutes', '-1', '--interval', 'x']);
  assert.strictEqual(bad.minutes, 120);
  assert.strictEqual(bad.intervalMs, 1000);
});

t('SH2 运行循环按轮数停止、清理自身临时目录并输出通过摘要', async () => {
  let seenDir = '';
  const summary = await runSoak({
    durationMs: 5000,
    intervalMs: 1,
    maxTicks: 4,
    workload: async (tick, ctx) => { seenDir = ctx.tmpDir; await fs.promises.writeFile(ctx.tmpDir + '/x', '1'); },
  });
  assert.strictEqual(summary.ticks, 4);
  assert.strictEqual(summary.errors, 0);
  assert.strictEqual(summary.pass, true, JSON.stringify(summary.reasons));
  assert.ok(summary.durationMs >= 0);
  assert.ok(!fs.existsSync(seenDir), '浸泡测试临时目录应被清理');
});

t('SH3 负载抛错被记录、不中断循环，错误样本最多保留 20 条', async () => {
  const summary = await runSoak({
    durationMs: 5000,
    intervalMs: 0,
    maxTicks: 25,
    workload: async (tick) => { throw new Error('boom-' + tick); },
  });
  assert.strictEqual(summary.ticks, 25);
  assert.strictEqual(summary.errors, 25);
  assert.strictEqual(summary.errorSamples.length, 20);
  assert.strictEqual(summary.pass, false);
  assert.ok(summary.reasons[0].includes('25'));
});

t('SH4 真实默认负载可稳定执行且堆增长阈值为正', async () => {
  const summary = await runSoak({ durationMs: 5000, intervalMs: 0, maxTicks: 12, maxHeapGrowthMb: 256 });
  assert.strictEqual(summary.ticks, 12);
  assert.strictEqual(summary.errors, 0);
  assert.ok(summary.maxHeapGrowthMb > 0);
  assert.ok(typeof summary.rssMaxMb === 'number' && summary.rssMaxMb > 0);
  assert.ok(summary.handleGrowth <= 2, '句柄增长异常：' + summary.handleGrowth);
  assert.strictEqual(summary.listenerLeaks, 0);
  assert.strictEqual(typeof summary.heapSlopeMbPer100, 'number');
  assert.strictEqual(typeof summary.handleSlopePer100, 'number');
});

t('SH5 指定轮次负载输出斜率样本，残留探针监听器会判定失败', async () => {
  const ok = await runSoak({ rounds: 120, durationMs: 60000, intervalMs: 0, sampleEvery: 10, maxHeapGrowthMb: 256 });
  assert.strictEqual(ok.ticks, 120);
  assert.strictEqual(ok.roundsTarget, 120);
  assert.strictEqual(ok.errors, 0);
  assert.strictEqual(ok.slopeGateActive, true);
  assert.ok(ok.samples.length >= 8);
  assert.strictEqual(ok.pass, true, JSON.stringify(ok.reasons));
  const { EventEmitter } = require('events');
  const bad = await runSoak({
    rounds: 3, durationMs: 60000, intervalMs: 0,
    workload: async (tick, ctx) => {
      if (!ctx.emitter) ctx.emitter = new EventEmitter();
      ctx.emitter.on('soak-probe', () => 1);
    },
  });
  assert.strictEqual(bad.listenerLeaks, 3);
  assert.strictEqual(bad.pass, false);
  assert.ok(bad.reasons.some((r) => r.includes('监听器')));
});

done();