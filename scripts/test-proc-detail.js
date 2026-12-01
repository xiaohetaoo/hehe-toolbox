'use strict';
/* 进程详情增强的接线检查。
 *
 * 解析逻辑本身由 test-net-parse.js（12 条）覆盖；这里锁的是
 * 「主进程真的把端口数据算进返回值、渲染层真的把它显示出来」——
 * 少了任一半，用户看到的还是原来那几行。 */
const { readSrc } = require('./lib/harness');
const assert = require('assert');

/* 【为什么要把 exec-process 的源码一起读】exec / process 域（运行命令 /
 * 结束进程 / 进程详情 / 电源门禁）已经从 main.js 搬到 ipc/exec-process.js。
 * 这些断言原本在 main.js 里找源码片段，搬完之后自然找不到 ——
 * 不是功能坏了，是搜索位置要跟着走。
 * 【必须用 readSrc】它会剥注释，与 (readSrc('main.js') + '\n' + EXEC_SRC) 格式一致；
 * 裸读保留注释会让切片错位（踩过一次）。 */
const EXEC_SRC = (() => {
  try { return readSrc('ipc/exec-process.js'); }
  catch (e) { return ''; }
})();


let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const main = (readSrc('main.js') + '\n' + EXEC_SRC);
const ui = readSrc('js/tools/sys-tools.js');

t('P1 PROC.DETAIL 会调用 netstat 并解析', () => {
  /* 锁的是：进程详情只返回 path/cmdline 时，用户要自己开 netstat 查 PID。 */
  assert.ok(/PROC\.DETAIL[\s\S]{0,1200}?netstat/.test(main), '主进程没有查 netstat');
  assert.ok(/netParse\.parseNetstat/.test(main), '没有用解析器');
  assert.ok(/netParse\.connectionsOf/.test(main), '没有按 pid 筛选');
});

t('P2 PROC.DETAIL 返回端口数据（listening/outgoing/total）', () => {
  /* 锁的是：算出来却没返回 —— 界面拿不到，等于没做。 */
  const seg = main.slice(main.indexOf('handle(CH.PROC.DETAIL'), main.indexOf('handle(CH.PROC.DETAIL') + 1800);
  assert.ok(/listening/.test(seg) && /outgoing/.test(seg), '返回值里没有 listening/outgoing');
});

t('P3 端口查询失败不拖垮整个详情', () => {
  /* 锁的是：netstat 抛错（进程刚退出时常见）让用户连路径都看不到。 */
  const seg = main.slice(main.indexOf('handle(CH.PROC.DETAIL'), main.indexOf('handle(CH.PROC.DETAIL') + 1800);
  assert.ok(/try\s*\{[\s\S]{0,300}?netstat/.test(seg), 'netstat 调用不在 try 里');
});

t('P4 详情弹窗里显示了网络连接', () => {
  /* 锁的是：主进程给了数据、界面上没有这一行。 */
  assert.ok(/网络连接/.test(ui), '详情弹窗没有「网络连接」项');
  assert.ok(/portNode/.test(ui), '没有渲染端口节点');
});

t('P5 没有连接时给出说明而不是留空白', () => {
  /* 锁的是：空白格让人以为"加载失败"，实际是这个进程真没连接。 */
  assert.ok(/没有网络连接/.test(ui), '缺少空状态文案');
});

t('P6 显示了父进程 PID', () => {
  /* 锁的是：详情弹窗里缺「父进程 PID」这一行 —— 用户看不出进程被谁拉起，
   * 排查某个进程是谁启动的只能靠任务管理器右键跳转。
   * 只能源码断言：弹窗要真跑 Electron 并点开详情才会渲染，
   * 而这里锁的是「这一项被列出来了」这个结构事实。 */
  assert.ok(/父进程 PID/.test(ui), '详情里没有父进程');
  assert.ok(/ppid/.test(main), '主进程没有返回 ppid');
});

t('P7 net-parse 已挂到 index.html（否则主进程 require 成功但渲染层无）', () => {
  /* net-parse 只在主进程用，不需要挂 index.html。
   * 这条锁的是「别把它错挂到渲染层」——那会多加载一个用不到的脚本。 */
  const html = readSrc('index.html');
  /* 锁的是：把只给主进程用的模块错挂到渲染层 —— 会多加载一个用不到的脚本。
   * 只能源码断言：这是「脚本加载表里有没有某一行」的结构事实。 */
  assert.ok(!html.includes('lib/net-parse.js'), 'net-parse 不该挂到 index.html（只给主进程用）');
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
