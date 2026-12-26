'use strict';
/* 网络运维域行为测试：假 net.Socket / 假 fetch / 假命令覆盖网卡信息解析、DNS 刷新与公网 IP、
 * TCP 连通、局域网设备扫描（自检/目标选择/ARP 合并/反查/取消）、端口扫描、HTTP 探测（流式截断与超限）
 * 以及测速（下行采样/取消/硬超时、上行与错误响应）。 */
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { EventEmitter } = require('events');
const { createSuite, assert } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const CH = require('../lib/channels').CHANNELS;

const netState = { sockets: [], connects: [], destroyed: 0, handler: null, throwOnConnect: false };
class FakeSocket extends EventEmitter {
  constructor() {
    super();
    this.destroyed = false;
    this.timeoutSet = null;
    this.connectArgs = null;
    netState.sockets.push(this);
  }
  setTimeout(ms) { this.timeoutSet = ms; }
  connect(port, host) {
    this.connectArgs = [port, host];
    netState.connects.push({ port, host });
    if (netState.throwOnConnect) throw new Error('sync connect fail');
    if (netState.handler) netState.handler(this, port, host);
  }
  destroy() { this.destroyed = true; netState.destroyed++; }
}

const origNetworkInterfaces = os.networkInterfaces;
const origHostname = os.hostname;
const origFetch = global.fetch;
const origDateNow = Date.now;
let fetchQueue = [];
let fetchCalls = [];
global.fetch = async (url, opts) => {
  fetchCalls.push({ url, opts });
  if (!fetchQueue.length) throw new Error('unexpected fetch');
  const next = fetchQueue.shift();
  if (typeof next === 'function') return next(url, opts);
  if (next instanceof Error) throw next;
  return next;
};
function resetFetch() { fetchCalls = []; fetchQueue = []; }

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-net-lan-test-'));
const handlers = new Map();
const jobs = new Map();
const sent = [];
const cmdCalls = [];
const psCalls = [];
let seq = 0;
let latestCancelable = null;
let runCmdImpl = async (cmd, args, opts) => {
  cmdCalls.push({ cmd, args, opts });
  return { code: 0, stdout: '' };
};
let psImpl = async (script, timeout) => {
  psCalls.push({ script, timeout });
  return { stdout: '' };
};
require('../ipc/net-lan')({
  handle: (ch, fn) => { handlers.set(ch, fn); },
  runCmd: (cmd, args, opts) => runCmdImpl(cmd, args, opts),
  jobs,
  nextJobSeq: () => ++seq,
  setLatestCancelable: (fn) => { latestCancelable = fn; },
  send: (ch, payload) => { sent.push({ ch, payload }); },
  ps: (script, timeout) => psImpl(script, timeout),
});
const NET_SOCKET_CHANNELS = new Set([CH.NET.TCP_TEST, CH.LAN.SCAN, CH.NET.SCAN]);
const rawCall = (ch, ...args) => handlers.get(ch)({}, ...args);
async function call(ch, ...args) {
  if (!NET_SOCKET_CHANNELS.has(ch)) return rawCall(ch, ...args);
  const desc = Object.getOwnPropertyDescriptor(net, 'Socket');
  Object.defineProperty(net, 'Socket', { value: FakeSocket, configurable: true, writable: true });
  try {
    return await rawCall(ch, ...args);
  } finally {
    if (desc) Object.defineProperty(net, 'Socket', desc);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred, ms = 1500) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 2));
  }
  throw new Error('waitFor timeout');
}
const resetNet = () => {
  netState.sockets = [];
  netState.connects = [];
  netState.destroyed = 0;
  netState.handler = null;
  netState.throwOnConnect = false;
};
const resetAll = () => {
  resetNet();
  resetFetch();
  cmdCalls.length = 0;
  psCalls.length = 0;
  sent.length = 0;
  jobs.clear();
};
const IPCONFIG_ONE = [
  'Windows IP 配置',
  '',
  '以太网适配器 以太网:',
  '   描述. . . . . . . . . . . . . . . : Realtek PCIe GbE Family Controller',
  '   物理地址. . . . . . . . . . . . . : AA-BB-CC-DD-EE-FF',
  '   DHCP 已启用 . . . . . . . . . . . : 是',
  '   DHCP 服务器 . . . . . . . . . . . : 192.168.1.1',
  '   IPv4 地址 . . . . . . . . . . . . : 192.168.1.5(首选)',
  '   默认网关. . . . . . . . . . . . . : 192.168.1.1',
  '   DNS 服务器  . . . . . . . . . . . : 192.168.1.1',
  '   媒体状态  . . . . . . . . . . . . : 媒体已断开连接',
  '   无效行 没有冒号',
  '',
  '无线局域网适配器 WLAN:',
  '   媒体状态  . . . . . . . . . . . . : 媒体已断开连接',
].join('\r\n');
const LAN_IPCONFIG = [
  'Windows IP 配置',
  '',
  '以太网适配器 有线网卡A:',
  '   IPv4 地址 . . . . . . . . . . . . : 192.168.50.10(首选)',
  '',
  'VMware Network Adapter VMnet8:',
  '   IPv4 地址 . . . . . . . . . . . . : 192.168.236.1',
].join('\r\n');

