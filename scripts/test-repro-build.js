'use strict';
/* 可复现构建清单与验证脚本的行为测试（不触发真实构建，避免拖慢单测）。 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { t, done, readText } = require('./lib/harness');
const { buildManifest, diffManifests, manifestEquals } = require('./lib/repro-manifest');

t('RB1 清单与文件写入顺序、修改时间无关，且不含绝对路径', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.txt'), 'alpha');
    fs.writeFileSync(path.join(dir, 'b.txt'), 'beta');
    const m1 = buildManifest(dir, ['b.txt', 'a.txt']);
    fs.utimesSync(path.join(dir, 'a.txt'), new Date(2000, 0, 1), new Date(2000, 0, 1));
    const m2 = buildManifest(dir, ['a.txt', 'b.txt', 'a.txt']);
    assert.strictEqual(m1.aggregate, m2.aggregate);
    assert.deepStrictEqual(m1.files.map((e) => e.path), ['a.txt', 'b.txt']);
    const text = JSON.stringify(m1);
    assert.ok(!text.includes(dir), '清单不应包含绝对路径');
    assert.ok(m1.files.every((e) => /^[0-9a-f]{64}$/.test(e.sha256) && e.bytes > 0));
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 }); } catch (e) {}
  }
});

t('RB2 任一字节目录变化都会反映在清单与 diff 中', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.txt'), 'alpha');
    fs.writeFileSync(path.join(dir, 'b.txt'), 'beta');
    const a = buildManifest(dir, ['a.txt', 'b.txt']);
    fs.writeFileSync(path.join(dir, 'b.txt'), 'beta!');
    const b = buildManifest(dir, ['a.txt', 'b.txt']);
    assert.notStrictEqual(a.aggregate, b.aggregate);
    assert.strictEqual(manifestEquals(a, b), false);
    const d = diffManifests(a, b);
    assert.strictEqual(d.length, 1);
    assert.ok(d[0].includes('b.txt'));
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 }); } catch (e) {}
  }
});

t('RB3 缺失文件与路径越界均显式报错', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.txt'), 'alpha');
    assert.throws(() => buildManifest(dir, ['nope.txt']));
    assert.throws(() => buildManifest(dir, ['../escape.txt']), /越界/);
    const a = buildManifest(dir, ['a.txt']);
    const empty = { files: [], aggregate: '' };
    assert.strictEqual(manifestEquals(a, empty), false);
    assert.ok(diffManifests(a, empty)[0].includes('缺失'));
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 }); } catch (e) {}
  }
});

t('RB4 验证脚本已接入 CI 且固定 SBOM 时间戳', () => {
  const ci = readText('.github/workflows/ci.yml');
  /* 锁的是：可复现构建验证步骤被从 CI 流水线移除（只写脚本不接入等于没做）。 */
  assert.ok(ci.includes('node scripts/verify-reproducible.js'));
  const { SBOM_EPOCH } = require('./verify-reproducible');
  assert.strictEqual(SBOM_EPOCH, '1700000000');
});

done();