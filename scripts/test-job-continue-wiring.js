'use strict';
/* 「任务续跑」接线检查。
 * 分级逻辑由 test-job-continue.js（15 条）覆盖；这里锁的是页面真的用上了：
 *   · shouldKillJob 被注册到全局
 *   · 5 个会在离页 kill 的页面改用了它
 *   · **用户点「停止」的路径不变**（那是明确意图，不该被分级影响）
 */
const { srcText } = require('./lib/harness');
const assert = require('assert');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const boot = srcText('js/page-lifecycle-boot.js');

t('KC1 shouldKillJob 挂在全局上', () => {
  /* 锁的是：判据函数没导出 —— 各页面调 window.shouldKillJob 得到 undefined，
   * 离页时直接抛 TypeError，界面复位整段不执行。 */
  assert.ok(/g\.shouldKillJob\s*=\s*shouldKillJob/.test(boot), '没挂到全局');
});

t('KC2 shouldKillJob 在判据缺失时返回 true（保守杀掉）', () => {
  /* 锁的是：没判据时返回 false —— 任务留在后台但没人能停。
   * 只能源码断言：这是防御性分支，要构造 JobQueue 不存在的浏览器环境。 */
  const seg = boot.slice(boot.indexOf('function shouldKillJob'), boot.indexOf('function shouldKillJob') + 700);
  assert.ok(/if \(!Q \|\| typeof Q\.continuesOnLeave !== 'function'\)\s*return true/.test(seg),
    '判据缺失时没有保守返回 true');
});

t('KC3 shouldKillJob 对空 id 返回 false', () => {
  /* 锁的是：jobId 为 null 时也去杀 —— 会向主进程发一个无意义的 kill。 */
  assert.ok(/if \(!jobId\)\s*return false/.test(boot), '空 id 没短路');
});

t('KC4 bootstrapPageLifecycle 自动注入分级判据', () => {
  /* 锁的是：注入没做 —— 各页面即使改用了 trackJob 也拿不到分级，
   * 「任务续跑」等于没启用。 */
  assert.ok(/merged\.continuesOnLeave = root\.JobQueue\.continuesOnLeave/.test(boot),
    '没有自动注入 continuesOnLeave');
});

/* ---- 页面接线 ---- */
const PAGES = [
  ['js/tools/dir-move.js', 'dir-move'],
  ['js/tools/scheduled-backup.js', 'scheduled-backup'],
  ['js/tools/net-tools.js', 'net-tools'],
  ['js/tools/media/av-convert.js', 'av-convert'],
  ['js/tools/media/video-press.js', 'video-press'],
  ['js/tools/media/video-trim.js', 'video-trim'],
];

