'use strict';
/* 测试分层入口（scripts/run-test-suite.js）行为测试：快速集/完整集任务构成、并行与串行阶段、参数覆盖。 */
const { t, done, assert } = require('./lib/harness');
const { tasksFor, runTask } = require('./run-test-suite');

t('TS1 快速集包含静态门禁、IPC 契约、改动单元测试与定向测试，且全部串行', () => {
  const plan = tasksFor('quick');
  assert.strictEqual(plan.parallel.length, 0, '快速集不应并行启动重任务');
  const ids = plan.serial.map((x) => x.id);
  assert.deepStrictEqual(ids, ['static-gates', 'ipc-contract', 'changed-unit', 'startup-taskcenter']);
  const staticTask = plan.serial[0];
  assert.ok(staticTask.args.join(' ').includes('release:verify'), '静态门禁应调用 release:verify（含类型检查与静态检查）');
  const changed = plan.serial.find((x) => x.id === 'changed-unit');
  assert.ok(changed.args.includes('--changed') && changed.args.includes('--unit') && changed.args.includes('--fast') && changed.args.includes('--quick-core'));
  assert.ok(plan.serial.every((x) => x.cmd && Array.isArray(x.args) && x.args.length > 0));
});

t('TS2 完整集默认不附带长时间浸泡，显式传 --soak-minutes 才启动', () => {
  const plan = tasksFor('full');
  const pids = plan.parallel.map((x) => x.id).sort();
  assert.deepStrictEqual(pids, ['all-regression', 'coverage', 'perf-budget', 'r341-perf'], '默认完整集不应再附带 8 小时浸泡');
  assert.strictEqual(plan.serial.length, 0);
  assert.deepStrictEqual(plan.post.map((x) => x.id), ['package-consistency']);
  const custom = tasksFor('full', { soakMinutes: 5 });
  const soak = custom.parallel.find((x) => x.id === 'soak');
  assert.ok(soak, '显式指定浸泡时长后应加入浸泡任务');
  assert.ok(soak.args.includes('--minutes'));
  assert.strictEqual(soak.args[soak.args.indexOf('--minutes') + 1], '5', '应支持显式指定浸泡时长');
  const coverage = plan.parallel.find((x) => x.id === 'coverage');
  assert.ok(coverage.args.some((a) => /coverage-report\.js$/.test(a)));
});

t('TS4 轻量集只跑改动模块 fast unit，不跑静态门禁也不启动 Electron', () => {
  const plan = tasksFor('lite');
  assert.strictEqual(plan.parallel.length, 0);
  assert.deepStrictEqual(plan.serial.map((x) => x.id), ['changed-unit']);
  assert.deepStrictEqual(plan.post, []);
  const args = plan.serial[0].args;
  assert.ok(args.includes('--changed') && args.includes('--unit') && args.includes('--fast') && args.includes('--quick-core'));
  assert.ok(!args.includes('electron'));
});

t('TS3 未知测试集被明确拒绝；runTask 能识别子进程成功与失败退出码', async () => {
  assert.throws(() => tasksFor('nope'), /未知测试集/);
  const ok = await runTask({ id: 'ok', label: '成功探针', cmd: process.execPath, args: ['-e', 'process.exit(0)'] });
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(ok.code, 0);
  const bad = await runTask({ id: 'bad', label: '失败探针', cmd: process.execPath, args: ['-e', 'process.exit(3)'] });
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(bad.code, 3);
});

done();