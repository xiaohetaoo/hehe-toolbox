'use strict';
/* 延迟加载助手：只在调用时 require，且未知模块照常抛错（不吞异常）。 */
const assert = require('assert');
const lazyRequire = require('../lib/lazy-require');
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); console.log('PASS  ' + name); pass++; } catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; } };
t('LR1 调用时才加载模块并返回同一缓存实例', () => {
  const a = lazyRequire('path');
  assert.strictEqual(a, require('path'));
});
t('LR2 不存在的模块照常抛错，由调用方兜底', () => {
  assert.throws(() => lazyRequire('hehe-module-definitely-missing'), /Cannot find module/);
});
t('LR3 相对路径以 lib/lazy-require.js 为基准解析', () => {
  const s = lazyRequire('./lazy-require');
  assert.strictEqual(typeof s, 'function');
});
console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