t('NETL1 INTERFACES：网卡汇总、ipconfig 中文解析与命令失败降级', async () => {
  resetAll();
  os.networkInterfaces = () => ({
    以太网: [
      { family: 'IPv4', address: '192.168.1.5', mac: 'aa-bb-cc-dd-ee-ff', internal: false, cidr: '192.168.1.5/24' },
      { family: 'IPv6', address: 'fe80::1', mac: 'aa-bb-cc-dd-ee-ff', internal: false, cidr: 'fe80::1/64' },
    ],
    空适配器: null,
  });
  os.hostname = () => 'TEST-PC';
  runCmdImpl = async (cmd, args, opts) => {
    cmdCalls.push({ cmd, args, opts });
    return { code: 0, stdout: IPCONFIG_ONE };
  };
  const r = await call(CH.NET.INTERFACES);
  assert.strictEqual(cmdCalls[0].cmd, 'ipconfig');
  assert.deepStrictEqual(cmdCalls[0].args, ['/all']);
  assert.deepStrictEqual(cmdCalls[0].opts, { timeout: 15000, encoding: 'gbk' });
  assert.strictEqual(r.hostname, 'TEST-PC');
  assert.strictEqual(r.addrs.length, 2);
  assert.deepStrictEqual(r.addrs[0], {
    name: '以太网', family: 'IPv4', address: '192.168.1.5', mac: 'aa-bb-cc-dd-ee-ff', internal: false, cidr: '192.168.1.5/24',
  });
  assert.strictEqual(r.adapters.length, 1);
  const a = r.adapters[0];
  assert.ok(a.name.indexOf('以太网') >= 0);
  assert.strictEqual(a.desc, 'Realtek PCIe GbE Family Controller');
  assert.strictEqual(a.mac, 'AA-BB-CC-DD-EE-FF');
  assert.strictEqual(a.dhcpEnabled, '是');
  assert.strictEqual(a.dhcp, '192.168.1.1');
  assert.deepStrictEqual(a.ipv4, ['192.168.1.5']);
  assert.deepStrictEqual(a.gateway, ['192.168.1.1']);
  assert.deepStrictEqual(a.dns, ['192.168.1.1']);
  assert.strictEqual(a.status, '媒体已断开连接');

  runCmdImpl = async () => { throw new Error('ipconfig missing'); };
  const r2 = await call(CH.NET.INTERFACES);
  assert.deepStrictEqual(r2.adapters, []);
  assert.strictEqual(r2.addrs.length, 2);
  os.networkInterfaces = origNetworkInterfaces;
  os.hostname = origHostname;
});

t('NETL2 FLUSH_DNS 与 PUBLIC_IP：命令参数、fetch 超时信号与失败传播', async () => {
  resetAll();
  runCmdImpl = async (cmd, args, opts) => {
    cmdCalls.push({ cmd, args, opts });
    return { code: 0, stdout: '已成功刷新 DNS 解析缓存。' };
  };
  const ok = await call(CH.NET.FLUSH_DNS);
  assert.strictEqual(ok, true);
  assert.strictEqual(cmdCalls[0].cmd, 'ipconfig');
  assert.deepStrictEqual(cmdCalls[0].args, ['/flushdns']);
  assert.deepStrictEqual(cmdCalls[0].opts, { timeout: 10000 });

  fetchQueue = [{
    json: async () => ({ ip: '203.0.113.7' }),
  }];
  const r = await call(CH.NET.PUBLIC_IP);
  assert.deepStrictEqual(r, { ip: '203.0.113.7' });
  assert.strictEqual(fetchCalls.length, 1);
  assert.strictEqual(fetchCalls[0].url, 'https://api.ipify.org?format=json');
  assert.ok(fetchCalls[0].opts.signal instanceof AbortSignal);

  fetchQueue = [new Error('offline')];
  await assert.rejects(call(CH.NET.PUBLIC_IP), /offline/);
});

