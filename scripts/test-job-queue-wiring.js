'use strict';
/* 任务队列的接线检查。
 * 分级逻辑由 test-job-queue.js（21 条）覆盖；这里锁三端：
 * 主进程真的返回任务、渲染层真的在查、界面真的显示了。 */
const fs = require('fs');
const path = require('path');
const { srcText } = require('./lib/harness');
const assert = require('assert');

/* 【为什么要把 exec-process 的源码一起读】exec / process 域（运行命令 /
 * 结束进程 / 进程详情 / 电源门禁）已经从 main.js 搬到 ipc/exec-process.js。
 * 这些断言原本在 main.js 里找源码片段，搬完之后自然找不到 ——
 * 不是功能坏了，是搜索位置要跟着走。
 * 【必须用 readSrc】它会剥注释，与 (srcText('main.js') + '\n' + EXEC_SRC) 格式一致；
 * 裸读保留注释会让切片错位（踩过一次）。 */
const EXEC_SRC = (() => {
  try { return srcText('ipc/exec-process.js'); }
  catch (e) { return ''; }
})();


let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const ROOT = path.resolve(__dirname, '..');
/* 【index.html 不能用 readSrc】readSrc 剥 // 注释会把 HTML 内容吃掉。 */
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const main = (srcText('main.js') + '\n' + EXEC_SRC);
const ind = srcText('js/job-indicator.js');
const app = srcText('js/app.js');

t('JQ1 JOB.LIST 在主进程里注册了', () => {
  /* 锁的是：通道登记在表里但没人实现 —— 渲染层轮询永远拿到 undefined，
   * 指示器一直显示 0（或一直报错）。 */
  assert.ok(/handle\(CH\.JOB\.LIST/.test(main), '主进程没有 JOB.LIST handler');
});

t('JQ2 JOB.LIST 只返回安全字段（不泄露 ownerWC 与 cancel 闭包）', () => {
  /* 锁的是：把整个 job 对象返回给渲染层 —— 那里面能直接杀任务，
   * 绕开了 job:kill 的归属校验。 */
  const seg = main.slice(main.indexOf('handle(CH.JOB.LIST'), main.indexOf('handle(CH.JOB.LIST') + 1400);
  assert.ok(/showsInIndicator/.test(seg), '没有按分级过滤');
/* 锁的是：把整个 job 对象返回给渲染层 —— 里面带着 ownerWC 与
   * cancel 闭包，等于绕开 job:kill 的归属校验直接杀别人窗口的任务。
   * 只能源码断言：要验的是返回值的字段集合。 */
  assert.ok(!/ownerWC/.test(seg), '把 ownerWC 返回出去了');
/* 锁的是：cancel 闭包被序列化返回 —— IPC 不能传函数，实战里会变成
   * undefined，而调用方以为能取消。
   * 只能源码断言：要验的是返回值里没有这个字段。 */
  assert.ok(!/cancel:/.test(seg), '把 cancel 闭包返回出去了');
});

t('JQ3 主进程按分级过滤（秒级任务不进列表）', () => {
  /* 锁的是：Ping 之类离页即杀的任务也出现在"后台任务"里，
   * 用户以为有个任务在跑，其实早停了。 */
/* 锁的是：Ping 这类离页即杀的任务也进"后台任务"列表 ——
   * 用户以为它在跑，其实早停了。只能源码断言：要验的是过滤调用的存在。 */
  assert.ok(/jobQueue\.showsInIndicator/.test(main), '没有用分级判据');
/* 锁的是：返回值缺 tier —— 界面上无法说明"这任务离页后会继续"。 */
  assert.ok(/jobQueue\.tierOf/.test(main), '没有返回 tier');
});

t('JQ4 任务登记时自动打 startedAt（不靠调用方记得传）', () => {
  /* 锁的是：几十个 handler 各自传时间戳，漏一个就显示"已运行 0 秒"。 */
  const jo = srcText('lib/job-owner.js');
/* 锁的是：startedAt 靠几十个 handler 各自记得传，漏一个就显示
   * "已运行 0 秒"。只能源码断言：要验的是登记入口里自动打点。 */
  assert.ok(/startedAt/.test(jo), 'OwnerJobMap 没有补 startedAt');
/* 锁的是：无条件覆盖 startedAt —— 迁移期显式传值的代码会被改掉。 */
  assert.ok(/'startedAt' in job/.test(jo), '没有防覆盖判断');
});

t('JQ5 指示器移出首屏进入 jobIndicator 懒加载组，进度归一先于指示器', () => {
  /* 锁的是：非首屏必需的任务指示器又回到 index.html 同步解析，首屏体积反弹。 */
  assert.ok(!html.includes('<script src="js/job-indicator.js">'), 'job-indicator.js 不应再占首屏同步脚本');
  assert.ok(!html.includes('<script src="lib/job-progress.js">'), 'job-progress.js 不应再占首屏同步脚本');
  const lazy = srcText('js/lazy-libs.js');
  const m = /jobIndicator:\s*\[([^\]]+)\]/.exec(lazy);
  assert.ok(m, 'LazyLib 缺少 jobIndicator 组');
  /* 锁的是：jobIndicator 懒加载组漏放进度归一或顺序颠倒，指示器绘制进度条时拿不到 JobProgress。 */
  assert.ok(/lib\/job-progress\.js/.test(m[1]) && /js\/job-indicator\.js/.test(m[1]), 'jobIndicator 组缺少脚本');
  assert.ok(m[1].indexOf('lib/job-progress.js') < m[1].indexOf('js/job-indicator.js'), 'job-progress 必须先于 job-indicator');
});

