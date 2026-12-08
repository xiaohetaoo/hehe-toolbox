'use strict';
/* 解析 netstat / Get-NetTCPConnection 的输出。
 *
 * ============ 为什么单独抽成模块 ============
 * 「这个进程开了哪些端口」是进程详情里用户最想看的一条（比命令行更常看）。
 * 但解析 netstat 的输出边界情况很多：IPv6 地址带冒号、端口是 `*:*`、
 * 状态列长度不一、中英文 Windows 的表头不同。这些都能用纯函数定位，
 * 抽出来就能脱离 Electron 直接测。
 *
 * ============ 只做解析，不做采集 ============
 * 采集要在主进程跑命令，测试环境不一定允许；解析是纯文本处理，
 * 给它一段真实 netstat 输出就该得到确定的连接列表。
 */

(function (root, factory) {
  const API = factory();
  if (typeof module === 'object' && module.exports) module.exports = API;
  else {
    /** @type {any} */
    const g = root;
    g.NetParse = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  /** 把 "0.0.0.0:135" / "[::]:80" / "*:*" 拆成 {host, port} */
  function splitAddr(s) {
    const v = String(s || '').trim();
    if (!v) return { host: '', port: '' };
    /* IPv6 形如 [::]:443 或 [fe80::1%12]:8080 —— 用最后一个 ] 定位 */
    if (v.startsWith('[')) {
      const close = v.lastIndexOf(']');
      if (close > 0) {
        const host = v.slice(1, close);
        const rest = v.slice(close + 1);
        return { host: host, port: rest.startsWith(':') ? rest.slice(1) : '' };
      }
    }
    /* IPv4 / 通配：最后一个冒号之后是端口。没有冒号就是纯地址 */
    const i = v.lastIndexOf(':');
    if (i < 0) return { host: v, port: '' };
    return { host: v.slice(0, i), port: v.slice(i + 1) };
  }

  /**
   * 解析 `netstat -ano` 的输出。
   * @param {string} text 原始输出
   * @returns {Array<{proto,localHost,localPort,remoteHost,remotePort,state,pid}>}
   *   解析不出的行直接跳过 —— netstat 的表头/空行/活动连接说明都不是数据。
   */
  function parseNetstat(text) {
    const out = [];
    for (const line of String(text || '').split(/\r?\n/)) {
      const t = line.trim();
      if (!t) continue;
      /* 只认协议开头的数据行。中英文 Windows 都写 TCP/UDP（大写），
       * 表头行以 "Proto" 或 "协议" 开头，这里天然被过滤掉。 */
      const m = /^(TCP|TCPv6|UDP|UDPv6)\s+(.*)$/i.exec(t);
      if (!m) continue;
      const proto = m[1].toUpperCase();
      /* 剩余部分按空白切：TCP 有 5 列（含状态），UDP 只有 4 列 */
      const cols = m[2].trim().split(/\s+/);
      if (cols.length < 3) continue;
      const local = splitAddr(cols[0]);
      const remote = splitAddr(cols[1]);
      let state = '';
      let pid = '';
      if (proto === 'UDP' || proto === 'UDPV6') {
        /* UDP 无状态列：local remote pid */
        pid = cols[2];
      } else {
        /* TCP：local remote state pid */
        state = cols[2] || '';
        pid = cols[3] || '';
      }
      /* 【pid 必须是纯数字串】`Number('')` 是 0 且 `Number.isInteger(0)` 为真 ——
       * 一行被截断（少了 pid 列）时会产出一条 pid=0 的假连接，而 pid 0 在
       * Windows 上是「系统空闲进程」，它不可能有网络连接。用正则先挡掉空串，
       * 再转数字。 */
      if (!/^\d+$/.test(String(pid))) continue;
      const n = Number(pid);
      if (!Number.isSafeInteger(n) || n < 0) continue;
      out.push({
        proto: proto.replace(/V6$/i, ''),
        localHost: local.host,
        localPort: local.port,
        remoteHost: remote.host,
        remotePort: remote.port,
        state: state,
        pid: n,
      });
    }
    return out;
  }

  /**
   * 从连接列表里筛出某个进程的连接，并按"用户看得懂"的顺序排。
   * 监听（LISTENING）排前面 —— 那是这个进程提供的服务；
   * 出站连接排后面。同一端口的多条只保留一条（避免一次网页加载刷屏）。
   */
  function connectionsOf(conns, pid) {
    const mine = (Array.isArray(conns) ? conns : []).filter((c) => c && c.pid === Number(pid));
    const seen = new Set();
    const listening = [];
    const outgoing = [];
    for (const c of mine) {
      const key = c.proto + '|' + c.localHost + '|' + c.localPort + '|' + (c.state === 'LISTENING' ? 'L' : c.remoteHost + ':' + c.remotePort);
      if (seen.has(key)) continue;
      seen.add(key);
      (c.state === 'LISTENING' ? listening : outgoing).push(c);
    }
    const byPort = (a, b) => (Number(a.localPort) || 0) - (Number(b.localPort) || 0);
    listening.sort(byPort);
    outgoing.sort(byPort);
    return { listening, outgoing, total: listening.length + outgoing.length };
  }

  return { splitAddr, parseNetstat, connectionsOf };
});
