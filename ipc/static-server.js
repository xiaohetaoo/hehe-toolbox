"use strict";
/* 静态文件服务域：启动 / 停止 / 状态查询（本地 127.0.0.1）。
 *
 * 【从 main.js 搬出来的原因】
 * main.js 有一道「巨型文件不再变长」的棘轮（基线 3867 行），而这一域自带
 * 一张 MIME 表 + 一整套逃逸检查（realpath / 目录二次解析 / pipeline 清理），
 * 约 140 行，与其它域没有状态交叉。搬出来既给 main.js 腾出空间，
 * 也让「路径逃逸检查」这段安全关键代码单独成文、便于评审。
 *
 * 【拆分纪律】与 net-lan / fs-ops / exec-process 一致：
 * · 整段照抄，只做机械替换（handle / send 通过 ctx 注入）
 * · handle 必须用注入的那个 —— CAP_GATED_CHANNELS 门禁只在 main.js 的包装层里
 * · serverMap / serverRoot / serverPort 只被本域使用，所以直接搬进来
 *   （原本在 main.js 顶层声明，grep 确认过没有第二个使用点）
 */
const http = require("http");
const path = require("path");
const fs = require("fs");
const fsp = require("fs/promises");
const CH = require('../lib/channels').CHANNELS;
module.exports = function register(ctx) {
    const { handle, send } = ctx;
    /* 服务实例表。键固定为 's'（同一时刻只允许一个服务）。 */
    const serverMap = new Map();
    /* 静态服务的根目录与端口。服务活在主进程、跨页面存活，
     * 所以这些信息必须留在主进程，供 server:status 回填界面。 */
    let serverRoot = null, serverPort = null;
    /* static server */
    handle(CH.SERVER.START, async (e, root, port) => {
        if (serverMap.has('s'))
            throw new Error('已有服务在运行，请先停止');
        /* 根目录必须是非空的绝对目录：空串/缺省会被 path.resolve 解析成当前工作目录，
         * 等于把应用目录当网站根公开出去；不存在的路径也应直接报错而不是起一个全 404 的服务。 */
        if (typeof root !== 'string' || !root.trim())
            throw new Error('请先选择网站根目录');
        const rootDir = root.trim();
        if (!path.isAbsolute(rootDir))
            throw new Error('网站根目录必须是绝对路径：' + root);
        let rootStat = null;
        try {
            rootStat = fs.statSync(rootDir);
        }
        catch (err) { /* 目录不存在时统一报错 */ }
        if (!rootStat || !rootStat.isDirectory())
            throw new Error('网站根目录不存在或不是文件夹：' + root);
        /* 端口夹取：非数字串会被 Node 当成「管道路径」，越界值 listen 直接抛 RangeError。
         * UI 传的是 parseInt 结果，但 IPC 入口不能依赖调用方（R24-15）。 */
        const pnum = Number(port);
        const p = (Number.isInteger(pnum) && pnum >= 1 && pnum <= 65535) ? pnum : 8128;
        /* Host 白名单：服务只监听 127.0.0.1，但浏览器允许网页把任意域名解析到
         * 本地地址（DNS rebinding）。请求里的 Host 头仍是攻击者域名，若服务器
         * 不校验，恶意网页就能以同源身份读走共享目录。只接受本机回环地址 +
         * 实际端口；没有 Host 的 HTTP/1.0 请求也一律拒绝。 */
        const allowedHosts = new Set([`127.0.0.1:${p}`, `localhost:${p}`]);
        const allowedOrigins = new Set([`http://127.0.0.1:${p}`, `http://localhost:${p}`]);
        if (p === 80) {
            allowedHosts.add('127.0.0.1');
            allowedHosts.add('localhost');
            /* 浏览器对默认端口 80 的 Origin 不带 :80，同源请求也必须放行 */
            allowedOrigins.add('http://127.0.0.1');
            allowedOrigins.add('http://localhost');
        }
        /* 日志发送统一兜底：窗口已销毁/重建期间 send 可能抛错，不能让它
         * 掉进外层 catch 再对已发送响应的 res 调 writeHead(500)。顺手把换行压掉，
         * 避免 URL 里的 %0A 伪造多行日志。 */
        const logReq = (text) => {
            try {
                send('server:log', { time: Date.now(), text: String(text).replace(/[\r\n]+/g, ' ') });
            }
            catch (e) { /* 窗口已销毁 */ }
        };
        const isAllowedHost = (h) => allowedHosts.has(String(h || '').trim().toLowerCase());
        const isAllowedOrigin = (o) => {
            if (!o)
                return true;
            const v = String(o).trim().toLowerCase();
            return allowedOrigins.has(v);
        };
        const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
            /* 【下面这些原来缺失，浏览器会按 octet-stream 处理而拒绝加载】
             * .wasm 必须 application/wasm，否则 WebAssembly.instantiateStreaming 直接失败；
             * .webmanifest / .map / .csv / .xml / .yaml 同理会影响 PWA 与 sourcemap 调试。 */
            '.wasm': 'application/wasm', '.avif': 'image/avif', '.webmanifest': 'application/manifest+json', '.map': 'application/json', '.csv': 'text/csv; charset=utf-8', '.xml': 'application/xml', '.yaml': 'text/yaml; charset=utf-8', '.yml': 'text/yaml; charset=utf-8', '.otf': 'font/otf', '.m4a': 'audio/mp4', '.webm': 'video/webm', '.ogg': 'audio/ogg' };
        const realpathSafe = (p0) => {
            try {
                return fs.existsSync(p0) ? fs.realpathSync.native(p0) : p0;
            }
            catch (err) {
                return p0;
            }
        };
        /** @returns {string|null} 落在 root 内的真实文件路径；越界返回 null */
        const resolveInsideRoot = (realRoot, candidate) => {
            const real = realpathSafe(candidate);
            const lq = real.toLowerCase(), lr = realRoot.toLowerCase();
            /* 根目录本身可能以分隔符结尾（例如用户把 D:\ 当站点根）。 */
            const prefix = lr.endsWith(path.sep) ? lr : lr + path.sep;
            const ok = lq === lr || lq.startsWith(prefix) || lq.startsWith(lr + '/');
            if (!ok)
                return null;
            return real;
        };
        function requestAllowed(req, res) {
            /* 先验 Host / Origin：DNS rebinding 与跨站请求必须在读取路径之前被拦下。 */
            const host = req.headers && req.headers.host;
            const origin = req.headers && req.headers.origin;
            if (!isAllowedHost(host) || !isAllowedOrigin(origin)) {
                res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
                res.end('403 Forbidden Host');
                logReq(`403  ${req.method} 非法Host/Origin`);
                return false;
            }
            /* 静态站点只读：拒绝写方法；HEAD 只回头不传正文。 */
            if (req.method !== 'GET' && req.method !== 'HEAD') {
                res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', 'Allow': 'GET, HEAD', 'X-Content-Type-Options': 'nosniff' });
                res.end('405 Method Not Allowed');
                return false;
            }
            return true;
        }
        function decodeRequestPath(req, res) {
            /* 畸形百分号回 400，不要回 500。 */
            try {
                return decodeURIComponent(String(req.url || '').split('?')[0]);
            }
            catch (err) {
                logReq(`400  ${req.method} ${req.url}  畸形URL`);
                res.writeHead(400);
                res.end('400');
                return null;
            }
        }
        async function locateStaticFile(absRoot, realRoot, urlPath) {
            const fp = path.resolve(path.join(absRoot, urlPath));
            let realFp = resolveInsideRoot(realRoot, fp);
            if (realFp === null)
                return { status: 403 };
            let st = await fsp.stat(realFp).catch(() => null);
            if (st && st.isDirectory()) {
                /* 目录 → 追加 index.html 后重新走完整 realpath + root 包含检查。 */
                realFp = resolveInsideRoot(realRoot, path.join(realFp, 'index.html'));
                if (realFp === null)
                    return { status: 403 };
                st = await fsp.stat(realFp).catch(() => null);
            }
            /* 必须是普通文件：目录、符号链接指向的设备、FIFO 都不该被吐出去。 */
            if (!st || !st.isFile())
                return { status: 404 };
            return { status: 200, fp: realFp, st };
        }
        function streamStaticFile(req, res, urlPath, fp, st) {
            const headers = {
                'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream',
                'Content-Length': st.size,
                'X-Content-Type-Options': 'nosniff',
                'Referrer-Policy': 'no-referrer',
            };
            res.writeHead(200, headers);
            if (req.method === 'HEAD') {
                res.end();
                logReq(`200  HEAD ${urlPath}  ${st.size}B`);
                return;
            }
            const stream = fs.createReadStream(fp);
            /* 用 pipeline 负责客户端断开/出错时销毁读流，避免 fd 泄漏。 */
            try {
                const { pipeline } = require('stream');
                pipeline(stream, res, () => { });
            }
            catch (e) {
                res.on('close', () => { try {
                    stream.destroy();
                }
                catch (x) { /* 已销毁 */ } });
                stream.on('error', () => { try {
                    res.destroy();
                }
                catch (x) { /* 已销毁 */ } });
                stream.pipe(res);
            }
            logReq(`200  ${req.method} ${urlPath}  ${st.size}B`);
        }
        async function handleStaticRequest(req, res) {
            try {
                if (!requestAllowed(req, res))
                    return;
                const urlPath = decodeRequestPath(req, res);
                if (urlPath === null)
                    return;
                const absRoot = path.resolve(rootDir);
                let realRoot;
                try {
                    realRoot = fs.realpathSync.native(absRoot);
                }
                catch (err) {
                    realRoot = absRoot;
                }
                const found = await locateStaticFile(absRoot, realRoot, urlPath);
                if (found.status === 403) {
                    res.writeHead(403);
                    res.end('403');
                    return;
                }
                if (found.status === 404) {
                    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
                    res.end('404 Not Found');
                    logReq(`404  ${req.method} ${urlPath}`);
                    return;
                }
                streamStaticFile(req, res, urlPath, found.fp, found.st);
            }
            catch (err) {
                if (!res.headersSent) {
                    try {
                        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
                    }
                    catch (e) { /* 连接已断 */ }
                }
                try {
                    res.end('500');
                }
                catch (e) { /* 连接已断 */ }
            }
        }
        const srv = http.createServer((req, res) => { void handleStaticRequest(req, res); });
        srv.maxHeadersCount = 64;
        srv.headersTimeout = 15000;
        srv.requestTimeout = 15000;
        await new Promise((resolve, reject) => { srv.once('error', reject); srv.listen(p, '127.0.0.1', () => resolve()); });
        serverMap.set('s', srv);
        /* 记下真实根目录与端口：server:status 要能据此回填界面（见该 handler 的说明） */
        serverRoot = root;
        serverPort = p;
        return { port: p, url: `http://127.0.0.1:${p}` };
    });
    handle(CH.SERVER.STOP, () => {
        const s = serverMap.get('s');
        /* 【时序问题：已实测，结论是「不成立，无 EADDRINUSE」，只留下 status 短暂的滞后】 */
        if (s) {
            s.close();
            serverMap.delete('s');
        }
        serverRoot = null;
        serverPort = null;
        return true;
    });
    /* 【server:status 恢复 —— 它曾经被"没有调用方"删掉，但那个判断漏了一件事】 */
    handle(CH.SERVER.STATUS, () => {
        const s = serverMap.get('s');
        if (!s)
            return null;
        return { running: true, root: serverRoot, port: serverPort, url: serverPort ? `http://127.0.0.1:${serverPort}` : null };
    });
};
