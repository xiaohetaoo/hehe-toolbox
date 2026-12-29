/* API 封装：桌面端走 IPC，浏览器演示模式自动降级（TypeScript 源）。 */
(function () {
    const w = Object(window);
    const native = w.hehe || null;
    const isDesktop = !!native;
    const listeners = new Map();
    function lsGet(key, def) {
        try {
            const raw = localStorage.getItem('hehe-store:' + key);
            return raw == null ? def : JSON.parse(raw);
        }
        catch (e) {
            return def;
        }
    }
    function lsSet(key, val) {
        try {
            localStorage.setItem('hehe-store:' + key, JSON.stringify(val));
            return true;
        }
        catch (e) {
            return false;
        }
    }
    function browserFallback(ch, args) {
        const C = w.Channels && w.Channels.CHANNELS ? w.Channels.CHANNELS : {};
        switch (ch) {
            case C.STORE.GET: return lsGet(args[0], args[1]);
            case C.STORE.SET:
                if (!lsSet(args[0], args[1])) {
                    throw new Error('浏览器演示模式的本地存储已满（约 5MB），这次没有保存成功。请清理浏览器数据，或直接运行桌面版（npm start）');
                }
                return true;
            case C.APP.GET_INFO:
                return { appVersion: '1.0.0', electron: '-', node: '-', chrome: navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0] || '-', platform: 'browser', userData: '(浏览器演示模式)', exePath: '-', hostname: 'demo', username: 'demo' };
            case C.APP.GET_AUTOSTART: return false;
            case w.Channels.CHANNELS.APP.SET_HOTKEY: return true;
            default:
                throw new Error('浏览器演示模式不支持该功能，请运行桌面版（npm start）');
        }
    }
    function dialogDirMeta(ch, args) {
        const Ch = w.Channels && w.Channels.CHANNELS;
        const RD = w.RecentDirs;
        if (!RD || !Ch || !Ch.DIALOG)
            return null;
        if (ch === Ch.DIALOG.OPEN)
            return RD.prepareOpen(args[0]);
        if (ch === Ch.DIALOG.SAVE)
            return RD.prepareSave(args[0]);
        return null;
    }
    async function invoke(ch, ...args) {
        if (!isDesktop || !native)
            return browserFallback(ch, args);
        const dirMeta = dialogDirMeta(ch, args);
        const callArgs = dirMeta ? [dirMeta.opts, ...args.slice(1)] : args;
        const r = await native.invoke(ch, ...callArgs);
        if (!r || r.ok !== true) {
            const err = new Error((r && r.error) || '调用失败：' + ch);
            if (r && r.code)
                Object.assign(err, { code: r.code });
            if (r && r.advice)
                Object.assign(err, { advice: r.advice });
            throw err;
        }
        if (dirMeta && w.RecentDirs) {
            try {
                w.RecentDirs.rememberResult(dirMeta.kind, r.data, dirMeta.toolId);
            }
            catch (e) { /* 记忆失败不影响主流程 */ }
        }
        return r.data;
    }
    function errText(e) {
        if (!e)
            return '操作失败';
        const H = w.ErrHuman;
        if (H) {
            const en = !!(w.i18n && w.i18n.lang === 'en');
            const h = H.humanize(e, en ? 'en' : 'zh');
            if (h.matched) {
                const sep = en ? '. ' : '。';
                const tail = (en ? 'Tip: ' : '建议：') + h.advice;
                return h.message + sep + tail;
            }
        }
        const msg = e.message || String(e);
        const en2 = !!(w.i18n && w.i18n.lang === 'en');
        return e.advice ? (msg + (en2 ? '\nTip: ' : '\n建议：') + e.advice) : msg;
    }
    let fakeStatsTimer = null;
    function startFakeStats() {
        if (fakeStatsTimer)
            return;
        fakeStatsTimer = setInterval(() => {
            const set = listeners.get('sys:stats');
            if (!set || set.size === 0)
                return;
            set.forEach(fn => { try {
                fn({ cpu: 8 + Math.random() * 30, memUsed: 8e9, memTotal: 16e9, memPct: 50 + Math.random() * 10 });
            }
            catch (e) { } });
        }, 1500);
    }
    function stopFakeStatsIfIdle() {
        const set = listeners.get('sys:stats');
        if (fakeStatsTimer && (!set || set.size === 0)) {
            clearInterval(fakeStatsTimer);
            fakeStatsTimer = null;
        }
    }
    function on(ev, cb) {
        if (isDesktop && native)
            return native.on(ev, cb);
        if (!listeners.has(ev))
            listeners.set(ev, new Set());
        const bucket = listeners.get(ev);
        if (bucket)
            bucket.add(cb);
        if (ev === 'sys:stats')
            startFakeStats();
        return () => {
            listeners.get(ev)?.delete(cb);
            if (ev === 'sys:stats')
                stopFakeStatsIfIdle();
        };
    }
    function getPathForFile(file) {
        if (isDesktop && native && native.getPathForFile)
            return native.getPathForFile(file);
        return file.name || '';
    }
    const isDev = native ? !!native.isDev : true;
    const evalExpr = native && native.evalExpr ? native.evalExpr : null;
    w.api = { invoke, on, isDesktop, isDev, getPathForFile, errText, evalExpr };
})();
