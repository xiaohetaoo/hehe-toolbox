'use strict';
/* 高危 IPC 统一参数校验的行为测试（lib/ipc-schemas.js）。 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const { SCHEMAS, validateArgs } = require('../lib/ipc-schemas');

const ok = (ch, args) => assert.deepStrictEqual(validateArgs(ch, args), { ok: true }, ch + ' 应通过');
const bad = (ch, args, re) => {
  const r = validateArgs(ch, args);
  assert.strictEqual(r.ok, false, ch + ' 应被拒绝');
  assert.strictEqual(r.code, 'BAD_ARGS');
  if (re) assert.ok(re.test(r.error), ch + ' 错误信息不符：' + r.error);
};

t('DIPC-1 所有已登记通道都有 schema 且合法参数放行', () => {
  const valid = {
    'fs:delete': ['C:\\tmp\\a.txt', true],
    'fs:delete-empty': [['C:\\tmp\\a', 'C:\\tmp\\b']],
    'fs:rename': ['C:\\tmp\\a', 'C:\\tmp\\b', false],
    'clip:remove-images': [['C:\\tmp\\a.png']],
    'fs:clean-junk': [['C:\\tmp\\a'], true],
    'sys:recycle-empty': [],
    'proc:kill': [4321],
    'file:unlock': [{ paths: ['C:\\tmp\\a'], pids: [4321] }],
    'svc:action': ['Spooler', 'stop'],
    'hosts:write': ['127.0.0.1 localhost\n'],
    'hosts:restore': ['C:\\backup\\hosts.bak'],
    'autostart:delete': [{ key: 'HKCU\\Run', name: 'x' }, false],
    'autostart:enable': [{ key: 'HKCU\\Run', name: 'x' }],
    'ctxmenu:classic': [true, false],
    'ctxmenu:toggle': [{ keyPath: 'HKEY_CLASSES_ROOT\\*\\shell\\x' }, false],
    'link:remove': [['C:\\tmp\\link'], { dryRun: true }],
    'dir:move': [{ src: 'C:\\a', dst: 'D:\\a' }],
    'acl:repair': [{ target: 'C:\\tmp\\a', recursive: false }],
    'sys:restore-delete': ['oldest'],
    'sys:power': ['shutdown'],
  };
  assert.deepStrictEqual(Object.keys(SCHEMAS).sort(), Object.keys(valid).sort());
  for (const [ch, args] of Object.entries(valid)) ok(ch, args);
});

t('DIPC-2 错类型、空值、超长与非法枚举一律拒绝', () => {
  bad('fs:delete', [123], /字符串/);
  bad('fs:delete', ['   '], /不能为空/);
  bad('fs:delete', ['C:\\a', 'yes'], /布尔/);
  bad('fs:delete-empty', ['C:\\a'], /数组/);
  bad('fs:delete-empty', [['C:\\a', 1]], /字符串/);
  bad('fs:rename', ['C:\\a'], /字符串/);
  bad('clip:remove-images', [[null]], /字符串/);
  bad('fs:clean-junk', [['C:\\a'], 1], /布尔/);
  bad('sys:recycle-empty', ['x'], /不接受参数/);
  bad('proc:kill', ['12a'], /正整数/);
  bad('proc:kill', [0], /正整数/);
  bad('file:unlock', [{ paths: ['C:\\a'] }], /数组/);
  bad('file:unlock', [{ paths: ['C:\\a'], pids: [-1] }], /正整数/);
  bad('svc:action', ['Spooler', 'restart'], /不支持/);
  bad('svc:action', ['a\nb', 'stop'], /换行/);
  bad('hosts:write', [{}], /字符串/);
  bad('hosts:restore', [''], /不能为空/);
  bad('autostart:delete', [{ name: 'x' }], /key/);
  bad('ctxmenu:classic', ['true'], /布尔/);
  bad('ctxmenu:toggle', [{}], /keyPath/);
  bad('link:remove', [[], { dryRun: 'x' }], /布尔/);
  bad('dir:move', [{ src: 'C:\\a' }], /dst/);
  bad('acl:repair', [{ target: 'C:\\a', recursive: 1 }], /布尔/);
  bad('sys:restore-delete', ['everything'], /all 或 oldest/);
  bad('sys:power', ['reboot'], /电源操作/);
  bad('hosts:write', ['x'.repeat(4 * 1024 * 1024 + 1)], /过长/);
});

t('DIPC-3 原型污染键与过深嵌套在进入 handler 前被拦截', () => {
  const protoPayload = JSON.parse('{"__proto__":{"polluted":true}}');
  bad('dir:move', [protoPayload], /非法键/);
  bad('file:unlock', [{ paths: ['C:\\a'], pids: [1], constructor: 1 }], /非法键/);
  let deep = {};
  let cur = deep;
  for (let i = 0; i < 10; i++) { cur.x = {}; cur = cur.x; }
  bad('acl:repair', [Object.assign({ target: 'C:\\a' }, deep)], /嵌套过深/);
  assert.strictEqual({}.polluted, undefined);
});

t('DIPC-4 未登记通道不拦截（保持其他 IPC 行为不变）', () => {
  ok('app:ping', [1, 'x', {}]);
});

t('DIPC-5 门禁通道清单与 schema 清单不得漂移，电源动作全覆盖', () => {
  const createGates = require('../main/danger-gates');
  const CH = require('../lib/channels').CHANNELS;
  const gates = createGates({
    handle: () => {}, CH, storeGet: () => null, storeSet: () => true, getUiLang: () => 'zh',
  });
  const gated = Object.keys(gates.CAP_GATED_CHANNELS).sort();
  const schemas = Object.keys(SCHEMAS).filter((x) => x !== 'sys:power').sort();
  assert.deepStrictEqual(schemas, gated,
    'CAP_GATED_CHANNELS 与 SCHEMAS 不一致：门禁缺 schema 的参数可直穿 handler，schema 多出的通道说明门禁漏挂');
  for (const a of gates.DANGEROUS_POWER_ACTIONS) ok('sys:power', [a]);
  for (const a of ['lock', 'sleep']) ok('sys:power', [a]);
});

done();