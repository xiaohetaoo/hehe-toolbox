'use strict';
/* 软件库分组表：与 lib/app-catalog.js 的双向对账。
 *
 * ============ 为什么这条必须有 ============
 * 软件库页只渲染 GROUPS 里登记过的 appId。往 app-catalog 新增一个软件、
 * 却忘了写进任何一组，它在软件库里就**彻底消失** —— 不报错、不空白，
 * 只是少一张卡片。这种「静默消失」只能在测试里对账，人眼看不到。
 * 反过来（分组里写了一个不存在的 appId）同样要红：那一格会渲染成空。
 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const G = require('../lib/app-groups');
const C = require('../lib/app-catalog');

t('AG1 分组覆盖全部软件，且没有多余条目', () => {
  const d = G.diff(C.all());
  assert.deepStrictEqual(d.missing, [], '这些软件没有分组（软件库里会消失）：' + d.missing.join(', '));
  assert.deepStrictEqual(d.unknown, [], '分组里引用了不存在的 appId：' + d.unknown.join(', '));
});

t('AG2 groupOf / get：已知能取到，未知返回 null', () => {
  assert.strictEqual(G.groupOf('potplayer'), 'video');
  assert.strictEqual(G.groupOf('360zip'), 'archive');
  assert.strictEqual(G.groupOf('不存在的软件'), null);
  const arch = G.get('archive');
  assert.ok(arch && arch.apps.indexOf('7zip') >= 0);
  assert.strictEqual(G.get('nope'), null);
});

t('AG3 同一软件不会出现在两个组里', () => {
  const seen = new Set();
  for (const id of G.allAppIds()) {
    assert.ok(!seen.has(id), '重复登记：' + id);
    seen.add(id);
  }
  assert.strictEqual(G.allAppIds().length, C.all().length);
});

t('AG4 每组都有中英名、图标与一句说明', () => {
  for (const g of G.GROUPS) {
    assert.ok(g.id && g.zh && g.en, '分组缺 id/中英名：' + g.id);
    assert.ok(g.icon, g.id + ' 缺图标');
    assert.ok(g.descZh && g.descEn, g.id + ' 缺中英说明');
    assert.ok(!/[\u4e00-\u9fff]/.test(g.en + g.descEn), g.id + ' 的英文里混了中文');
    assert.ok(g.apps.length > 0, g.id + ' 是空组');
  }
});

done();