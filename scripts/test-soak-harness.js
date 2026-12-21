'use strict';
/* 浸泡测试框架自测：用短时长与受控负载验证停止条件、错误统计与清理。 */
const assert = require('assert');
const fs = require('fs');
const { t, done } = require('./lib/harness');
const { runSoak, parseArgs } = require('./soak-test');

t('SH1 参数默认 8 小时且显式秒数/间隔可覆盖', () => {
  const d = parseArgs([]);
  assert.strictEqual(d.minutes, 480);
  assert.strictEqual(d.intervalMs, 1000);
  const o = parseArgs(['--seconds', '5', '--interval', '200', '--max-ticks', '4', '--quiet']);
  assert.strictEqual(o.seconds, 5);
  assert.strictEqual(o.intervalMs, 200);
  assert.strictEqual(o.maxTicks, 4);
  assert.strictEqual(o.quiet, true);
  const bad = parseArgs(['--minutes', '-1', '--interval', 'x']);
  assert.strictEqual(bad.minutes, 480);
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
});

done();