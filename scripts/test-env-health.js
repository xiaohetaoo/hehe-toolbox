'use strict';
/* lib/env-health.js：PATH 去重/失效与依赖汇总。 */
const assert = require('assert');
const E = require('../lib/env-health');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

t('EH1 PATH 去重不区分大小写与尾部分隔符', () => {
  const r = E.analyzePath([
    { path: 'C:\\Windows', exists: true },
    { path: 'c:\\windows\\', exists: true },
    { path: '"C:\\Tools"', exists: true },
  ]);
  assert.strictEqual(r.total, 2);
  assert.strictEqual(r.duplicates.length, 1);
  assert.strictEqual(r.missing.length, 0);
  assert.strictEqual(r.ok, false);
});

t('EH2 不存在的目录被单列，不影响有效计数', () => {
  const r = E.analyzePath([
    { path: 'C:\\A', exists: true },
    { path: 'C:\\B', exists: false },
  ]);
  assert.strictEqual(r.valid, 1);
  assert.deepStrictEqual(r.missing, ['C:\\B']);
  assert.strictEqual(r.ok, false);
});

t('EH3 空条目/非字符串被忽略', () => {
  const r = E.analyzePath([null, { path: '  ' }, { path: 42 }, { path: 'C:\\A', exists: true }]);
  assert.strictEqual(r.total, 1);
  assert.strictEqual(r.valid, 1);
});

t('EH4 summarize 只把核心缺失算进 ok，可选缺失单列', () => {
  const r = E.summarize({
    deps: [
      { id: 'ffmpeg', required: true, ok: true },
      { id: 'libreoffice', required: true, ok: false },
      { id: '7zip', required: false, ok: false },
    ],
    pathEntries: [{ path: 'C:\\A', exists: true }],
  });
  assert.strictEqual(r.deps.required, 2);
  assert.strictEqual(r.deps.ready, 1);
  assert.strictEqual(r.deps.missing.length, 1);
  assert.strictEqual(r.optionalMissing.length, 1);
  assert.strictEqual(r.ok, false);
});

t('EH5 PATH 有问题也会让整体不 ok', () => {
  const r = E.summarize({
    deps: [{ id: 'ffmpeg', required: true, ok: true }],
    pathEntries: [{ path: 'C:\\A', exists: false }],
  });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.path.missing.length, 1);
});

t('EH6 空输入不抛', () => {
  const r = E.summarize(null);
  assert.strictEqual(r.deps.required, 0);
  assert.strictEqual(r.ok, true);
});

t('EH7 APP.ENV_HEALTH 判断 PATH 目录前先剥掉条目的首尾引号', () => {
  const pathMod = require('path');
  const os = require('os');
  const register = require('../ipc/app-health');
  const CH = require('../lib/channels').CHANNELS;
  const handlers = {};
  register({
    handle: (ch, fn) => { handlers[ch] = fn; },
    app: { getVersion: () => '0.0.0', getPath: () => '' },
    bootMarks: () => [],
    os: { hostname: () => '', userInfo: () => ({ username: '' }) },
    screen: { getPrimaryDisplay: () => ({ workArea: {} }) },
  });
  const real = process.env.PATH;
  const tmp = os.tmpdir();
  const missing = pathMod.join(tmp, '__hehe_no_such_dir_r247__');
  const wasCase = Object.prototype.hasOwnProperty.call(process.env, 'Path') && !Object.prototype.hasOwnProperty.call(process.env, 'PATH');
  const key = wasCase ? 'Path' : 'PATH';
  try {
    process.env[key] = ['"' + tmp + '"', '"' + missing + '"', tmp].join(pathMod.delimiter);
    const r = handlers[CH.APP.ENV_HEALTH]();
    assert.strictEqual(r.entries.length, 3);
    assert.strictEqual(r.entries[0].exists, true, '带引号但存在的目录被误判为不存在');
    assert.strictEqual(r.entries[1].exists, false, '带引号且不存在的目录应判为不存在');
    assert.strictEqual(r.entries[2].exists, true);
  } finally {
    if (real === undefined) delete process.env[key]; else process.env[key] = real;
  }
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) process.exitCode = 1;