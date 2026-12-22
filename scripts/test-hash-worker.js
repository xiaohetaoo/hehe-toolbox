'use strict';
/* 文件哈希迁移到 worker_threads 的行为测试：结果一致、任务登记清理、取消与流式回退。 */
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { t, done, assert, srcText } = require('./lib/harness');
const { createHashFileMulti } = require('../lib/hash-file');
const workerSource = srcText('lib/hash-worker.js');

function makeDeps(overrides) {
  const jobs = new Map();
  const sent = [];
  const cancelables = [];
  let seq = 0;
  const deps = Object.assign({
    fs, fsp, path, crypto, jobs, sent,
    setLatestCancelable: (fn) => { cancelables.push(fn); },
    send: (ch, payload) => { sent.push({ ch, payload }); },
    nextJobSeq: () => ++seq,
    HASH_ALGOS: ['md5', 'sha1', 'sha256', 'sha512'],
  }, overrides || {});
  return { deps, jobs, sent, cancelables };
}

t('HW1 worker_threads 计算多摘要与主线程结果一致，任务结束后清理', async () => {
  /* 锁的是：worker 入口退回空壳或主线程直读，导致哈希重新阻塞主进程事件循环；运行期路径已由 HW1-HW3 真 worker 覆盖，此处只确认入口仍使用 parentPort 与流式读。 */
  assert.ok(/parentPort/.test(workerSource) && /createReadStream/.test(workerSource), 'worker 应通过 parentPort 回传流式哈希结果');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-hashw-'));
  try {
    const file = path.join(tmp, 'sample.bin');
    const buf = crypto.randomBytes(3 * 1024 * 1024 + 137);
    await fsp.writeFile(file, buf);
    const { deps, jobs, sent } = makeDeps();
    const hash = createHashFileMulti(deps);
    const r = await hash(file, ['md5', 'sha256', 'sha256']);
    const md5 = crypto.createHash('md5').update(buf).digest('hex');
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    assert.deepStrictEqual(r.hex, { md5, sha256 });
    assert.strictEqual(r.size, buf.length);
    assert.strictEqual(jobs.size, 0, '任务结束后应清理任务表');
    assert.ok(sent.every((x) => x.ch === 'job:progress' && x.payload.kind === 'hash'));
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

t('HW2 不支持的算法直接拒绝，不登记任务', async () => {
  const { deps, jobs } = makeDeps();
  const hash = createHashFileMulti(deps);
  let err = null;
  try { await hash('C:/nope.bin', ['sha3-512']); } catch (e) { err = e; }
  assert.ok(err && /不支持的算法/.test(err.message));
  assert.strictEqual(jobs.size, 0);
});

t('HW3 取消令牌生效时拒绝并清理任务，不留下 worker 或任务记录', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-hashc-'));
  try {
    const file = path.join(tmp, 'cancel.bin');
    await fsp.writeFile(file, Buffer.alloc(1024 * 1024));
    const jobs = new Map();
    const deps = Object.assign({
      fs, fsp, path, crypto, jobs,
      setLatestCancelable: () => {},
      send: () => {},
      nextJobSeq: () => 1,
      HASH_ALGOS: ['sha256'],
    }, {
      jobs: {
        set(id, job) { jobs.set(id, job); job.cancel(); },
        delete(id) { jobs.delete(id); },
      },
    });
    const hash = createHashFileMulti(deps);
    let err = null;
    try { await hash(file, ['sha256']); } catch (e) { err = e; }
    assert.ok(err && /已取消/.test(err.message), '应返回取消错误：' + (err && err.message));
    assert.strictEqual(jobs.size, 0, '取消后应清理任务表');
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

t('HW4 worker 不可用时回退主线程流式哈希，结果保持一致', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-hashi-'));
  try {
    const file = path.join(tmp, 'inline.bin');
    const buf = Buffer.from('hello-inline-hash-'.repeat(10000));
    await fsp.writeFile(file, buf);
    const { deps, jobs, sent } = makeDeps({ useWorker: false });
    const hash = createHashFileMulti(deps);
    const r = await hash(file, ['sha1']);
    assert.strictEqual(r.hex.sha1, crypto.createHash('sha1').update(buf).digest('hex'));
    assert.strictEqual(r.size, buf.length);
    assert.strictEqual(jobs.size, 0);
    assert.ok(Array.isArray(sent));
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

done();