'use strict';
/* 发版流程脚本（scripts/release-tag.js / scripts/release-gate.js）的纯逻辑测试。 */
const assert = require('assert');
const path = require('path');
const { spawnSync } = require('child_process');
const { t, done } = require('./lib/harness');
const RT = require('./release-tag');
const RG = require('./release-gate');

t('RF1 版本号转 tag 仅接受 x.y.z 三段数字', () => {
  assert.strictEqual(RT.tagForVersion('0.15.2'), 'v0.15.2');
  assert.strictEqual(RT.tagForVersion('1.0.0'), 'v1.0.0');
  assert.throws(() => RT.tagForVersion('0.15'));
  assert.throws(() => RT.tagForVersion('v0.15.2'));
  assert.throws(() => RT.tagForVersion('0.15.2-beta'));
});

t('RF2 origin 地址解析兼认 GitHub 三种写法并生成 443 备用通道', () => {
  const a = RT.parseRemoteUrl('git@github.com:xiaohetaoo/hehe-toolbox.git');
  assert.ok(a);
  assert.strictEqual(a.owner, 'xiaohetaoo');
  assert.strictEqual(a.repo, 'hehe-toolbox');
  assert.strictEqual(a.fallbackSshUrl, 'ssh://git@ssh.github.com:443/xiaohetaoo/hehe-toolbox.git');
  const b = RT.parseRemoteUrl('https://github.com/xiaohetaoo/hehe-toolbox.git');
  assert.strictEqual(b.repo, 'hehe-toolbox');
  const c = RT.parseRemoteUrl('ssh://git@ssh.github.com:443/xiaohetaoo/hehe-toolbox.git');
  assert.strictEqual(c.owner, 'xiaohetaoo');
  assert.strictEqual(RT.parseRemoteUrl('https://gitee.com/xiaohetaoo/hehe-toolbox.git'), null);
  assert.strictEqual(RT.parseRemoteUrl(''), null);
});

t('RF3 工作区干净判定只容忍未跟踪的 promo/', () => {
  assert.deepStrictEqual(RT.filterDirtyLines('?? promo/a.png\n'), []);
  assert.deepStrictEqual(RT.filterDirtyLines('?? promo\n'), []);
  assert.strictEqual(RT.filterDirtyLines(' M main.js\n').length, 1);
  assert.strictEqual(RT.filterDirtyLines('?? promo/a.png\n?? other.txt\n').length, 1);
  assert.strictEqual(RT.filterDirtyLines('?? promos/a.png\n').length, 1);
});

t('RF4 package.json 与 lockfile 两处版本必须同步', () => {
  const good = RT.checkVersionSync({ version: '0.15.2' }, { version: '0.15.2', packages: { '': { version: '0.15.2' } } });
  assert.strictEqual(good.ok, true);
  const bad1 = RT.checkVersionSync({ version: '0.15.2' }, { version: '0.15.1', packages: { '': { version: '0.15.2' } } });
  assert.strictEqual(bad1.ok, false);
  assert.ok(bad1.message.includes('0.15.1'));
  const bad2 = RT.checkVersionSync({ version: '0.15.2' }, { version: '0.15.2', packages: { '': { version: '0.15.0' } } });
  assert.strictEqual(bad2.ok, false);
  assert.strictEqual(RT.checkVersionSync({ version: '0.15' }, { version: '0.15', packages: { '': { version: '0.15' } } }).ok, false);
});

t('RF5 CI 运行状态按同 commit 最新一条收敛为 success/failed/waiting/missing', () => {
  const sha = 'abc123';
  assert.strictEqual(RT.classifyCiRuns([], sha).state, 'missing');
  assert.strictEqual(RT.classifyCiRuns([{ headSha: 'other', status: 'completed', conclusion: 'success' }], sha).state, 'missing');
  assert.strictEqual(RT.classifyCiRuns([{ headSha: sha, status: 'in_progress' }], sha).state, 'waiting');
  assert.strictEqual(RT.classifyCiRuns([{ headSha: sha, status: 'completed', conclusion: 'success' }], sha).state, 'success');
  assert.strictEqual(RT.classifyCiRuns([{ headSha: sha, status: 'completed', conclusion: 'failure' }], sha).state, 'failed');
  const runs = [
    { headSha: sha, status: 'completed', conclusion: 'failure', createdAt: '2026-12-29T09:00:00Z', databaseId: 1 },
    { headSha: sha, status: 'completed', conclusion: 'success', createdAt: '2026-12-29T10:00:00Z', databaseId: 2 },
    { headSha: sha, status: 'completed', conclusion: 'failure', createdAt: '2026-12-29T09:30:00Z', databaseId: 3 },
  ];
  const c = RT.classifyCiRuns(runs, sha);
  assert.strictEqual(c.state, 'success');
  assert.strictEqual(c.run.databaseId, 2);
});

