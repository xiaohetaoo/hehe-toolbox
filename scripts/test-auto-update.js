'use strict';
/* 自动更新纯逻辑的行为测试。
 *
 * ============ 锁的是什么 ============
 * 自动更新是**会改用户软件**的动作，所以测试重点不是"能不能更新"，
 * 而是**不该更新的时候一定不更新**：
 *   · 便携版（没有安装目录，装了会坏）
 *   · 开发模式（没有更新可言）
 *   · 用户关着开关
 *   · **下载可以静默，安装必须用户确认** —— 这条最关键
 */
const assert = require('assert');
const { readSrc } = require('./lib/harness');
const A = require('../lib/auto-update');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const ENV_OK = { enabled: true, isPackaged: true, isPortable: false, hasUpdateYml: true };

/* ---- 1. 该不该做自动更新 ---- */
t('AU1 条件齐全时才允许自动更新', () => {
  assert.deepStrictEqual(A.shouldAutoUpdate(ENV_OK), { ok: true, reason: 'ok' });
});

t('AU2 便携版一律不自动更新（没有安装目录，装了会坏）', () => {
  /* 锁的是：便携版也去下载安装 —— 用户把 exe 放 U 盘里，
   * 自动更新会失败或者装到奇怪的地方。 */
  const r = A.shouldAutoUpdate(Object.assign({}, ENV_OK, { isPortable: true }));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'portable');
});

t('AU3 开发模式不自动更新', () => {
  const r = A.shouldAutoUpdate(Object.assign({}, ENV_OK, { isPackaged: false }));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'dev');
});

t('AU4 用户关着开关就不更新（默认就是关）', () => {
  /* 锁的是：无视设置项 —— 用户明确关掉却还在后台下载。 */
  const r = A.shouldAutoUpdate(Object.assign({}, ENV_OK, { enabled: false }));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'disabled');
});

t('AU5 没有 latest.yml 时不更新（端口版/zip 版没有元数据）', () => {
  const r = A.shouldAutoUpdate(Object.assign({}, ENV_OK, { hasUpdateYml: false }));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'no-metadata');
});

t('AU6 明确离线时不更新', () => {
  const r = A.shouldAutoUpdate(Object.assign({}, ENV_OK, { online: false }));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'offline');
});

t('AU7 online 未知时按"有网"处理（避免误判离线）', () => {
  const r = A.shouldAutoUpdate(ENV_OK);
  assert.strictEqual(r.ok, true);
});

t('AU8 缺参数/空对象不抛，按"不更新"处理', () => {
  /* 锁的是：条件不全就默认执行 —— 那是最危险的默认值。 */
  for (const bad of [null, undefined, {}]) {
    let r = null;
    assert.doesNotThrow(() => { r = A.shouldAutoUpdate(bad); });
    assert.strictEqual(r.ok, false, '空参数应返回不更新');
  }
});

/* ---- 2. 下载 vs 安装（本模块最重要的判据） ---- */
t('AU9 下载完但用户没确认 → 不允许安装', () => {
  /* 锁的是：下完就自动装 —— 会重启应用，打断用户手上的活。
   * 这是"自动更新"最容易做错的地方。 */
  const r = A.canInstall({ downloaded: true, userConfirmed: false });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'needs-confirm');
});

t('AU10 下载完 + 用户确认 → 允许安装', () => {
  assert.deepStrictEqual(A.canInstall({ downloaded: true, userConfirmed: true }), { ok: true, reason: 'ok' });
});

t('AU11 有任务在跑时不允许安装（不能扔掉用户的活）', () => {
  /* 锁的是：用户正在压制 20 分钟的视频，自动重启把它扔了。 */
  const r = A.canInstall({ downloaded: true, userConfirmed: true, busy: true });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'busy');
});

t('AU12 没下载完不允许安装', () => {
  const r = A.canInstall({ downloaded: false, userConfirmed: true });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'not-downloaded');
});

t('AU13 canInstall 空参数不抛', () => {
  assert.doesNotThrow(() => A.canInstall(null));
  assert.strictEqual(A.canInstall(null).ok, false);
});

/* ---- 3. 状态机 ---- */
t('AU14 合法转移才允许', () => {
  assert.ok(A.canTransition('idle', 'checking'));
  assert.ok(A.canTransition('checking', 'available'));
  assert.ok(A.canTransition('downloading', 'downloaded'));
});

