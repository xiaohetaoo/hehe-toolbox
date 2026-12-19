'use strict';
const { t, done } = require('./lib/harness');
const assert = require('assert');
const Journal = require('../lib/op-journal');
const Startup = require('../lib/startup-advice');
const NetDiag = require('../lib/net-diagnose');
const StoreSchema = require('../lib/store-schema');

t('操作记录：新增置顶、上限裁剪、撤销标记与输入清洗', () => {
  let list = [];
  for (let i = 0; i < Journal.MAX + 5; i++) {
    list = Journal.push(list, {
      title: '操作' + i, kind: 'autostart', undoKind: 'autostart-enable',
      payload: { item: { name: 'a' + i } },
    }, 1000 + i);
  }
  assert.strictEqual(list.length, Journal.MAX, '超过上限没有裁剪');
  assert.strictEqual(list[0].title, '操作' + (Journal.MAX + 4), '最新记录没有置顶');
  const id = list[0].id;
  assert.ok(Journal.canUndo(list[0]), '合法可撤销记录被判为不可撤销');
  const after = Journal.markUndone(list, id, 9999);
  assert.strictEqual(after[0].undone, true, '未标记撤销');
  assert.ok(!Journal.canUndo(after[0]), '已撤销记录仍显示可撤销');
  assert.strictEqual(after[0].undoneAt, 9999);
  assert.deepStrictEqual(Journal.normalize([null, 1, {}, { id: 'x' }]), [], '脏记录未被过滤');
  assert.deepStrictEqual(Journal.normalize('nope'), []);
  assert.strictEqual(Journal.push([], { title: '' }).length, 0, '空标题不应写入');
  assert.ok(!Journal.canUndo({ undone: false, undoKind: 'bad', payload: {} }), '未知 undoKind 不应可撤销');
});

t('开机加速建议：分类、去重与统计', () => {
  assert.strictEqual(Startup.classify('Windows Defender Notify', ''), 'keep');
  assert.strictEqual(Startup.classify('WeChat Update Helper', ''), 'optional');
  assert.strictEqual(Startup.classify('驱动人生', 'C:\\Program Files\\DriverGenius\\drivergenius.exe'), 'optional');
  assert.strictEqual(Startup.classify('Realtek Audio', ''), 'keep');
  assert.strictEqual(Startup.classify('ZsxqTool', ''), 'review');
  const r = Startup.analyze({
    startupDirs: [{ label: '启动文件夹', items: [{ name: 'QQ', path: 'x' }] }],
    tasks: [{ name: 'AutoUpdateTask', path: '\\X' }, { name: 'ZsxqTool', path: '\\Y' }],
    services: [{ displayName: 'Realtek Audio Service', name: 'RtkAudio' }],
  }, [{ name: 'WeChat', cmd: 'wechat.exe --startup' }, { name: 'WeChat', cmd: 'wechat.exe' }]);
  assert.strictEqual(r.total, 5, '去重/计数不对: ' + JSON.stringify(r));
  assert.strictEqual(r.optional, 3, 'optional 计数不对');
  assert.strictEqual(r.keep, 1, 'keep 计数不对');
  assert.strictEqual(r.review, 1, 'review 计数不对');
  assert.strictEqual(r.items[0].level, 'optional', '排序应先展示可考虑关闭项');
});

t('网络体检：正常、缺网关/DNS、断网与无网卡', () => {
  const good = NetDiag.summarize({ adapters: [{ name: 'WLAN', ipv4: ['192.168.1.2'], gateway: ['192.168.1.1'], dns: ['223.5.5.5'] }] }, [{ open: true }]);
  assert.strictEqual(good.level, 'ok');
  assert.strictEqual(good.internet, true);
  assert.deepStrictEqual(good.issues, []);
  const dns = NetDiag.summarize({ adapters: [{ name: 'WLAN', ipv4: ['10.0.0.2'], gateway: ['10.0.0.1'], dns: [] }] }, [{ open: true }]);
  assert.ok(dns.issues.includes('NO_DNS'));
  assert.strictEqual(dns.level, 'warn');
  const offline = NetDiag.summarize({ adapters: [{ name: 'WLAN', ipv4: ['10.0.0.2'], gateway: [], dns: ['1.1.1.1'] }] }, [{ open: false }, { open: false }]);
  assert.ok(offline.issues.includes('NO_GATEWAY') && offline.issues.includes('NO_INTERNET'));
  assert.strictEqual(offline.level, 'bad');
  const none = NetDiag.summarize({ adapters: [] }, []);
  assert.deepStrictEqual(none.issues, ['NO_ADAPTER']);
  assert.strictEqual(none.internet, null);
});

t('store 白名单允许写 opHistory，defaults 形状为数组', () => {
  assert.ok(StoreSchema.isWritableKey('opHistory'));
  assert.ok(!StoreSchema.isWritableKey('opHistory.x'), 'opHistory 只应允许整体写');
  const defaults = require('../lib/store-defaults').makeDefaultStore(1);
  assert.ok(Array.isArray(defaults.opHistory), 'store 默认值缺少 opHistory 数组');
});

done();