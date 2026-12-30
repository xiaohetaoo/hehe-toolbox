'use strict';
/* 多媒体共享助手行为回归：图片筛选、data URL、路径归一与图片解码失败清理。 */
const assert = require('assert');
const vm = require('vm');
const path = require('path');
const { t, done, readText } = require('./lib/harness');

function loadShared(opts) {
  const o = opts || {};
  const calls = [];
  const revoked = [];
  class FakeImage {
    set src(v) {
      this._src = v;
      if (o.decodeFail) queueMicrotask(() => this.onerror && this.onerror());
      else queueMicrotask(() => this.onload && this.onload());
    }
    get src() { return this._src; }
  }
  const sb = {
    console, Promise, Error, String, Array, Math, queueMicrotask,
    Channels: { CHANNELS: { FS: { READ_FILE_B64: 'fs:readFileB64' }, DIALOG: { OPEN: 'dialog:open' } } },
    api: {
      invoke(ch, arg) {
        calls.push([ch, arg]);
        if (o.invoke) return o.invoke(ch, arg);
        return Promise.resolve({ b64: 'QUJD' });
      },
      errText: (e) => String((e && e.message) || e),
    },
    Image: FakeImage,
    URL: {
      createObjectURL(blob) { calls.push(['blob', blob]); return 'blob:test-1'; },
      revokeObjectURL(u) { revoked.push(u); },
    },
    i18n: { t: (s) => '译:' + s },
  };
  sb.window = sb;
  vm.runInNewContext(readText('js/tools/media/shared.js'), sb, { filename: path.join(__dirname, '..', 'js', 'tools', 'media', 'shared.js') });
  return { M: sb.MediaShared, calls, revoked };
}

t('MS1 图片扩展名筛选大小写无关并拒绝非图片', () => {
  const { M } = loadShared();
  assert.strictEqual(M.isImgPath('D:\\pic\\A.JPG'), true);
  assert.strictEqual(M.isImgPath('a.webp'), true);
  assert.strictEqual(M.isImgPath('a.txt'), false);
  assert.strictEqual(M.isImgPath('noext'), false);
  assert.deepStrictEqual(Array.from(M.IMG_EXT), ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif']);
  assert.deepStrictEqual(Array.from(M.IMG_FILTER.extensions), Array.from(M.IMG_EXT));
});

t('MS2 data URL 按扩展名映射 MIME，未知扩展回退 image/png', () => {
  const { M } = loadShared();
  assert.strictEqual(M.imgDataUrl('a.jpg', 'AA'), 'data:image/jpeg;base64,AA');
  assert.strictEqual(M.imgDataUrl('a.JPEG', 'AA'), 'data:image/jpeg;base64,AA');
  assert.strictEqual(M.imgDataUrl('a.webp', 'AA'), 'data:image/webp;base64,AA');
  assert.strictEqual(M.imgDataUrl('a.bmp', 'AA'), 'data:image/bmp;base64,AA');
  assert.strictEqual(M.imgDataUrl('a.gif', 'AA'), 'data:image/gif;base64,AA');
  assert.strictEqual(M.imgDataUrl('a.svg', 'AA'), 'data:image/png;base64,AA');
});

t('MS3 路径归一并折叠 . 与 ..，Windows 盘符不区分大小写', () => {
  const { M } = loadShared();
  assert.strictEqual(M.samePath('D:\\pics\\sub\\..\\a.jpg', 'd:/pics/a.jpg'), true);
  assert.strictEqual(M.samePath('D:/pics/./a.jpg', 'D:/pics/sub/../a.jpg'), true);
  assert.strictEqual(M.samePath('D:/pics/a.jpg', 'D:/pics/b.jpg'), false);
  assert.strictEqual(M.samePath('\\\\srv\\share\\a.png', '/srv/share/a.png'), true);
  assert.strictEqual(M.samePath('', 'a'), false);
});

t('MS4 blob 图片解码成功后释放 objectURL', async () => {
  const { M, revoked } = loadShared();
  const img = await M.loadImg('ignored.png', { size: 1 });
  assert.strictEqual(img.src, 'blob:test-1');
  assert.deepStrictEqual(revoked, ['blob:test-1']);
});

t('MS5 blob 图片解码失败时释放 objectURL 并给出本地化错误', async () => {
  const { M, revoked } = loadShared({ decodeFail: true });
  await assert.rejects(() => M.loadImg('x.png', { size: 1 }), /译:图片无法解码/);
  assert.deepStrictEqual(revoked, ['blob:test-1']);
});

t('MS6 路径加载走 READ_FILE_B64 并生成 data URL', async () => {
  const { M, calls } = loadShared();
  const img = await M.loadImg('C:\\pics\\x.webp');
  assert.strictEqual(img.src, 'data:image/webp;base64,QUJD');
  assert.strictEqual(calls[0][0], 'fs:readFileB64');
  assert.strictEqual(calls[0][1], 'C:\\pics\\x.webp');
});

t('MS7 路径读取失败时原样拒绝', async () => {
  const { M } = loadShared({ invoke: () => Promise.reject(new Error('读取失败')) });
  await assert.rejects(() => M.loadImg('x.png'), /读取失败/);
});

t('MS8 选择图片对话框按 multi 决定是否多选并带图片过滤器', async () => {
  const { M, calls } = loadShared({ invoke: () => Promise.resolve(['a.png']) });
  await M.pickPaths(true);
  assert.strictEqual(calls[0][0], 'dialog:open');
  assert.deepStrictEqual(Array.from(calls[0][1].properties), ['openFile', 'multiSelections']);
  assert.deepStrictEqual(Array.from(calls[0][1].filters[0].extensions), ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif']);
  await M.pickPaths(false);
  assert.deepStrictEqual(Array.from(calls[1][1].properties), ['openFile']);
});

done();