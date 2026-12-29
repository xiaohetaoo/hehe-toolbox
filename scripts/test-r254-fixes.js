'use strict';
/* R254 夜间审查的修复回归：
 *   1. 目标体积：取消后不再把已停止的图片标成失败、不弹失败弹窗/完成 toast，
 *      离页后迟到的 COMPRESS_AV 结果不再写旧 DOM；图片多轮逼近在建出候选后
 *      发现已取消会清掉候选并退出。
 *   2. 环境安装：取消发生在 accepted 之前时保留订阅等待 id 补杀，期间禁止
 *      新安装抢占 pending 状态，离页/回页/失败收尾都不留下悬空取消意图。
 *   3. 设置页依赖安装失败分支离页后不写 detached 节点、不弹全局 toast。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const TOOLS = readTree('js/tools');
const LIB = readTree('lib');

t('R254-01 目标体积离页后迟到的音视频结果不再写旧界面', () => {
  /* 锁的是：await 返回后缺少离页 token 守卫，旧结果仍写 DOM/弹提示。 */
  const i = TOOLS.indexOf('Channels.CHANNELS.TARGET.COMPRESS_AV');
  assert.ok(i > 0, '找不到 COMPRESS_AV 调用');
  const seg = TOOLS.slice(i, i + 700);
  /* 锁的是：await 之后的离页 token 守卫被删掉，旧结果会覆盖已离开页面的状态。 */
  assert.ok(/if \(runToken !== targetRunSeq\)\s+return;[\s\S]{0,80}runJobId = r\.id;/.test(seg),
    'COMPRESS_AV 返回后缺少离页守卫');
});