t('JQ6 首帧后加载指示器并挂到顶栏宿主', () => {
  /* 锁的是：组件拆到懒加载组却没人补挂 —— 用户永远看不到任务入口。 */
  const extras = srcText('js/app-extras.js');
  assert.ok(/ensure\('jobIndicator'\)/.test(extras), 'app-extras 没有加载 jobIndicator 组');
  assert.ok(/JobIndicator\.mount/.test(extras), 'app-extras 没有挂载任务指示器');
  const mountHost = extras.slice(extras.indexOf('function mountJobIndicatorHost'), extras.indexOf('function mountJobIndicatorHost') + 220);
  /* 锁的是：已加载后独立窗因语言切换重建外壳，新宿主只登记不补挂，指示器从顶栏消失。 */
  assert.ok(/window\.JobIndicator\)\s*window\.JobIndicator\.mount\(host\)/.test(mountHost), '已加载的指示器未在宿主重建时立即挂载');
  /* 锁的是：独立工具窗没有登记任务指示器宿主，懒加载完成后无处可挂。 */
  assert.ok(/mountJobIndicatorHost/.test(app), 'app.js 没有登记独立工具窗宿主');
});

t('JQ7 轮询在无任务时放慢（不空转占资源）', () => {
  /* 锁的是：固定 2 秒一次 —— 没任务时也在不停 IPC，笔记本上费电。 */
/* 锁的是：固定间隔轮询 —— 没任务时也在不停 IPC，笔记本上费电。 */
  assert.ok(/POLL_IDLE_MS/.test(ind) && /POLL_BUSY_MS/.test(ind), '没有两档轮询间隔');
  const idle = Number((/POLL_IDLE_MS\s*=\s*(\d+)/.exec(ind) || [])[1]);
  const busy = Number((/POLL_BUSY_MS\s*=\s*(\d+)/.exec(ind) || [])[1]);
  assert.ok(idle > busy, '空闲间隔应该大于忙时间隔：idle=' + idle + ' busy=' + busy);
});

t('JQ8 请求失败时不把列表清空（避免误报"没有任务"）', () => {
  /* 锁的是：catch 里把 lastItems 清成 [] —— 主进程抖一下，
   * 用户就看到"任务全没了"，实际还在跑。 */
  const seg = ind.slice(ind.indexOf('async function refresh'), ind.indexOf('async function refresh') + 900);
  const catchSeg = seg.slice(seg.indexOf('catch'));
/* 锁的是：catch 里把列表清空 —— 主进程抖一下用户就看到"任务全没了"，
   * 实际它们还在跑。只能源码断言：要验的是 catch 分支不写这个变量。 */
  assert.ok(!/lastItems\s*=\s*\[\]/.test(catchSeg), '失败时清空了列表');
});

t('JQ9 面板里能取消任务', () => {
  /* 锁的是：只能看不能停 —— 发现任务卡住了也没法治。 */
/* 锁的是：只能看不能停 —— 发现任务卡住也没法治。 */
  assert.ok(/JOB\.KILL/.test(ind), '面板里没有取消入口');
});

t('JQ10 没有任务时指示器隐藏（不占顶栏空间）', () => {
  /* 锁的是：一直显示"0 个任务"—— 顶栏在 720px 窗口下很挤。 */
/* 锁的是：一直显示"0 个任务"—— 顶栏在 720px 窗口下很挤。 */
  assert.ok(/display.*none|display = 'none'/.test(ind), '没有隐藏逻辑');
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
