"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseArp = parseArp;
exports.subnetOf = subnetOf;
exports.hostsToScan = hostsToScan;
exports.mergeDevices = mergeDevices;
exports.ipNum = ipNum;
exports.caveats = caveats;
exports.isPrivateIp = isPrivateIp;
exports.parseIpconfig = parseIpconfig;
exports.pickScanTarget = pickScanTarget;
function parseArp(stdout) {
    const text = String(stdout || '');
    const rows = [];
    const seen = new Set();
    for (const line of text.split(/\r?\n/)) {
        const t = line.trim();
        if (!t)
            continue;
        const m = /(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})\s+([0-9a-fA-F]{2}(?:-[0-9a-fA-F]{2}){5}|[0-9a-fA-F]{2}(?::[0-9a-fA-F]{2}){5})\s*(.*)$/.exec(t);
        if (!m)
            continue;
        const octets = m[1].split('.');
        if (!octets.every((o) => { const nv = Number(o); return nv >= 0 && nv <= 255 && String(nv) === o; }))
            continue;
        const ip = m[1];
        const mac = m[2].replace(/:/g, '-').toLowerCase();
        const type = (m[3] || '').trim();
        if (mac === 'ff-ff-ff-ff-ff-ff')
            continue;
        if (mac === '00-00-00-00-00-00')
            continue;
        const firstOctet = Number(ip.split('.')[0]);
        if (firstOctet >= 224 && firstOctet <= 239)
            continue;
        if (seen.has(ip))
            continue;
        seen.add(ip);
        rows.push({ ip, mac, type });
    }
    return rows;
}
function subnetOf(ip) {
    const parts = String(ip || '').trim().split('.');
    if (parts.length !== 4)
        return null;
    if (!parts.every((x) => /^\d{1,3}$/.test(x)))
        return null;
    const nums = parts.map((x) => Number(x));
    if (nums.some((n) => !Number.isFinite(n) || n < 0 || n > 255))
        return null;
    const [a, b, c] = nums;
    return {
        network: a + '.' + b + '.' + c + '.0',
        first: a + '.' + b + '.' + c + '.1',
        last: a + '.' + b + '.' + c + '.254',
        broadcast: a + '.' + b + '.' + c + '.255',
    };
}
function hostsToScan(ip) {
    const sub = subnetOf(ip);
    if (!sub)
        return [];
    const out = [];
    const parts = sub.network.split('.').map(Number);
    for (let i = 1; i <= 254; i++) {
        out.push(parts[0] + '.' + parts[1] + '.' + parts[2] + '.' + i);
    }
    return out;
}
function isNetworkBoundary(ip) { return /\.255$/.test(ip) || /\.0$/.test(ip); }
function addArpDevices(byIp, arp, names, selfIp) {
    for (const a of arp) {
        if (isNetworkBoundary(a.ip))
            continue;
        byIp.set(a.ip, {
            ip: a.ip, mac: a.mac, type: a.type,
            source: 'arp', name: names[a.ip] || null,
            isSelf: a.ip === selfIp,
        });
    }
}
function addPingDevices(byIp, pinged, names, selfIp) {
    for (const ip of pinged) {
        const existing = byIp.get(ip);
        if (existing) {
            existing.source = 'arp+ping';
            continue;
        }
        if (isNetworkBoundary(ip))
            continue;
        byIp.set(ip, {
            ip, mac: null, type: '',
            source: 'ping', name: names[ip] || null,
            isSelf: ip === selfIp,
        });
    }
}
function ensureSelfDevice(byIp, selfIp, names) {
    if (!selfIp || isNetworkBoundary(selfIp))
        return;
    const existing = byIp.get(selfIp);
    if (existing) {
        existing.isSelf = true;
        return;
    }
    byIp.set(selfIp, {
        ip: selfIp, mac: null, type: '',
        source: 'self', name: names[selfIp] || null,
        isSelf: true,
    });
}
function mergeDevices(p) {
    const x = p || {};
    const arp = x.arp || [];
    const pinged = new Set(x.pinged || []);
    const names = x.names || {};
    const selfIp = String(x.selfIp || '');
    const byIp = new Map();
    addArpDevices(byIp, arp, names, selfIp);
    addPingDevices(byIp, pinged, names, selfIp);
    ensureSelfDevice(byIp, selfIp, names);
    const list = [...byIp.values()].sort((a, b) => {
        if (a.isSelf !== b.isSelf)
            return a.isSelf ? -1 : 1;
        return ipNum(a.ip) - ipNum(b.ip);
    });
    return list;
}
function ipNum(ip) {
    const parts = String(ip || '').split('.').map((x) => Number(x) || 0);
    if (parts.length !== 4)
        return 0;
    return ((parts[0] * 256 + parts[1]) * 256 + parts[2]) * 256 + parts[3];
}
function caveats(stats) {
    const s = stats || {};
    const out = [];
    out.push('结果可能不全：本工具用的是 TCP 80 端口探测（Node 没有原生 ICMP），' +
        '只对开着 80 端口的设备有效 —— 手机、打印机、以及防火墙后面的机器大多不回应，' +
        '它们只能靠 ARP 缓存被发现 —— 所以刚从休眠回来的设备可能不在列表里。');
    if ((s.arpOnly || 0) > 0) {
        out.push('有 ' + s.arpOnly + ' 台设备只在 ARP 表里出现（TCP 80 没回应），这是正常现象，不代表它离线。');
    }
    if ((s.pingOnly || 0) > 0) {
        out.push('有 ' + s.pingOnly + ' 台设备回应了 TCP 80 探测但 ARP 表里没有 MAC —— 可能刚加入网络，稍后再扫一次会更全。');
    }
    out.push('只扫描本机所在的 /24 网段（即 xxx.xxx.xxx.1–254）。扫描更大的网段既慢，也容易被网络管理员当成扫描攻击。');
    return out;
}
function isPrivateIp(ip) {
    const parts = String(ip || '').trim().split('.');
    if (parts.length !== 4 || !parts.every((x) => /^\d{1,3}$/.test(x)))
        return false;
    const nums = parts.map(Number);
    if (nums.some((n) => !Number.isFinite(n) || n < 0 || n > 255))
        return false;
    const [a, b] = nums;
    if (a === 10)
        return true;
    if (a === 172 && b >= 16 && b <= 31)
        return true;
    if (a === 192 && b === 168)
        return true;
    return false;
}
function parseIpconfig(stdout) {
    const text = String(stdout || '');
    const out = [];
    const seen = new Set();
    let adapter = '';
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line)
            continue;
        if (/适配器|adapter/i.test(line) && /:$/.test(line) && !/IPv4/.test(line)) {
            adapter = line.replace(/:$/, '').replace(/(适配器|adapter)/i, '').trim() || line;
            continue;
        }
        const m = /IPv4\s*(?:地址|Address)[^:]*:\s*([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+)/i.exec(line);
        if (!m)
            continue;
        const ip = m[1];
        if (seen.has(ip))
            continue;
        seen.add(ip);
        out.push({ ip, adapter, isPrivate: isPrivateIp(ip) });
    }
    return out;
}
function pickScanTarget(list) {
    const all = Array.isArray(list) ? list : [];
    const priv = all.filter((x) => x && isPrivateIp(x.ip));
    if (!priv.length)
        return null;
    return { ip: priv[0].ip, adapter: priv[0].adapter || '' };
}
