'use strict';
const assert = require('assert');
const path = require('path');
const { t, done, readMain, readTree } = require('./lib/harness');
const { scanBrace } = require('../lib/src-scan');
const mainSrc = readMain({ raw: true });

/* 定时任务归一化的行为测试（原 test-round13 的 3a / 3b / 3c / 24）。
 *
 * 锁的是：clean 类型的 hhmm 被丢掉（用户设的 03:00 变成默认时间）、
 * daily / loop 的既有语义被改坏、以及 armAllSchedules 在建窗后
 * 立刻对还没加载完的页面发确认提示（弹窗落在一个空白页上）。 */

/* ------------ 以下为迁移来的用例（断言逐字保留） ------------ */

/* ---------------- 以下助手随 round13 的用例一起迁来 ----------------
 * 都从主进程/渲染层源码里抽出**真实现**来跑，不是手写副本
 * （副本会与实现分叉，那样测试就假绿了）。 */
function loadNormSchedule() {
  /* 【不用注释当右边界】原实现靠「生成不重复的本地 id」那条注释定位结束，
   * 注释一改就报「找不到 normSchedule」。
   * 这段包含三个顶层声明（SCHED_TYPES / SCHED_MIN_EVERY_MIN / normSchedule），
   * 所以取「SCHED_TYPES 起 → normSchedule 函数体配平结束为止」。 */
  const start = mainSrc.indexOf('const SCHED_TYPES');
  assert.ok(start > 0, '找不到 SCHED_TYPES');
  const fnAt = mainSrc.indexOf('function normSchedule', start);
  assert.ok(fnAt > start, '找不到 normSchedule');
  const open = mainSrc.indexOf('{', fnAt);
  const end = scanBrace(mainSrc, open);
  assert.ok(end > open, 'normSchedule 括号不配平');
  return new Function('path', 'pathGuard', mainSrc.slice(start, end) + '\nreturn { normSchedule, SCHED_TYPES };')(require('path'), require('../lib/path-guard'));
}

t('3a normSchedule：clean 类型必须保留用户选的 hhmm', () => {
  const { normSchedule } = loadNormSchedule();
  const out = normSchedule({ type: 'clean', hhmm: '03:00', message: '' });
  assert.strictEqual(out.hhmm, '03:00',
    'clean 任务的 hhmm 被丢掉了 —— armSchedule 会退回默认 09:00，界面也会显示 undefined。实际 ' + JSON.stringify(out));
});

t('3b normSchedule：daily 行为不变，非法时间仍然拒绝', () => {
  const { normSchedule } = loadNormSchedule();
  assert.strictEqual(normSchedule({ type: 'daily', hhmm: '9:05', message: 'x' }).hhmm, '09:05',
    'daily 的补零行为不该变');
  assert.throws(() => normSchedule({ type: 'daily', hhmm: '25:00', message: 'x' }), /超出范围/);
  assert.throws(() => normSchedule({ type: 'clean', hhmm: 'abc' }), /HH:MM/);
});

t('3c normSchedule：loop 仍只需要 everyMin，且不接受 NaN', () => {
  const { normSchedule } = loadNormSchedule();
  const r = normSchedule({ type: 'loop', everyMin: 15, message: 'hi' });
  assert.strictEqual(r.everyMin, 15);
  assert.ok(!('hhmm' in r), 'loop 不该带 hhmm');
  assert.throws(() => normSchedule({ type: 'loop', everyMin: 'abc' }), /数字/);
});

t('3d normSchedule：源目录下名为 ..backup 的子目录也必须算“里面”', () => {
  const { normSchedule } = loadNormSchedule();
  const src = path.join('C:\\tmp', 'src');
  /* 锁的是：startsWith('..') 会把 `..backup` 当成父目录而放行。它实际是
   * src 的子目录，定时备份会边复制边把备份产物再复制进去，直到磁盘满。 */
  assert.throws(
    () => normSchedule({ type: 'backup', srcDir: src, destDir: path.join(src, '..backup'), message: '' }),
    /不能放在源目录里面/,
    '名为 ..backup 的子目录被误判成源目录之外');
});

t('3e normSchedule：仅大小写不同的源/目标是同一个目录', () => {
  if (process.platform !== 'win32') return;
  const { normSchedule } = loadNormSchedule();
  const src = path.join('C:\\tmp', 'SrcCase');
  assert.throws(
    () => normSchedule({ type: 'backup', srcDir: src, destDir: src.toLowerCase(), message: '' }),
    /不能是同一个/,
    'Windows 大小写不敏感：同一目录的不同大小写被漏判');
});

