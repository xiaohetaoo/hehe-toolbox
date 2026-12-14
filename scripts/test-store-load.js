'use strict';
/* store 读取/恢复的行为测试：只碰临时目录，不碰用户数据。 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { t, done } = require('./lib/harness');
const { loadWithRecovery, assertWritable } = require('../lib/store-load');

const DEFAULTS = { schemaVersion: 1, settings: {}, favorites: [], notes: [] };
let seq = 0;
function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-store-load-' + (++seq) + '-'));
  return { dir, file: path.join(dir, 'hehe-data.json') };
}
function cleanup(x) {
  try { fs.rmSync(x.dir, { recursive: true, force: true }); } catch (e) {}
}

t('SL1 首次运行（ENOENT）：返回默认结构，不标记损坏', () => {
  const x = tempFile();
  try {
    const r = loadWithRecovery(x.file, DEFAULTS);
    assert.strictEqual(r.loadFailed, false);
    assert.strictEqual(r.readOnly, false);
    assert.deepStrictEqual(r.data.favorites, []);
    assert.strictEqual(r.data.schemaVersion, 1);
  } finally { cleanup(x); }
});

t('SL2 正常文件：迁移缺失版本号，保留字段', () => {
  const x = tempFile();
  try {
    fs.writeFileSync(x.file, JSON.stringify({ favorites: ['a'], legacy: { keep: 1 } }), 'utf8');
    const r = loadWithRecovery(x.file, DEFAULTS);
    assert.strictEqual(r.loadFailed, false);
    assert.strictEqual(r.data.schemaVersion, 1);
    assert.deepStrictEqual(r.data.favorites, ['a']);
    assert.deepStrictEqual(r.data.legacy, { keep: 1 });
  } finally { cleanup(x); }
});

t('SL3 损坏 JSON：回退默认值、标记损坏、留下可恢复副本', () => {
  const x = tempFile();
  try {
    fs.writeFileSync(x.file, '{"favorites":["a"],"notes":', 'utf8');
    const r = loadWithRecovery(x.file, DEFAULTS);
    assert.strictEqual(r.loadFailed, true);
    assert.strictEqual(r.readOnly, false);
    assert.deepStrictEqual(r.data.favorites, []);
    assert.ok(r.corruptCopy && fs.existsSync(r.corruptCopy), '应留下损坏副本');
    assert.ok(fs.statSync(r.corruptCopy).size > 0, '副本不应为空');
  } finally { cleanup(x); }
});

t('SL4 未来版本：只读打开，保留原数据，不造损坏副本', () => {
  const x = tempFile();
  try {
    fs.writeFileSync(x.file, JSON.stringify({ schemaVersion: 99, favorites: ['a'], newField: 7 }), 'utf8');
    const r = loadWithRecovery(x.file, DEFAULTS);
    assert.strictEqual(r.loadFailed, true);
    assert.strictEqual(r.readOnly, true);
    assert.strictEqual(r.futureVersion, 99);
    assert.deepStrictEqual(r.data.favorites, ['a']);
    assert.strictEqual(r.data.newField, 7);
    assert.strictEqual(r.corruptCopy, null);
  } finally { cleanup(x); }
});

t('SL5 原型污染键在读取阶段就被丢弃', () => {
  const x = tempFile();
  try {
    fs.writeFileSync(x.file, '{"__proto__":{"polluted":true},"favorites":["a"]}', 'utf8');
    const r = loadWithRecovery(x.file, DEFAULTS);
    assert.strictEqual(r.data.polluted, undefined);
    assert.deepStrictEqual(r.data.favorites, ['a']);
  } finally { cleanup(x); }
});

t('SL6 只读态写入：损坏/未来版本都拒绝，正常态放行', () => {
  assert.doesNotThrow(() => assertWritable(false, 0));
  assert.throws(() => assertWritable(true, 0), /损坏|停止写入/);
  assert.throws(() => assertWritable(true, 99), /更高版本|只读/);
});

t('SL7 损坏副本只保留最近 3 份，避免反复损坏堆满用户目录', () => {
  const x = tempFile();
  try {
    /* 先铺 5 份旧副本，mtime 从旧到新；loadWithRecovery 再写第 6 份。 */
    for (let i = 0; i < 5; i++) {
      const p = x.file + '.corrupt-20260101-00000' + i + '.json';
      fs.writeFileSync(p, '{"old":' + i + '}', 'utf8');
      const when = Date.now() - (10 - i) * 1000;
      fs.utimesSync(p, new Date(when), new Date(when));
    }
    fs.writeFileSync(x.file, '{"broken":', 'utf8');
    const r = loadWithRecovery(x.file, DEFAULTS);
    assert.ok(r.corruptCopy && fs.existsSync(r.corruptCopy), '本次损坏副本必须保留');
    const left = fs.readdirSync(x.dir).filter((n) => n.startsWith('hehe-data.json.corrupt-'));
    assert.strictEqual(left.length, 3, '损坏副本应被裁剪到 3 份，实际 ' + left.length);
    assert.ok(fs.existsSync(r.corruptCopy), '最新一份不能在被裁掉的三份之外');
  } finally { cleanup(x); }
});

done();
