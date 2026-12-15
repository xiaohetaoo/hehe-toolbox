'use strict';
/* lib/boot-marks.js：启动打点的内存记录与可选落盘。
 * 只测可观察行为：时间非递减、list 返回副本、文件追加、失败不抛。 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create } = require('../lib/boot-marks');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

t('BM1 mark 记录名称与相对 t0 的毫秒数', () => {
  const bm = create({ t0: Date.now() - 5 });
  bm.mark('a');
  const list = bm.list();
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].name, 'a');
  assert.ok(list[0].ms >= 0);
});

t('BM2 list 返回副本，外部改动不影响内部', () => {
  const bm = create({});
  bm.mark('a');
  const one = bm.list();
  one.push({ name: 'fake' });
  assert.strictEqual(bm.list().length, 1);
});

t('BM3 mark 的名称会转成字符串', () => {
  const bm = create({});
  bm.mark(123);
  assert.strictEqual(bm.list()[0].name, '123');
});

t('BM4 设置 file 时逐行追加，不覆盖', () => {
  const writes = [];
  const orig = fs.appendFileSync;
  fs.appendFileSync = (file, text) => { writes.push([file, text]); };
  try {
    const bm = create({ file: 'boot.log' });
    bm.mark('one');
    bm.mark('two');
  } finally {
    fs.appendFileSync = orig;
  }
  assert.strictEqual(writes.length, 2);
  assert.strictEqual(writes[0][0], 'boot.log');
  assert.ok(writes[0][1].startsWith('one\t'));
  assert.ok(writes[1][1].startsWith('two\t'));
});

t('BM5 文件不可写时不抛异常，内存打点仍可用', () => {
  const bm = create({ file: path.join(os.tmpdir(), 'no-such-dir-hehe', 'x.log') });
  assert.doesNotThrow(() => bm.mark('a'));
  assert.strictEqual(bm.list().length, 1);
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);