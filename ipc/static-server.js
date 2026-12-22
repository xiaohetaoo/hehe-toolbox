'use strict';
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

const http = require('http');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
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
    if (serverMap.has('s')) throw new Error('已有服务在运行，请先停止');
    /* 根目录必须是非空的绝对目录：空串/缺省会被 path.resolve 解析成当前工作目录，
     * 等于把应用目录当网站根公开出去；不存在的路径也应直接报错而不是起一个全 404 的服务。 */
    if (typeof root !== 'string' || !root.trim()) throw new Error('请先选择网站根目录');
    const rootDir = root.trim();
    if (!path.isAbsolute(rootDir)) throw new Error('网站根目录必须是绝对路径：' + root);
    let rootStat = null;
    try { rootStat = fs.statSync(rootDir); } catch (err) {}
    if (!rootStat || !rootStat.isDirectory()) throw new Error('网站根目录不存在或不是文件夹：' + root);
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
      allowedHosts.add('127.0.0.1'); allowedHosts.add('localhost');
      /* 浏览器对默认端口 80 的 Origin 不带 :80，同源请求也必须放行 */
      allowedOrigins.add('http://127.0.0.1'); allowedOrigins.add('http://localhost');
    }
    /* 日志发送统一兜底：窗口已销毁/重建期间 send 可能抛错，不能让它
     * 掉进外层 catch 再对已发送响应的 res 调 writeHead(500)。顺手把换行压掉，
     * 避免 URL 里的 %0A 伪造多行日志。 */
    const logReq = (text) => {
      try { send('server:log', { time: Date.now(), text: String(text).replace(/[\r\n]+/g, ' ') }); } catch (e) {}
    };
    const isAllowedHost = (h) => allowedHosts.has(String(h || '').trim().toLowerCase());
    const isAllowedOrigin = (o) => {
      if (!o) return true;
      const v = String(o).trim().toLowerCase();
      return allowedOrigins.has(v);
    };
    const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
      /* 【下面这些原来缺失，浏览器会按 octet-stream 处理而拒绝加载】
       * .wasm 必须 application/wasm，否则 WebAssembly.instantiateStreaming 直接失败；
       * .webmanifest / .map / .csv / .xml / .yaml 同理会影响 PWA 与 sourcemap 调试。 */
      '.wasm': 'application/wasm', '.avif': 'image/avif', '.webmanifest': 'application/manifest+json', '.map': 'application/json', '.csv': 'text/csv; charset=utf-8', '.xml': 'application/xml', '.yaml': 'text/yaml; charset=utf-8', '.yml': 'text/yaml; charset=utf-8', '.otf': 'font/otf', '.m4a': 'audio/mp4', '.webm': 'video/webm', '.ogg': 'audio/ogg' };
