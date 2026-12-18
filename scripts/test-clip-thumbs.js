'use strict';
/* 剪贴板历史缩略图路径/生成/清扫纯逻辑回归（lib/clip-thumbs.js）。 */
const assert = require('assert');
const path = require('path');
const { t, done } = require('./lib/harness');
const T = require('../lib/clip-thumbs');

t('缩略图路径映射与类型判定', () => {
  const dir = path.join('C:', 'data', 'clip-img');
  assert.strictEqual(T.thumbPathFor(dir, path.join(dir, 'clip-1.png')), path.join(dir, 'thumbs', 'clip-1.png'));
  assert.strictEqual(T.thumbPathFor(dir, path.join(dir, 'clip-2.JPG')), path.join(dir, 'thumbs', 'clip-2.jpg'));
  assert.strictEqual(T.thumbPathFor(dir, path.join(dir, 'clip-3.webp')), path.join(dir, 'thumbs', 'clip-3.png'));
  assert.strictEqual(T.thumbDirOf(dir), path.join(dir, 'thumbs'));
  assert.strictEqual(T.mimeOfExt('a.jpg'), 'image/jpeg');
  assert.strictEqual(T.mimeOfExt('a.png'), 'image/png');
  assert.strictEqual(T.isImageName('a.webp'), true);
  assert.strictEqual(T.isImageName('a.txt'), false);
  assert.strictEqual(T.isThumbPath(dir, path.join(dir, 'thumbs', 'x.png')), true);
  assert.strictEqual(T.isThumbPath(dir, path.join(dir, 'clip-1.png')), false);
  assert.strictEqual(T.isThumbPath(dir, path.join(dir, 'thumbs', '..', 'clip-1.png')), false);
});

t('ensureThumb 首次生成按最大边缩放并落盘，第二次命中缓存', async () => {
  const files = new Map();
  const calls = { create: 0, resize: 0, write: 0 };
  const fsp = {
    stat: async (p) => {
      if (!files.has(p)) throw Object.assign(new Error('not found'), { code: 'ENOENT' });
      return { size: files.get(p).length };
    },
    mkdir: async () => {},
    writeFile: async (p, b) => { calls.write++; files.set(p, b); },
  };
  const nativeImage = {
    createFromPath: () => {
      calls.create++;
      return {
        isEmpty: () => false,
        getSize: () => ({ width: 1000, height: 500 }),
        resize: (o) => {
          calls.resize++;
          assert.deepStrictEqual(o, { width: 320, height: 160, quality: 'good' });
          return { toPNG: () => Buffer.from('thumb-png'), toJPEG: () => Buffer.from('thumb-jpg') };
        },
      };
    },
  };
  const dir = path.join('C:', 'data', 'clip-img');
  const file = path.join(dir, 'clip-a.png');
  const out = await T.ensureThumb({ nativeImage, fsp, clipImgDir: dir, file });
  assert.strictEqual(out, path.join(dir, 'thumbs', 'clip-a.png'));
  assert.strictEqual(calls.create, 1);
  assert.strictEqual(calls.resize, 1);
  assert.strictEqual(calls.write, 1);
  assert.strictEqual(files.get(out).toString(), 'thumb-png');
  const out2 = await T.ensureThumb({ nativeImage, fsp, clipImgDir: dir, file });
  assert.strictEqual(out2, out);
  assert.strictEqual(calls.create, 1, '已有缩略图不应重复解码原图');
});

t('ensureThumb 小图不放大，jpg 输出走 toJPEG', async () => {
  const files = new Map();
  let resized = false;
  const fsp = {
    stat: async () => { throw Object.assign(new Error('no'), { code: 'ENOENT' }); },
    mkdir: async () => {},
    writeFile: async (p, b) => { files.set(p, b); },
  };
  const nativeImage = {
    createFromPath: () => ({
      isEmpty: () => false,
      getSize: () => ({ width: 200, height: 100 }),
      resize: () => { resized = true; return {}; },
      toJPEG: () => Buffer.from('jpg-thumb'),
    }),
  };
  const dir = path.join('C:', 'data', 'clip-img');
  const out = await T.ensureThumb({ nativeImage, fsp, clipImgDir: dir, file: path.join(dir, 'small.jpeg') });
  assert.strictEqual(out, path.join(dir, 'thumbs', 'small.jpg'));
  assert.strictEqual(resized, false);
  assert.strictEqual(files.get(out).toString(), 'jpg-thumb');
});

t('ensureThumb 解码为空/依赖缺失时报错供调用方回退原图', async () => {
  await assert.rejects(() => T.ensureThumb({}), /依赖不完整/);
  const fsp = { stat: async () => { throw new Error('no'); } };
  const nativeImage = { createFromPath: () => ({ isEmpty: () => true }) };
  await assert.rejects(() => T.ensureThumb({ nativeImage, fsp, clipImgDir: 'C:/x', file: 'C:/x/a.png' }), /无法解码/);
});

t('sweepThumbDir 只保留仍被历史引用的缩略图', async () => {
  const dir = path.join('C:', 'data', 'clip-img');
  const usedFiles = new Set([path.join(dir, 'a.png').toLowerCase(), path.join(dir, 'b.JPG').toLowerCase()]);
  const thumbDir = T.thumbDirOf(dir);
  const names = ['a.png', 'b.jpg', 'orphan.png', 'note.txt'];
  const deleted = [];
  const fsp = {
    readdir: async () => names,
    unlink: async (p) => { deleted.push(path.basename(p)); },
  };
  const removed = await T.sweepThumbDir(fsp, thumbDir, usedFiles);
  assert.deepStrictEqual(deleted.sort(), ['orphan.png']);
  assert.strictEqual(removed, 1);
});

done();