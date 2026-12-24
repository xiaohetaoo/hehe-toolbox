'use strict';
/* js/ui-files.js 的纯行为测试：拖拽目录展开的深度/数量上限、链接跳过、失败容错与触顶提示。 */
const assert = require('assert');
const { t, done } = require('./lib/harness');

const stats = {
  'C:\\drag\\root.txt': { isDir: false },
  'C:\\drag\\dir1': { isDir: true },
  'C:\\drag\\dir1\\a.txt': { isDir: false },
  'C:\\drag\\dir1\\deep': { isDir: true },
  'C:\\drag\\dir1\\deep\\b.txt': { isDir: false },
  'C:\\drag\\dir1\\deeper': { isDir: true },
  'C:\\drag\\dir1\\deeper\\c.txt': { isDir: false },
  'C:\\drag\\linkdir': { isDir: true },
  'C:\\drag\\badlist': { isDir: true },
  'C:\\drag\\statfail': null,
};
const lists = {
  'C:\\drag\\dir1': [
    { path: 'C:\\drag\\dir1\\a.txt', isDir: false },
    { path: 'C:\\drag\\dir1\\deep', isDir: true },
    { path: 'C:\\drag\\dir1\\skip-link', isLink: true },
    { path: 'C:\\drag\\dir1\\linkdir', isDir: true, isLink: true },
  ],
  'C:\\drag\\dir1\\deep': [
    { path: 'C:\\drag\\dir1\\deep\\b.txt', isDir: false },
    { path: 'C:\\drag\\dir1\\deep\\deeper', isDir: true },
  ],
  'C:\\drag\\dir1\\deeper': [{ path: 'C:\\drag\\dir1\\deeper\\c.txt', isDir: false }],
  'C:\\drag\\badlist': null,
};
let prefs = { dragMaxFiles: 10, dragMaxDepth: 3 };
let invokeCount = 0;
const window = {
  Prefs: { get: (k) => prefs[k] },
  api: {},
};
global.window = window;
require('../js/ui-files.js');
const Channels = { CHANNELS: { FS: { STAT: 'fs:stat', LIST: 'fs:list' } } };
const files = window.UiFiles.createFiles({
  Channels,
  TT: (k, zh) => zh || k,
  TV: (k, vars, zh) => (zh || k).replace(/\{(\w+)\}/g, (_, n) => String(vars[n])),
  div: () => ({}),
  fmtBytes: (n) => String(n),
  h: () => ({}),
  iconLg: () => ({}),
  invoke: async (ch, p) => {
    invokeCount++;
    if (ch === 'fs:stat') {
      if (p === 'C:\\drag\\statfail') throw new Error('stat failed');
      return stats[p] || null;
    }
    if (ch === 'fs:list') {
      if (p === 'C:\\drag\\badlist') throw new Error('list failed');
      return lists[p] || [];
    }
    return null;
  },
  modal: () => ({ close() {} }),
  toast: () => {},
});

t('UF1 目录递归按深度上限截断，边界层目录里的文件仍被收集', async () => {
  prefs = { dragMaxFiles: 20, dragMaxDepth: 2 };
  const r = await files.expandDroppedPaths(['C:\\drag\\dir1']);
  assert.deepStrictEqual(r.files, ['C:\\drag\\dir1\\a.txt', 'C:\\drag\\dir1\\deep\\b.txt']);
  assert.strictEqual(r.dirs, 2);
  assert.strictEqual(r.hitDepth, true);
  assert.strictEqual(r.hitFileCap, false);
});

t('UF2 达到文件数量上限立即停止且不超收', async () => {
  prefs = { dragMaxFiles: 1, dragMaxDepth: 8 };
  const r = await files.expandDroppedPaths(['C:\\drag\\dir1']);
  assert.deepStrictEqual(r.files, ['C:\\drag\\dir1\\a.txt']);
  assert.strictEqual(r.hitFileCap, true);
  assert.strictEqual(r.hitDepth, false);
});

t('UF3 链接、缺失 stat 与 list 失败不中断整体展开', async () => {
  prefs = { dragMaxFiles: 20, dragMaxDepth: 1 };
  const r = await files.expandDroppedPaths(['C:\\drag\\dir1']);
  assert.deepStrictEqual(r.files, ['C:\\drag\\dir1\\a.txt']);
  assert.ok(!r.files.some((p) => p.includes('skip-link')), '链接项应跳过');
  assert.strictEqual(r.dirs, 1);
  assert.strictEqual(r.hitDepth, true);

  prefs = { dragMaxFiles: 20, dragMaxDepth: 8 };
  const before = invokeCount;
  const r2 = await files.expandDroppedPaths(['C:\\drag\\statfail', 'C:\\drag\\badlist', 'C:\\drag\\dir1\\a.txt']);
  assert.ok(!r2.files.includes('C:\\drag\\statfail'), 'stat 失败不生成伪文件项');
  assert.ok(r2.files.includes('C:\\drag\\dir1\\a.txt'));
  assert.strictEqual(r2.dirs, 0, 'list 失败不计入已展开目录');
  assert.ok(invokeCount > before);
});

t('UF4 expandNotice 缺省自取上限，并明确拼接触顶提示与调参指引', () => {
  prefs = { dragMaxFiles: 7, dragMaxDepth: 2 };
  assert.strictEqual(files.expandNotice({ hitFileCap: false, hitDepth: false }), '');
  const one = files.expandNotice({ hitFileCap: true, hitDepth: false });
  assert.ok(one.includes('7 个文件的上限') && one.includes('设置 → 工具默认值'), one);
  const both = files.expandNotice({ hitFileCap: true, hitDepth: true }, 5, 1);
  assert.ok(both.includes('5 个文件的上限') && both.includes('1 层') && both.includes('；'), both);
});

t('UF5 未配置上限时使用规格默认值，不会出现 0 或 NaN', async () => {
  prefs = {};
  const r = await files.expandDroppedPaths([]);
  assert.deepStrictEqual(r.files, []);
  assert.strictEqual(files.expandNotice({ hitFileCap: true }), '已达到 3000 个文件的上限，剩余文件未加入；可在「设置 → 工具默认值」里调大上限。');
  const depth = files.expandNotice({ hitDepth: true });
  assert.ok(depth.includes('8 层'), depth);
});

done();