t('3h normSchedule：定时备份目标不能是系统保护目录', () => {
  if (process.platform !== 'win32') return;
  const { normSchedule } = loadNormSchedule();
  /* 锁的是：页面只校验「目标不在源里面」，系统保护目录要等凌晨到点执行
   * 才在后台失败；现在保存时就拒绝。 */
  assert.throws(
    () => normSchedule({ type: 'backup', srcDir: 'D:\\data\\src', destDir: 'C:\\Windows\\Backup', message: '' }),
    /系统保护/,
    '系统保护目录被放进了定时备份目标');
  /* 相对路径同样不能在后台按进程 cwd 解析。 */
  assert.throws(
    () => normSchedule({ type: 'backup', srcDir: 'D:\\data\\src', destDir: 'relative\\backup', message: '' }),
    /绝对路径/,
    '相对备份路径没有被拒绝');
});

t('3g 定时备份每次落到独立时间戳子目录，不能覆盖用户选的备份位置', () => {
  const at = mainSrc.indexOf('function backupTargetOf');
  assert.ok(at > 0, '找不到 backupTargetOf');
  const open = mainSrc.indexOf('{', at);
  const end = scanBrace(mainSrc, open);
  const seg = mainSrc.slice(at, end);
  /* 锁的是：3g 定时备份每次落到独立时间戳子目录，不能覆盖用户选的备份位置 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/\.bak-'/.test(seg), '备份目标必须带 .bak- 时间戳');
  /* 锁的是：3g 定时备份每次落到独立时间戳子目录，不能覆盖用户选的备份位置 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/idTag/.test(seg), '同一毫秒的两个备份任务不能撞同一个目标');
  /* 锁的是：ISO 时间戳去掉 -:T 仍会留下小数点，历史正则 \\d{14,} 匹配不到。 */
  assert.ok(/replace\(\/\\D\/g, ''\)/.test(seg),
    '时间戳必须只留数字：ISO 里的 . 会让 <name>.bak-<stamp> 不匹配历史过滤 \\d{14,}');
  /* 锁的是：旧的 replace(/[-:T]/g) 是上面那个 bug 的原始写法。 */
  assert.ok(!/replace\(\/\[-:T\]\/g/.test(seg),
    '旧的 replace(/[-:T]/g) 会留下 ISO 的小数点，备份目录不出现在「最近备份」里');
  const bakUi = readTree('js/tools');
  /* 锁的是：手动全量备份与主进程必须用同一种纯数字时间戳。 */
  assert.ok(/replace\(\/\\D\/g, ''\)/.test(bakUi),
    '手动全量备份的时间戳也必须只留数字，否则同样被历史过滤掉');
  /* 锁的是：fireBackup 不能直接拿 s.destDir 当复制根，否则每次覆盖旧备份。 */
  assert.ok(/copyTreeImpl\(s\.srcDir, backupTargetOf\(s\)\)/.test(mainSrc),
    'fireBackup 必须使用 backupTargetOf，而不是直接覆盖 s.destDir');
  /* 锁的是：历史列表曾用 DIR_CHILDREN 递归统计每份备份体积，打开页面就卡死。 */
  assert.ok(/FS\.LIST, dest/.test(bakUi),
    '备份历史应使用轻量目录列举，不能递归扫描每份备份的体积');
  assert.ok(!/DIR_CHILDREN, dest/.test(bakUi),
    'DIR_CHILDREN 会递归 dirSizeFast，大备份会在打开页面时卡死');
});

t('3f 定时清理对链接只删链接，不能跟随并递归目标', () => {
  /* 锁的是：fireClean 用 fsp.stat 跟随 junction，随后对「目录」递归 rm，
   * 会把 %TEMP% 里 hehe- 前缀的链接目标整片删掉。启动清扫早已用 lstat
   * 挡过这一类，定时清理是另一条独立路径，必须同样先看穿链接。 */
  const at = mainSrc.indexOf('function fireClean');
  assert.ok(at > 0, '找不到 fireClean');
  const open = mainSrc.indexOf('{', at);
  const end = scanBrace(mainSrc, open);
  assert.ok(end > open, 'fireClean 括号不配平');
  const seg = mainSrc.slice(at, end);
  /* 锁的是：fireClean 用 fsp.stat 跟随 junction，递归 rm 会删链接目标。 */
  assert.ok(/fsp\.lstat\(full\)/.test(seg), 'fireClean 必须用 lstat 而不是 stat');
  /* 锁的是：不识别 isSymbolicLink 就仍会把链接当普通目录递归。 */
  assert.ok(/isSymbolicLink\(\)/.test(seg), 'fireClean 必须识别链接');
  /* 锁的是：链接只能删链接本身，不能 rm 目标。 */
  assert.ok(/await fsp\.unlink\(full\)/.test(seg), '链接只应 unlink 链接本身');
  /* 锁的是：回到 fsp.stat(full) 就等于重新打开跟随链接的删除路径。 */
  assert.ok(!/fsp\.stat\(full\)/.test(seg), '不能再保留会跟随链接的 fsp.stat(full)');
});

/* ==================== 4. zip 同名子目录不互相覆盖 ==================== */
/* zip:compress 的 handler 体是 async 的，抽出来时要包成 AsyncFunction。 */

t('24 armAllSchedules：不能在建窗后立刻对未加载完的页面发确认提示', () => {
  /* 定位到 applyHotkey 之后、冒烟测试之前的那一小段（周期任务武装处），
   * 只在这一段里查，避免命中文件别处（createWindow 里也有 did-finish-load）造成的假绿。 */
  /* 【右边界不用注释】原实现找「冒烟测试：遍历全部工具页」那句注释。
   * 那段是 whenReady 回调里的代码，注释一改就定位失败。
   * 改用 whenReady 回调体的括号配平。 */
  const from = mainSrc.indexOf('function armStartupSchedules()');
  assert.ok(from > 0, '定位不到周期任务武装函数 armStartupSchedules');
  const to = mainSrc.indexOf('function scheduleStartupUpdateCheck', from);
  assert.ok(to > from, 'armStartupSchedules 之后应有 scheduleStartupUpdateCheck 作为右边界');
  const seg = mainSrc.slice(from, to);
  /* 允许的形态只有两种：包在 isLoading() 判断里，或包在 did-finish-load 回调里。
   * 裸的 `armAllSchedules();`（上一行不是 if / 回调）才算缺陷 —— 用「前一行」判断。 */
  const lines = seg.split('\n');
  const bare = lines.findIndex((l, i) => {
    if (!/^\s*armAllSchedules\(\);/.test(l)) return false;
    const prev = (lines[i - 1] || '').trim();
    return !(/^if\s*\(/.test(prev) || /did-finish-load/.test(prev));
  });
  assert.strictEqual(bare, -1,
    '仍在建窗后同步 armAllSchedules：loop 任务的「已生效」确认提示会发给还没订阅的渲染层');
  /* 锁的是：必须在 did-finish-load 后再武装，不能对未加载页面发确认。 */
  assert.ok(/did-finish-load/.test(seg), '应等页面加载完再武装');
  /* 锁的是：已经加载完成时还要直接武装，不能一直等一个不会再来的一次性事件。 */
  assert.ok(/isLoading\(\)/.test(seg), '已加载完的情况要直接武装，不能一直等');
});

/* ==================== 25. path-guard：递归删除必须更严 ==================== */

/* ==================== 26. 周期任务不能叠跑 ==================== */
t('26 loop 备份/清理未结束时，下一拍必须跳过而不是再起一份', () => {
  /* 锁的是：loop 最短 1 分钟，而备份可能跑十几分钟；没有在跑标记时
   * setInterval 每到点就再起一份 copyTreeImpl，目录会被多份任务同时写。 */
  assert.strictEqual((mainSrc.match(/schedBusy\.add\(s\.id\)/g) || []).length, 2,
    '清理与备份都必须先占住在跑标记');
  /* 锁的是：失败/异常路径也必须释放标记，否则一次失败会让该任务永久跳过。 */
  assert.strictEqual((mainSrc.match(/finally\s*\{\s*if\s*\(endSchedBusy\(s, busyToken\)\)\s*\{\s*schedBusy\.delete\(s\.id\);\s*schedBusyNotified\.delete\(s\.id\);\s*\}\s*\}/g) || []).length, 2,
    '清理与备份的 finally 都必须释放标记');
  /* 锁的是：占住之前先判断，已有一份在跑时跳过并说明一次，不能无声跳过。 */
  assert.strictEqual((mainSrc.match(/if\s*\(schedBusy\.has\(s\.id\)\)\s*\{\s*notifyBusy\(s\);\s*return;\s*\}/g) || []).length, 2,
    '缺少「已在跑则跳过并提示」的判断');
  assert.strictEqual((mainSrc.match(/const busyToken = armSchedWatchdog\(s\);/g) || []).length, 2,
    '清理与备份都必须注册超时看门狗');
  /* 锁的是：超时释放必须按本轮 token 校验所有权，旧轮迟到 finally 不能误清新一轮占用。 */
  assert.ok(/function endSchedBusy\(s, token\)/.test(mainSrc), '缺少按 token 校验所有权的结束函数');
  /* 锁的是：忙碌提示去重集合必须保留，避免每个周期重复通知。 */
  assert.ok(/const schedBusyNotified = new Set\(\);/.test(mainSrc),
    '缺少忙碌提示去重集合');
});

done();