const realpathSafe = (p0) => {
      try { return fs.existsSync(p0) ? fs.realpathSync.native(p0) : p0; } catch (err) { return p0; }
    };
    /** @returns {string|null} 落在 root 内的真实文件路径；越界返回 null */
    const resolveInsideRoot = (realRoot, candidate) => {
      const real = realpathSafe(candidate);
      const lq = real.toLowerCase(), lr = realRoot.toLowerCase();
      /* 根目录本身可能以分隔符结尾（例如用户把 D:\ 当站点根）。 */
      const prefix = lr.endsWith(path.sep) ? lr : lr + path.sep;
      const ok = lq === lr || lq.startsWith(prefix) || lq.startsWith(lr + '/');
      if (!ok) return null;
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
        return decodeURIComponent(req.url.split('?')[0]);
      } catch (err) {
        logReq(`400  ${req.method} ${req.url}  畸形URL`);
        res.writeHead(400); res.end('400');
        return null;
      }
    }

    async function locateStaticFile(absRoot, realRoot, urlPath) {
      const fp = path.resolve(path.join(absRoot, urlPath));
      let realFp = resolveInsideRoot(realRoot, fp);
      if (realFp === null) return { status: 403 };
      let st = await fsp.stat(realFp).catch(() => null);
      if (st && st.isDirectory()) {
        /* 目录 → 追加 index.html 后重新走完整 realpath + root 包含检查。 */
        realFp = resolveInsideRoot(realRoot, path.join(realFp, 'index.html'));
        if (realFp === null) return { status: 403 };
        st = await fsp.stat(realFp).catch(() => null);
      }
      /* 必须是普通文件：目录、符号链接指向的设备、FIFO 都不该被吐出去。 */
      if (!st || !st.isFile()) return { status: 404 };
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
        pipeline(stream, res, () => { /* 资源已由 pipeline 释放 */ });
      } catch (e) {
        res.on('close', () => { try { stream.destroy(); } catch (x) {} });
        stream.on('error', () => { try { res.destroy(); } catch (x) {} });
        stream.pipe(res);
      }
      logReq(`200  ${req.method} ${urlPath}  ${st.size}B`);
    }

    async function handleStaticRequest(req, res) {
      try {
        if (!requestAllowed(req, res)) return;
        const urlPath = decodeRequestPath(req, res);
        if (urlPath === null) return;
        const absRoot = path.resolve(rootDir);
        let realRoot;
        try { realRoot = fs.realpathSync.native(absRoot); } catch (err) { realRoot = absRoot; }
        const found = await locateStaticFile(absRoot, realRoot, urlPath);
        if (found.status === 403) { res.writeHead(403); res.end('403'); return; }
        if (found.status === 404) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('404 Not Found');
          logReq(`404  ${req.method} ${urlPath}`);
          return;
        }
        streamStaticFile(req, res, urlPath, found.fp, found.st);
      } catch (err) {
        if (!res.headersSent) {
          try { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' }); } catch (e) {}
        }
        try { res.end('500'); } catch (e) {}
      }
    }

    const srv = http.createServer((req, res) => { handleStaticRequest(req, res); });
    srv.maxHeadersCount = 64;
    srv.headersTimeout = 15000;
    srv.requestTimeout = 15000;
    await new Promise((resolve, reject) => { srv.once('error', reject); srv.listen(p, '127.0.0.1', () => resolve()); });
    serverMap.set('s', srv);
    /* 记下真实根目录与端口：server:status 要能据此回填界面（见该 handler 的说明） */
    serverRoot = root; serverPort = p;
    return { port: p, url: `http://127.0.0.1:${p}` };
  });
  handle(CH.SERVER.STOP, () => {
    const s = serverMap.get('s');
    /* 【时序问题：已实测，结论是「不成立，无 EADDRINUSE」，只留下 status 短暂的滞后】
     * 原本担心的是：s.close() 是异步的（要等所有连接结束才真正释放端口），
     * 而下面紧接着就 serverMap.delete('s') 并把 serverRoot/serverPort 置空。
     * 若此刻还有 pipeline 在传大文件，理论上会 EADDRINUSE、甚至变成没人能 stop 的孤儿。
     *
     * 【实测：在 Windows 上不成立】
     * 用慢速客户端 + 8MB 文件，传到一半调用 close() 并立刻同端口 listen：
     *   · 同端口重启**成功**，没有 EADDRINUSE；
     *   · 旧传输**自然完结**（8/8 MB 全部收完，不是被截断）；
     *   · 唯一真实存在的现象是 status 短暂滞后：从 close() 到传输真正结束
     *     约 170ms 内，server:status 已经返回 null，而端口还没释放。
     * 成因是 Windows 的 socket 双绑定语义：listen 的独占性与「已建立的连接」
     * 不是同一件事 —— 老连接继续跑，新 listen 照样能绑上同一个端口。
     * Linux 上 close() 后立刻 listen 会 EADDRINUSE（这个差异如果哪天要跨平台，
     * 需要重新评估，但本项目只发 Windows 包）。
     *
     * 【所以不改行为】改成「等 close 回调再清状态」只为消除 170ms 的显示滞后，
     * 代价是 stop 之后按钮要等当前传输结束才恢复 —— 对用户是更糟的体验
     * （点停止没反应）。**注意：这里不是"没验证过所以先不动"，而是验证过
     * 之后确认原来的担心不成立**，才保持现状。
     * scripts/test-static-server-stop.js 把这个实测结论钉住了：
     * 它真的起服务器、真的限速传输、真的同端口重启，断言「不 EADDRINUSE
     * + 旧传输完整」，所以将来若换平台或改 Node 版本导致行为变化，那条会先红。 */
    if (s) { s.close(); serverMap.delete('s'); }
    serverRoot = null; serverPort = null;
    return true;
  });
  /* 【server:status 恢复 —— 它曾经被"没有调用方"删掉，但那个判断漏了一件事】
   *
   * 服务本身活在**主进程**的 serverMap 里，页面销毁（切页）并不会停服。
   * 而渲染层每次 render() 都是全新局部状态（let running = false、
   * stopBtn.disabled = true），没有任何地方同步主进程的真实状态。
   * 于是「启动 → 切到别的工具页 → 切回来」会变成死局：
   *   · 界面显示「未启动」；
   *   · 点启动报「已有服务在运行，请先停止」；
   *   · 停止按钮是禁用的（因为界面以为没启动）。
   * 用户只能重启程序。
   *
   * 真正的结论是：**跨页面存活的东西必须有地方问它还在不在**。
   * 只有只读、不产生副作用的查询，所以不需要门禁。 */
  handle(CH.SERVER.STATUS, () => {
    const s = serverMap.get('s');
    if (!s) return null;
    return { running: true, root: serverRoot, port: serverPort, url: serverPort ? `http://127.0.0.1:${serverPort}` : null };
  });
};
