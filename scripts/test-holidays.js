'use strict';
/* 节日与纪念日的纯逻辑：只测判定与边界，不碰 DOM / Electron。
 *
 * 这些用例的来源都是具体会出错的地方，不是为了凑覆盖率：
 *   · 农历越界时 solarlunar 返回数字 -1（不是 null）—— 直接取字段会抛；
 *   · 闰月的初五不是端午；
 *   · 「明天」在本地时区用 Date 相减会算成 0.99 天；
 *   · 2 月 29 日在平年要顺延到 3 月 1 日；
 *   · 手改 store 塞进来的脏数据不能把横幅搞崩。
 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const H = require('../lib/holidays');

t('HL1 公历节日：命中当天，其它日子不命中', () => {
  const oct1 = H.detect({ y: 2026, m: 10, d: 1 }, null);
  assert.ok(oct1, '10 月 1 日应该命中节日');
  assert.strictEqual(oct1.id, 'national-day');
  assert.strictEqual(oct1.kind, 'solar');
  assert.strictEqual(H.detect({ y: 2026, m: 10, d: 2 }, null), null);
});

t('HL2 农历节日：按农历月日命中，闰月不算', () => {
  /* 2026 年中秋是 9 月 25 日（农历八月十五），这里直接喂农历结果，不依赖年份表。 */
  const mid = H.detect({ y: 2026, m: 9, d: 25 }, { lMonth: 8, lDay: 15, isLeap: false, isTerm: false });
  assert.ok(mid && mid.id === 'mid-autumn', '农历八月十五应命中中秋');
  const leap = H.detect({ y: 2026, m: 9, d: 25 }, { lMonth: 8, lDay: 15, isLeap: true, isTerm: false });
  assert.strictEqual(leap, null, '闰八月十五不是中秋');
});

t('HL3 节气节日：清明按 term 判定', () => {
  const qm = H.detect({ y: 2026, m: 4, d: 5 }, { lMonth: 3, lDay: 18, isTerm: true, term: '清明' });
  assert.ok(qm && qm.id === 'qingming', '清明应命中');
  const other = H.detect({ y: 2026, m: 4, d: 5 }, { lMonth: 3, lDay: 18, isTerm: true, term: '谷雨' });
  assert.strictEqual(other, null, '其它节气不当节日');
});

t('HL4 农历不可用（返回 -1 / null / 非对象）时不抛错，只判公历', () => {
  assert.strictEqual(H.detect({ y: 2026, m: 12, d: 14 }, -1), null);
  assert.strictEqual(H.detect({ y: 2026, m: 12, d: 14 }, null), null);
  assert.strictEqual(H.detect({ y: 2026, m: 12, d: 14 }, 'oops'), null);
  assert.ok(H.detect({ y: 2026, m: 1, d: 1 }, -1), '公历元旦不依赖农历');
});

t('HL5 纪念日倒数：今天 0、明天 1、跨年回绕', () => {
  const today = { y: 2026, m: 12, d: 30 };
  assert.strictEqual(H.anniversaryDays(today, 12, 30), 0);
  assert.strictEqual(H.anniversaryDays(today, 12, 31), 1);
  assert.strictEqual(H.anniversaryDays(today, 1, 1), 2, '跨年应该算到明年的 1 月 1 日');
  const t2 = { y: 2026, m: 3, d: 1 };
  assert.strictEqual(H.anniversaryDays(t2, 2, 28), 364, '已经过去的日期要算到下一年');
});

t('HL6 闰日：2 月 29 日在平年按 3 月 1 日算', () => {
  const today = { y: 2026, m: 2, d: 28 };
  assert.strictEqual(H.anniversaryDays(today, 2, 29), 1);
  const leapToday = { y: 2028, m: 2, d: 29 };
  assert.strictEqual(H.anniversaryDays(leapToday, 2, 29), 0, '闰年当天应为 0');
});

t('HL7 未来 N 天：只收窗口内的，按天数升序', () => {
  const today = { y: 2026, m: 12, d: 20 };
  const list = H.normalize([
    { name: '妈妈的生日', m: 12, d: 22 },
    { name: '领证', m: 1, d: 2 },
    { name: '远处的日子', m: 6, d: 1 },
  ]);
  const up = H.upcoming(list, today, 30);
  assert.deepStrictEqual(up.map((x) => x.days), [2, 13]);
  assert.strictEqual(up[0].item.name, '妈妈的生日');
});

