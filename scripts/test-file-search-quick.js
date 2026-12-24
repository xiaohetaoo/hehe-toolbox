'use strict';
/* ipc/file-search 快速扫描行为测试：递归匹配、上限、非法 root、空查询、取消与发送失败清理。 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { t, done } = require('./lib/harness');

process.env.HEHE_TEST_TMP_READY = '1';
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-fs-quick-'));
process.on('exit', () => { try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {} });
fs.mkdirSync(path.join(tmpRoot, 'sub'), { recursive: true });
fs.writeFileSync(path.join(tmpRoot, 'needle-a.txt'), '1');
fs.writeFileSync(path.join(tmpRoot, 'other.txt'), '2');
fs.writeFileSync(path.join(tmpRoot, 'sub', 'NEEDLE-b.log'), '3');
fs.writeFileSync(path.join(tmpRoot, 'sub', 'needle-c-extra.txt'), '4');
fs.mkdirSync(path.join(tmpRoot, 'needle-dir'));

function setup(opts = {}) {
  const handlers = new Map();
  const jobs = new Map();
  const sent = [];
  let seq = 0;
  const deps = {
    handle: (ch, fn) => handlers.set(ch, fn),
    send: (ev, data) => {
      if (opts.throwOnSend) throw new Error('window gone');
      sent.push({ ev, data });
    },
    runCmd: async () => ({ code: 0, stdout: '' }),
    ps: async () => ({ stdout: '' }),
    spawnDetached: () => null,
    jobs: { set: (id, j) => jobs.set(id, j), delete: (id) => jobs.delete(id) },
    jobSeqRef: { inc: () => ++seq },
    setLatestCancelable: () => {},
  };
  require('../ipc/file-search')(deps);
  return { handlers, jobs, sent };
}

function waitDone(sent, id, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('等待 done 事件超时')), timeoutMs);
    const tick = () => {
      for (const item of sent) {
        if (item.ev !== 'job:stream' || !item.data || item.data.id !== id) continue;
        try {
          const payload = JSON.parse(item.data.data);
          if (payload.done) { clearTimeout(timer); resolve(item.data); return; }
        } catch (e) { /* 非本任务的 JSON */ }
      }
      setTimeout(tick, 10);
    };
    tick();
  });
}

t('FSQ1 快速扫描递归匹配文件与目录，并原样回传 clientToken', async () => {
  const { handlers, jobs, sent } = setup();
  const r = handlers.get('search:quick')(null, { root: tmpRoot, q: 'needle', limit: 20, clientToken: 'tok-1' });
  assert.ok(r && /^qs\d+$/.test(r.id));
  const data = await waitDone(sent, r.id);
  assert.strictEqual(data.qsToken, 'tok-1');
  const rows = [];
  for (const item of sent) if (item.data && item.data.id === r.id) {
    const payload = JSON.parse(item.data.data);
    if (payload.rows) rows.push(...payload.rows);
  }
  const names = rows.map((x) => x.name).sort();
  assert.deepStrictEqual(names, ['NEEDLE-b.log', 'needle-a.txt', 'needle-c-extra.txt', 'needle-dir']);
  assert.strictEqual(rows.find((x) => x.name === 'needle-dir').dir, true);
  assert.strictEqual(rows.find((x) => x.name === 'needle-a.txt').dir, false);
  assert.ok(!jobs.has(r.id), '完成后必须从 jobs 表移除任务');
});

t('FSQ2 匹配数量达到 limit 立即停止', async () => {
  const { handlers, sent } = setup();
  const r = handlers.get('search:quick')(null, { root: tmpRoot, q: 'needle', limit: 2 });
  const data = await waitDone(sent, r.id);
  const rows = [];
  for (const item of sent) if (item.data && item.data.id === r.id) {
    const payload = JSON.parse(item.data.data);
    if (payload.rows) rows.push(...payload.rows);
  }
  assert.strictEqual(rows.length, 2, 'rows 数必须不超过 limit');
});

t('FSQ3 空查询不创建任务，相对路径与缺失 root 给出明确错误', async () => {
  const { handlers, sent, jobs } = setup();
  assert.deepStrictEqual(handlers.get('search:quick')(null, { root: tmpRoot, q: '   ' }), { id: null });
  assert.strictEqual(sent.length, 0);
  const r = handlers.get('search:quick')(null, { root: 'relative/path', q: 'a' });
  const data = await waitDone(sent, r.id);
  const payload = JSON.parse(data.data);
  assert.strictEqual(payload.error, '请先选择要搜索的目录');
  assert.ok(!jobs.has(r.id));
});

t('FSQ4 取消令牌在扫描前生效时立即收尾并清理任务', async () => {
  const { handlers, jobs, sent } = setup();
  const r = handlers.get('search:quick')(null, { root: tmpRoot, q: 'needle', limit: 20 });
  const job = jobs.get(r.id);
  assert.ok(job && typeof job.cancel === 'function');
  job.cancel();
  const data = await waitDone(sent, r.id);
  const payload = JSON.parse(data.data);
  assert.strictEqual(payload.done, true);
  assert.strictEqual(payload.canceled, true);
  assert.ok(!jobs.has(r.id));
});

t('FSQ5 send 抛错（窗口已销毁）不留下僵尸任务', async () => {
  const { handlers, jobs } = setup({ throwOnSend: true });
  const r = handlers.get('search:quick')(null, { root: tmpRoot, q: 'needle', limit: 1 });
  const deadline = Date.now() + 3000;
  while (jobs.has(r.id) && Date.now() < deadline) await new Promise((res) => setTimeout(res, 20));
  assert.ok(!jobs.has(r.id), 'send 抛错后任务仍应从 jobs 移除');
});

done();
