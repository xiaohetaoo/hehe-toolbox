'use strict';
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { t, done, readMain } = require('./lib/harness');
const { handlerIndex } = require('./lib/seg-from-handler');
const ROOT = path.join(__dirname, '..');
/* 主进程全部源码：迁移来的 ownerIsMe 用例要对比渲染层与主进程两个判定。 */
const mainSrc = readMain({ raw: true });
/* 读项目内文件（原 test-round10-fixes.js 的 local 助手）。 */
function read(rel) { return fs.readFileSync(path.join(__dirname, '..', rel), 'utf8'); }

const BS = String.fromCharCode(92);
const stripComments = require('../lib/src-scan').stripComments;
/* 权限修复的纯逻辑测试。
 *
 * 重点：判定要准（区分占用/权限/系统目录）、分寸要守住（只处理用户选中的目标）、
 * 命令构造顺序要对（takeown 必须先于 icacls）。
 */
const A = require('../lib/acl-repair');

/* 以下几条用的都是**真实 icacls 输出格式**（本机实测抓的）：
 * 第一行是「路径 + 主体」，后续行只有主体；权限位前还有 (I) 继承标记。
 * 早期测试用了编造的格式（域账号后直接跟括号），把解析器的 bug 藏住了 ——
 * 那个 bug 把继承标记 (I) 当成了权限位、把路径当成了主体名。 */
const REAL_ACL_OUTPUT = [
  'D:/x/a.txt BUILTIN\\Administrators:(I)(F)',
  '            NT AUTHORITY\\SYSTEM:(I)(F)',
  '            NT AUTHORITY\\Authenticated Users:(I)(M)',
  '            BUILTIN\\Users:(I)(RX)',
].join('\n');

