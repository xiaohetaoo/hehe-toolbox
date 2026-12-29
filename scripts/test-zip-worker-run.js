'use strict';
/* lib/zip-worker-run.js 行为回归：worker 回退条件、超时、启动失败与业务错误、
 * 提前退出、终止等待与消息过滤。使用假 Worker 替换 worker_threads.Worker。 */
const { createSuite, assert } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const { EventEmitter } = require('events');
const path = require('path');
const Module = require('module');
const { runZipWorker, ZIP_WORKER_MIN_BYTES } = require('../lib/zip-worker-run');
const realWT = require('worker_threads');

function withFakeWorker(fn) {
  return async () => {
    const oldWorker = realWT.Worker;
    let made = [];
    realWT.Worker = class FakeWorker extends EventEmitter {
      constructor(script, opts) { super(); this.script = script; this.opts = opts; this.terminated = false; made.push(this); }
      terminate() { this.terminated = true; return Promise.resolve(1); }
    };
    try { await fn(made); } finally { realWT.Worker = oldWorker; }
  };
}

t('zip-worker-run：回退条件（useWorker=false、环境变量、无 worker_threads、构造抛错）', async () => {
  assert.strictEqual(ZIP_WORKER_MIN_BYTES, 2 * 1024 * 1024);
  assert.strictEqual(await runZipWorker({}, { useWorker: false }), null);
  process.env.HEHE_ZIP_WORKER = '0';
  try { assert.strictEqual(await runZipWorker({}), null); } finally { delete process.env.HEHE_ZIP_WORKER; }
  const origWorker = realWT.Worker;
  realWT.Worker = class { constructor() { throw new Error('ctor fails'); } };
  try { assert.strictEqual(await runZipWorker({ a: 1 }), null); } finally { realWT.Worker = origWorker; }
  const origLoad = Module._load;
  Module._load = function (req, parent, isMain) { if (req === 'worker_threads') return null; return origLoad.apply(this, arguments); };
  try { assert.strictEqual(await runZipWorker({ a: 1 }), null); } finally { Module._load = origLoad; }
});

t('zip-worker-run：result 消息带 engine=worker 结束并终止 worker', withFakeWorker(async (made) => {
  const p = runZipWorker({ x: 1 }, { timeoutMs: 500 });
  assert.strictEqual(made.length, 1);
  assert.strictEqual(made[0].script, path.join(__dirname, '..', 'lib', 'zip-worker.js'));
  assert.deepStrictEqual(made[0].opts, { workerData: { x: 1 } });
  made[0].emit('message', { type: 'result', result: { ok: true } });
  assert.deepStrictEqual(await p, { ok: true, engine: 'worker' });
  assert.strictEqual(made[0].terminated, true);
  made[0].emit('message', { type: 'result', result: { late: true } });
}));

t('zip-worker-run：非法消息、非 result/error 消息被忽略，error 消息带 code 返回', withFakeWorker(async (made) => {
  const p = runZipWorker({});
  made[0].emit('message', null);
  made[0].emit('message', { type: 5 });
  made[0].emit('message', { type: 'progress', pct: 10 });
  made[0].emit('message', { type: 'error', message: '压缩包损坏', code: 'BAD_ZIP' });
  await assert.rejects(p, (e) => e.message === '压缩包损坏' && e.code === 'BAD_ZIP');
  const p2 = runZipWorker({});
  made[1].emit('message', { type: 'error', message: 123 });
  await assert.rejects(p2, (e) => e.message === '压缩包处理失败' && !e.code);
}));

t('zip-worker-run：启动失败按普通 error 返回 null，业务 error 原样 reject', withFakeWorker(async (made) => {
  const p1 = runZipWorker({});
  made[0].emit('error', Object.assign(new Error('Cannot find module x'), { code: 'MODULE_NOT_FOUND' }));
  assert.strictEqual(await p1, null);
  const p2 = runZipWorker({});
  made[1].emit('error', new Error('Cannot find module abc/zip-worker.js'));
  assert.strictEqual(await p2, null);
  const p3 = runZipWorker({});
  made[2].emit('error', new Error('worker_threads is not supported'));
  assert.strictEqual(await p3, null);
  const p4 = runZipWorker({});
  made[3].emit('error', Object.assign(new Error('磁盘错误'), { code: 'EIO' }));
  await assert.rejects(p4, (e) => e.message === '磁盘错误' && e.code === 'EIO');
  const p5 = runZipWorker({});
  made[4].emit('error', {});
  await assert.rejects(p5, (e) => e.message === '压缩包处理失败');
}));

t('zip-worker-run：提前退出 reject ZIP_WORKER_EXIT，settled 后 exit 不再改变结果', withFakeWorker(async (made) => {
  const p = runZipWorker({});
  made[0].emit('exit', 3);
  await assert.rejects(p, (e) => e.code === 'ZIP_WORKER_EXIT' && /代码 3/.test(e.message));
  made[0].emit('exit', 0);
}));

t('zip-worker-run：超时终止返回 ZIP_WORKER_TIMEOUT；terminate 返回非 Promise 或抛错仍正确收尾', withFakeWorker(async (made) => {
  const p = runZipWorker({}, { timeoutMs: 5 });
  await assert.rejects(p, (e) => e.code === 'ZIP_WORKER_TIMEOUT' && /超时/.test(e.message));
  const oldTerm = realWT.Worker.prototype.terminate;
  realWT.Worker.prototype.terminate = function () { throw new Error('term throw'); };
  try {
    const p2 = runZipWorker({});
    made[1].emit('message', { type: 'result', result: { ok: 1 } });
    assert.deepStrictEqual(await p2, { ok: 1, engine: 'worker' });
  } finally { realWT.Worker.prototype.terminate = oldTerm; }
  realWT.Worker.prototype.terminate = function () { return null; };
  try {
    const p3 = runZipWorker({});
    made[2].emit('message', { type: 'error', message: '失败' });
    await assert.rejects(p3, /失败/);
  } finally { realWT.Worker.prototype.terminate = oldTerm; }
}));

done();