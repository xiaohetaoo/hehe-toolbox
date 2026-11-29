'use strict';
/* lib/job-queue.js 的行为测试。 */
const assert = require('assert');
const Q = require('../lib/job-queue');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

/* ---- 1. 分级 ---- */
t('Q1 秒级任务归 kill 档', () => {
  for (const id of ['ping1', 'qs12', 'cs3', 'speed9', 'trace5']) {
    assert.strictEqual(Q.tierOf(id), 'kill', id + ' 分错档');
  }
});

t('Q2 分钟级任务归 bg 档', () => {
  for (const id of ['bak7', 'ocr2', 'img3', 'dl100']) {
    assert.strictEqual(Q.tierOf(id), 'bg', id + ' 分错档');
  }
});

t('Q3 小时级任务归 long 档', () => {
  for (const id of ['prs1', 'avc2', 'vtr3', 'rec4', 'tgt5']) {
    assert.strictEqual(Q.tierOf(id), 'long', id + ' 分错档');
  }
});

t('Q4 未知前缀按 kill 处理（保守：不确定就别留在后台）', () => {
  assert.strictEqual(Q.tierOf('unknown123'), 'kill');
  assert.strictEqual(Q.tierOf(''), 'kill');
  assert.strictEqual(Q.tierOf(null), 'kill');
});

t('Q5 带点分后缀的 id 也能正确取前缀', () => {
  /* FFmpeg 撞 id 时的兜底命名 dl123.1 */
  assert.strictEqual(Q.tierOf('dl123.1'), 'bg');
  assert.strictEqual(Q.tierOf('prs10.2'), 'long');
});

t('Q6 大小写不敏感', () => {
  assert.strictEqual(Q.tierOf('PRS1'), 'long');
  assert.strictEqual(Q.tierOf('Bak7'), 'bg');
});

/* ---- 2. 离页行为 ---- */
t('Q7 kill 档离页即停，bg/long 续跑', () => {
  assert.ok(!Q.continuesOnLeave('ping1'), 'kill 档竟然续跑');
  assert.ok(Q.continuesOnLeave('bak1'), 'bg 档被误杀');
  assert.ok(Q.continuesOnLeave('prs1'), 'long 档被误杀');
});

t('Q8 kill 档不占指示器，bg/long 占', () => {
  assert.ok(!Q.showsInIndicator('ping1'), 'kill 档挤进了指示器');
  assert.ok(Q.showsInIndicator('bak1'), 'bg 档没进指示器');
  assert.ok(Q.showsInIndicator('prs1'), 'long 档没进指示器');
});

t('Q9 三档的说明文字中英都齐', () => {
  for (const k of ['kill', 'bg', 'long']) {
    const d = Q.TIERS[k];
    assert.ok(d.descZh && d.descEn, k + ' 缺说明');
    assert.ok(d.leavesPage === 'kill' || d.leavesPage === 'continue', k + ' leavesPage 非法');
  }
});

/* ---- 3. 汇总 ---- */
t('Q10 summarize 只包含该显示的任务', () => {
  const r = Q.summarize([
    { id: 'prs1', label: '压制 A' },
    { id: 'ping1', label: 'Ping' },        // kill 档，不该出现
    { id: 'bak2', label: '备份 B' },
  ]);
  assert.strictEqual(r.count, 2, '数量错了：' + r.count);
  const ids = r.items.map((x) => x.id).sort();
  assert.deepStrictEqual(ids, ['bak2', 'prs1']);
});

t('Q11 单个任务时摘要直接说它在干什么', () => {
  const r = Q.summarize([{ id: 'prs1', label: '压制 会议录像.mp4' }]);
  assert.strictEqual(r.count, 1);
  assert.ok(/压制 会议录像/.test(r.summary), '摘要没带任务名：' + r.summary);
});

t('Q12 多个任务时摘要说数量', () => {
  const r = Q.summarize([{ id: 'prs1' }, { id: 'bak2' }, { id: 'ocr3' }]);
  assert.ok(/3/.test(r.summary), '摘要没提数量：' + r.summary);
});

t('Q13 没有任务时摘要为空（界面据此隐藏指示器）', () => {
  assert.strictEqual(Q.summarize([]).summary, '');
  assert.strictEqual(Q.summarize([]).count, 0);
});

t('Q14 elapsedSec 按 startedAt 计算', () => {
  const now = 1000000;
  const r = Q.summarize([{ id: 'prs1', startedAt: now - 90000 }], now);
  assert.strictEqual(r.items[0].elapsedSec, 90);
});

t('Q15 elapsedSec 对未来时间戳不出负数', () => {
  const now = 1000000;
  const r = Q.summarize([{ id: 'prs1', startedAt: now + 5000 }], now);
  assert.strictEqual(r.items[0].elapsedSec, 0);
});

t('Q16 progress 被夹到 0..100', () => {
  const r1 = Q.summarize([{ id: 'prs1', progress: 150 }]);
  const r2 = Q.summarize([{ id: 'prs1', progress: -5 }]);
  assert.strictEqual(r1.items[0].progress, 100);
  assert.strictEqual(r2.items[0].progress, 0);
});

t('Q17 没有 progress 时为 null（界面显示不确定进度）', () => {
  const r = Q.summarize([{ id: 'prs1' }]);
  assert.strictEqual(r.items[0].progress, null);
});

t('Q18 畸形输入不抛', () => {
  for (const bad of [null, undefined, 'x', 42, {}, [null], [undefined], [42], [{}]]) {
    assert.doesNotThrow(() => Q.summarize(bad), '输入 ' + JSON.stringify(bad));
  }
});

t('Q19 没有 id 的条目被过滤（防止渲染出空行）', () => {
  const r = Q.summarize([{ label: 'no id' }, { id: 'prs1' }, { id: '' }]);
  assert.strictEqual(r.count, 1);
});

/* ---- 4. 时长格式化 ---- */
t('Q20 fmtElapsed 按量级切换单位', () => {
  assert.strictEqual(Q.fmtElapsed(45), '45 秒');
  assert.strictEqual(Q.fmtElapsed(90), '1 分钟');
  assert.strictEqual(Q.fmtElapsed(3700), '1 小时 1 分');
});

t('Q21 fmtElapsed 对负数/非法值返回 0 秒', () => {
  assert.strictEqual(Q.fmtElapsed(-5), '0 秒');
  assert.strictEqual(Q.fmtElapsed('abc'), '0 秒');
  assert.strictEqual(Q.fmtElapsed(null), '0 秒');
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
