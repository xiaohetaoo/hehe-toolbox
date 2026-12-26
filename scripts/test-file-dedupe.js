'use strict';
/* fs-ops-dedupe 行为测试：真实临时目录验证内容/名称/大小三种查重、排序、取消与读错误降级。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { createSuite, assert } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const CH = require('../lib/channels').CHANNELS;
const { statSizes } = require('../lib/stat-batch');
const { registerFsDedupe } = require('../ipc/fs-ops-dedupe');

function makeTmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-dedupe-test-')); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {} }

async function walkFs(root, opts, onItem) {
  const canceled = () => !!(opts && opts._cancelRef && opts._cancelRef.canceled);
  await onItem({ type: 'dir', path: root, size: 0 });
  async function rec(dir) {
    if (canceled()) return;
    const ents = await fs.promises.readdir(dir, { withFileTypes: true });
    for (const e of ents) {
      if (canceled()) return;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        await onItem({ type: 'dir', path: full, size: 0 });
        await rec(full);
      } else if (e.isFile()) {
        const st = await fs.promises.stat(full);
        await onItem({ type: 'file', path: full, size: st.size });
      }
    }
  }
  await rec(root);
}

function makeDedupe(opts = {}) {
  const handlers = new Map();
  const events = [];
  const jobs = new Map();
  let seq = 0;
  let latest = null;
  registerFsDedupe({
    handle: (ch, fn) => handlers.set(ch, fn),
    CH,
    fs: opts.fs || fs,
    fsp: opts.fsp || fs.promises,
    path,
    crypto: opts.crypto || crypto,
    jobs,
    setLatestCancelable: (fn) => { latest = fn; },
    send: (ch, data) => events.push({ ch, data }),
    ctx: { nextJobSeq: () => ++seq },
    walkDir: opts.walkDir || walkFs,
    normalizeRootForScan: opts.normalizeRootForScan || ((r) => path.resolve(r)),
    statSizes: opts.statSizes || statSizes,
  });
  return { handlers, events, jobs, cancel: () => { if (latest) latest(); } };
}

function writeFile(p, data) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
}

t('DEDUPE1 内容模式按内容分组：忽略空文件，快筛同头尾但中段不同的文件不误判，统计体积', async () => {
  const root = makeTmp();
  try {
    const d = path.join(root, 'd');
    writeFile(path.join(d, 'sub1', 'same.txt'), 'HELLO-WORLD');
    writeFile(path.join(d, 'sub2', 'copy.txt'), 'HELLO-WORLD');
    const prefA = Buffer.alloc(20000, 1), prefB = Buffer.alloc(20000, 1);
    prefB[10000] = 9;
    writeFile(path.join(d, 'pref', 'a.bin'), prefA);
    writeFile(path.join(d, 'pref', 'b.bin'), prefB);
    writeFile(path.join(d, 'empty1'), Buffer.alloc(0));
    writeFile(path.join(d, 'empty2'), Buffer.alloc(0));
    writeFile(path.join(d, 'unique.txt'), 'only-one');
    const fx = makeDedupe({ normalizeRootForScan: (r) => path.resolve(root, r) });
    const r = await fx.handlers.get(CH.FS.DEDUPE)({}, 'd', { mode: 'content' });
    assert.strictEqual(r.mode, 'content');
    assert.strictEqual(r.groups.length, 1);
    const g = r.groups[0];
    assert.strictEqual(g.hash, 'md5');
    assert.strictEqual(g.size, 11);
    assert.strictEqual(g.totalSize, 22);
    assert.strictEqual(g.waste, 11);
    assert.deepStrictEqual(g.sizes, [11, 11]);
    assert.deepStrictEqual(g.files.map((f) => path.basename(f)).sort(), ['copy.txt', 'same.txt']);
    assert.ok(g.files.every((f) => path.isAbsolute(f)));
    assert.strictEqual(r.totalWasted, 11);
    assert.strictEqual(fx.jobs.size, 0);
  } finally { cleanup(root); }
});

t('DEDUPE2 名称模式不区分大小写，按名称分组并逐个统计大小，按可省空间降序', async () => {
  const root = makeTmp();
  try {
    const d = path.join(root, 'd');
    writeFile(path.join(d, 'n1', 'Photo.JPG'), Buffer.alloc(10, 1));
    writeFile(path.join(d, 'n2', 'photo.jpg'), Buffer.alloc(100, 2));
    writeFile(path.join(d, 'n3', 'doc.txt'), Buffer.alloc(20, 3));
    writeFile(path.join(d, 'n4', 'DOC.TXT'), Buffer.alloc(30, 4));
    writeFile(path.join(d, 'n5', 'other.txt'), Buffer.alloc(5, 5));
    const fx = makeDedupe();
    const r = await fx.handlers.get(CH.FS.DEDUPE)({}, d, { mode: 'name' });
    assert.strictEqual(r.mode, 'name');
    assert.strictEqual(r.groups.length, 2);
    assert.strictEqual(r.groups[0].hash, 'name');
    assert.strictEqual(r.groups[0].size, 30);
    assert.strictEqual(r.groups[0].totalSize, 50);
    assert.strictEqual(r.groups[0].waste, 20);
    assert.deepStrictEqual(r.groups[0].sizes, [20, 30]);
    assert.strictEqual(r.groups[1].size, 100);
    assert.strictEqual(r.groups[1].totalSize, 110);
    assert.strictEqual(r.groups[1].waste, 10);
    assert.deepStrictEqual(r.groups[1].files.map((f) => path.basename(f)).sort(), ['Photo.JPG', 'photo.jpg']);
    assert.strictEqual(r.totalWasted, 30);
  } finally { cleanup(root); }
});

t('DEDUPE3 大小模式按大小分组（含空文件、忽略目录项），拒绝非法模式且默认内容模式', async () => {
  const root = makeTmp();
  try {
    const d = path.join(root, 'd');
    writeFile(path.join(d, 's1', 'a.bin'), Buffer.from('AAAAA'));
    writeFile(path.join(d, 's2', 'b.bin'), Buffer.from('BBBBB'));
    writeFile(path.join(d, 'e1'), Buffer.alloc(0));
    writeFile(path.join(d, 'e2'), Buffer.alloc(0));
    const fx = makeDedupe();
    const r = await fx.handlers.get(CH.FS.DEDUPE)({}, d, { mode: 'size' });
    assert.strictEqual(r.mode, 'size');
    assert.strictEqual(r.groups.length, 2);
    assert.strictEqual(r.groups[0].hash, 'size');
    assert.strictEqual(r.groups[0].size, 5);
    assert.strictEqual(r.groups[0].waste, 5);
    assert.strictEqual(r.groups[0].files.length, 2);
    assert.strictEqual(r.groups[1].size, 0);
    assert.strictEqual(r.groups[1].waste, 0);
    assert.deepStrictEqual(r.groups[1].files.map((f) => path.basename(f)).sort(), ['e1', 'e2']);
    assert.strictEqual(r.totalWasted, 5);
    await assert.rejects(() => fx.handlers.get(CH.FS.DEDUPE)({}, d, { mode: 'bogus' }), /不支持的查重模式：bogus/);
    const r2 = await fx.handlers.get(CH.FS.DEDUPE)({}, d, null);
    assert.strictEqual(r2.mode, 'content');
    assert.strictEqual(r2.groups.length, 0);
  } finally { cleanup(root); }
});

t('DEDUPE4 扫描后取消、快筛取消与全量读取消均拒绝；全量读失败的文件被跳过不形成误报组', async () => {
  const root = makeTmp();
  try {
    const d = path.join(root, 'd');
    writeFile(path.join(d, 'a.bin'), Buffer.from('AAAA'));
    writeFile(path.join(d, 'b.bin'), Buffer.from('BBBB'));
    const cancelWalk = makeDedupe({
      walkDir: async (r0, opts, onItem) => { await onItem({ type: 'file', path: path.join(r0, 'a.bin'), size: 4 }); opts._cancelRef.canceled = true; },
    });
    await assert.rejects(() => cancelWalk.handlers.get(CH.FS.DEDUPE)({}, d, { mode: 'size' }), /已取消/);
    assert.strictEqual(cancelWalk.jobs.size, 0);

    const quickFx = makeDedupe({
      fsp: Object.assign({}, fs.promises, {
        open: async (...args) => { quickFx.cancel(); return fs.promises.open(...args); },
      }),
    });
    await assert.rejects(() => quickFx.handlers.get(CH.FS.DEDUPE)({}, d, { mode: 'content' }), /已取消/);
    assert.strictEqual(quickFx.jobs.size, 0);

    const p1 = Buffer.alloc(20000, 2), p2 = Buffer.alloc(20000, 2);
    p2[10000] = 7;
    writeFile(path.join(d, 'p1.bin'), p1);
    writeFile(path.join(d, 'p2.bin'), p2);
    const errFs = Object.assign({}, fs, {
      createReadStream: () => { const r = new Readable({ read() { this.destroy(new Error('read-fail')); } }); return r; },
    });
    const errFx = makeDedupe({ fs: errFs });
    const rErr = await errFx.handlers.get(CH.FS.DEDUPE)({}, d, { mode: 'content' });
    assert.strictEqual(rErr.groups.length, 0);
    assert.strictEqual(errFx.jobs.size, 0);

    let fullFx = null;
    const cancelStreamFs = Object.assign({}, fs, {
      createReadStream: () => {
        let sent = false;
        return new Readable({
          read() {
            if (sent) return;
            sent = true;
            fullFx.cancel();
            this.push(Buffer.from('abc'));
          },
        });
      },
    });
    const fullJobs = new Map();
    let seq = 0, latest = null;
    const fullHandlers = new Map();
    fullFx = {
      cancel: () => { if (latest) latest(); },
      jobs: fullJobs,
    };
    registerFsDedupe({
      handle: (ch, fn) => fullHandlers.set(ch, fn),
      CH, fs: cancelStreamFs, fsp: fs.promises, path, crypto, jobs: fullJobs,
      setLatestCancelable: (fn) => { latest = fn; },
      send: () => {}, ctx: { nextJobSeq: () => ++seq },
      walkDir: walkFs, normalizeRootForScan: (r) => path.resolve(r), statSizes,
    });
    await assert.rejects(() => fullHandlers.get(CH.FS.DEDUPE)({}, d, { mode: 'content' }), /已取消/);
    assert.strictEqual(fullJobs.size, 0);
  } finally { cleanup(root); }
});

done();