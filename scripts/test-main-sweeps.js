'use strict';
/* main/sweeps 启动清扫行为测试：临时文件白名单/时限/符号链接、预览目录、剪贴板孤儿图片保护条件与缩略图联动。 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { t, done } = require('./lib/harness');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-sweeps-test-'));
process.on('exit', () => { try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) {} });
const fsp = fs.promises;
const old = Date.now() - 2 * 24 * 3600 * 1000;
const fresh = Date.now();

function age(p, ms) { fs.utimesSync(p, ms / 1000, ms / 1000); }
function mkFile(p, content = 'x') { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); age(p, fresh); }
function mkFileOld(p) { mkFile(p); age(p, old); }
function mkDirOld(p, child) { fs.mkdirSync(p, { recursive: true }); if (child) fs.writeFileSync(path.join(p, child), 'y'); age(p, old); }
let baseSeq = 0;
function makeSweeps(opts = {}) {
  const base = opts.base || path.join(root, 'case-' + (++baseSeq));
  const sweeps = require('../main/sweeps');
  const thumbCalls = [];
  const store = { clipHistory: undefined, loadFailed: false, ...opts };
  const api = sweeps({
    app: { getPath: (n) => n === 'temp' ? path.join(base, 'temp') : base },
    fsp: opts.fsp || fsp,
    path,
    ClipThumbs: {
      sweepThumbDir: async (_fsp, dir, used) => { thumbCalls.push({ dir, used }); return 0; },
      thumbDirOf: (dir) => path.join(dir, 'thumbs'),
    },
    isOwnTempName: (n) => n.startsWith('hehe-'),
    storeGet: (_k, def) => store.clipHistory === undefined ? def : store.clipHistory,
    isStoreLoadFailed: () => store.loadFailed,
  });
  return { api, thumbCalls, store };
}

t('SW1 临时目录只清过期的本应用条目，保留近期与其它程序文件', async () => {
  const base = path.join(root, 'sw1'); const tmp = path.join(base, 'temp'); fs.mkdirSync(tmp, { recursive: true });
  mkFileOld(path.join(tmp, 'hehe-old.txt'));
  mkDirOld(path.join(tmp, 'hehe-old-dir'), 'inside.txt');
  mkFile(path.join(tmp, 'hehe-fresh.txt'));
  mkFileOld(path.join(tmp, 'other-old.txt'));
  const { api } = makeSweeps({ base });
  const n = await api.sweepTempFiles();
  assert.strictEqual(n, 2);
  assert.ok(!fs.existsSync(path.join(tmp, 'hehe-old.txt')));
  assert.ok(!fs.existsSync(path.join(tmp, 'hehe-old-dir')));
  assert.ok(fs.existsSync(path.join(tmp, 'hehe-fresh.txt')));
  assert.ok(fs.existsSync(path.join(tmp, 'other-old.txt')));
});

t('SW2 临时目录不存在或读失败时返回 0 不抛错', async () => {
  const { api } = makeSweeps({ fsp: { readdir: async () => { throw new Error('EACCES'); }, lstat: fsp.lstat, rm: fsp.rm, unlink: fsp.unlink } });
  assert.strictEqual(await api.sweepTempFiles(), 0);
});

t('SW3 预览临时目录清过期的文件与子目录、保留近期项', async () => {
  const base = path.join(root, 'sw3'); const dir = path.join(base, 'preview-tmp'); fs.mkdirSync(dir, { recursive: true });
  mkFileOld(path.join(dir, 'old.html'));
  mkDirOld(path.join(dir, 'old-dir'), 'x.png');
  mkFile(path.join(dir, 'fresh.html'));
  const { api } = makeSweeps({ base });
  assert.strictEqual(await api.sweepPreviewTmp(), 2);
  assert.ok(fs.existsSync(path.join(dir, 'fresh.html')));
  assert.ok(!fs.existsSync(path.join(dir, 'old.html')));
  assert.ok(!fs.existsSync(path.join(dir, 'old-dir')));
});

t('SW4 剪贴板清扫在 store 加载失败、历史缺失或全无引用时拒绝删除', async () => {
  const base = path.join(root, 'sw4'); const clip = path.join(base, 'clip-img'); fs.mkdirSync(clip, { recursive: true });
  mkFile(path.join(clip, 'orphan.png'));
  let s = makeSweeps({ base, loadFailed: true, clipHistory: [{ file: '' }] });
  assert.strictEqual(await s.api.sweepClipImages(), 0);
  assert.ok(fs.existsSync(path.join(clip, 'orphan.png')), '加载失败时不得删除图片');
  s = makeSweeps({ base, clipHistory: null });
  assert.strictEqual(await s.api.sweepClipImages(), 0);
  assert.ok(fs.existsSync(path.join(clip, 'orphan.png')), 'clipHistory 非数组时不得删除图片');
  s = makeSweeps({ base, clipHistory: [{ file: '' }] });
  assert.strictEqual(await s.api.sweepClipImages(), 0);
  assert.ok(fs.existsSync(path.join(clip, 'orphan.png')), '历史全无图片引用但目录有图时不得删除');
});

t('SW5 剪贴板清扫只删未被历史引用的图片，并把引用集合交给缩略图清扫', async () => {
  const base = path.join(root, 'sw5'); const clip = path.join(base, 'clip-img'); fs.mkdirSync(clip, { recursive: true });
  const keep = path.join(clip, 'keep.png');
  const orphan = path.join(clip, 'orphan.jpg');
  mkFile(keep); mkFile(orphan); mkFile(path.join(clip, 'note.txt'));
  const { api, thumbCalls } = makeSweeps({ base, clipHistory: [{ file: keep.toUpperCase() }, { file: 'C:\\elsewhere\\x.png' }] });
  assert.strictEqual(await api.sweepClipImages(), 1);
  assert.ok(fs.existsSync(keep), '被引用的图片必须保留（大小写不敏感）');
  assert.ok(!fs.existsSync(orphan), '未被引用的孤儿图片应删除');
  assert.ok(fs.existsSync(path.join(clip, 'note.txt')), '非图片文件不动');
  assert.strictEqual(thumbCalls.length, 1);
  assert.strictEqual(thumbCalls[0].dir, path.join(clip, 'thumbs'));
  assert.ok(thumbCalls[0].used.has(path.resolve(keep).toLowerCase()));
});

t('SW6 剪贴板目录不存在时返回 0；返回接口齐全', async () => {
  const base = path.join(root, 'sw6'); const { api } = makeSweeps({ base, clipHistory: [{ file: path.join(root, 'missing.png') }] });
  assert.strictEqual(await api.sweepClipImages(), 0);
  for (const k of ['sweepTempFiles', 'sweepPreviewTmp', 'sweepClipImages', 'scheduleStartupSweeps']) assert.strictEqual(typeof api[k], 'function');
});

done();
