'use strict';
/* lib/startup-report.js：启动阶段归一、差值、最慢阶段。 */
const assert = require('assert');
const S = require('../lib/startup-report');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

t('SR1 非法项被过滤，合法项取整', () => {
  const r = S.normalize([{ name: 'a', ms: 12.6 }, null, { name: '', ms: 3 }, { name: 'b', ms: -1 }, { name: 'c', ms: '9' }]);
  assert.deepStrictEqual(r, [{ name: 'a', ms: 13 }, { name: 'c', ms: 9 }]);
});

t('SR2 withDeltas 算相邻阶段耗时，累计值不回退', () => {
  const r = S.withDeltas([{ name: 'a', ms: 10 }, { name: 'b', ms: 35 }, { name: 'c', ms: 30 }]);
  assert.deepStrictEqual(r.map((x) => x.delta), [10, 25, 0]);
});

t('SR3 slowest 取差值最大的阶段', () => {
  const r = S.slowest([{ name: 'a', ms: 100 }, { name: 'b', ms: 120 }, { name: 'c', ms: 400 }]);
  assert.strictEqual(r.name, 'c');
  assert.strictEqual(r.delta, 280);
});

t('SR4 空数据 slowest 返回 null', () => {
  assert.strictEqual(S.slowest([]), null);
  assert.strictEqual(S.slowest(null), null);
});

t('SR5 formatMs 在秒级切换单位', () => {
  assert.strictEqual(S.formatMs(12.4), '12 ms');
  assert.strictEqual(S.formatMs(1200), '1.20 s');
  assert.strictEqual(S.formatMs(12345), '12.3 s');
  assert.strictEqual(S.formatMs(-1), '—');
});

t('SR6 fromNavigation 缺数据时返回空数组', () => {
  assert.deepStrictEqual(S.fromNavigation(null), []);
  assert.deepStrictEqual(S.fromNavigation({ getEntriesByType: () => [] }), []);
});

t('SR7 fromNavigation 提取 DOM 就绪/加载完成', () => {
  const r = S.fromNavigation({ getEntriesByType: () => [{ domInteractive: 100, domContentLoadedEventEnd: 150, loadEventEnd: 300 }] });
  assert.deepStrictEqual(r, [
    { name: 'dom-interactive', ms: 100 },
    { name: 'dom-content-loaded', ms: 150 },
    { name: 'page-load', ms: 300 },
  ]);
});

t('SR8 fromNavigation 跳过尚未发生的 0 值节点', () => {
  const r = S.fromNavigation({ getEntriesByType: () => [{ domInteractive: 100, domContentLoadedEventEnd: 150, loadEventEnd: 0 }] });
  assert.deepStrictEqual(r, [
    { name: 'dom-interactive', ms: 100 },
    { name: 'dom-content-loaded', ms: 150 },
  ]);
});

t('SR9 totalMs 取最大累计值，末项为 0 时分母不为 0', () => {
  assert.strictEqual(S.totalMs([{ name: 'a', ms: 100 }, { name: 'b', ms: 300 }, { name: 'c', ms: 0 }]), 300);
  assert.strictEqual(S.totalMs([]), 0);
  assert.strictEqual(S.totalMs(null), 0);
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) process.exitCode = 1;