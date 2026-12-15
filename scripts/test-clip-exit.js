'use strict';
/* lib/clip-exit.js：退出时清空剪贴板历史。
 * 重点锁顺序：先删图片文件，再清空数组；任何一个删除失败都不能阻断退出。 */
const assert = require('assert');
const { clearHistoryOnExit } = require('../lib/clip-exit');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

function makeDeps(initial, opts) {
  const store = Object.assign({}, initial);
  const calls = [];
  const deleted = [];
  const deps = {
    storeGet: (k, def) => (k in store ? store[k] : def),
    storeSet: (k, v) => {
      calls.push(['set', k, v]);
      if (opts && opts.setThrows) throw new Error('set fail');
      store[k] = v;
    },
    fs: {
      unlinkSync: (p) => {
        deleted.push(p);
        if (opts && opts.unlinkThrows) throw new Error('busy');
      },
    },
  };
  return { deps, store, calls, deleted };
}

t('CE1 开关关闭时什么都不做', () => {
  const { deps, calls, deleted } = makeDeps({ 'settings.clipClearOnExit': false, clipHistory: [{ type: 'image', file: 'a.png' }] });
  clearHistoryOnExit(deps);
  assert.deepStrictEqual(calls, []);
  assert.deepStrictEqual(deleted, []);
});

t('CE2 开关打开时先删图片，再清空历史', () => {
  const { deps, store, deleted } = makeDeps({
    'settings.clipClearOnExit': true,
    clipHistory: [
      { type: 'image', file: 'a.png' },
      { type: 'text', text: 'x' },
      { type: 'image', file: 'b.png' },
    ],
  });
  clearHistoryOnExit(deps);
  assert.deepStrictEqual(deleted.sort(), ['a.png', 'b.png']);
  assert.deepStrictEqual(store.clipHistory, []);
});

t('CE3 非图片或没有 file 的条目不会调用删除', () => {
  const { deps, deleted } = makeDeps({
    'settings.clipClearOnExit': true,
    clipHistory: [{ type: 'text', text: 'x' }, { type: 'image' }, null],
  });
  clearHistoryOnExit(deps);
  assert.deepStrictEqual(deleted, []);
});

t('CE4 删除单个文件失败不阻断后续删除与清空', () => {
  const { deps, store } = makeDeps({
    'settings.clipClearOnExit': true,
    clipHistory: [{ type: 'image', file: 'a.png' }, { type: 'image', file: 'b.png' }],
  }, { unlinkThrows: true });
  assert.doesNotThrow(() => clearHistoryOnExit(deps));
  assert.deepStrictEqual(store.clipHistory, []);
});

t('CE5 storeSet 失败不抛异常（退出流程不能卡住）', () => {
  const { deps } = makeDeps({
    'settings.clipClearOnExit': true,
    clipHistory: [{ type: 'image', file: 'a.png' }],
  }, { setThrows: true });
  assert.doesNotThrow(() => clearHistoryOnExit(deps));
});

t('CE6 依赖不完整时直接返回，不抛异常', () => {
  assert.doesNotThrow(() => clearHistoryOnExit({}));
  assert.doesNotThrow(() => clearHistoryOnExit(null));
});

t('CE7 clipHistory 不是数组时只清空，不遍历', () => {
  const { deps, store } = makeDeps({ 'settings.clipClearOnExit': true, clipHistory: 'bad' });
  assert.doesNotThrow(() => clearHistoryOnExit(deps));
  assert.deepStrictEqual(store.clipHistory, []);
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);