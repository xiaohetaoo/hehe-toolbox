'use strict';
/* R330：全通道 IPC 参数契约回归。
 * 锁住：214 个 handle 通道都有形状契约；通用守卫对未登记通道也生效；
 * 类型/元数/可选参数/原型污染键/嵌套深度按约定拦截；显式 schema 仍在其后生效。 */
const { validateArgs } = require('../lib/ipc-schemas');
const { ARG_SPECS, specByChannel } = require('../lib/ipc-arg-specs');
const { validateArgSpec } = require('../lib/ipc-arg-guard');
const { CHANNELS, flatten, PUSH_ONLY } = require('../lib/channels');

let pass = 0;
let fail = 0;
function ok(name, cond) {
  if (cond) { pass++; console.log('PASS  ' + name); }
  else { fail++; console.log('FAIL  ' + name); }
}
function rejects(channel, args) {
  return validateArgs(channel, args).ok === false;
}

const flat = flatten(CHANNELS);
const handledPaths = Object.keys(flat).filter((k) => !PUSH_ONLY.includes(k));
ok('A1 覆盖 215 个非推送通道', Object.keys(specByChannel).length === 215 && handledPaths.every((k) => ARG_SPECS[k] !== undefined));
ok('A2 ARG_SPECS 无重复通道（键数=215）', Object.keys(ARG_SPECS).length === 215);

ok('B1 合法调用放行', validateArgs('fs:read-text', ['C:/a.txt']).ok === true &&
  validateArgs('app:set-autostart', [true]).ok === true &&
  validateArgs('win:ruler-resize', [100, 200, 'nw']).ok === true);
ok('B2 类型不符被拒', rejects('fs:read-text', [123]) && rejects('app:set-autostart', ['yes']) &&
  rejects('fs:delete', [{}, false]) && rejects('dir:move', ['C:/a']));
ok('B3 参数个数过多被拒', rejects('app:get-info', ['x']) && rejects('fs:delete', ['C:/a', true, 1]));
ok('B4 缺少必需参数被拒', rejects('fs:delete', []) && validateArgSpec('fs:delete', [undefined]) !== null);
ok('B5 可选参数可省/可 null，尾部 undefined 忽略', validateArgs('fs:delete', ['C:/a']).ok === true &&
  validateArgSpec('fs:delete', ['C:/a', null]) === null &&
  validateArgs('fs:delete', ['C:/a', undefined]).ok === true &&
  validateArgs('fs:delete', ['C:/a', true, undefined]).ok === true);
ok('B6 数字必须有限', rejects('win:ruler-move', [NaN, 1]) && rejects('win:ruler-move', [1, Infinity]) &&
  validateArgSpec('no-such-channel', [NaN]) !== null && validateArgSpec('no-such-channel', [Infinity]) !== null &&
  validateArgSpec('win:ruler-move', [NaN, 1]) !== null);
ok('B7 真实调用形状：无参加载历史/读取 store、SUPER.INFO 接受偏好对象', validateArgs('app:update-history', []).ok === true &&
  validateArgs('store:get', []).ok === true && validateArgs('store:get', ['k', {}]).ok === true &&
  validateArgSpec('super:info', [['C:/a.txt'], { 'txt:open': 'notepad' }]) === null);

const protoObj = JSON.parse('{"__proto__":{"polluted":true},"a":1}');
ok('C1 原型污染键在未登记/已登记通道都被拒', rejects('no-such-channel', [protoObj]) && rejects('fs:write-text', ['a', protoObj]));
let deep = 1;
for (let i = 0; i < 12; i++) deep = { n: deep };
ok('C2 嵌套过深在未登记通道也被拒', rejects('no-such-channel', [deep]) && rejects('fs:write-text', ['a', deep]));
const hugeArr = new Array(200001).fill(0);
ok('C3 巨数组在未登记通道也被拒', rejects('no-such-channel', [hugeArr]));
const cyc = { a: 1 }; cyc.self = cyc;
ok('C4 循环引用对象不导致死循环且放行形状检查', validateArgSpec('no-such-channel', [cyc]) === null);
ok('C5 超过 32MB 的单个字符串在未登记通道也被拒', rejects('no-such-channel', ['x'.repeat(32 * 1024 * 1024 + 1)]));

ok('D1 显式 schema 仍在形状校验后生效', rejects('proc:kill', [0]) && rejects('svc:action', ['spooler', 'explode']) &&
  rejects('sys:power', ['explode']) && rejects('hosts:write', ['x'.repeat(4 * 1024 * 1024 + 1)]));
ok('D2 显式 schema 合法调用仍通过', validateArgs('proc:kill', [1234]).ok === true && validateArgs('proc:kill', ['4321']).ok === true &&
  validateArgs('svc:action', ['spooler', 'start']).ok === true && validateArgs('sys:power', ['lock']).ok === true);
ok('D3 数组/Buffer 等二进制参数可被通用守卫接受', validateArgSpec('text:detect-encoding', [Buffer.from('abc'), {}]) === null);
ok('D4 非数组 args 视为空列表，显式 null 必需参数被拒', validateArgSpec('fs:delete', null) !== null && validateArgSpec('fs:delete', [null]) !== null);
ok('D5 validateArgs 对非数组 args 同样归一为缺失必需参数', rejects('fs:delete', null) && rejects('fs:delete', undefined));

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);