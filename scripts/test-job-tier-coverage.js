'use strict';
/* 分级表的覆盖率护栏：**每个已登记的任务前缀都必须有 tier**。
 *
 * ============ 锁的是哪个回归 ============
 * lib/job-queue.js 的 PREFIX_TIER 只覆盖了 11 个前缀，而 lib/job-id.js
 * 登记了 21 个。漏掉的那些会落到 `PREFIX_TIER[prefix] || 'kill'` 的兜底，
 * 也就是「离开页面即停止」：
 *   · job    —— 哈希计算（4 GB 镜像要读到尾，几分钟）
 *   · dedupe —— 重复文件查找（遍历整棵目录）
 *   · dirmv  —— 目录搬家（跨盘复制，可能小时级）
 *   · usn    —— NTFS 索引扫描（全盘）
 *   · env    —— 开发环境下载（几百 MB）
 * 用户点开始、去别的页面看一眼，回来发现任务已经没了，且界面上只留一行
 * 「已离开页面」。这不是"设计如此"，是分级表没跟上任务表。
 *
 * ============ 为什么断言的是表而不是行为 ============
 * 行为层（leave() 杀不杀）在 test-job-continue.js 里已经测过。这里要守住的是
 * **覆盖关系**：新增一个任务前缀时，作者必须同时想清楚它离页怎么办。
 * 这种"两张表要保持一致"的约束只能在表上断言，光测行为测不到（新前缀
 * 恰好没测就没红灯）。这也是 test-job-prefix-sync 用的同一套思路。
 */
const assert = require('assert');
const { readSrc } = require('./lib/harness');
const Q = require('../lib/job-queue');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

/* 从源码里取键，而不是 require：lib/job-id.js 是 UMD 但只导出函数，
 * JOB_PREFIXES 不在导出面里（改导出面会牵动 renderer 的加载方式）。
 * 锁的是：分级表与任务前缀表这两张表必须在**键**上完全对齐（漏一个就退化为离页即杀）；
 * 行为断言只能验证已知的几个 id，验不到"以后新增的前缀忘了分级"。 */
const SRC = readSrc('lib/job-id.js');
const body = SRC.match(/JOB_PREFIXES\s*=\s*\{([\s\S]*?)\n\};/);
assert.ok(body, 'job-id.js 里找不到 JOB_PREFIXES 定义');
const prefixes = [...body[1].matchAll(/^\s{2}([a-z0-9]+):/gm)].map((m) => m[1]);

/* ---- 1. 覆盖：登记过的前缀一个都不能漏 ---- */
t('T1 job-id 登记的每个前缀都在 PREFIX_TIER 里', () => {
  assert.ok(prefixes.length >= 20, '前缀表解析数量可疑：' + prefixes.length);
  const missing = prefixes.filter((p) => !Object.prototype.hasOwnProperty.call(Q.PREFIX_TIER, p));
  assert.deepStrictEqual(missing, [], '这些前缀没有分级（会退化为离页即杀）：' + missing.join(', '));
});

/* ---- 2. 分级值的合法性 ---- */
t('T2 每个 tier 值都是 TIERS 里存在的档位', () => {
  const bad = Object.entries(Q.PREFIX_TIER)
    .filter(([, v]) => !Object.prototype.hasOwnProperty.call(Q.TIERS, v))
    .map(([k, v]) => k + '→' + v);
  assert.deepStrictEqual(bad, [], '非法的档位名：' + bad.join(', '));
});

/* ---- 3. 关键任务必须续跑（这几条是"用户白等"的高发区） ---- */
t('T3 长任务离页续跑：哈希/查找/搬家/索引/下载/备份', () => {
  const mustContinue = ['job1', 'dedupe1', 'dirscan1', 'empty1', 'dirmv1', 'usn1', 'env1', 'bak1', 'tts1'];
  const stopped = mustContinue.filter((id) => !Q.continuesOnLeave(id));
  assert.deepStrictEqual(stopped, [], '这些任务离页被杀了：' + stopped.join(', '));
});

/* ---- 4. 秒级任务仍然杀（别把分级一刀切成"全续跑"） ---- */
t('T4 秒级任务仍然离页即停：扫描/快扫/内容搜索/端口/局域网/流式进程', () => {
  const mustStop = ['scan1', 'qs1', 'cs1', 'scanp1', 'lanscan1', 'speed1', 'exec1', 'ping1'];
  const kept = mustStop.filter((id) => Q.continuesOnLeave(id));
  assert.deepStrictEqual(kept, [], '这些任务本该停却继续跑：' + kept.join(', '));
});

/* ---- 5. exec 前缀已从 job 里分出来 ---- */
t('T5 持续进程用 exec 前缀，不再冒充"哈希计算"', () => {
  assert.ok(prefixes.indexOf('exec') >= 0, 'job-id 没登记 exec 前缀');
  assert.strictEqual(Q.tierOf('exec12'), 'kill', 'exec 应是 kill 档');
  assert.strictEqual(Q.tierOf('job12'), 'bg', 'job（哈希）应是 bg 档');
});

/* ---- 6. 未知前缀的保守兜底不能被改掉 ---- */
t('T6 没登记的前缀仍按 kill 兜底', () => {
  assert.strictEqual(Q.tierOf('zzz9'), 'kill');
  assert.strictEqual(Q.tierOf(''), 'kill');
  assert.strictEqual(Q.tierOf(null), 'kill');
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exitCode = fail ? 1 : 0;
