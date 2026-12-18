'use strict';
/* lib/clip-exit.js：退出时清空剪贴板历史。
 * 重点锁顺序：先删图片文件，再清空数组；任何一个删除失败都不能阻断退出。 */
const assert = require('assert');
const path = require('path');
const { clearHistoryOnExit } = require('../lib/clip-exit');
const CLIP_DIR = path.join('C:\\Users\\test\\AppData\\Roaming\\hehe', 'clip-img');
const IN = (n) => path.join(CLIP_DIR, n);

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
    clipImgDir: CLIP_DIR,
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
  const { deps, calls, deleted } = makeDeps({ 'settings.clipClearOnExit': false, clipHistory: [{ type: 'image', file: IN('a.png') }] });
  clearHistoryOnExit(deps);
  assert.deepStrictEqual(calls, []);
  assert.deepStrictEqual(deleted, []);
});

t('CE2 开关打开时先删图片，再清空历史', () => {
  const { deps, store, deleted } = makeDeps({
    'settings.clipClearOnExit': true,
    clipHistory: [
      { type: 'image', file: IN('a.png') },
      { type: 'text', text: 'x' },
      { type: 'image', file: IN('b.png') },
    ],
  });
  clearHistoryOnExit(deps);
  const TH = (n) => path.join(CLIP_DIR, 'thumbs', n);
  assert.deepStrictEqual(deleted.sort(), [IN('a.png'), IN('b.png'), TH('a.png'), TH('b.png')].sort());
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
    clipHistory: [{ type: 'image', file: IN('a.png') }, { type: 'image', file: IN('b.png') }],
  }, { unlinkThrows: true });
  assert.doesNotThrow(() => clearHistoryOnExit(deps));
  assert.deepStrictEqual(store.clipHistory, []);
});

t('CE5 storeSet 失败不抛异常（退出流程不能卡住）', () => {
  const { deps } = makeDeps({
    'settings.clipClearOnExit': true,
    clipHistory: [{ type: 'image', file: IN('a.png') }],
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


  t('CE8 历史里的 file 若不在 clip-img 目录内，绝不删除（只清历史）', () => {
    /* 锁的是：ipc/system-extra.js 的 CLIP.REMOVE_IMAGES 有 isClipImgPath 守卫，
     * 退出清理最初漏了同一道校验 —— 手改过的 store 里 file 可以是任意路径。 */
    const { deps, store, deleted } = makeDeps({
      'settings.clipClearOnExit': true,
      clipHistory: [
        { type: 'image', file: 'C:\\Windows\\System32\\config\\SAM' },
        { type: 'image', file: path.join(CLIP_DIR, '..', 'hehe-data.json') },
        { type: 'image', file: '\\Windows\\win.ini' },
      ],
    });
    clearHistoryOnExit(deps);
    assert.deepStrictEqual(deleted, [], '删了目录外的文件: ' + JSON.stringify(deleted));
    assert.deepStrictEqual(store.clipHistory, [], '历史没清');
  });

  t('CE9 没注入 clipImgDir 时不删任何文件（失败关闭）', () => {
    const { deps, store, deleted } = makeDeps({
      'settings.clipClearOnExit': true,
      clipHistory: [{ type: 'image', file: IN('a.png') }],
    });
    delete deps.clipImgDir;
    clearHistoryOnExit(deps);
    assert.deepStrictEqual(deleted, []);
    assert.deepStrictEqual(store.clipHistory, []);
  });

  t('CE10 目录内但非 .png 的文件不删', () => {
    const { deps, deleted } = makeDeps({
      'settings.clipClearOnExit': true,
      clipHistory: [{ type: 'image', file: path.join(CLIP_DIR, 'notes.txt') }],
    });
    clearHistoryOnExit(deps);
    assert.deepStrictEqual(deleted, []);
  });

  t('CE11 大小写不敏感（Windows 路径）', () => {
    const { deps, deleted } = makeDeps({
      'settings.clipClearOnExit': true,
      clipHistory: [{ type: 'image', file: IN('A.PNG') }],
    });
    clearHistoryOnExit(deps);
    assert.ok(deleted.includes(IN('A.PNG')), '原图未删除');
    assert.ok(deleted.includes(path.join(CLIP_DIR, 'thumbs', 'A.png')), '缩略图未同步删除');
    assert.strictEqual(deleted.length, 2);
  });

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);