t('NETL3 TCP_TEST：主机/端口校验、超时夹取与 connect/timeout/error 单次结算', async () => {
  resetAll();
  for (const bad of ['', '   ', 123, null]) {
    await assert.rejects(call(CH.NET.TCP_TEST, bad, 80), /主机地址不能为空/);
  }
  for (const port of [0, 65536, -1, 1.5, 'abc', null]) {
    await assert.rejects(Promise.race([
      call(CH.NET.TCP_TEST, 'example.com', port),
      sleep(150).then(() => { throw new Error('端口校验超时：越界端口未被拒绝'); })
    ]), /端口必须是 1-65535 的整数/);
  }
  let mode = 'connect';
  netState.handler = (s) => {
    setImmediate(() => {
      if (mode === 'connect') { s.emit('connect'); s.emit('timeout'); s.emit('error', new Error('late')); }
      else if (mode === 'timeout') s.emit('timeout');
      else s.emit('error', new Error('refused'));
    });
  };
  mode = 'connect';
  const r1 = await call(CH.NET.TCP_TEST, 'example.com', 443, 1);
  assert.strictEqual(r1.open, true);
  assert.ok(typeof r1.ms === 'number' && r1.ms >= 0);
  assert.strictEqual(netState.sockets[0].timeoutSet, 50);
  assert.deepStrictEqual(netState.sockets[0].connectArgs, [443, 'example.com']);
  assert.strictEqual(netState.sockets[0].destroyed, true);
  assert.strictEqual(netState.destroyed, 1);

  mode = 'timeout';
  const r2 = await call(CH.NET.TCP_TEST, '10.0.0.1', 81, 999999);
  assert.strictEqual(r2.open, false);
  assert.strictEqual(netState.sockets[1].timeoutSet, 30000);

  mode = 'error';
  const r3 = await call(CH.NET.TCP_TEST, '10.0.0.2', 82, 'bad');
  assert.strictEqual(r3.open, false);
  assert.strictEqual(netState.sockets[2].timeoutSet, 4000);

  mode = 'error';
  const r4 = await call(CH.NET.TCP_TEST, '10.0.0.3', 83, 1234);
  assert.strictEqual(r4.open, false);
  assert.strictEqual(netState.sockets[3].timeoutSet, 1234);
});

