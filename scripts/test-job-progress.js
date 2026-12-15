'use strict';
/* lib/job-progress.js 的行为测试：进度字段归一。 */
const assert = require('assert');
const P = require('../lib/job-progress');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};
const eq = (a, b, msg) => assert.strictEqual(a, b, msg);

t('JP1 percent 原样取整并夹到 0~100', () => {
  eq(P.percentOf({ percent: 42.4 }), 42);
  eq(P.percentOf({ percent: -3 }), 0);
  eq(P.percentOf({ percent: 103 }), 100);
});

t('JP2 pct / progress 作为别名', () => {
  eq(P.percentOf({ pct: 12.5 }), 13);
  eq(P.percentOf({ progress: 100 }), 100);
});

t('JP3 done/total 换算', () => {
  eq(P.percentOf({ done: 1, total: 4 }), 25);
  eq(P.percentOf({ done: 3, total: 3 }), 100);
});

t('JP4 total 为 0 或负数不猜，返回 null', () => {
  eq(P.percentOf({ done: 1, total: 0 }), null);
  eq(P.percentOf({ done: 1, total: -1 }), null);
});

t('JP5 没有可用字段返回 null，而不是 0', () => {
  eq(P.percentOf({}), null);
  eq(P.percentOf(null), null);
  eq(P.percentOf({ status: 'running' }), null);
});

t('JP6 非有限数不被当成进度', () => {
  eq(P.percentOf({ percent: NaN }), null);
  eq(P.percentOf({ percent: Infinity }), null);
  eq(P.percentOf({ percent: '50' }), null);
});

t('JP7 idOf 只接受非空字符串', () => {
  eq(P.idOf({ id: 'dl1' }), 'dl1');
  eq(P.idOf({ id: '' }), null);
  eq(P.idOf({ id: 12 }), null);
  eq(P.idOf(null), null);
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) process.exitCode = 1;