t('RF6 Release 工作流只认同 commit 的 push 触发记录', () => {
  const sha = 'abc123';
  const runs = [
    { headSha: sha, event: 'workflow_dispatch', databaseId: 1, createdAt: '2026-12-29T11:00:00Z' },
    { headSha: sha, event: 'push', databaseId: 2, createdAt: '2026-12-29T10:30:00Z' },
    { headSha: 'other', event: 'push', databaseId: 3, createdAt: '2026-12-29T10:40:00Z' },
  ];
  const picked = RT.pickReleaseRun(runs, sha);
  assert.ok(picked);
  assert.strictEqual(picked.databaseId, 2);
  assert.strictEqual(RT.pickReleaseRun([], sha), null);
});

t('RF7 发版 tag 参数解析支持演练与超时配置', () => {
  const d = RT.parseArgs([]);
  assert.strictEqual(d.dryRun, false);
  assert.strictEqual(d.noWaitRelease, false);
  assert.strictEqual(d.waitMin, 40);
  assert.strictEqual(d.pollSec, 15);
  const o = RT.parseArgs(['--dry-run', '--no-wait-release', '--wait-min', '12', '--poll-sec', '5']);
  assert.strictEqual(o.dryRun, true);
  assert.strictEqual(o.noWaitRelease, true);
  assert.strictEqual(o.waitMin, 12);
  assert.strictEqual(o.pollSec, 5);
  assert.strictEqual(RT.parseArgs(['--wait-min', 'abc']).waitMin, 40);
});

t('RF8 发版重门禁计划三路并行加可复现串行，--with-tests 串行前置完整测试', () => {
  const base = RG.buildPlan({});
  assert.deepStrictEqual(base.parallel.map((s) => s.id), ['preflight', 'coverage', 'mutation']);
  assert.deepStrictEqual(base.serial.map((s) => s.id), ['reproducible']);
  const noPre = RG.buildPlan({ noPreflight: true });
  assert.deepStrictEqual(noPre.parallel.map((s) => s.id), ['coverage', 'mutation']);
  const withTests = RG.buildPlan({ withTests: true });
  assert.deepStrictEqual(withTests.serial.map((s) => s.id), ['tests', 'reproducible']);
  assert.ok(base.parallel.every((s) => s.script.startsWith('scripts/')));
});

t('RF9 两个发版脚本的 --help 可直接运行且给出用法', () => {
  const root = path.resolve(__dirname, '..');
  for (const name of ['release-tag.js', 'release-gate.js']) {
    const r = spawnSync(process.execPath, [path.join(root, 'scripts', name), '--help'], { encoding: 'utf8', timeout: 30000 });
    assert.strictEqual(r.status, 0, name + ' --help failed: ' + r.stderr);
    assert.ok(r.stdout.includes('用法'), name + ' 缺少用法输出');
  }
});

t('RF10 轮询 Release 时同一 databaseId 的新快照会覆盖旧状态', () => {
  const prev = { databaseId: 7, status: 'in_progress', conclusion: null, url: 'u1' };
  const done = { databaseId: 7, status: 'completed', conclusion: 'success', url: 'u1' };
  assert.strictEqual(RT.nextReleaseRun(prev, done).status, 'completed');
  assert.strictEqual(RT.nextReleaseRun(prev, null), prev);
  const next = { databaseId: 8, status: 'queued', conclusion: null, url: 'u2' };
  assert.strictEqual(RT.nextReleaseRun(prev, next).databaseId, 8);
});

t('RF11 仅当 HEAD 已推送到上游时才允许继续等 CI', () => {
  assert.strictEqual(RT.isHeadPushed('abc1234', 'abc1234\n'), true);
  assert.strictEqual(RT.isHeadPushed('abc1234', 'def5678\n'), false);
  assert.strictEqual(RT.isHeadPushed('abc1234', ''), false);
  assert.strictEqual(RT.isHeadPushed('', ''), false);
});

done();