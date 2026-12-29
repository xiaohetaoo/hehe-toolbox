export interface AddrParts {
  host: string;
  port: string;
}

export interface NetConnection {
  proto: string;
  localHost: string;
  localPort: string;
  remoteHost: string;
  remotePort: string;
  state: string;
  pid: number;
}

export function splitAddr(s: unknown): AddrParts {
  const v = String(s || '').trim();
  if (!v) return { host: '', port: '' };
  if (v.startsWith('[')) {
    const close = v.lastIndexOf(']');
    if (close > 0) {
      const host = v.slice(1, close);
      const rest = v.slice(close + 1);
      return { host, port: rest.startsWith(':') ? rest.slice(1) : '' };
    }
  }
  const i = v.lastIndexOf(':');
  if (i < 0) return { host: v, port: '' };
  return { host: v.slice(0, i), port: v.slice(i + 1) };
}

export function parseNetstat(text: unknown): NetConnection[] {
  const out: NetConnection[] = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    const m = /^(TCP|TCPv6|UDP|UDPv6)\s+(.*)$/i.exec(t);
    if (!m) continue;
    const proto = m[1].toUpperCase();
    const cols = m[2].trim().split(/\s+/);
    if (cols.length < 3) continue;
    const local = splitAddr(cols[0]);
    const remote = splitAddr(cols[1]);
    let state = '';
    let pid = '';
    if (proto === 'UDP' || proto === 'UDPV6') {
      pid = cols[2];
    } else {
      state = cols[2] || '';
      pid = cols[3] || '';
    }
    if (!/^\d+$/.test(String(pid))) continue;
    const n = Number(pid);
    if (!Number.isSafeInteger(n) || n < 0) continue;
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

export function connectionsOf(conns: unknown, pid: unknown): { listening: NetConnection[]; outgoing: NetConnection[]; total: number } {
  const list = Array.isArray(conns) ? conns as NetConnection[] : [];
  const mine = list.filter((c) => c && c.pid === Number(pid));
  const seen = new Set<string>();
  const listening: NetConnection[] = [];
  const outgoing: NetConnection[] = [];
  for (const c of mine) {
    const key = c.proto + '|' + c.localHost + '|' + c.localPort + '|' + (c.state === 'LISTENING' ? 'L' : c.remoteHost + ':' + c.remotePort);
    if (seen.has(key)) continue;
    seen.add(key);
    (c.state === 'LISTENING' ? listening : outgoing).push(c);
  }
  const byPort = (a: NetConnection, b: NetConnection): number => (Number(a.localPort) || 0) - (Number(b.localPort) || 0);
  listening.sort(byPort);
  outgoing.sort(byPort);
  return { listening, outgoing, total: listening.length + outgoing.length };
}