t('NETL4 LAN.SCAN：本机网段选择、批量探测、ARP 合并、反查主机名与全量进度', async () => {
  resetAll();
  runCmdImpl = async (cmd, args, opts) => {
    cmdCalls.push({ cmd, args, opts });
    if (cmd === 'ipconfig') return { code: 0, stdout: LAN_IPCONFIG };
    if (cmd === 'arp') {
      return {
        code: 0,
        stdout: [
          '接口: 192.168.50.10 --- 0x8',
          '  Internet 地址         物理地址              类型',
          '  192.168.50.1           aa-bb-cc-dd-ee-01     动态',
          '  192.168.50.10          aa-bb-cc-dd-ee-10     动态',
          '  192.168.50.30          aa-bb-cc-dd-ee-30     动态',
        ].join('\r\n'),
      };
    }
    return { code: 0, stdout: '' };
  };
  psImpl = async (script) => {
    psCalls.push({ script });
    if (script.indexOf("'192.168.50.1'") >= 0) return { stdout: 'router.local\r\nother' };
    if (script.indexOf("'192.168.50.10'") >= 0) throw new Error('dns fail');
    return { stdout: '192.168.50.30\n' };
  };
  netState.handler = (s, port, host) => {
    const last = String(host).split('.').pop();
    const ok = port === 80 && (last === '1' || last === '10' || last === '20');
    setImmediate(() => {
      if (ok) s.emit('connect');
      else s.emit('error', new Error('refused'));
    });
  };
  const r = await call(CH.LAN.SCAN, { token: 'tok-lan' });
  assert.strictEqual(r.selfIp, '192.168.50.10');
  assert.strictEqual(r.subnet.network, '192.168.50.0');
  assert.strictEqual(r.scanned, 254);
  assert.strictEqual(r.adapter, '以太网 有线网卡A');
  assert.ok(Array.isArray(r.ifaces) && r.ifaces.length === 2);
  assert.strictEqual(r.devices.length, 4);
  const byIp = new Map(r.devices.map((d) => [d.ip, d]));
  assert.strictEqual(byIp.get('192.168.50.1').source, 'arp+ping');
  assert.strictEqual(byIp.get('192.168.50.1').name, 'router.local');
  assert.strictEqual(byIp.get('192.168.50.10').isSelf, true);
  assert.strictEqual(byIp.get('192.168.50.20').source, 'ping');
  assert.strictEqual(byIp.get('192.168.50.20').mac, null);
  assert.strictEqual(byIp.get('192.168.50.30').source, 'arp');
  assert.strictEqual(byIp.get('192.168.50.30').name, null);
  assert.deepStrictEqual(r.stats, { total: 4, arpOnly: 1, pingOnly: 1, pingedCount: 3 });
  assert.ok(r.caveats !== undefined);
  const prog = sent.filter((e) => e.ch === 'job:progress' && e.payload.kind === 'lan');
  assert.strictEqual(prog[0].payload.phase, 'scan');
  assert.strictEqual(prog[0].payload.done, 0);
  assert.ok(prog.some((e) => e.payload.phase === 'scan' && e.payload.done === 254));
  assert.ok(prog.some((e) => e.payload.phase === 'resolve' && e.payload.done === 3));
  assert.ok(prog.every((e) => e.payload.token === 'tok-lan'));
  assert.strictEqual(jobs.size, 0);
  assert.strictEqual(psCalls.length, 3);
  assert.ok(psCalls.some((c) => c.script.indexOf("Resolve-DnsName -Name '192.168.50.1'") >= 0));
});

