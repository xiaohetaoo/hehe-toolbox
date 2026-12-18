'use strict';
/* IP/CIDR 子网计算与 Cron 表达式解析回归。 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const Subnet = require('../lib/subnet-calc');
const Cron = require('../lib/cron-expr');

t('IPv4 CIDR 计算网络/广播/可用地址数', () => {
  const r = Subnet.calculate('192.168.1.10/24');
  assert.strictEqual(r.cidr, '192.168.1.0/24');
  assert.strictEqual(r.broadcast, '192.168.1.255');
  assert.strictEqual(r.netmask, '255.255.255.0');
  assert.strictEqual(r.wildcard, '0.0.0.255');
  assert.strictEqual(r.first, '192.168.1.1');
  assert.strictEqual(r.rangeEnd, '192.168.1.254');
  assert.strictEqual(r.total, '256');
  assert.strictEqual(r.usable, '254');
});
t('IPv4 点分掩码与 /31 /32 特殊值', () => {
  assert.strictEqual(Subnet.calculate('10.0.0.1/255.255.255.0').prefix, 24);
  assert.strictEqual(Subnet.calculate('10.0.0.1/31').usable, '2');
  assert.strictEqual(Subnet.calculate('10.0.0.1/32').usable, '1');
  assert.throws(() => Subnet.calculate('10.0.0.1/255.0.255.0'), /连续/);
});
t('IPv6 解析、压缩格式与子网计算', () => {
  assert.strictEqual(Subnet.formatIPv6(Subnet.parseIPv6('2001:0db8:0000:0000:0000:0000:0000:0001')), '2001:db8::1');
  assert.strictEqual(Subnet.parseIPv6('::1'), 1n);
  assert.strictEqual(Subnet.parseIPv6('::ffff:192.0.2.1'), 0xffffc0000201n);
  const r = Subnet.calculate('2001:db8::1/32');
  assert.strictEqual(r.cidr, '2001:db8::/32');
  assert.strictEqual(r.broadcast, null);
  assert.strictEqual(r.netmask, 'ffff:ffff::');
  assert.strictEqual(r.total, (1n << 96n).toString());
});
t('非法 IP/CIDR 报错', () => {
  assert.throws(() => Subnet.calculate('256.1.1.1/24'), /超出/);
  assert.throws(() => Subnet.calculate('1.2.3.4/33'), /范围/);
  assert.throws(() => Subnet.calculate('1:::2'), /三个冒号|IPv6/);
  assert.throws(() => Subnet.calculate(''), /请输入/);
});

t('Cron 解析通配、步长、列表与名称', () => {
  const p = Cron.parse('*/15 9-17 * JAN,MAR MON-FRI');
  assert.deepStrictEqual(p.fields.minute, [0, 15, 30, 45]);
  assert.deepStrictEqual(p.fields.hour, [9, 10, 11, 12, 13, 14, 15, 16, 17]);
  assert.deepStrictEqual(p.fields.month, [1, 3]);
  assert.deepStrictEqual(p.fields.dow, [1, 2, 3, 4, 5]);
});
t('Cron 宏与周日 7 归一为 0', () => {
  assert.strictEqual(Cron.parse('@daily').text, '0 0 * * *');
  assert.deepStrictEqual(Cron.parse('0 0 * * 7').fields.dow, [0]);
  assert.throws(() => Cron.parse('* * * *'), /5 段/);
  assert.throws(() => Cron.parse('60 * * * *'), /范围/);
});
t('Cron 计算接下来触发时间（固定起点）', () => {
  const from = new Date(2026, 0, 1, 10, 7, 30);
  const runs = Cron.nextRuns('*/15 * * * *', 3, from);
  assert.deepStrictEqual(runs.map((d) => d.getHours() + ':' + d.getMinutes()), ['10:15', '10:30', '10:45']);
  const daily = Cron.nextRuns('0 9 * * 1-5', 2, new Date(2026, 0, 2, 10, 0, 0));
  assert.strictEqual(daily[0].getDate(), 5);
  assert.strictEqual(daily[0].getHours(), 9);
});
t('Cron 日与周同时受限按或匹配', () => {
  const p = Cron.parse('0 0 15 * 1');
  const runs = Cron.nextRuns(p, 4, new Date(2026, 0, 1, 0, 0, 0));
  const days = runs.map((d) => (d.getMonth() + 1) + '-' + d.getDate());
  assert.ok(days.includes('1-5'), '应包含周一 1 月 5 日：' + days.join(','));
  assert.ok(days.includes('1-12'), '应包含周一 1 月 12 日：' + days.join(','));
  assert.ok(days.includes('1-15'), '应包含 15 日：' + days.join(','));
});
done();