t('R254-02 目标体积取消后的收尾不报失败弹窗/成功 toast，进度条不误隐新一轮', () => {
  /* 锁的是：取消（零失败）仍走 failCount === 0 分支弹「全部完成」成功 toast。 */
  assert.ok(/if \(canceled\)\s+toast\('已停止：已完成 \{v0\} 个文件仍保留', 'warn'\);\s*else if \(failCount === 0\)\s+toast\(/.test(TOOLS),
    '取消后的 toast 分支未与完成分支隔离');
  /* 锁的是：取消后仍弹出「部分文件未能压到目标体积」的失败 alertBox。 */
  assert.ok(/if \(canceled\)\s+toast\([\s\S]{0,200}?else if \(failCount === 0\)\s+toast\([\s\S]{0,200}?else if \(failures\.length\)\s+window\.ui\.alertBox/.test(TOOLS),
    '取消后的失败 alertBox 没有隔离在非取消分支');
  /* 锁的是：旧一趟 800ms 延迟隐藏会隐藏紧接着新一轮的进度条。 */
  assert.strictEqual((TOOLS.match(/setTimeout\(\(\) => \{\s+if \(!running\)\s+prog\.hide\(\); \}, 800\)/g) || []).length, 2,
    '进度条延迟隐藏仍缺少 running 守卫');
  /* 锁的是：图片多轮逼近在 EVAL_IMAGE 后取消仍提交候选文件。 */
  assert.ok(/TARGET\.EVAL_IMAGE[\s\S]{0,400}?if \(canceled\) \{[\s\S]{0,180}?OWN_DELETE, cand[\s\S]{0,120}?return \{ ok: false, err: '已取消' \}/.test(TOOLS),
    '图片压缩在判定后缺少取消清理候选');
  /* 锁的是：已停止的图片仍被计成失败并标 ✗。 */
  assert.ok(TOOLS.includes("tagText: '已停止', tagClass: 'tag-gray', pct: 100, rowText: '已停止'"),
    '取消中的图片行没有显示已停止状态');
});

t('R254-03 环境安装取消等待 accepted 期间的状态收口', () => {
  /* 锁的是：取消意图尚未兑现时允许立即开第二次安装，新订阅会抢走旧任务 id。 */
  assert.ok(/if \(pendingKillEnv\)\s+return toast\('正在取消上一次安装，请稍候', 'warn'\);/.test(TOOLS),
    'pending 取消期间未阻止新安装');
  /* 锁的是：安装入口无条件清零 pendingKillEnv，上一趟无人补杀。 */
  assert.ok(!/bindEnvProgress\(\);\s*pendingKillEnv = false;\s*const runToken = \+\+installRunSeq;/.test(TOOLS),
    '安装入口仍无条件清空 pendingKillEnv');
  /* 锁的是：拿到 accepted 补杀后不退订临时监听，旧订阅会继续影响新任务。 */
  assert.ok(/pendingKillEnv\) \{[\s\S]{0,240}?JOB\.KILL, d\.id[\s\S]{0,140}?unsubEnv\(\)/.test(TOOLS),
    '补杀 accepted 后未退订环境进度订阅');
  /* 锁的是：离页无条件退订，取消后迟到 accepted 无人接住。 */
  assert.ok(/if \(!pendingKillEnv && unsubEnv\) \{\s+try \{\s+unsubEnv\(\{ retire: false \}\);\s+\}\s+catch \(e\) \{\s*\}\s+unsubEnv = null;\s+\}/.test(TOOLS),
    '环境页离页退订未保留 pending 取消订阅');
  /* 锁的是：回页时无条件重绑，冲掉等待补杀的旧订阅。 */
  assert.ok(/if \(!pendingKillEnv\)\s+bindEnvProgress\(\{ retire: false \}\);/.test(TOOLS),
    '环境页回页重绑未避开 pending 取消窗口');
});

t('R254-04 设置页依赖安装失败分支离页后不写旧节点/不弹全局提示', () => {
  /* 锁的是：installCatalogApp / installFfmpegEngine 的 catch 分支在离页后仍写 stateEl 并 toast。 */
  assert.ok((LIB.match(/if \(!alive\(\)\)\s+return;/g) || []).length >= 5,
    '设置页依赖安装失败分支缺少离页存活守卫');
  /* 锁的是：FFmpeg 安装 catch 仍无 alive 守卫。 */
  assert.ok(/catch \(e\) \{\s*if \(!alive\(\)\)\s+return;\s*const msg = \(win\.api/.test(LIB),
    'FFmpeg 安装失败分支缺少存活守卫');
});

t('R254-05 目录搬家离页后后台收尾不写旧步骤卡/不弹全局 toast', () => {
  /* 锁的是：MOVE 调用后缺少离页代数守卫，任务在后台完成仍会在新页面弹「搬家完成」。 */
  assert.ok(/if \(myRun !== runSeq\) \{\s+runClaimedId = null;\s+return;\s+\}/.test(TOOLS),
    '目录搬家 MOVE 返回后缺少离页守卫');
  /* 锁的是：失败分支离页后仍弹「搬家失败」全局 toast。 */
  assert.ok(TOOLS.includes('} catch (e) {\n          if (myRun !== runSeq) return;\n          toast(window.api.errText(e), \'error\');') ||
    /catch \(e\) \{\s*if \(myRun !== runSeq\)\s+return;\s*toast\(window\.api\.errText\(e\), 'error'\);/.test(TOOLS),
    '目录搬家失败分支缺少离页守卫');
  /* 锁的是：过期那趟的 finally 仍复位界面，可能解开用户已重新开始的新一轮按钮。 */
  assert.ok(/if \(myRun === runSeq\) \{\s+runClaimedId = null;\s+goBtn\.disabled = done \? true : false;\s+\}/.test(TOOLS),
    '目录搬家 finally 未按代数隔离界面复位');
});

t('R254-06 全局搜索建索引/清空索引离页后不弹 toast、不操作旧 DOM', () => {
  /* 锁的是：SEARCH.BUILD 阻塞返回后仍 toast 并触发 refreshEnv/doSearch 到已离开页面。 */
  assert.ok(/const r = await invoke\(Channels\.CHANNELS\.SEARCH\.BUILD, drive\);\s+if \(!alive\(\)\)\s+return;\s+toast\(/.test(TOOLS) &&
    TOOLS.includes('const alive = () => engTag.isConnected !== false;'),
    '建索引返回后缺少页面存活守卫');
  /* 锁的是：建索引失败分支离页后仍 toast，或失败后仍继续刷新和搜索。 */
  assert.ok(/\}\s+catch \(e\) \{\s+if \(!alive\(\)\)\s+return;\s+statsLine\.textContent/.test(TOOLS) &&
    /engTag\.textContent = '就绪';\s+engTag\.className = 'tag tag-gray';\s+await refreshEnv\(\);\s+if \(!alive\(\)\)\s+return;\s+doSearch\(\);/.test(TOOLS),
    '建索引失败/刷新后缺少页面存活守卫');
  /* 锁的是：refreshEnv 两个 await 返回后仍写已摘除的环境行和分区下拉。 */
  assert.ok(/if \(envLine\.isConnected === false\)\s+return;\s+envLine\.innerHTML = '';/.test(TOOLS),
    'refreshEnv 缺少离页守卫');
  /* 锁的是：清空索引 await 返回后仍弹全局 toast。 */
  assert.ok(/await invoke\(Channels\.CHANNELS\.SEARCH\.FREE\);\s+if \(envLine\.isConnected === false\)\s+return;\s+builtInfo = \{\};/.test(TOOLS) &&
    /\}\s+catch \(e\) \{\s+if \(envLine\.isConnected === false\)\s+return;\s+toast\(window\.api\.errText\(e\), 'error'\);\s+\}/.test(TOOLS),
    '清空索引流程缺少离页守卫');
});

done();