t('NETL5 LAN.SCAN：目标选择、无私有网段/无 IPv4 报错、ARP 失败兜底、同步 connect 抛错与取消', async () => {
  resetAll();
  const failAll = (s) => setImmediate(() => s.emit('error', new Error('refused')));
  // 显式指定 IP 命中第二张网卡
  const TWO = [
    '以太网适配器 有线网卡A:',
    '   IPv4 地址 . . . . . . . . . . . . : 192.168.31.7',
    '无线局域网适配器 WLAN:',
    '   IPv4 地址 . . . . . . . . . . . . : 10.1.2.3',
  ].join('\r\n');
  runCmdImpl = async (cmd, args) => {
    if (cmd === 'ipconfig') return { code: 0, stdout: TWO };
    if (cmd === 'arp') throw new Error('arp down');
    return { code: 0, stdout: '' };
  };
  netState.handler = failAll;
  const r1 = await call(CH.LAN.SCAN, { ip: '10.1.2.3' });
  assert.strictEqual(r1.selfIp, '10.1.2.3');
  assert.ok(r1.adapter.indexOf('WLAN') >= 0);
  assert.strictEqual(r1.scanned, 254);
  assert.strictEqual(r1.devices.length, 1);
  assert.strictEqual(r1.devices[0].source, 'self');
  assert.strictEqual(jobs.size, 0);

  // 网卡名子串命中（目标在第二张网卡，不能靠第一张兜底）
  const r2 = await call(CH.LAN.SCAN, { iface: 'WLAN' });
  assert.strictEqual(r2.selfIp, '10.1.2.3');

  // 未匹配的目标回退到第一个私有地址
  const r3 = await call(CH.LAN.SCAN, { ip: '不存在的网卡' });
  assert.strictEqual(r3.selfIp, '192.168.31.7');

  // 只有公网 IP：明确拒绝
  runCmdImpl = async (cmd) => {
    if (cmd === 'ipconfig') {
      return { code: 0, stdout: '以太网适配器 外网:\n   IPv4 地址 . . . . . . . . . . . . : 8.8.8.8' };
    }
    return { code: 0, stdout: '' };
  };
  await assert.rejects(call(CH.LAN.SCAN, {}), /本机没有可扫描的私有网段.*8\.8\.8\.8/);

  // 读不到任何 IPv4（命令异常 / 空输出）
  runCmdImpl = async () => { throw new Error('no ipconfig'); };
  await assert.rejects(call(CH.LAN.SCAN, {}), /未能从 ipconfig 读到任何 IPv4 地址/);
  runCmdImpl = async () => ({ code: 0, stdout: 'nothing here' });
  await assert.rejects(call(CH.LAN.SCAN, {}), /未能从 ipconfig 读到任何 IPv4 地址/);

  // 同步 connect 抛错被吞掉并视为不在线；ARP 正常返回空
  runCmdImpl = async (cmd) => {
    if (cmd === 'ipconfig') return { code: 0, stdout: LAN_IPCONFIG };
    if (cmd === 'arp') return { code: 0, stdout: '' };
    return { code: 0, stdout: '' };
  };
  netState.throwOnConnect = true;
  const r4 = await call(CH.LAN.SCAN, {});
  assert.strictEqual(r4.devices.length, 1);
  assert.strictEqual(r4.stats.pingedCount, 0);
  assert.strictEqual(jobs.size, 0);

  // 扫描中取消：保留 job 期间可取消，结束后清理 job
  resetNet();
  netState.handler = (s) => setTimeout(() => s.emit('error', new Error('slow')), 40);
  sent.length = 0;
  const p = call(CH.LAN.SCAN, { token: 'cancel-tok' });
  await waitFor(() => sent.some((e) => e.ch === 'job:progress' && e.payload.kind === 'lan' && e.payload.phase === 'scan'));
  const ev = sent.find((e) => e.ch === 'job:progress' && e.payload.kind === 'lan' && e.payload.phase === 'scan');
  const id = ev.payload.id;
  assert.ok(jobs.has(id));
  jobs.get(id).cancel();
  await assert.rejects(p, /已取消/);
  assert.strictEqual(jobs.has(id), false);
  assert.ok(!sent.some((e) => e.ch === 'job:progress' && e.payload.kind === 'lan' && e.payload.done === 254));
  await sleep(50);
});

t('NETL6 NET.SCAN：主机/端口校验、去重排序、token 截断、100 进度、同步异常与取消', async () => {
  resetAll();
  await assert.rejects(call(CH.NET.SCAN, '   ', [80]), /主机地址不合法/);
  await assert.rejects(call(CH.NET.SCAN, 123, [80]), /主机地址不合法/);
  for (const ports of [undefined, '80', [], [0, 65536, 'x', 1.5]]) {
    await assert.rejects(Promise.race([
      call(CH.NET.SCAN, '127.0.0.1', ports),
      sleep(150).then(() => { throw new Error('端口列表校验超时：非法端口未被拒绝'); })
    ]), /端口列表不合法/);
  }

  const longToken = 'T'.repeat(100);
  netState.handler = (s, port) => {
    setImmediate(() => {
      if (port === 80 || port === 22) s.emit('connect');
      else s.emit('error', new Error('closed'));
    });
  };
  const r = await call(CH.NET.SCAN, '127.0.0.1', ['80', '80', 443, 22, 0, 65536, 70000, 'x', 1.5], { token: longToken, timeout: 1, concurrency: 2 });
  assert.deepStrictEqual(r, { open: [22, 80], scanned: 3 });
  assert.ok(netState.sockets.every((s) => s.timeoutSet === 50));
  const progress = sent.filter((e) => e.ch === 'job:progress' && e.payload.kind === 'ports');
  assert.strictEqual(progress[0].payload.done, 0);
  assert.strictEqual(progress[0].payload.total, 3);
  assert.strictEqual(progress[0].payload.token.length, 80);
  assert.strictEqual(progress[0].payload.token, longToken.slice(0, 80));
  assert.ok(progress[0].payload.id.indexOf('scanp') === 0);
  assert.strictEqual(jobs.size, 0);

  // 超过 100 端口时每 100 个推送一次进度；超时上下界夹取
  resetAll();
  netState.handler = (s) => setImmediate(() => s.emit('error', new Error('closed')));
  const many = Array.from({ length: 105 }, (_, i) => i + 1);
  const rMany = await call(CH.NET.SCAN, '10.0.0.9', many, { timeout: 999999, concurrency: 50 });
  assert.deepStrictEqual(rMany, { open: [], scanned: 105 });
  assert.ok(netState.sockets.every((s) => s.timeoutSet === 5000));
  const progMany = sent.filter((e) => e.ch === 'job:progress' && e.payload.kind === 'ports');
  assert.ok(progMany.some((e) => e.payload.done === 100 && e.payload.total === 105));
  assert.ok(progMany.every((e) => e.payload.token === ''));

  // connect 同步抛错：计为失败但不炸任务
  resetAll();
  netState.throwOnConnect = true;
  const rThrow = await call(CH.NET.SCAN, '10.0.0.8', [1, 2], { timeout: 50 });
  assert.deepStrictEqual(rThrow, { open: [], scanned: 2 });
  assert.strictEqual(jobs.size, 0);

  // 一开始就取消
  resetAll();
  netState.handler = (s) => setTimeout(() => s.emit('error', new Error('slow')), 30);
  const p = call(CH.NET.SCAN, '127.0.0.1', [80, 81, 82]);
  const id = sent.find((e) => e.ch === 'job:progress' && e.payload.kind === 'ports').payload.id;
  assert.ok(jobs.has(id));
  jobs.get(id).cancel();
  await assert.rejects(p, /已取消/);
  assert.strictEqual(jobs.has(id), false);
  await sleep(40);
});

