'use strict';
/* store 版本迁移的纯函数测试：不碰用户数据、不启 Electron。 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const { migrateStore, CURRENT_SCHEMA_VERSION } = require('../lib/store-migrations');

t('SM1 旧文件没有 schemaVersion：补成当前版本，字段原样保留', () => {
  const raw = { favorites: ['a'], notes: [{ id: 'n1' }] };
  const r = migrateStore(raw);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.fromVersion, 0);
  assert.strictEqual(r.toVersion, CURRENT_SCHEMA_VERSION);
  assert.strictEqual(r.data.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.deepStrictEqual(r.data.favorites, ['a']);
  assert.deepStrictEqual(r.data.notes, [{ id: 'n1' }]);
  assert.strictEqual(raw.schemaVersion, undefined, '不能修改调用方传入的对象');
});

t('SM2 版本 0 → 当前版本，迁移标记可见', () => {
  const r = migrateStore({ schemaVersion: 0, settings: { lang: 'en' } });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.migrated, true);
  assert.strictEqual(r.data.schemaVersion, CURRENT_SCHEMA_VERSION);
});

t('SM3 已是当前版本：不重复迁移，未知字段保留', () => {
  const r = migrateStore({ schemaVersion: CURRENT_SCHEMA_VERSION, futureField: { x: 1 } });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.migrated, false);
  assert.deepStrictEqual(r.data.futureField, { x: 1 });
});

t('SM4 未来版本：只读打开，不能降级覆盖', () => {
  const raw = { schemaVersion: CURRENT_SCHEMA_VERSION + 5, newField: 42 };
  const r = migrateStore(raw);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.readOnly, true);
  assert.strictEqual(r.reason, 'future');
  assert.strictEqual(r.data, raw, '未来版本应原样交回，不能 clone 后写回旧版本号');
});

t('SM5 非法根对象/数组：明确失败，不猜', () => {
  for (const bad of [null, undefined, 42, 'x', []]) {
    const r = migrateStore(bad);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.reason, 'root');
  }
});

t('SM6 版本号写坏（字符串/负数/小数）：按旧文件迁移成合法版本', () => {
  for (const badVersion of ['2', -1, 1.5]) {
    const r = migrateStore({ schemaVersion: badVersion, favorites: ['x'] });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.data.schemaVersion, CURRENT_SCHEMA_VERSION);
    assert.deepStrictEqual(r.data.favorites, ['x']);
  }
});

done();