t('AU15 非法转移被拒绝（乱序状态不会让界面错乱）', () => {
  /* 锁的是：从 idle 直接跳 downloaded —— 进度条会突然显示 100%，
   * 用户不知道发生了什么。 */
  assert.ok(!A.canTransition('idle', 'downloaded'), 'idle 不该直接跳到 downloaded');
  assert.ok(!A.canTransition('downloaded', 'downloading'), '已下载不该回到下载中');
});

t('AU16 未知状态转移返回 false 而不是抛错', () => {
  assert.doesNotThrow(() => A.canTransition('nope', 'idle'));
  assert.strictEqual(A.canTransition('nope', 'idle'), false);
  assert.strictEqual(A.canTransition('idle', 'nope'), false);
});

t('AU17 每个状态都能从某处到达，也能离开（没有死胡同）', () => {
  /* 锁的是：某个状态进去出不来 —— 界面永久卡在"正在检查更新"。 */
  for (const s of A.STATES) {
    if (s === 'idle') continue;
    const reachable = Object.keys(A.TRANSITIONS).some((from) => A.TRANSITIONS[from].includes(s));
    assert.ok(reachable, s + ' 无法从任何状态到达');
    assert.ok((A.TRANSITIONS[s] || []).length > 0, s + ' 是死胡同（出不去）');
  }
});

/* ---- 4. 文案 ---- */
t('AU18 每个状态都有中英文案（除了 idle）', () => {
  /* 锁的是：某个状态没写文案 —— 界面显示空字符串。 */
  for (const s of A.STATES) {
    if (s === 'idle') continue;
    assert.ok(A.statusText(s, {}, 'zh').length > 0, s + ' 缺中文文案');
    assert.ok(A.statusText(s, {}, 'en').length > 0, s + ' 缺英文文案');
  }
});

t('AU19 下载中带百分比', () => {
  assert.ok(A.statusText('downloading', { percent: 42.7 }, 'zh').includes('43%'),
    '进度没取整或没显示：' + A.statusText('downloading', { percent: 42.7 }, 'zh'));
});

t('AU20 下载中进度未知时不显示 NaN', () => {
  /* 锁的是：percent 是 undefined 时拼出 "NaN%" —— 那是最刺眼的 bug。 */
  const s = A.statusText('downloading', {}, 'zh');
  assert.ok(!/NaN|undefined/.test(s), '出现了 NaN/undefined：' + s);
});

t('AU21 下载完成提示"重启后安装"（含版本号）', () => {
  const s = A.statusText('downloaded', { version: '0.11.0' }, 'zh');
  assert.ok(s.includes('0.11.0'), '没带版本号：' + s);
  assert.ok(/重启/.test(s), '没说明要重启：' + s);
});

t('AU22 错误文案带原因', () => {
  const s = A.statusText('error', { error: '网络超时' }, 'zh');
  assert.ok(s.includes('网络超时'), '没带原因：' + s);
});

t('AU23 错误原因缺失时不显示 undefined', () => {
  const s = A.statusText('error', {}, 'zh');
  assert.ok(!/undefined/.test(s), '出现了 undefined：' + s);
});

/* ---- 5. 版本比较 ---- */
t('AU24 按数字段比较，不是字符串比较', () => {
  /* 锁的是：字符串比较会让 0.10.10 < 0.10.2（因为 "1" < "2"），
   * 于是新版本被当成旧版本，永远不提示更新。 */
  assert.strictEqual(A.cmpVersion('0.10.10', '0.10.2'), 1, '0.10.10 应大于 0.10.2');
  assert.strictEqual(A.cmpVersion('0.10.2', '0.10.10'), -1);
});

t('AU25 段数不同也能比', () => {
  assert.strictEqual(A.cmpVersion('1.0', '1.0.0'), 0, '1.0 应等于 1.0.0');
  assert.strictEqual(A.cmpVersion('1.0.1', '1.0'), 1);
});

t('AU26 带 v 前缀能比', () => {
  assert.strictEqual(A.cmpVersion('v0.10.2', '0.10.1'), 1);
});

t('AU27 相等返回 0', () => {
  assert.strictEqual(A.cmpVersion('0.10.2', '0.10.2'), 0);
});

t('AU28 空/畸形版本不抛', () => {
  assert.doesNotThrow(() => A.cmpVersion(null, undefined));
  assert.doesNotThrow(() => A.cmpVersion('', '1.0'));
  assert.strictEqual(A.cmpVersion('', ''), 0);
});