t('NETL7 NET.HTTP：URL/方法校验、GET/POST、流式/arrayBuffer 读取、512KB 截断与 64MB 上限', async () => {
  resetAll();
  await assert.rejects(call(CH.NET.HTTP, { url: 'file:///c:/a' }), /只支持 http\/https 地址/);
  await assert.rejects(call(CH.NET.HTTP, { url: 'not a url' }), /只支持 http\/https 地址/);
  await assert.rejects(call(CH.NET.HTTP, { url: 'https://example.com', method: 'TRACE' }), /不支持的请求方法：TRACE/);

  function makeRes(o) {
    return {
      ok: o.ok !== false, status: o.status === undefined ? 200 : o.status, statusText: o.statusText || 'OK',
      headers: { forEach(cb) { for (const [k, v] of Object.entries(o.headers || {})) cb(v, k); } },
      body: o.body === undefined ? null : o.body,
      arrayBuffer: o.arrayBuffer || (async () => Buffer.alloc(0)),
    };
  }
  fetchQueue = [makeRes({ headers: { 'content-type': 'text/plain', 'x-test': '1' } })];
  const r1 = await call(CH.NET.HTTP, { url: 'https://example.com/a', timeoutMs: 1 });
  assert.strictEqual(fetchCalls[0].url, 'https://example.com/a');
  assert.strictEqual(fetchCalls[0].opts.method, 'GET');
  assert.strictEqual(fetchCalls[0].opts.body, undefined);
  assert.deepStrictEqual(fetchCalls[0].opts.headers, {});
  assert.ok(fetchCalls[0].opts.signal instanceof AbortSignal);
  assert.strictEqual(r1.status, 200);
  assert.strictEqual(r1.statusText, 'OK');
  assert.deepStrictEqual(r1.headers, { 'content-type': 'text/plain', 'x-test': '1' });
  assert.strictEqual(r1.bytes, 0);
  assert.ok(typeof r1.ms === 'number');

  fetchQueue = [makeRes({ status: 201, statusText: 'Created' })];
  const rPost = await call(CH.NET.HTTP, { url: 'https://example.com/p', method: 'post', body: 'hello', headers: { 'X-A': 'b' }, timeoutMs: 999999 });
  assert.strictEqual(fetchCalls[1].opts.method, 'POST');
  assert.strictEqual(fetchCalls[1].opts.body, 'hello');
  assert.strictEqual(rPost.status, 201);
  fetchQueue = [makeRes({ body: null, arrayBuffer: async () => Buffer.from('plain-body') })];
  const rPlain = await call(CH.NET.HTTP, { url: 'http://example.com/plain' });
  assert.strictEqual(rPlain.body, 'plain-body');
  assert.strictEqual(rPlain.bytes, 10);

  function streamRes(chunks, onCancel) {
    return makeRes({
      body: {
        getReader() {
          let i = 0;
          return {
            async read() { return i < chunks.length ? { done: false, value: chunks[i++] } : { done: true }; },
            async cancel() { if (onCancel) onCancel(); },
          };
        },
      },
    });
  }
  fetchQueue = [streamRes([Buffer.from('hello '), Buffer.from('world')])];
  const rStream = await call(CH.NET.HTTP, { url: 'https://example.com/stream' });
  assert.strictEqual(rStream.body, 'hello world');
  assert.strictEqual(rStream.bytes, 11);

  // 超过 64MB：流式阶段中止并 cancel 读取器
  let capCanceled = 0;
  fetchQueue = [streamRes([{ length: 64 * 1024 * 1024 + 1 }], () => { capCanceled++; })];
  await assert.rejects(call(CH.NET.HTTP, { url: 'https://example.com/huge' }), /响应超过 64MB 上限，已中止读取/);
  assert.strictEqual(capCanceled, 1);

  // 超 512KB 截断，末尾落在多字节字符中间时清掉替换字符
  const big = Buffer.concat([Buffer.alloc(524287, 0x61), Buffer.from([0xe4, 0xe4, 0xb8, 0xad])]);
  fetchQueue = [streamRes([big])];
  const rBig = await call(CH.NET.HTTP, { url: 'https://example.com/big' });
  assert.strictEqual(rBig.bytes, big.length);
  assert.ok(rBig.body.indexOf('\uFFFD') < 0);
  assert.ok(rBig.body.endsWith('\n…[已截断，共 ' + big.length + ' 字节]'));
  assert.strictEqual(rBig.body.length, 524287 + ('\n…[已截断，共 ' + big.length + ' 字节]').length);

  // 未截断的正文里本来就有 U+FFFD 时保留
  fetchQueue = [streamRes([Buffer.from('a\uFFFD')])];
  const rSmall = await call(CH.NET.HTTP, { url: 'https://example.com/small' });
  assert.strictEqual(rSmall.body, 'a\uFFFD');
});

