'use strict';
/* 首次引导的状态判定：四条规则各一个用例。
 *
 * ============ 为什么这四条值得单测 ============
 * 「弹不弹」写错的表现都是**打扰**，而不是报错：
 *   · 跳过之后还弹 → 用户每次启动都被拦一次（最糟，会被直接卸载）；
 *   · 独立工具窗口里弹 → 盖住用户刚双击打开的那个工具；
 *   · 引导改版后不再弹 → 新加的一步谁也没看见；
 *   · 脏记录被当成「看过」→ 新用户错过全部引导。
 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const S = require('../lib/onboarding-state');

t('OS1 没看过就弹；记录为脏数据也按没看过处理', () => {
  assert.strictEqual(S.shouldShow(null), true);
  assert.strictEqual(S.shouldShow(undefined), true);
  assert.strictEqual(S.shouldShow({}), true, '空对象应视为没看过');
  assert.strictEqual(S.shouldShow('yes'), true, '非对象应视为没看过');
  assert.strictEqual(S.shouldShow(true), true, '旧版布尔记录应视为没看过');
  assert.deepStrictEqual(S.normalize('x'), { v: 0, done: false, skipped: false, at: '' });
});

t('OS2 走过 / 跳过之后都不再自动弹', () => {
  const doneRec = S.markDone(null, { skipped: false, now: new Date(2026, 4, 1, 9, 5) });
  assert.deepStrictEqual(doneRec, { v: S.GUIDE_VERSION, done: true, skipped: false, at: '2026-05-01 09:05' });
  assert.strictEqual(S.shouldShow(doneRec), false);
  const skipRec = S.markDone(null, { skipped: true });
  assert.strictEqual(skipRec.skipped, true);
  assert.strictEqual(S.shouldShow(skipRec), false);
});

t('OS3 独立工具窗口里一律不弹（哪怕没看过）', () => {
  assert.strictEqual(S.shouldShow(null, { standalone: true }), false);
  assert.strictEqual(S.shouldShow({ v: 0 }, { standalone: true }), false);
});

t('OS4 引导改版（v 落后）时老用户再看一次，看过新版的不再弹', () => {
  const old = { v: S.GUIDE_VERSION - 1, done: true, skipped: false, at: '' };
  assert.strictEqual(S.shouldShow(old), true, '引导改版后应再引导一次');
  const cur = { v: S.GUIDE_VERSION, done: true };
  assert.strictEqual(S.shouldShow(cur), false);
  /* v 比当前版本还大（用户降级了版本）：不做任何假设，按「看过了」处理，
   * 否则会陷入「每次启动都弹」。 */
  assert.strictEqual(S.shouldShow({ v: S.GUIDE_VERSION + 5, done: true }), false);
});

done();