for (const [rel, name] of PAGES) {
  t('KC5 ' + name + ' 的离页 kill 走了分级判断', () => {
    /* 锁的是：页面仍然无条件 kill —— bg/long 档任务切页就白跑。
     * 只能源码断言：要验的是"kill 调用被 if 包住"这个形态。 */
    const src = srcText(rel);
    assert.ok(/shouldKillJob\(/.test(src), name + ' 没有使用 shouldKillJob');
  });
}

/* 【target-size 是"反向"的一页，单独立一条】
 * 它是**渲染层驱动循环**：任务只是"主进程负责写文件"，进度与收尾全靠
 * onLeave 之后仍在运行的渲染循环。把任务按 long 档留着，而循环已经退出，
 * 结果是主进程继续写盘、没人跟进、没人 kill，页面还写着"处理已停止"。
 * 所以它的离页必须**无条件 kill**，与上面三页的"按分级决定"正好相反。
 * 这条替换了原来把它塞进 PAGES 的写法 —— 那种写法会把"留任务"当成正确，
 * 正是本轮修掉的缺陷。 */
t('KC5b target-size 离页必须无条件 kill（循环驱动型，留着就是孤儿）', () => {
  const src = srcText('js/tools/target-size.js');
  /* 锁的是：把分级判据套到循环驱动型页面上 —— 任务留下、循环已退，成为孤儿。 */
  assert.ok(!/shouldKillJob\(/.test(src), 'target-size 的离页又用上了分级判据');
  const i = src.indexOf('onLeave() {');
  assert.ok(i > 0, '找不到 onLeave');
  const seg = src.slice(i, i + 600);
  /* 锁的是：onLeave 里没有真的 kill（只是置标志/复位界面）。 */
  assert.ok(/JOB\.KILL/.test(seg), 'onLeave 里没有 kill');
});

t('KC6 net-tools 的多处 kill 都加了判断', () => {  /* 锁的是：只改了第一处，其余（Ping/追踪/下载/测速）仍然无条件杀。 */
  const src = (srcText('js/tools/net-tools.js') + '\n' + srcText('js/tools/net-extra.js'));
  const n = (src.match(/shouldKillJob\(/g) || []).length;
  assert.ok(n >= 4, 'net-tools 只有 ' + n + ' 处用了判据，应 >= 4');
});

t('KC7 用户点「停止」的路径不过分级（那是明确意图）', () => {
  /* 锁的是：把停止按钮也改成 shouldKillJob —— 用户点停止却没停，
   * 而界面上按钮已经变了，等于把任务留在后台且用户以为停了。
   * 判据：停止按钮的回调里应该是无条件 kill（doStop/stopXxx 函数）。 */
  const src = (srcText('js/tools/file-tools.js') + '\n' + srcText('js/tools/file-search.js'));
  /* file-tools 的 doStop 是用户主动停，里面必须无条件 kill */
  const i = src.indexOf('function doStop');
  assert.ok(i > 0, '找不到 doStop');
  const seg = src.slice(i, i + 800);
  /* 锁的是：doStop 是用户主动点停止，必须无条件 kill、且不许被分级拦下 —— 否则按钮变了任务还在跑。 */
  assert.ok(/JOB\.KILL/.test(seg), 'doStop 里没有 kill');
  assert.ok(!/shouldKillJob/.test(seg), 'doStop 被加了分级 —— 用户点停止却停不下来');

  /* 【扩展：本轮真实踩到的回归】批量给 onLeave 加分级时，脚本把
   * target-size 的停止按钮也一起改了，test-targetsize-cancel 报红才发现。
   * 所以逐个检查其它页面：停止按钮之后那段不许出现 shouldKillJob。 */
  const OTHERS = [
    ['js/tools/target-size.js', "const cancelBtn = btn('停止'"],
    ['js/tools/media/video-press.js', "const cancelBtn = btn('取消'"],
    ['js/tools/media/video-trim.js', "const cancelBtn = btn('取消'"],
  ];
  /* 【本轮抓到的一处漏网】下载器的取消按钮写法是 `stopBtn = btn('取消', ...) → doCancel`，
   * 上面那批按 `cancelBtn = btn(...)` 找的检查扫不到它，于是它一直带着
   * `shouldKillJob`（bg 档 → 点取消不停，界面还写"已取消"）。
   * 这里直接按函数名查，不再依赖按钮变量名。 */
  const CANCEL_FNS = [
    ['js/tools/net-extra.js', 'function doCancel()'],
  ];
  for (const [rel, marker] of CANCEL_FNS) {
    const s3 = srcText(rel);
    const k = s3.indexOf(marker);
    assert.ok(k > 0, rel + ' 找不到 ' + marker);
    const seg3 = s3.slice(k, k + 700);
    /* 锁的是：用户主动取消的路径里又出现分级判据 —— 点了停不下来（本轮修过）。 */
    assert.ok(!/shouldKillJob/.test(seg3), rel + ' 的取消函数被加了分级 —— 用户点取消却停不下来');
    /* 锁的是：取消函数里必须真的有 kill（只置标志/复位界面等于没停）。 */
    assert.ok(/JOB\.KILL/.test(seg3), rel + ' 的取消函数里没有 kill');
  }
  for (const [rel, marker] of OTHERS) {
    const s2 = srcText(rel);
    const j = s2.indexOf(marker);
    if (j < 0) continue;                       // 该页没有这个按钮就跳过
    const seg2 = s2.slice(j, j + 500);
    /* 锁的是：这是"该页的停止按钮确实会 kill"的前置筛选，不是断言本身
     * （真正的断言在下面 assert.ok(!/shouldKillJob/...)）。
     * SA-4 的扫描器把这种 .test() 也算作源码匹配断言，故补此说明。 */
    if (!/JOB\.KILL/.test(seg2)) continue;     // 不是 kill 型停止，跳过
    /* 锁的是：停止按钮/取消按钮被加了分级 —— 点了停不下来。 */
    assert.ok(!/shouldKillJob/.test(seg2),
      rel + ' 的停止按钮被加了分级 —— 用户点停止却停不下来');
  }
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