t('解析真实 icacls 输出：认出全部 ACE 与完全控制', () => {
  const r = A.parseIcacls(REAL_ACL_OUTPUT);
  assert.strictEqual(r.entries.length, 4, '真实输出有 4 条 ACE，实际 ' + r.entries.length);
  /* hasFull 的语义已收窄为「当前用户自己有完全控制」；这条用例没传 userName，
   * 无从判断归属，所以断言 anyFull（存在某个主体有 F）。
   * hasFull 本身的行为见「hasFull 只认当前用户」那组用例。 */
  assert.strictEqual(r.anyFull, true, '应认出存在 (F) 完全控制（anyFull）');
  const admin = r.entries[0];
  assert.strictEqual(admin.perms, 'F', '第一条权限位应为 F 而不是继承标记 I，实际 ' + admin.perms);
  /* 锁的是：解析真实 icacls 输出：认出全部 ACE 与完全控制 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/Administrators/.test(admin.principal), '主体名应保留完整域名，实际 ' + admin.principal);
  /* 锁的是：解析真实 icacls 输出：认出全部 ACE 与完全控制 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!/a\.txt/.test(admin.principal), '路径不该被当成主体名：' + admin.principal);
});

t('解析真实格式：认出 M / RX 等中间权限，不把 (I) 当权限', () => {
  const r = A.parseIcacls(REAL_ACL_OUTPUT);
  const perms = r.entries.map((e) => e.perms);
  assert.ok(perms.indexOf('M') !== -1, '应认出 (M) 修改权限：' + perms.join(','));
  assert.ok(perms.indexOf('RX') !== -1, '应认出 (RX) 读取执行：' + perms.join(','));
  assert.strictEqual(perms.indexOf('I'), -1, '继承标记 (I) 不该被当成权限位：' + perms.join(','));
});

t('解析 DENY 项：DENY 不是权限位', () => {
  const out = [
    'D:/x/a.txt BUILTIN\\Users:(DENY)(F)',
    '            BUILTIN\\Users:(I)(RX)',
  ].join('\n');
  const r = A.parseIcacls(out);
  assert.strictEqual(r.hasDeny, true, '应认出 DENY，实际 ' + JSON.stringify(r.entries));
  const denyEntry = r.entries.find((e) => e.deny);
  assert.ok(denyEntry, '应找到拒绝项');
  assert.strictEqual(denyEntry.perms, 'F', 'DENY 行的权限位应为 F，实际 ' + denyEntry.perms);
});

t('给了用户名时能判断「拒绝项是针对我的」', () => {
  const out = 'D:/x/a.txt DOMAIN\\alice:(DENY)(F)';
  const r = A.parseIcacls(out, 'DOMAIN\\alice');
  assert.strictEqual(r.deniedForMe, true, '应识别拒绝项命中自己，实际 ' + JSON.stringify(r.entries));
});

t('空输出不崩', () => {
  const r = A.parseIcacls('');
  assert.deepStrictEqual(r.entries, []);
  assert.strictEqual(r.hasFull, false);
});

/* ---------- hasFull 只认当前用户（P3 修复的核心） ---------- */
t('hasFull 只认当前用户那条 ACE，不是「任意主体有 F」', () => {
  /* 文件属主是 Administrators、ACL 里只有 Admin/SYSTEM 有 (F)，
   * 当前用户 bob 根本没有 ACE —— 这种情况最常见的表现是「用户删不掉」。 */
  const out = [
    'C:\\a.txt BUILTIN\\Administrators:(I)(F)',
    '           NT AUTHORITY\\SYSTEM:(I)(F)',
  ].join('\n');
  const r = A.parseIcacls(out, 'XIAO\\bob');
  assert.strictEqual(r.anyFull, true, 'anyFull 应仍为 true（Admin 确实有 F）');
  assert.strictEqual(r.hasFull, false,
    'hasFull 必须为 false —— 别人有 F 不等于当前用户有 F');
});

t('当前用户自己有 (F) 时 hasFull 为 true', () => {
  const out = 'C:\\a.txt XIAO\\bob:(I)(F)';
  const r = A.parseIcacls(out, 'XIAO\\bob');
  assert.strictEqual(r.hasFull, true);
});

t('属主是 Administrators 但当前用户非管理员 → 诊断不判「没问题」', () => {
  const out = [
    'C:\\a.txt BUILTIN\\Administrators:(I)(F)',
    '           NT AUTHORITY\\SYSTEM:(I)(F)',
  ].join('\n');
  const acl = A.parseIcacls(out, 'XIAO\\bob');
  const d = A.diagnose({
    exists: true, isDir: false, ownerIsMe: false,
    ownerName: 'BUILTIN\\Administrators', acl, isAdmin: false,
  });
  assert.strictEqual(d.ok, false, '不能判为无需修复（那会让用户以为权限没问题）');
  assert.ok(d.codes.indexOf('NO_WRITE') !== -1 || d.codes.indexOf('OWNER') !== -1,
    '应报缺权限或所有者问题，实际 ' + d.codes);
});

/* ---------- 诊断 ---------- */
t('路径不存在 → 直接报 NOT_EXIST', () => {
  const r = A.diagnose({ exists: false });
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.codes, ['NOT_EXIST']);
});

t('一切正常 → ok', () => {
  const r = A.diagnose({ exists: true, isDir: false, ownerIsMe: true, acl: { hasFull: true, entries: [{}] }, isAdmin: false });
  assert.strictEqual(r.ok, true, '应判为无需修复');
  assert.deepStrictEqual(r.codes, []);
});

t('所有者不是你 → 报 OWNER 且提示需要管理员', () => {
  const r = A.diagnose({ exists: true, ownerIsMe: false, ownerName: 'Administrators', acl: {}, isAdmin: false });
  assert.ok(r.codes.indexOf('OWNER') !== -1, '应报 OWNER');
  assert.strictEqual(r.needAdmin, true, '非管理员时应提示需要提权');
  assert.ok(r.messages.join(' ').indexOf('管理员') !== -1, '消息里应提到管理员');
});

t('是管理员时，「所有者不是你」不再提示需要提权', () => {
  const r = A.diagnose({ exists: true, ownerIsMe: false, acl: {}, isAdmin: true });
  assert.strictEqual(r.needAdmin, false, '已是管理员时不需要再提权');
});

t('有文件被占用 → 优先提示「这是占用问题，不是权限问题」', () => {
  const r = A.diagnose({ exists: true, ownerIsMe: true, acl: { hasFull: true, entries: [{}] }, lockedPaths: ['a.log'] });
  assert.ok(r.codes.indexOf('LOCKED') !== -1, '应报 LOCKED');
  /* 锁的是：有文件被占用 → 优先提示「这是占用问题，不是权限问题」 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/占用/.test(r.messages.join(' ')), '消息里应说明是占用问题');
});

t('没有完全控制 → 报 NO_WRITE', () => {
  const r = A.diagnose({ exists: true, ownerIsMe: true, acl: { hasFull: false, entries: [{ principal: 'x', perms: 'R' }] } });
  assert.ok(r.codes.indexOf('NO_WRITE') !== -1, '应报缺写入权限');
});

t('目录的风险提示要说清「会波及子项」', () => {
  const r = A.diagnose({ exists: true, isDir: true, childCount: 42, ownerIsMe: false });
  /* 锁的是：目录的风险提示要说清「会波及子项」 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/\u5168\u90e8 42 \u4e2a\u6761\u76ee/.test(r.risk), '应写出影响的条目数，实际：' + r.risk);
});

t('文件的风险提示只说「只作用于它本身」', () => {
  const r = A.diagnose({ exists: true, isDir: false, ownerIsMe: false });
  /* 锁的是：文件的风险提示只说「只作用于它本身」 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/\u53ea\u4f5c\u7528\u4e8e\u5b83\u672c\u8eab/.test(r.risk), '实际：' + r.risk);
});

t('目录但子项数量未知时也给出诚实说明', () => {
  const r = A.diagnose({ exists: true, isDir: true, childCount: -1 });
  /* 锁的是：目录但子项数量未知时也给出诚实说明 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/数量未知/.test(r.risk), '实际：' + r.risk);
});

/* ---------- 命令构造 ---------- */
t('takeown 必须排在 icacls 之前（顺序是硬的）', () => {
  const r = A.buildRepairCommands({ path: 'C:\\tmp\\d', isDir: true, user: 'me', recursive: true });
  assert.strictEqual(r.steps.length, 2, '应为两步');
  assert.strictEqual(r.steps[0].tool, 'takeown', '第一步必须是 takeown');
  assert.strictEqual(r.steps[1].tool, 'icacls', '第二步必须是 icacls');
});

t('递归模式带 /R 与 /D Y（避免非交互卡住）', () => {
  const r = A.buildRepairCommands({ path: 'C:\\tmp\\d', isDir: true, user: 'me', recursive: true });
  const a = r.steps[0].args.join(' ');
  /* 锁的是：递归模式带 /R 与 /D Y（避免非交互卡住） —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/\/R/.test(a), 'takeown 应带 /R');
  /* 锁的是：递归模式带 /R 与 /D Y（避免非交互卡住） —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/\/D Y|\/D Y/.test(a), 'takeown 应带 /D Y，实际 ' + a);
  assert.ok(r.steps[1].args.join(' ').indexOf('/T') !== -1, 'icacls 应带 /T');
});

t('非递归模式不带 /R 与 /T（只动选中的那一个）', () => {
  const r = A.buildRepairCommands({ path: 'C:\\tmp\\f.txt', isDir: false, user: 'me', recursive: false });
  /* 锁的是：非递归模式不带 /R 与 /T（只动选中的那一个） —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!/\/R/.test(r.steps[0].args.join(' ')), '不该带 /R');
  /* 锁的是：非递归模式不带 /R 与 /T（只动选中的那一个） —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!/\/T/.test(r.steps[1].args.join(' ')), '不该带 /T');
});

t('仅递归目录授权带继承标记，非递归不影响子项', () => {
  const r = A.buildRepairCommands({ path: 'C:\\tmp\\d', isDir: true, user: 'me', recursive: false });
  assert.strictEqual(r.steps[1].args[2], 'me:F');
  const recursive = A.buildRepairCommands({ path: 'C:\\tmp\\d', isDir: true, user: 'me', recursive: true });
  assert.strictEqual(recursive.steps[1].args[2], 'me:(OI)(CI)F');
});

t('没有路径 / 用户时明确报错', () => {
  assert.throws(() => A.buildRepairCommands({}), /没有指定目标路径/);
  assert.throws(() => A.buildRepairCommands({ path: 'x' }), /没有指定要授权的用户/);
});

/* ---------- 拒绝时的下一步建议 ---------- */
t('系统关键目录：不给「提权修复」的引导', () => {
  const r = A.adviceForRejection({ code: 'CRITICAL' });
  assert.strictEqual(r.retryable, false, '系统目录不该引导提权修复');
  /* 锁的是：系统关键目录：不给「提权修复」的引导 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/不建议/.test(r.advice), '应明确说不建议改：' + r.advice);
});

t('普通拒绝：给出「权限修复」的下一步', () => {
  const r = A.adviceForRejection({ code: 'EPERM' });
  assert.strictEqual(r.retryable, true);
  /* 锁的是：普通拒绝：给出「权限修复」的下一步 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/权限修复/.test(r.advice), '应指向权限修复工具');
  /* 锁的是：普通拒绝：给出「权限修复」的下一步 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/子项/.test(r.advice), '应提醒会影响子项');
});

/* ---------- P1-1：readAclFacts 必须把当前用户名传给 parseIcacls ----------
 * lib 的 hasFull 只在 `userName && entry.mine` 时置真。早期 readAclFacts 调
 * parseIcacls(out.aclRaw) 没传第二个参数，而且取用户名的 ps 还在解析**之后**——
 * 于是 hasFull 恒 false，两条判据连带着全错：
 *   acl:diagnose 对权限正常的文件也报「缺少写入权限」；
 *   acl:repair 修完复核 gained 恒 false，界面永远说「复核没读到完全控制」。
 * 这是「结论必错」，所以要钉死顺序与参数。 */
t('readAclFacts 把当前用户名传给 parseIcacls（hasFull 才能正确）', () => {
  /* 任务 5 把 readAclFacts 搬到了 ipc/dir-acl-links.js —— 这条断言要的是「主进程里有这个实现」，与文件无关，所以读主进程全部源码。 */
  const mainSrc = readMain({ raw: true });
  const fn = mainSrc.match(/async function readAclFacts\(target\) \{[\s\S]*?\n\}/);
  assert.ok(fn, '找不到 readAclFacts');
  const code = fn[0].replace(/\/\*[\s\S]*?\*\//g, '');
  /* 锁的是：readAclFacts 把当前用户名传给 parseIcacls（hasFull 才能正确） —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/parseIcacls\([^)]*,\s*out\.me/.test(code),
    'parseIcacls 的第二个参数必须传 out.me —— 否则 hasFull 恒 false');
  /* 顺序：取 me 的那次 ps 必须在解析之前 */
  const meIdx = code.indexOf('WindowsIdentity]::GetCurrent().Name');
  const parseIdx = code.indexOf('parseIcacls');
  assert.ok(meIdx > 0 && parseIdx > 0, '两处调用都应存在');
  assert.ok(meIdx < parseIdx,
    '取当前用户名的调用必须在 parseIcacls 之前，实际顺序反了');
});

/* ---------- P2-2：修复结果不能被自动重查抹掉 ----------
 * 修复后自动重查会重建整块 resultBox，早期结果刚渲染就被清掉，
 * 用户永远看不到命令输出与「已取得完全控制」。 */
t('权限修复把结果存进 state，重查后能复现', () => {
  const tool = fs.readFileSync(path.join(__dirname, '..', 'js', 'tools', 'acl-repair.js'), 'utf8');
  /* 锁的是：权限修复把结果存进 state，重查后能复现 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/repair:\s*null/.test(tool), 'state 里应有 repair 字段');
  /* 锁的是：权限修复把结果存进 state，重查后能复现 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/state\.repair\s*=\s*r/.test(tool), '拿到结果后应存进 state.repair');
  /* 锁的是：权限修复把结果存进 state，重查后能复现 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/if \(state\.repair\)\s+renderRepairResult/.test(tool),
    'render() 末尾应按 state.repair 重画修复结果');
});

/* ---------- ownerIsMe 三态：null（读不到）不能当成「不是你」 ----------
 * CI 的 runneradmin 上实测到了：Get-Acl 返回空（owner=null），
 * 而 hasFull=true、权限完全正常。早期 `if (!x.ownerIsMe)` 把 null 也当成
 * 「所有者不是你」，于是诊断报「当前所有者不是你，因此你无法修改它的权限」——
 * 把「读不到」渲染成「有问题」，正是本模块要避免的那类错误。 */
t('ownerIsMe 为 null（读不到）时，不报「所有者不是你」', () => {
  const r = A.diagnose({
    exists: true, isDir: false, childCount: -1,
    ownerIsMe: null, ownerName: null,
    acl: { entries: [{ principal: 'BUILTIN\\Users', perms: 'F', deny: false, mine: true }], hasFull: true, hasDenied: false },
    isAdmin: false, lockedPaths: [],
  });
  assert.strictEqual(r.ok, true, '读不到所有者不该判成「有问题」，实际 codes=' + JSON.stringify(r.codes));
  /* 锁的是：ownerIsMe 为 null（读不到）时，不报「所有者不是你」 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!/所有者不是你/.test(r.messages.join(' ')),
    '不该编出「所有者不是你」：' + r.messages.join(' | '));
  /* 锁的是：ownerIsMe 为 null（读不到）时，不报「所有者不是你」 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/无法读取所有者信息/.test(r.messages.join(' ')),
    '应如实说明读不到所有者：' + r.messages.join(' | '));
});

t('ownerIsMe 为 false 时仍然要报 OWNER（真问题不能漏）', () => {
  const r = A.diagnose({
    exists: true, isDir: false, childCount: -1,
    ownerIsMe: false, ownerName: 'Administrators',
    acl: { entries: [{ principal: 'BUILTIN\\Users', perms: 'F', deny: false, mine: true }], hasFull: true, hasDenied: false },
    isAdmin: false, lockedPaths: [],
  });
  assert.strictEqual(r.ok, false, '明确「所有者不是你」应算问题');
  assert.ok(r.codes.indexOf('OWNER') !== -1, '应报 OWNER，实际 ' + JSON.stringify(r.codes));
  /* 锁的是：ownerIsMe 为 false 时仍然要报 OWNER（真问题不能漏） —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/所有者不是你/.test(r.messages.join(' ')), '应说明所有者不是你');
});

t('ownerIsMe 为 true 时一切正常', () => {
  const r = A.diagnose({
    exists: true, isDir: false, childCount: -1,
    ownerIsMe: true, ownerName: 'me',
    acl: { entries: [{ principal: 'me', perms: 'F', deny: false, mine: true }], hasFull: true, hasDenied: false },
    isAdmin: false, lockedPaths: [],
  });
  assert.strictEqual(r.ok, true, '正常文件应判 ok，实际 codes=' + JSON.stringify(r.codes));
  assert.deepStrictEqual(r.codes, [], '不该有任何 codes');
});

t('单行 icacls：路径含空格 + 裸 SID 不再把路径吃进主体', () => {
  const A = require('../lib/acl-repair.js');
  const line = 'C:' + BS + 'my docs' + BS + 'a.txt S-1-4-500487088-111393684:(I)(W,D,DC)';
  const r = A.parseIcacls(line, 'DOMAIN' + BS + 'admin');
  assert.strictEqual(r.entries[0].principal, 'S-1-4-500487088-111393684',
    '实际解析成 ' + r.entries[0].principal);
});

t('单行 icacls：路径含空格 + Everyone 不再把路径吃进主体', () => {
  const A = require('../lib/acl-repair.js');
  const r = A.parseIcacls('C:' + BS + 'my docs' + BS + 'a.txt Everyone:(I)(F)', 'me');
  assert.strictEqual(r.entries[0].principal, 'Everyone', '实际 ' + r.entries[0].principal);
});

t('单行 icacls：BUILTIN\\Users / NT AUTHORITY\\SYSTEM 仍然正确', () => {
  const A = require('../lib/acl-repair.js');
  const a = A.parseIcacls('C:' + BS + 'my docs' + BS + 'a.txt BUILTIN' + BS + 'Users:(I)(RX)', 'me');
  assert.strictEqual(a.entries[0].principal, 'BUILTIN' + BS + 'Users');
  const b = A.parseIcacls('C:' + BS + 'my docs' + BS + 'a.txt NT AUTHORITY' + BS + 'SYSTEM:(I)(F)', 'me');
  assert.strictEqual(b.entries[0].principal, 'NT AUTHORITY' + BS + 'SYSTEM');
});

t('多行 icacls：按续行缩进（路径长度+1）精确切主体列', () => {
  const A = require('../lib/acl-repair.js');
  const p = 'C:' + BS + 'my docs' + BS + 'folder' + BS + 'a.txt';   // 末段目录无扩展名
  const pad = ' '.repeat(p.length + 1);
  const sid = 'S-1-5-21-1111111111-2222222222-3333333333-4444';
  const out = [
    p + ' ' + sid + ':(I)(R)',
    pad + 'BUILTIN' + BS + 'Users:(I)(RX)',
    pad + 'Mandatory Label' + BS + 'Medium Mandatory Level:(I)(NW)',
  ].join('\n');
  const r = A.parseIcacls(out, 'me');
  assert.strictEqual(r.entries[0].principal, sid, 'SID 行：' + r.entries[0].principal);
  assert.strictEqual(r.entries[1].principal, 'BUILTIN' + BS + 'Users');
  assert.strictEqual(r.entries[2].principal, 'Mandatory Label' + BS + 'Medium Mandatory Level',
    'Mandatory Label 被切错：' + r.entries[2].principal);
  /* 锁的是：多行 icacls：按续行缩进（路径长度+1）精确切主体列 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!r.entries.some((e) => /docs/i.test(e.principal)),
    '又把路径当主体了：' + r.entries.map((e) => e.principal).join(','));
});

t('没有续行时用调用方给的路径剥前缀（pathHint）', () => {
  const A = require('../lib/acl-repair.js');
  const r = A.parseIcacls('C:' + BS + 'my docs' + BS + 'folder Everyone:(I)(F)', 'me',
    { path: 'C:' + BS + 'my docs' + BS + 'folder' });
  assert.strictEqual(r.entries[0].principal, 'Everyone', '实际 ' + r.entries[0].principal);
});

t('含空格的多词组主体（Power Users 等）不能被截短', () => {
  const A = require('../lib/acl-repair.js');
  for (const raw of ['DOMAIN' + BS + 'Power Users', 'MyCompany' + BS + 'Domain Admins',
    'DOMAIN' + BS + 'Remote Desktop Users', 'CREATOR OWNER']) {
    const r = A.parseIcacls('C:' + BS + 'x' + BS + 'a.txt ' + raw + ':(I)(M)', 'me');
    assert.strictEqual(r.entries[0].principal, raw, '被截成 ' + r.entries[0].principal);
  }
});

t('tailLooksLikePath 只认「路径残留」形态', () => {
  const A = require('../lib/acl-repair.js');
  assert.strictEqual(A.tailLooksLikePath('a.txt Everyone'), true, '文件名残留应被认出');
  assert.strictEqual(A.tailLooksLikePath('a.txt S-1-4-500487088-111393684'), true, 'SID 残留应被认出');
  assert.strictEqual(A.tailLooksLikePath('Power Users'), false, '正常多词组名不该被误拒');
  assert.strictEqual(A.tailLooksLikePath('Medium Mandatory Level'), false);
});

/* ================= ② 目标闸门 ================= */

t('内建/系统主体不会靠「去域后缀」蹭成当前用户', () => {
  const A = require('../lib/acl-repair.js');
  const bad = [
    ['BUILTIN' + BS + 'Users', 'MyCo' + BS + 'users'],
    ['NT AUTHORITY' + BS + 'SYSTEM', 'MyCo' + BS + 'system'],
    ['BUILTIN' + BS + 'Users', 'Users'],
    ['MANDATORY LABEL' + BS + 'Medium Mandatory Level', 'MyCo' + BS + 'Medium Mandatory Level'],
    ['DOMAIN' + BS + 'admin', 'BUILTIN' + BS + 'Administrators'],
  ];
  for (const [p, u] of bad) {
    assert.strictEqual(A.principalEq(p, u), false, p + ' 与 ' + u + ' 不该判为同一账号');
  }
  /* 正常判定不受影响 */
  assert.strictEqual(A.principalEq('XIAO' + BS + 'bob', 'bob'), true, '去域比较仍要工作');
  assert.strictEqual(A.principalEq('BUILTIN' + BS + 'Users', 'BUILTIN' + BS + 'users'), true,
    '逐字相同（只差大小写）仍是同一主体');
  assert.strictEqual(A.principalEq('XIAO' + BS + 'bob', 'XIAO' + BS + 'bob'), true);
});

/* ================= ④ 电源门禁 ================= */

t('link-doctor / acl-repair 改为部分锁（不再整页锁死）', () => {
  const app = stripComments(read('js/app.js'));
  /* 锁的是：link-doctor / acl-repair 改为部分锁（不再整页锁死） —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/DELETE_ONLY_TOOLS = new Set\(\['local-notes', 'clipboard-history', 'link-doctor', 'acl-repair', 'restore-points', 'autostart'\]\)/.test(app),
    'DELETE_ONLY_TOOLS 没包含 link-doctor / acl-repair');
  /* 锁的是：link-doctor / acl-repair 改为部分锁（不再整页锁死） —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/requiresWholeToolLock\(toolId\)/.test(app), '部分锁的分支被别人改掉了');
});

t('部分锁提示卡复述「本工具的哪一项」而不是一句删除文案', () => {
  const app = stripComments(read('js/app.js'));
  /* 锁的是：部分锁提示卡复述「本工具的哪一项」而不是一句删除文案 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/T\('danger\.partialNotice', \{ op: names \}\)/.test(app),
    '提示卡没有按工具列出被锁的能力名');
  /* 锁的是：部分锁提示卡复述「本工具的哪一项」而不是一句删除文案 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/dangerousCapInfo\[id\]/.test(app), '没有取能力名（会退化成 id）');
  /* 锁的是：部分锁提示卡复述「本工具的哪一项」而不是一句删除文案 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!/T\('settings\.notice\.deleteOnly'\)/.test(app),
    '标题仍是「删除功能默认关闭」，与链接清理/权限修复对不上');
});

/* ================= ⑧ danger.text 占位符 ================= */

t('问题2：DOMAIN\\admin + BUILTIN\\Administrators(F) 时 hasFull 必须为 false', () => {
  const A = require('../lib/acl-repair');
  const out = [
    'C:' + BS + 'x' + BS + 'a.txt BUILTIN' + BS + 'Administrators:(I)(F)',
    '            BUILTIN' + BS + 'Users:(I)(RX)',
  ].join('\n');
  const r = A.parseIcacls(out, 'DOMAIN' + BS + 'admin');
  assert.strictEqual(r.hasFull, false,
    'hasFull 必须为 false —— admin 不能蹭上 Administrators 的完全控制');
  assert.strictEqual(r.anyFull, true, 'anyFull 仍应为 true（Administrators 确实有 F）');
});

t('问题2：DOMAIN\\sys 与 DOMAIN\\user 同样不得蹭上系统/用户组', () => {
  const A = require('../lib/acl-repair');
  const out = [
    'C:' + BS + 'x' + BS + 'a.txt NT AUTHORITY' + BS + 'SYSTEM:(I)(F)',
    '            BUILTIN' + BS + 'Users:(I)(F)',
  ].join('\n');
  for (const u of ['DOMAIN' + BS + 'sys', 'DOMAIN' + BS + 'user']) {
    const r = A.parseIcacls(out, u);
    assert.strictEqual(r.hasFull, false, u + ' 不该被判成有完全控制');
  }
});

t('问题2：真正属于自己的 ACE 仍要认出来（别矫枉过正）', () => {
  const A = require('../lib/acl-repair');
  const me = 'DOMAIN' + BS + 'me';
  const out = 'C:' + BS + 'x' + BS + 'a.txt ' + me + ':(I)(F)';
  const r = A.parseIcacls(out, me);
  assert.strictEqual(r.hasFull, true, '自己的 (F) 必须被认出来');
  /* 只写用户名（无域）也应匹配 */
  const r2 = A.parseIcacls(out, 'me');
  assert.strictEqual(r2.hasFull, true, '去掉域前缀后也应匹配');
});

t('问题2：deniedForMe 也不再用子串匹配', () => {
  const A = require('../lib/acl-repair');
  const out = 'C:' + BS + 'x' + BS + 'a.txt BUILTIN' + BS + 'Administrators:(DENY)(F)';
  const r = A.parseIcacls(out, 'DOMAIN' + BS + 'admin');
  assert.strictEqual(r.deniedForMe, false, 'admin 不该蹭上 Administrators 的 DENY 项');
  const r2 = A.parseIcacls(out, 'BUILTIN' + BS + 'Administrators');
  assert.strictEqual(r2.deniedForMe, true, '真的是 Administrators 时 DENY 应命中');
});

/* ================= 问题 3：含空格的域组主体不被截断 ================= */

t('问题3：DOMAIN\\Power Users 解析成完整主体，不截成 Users', () => {
  const A = require('../lib/acl-repair');
  const r = A.parseIcacls('C:' + BS + 'x' + BS + 'a.txt DOMAIN' + BS + 'Power Users:(I)(M)');
  assert.strictEqual(r.entries[0].principal, 'DOMAIN' + BS + 'Power Users',
    '实际 ' + JSON.stringify(r.entries[0].principal));
});

t('问题3：NT AUTHORITY\\SYSTEM 保持不变（不被截成 AUTHORITY\\SYSTEM）', () => {
  const A = require('../lib/acl-repair');
  const r = A.parseIcacls('C:' + BS + 'x' + BS + 'a.txt NT AUTHORITY' + BS + 'SYSTEM:(I)(F)');
  assert.strictEqual(r.entries[0].principal, 'NT AUTHORITY' + BS + 'SYSTEM',
    '实际 ' + JSON.stringify(r.entries[0].principal));
});

t('问题3：Remote Desktop Users / Domain Admins / CREATOR OWNER 都完整', () => {
  const A = require('../lib/acl-repair');
  const samples = [
    ['DOMAIN' + BS + 'Remote Desktop Users', 'DOMAIN' + BS + 'Remote Desktop Users'],
    ['MyCompany' + BS + 'Domain Admins', 'MyCompany' + BS + 'Domain Admins'],
    ['CREATOR OWNER', 'CREATOR OWNER'],
    ['BUILTIN' + BS + 'Users', 'BUILTIN' + BS + 'Users'],
  ];
  for (const [raw, want] of samples) {
    const r = A.parseIcacls('C:' + BS + 'x' + BS + 'a.txt ' + raw + ':(I)(F)');
    assert.strictEqual(r.entries[0].principal, want, raw + ' -> ' + JSON.stringify(r.entries[0].principal));
  }
});

t('问题3：路径里含空格时仍能把路径剥掉', () => {
  const A = require('../lib/acl-repair');
  const r = A.parseIcacls('C:' + BS + 'my docs' + BS + 'a.txt BUILTIN' + BS + 'Users:(I)(F)');
  assert.strictEqual(r.entries[0].principal, 'BUILTIN' + BS + 'Users',
    '实际 ' + JSON.stringify(r.entries[0].principal));
});

/* ================= 问题 4：家目录下的 Documents 不该被拦 ================= */

t('额外项2：ownerIsMe 与 mine 共用同一个判定（principalEq）', () => {
  const main = stripComments(mainSrc);
  /* 锁的是：额外项2：ownerIsMe 与 mine 共用同一个判定（principalEq） —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!/a\.endsWith\(''\\\\'' \+ b\.split/.test(main),
    'ownerIsMe 仍在自己写后缀匹配');
  /* 锁的是：额外项2：ownerIsMe 与 mine 共用同一个判定（principalEq） —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/aclRepair\.principalEq\(/.test(main),
    'ownerIsMe 应调用 lib 的 principalEq');
  const A = require('../lib/acl-repair');
  assert.strictEqual(typeof A.principalEq, 'function', 'principalEq 应已导出');
});

t('19 isRunningAsAdmin：查询失败不能永久缓存成 false', () => {
  /* 【任务 5 之后这个函数在 ipc/dir-acl-links.js】这里显式读那个文件，
   * 而不是复用 mainSrc —— mainSrc 固定是 main.js（见文件头的说明），
   * 拿它切片会报「找不到 isRunningAsAdmin」。 */
  const movedSrc = fs.readFileSync(path.join(ROOT, 'ipc', 'dir-acl-links.js'), 'utf8');
  const i = movedSrc.indexOf('async function isRunningAsAdmin');
  /* 【右边界用「下一个函数定义」而不是某段注释】
   * 原来取的是 `/* 读当前所有者与 ACL 摘要` 那段说明注释 —— 搬文件时
   * 那段长注释没有被一起带过去（它写在 main.js 里的位置被一并删掉了），
   * 于是 indexOf 返回 -1、断言报「找不到 isRunningAsAdmin」。
   * 改成配平花括号取整个函数体：与注释排布无关。 */
  assert.ok(i > 0, '找不到 isRunningAsAdmin（应在 ipc/dir-acl-links.js 里）');
  let body = '';
  {
    const open = movedSrc.indexOf('{', i);
    let depth = 0, k = open;
    for (; k < movedSrc.length; k++) {
      if (movedSrc[k] === '{') depth++;
      else if (movedSrc[k] === '}') { depth--; if (depth === 0) { k++; break; } }
    }
    assert.ok(depth === 0, 'isRunningAsAdmin 括号不配平');
    body = movedSrc.slice(i, k);
  }
  assert.ok(!/catch \(err\) \{ _isAdminCache = false; \}/.test(body),
    'catch 里写死 false 并永久缓存 —— 一次瞬时失败会让这个进程余生都自认不是管理员');
  assert.ok(/return null/.test(body), '查询失败应返回 null（未知），由调用方区分处理');
  /* 只有确定拿到 0/1 才缓存 */
  assert.ok(/if \(v === '1' \|\| v === '0'\)/.test(body), '应只在拿到明确 0/1 时缓存');
});

t('19b acl:repair：把「未知」和「确定不是管理员」分开提示', () => {
  /* 【任务 5 之后这个 handler 在 ipc/dir-acl-links.js，常量别名是 CH】
   * 所以必须显式读那个文件 —— mainSrc 是 main.js。
   * 三种形态都认：字面量 / dirMoveCh.<键> / CH.<键>。
   * （只写字面量的话 indexOf 拿到 -1，slice(-1, …) 会把几乎整段吃进来，
   *  断言退化成"扫全文件"—— 恰好还能过，但切片失去意义。） */
  const movedSrc = fs.readFileSync(path.join(ROOT, 'ipc', 'dir-acl-links.js'), 'utf8');
  const lit = handlerIndex(movedSrc, 'acl:repair');
  const from = lit >= 0 ? lit
    : movedSrc.indexOf('handle(dirMoveCh.ACL_LINKS.ACL_REPAIR,');
  assert.ok(from > 0, '找不到 acl:repair 的注册（应在 ipc/dir-acl-links.js 里）');
  /* 这个 handler 的右边界不取「下一个 handler」—— 那对排版太敏感。
   * 用定长窗口即可：断言只在这个 handler 里找 admin === false / null 两处，
   * 而它本身约 3.5k 字符。 */
  const seg = movedSrc.slice(from, from + 4000);
  /* 锁的是：19b acl:repair：把「未知」和「确定不是管理员」分开提示 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/admin === false/.test(seg), '应显式区分 admin === false');
  /* 锁的是：19b acl:repair：把「未知」和「确定不是管理员」分开提示 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/admin === null/.test(seg), '应显式处理 admin === null（查询失败）');
});

/* ==================== 20. update:apply 单飞 ==================== */

t('28 acl-repair：(M)/(W) 算有写权限，不能报「缺少写入/删除权限」', () => {
  const Ax = require(path.join(ROOT, 'lib', 'acl-repair'));
  const B = String.fromCharCode(92);
  const me = 'HOME' + B + 'u';
  const parse = (perm) => Ax.parseIcacls('C:' + B + 'x' + B + 'a.txt ' + me + ':(' + perm + ')', me);
  assert.strictEqual(parse('F').hasWrite, true, '(F) 应算有写权限');
  assert.strictEqual(parse('M').hasWrite, true,
    '(M) 修改权限能读能写能删，判成「没有写权限」会让用户白跑一趟提权流程');
  assert.strictEqual(parse('W').hasWrite, true, '(W) 写权限至少能写');
  assert.strictEqual(parse('RX').hasWrite, false, '只读不应算有写权限');
  assert.strictEqual(parse('F').hasFull, true, 'hasFull 的语义（真正的完全控制）不能被放宽');
  assert.strictEqual(parse('M').hasFull, false, '(M) 不是完全控制，hasFull 不应为 true');

  /* 【关键：要验 diagnose 的最终结论，不能只验解析结果】
   * 反向验证时发现过：只断言 hasWrite 的话，把 diagnose 里的判据改回 hasFull
   * 测试仍然是绿的 —— 而用户看到的是界面上的那句「你缺少写入/删除权限」。 */
  const dx = (perm) => Ax.diagnose({ exists: true, isDir: false, acl: parse(perm), ownerIsMe: true, isAdmin: false });
  const m = dx('M');
  /* 锁的是：28 acl-repair：(M)/(W) 算有写权限，不能报「缺少写入/删除权限」 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!m.codes.includes('NO_WRITE'),
    '有 (M) 权限时不该报 NO_WRITE（实际 codes=' + JSON.stringify(m.codes) + '）');
  const w = dx('W');
  /* 锁的是：28 acl-repair：(M)/(W) 算有写权限，不能报「缺少写入/删除权限」 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!w.codes.includes('NO_WRITE'), '有 (W) 权限时不该报 NO_WRITE');
  const rx = dx('RX');
  /* 锁的是：28 acl-repair：(M)/(W) 算有写权限，不能报「缺少写入/删除权限」 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(rx.codes.includes('NO_WRITE'), '只有 (RX) 时应报 NO_WRITE（否则真问题被掩盖）');
});

/* ==================== 29. mojibake：不能把正常文本改坏 ==================== */

done();
