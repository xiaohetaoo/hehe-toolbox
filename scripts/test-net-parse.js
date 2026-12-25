'use strict';
/* lib/net-parse.js 的行为测试。
 * 用本机真实的 netstat 输出 + 构造的边界做双重验证。 */
const assert = require('assert');
const { execFileSync } = require('child_process');
const N = require('../lib/net-parse');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

/* ---- 1. 地址拆分 ---- */
t('N1 IPv4 地址拆分', () => {
  assert.deepStrictEqual(N.splitAddr('0.0.0.0:135'), { host: '0.0.0.0', port: '135' });
  assert.deepStrictEqual(N.splitAddr('127.0.0.1:8080'), { host: '127.0.0.1', port: '8080' });
});

t('N2 IPv6 地址拆分（含方括号与百分号作用域）', () => {
  assert.deepStrictEqual(N.splitAddr('[::]:443'), { host: '::', port: '443' });
  assert.deepStrictEqual(N.splitAddr('[fe80::1%12]:8080'), { host: 'fe80::1%12', port: '8080' });
});

t('N3 通配地址与纯地址', () => {
  assert.deepStrictEqual(N.splitAddr('*:*'), { host: '*', port: '*' });
  assert.deepStrictEqual(N.splitAddr(''), { host: '', port: '' });
  assert.deepStrictEqual(N.splitAddr('1.2.3.4'), { host: '1.2.3.4', port: '' });
});

/* ---- 2. 真实 netstat 输出 ---- */
t('N4 能解析本机真实 netstat 输出（至少拿到一条 TCP 连接）', () => {
  let text = '';
  try { text = execFileSync('netstat', ['-ano'], { encoding: 'utf8', timeout: 20000 }); }
  catch (e) { text = ''; }
  if (!text) { console.log('      （跳过：本机 netstat 不可用）'); return; }
  const conns = N.parseNetstat(text);
  assert.ok(conns.length > 0, '一条都没解析出来');
  /* 每条都必须字段完整 */
  for (const c of conns.slice(0, 50)) {
    assert.ok(c.proto === 'TCP' || c.proto === 'UDP', '协议异常：' + c.proto);
    assert.ok(typeof c.pid === 'number' && c.pid >= 0, 'pid 异常：' + c.pid);
    assert.ok(typeof c.localPort === 'string', 'localPort 不是字符串');
  }
  console.log('      （真实解析出 ' + conns.length + ' 条连接）');
});

t('N5 中英文表头与空行都被跳过', () => {
  const text = [
    '',
    '活动连接',
    '',
    '  协议  本地地址          外部地址        状态           PID',
    '  TCP    0.0.0.0:135     0.0.0.0:0       LISTENING       1812',
    '',
    'Active Connections',
    '  Proto  Local Address   Foreign Address  State    PID',
    '  TCP    127.0.0.1:5000  127.0.0.1:1234  ESTABLISHED  999',
  ].join('\r\n');
  const conns = N.parseNetstat(text);
  assert.strictEqual(conns.length, 2, '应只解析出 2 条数据行，实际 ' + conns.length);
  assert.strictEqual(conns[0].pid, 1812);
  assert.strictEqual(conns[0].state, 'LISTENING');
  assert.strictEqual(conns[1].state, 'ESTABLISHED');
});

t('N6 UDP 行（没有状态列）也能正确取到 pid', () => {
  const text = '  UDP    0.0.0.0:5353    *:*    9999';
  const conns = N.parseNetstat(text);
  assert.strictEqual(conns.length, 1);
  assert.strictEqual(conns[0].proto, 'UDP');
  assert.strictEqual(conns[0].pid, 9999);
  assert.strictEqual(conns[0].state, '');
});

t('N7 IPv6 协议名归一（TCPv6 → TCP）', () => {
  const conns = N.parseNetstat('  TCPv6  [::]:443  [::]:0  LISTENING  42');
  assert.strictEqual(conns[0].proto, 'TCP');
});

t('N8 畸形行不抛也不产生垃圾', () => {
  const bad = ['garbage', 'TCP', 'TCP only-two', 'TCP a b', '', null, undefined];
  for (const b of bad) {
    assert.doesNotThrow(() => N.parseNetstat(b), '输入 ' + JSON.stringify(b) + ' 抛了');
  }
  assert.deepStrictEqual(N.parseNetstat('garbage').length, 0);
});

/* ---- 3. 按 pid 筛选 ---- */
t('N9 connectionsOf 只返回该 pid 的连接，监听排前面', () => {
  const conns = [
    { proto: 'TCP', localHost: '0.0.0.0', localPort: '8080', remoteHost: '0.0.0.0', remotePort: '0', state: 'LISTENING', pid: 100 },
    { proto: 'TCP', localHost: '127.0.0.1', localPort: '5000', remoteHost: '1.2.3.4', remotePort: '443', state: 'ESTABLISHED', pid: 100 },
    { proto: 'TCP', localHost: '0.0.0.0', localPort: '135', remoteHost: '0.0.0.0', remotePort: '0', state: 'LISTENING', pid: 999 },
  ];
  const r = N.connectionsOf(conns, 100);
  assert.strictEqual(r.total, 2, '总数错了：' + r.total);
  assert.strictEqual(r.listening.length, 1);
  assert.strictEqual(r.listening[0].localPort, '8080');
  assert.strictEqual(r.outgoing.length, 1);
});

t('N10 同一端口的重复出站连接只保留一条（避免一屏冗余）', () => {
  const conns = [
    { proto: 'TCP', localHost: '127.0.0.1', localPort: '5100', remoteHost: '1.1.1.1', remotePort: '443', state: 'ESTABLISHED', pid: 7 },
    { proto: 'TCP', localHost: '127.0.0.1', localPort: '5100', remoteHost: '1.1.1.1', remotePort: '443', state: 'ESTABLISHED', pid: 7 },
    { proto: 'TCP', localHost: '127.0.0.1', localPort: '5100', remoteHost: '1.1.1.1', remotePort: '443', state: 'ESTABLISHED', pid: 7 },
  ];
  const r = N.connectionsOf(conns, 7);
  assert.strictEqual(r.outgoing.length, 1, '重复连接没去重：' + r.outgoing.length);
});

t('N11 监听按端口号升序（用户找端口更顺）', () => {
  const conns = [
    { proto: 'TCP', localHost: '0.0.0.0', localPort: '9000', remoteHost: '', remotePort: '', state: 'LISTENING', pid: 1 },
    { proto: 'TCP', localHost: '0.0.0.0', localPort: '80', remoteHost: '', remotePort: '', state: 'LISTENING', pid: 1 },
    { proto: 'TCP', localHost: '0.0.0.0', localPort: '443', remoteHost: '', remotePort: '', state: 'LISTENING', pid: 1 },
  ];
  const r = N.connectionsOf(conns, 1);
  assert.deepStrictEqual(r.listening.map((x) => x.localPort), ['80', '443', '9000']);
});

t('N12 不存在的 pid 返回空结果而不是抛', () => {
  const r = N.connectionsOf([{ pid: 1 }], 99999);
  assert.strictEqual(r.total, 0);
  assert.deepStrictEqual(r.listening, []);
  assert.deepStrictEqual(r.outgoing, []);
});

assert.deepStrictEqual(N.splitAddr('[::]'), { host: '::', port: '' });
const badConns = N.connectionsOf(null, 1);
assert.strictEqual(badConns.total, 0);
assert.deepStrictEqual(badConns.listening, []);
console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
