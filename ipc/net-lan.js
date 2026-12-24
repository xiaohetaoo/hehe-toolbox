'use strict';
/* 网络运维域：网卡信息 / 公网 IP / TCP 连通 / 局域网扫描 / 端口扫描 / HTTP 探测 / 测速。
 *
 * 【从 main.js 搬出来的原因】
 * main.js 一度 4600+ 行、114 个字面量通道，合并冲突面太大。
 * 这一批是**最内聚的一块**：全部与"本机网络"相关，依赖只有
 * handle / runCmd / jobs 三个外部能力，没有穿插别的域。
 *
 * 【拆分纪律】
 * · 整段照抄，只做机械替换（jobs 通过 deps 注入）
 * · handle 必须用注入的那个：CAP_GATED_CHANNELS 门禁只在 main.js 的包装层里，
 *   模块自己再定义一个 handle 会让这些通道绕过「高危功能」开关
 * · parseIpconfig 一并搬来（只有本域用）
 */
const os = require('os');
const lanScanLib = require('../lib/lan-scan');
const CH = require('../lib/channels').CHANNELS; // IPC 通道名唯一来源
module.exports = function register(ctx) {
    const { handle, runCmd, jobs, nextJobSeq, setLatestCancelable, send, ps, } = ctx;
    /* ================= IPC: network ================= */
    handle(CH.NET.INTERFACES, async () => {
        const ifaces = os.networkInterfaces();
        const out = [];
        for (const [name, addrs] of Object.entries(ifaces)) {
            for (const a of addrs || []) {
                out.push({ name, family: a.family, address: a.address, mac: a.mac, internal: a.internal, cidr: a.cidr });
            }
        }
        let ipall = '';
        try {
            ipall = (await runCmd('ipconfig', ['/all'], { timeout: 15000, encoding: 'gbk' })).stdout;
        }
        catch (err) { }
        const info = parseIpconfig(ipall);
        return { addrs: out, adapters: info, hostname: os.hostname() };
    });
    function isAdapterHeaderLine(line) {
        return /^[^\s].*:/.test(line) && !/^\s{2,}/.test(line)
            && /网卡|适配器|adapter/i.test(line) && line.includes(':');
    }
    function makeAdapterFromHeader(line) {
        const cur = { name: line.replace(/[:：].*$/, '').replace(/^\d+\.?/, '').trim(), status: '', ipv4: [], gateway: [], dns: [], dhcp: '', dhcpEnabled: '', mac: '', desc: '' };
        const m = line.match(/[:：]\s*(.*)$/);
        if (m && /已启用|已连接|connected/i.test(m[1]))
            cur.status = m[1].trim();
        return cur;
    }
    function applyAdapterField(cur, line) {
        const kv = line.match(/^\s*(.+?)\s*[.·]*\s*[:：]\s*(.*)$/);
        if (!kv)
            return;
        const k = kv[1], v = kv[2].trim();
        if (/描述|Description/i.test(k))
            cur.desc = v;
        else if (/物理地址|Physical Address/i.test(k))
            cur.mac = v;
        else if (/DHCP 已启用/.test(k))
            cur.dhcpEnabled = v;
        else if (/DHCP 服务器/.test(k))
            cur.dhcp = v;
        else if (/IPv4/.test(k))
            cur.ipv4.push(v.replace(/\(首选\)/, '').trim());
        else if (/默认网关|Default Gateway/i.test(k)) {
            if (v)
                cur.gateway.push(v);
        }
        else if (/DNS 服务器|DNS Servers/i.test(k)) {
            if (v)
                cur.dns.push(v);
        }
        else if (/媒体状态|Media State/i.test(k))
            cur.status = v;
    }
    function parseIpconfig(text) {
        // very tolerant parse of Chinese ipconfig /all
        const adapters = [];
        let cur = null;
        for (let line of text.split(/\r?\n/)) {
            line = line.replace(/\s+$/, '');
            if (!line.trim())
                continue;
            if (isAdapterHeaderLine(line)) {
                if (cur)
                    adapters.push(cur);
                cur = makeAdapterFromHeader(line);
                continue;
            }
            if (!cur)
                continue;
            applyAdapterField(cur, line);
        }
        if (cur)
            adapters.push(cur);
        return adapters.filter(a => a.ipv4.length || a.mac);
    }
    handle(CH.NET.FLUSH_DNS, async () => {
        await runCmd('ipconfig', ['/flushdns'], { timeout: 10000 });
        return true;
    });
    handle(CH.NET.PUBLIC_IP, async () => {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 6000);
        try {
            const r = await fetch('https://api.ipify.org?format=json', { signal: ctrl.signal });
            const j = await r.json();
            return { ip: j.ip };
        }
        finally {
            clearTimeout(t);
        }
    });
    handle(CH.NET.TCP_TEST, (e, host, port, timeoutMs = 4000) => {
        const net = require('net');
        if (typeof host !== 'string' || !host.trim())
            return Promise.reject(new Error('主机地址不能为空'));
        const p = Number(port);
        if (!Number.isInteger(p) || p <= 0 || p > 65535)
            return Promise.reject(new Error('端口必须是 1-65535 的整数'));
        const t = Number(timeoutMs);
        const timeout = Number.isFinite(t) ? Math.min(30000, Math.max(50, t)) : 4000;
        return new Promise((resolve) => {
            const start = Date.now();
            const sock = new net.Socket();
            let done = false;
            const finish = (open) => { if (done)
                return; done = true; sock.destroy(); resolve({ open, ms: Date.now() - start }); };
            sock.setTimeout(timeout);
            sock.once('connect', () => finish(true));
            sock.once('timeout', () => finish(false));
            sock.once('error', () => finish(false));
            sock.connect(p, host);
        });
    });
    /* ================= IPC: 局域网设备扫描 =================
     * 「网里有谁」—— 现有 net 模块只有「我这台机器」的视角（端口/连通/路由）。
     *
     * 【方法】ARP + ping 合并（原因见 lib/lan-scan.js 顶部注释）：
     *   1. 先并发 ping 一轮本机所在 /24 段，把 ARP 缓存催起来；
     *   2. 读 arp -a 拿到 IP + MAC（这是最可靠的来源）；
     *   3. 合并两者，ARP 为主、ping 补充。
     *
     * 【并发】复用 net:scan 的分批并发模型：254 个地址一次全发会打满句柄，
     * 按 20 个一批、每批等完成再下一批。
     */
    async function resolveLanSelf(o) {
        let ifaces = [];
        try {
            const r = await runCmd('ipconfig', ['/all'], { timeout: 15000, encoding: 'gbk' });
            /* 交给 lib 解析出**全部** IPv4 与网卡名，不再取第一个（见下方注释） */
            ifaces = lanScanLib.parseIpconfig(String(r.stdout || ''));
        }
        catch (err) {
            ifaces = [];
        }
        let selfIp = '';
        let adapterName = '';
        /* 【必须收集全部 IPv4 再挑，不能取第一个】
         * 装了 VMware / Hyper-V / VirtualBox / WSL 的机器上，虚拟网卡常排在前面，
         * 直接取第一个会去扫虚拟网段（结果「一台设备都没有」，用户以为工具坏了），
         * 本机在公网地址上还会去打别人的 /24。
         * 所以：解析全部候选 → 默认选第一个私有网段 → 没有私有网段就明确报错。 */
        const wanted = String(o.ip || o.iface || '').trim();
        if (wanted) {
            const hit = ifaces.find((x) => x.ip === wanted || (x.adapter && x.adapter.indexOf(wanted) !== -1));
            if (hit) {
                selfIp = hit.ip;
                adapterName = hit.adapter || '';
            }
        }
        if (!selfIp) {
            const pick = lanScanLib.pickScanTarget(ifaces);
            if (pick) {
                selfIp = pick.ip;
                adapterName = pick.adapter || '';
            }
        }
        if (!selfIp) {
            /* 没有私有网段：明确报错，不要退回去照扫一个公网 /24。 */
            const found = ifaces.map((x) => x.ip).filter(Boolean);
            throw new Error('本机没有可扫描的私有网段（10/8、172.16/12、192.168/16）。' +
                (found.length
                    ? '当前检测到的 IPv4：' + found.join('、') + '。请连回内网后重试。'
                    : '未能从 ipconfig 读到任何 IPv4 地址，请检查网络连接。'));
        }
        const sub = lanScanLib.subnetOf(selfIp);
        if (!sub)
            throw new Error('本机 IP 不属于常规 IPv4 地址：' + selfIp);
        return { selfIp, adapterName, ifaces, sub };
    }
    function pingOneHost(ip, net, timeout) {
        return new Promise((resolve) => {
            const s = new net.Socket();
            let finished = false;
            const fin = (ok) => {
                if (finished)
                    return;
                finished = true;
                try {
                    s.destroy();
                }
                catch (err) { }
                resolve(ok);
            };
            s.setTimeout(timeout);
            s.once('connect', () => fin(true));
            s.once('timeout', () => fin(false));
            s.once('error', () => fin(false));
            try {
                s.connect(80, ip);
            }
            catch (err) {
                fin(false);
            }
            /* 用 TCP 80 而不是 ICMP ping：Node 没有原生 ICMP，
             * 且很多设备不响应 ICMP 但开了 80/443。
             * 端口不通不代表设备不在线 —— 那一部分靠 ARP 兜底，
             * 而「催 ARP 缓存」这个目的也达到了（连过就会进 ARP 表）。 */
        });
    }
    async function pingLanHosts(hosts, cancelRef, net, id, token) {
        const pinged = [];
        const BATCH = 20;
        const TIMEOUT = 1200;
        let done = 0;
        for (let i = 0; i < hosts.length; i += BATCH) {
            if (cancelRef.canceled)
                break;
            const slice = hosts.slice(i, i + BATCH);
            const res = await Promise.all(slice.map((ip) => pingOneHost(ip, net, TIMEOUT)));
            for (let k = 0; k < res.length; k++)
                if (res[k])
                    pinged.push(slice[k]);
            done += slice.length;
            send('job:progress', { id, kind: 'lan', token, phase: 'scan', done, total: hosts.length, found: pinged.length });
        }
        return pinged;
    }
    async function readLanArpRows() {
        try {
            const r = await runCmd('arp', ['-a'], { timeout: 15000, encoding: 'gbk' });
            return lanScanLib.parseArp(String(r.stdout || ''));
        }
        catch (err) {
            return [];
        }
    }
    function orderArpForResolve(arpRows, pinged, selfIp) {
        const prefix = String(selfIp).split('.').slice(0, 3).join('.') + '.';
        const localArp = arpRows.filter((r) => String(r.ip || '').startsWith(prefix));
        const pool = localArp.length ? localArp : arpRows;
        const poolByIp = new Map(pool.map((r) => [String(r.ip || ''), r]));
        const ordered = [];
        const orderedSeen = new Set();
        for (const ip of pinged) {
            const row = poolByIp.get(ip);
            if (row && !orderedSeen.has(ip)) {
                ordered.push(row);
                orderedSeen.add(ip);
            }
        }
        for (const row of pool) {
            const ip = String(row.ip || '');
            if (!orderedSeen.has(ip)) {
                ordered.push(row);
                orderedSeen.add(ip);
            }
        }
        return ordered.slice(0, 30);
    }
    async function resolveLanNames(toResolve, pinged, cancelRef, net, id, token) {
        /** @type {Record<string,string>} 反查到的设备名，按 IP 索引 */
        const names = {};
        for (let k = 0; k < toResolve.length; k++) {
            if (cancelRef.canceled)
                break;
            const row = toResolve[k];
            /* row.ip 会拼进 PowerShell 单引号命令串；ARP 表理论上只含 IPv4，
             * 但解析层/异常输出不该成为命令注入的入口。非 IPv4 直接跳过反查。 */
            if (net.isIP(String(row.ip || '')) !== 4)
                continue;
            try {
                const r = await ps(`(Resolve-DnsName -Name '${row.ip}' -NameType A -ErrorAction SilentlyContinue).NameHost`, 6000);
                const n = String(r.stdout || '').trim().split(/\r?\n/)[0];
                if (n && !/^\d+\./.test(n))
                    names[row.ip] = n;
            }
            catch (err) { /* 反查失败很常见，忽略即可 */ }
            send('job:progress', { id, kind: 'lan', token, phase: 'resolve', done: k + 1, total: toResolve.length, found: pinged.length });
        }
        return names;
    }
    handle(CH.LAN.SCAN, async (e, opts = {}) => {
        const net = require('net');
        const o = opts || {};
        /* 渲染层每次扫描带一个 token，进度事件原样带回。 */
        const token = String(o.token || '');
        const target = await resolveLanSelf(o);
        const { selfIp, adapterName, ifaces, sub } = target;
        const hosts = lanScanLib.hostsToScan(selfIp);
        const id = 'lanscan' + (nextJobSeq());
        const cancelRef = { canceled: false };
        jobs.set(id, { cancel: () => { cancelRef.canceled = true; } });
        /* 与端口扫描同一处理：先发一条 0 进度，让渲染层立刻拿到 job id。
         * 原来第一条进度要等第一批 20 个 ping 完成（网络差时 >1 秒），这期间
         * 「停止」只能回「还没拿到任务号」；而 lanscan 是 kill 档，停不了就是
         * 多跑 10–30 秒。 */
        try {
            send('job:progress', { id, kind: 'lan', token, phase: 'scan', done: 0, total: hosts.length, found: 0 });
        }
        catch (err) { }
        /* ---- 1) 并发 ping ---- */
        let pinged;
        try {
            pinged = await pingLanHosts(hosts, cancelRef, net, id, token);
        }
        catch (err) {
            /* ping 阶段意外失败时立刻回收 job；正常路径要把 job 留到反查结束，
             * 否则用户看到「反查主机名」还在跑，点取消却没有任何反应。 */
            jobs.delete(id);
            throw err;
        }
        try {
            if (cancelRef.canceled)
                throw new Error('已取消');
            /* ---- 2) 读 ARP 表 ---- */
            const arpRows = await readLanArpRows();
            /* ---- 3) 反查主机名（只查前若干个，避免拖太久）---- */
            const toResolve = orderArpForResolve(arpRows, pinged, selfIp);
            const names = await resolveLanNames(toResolve, pinged, cancelRef, net, id, token);
            /* ---- 4) 合并 ---- */
            const devices = lanScanLib.mergeDevices({ arp: arpRows, pinged, selfIp, names });
            const arpOnly = devices.filter((d) => d.source === 'arp').length;
            const pingOnly = devices.filter((d) => d.source === 'ping').length;
            return {
                selfIp, subnet: sub, scanned: hosts.length,
                /* adapter：本机实际用的网卡名（多网卡时用户要知道扫的是哪张）
                 * ifaces：全部候选地址，界面据此给一个网卡切换下拉 ——
                 * 默认判断可能仍有偏差（比如虚拟网卡也报了私有段），让用户能自己改。 */
                adapter: adapterName || null,
                ifaces,
                devices,
                stats: { total: devices.length, arpOnly, pingOnly, pingedCount: pinged.length },
                caveats: lanScanLib.caveats({ arpOnly, pingOnly }),
            };
        }
        finally {
            /* 反查阶段最长 30×6 秒，必须让「取消」在整段扫描里都有效。 */
            jobs.delete(id);
        }
    });
    /* 只允许 http/https：主进程 fetch 不该被指向 file:、data: 或本机私有协议。
     * 私有网段是否放行由产品决定（内网设备页需要），这里只守协议边界。 */
    function isHttpUrl(u) {
        try {
            const p = new URL(String(u));
            return p.protocol === 'http:' || p.protocol === 'https:';
        }
        catch (e) {
            return false;
        }
    }
    /* HTTP 探测只用于查看响应，不用于下载大文件。没有上限时，一个
     * 公开 URL（或误填的安装包地址）可以让主进程把整个响应读进内存，
     * 几 GB 的文件足以把唯一的主进程拖死。这里在流式读取阶段就截断。 */
    const HTTP_MAX_BYTES = 64 * 1024 * 1024;
    async function readHttpCapped(response, maxBytes) {
        if (response.body && typeof response.body.getReader === 'function') {
            const reader = response.body.getReader();
            const chunks = [];
            let total = 0;
            try {
                while (true) {
                    const { done, value } = await reader.read();
                    if (done)
                        break;
                    total += value.length;
                    if (total > maxBytes)
                        throw new Error('响应超过 ' + (maxBytes / 1048576) + 'MB 上限，已中止读取');
                    chunks.push(Buffer.from(value));
                }
            }
            catch (err) {
                await reader.cancel().catch(() => { });
                throw err;
            }
            return Buffer.concat(chunks, total);
        }
        const buf = Buffer.from(await response.arrayBuffer());
        if (buf.length > maxBytes)
            throw new Error('响应超过 ' + (maxBytes / 1048576) + 'MB 上限，已中止读取');
        return buf;
    }
    handle(CH.NET.SCAN, async (e, host, ports, opts = {}) => {
        const net = require('net');
        opts = opts || {};
        if (typeof host !== 'string' || !host.trim())
            throw new Error('主机地址不合法');
        /* ports 非数组时旧实现 ports.length 为 undefined → Array.from({length:NaN})
         * 得到空数组，静默返回 scanned: undefined。坏输入必须报错，不能假装扫过。 */
        const list = Array.isArray(ports)
            ? [...new Set(ports.map(Number).filter((p) => Number.isInteger(p) && p > 0 && p < 65536))]
            : [];
        if (!list.length)
            throw new Error('端口列表不合法（应为 1-65535 的数字数组）');
        const concurrency = Math.min(1000, Math.max(1, Number(opts.concurrency) || 300));
        const timeout = Math.min(5000, Math.max(50, Number(opts.timeout) || 500));
        const id = 'scanp' + (nextJobSeq());
        /* 【token 原样回传】渲染层可能在多个窗口同时扫描。job:progress 是广播，
         * 只凭 kind:'ports' 无法分清这条进度属于哪个窗口 —— 另一个窗口的进度会
         * 覆盖本页状态、并把 curJobId 换成别人的任务号（停止按钮随即失效）。
         * 渲染层传一个自己生成的 token，这里原样带回，由它过滤。 */
        const token = typeof opts.token === 'string' ? opts.token.slice(0, 80) : '';
        const cancelRef = { canceled: false };
        jobs.set(id, { cancel: () => { cancelRef.canceled = true; } });
        /* 【立刻报一次 0 进度】进度原来每 100 个端口才发一次；少于 100 个端口时
         * 一条都不发，渲染层拿不到任务号，「停止」只能回「还没拿到任务号」。
         * 先发 id，停止按钮从第一毫秒起就是有效的。 */
        try {
            send('job:progress', { id, kind: 'ports', done: 0, total: list.length, open: 0, token });
        }
        catch (err) { }
        const open = [];
        let idx = 0, done = 0;
        async function worker() {
            while (!cancelRef.canceled) {
                const i = idx++;
                if (i >= list.length)
                    return;
                const port = list[i];
                await new Promise((res) => {
                    const s = new net.Socket();
                    const fin = () => { s.destroy(); res(); };
                    s.setTimeout(timeout);
                    s.once('connect', () => { open.push(port); fin(); });
                    s.once('timeout', fin);
                    s.once('error', fin);
                    try {
                        s.connect(port, host);
                    }
                    catch (err) {
                        fin();
                    }
                });
                done++;
                if (done % 100 === 0)
                    send('job:progress', { id, kind: 'ports', done, total: list.length, open: open.length, token });
            }
        }
        try {
            await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, worker));
        }
        finally {
            jobs.delete(id);
        }
        if (cancelRef.canceled)
            throw new Error('已取消');
        return { open: open.sort((a, b) => a - b), scanned: list.length };
    });
    handle(CH.NET.HTTP, async (e, opts) => {
        opts = opts || {};
        const { method = 'GET', url, headers = {}, body, timeoutMs = 30000 } = opts;
        if (!isHttpUrl(url))
            throw new Error('只支持 http/https 地址');
        const verb = String(method).toUpperCase();
        if (!['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'PATCH'].includes(verb))
            throw new Error('不支持的请求方法：' + verb);
        const timeout = Math.min(120000, Math.max(1000, Number(timeoutMs) || 30000));
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeout);
        const start = Date.now();
        try {
            const r = await fetch(url, { method: verb, headers, body: verb === 'GET' || verb === 'HEAD' ? undefined : body, signal: ctrl.signal });
            const buf = await readHttpCapped(r, HTTP_MAX_BYTES);
            /* 截断点落在多字节字符中间时，toString 会在末尾留一个 U+FFFD ——
             * 用户看到「正文最后有个乱码方块」，会以为工具把内容弄坏了。
             * 只对**被截断的那一段**去掉尾部替换字符（完整响应不动，里面本来就是 FFFD 的要保留）。 */
            const CAP = 1024 * 512;
            let text;
            if (buf.length > CAP) {
                text = buf.toString('utf8', 0, CAP).replace(/\uFFFD+$/, '') + '\n…[已截断，共 ' + buf.length + ' 字节]';
            }
            else {
                text = buf.toString('utf8');
            }
            /* Headers 在旧版 lib.dom 类型里没有 entries()；用 forEach 累加，
             * 运行时行为完全一致，且不受类型定义版本影响。 */
            return { status: r.status, statusText: r.statusText,
                headers: (function () { const h = {}; r.headers.forEach((val, key) => { h[key] = val; }); return h; })(), body: text, bytes: buf.length, ms: Date.now() - start };
        }
        finally {
            clearTimeout(timer);
        }
    });
    async function measureSpeedDown(r, id, started, sec) {
        const reader = r.body.getReader();
        let bytes = 0, samples = [];
        let lastT = Date.now(), lastB = 0;
        while (true) {
            const { done, value } = await reader.read();
            if (done)
                break;
            bytes += value.length;
            const now = Date.now();
            if (now - lastT > 300) {
                const inst = (bytes - lastB) / ((now - lastT) / 1000) * 8 / 1e6;
                samples.push({ t: now - started, mbps: inst });
                send('job:stream', { id, data: JSON.stringify({ bytes, elapsed: now - started, samples: samples.slice(-40) }) });
                lastT = now;
                lastB = bytes;
                if ((now - started) / 1000 > sec + 5)
                    break;
            }
        }
        /* 采满时间窗后主动断开：只 break 不 cancel 会让测速服务器的
         * 响应流继续在后台下载，job 已结束但网卡还在跑。 */
        await reader.cancel().catch(() => { });
        const elapsed = (Date.now() - started) / 1000;
        return { mbps: bytes * 8 / 1e6 / elapsed, bytes, elapsed, samples };
    }
    function normalizeSpeedUrl(url) {
        if (url && !isHttpUrl(url))
            throw new Error('测速地址只支持 http/https');
        return url;
    }
    /* speedtest job */
    handle(CH.NET.SPEEDTEST, async (e, opts = {}) => {
        /** @type {{direction?:string, url?:string, seconds?:number}} */
        const o = opts || {};
        const { direction, url, seconds = 10 } = o;
        normalizeSpeedUrl(url);
        const id = 'speed' + (nextJobSeq());
        const ctrl = new AbortController();
        jobs.set(id, { cancel: () => ctrl.abort() });
        setLatestCancelable(() => ctrl.abort());
        /* 【必须有硬超时，不能只靠用户点取消】
         * 下行原来只在「收到数据且距上次采样 >300ms」时才检查 seconds：
         * 服务器接受连接后既不发数据也不断开（弱网/中间设备挂死）时，
         * reader.read() 会一直挂着，job 永远不结束、进度条停在 0，
         * 用户只能自己发现后再点取消。上行更直接：fetch 没有超时，
         * POST 卡住就一直等。
         * seconds 先夹到 1..120 —— 手改 IPC 参数传 Infinity 时，
         * setTimeout(Infinity) 会因溢出立刻触发（TimeoutOverflowWarning），
         * 等于刚开始就中止。 */
        const sec = Math.min(120, Math.max(1, Number(seconds) || 10));
        let timedOut = false;
        const hardStop = setTimeout(() => { timedOut = true; ctrl.abort(); }, (sec + 15) * 1000);
        const started = Date.now();
        try {
            if (direction === 'down') {
                const r = await fetch(url || 'https://speed.cloudflare.com/__down?bytes=104857600', { signal: ctrl.signal });
                if (!r.ok)
                    throw new Error('测速服务器响应 ' + r.status);
                /* 【204/304 这类响应没有 body】直接 getReader() 会抛
                 * TypeError: Cannot read properties of null —— 用户填了一个只回空响应的
                 * 地址时，报错里只有一句英文 TypeError，看不出是地址的问题。 */
                if (!r.body || typeof r.body.getReader !== 'function') {
                    throw new Error('测速地址没有返回数据流（HTTP ' + r.status + '），请换一个下载地址');
                }
                return await measureSpeedDown(r, id, started, sec);
            }
            else {
                const size = 10 * 1024 * 1024;
                const payload = Buffer.alloc(size, 1);
                const r = await fetch(url || 'https://speed.cloudflare.com/__up', { method: 'POST', body: payload, signal: ctrl.signal });
                if (!r.ok)
                    throw new Error('测速服务器响应 ' + r.status);
                /* 上行测速只需要服务端确认收到；但坏端点可能回一个超大响应。
                 * 与 net:http 一样在流式读取阶段截断，不能把整包读进主进程内存。 */
                await readHttpCapped(r, HTTP_MAX_BYTES);
                const elapsed = (Date.now() - started) / 1000;
                return { mbps: size * 8 / 1e6 / elapsed, bytes: size, elapsed, samples: [] };
            }
        }
        catch (err) {
            /* abort 有两个来源：用户点取消 / 上面的硬超时。只有后者要换成可读文案，
             * 用户主动取消应保持原来的「已取消」语义（渲染层按 abort 处理）。 */
            if (timedOut)
                throw new Error('测速超时：服务器长时间无响应，或网络已中断');
            throw err;
        }
        finally {
            clearTimeout(hardStop);
            jobs.delete(id);
        }
    });
};
