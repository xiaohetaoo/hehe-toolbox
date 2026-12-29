'use strict';
/* main/store-runtime.js 行为回归：加载/恢复、损坏与未来版本停写、合并写盘与同步落盘、
 * 嵌套写入、偏好夹取、恢复出厂态与写失败单次通知。使用临时 userData 目录。 */
const { t, done, assert } = require('./lib/harness');
const fs = require('fs');
const os = require('os');
const path = require('path');
const createStoreRuntime = require('../main/store-runtime');
const { CHANNELS: CH } = require('../lib/channels');

function makeRuntime(opts) {
  const o = opts || {};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-store-'));
  if (o.userDataPath) return { dir, runtime: createStoreRuntime({ app: { getPath: () => o.userDataPath }, path, send: o.send || (() => {}), fmtErr: (e) => String(e && e.message || e), CH }) };
  const sent = [];
  const runtime = createStoreRuntime({ app: { getPath: () => dir }, path, send: (ch, payload) => sent.push([ch, payload]), fmtErr: (e) => String(e && e.message || e), CH });
  return { dir, runtime, sent };
}
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {} }

t('store-runtime：缺失文件加载默认值，嵌套 storeSet 建对象，flushStore 落盘并读回', async () => {
  const h = makeRuntime();
  try {
    h.runtime.loadStore();
    assert.deepStrictEqual(h.runtime.diagnostics(), { loadFailed: false, futureVersion: 0, corruptCopy: null });
    assert.strictEqual(h.runtime.storeGet('settings.theme', 'light'), 'light');
    h.runtime.storeSet('custom.a.b', 7);
    assert.strictEqual(h.runtime.storeGet('custom.a.b'), 7);
    assert.strictEqual(h.runtime.storeSet('custom.a.c', 'x'), true);
    await h.runtime.flushStore();
    const saved = JSON.parse(fs.readFileSync(path.join(h.dir, 'hehe-data.json'), 'utf8'));
    assert.strictEqual(saved.custom.a.b, 7);
    assert.strictEqual(saved.custom.a.c, 'x');
    assert.strictEqual(h.runtime.flushStoreSync(), true);
    h.runtime.assertWritable();
  } finally { cleanup(h.dir); }
});

t('store-runtime：prefsGet 未知键返回 undefined，已知键按规格夹取或回退默认', () => {
  const h = makeRuntime();
  try {
    h.runtime.loadStore();
    assert.strictEqual(h.runtime.prefsGet('__no_such_key__'), undefined);
    const prefSpec = require('../lib/prefs-spec');
    const keys = Object.keys(prefSpec.SPECS);
    assert.ok(keys.length > 0);
    const k = keys[0];
    const spec = prefSpec.SPECS[k];
    assert.strictEqual(h.runtime.prefsGet(k), prefSpec.normalize(k, spec.def));
    h.runtime.storeSet('settings.prefs', { [k]: 1e9 });
    assert.strictEqual(h.runtime.prefsGet(k), prefSpec.normalize(k, 1e9));
    h.runtime.storeSet('settings.prefs', 'not-an-object');
    assert.strictEqual(h.runtime.prefsGet(k), prefSpec.normalize(k, spec.def));
  } finally { cleanup(h.dir); }
});

t('store-runtime：损坏 JSON 进入停写态、保留原文件、诊断可读，并仅提示一次停写', () => {
  const h = makeRuntime();
  try {
    fs.writeFileSync(path.join(h.dir, 'hehe-data.json'), '{broken');
    h.runtime.loadStore();
    const d = h.runtime.diagnostics();
    assert.strictEqual(d.loadFailed, true);
    assert.ok(d.corruptCopy && fs.existsSync(d.corruptCopy));
    h.runtime.storeSet('settings.theme', 'dark');
    h.runtime.saveStore();
    assert.strictEqual(h.runtime.flushStore(), undefined);
    assert.strictEqual(h.runtime.flushStoreSync(), true);
    assert.strictEqual(fs.readFileSync(path.join(h.dir, 'hehe-data.json'), 'utf8'), '{broken');
    assert.throws(() => h.runtime.assertWritable());
  } finally { cleanup(h.dir); }
});

t('store-runtime：更高版本 schema 进入只读态并记录 futureVersion', () => {
  const h = makeRuntime();
  try {
    const cur = require('../lib/store-migrations').CURRENT_SCHEMA_VERSION;
    fs.writeFileSync(path.join(h.dir, 'hehe-data.json'), JSON.stringify({ schemaVersion: cur + 5, settings: { theme: 'dark' } }));
    h.runtime.loadStore();
    const d = h.runtime.diagnostics();
    assert.strictEqual(d.loadFailed, true);
    assert.strictEqual(d.futureVersion, cur + 5);
    h.runtime.saveStore();
    h.runtime.flushStore();
    h.runtime.flushStoreSync();
    assert.throws(() => h.runtime.assertWritable());
  } finally { cleanup(h.dir); }
});

t('store-runtime：恢复出厂态阻断 schedule/flush，结束后恢复；写盘失败只通知一次', async () => {
  const h = makeRuntime();
  try {
    h.runtime.loadStore();
    h.runtime.beginFactoryReset();
    h.runtime.storeSet('x.y', 1);
    h.runtime.saveStore();
    assert.strictEqual(h.runtime.flushStore(), undefined);
    assert.strictEqual(h.runtime.flushStoreSync(), true);
    h.runtime.endFactoryReset();
    await h.runtime.flushStore();
    assert.strictEqual(h.runtime.storeGet('x.y'), 1);
  } finally { cleanup(h.dir); }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-storefail-'));
  try {
    const fileAsDir = path.join(tmpDir, 'notdir');
    fs.writeFileSync(fileAsDir, 'x');
    // 直接把 userData 指向普通文件，写 hehe-data.json 必然失败
    const sent = [];
    const bad = createStoreRuntime({ app: { getPath: () => fileAsDir }, path, send: (ch, payload) => sent.push([ch, payload]), fmtErr: (e) => String(e && e.message || e), CH });
    bad.loadStore();
    bad.storeSet('a', 1);
    const r1 = bad.flushStoreSync();
    const r2 = bad.flushStoreSync();
    assert.strictEqual(r1, false);
    assert.strictEqual(r2, false);
    const fails = sent.filter((x) => x[0] === CH.APP.STORE_FAIL);
    assert.strictEqual(fails.length, 1);
  } finally { cleanup(tmpDir); }
});

done();