t('NETL8 NET.SPEEDTEST：下行采样/硬超时/取消、无数据流/错误响应与上行成功失败', async () => {
  resetAll();
  await assert.rejects(call(CH.NET.SPEEDTEST, { direction: 'down', url: 'ftp://x' }), /测速地址只支持 http\/https/);

  // 下行采样（假 Date.now 驱动 300ms 采样与 sec+5 提前断开）
  let fakeNow = 1000000;
  Date.now = () => fakeNow;
  let canceledDown = 0;
  let readCount = 0;
  fetchQueue = [{
    ok: true, status: 200,
    body: {
      getReader() {
        return {
          async read() {
            readCount++;
            if (readCount === 1) { fakeNow += 400; return { done: false, value: Buffer.alloc(5000, 1) }; }
            fakeNow += 7000;
            return { done: false, value: Buffer.alloc(1000, 2) };
          },
          async cancel() { canceledDown++; },
        };
      },
    },
  }];
  const rDown = await call(CH.NET.SPEEDTEST, { direction: 'down', seconds: 1 });
  assert.strictEqual(fetchCalls[0].url, 'https://speed.cloudflare.com/__down?bytes=104857600');
  assert.strictEqual(rDown.bytes, 6000);
  assert.strictEqual(rDown.samples.length, 2);
  assert.strictEqual(rDown.samples[0].t, 400);
  assert.ok(rDown.samples[0].mbps > 0);
  assert.strictEqual(rDown.samples[1].t, 7400);
  assert.ok(Math.abs(rDown.mbps - (6000 * 8 / 1e6 / 7.4)) < 1e-6);
  assert.ok(Math.abs(rDown.elapsed - 7.4) < 0.01);
  assert.strictEqual(canceledDown, 1);
  const streamEv = sent.filter((e) => e.ch === 'job:stream');
  assert.strictEqual(streamEv.length, 2);
  const streamData = JSON.parse(streamEv[1].payload.data);
  assert.strictEqual(streamData.bytes, 6000);
  assert.strictEqual(streamData.samples.length, 2);
  assert.strictEqual(jobs.size, 0);
  assert.ok(typeof latestCancelable === 'function');
  Date.now = origDateNow;

  // 测速响应非 2xx / 204 无数据流
  fetchQueue = [{ ok: false, status: 500 }];
  await assert.rejects(call(CH.NET.SPEEDTEST, { direction: 'down', url: 'https://speed.test/x' }), /测速服务器响应 500/);
  assert.strictEqual(jobs.size, 0);
  fetchQueue = [{ ok: true, status: 204, body: null }];
  await assert.rejects(call(CH.NET.SPEEDTEST, { direction: 'down', url: 'https://speed.test/empty' }), /测速地址没有返回数据流（HTTP 204）/);
  assert.strictEqual(jobs.size, 0);

  // 用户取消：保持 AbortError 语义
  fetchQueue = [(_url, opts) => new Promise((_res, rej) => {
    opts.signal.addEventListener('abort', () => {
      const e = new Error('aborted'); e.name = 'AbortError'; rej(e);
    });
  })];
  const pCancel = call(CH.NET.SPEEDTEST, { direction: 'down', url: 'https://speed.test/cancel', seconds: 5 });
  await waitFor(() => jobs.size > 0);
  const cancelId = [...jobs.keys()][0];
  jobs.get(cancelId).cancel();
  await assert.rejects(pCancel, (e) => e.name === 'AbortError');
  assert.strictEqual(jobs.size, 0);

  // 硬超时：假 setTimeout 捕获并触发，转成可读文案
  const origSetTimeout = global.setTimeout;
  let captured = null;
  global.setTimeout = (fn, ms) => { captured = { fn, ms }; return { fake: true }; };
  try {
    fetchQueue = [(_url, opts) => new Promise((_res, rej) => {
      opts.signal.addEventListener('abort', () => {
        const e = new Error('aborted'); e.name = 'AbortError'; rej(e);
      });
    })];
    const pHard = call(CH.NET.SPEEDTEST, { direction: 'down', url: 'https://speed.test/hang', seconds: 1 });
    await Promise.resolve();
    assert.ok(captured);
    assert.strictEqual(captured.ms, 16000);
    captured.fn();
    await assert.rejects(pHard, /测速超时：服务器长时间无响应，或网络已中断/);
    assert.strictEqual(jobs.size, 0);
  } finally {
    global.setTimeout = origSetTimeout;
  }

  // 上行成功：POST 10MB、arrayBuffer 响应，返回秒数与速率
  let upNow = 5000000;
  Date.now = () => upNow;
  let upBody = null;
  fetchQueue = [async (url, opts) => {
    upBody = opts.body;
    upNow += 1000;
    return { ok: true, status: 200, body: null, arrayBuffer: async () => Buffer.from('ok') };
  }];
  const rUp = await call(CH.NET.SPEEDTEST, { direction: 'up', url: 'https://speed.test/up', seconds: 9999 });
  assert.strictEqual(fetchCalls[fetchCalls.length - 1].opts.method, 'POST');
  assert.strictEqual(upBody.length, 10 * 1024 * 1024);
  assert.strictEqual(rUp.bytes, 10 * 1024 * 1024);
  assert.deepStrictEqual(rUp.samples, []);
  assert.ok(Math.abs(rUp.elapsed - 1) < 0.01);
  assert.ok(Math.abs(rUp.mbps - (10 * 1024 * 1024 * 8 / 1e6)) < 0.01);
  assert.strictEqual(jobs.size, 0);
  Date.now = origDateNow;

  // 上行失败
  fetchQueue = [{ ok: false, status: 502 }];
  await assert.rejects(call(CH.NET.SPEEDTEST, { direction: 'up' }), /测速服务器响应 502/);
  assert.strictEqual(fetchCalls[fetchCalls.length - 1].url, 'https://speed.cloudflare.com/__up');
});

t('NETL9 收尾清理：恢复 net.Socket / fetch / os 桩与临时目录', async () => {
  resetAll();
  global.fetch = origFetch;
  os.networkInterfaces = origNetworkInterfaces;
  os.hostname = origHostname;
  Date.now = origDateNow;
  try { fs.rmSync(base, { recursive: true, force: true }); } catch (e) {}
  assert.strictEqual(fs.existsSync(base), false);
});

done();