/* ---- 6. 商店版（微软硬性规定） ---- */
t('AU29 商店版一律不自动更新', () => {
  /* 锁的是：商店版也去自更新 —— 会被微软拒绝上架，已上架的会被下架。
   * 这是合规红线，不是功能偏好。 */
  const r = A.shouldAutoUpdate(Object.assign({}, ENV_OK, { isStore: true }));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'store');
});

t('AU30 商店版判断排在所有条件最前面（不会被开关放过）', () => {
  /* 锁的是：把 isStore 判断挪到 enabled 之后 —— 用户一开开关就自更新了，
   * 而微软不管用户开没开开关，一律不允许。 */
  /* 【readSrc 只收一个路径】原来写的是 readSrc('lib', 'auto-update.js')，
   * 那是"多参数"写法，实际会把 'lib' 当路径 → EISDIR（读目录）。 */
  const src = readSrc('lib/auto-update.js');
  /* 按行取 shouldAutoUpdate 的函数体（到首个行首的 '}' 为止）。
   * 【为什么不用 indexOf('/**')】函数体内没有块注释，那样切会切到文件末尾，
   * 得到空字符串，判据就永远失败。
   * 锁的是：这是**提取函数体**的定位步骤，不是断言 —— 下面 assert 才断言
   * isStore 是否排在 enabled / isPackaged 之前。 */
  const all = src.split(/\r?\n/);
  const fnStart = all.findIndex((l) => l.includes('function shouldAutoUpdate'));
  const fnEnd = all.findIndex((l, k) => k > fnStart && l.trim() === '}');
  const body = all.slice(fnStart, fnEnd + 1).join('\n');
  const iStore = body.indexOf('isStore');
  /* 锁的是：store 判断被挪到 enabled 之后 —— 用户一开开关就会
   * 自更新，而微软不允许商店应用自更新（与用户设置无关）。
   * 只能源码断言：要验的是几个判断在源码里的**先后顺序**。 */
  const iEnabled = body.indexOf('e.enabled');
  const iPackaged = body.indexOf('isPackaged');
  assert.ok(iStore > 0, '找不到 isStore 判断');
  assert.ok(iStore < iEnabled, 'isStore 判断排在 enabled 之后 —— 用户开开关就能自更新');
  assert.ok(iStore < iPackaged, 'isStore 判断不是第一个条件');
});

t('AU31 即使所有条件都满足，商店版仍然拒绝', () => {
  /* 锁的是：商店版因为"其他条件都齐了"被放过。 */
  const allGood = {
    enabled: true, isPackaged: true, isPortable: false,
    isStore: true, hasUpdateYml: true, online: true,
  };
  assert.strictEqual(A.shouldAutoUpdate(allGood).ok, false);
});

t('AU32 非商店版不受影响（isStore 缺省/为 false 都正常）', () => {
  /* 锁的是：判据写反 —— 把正常安装版也禁掉了。 */
  const noStore = Object.assign({}, ENV_OK);
  delete noStore.isStore;
  assert.strictEqual(A.shouldAutoUpdate(noStore).ok, true, 'isStore 缺省时应正常');
  assert.strictEqual(A.shouldAutoUpdate(Object.assign({}, ENV_OK, { isStore: false })).ok, true);
});

t('AU33 同状态进度通知必须被应用（下载中百分比不能被状态机吞掉）', () => {
  /* 锁的是：download-progress 每条事件都在 downloading 状态下再次调用
   * pushAutoUpdateState('downloading', { percent })，而 canTransition()
   * 只描述状态变化，downloading→downloading 返回 false，进度百分比被
   * 静默丢弃，界面一直停在初始的 undefined。 */
  assert.strictEqual(A.canTransition('downloading', 'downloading'), false, '前提：canTransition 不应被改动语义');
  assert.strictEqual(A.shouldApplyUpdateState('downloading', 'downloading'), true, '同状态刷新被拒绝了');
  assert.strictEqual(A.shouldApplyUpdateState('checking', 'checking'), true, '同状态刷新被拒绝了');
  /* 跨状态仍必须走原状态机，乱序不能被这条放宽 */
  assert.strictEqual(A.shouldApplyUpdateState('downloaded', 'downloading'), false, '乱序跳转必须仍然拒绝');
  assert.strictEqual(A.shouldApplyUpdateState('idle', 'downloaded'), false, '非法跳转必须仍然拒绝');
  assert.strictEqual(A.shouldApplyUpdateState('idle', 'checking'), true, '合法跳转被误伤');
  assert.strictEqual(A.shouldApplyUpdateState('downloading', 'downloaded'), true, '合法跳转被误伤');
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
