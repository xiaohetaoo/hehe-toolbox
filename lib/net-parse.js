'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["NetParse"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.splitAddr = splitAddr;
  exports.parseNetstat = parseNetstat;
  exports.connectionsOf = connectionsOf;
  function splitAddr(s) {
      const v = String(s || '').trim();
      if (!v)
          return { host: '', port: '' };
      if (v.startsWith('[')) {
          const close = v.lastIndexOf(']');
          if (close > 0) {
              const host = v.slice(1, close);
              const rest = v.slice(close + 1);
              return { host, port: rest.startsWith(':') ? rest.slice(1) : '' };
          }
      }
      const i = v.lastIndexOf(':');
      if (i < 0)
          return { host: v, port: '' };
      return { host: v.slice(0, i), port: v.slice(i + 1) };
  }
  function parseNetstat(text) {
      const out = [];
      for (const line of String(text || '').split(/\r?\n/)) {
          const t = line.trim();
          if (!t)
              continue;
          const m = /^(TCP|TCPv6|UDP|UDPv6)\s+(.*)$/i.exec(t);
          if (!m)
              continue;
          const proto = m[1].toUpperCase();
          const cols = m[2].trim().split(/\s+/);
          if (cols.length < 3)
              continue;
          const local = splitAddr(cols[0]);
          const remote = splitAddr(cols[1]);
          let state = '';
          let pid = '';
          if (proto === 'UDP' || proto === 'UDPV6') {
              pid = cols[2];
          }
          else {
              state = cols[2] || '';
              pid = cols[3] || '';
          }
          if (!/^\d+$/.test(String(pid)))
              continue;
          const n = Number(pid);
          if (!Number.isSafeInteger(n) || n < 0)
              continue;
          out.push({
              proto: proto.replace(/V6$/i, ''),
              localHost: local.host,
              localPort: local.port,
              remoteHost: remote.host,
              remotePort: remote.port,
              state,
              pid: n,
          });
      }
      return out;
  }
  function connectionsOf(conns, pid) {
      const list = Array.isArray(conns) ? conns : [];
      const mine = list.filter((c) => c && c.pid === Number(pid));
      const seen = new Set();
      const listening = [];
      const outgoing = [];
      for (const c of mine) {
          const key = c.proto + '|' + c.localHost + '|' + c.localPort + '|' + (c.state === 'LISTENING' ? 'L' : c.remoteHost + ':' + c.remotePort);
          if (seen.has(key))
              continue;
          seen.add(key);
          (c.state === 'LISTENING' ? listening : outgoing).push(c);
      }
      const byPort = (a, b) => (Number(a.localPort) || 0) - (Number(b.localPort) || 0);
      listening.sort(byPort);
      outgoing.sort(byPort);
      return { listening, outgoing, total: listening.length + outgoing.length };
  }

  return exports;
});