t('HL8 normalize：脏数据一律丢掉，长度与条数有上限', () => {
  const out = H.normalize([
    null, 5, 'x', { name: '', m: 1, d: 1 },
    { name: '  有水印  ', m: 2, d: 30 },
    { name: '合法', m: 13, d: 1 },
    { name: '合法2', m: 2, d: 29 },
    { name: '合法2', m: 2, d: 29 },
    { name: '超长名字' + 'x'.repeat(80), m: 3, d: 3 },
  ]);
  assert.deepStrictEqual(out.map((x) => x.name), ['合法2', '超长名字' + 'x'.repeat(20)]);
  assert.strictEqual(out[1].m, 3);
  /* 条数上限 40 */
  const many = [];
  for (let i = 1; i <= 60; i++) many.push({ name: 'n' + i, m: 1 + (i % 12), d: 1 + (i % 28) });
  assert.strictEqual(H.normalize(many).length, 40);
});

t('HL9 whenKey 与 dateText：文案键与两种语言', () => {
  assert.deepStrictEqual(H.whenKey(0), { key: 'today' });
  assert.deepStrictEqual(H.whenKey(1), { key: 'tomorrow' });
  assert.deepStrictEqual(H.whenKey(9), { key: 'inDays', n: 9 });
  assert.strictEqual(H.dateText(3, 8, 'zh'), '3 月 8 日');
  assert.strictEqual(H.dateText(3, 8, 'en'), 'Mar 8');
});

t('HL10 节日表本身：id 唯一、颜色合法、中英齐全', () => {
  const ids = new Set();
  for (const f of H.ALL) {
    assert.ok(!ids.has(f.id), '节日 id 重复：' + f.id);
    ids.add(f.id);
    assert.ok(/^\d{1,3},\d{1,3},\d{1,3}$/.test(f.rgb), f.id + ' 的 rgb 不是三元组');
    assert.ok(f.zh && f.en, f.id + ' 缺中英名');
    assert.ok(f.greetZh && f.greetEn, f.id + ' 缺中英祝福语');
  }
  /* 表里不能有「月日越界」的条目：写错了永远不会命中，且没人会发现。 */
  for (const f of H.SOLAR) {
    assert.ok(f.m >= 1 && f.m <= 12 && f.d >= 1 && f.d <= H.daysInMonth(f.m, 2001),
      '公历节日日期越界：' + f.id);
  }
  for (const f of H.LUNAR) {
    assert.ok(f.m >= 1 && f.m <= 12 && f.d >= 1 && f.d <= 30, '农历节日日期越界：' + f.id);
  }
});

t('HL11 节气日恰好也是农历节日时，后者不能被吞掉', () => {
  /* 端午（五月初五）撞芒种、中秋（八月十五）撞白露在真实日历里都发生过。
   * detect 早期版本在「是节气但不是清明」时直接 return null，这两类节日
   * 就会在那一天凭空消失 —— 一年只错一次，谁也发现不了。 */
  const clash = H.detect({ y: 2026, m: 6, d: 19 }, { isTerm: true, term: '芒种', isLeap: false, lMonth: 5, lDay: 5 });
  assert.ok(clash, '节气日里的农历节日被吞了');
  assert.strictEqual(clash.id, 'dragon-boat');
  const leap = H.detect({ y: 2026, m: 6, d: 20 }, { isTerm: true, term: '芒种', isLeap: true, lMonth: 5, lDay: 5 });
  assert.strictEqual(leap, null, '闰五月初五不是端午');
});

t('HL12 nextDays：从今天起逐日递增，跨年真实推进而不是把天序号当毫秒', () => {
  const days = H.nextDays({ y: 2026, m: 12, d: 27 }, 30);
  assert.strictEqual(days.length, 31);
  assert.deepStrictEqual(days[0], { y: 2026, m: 12, d: 27, days: 0 });
  assert.deepStrictEqual(days[5], { y: 2027, m: 1, d: 1, days: 5 }, '第 5 天应是 2027 年元旦');
  assert.deepStrictEqual(days[30], { y: 2027, m: 1, d: 26, days: 30 });
  const fests = days.map((x) => H.detect(x, null)).filter(Boolean).map((f) => f.id);
  assert.deepStrictEqual(fests, ['new-year'], '未来 30 天只应命中一次元旦，不能每天都是元旦');
  const leap = H.nextDays({ y: 2028, m: 2, d: 28 }, 2);
  assert.deepStrictEqual(leap.map((x) => x.m + '-' + x.d), ['2-28', '2-29', '3-1'], '闰年 2 月 29 日应正常跨到 3 月 1 日');
  assert.deepStrictEqual(H.nextDays(null, 3), [], '无效日期返回空数组');
  assert.deepStrictEqual(H.nextDays({ y: 2026, m: 2, d: 29 }, 1), [], '平年 2 月 29 日不是合法日期');
  assert.deepStrictEqual(H.nextDays({ y: 2026, m: 2, d: 28.5 }, 1), [], '小数日期应被拒绝');
  const ad = H.nextDays({ y: 50, m: 12, d: 31 }, 1);
  assert.deepStrictEqual(ad, [{ y: 50, m: 12, d: 31, days: 0 }, { y: 51, m: 1, d: 1, days: 1 }], '100 年以前不能因 Date.UTC 被映射成 19xx 年');
});

done();