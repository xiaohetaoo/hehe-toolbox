'use strict';
/* lib/store-shape.js 的测试：store 数据文件「语法正确但结构错」时的规整。
 *
 * ============ 锁什么 ============
 * 结构错的后果不是「显示不对」，而是**整块界面崩掉**：
 *   · favorites 被写成对象 → `favorites.push()` 抛 TypeError
 *   · notes 是 null → `notes.map()` 抛 TypeError
 *   · settings 是数组 → 后续 `settings.xxx = v` 挂在数组上，保存后仍读不到
 *   · settings.prefs 是数组 → Prefs 读到的全是 undefined（看起来「设置没保存」）
 * 这里逐条钉住「错的结构一定被换成默认类型」，并且「对的结构一个字都不动」。
 */
const { createSuite, assert } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const { sanitizeStoreShape } = require('../lib/store-shape');

const DEF = {
  settings: {}, favorites: [], recents: [], quicklaunch: [], commands: [],
  clipHistory: [], notes: [], autostartBackup: [],
};

t('SS1 结构正常时原样保留（不新增、不删除、不换引用内容）', () => {
  const input = {
    settings: { theme: 'dark', prefs: { recentLimit: 6 } },
    favorites: ['a', 'b'], recents: [{ id: 1 }], quicklaunch: [], commands: [],
    clipHistory: [], notes: [{ t: 'x' }], autostartBackup: [],
  };
  const { data, fixed } = sanitizeStoreShape(JSON.parse(JSON.stringify(input)), DEF);
  assert.deepStrictEqual(data, input);
  assert.deepStrictEqual(fixed, []);
});

t('SS2 favorites 是对象时换成数组并报告', () => {
  const { data, fixed } = sanitizeStoreShape({ favorites: { a: 1 } }, DEF);
  assert.ok(Array.isArray(data.favorites));
  assert.strictEqual(data.favorites.length, 0);
  assert.deepStrictEqual(fixed, ['favorites']);
});

t('SS3 notes 为 null 时换成数组', () => {
  const { data, fixed } = sanitizeStoreShape({ notes: null }, DEF);
  assert.ok(Array.isArray(data.notes));
  assert.deepStrictEqual(fixed, ['notes']);
});

t('SS4 settings 是数组/字符串时换成对象', () => {
  const a = sanitizeStoreShape({ settings: [1, 2] }, DEF);
  assert.ok(!Array.isArray(a.data.settings) && typeof a.data.settings === 'object');
  assert.deepStrictEqual(a.fixed, ['settings']);
  const b = sanitizeStoreShape({ settings: 'oops' }, DEF);
  assert.deepStrictEqual(b.data.settings, {});
  assert.deepStrictEqual(b.fixed, ['settings']);
});

t('SS5 settings.prefs 是数组时换成对象（否则设置页保存会整体覆盖偏好）', () => {
  const { data, fixed } = sanitizeStoreShape({ settings: { prefs: ['x'] } }, DEF);
  assert.deepStrictEqual(data.settings.prefs, {});
  assert.deepStrictEqual(fixed, ['settings.prefs']);
});

t('SS6 缺失的顶层键补默认类型，且不算异常', () => {
  const { data, fixed } = sanitizeStoreShape({ favorites: ['a'] }, DEF);
  assert.deepStrictEqual(data.favorites, ['a']);
  assert.deepStrictEqual(data.notes, []);
  assert.deepStrictEqual(data.settings, {});
  assert.deepStrictEqual(fixed, []);
});

t('SS7 默认结构里没有的未知键原样保留（旧版本字段不该被抹掉）', () => {
  const { data } = sanitizeStoreShape({ legacyThing: { keep: true } }, DEF);
  assert.deepStrictEqual(data.legacyThing, { keep: true });
});

t('SS8 根不是普通对象时返回 data:null，让调用方走「损坏」分支', () => {
  assert.strictEqual(sanitizeStoreShape([], DEF).data, null);
  assert.strictEqual(sanitizeStoreShape(null, DEF).data, null);
  assert.strictEqual(sanitizeStoreShape('x', DEF).data, null);
  assert.deepStrictEqual(sanitizeStoreShape([], DEF).fixed, ['<root>']);
});

t('SS9 只修顶层类型，数组元素与 settings 内部字段不动', () => {
  const good = { settings: { theme: 'light', prefs: { a: 1 } }, favorites: [{ id: 1, n: 'x' }] };
  const { data } = sanitizeStoreShape(JSON.parse(JSON.stringify(good)), DEF);
  assert.deepStrictEqual(data.favorites[0], { id: 1, n: 'x' });
  assert.strictEqual(data.settings.theme, 'light');
  assert.strictEqual(data.settings.prefs.a, 1);
});

t('SS10 标量默认值（schemaVersion）不被误改成对象', () => {
  const def = Object.assign({ schemaVersion: 1 }, DEF);
  const ok = sanitizeStoreShape({ schemaVersion: 2 }, def);
  assert.strictEqual(ok.data.schemaVersion, 2);
  assert.deepStrictEqual(ok.fixed, []);
  const bad = sanitizeStoreShape({ schemaVersion: '2' }, def);
  assert.strictEqual(bad.data.schemaVersion, 1);
  assert.deepStrictEqual(bad.fixed, ['schemaVersion']);
  const missing = sanitizeStoreShape({}, def);
  assert.strictEqual(missing.data.schemaVersion, 1);
  assert.deepStrictEqual(missing.fixed, []);
});

t('SS11 settings.superDropApps 内部脏值按偏好规则收敛', () => {
  const good = sanitizeStoreShape({
    settings: {
      superDropApps: {
        video: '__system__',
        image: { type: 'custom', path: 'D:\\Apps\\Honeyview.exe', name: 'Honeyview' },
      },
    },
  }, DEF);
  assert.strictEqual(good.data.settings.superDropApps.video, '__system__');
  assert.strictEqual(good.data.settings.superDropApps.image.path, 'D:\\Apps\\Honeyview.exe');
  assert.deepStrictEqual(good.fixed, []);

  const bad = sanitizeStoreShape({
    settings: {
      superDropApps: {
        video: { type: 'custom', path: 'relative\\x.exe', name: 'x' },
        bad: {},
      },
    },
  }, DEF);
  assert.deepStrictEqual(bad.data.settings.superDropApps, {});
  assert.deepStrictEqual(bad.fixed, ['settings.superDropApps']);
});

done();
