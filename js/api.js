/* API 封装：桌面端走 IPC，浏览器演示模式自动降级 */
(function () {
  /* 这两个全局对象由 preload / index.html 注入，项目没有单独的 Window 声明；
   * 通过 any 视图访问，避免 tsc 把“注入全局”误报成 5 条属性不存在。 */
  const w = /** @type {any} */ (window);
  const native = w.hehe || null;
  const isDesktop = !!native;
  const listeners = new Map();

  function lsGet(key, def) {
    try {
      const raw = localStorage.getItem('hehe-store:' + key);
      return raw == null ? def : JSON.parse(raw);
    } catch (e) { return def; }
  }
  /* 【返回布尔，别再吞掉写入失败】localStorage 只有约 5MB，写满时 setItem 抛
   * QuotaExceededError。原来这里空 catch，浏览器演示模式下保存便签/收藏/快捷项
   * 失败后 STORE.SET 照样回 true，界面照常弹「已保存」—— 用户下次打开发现内容
   * 没了，还找不到原因。现在把失败交给调用方转成可见错误。 */
  function lsSet(key, val) {
    try { localStorage.setItem('hehe-store:' + key, JSON.stringify(val)); return true; } catch (e) { return false; }
  }
  /* 原来还有个 lsRemove（配 store:remove 用）。那条通道确认无调用方、
   * 已从主进程移除，模拟分支的函数也一起删掉，不留死代码。 */

  function browserFallback(ch, args) {
    switch (ch) {
      case w.Channels.CHANNELS.STORE.GET: return lsGet(args[0], args[1]);
      case w.Channels.CHANNELS.STORE.SET:
        /* 【写不进去必须报错】否则用户看到「已保存」，刷新后内容却没了。 */
        if (!lsSet(args[0], args[1])) {
          throw new Error('浏览器演示模式的本地存储已满（约 5MB），这次没有保存成功。请清理浏览器数据，或直接运行桌面版（npm start）');
        }
        return true;
      /* store:remove / win:is-maximized / server:status 三条模拟分支已删除：
       * 主进程侧对应的通道都确认无调用方并已移除，模拟分支留着只会让
       * 「哪些通道真实存在」这件事出现两份互相矛盾的清单。 */
      case w.Channels.CHANNELS.APP.GET_INFO:
        return { appVersion: '1.0.0', electron: '-', node: '-', chrome: navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0] || '-', platform: 'browser', userData: '(浏览器演示模式)', exePath: '-', hostname: 'demo', username: 'demo' };
      case w.Channels.CHANNELS.APP.GET_AUTOSTART: return false;
      case w.Channels.CHANNELS.APP.SET_HOTKEY: return true;
      default:
        throw new Error('浏览器演示模式不支持该功能，请运行桌面版（npm start）');
    }
  }

  /* 对话框调用的最近目录折叠：无 defaultPath 时补上，成功后回写。 */
  function dialogDirMeta(ch, args) {
    const Ch = w.Channels && w.Channels.CHANNELS;
    const RD = w.RecentDirs;
    if (!RD || !Ch || !Ch.DIALOG) return null;
    if (ch === Ch.DIALOG.OPEN) return RD.prepareOpen(args[0]);
    if (ch === Ch.DIALOG.SAVE) return RD.prepareSave(args[0]);
    return null;
  }

  async function invoke(ch, ...args) {
    if (!isDesktop) return browserFallback(ch, args);
    const dirMeta = dialogDirMeta(ch, args);
    const callArgs = dirMeta ? [dirMeta.opts, ...args.slice(1)] : args;
    const r = await native.invoke(ch, ...callArgs);
    if (!r || r.ok !== true) {
      // 主进程现在会附带稳定错误码与建议操作。把它们挂到 Error 上，
      // 现有代码 catch(e){ toast(e.message) } 完全不用改；
      // 需要更友好提示的地方可以读 e.code / e.advice。
      const err = /** @type {any} */ (new Error((r && r.error) || '调用失败：' + ch));
      if (r && r.code) err.code = r.code;
      if (r && r.advice) err.advice = r.advice;
      throw err;
    }
    if (dirMeta) {
      try { w.RecentDirs.rememberResult(dirMeta.kind, r.data, dirMeta.toolId); } catch (e) { /* 记忆失败不影响主流程 */ }
    }
    return r.data;
  }

  // 把错误渲染成「原文 + 建议」的文本，供各工具统一使用
  function errText(e) {
    if (!e) return '操作失败';
    /* 【先过人话层】系统原文（"错误码 29"、"EPERM"、"Command failed: …"）
     * 普通用户看不懂，也不知道该做什么。lib/err-human.js 把它翻成
     * 「发生了什么 + 建议怎么办」；**认不出的错误原样返回**——
     * 编一个错的原因是比不翻译更糟的事，用户会照着错的建议去操作。 */
    const H = w.ErrHuman;
    if (H) {
      const en = !!(w.i18n && w.i18n.lang === 'en');
      const h = H.humanize(e, en ? 'en' : 'zh');
      if (h.matched) {
        const sep = en ? '. ' : '。';
        const tail = (en ? 'Tip: ' : '建议：') + h.advice;
        return h.message + sep + tail;
      }
      /* 没认出来：保留原文（含 advice，如果主进程给了的话） */
    }
    /* 【这一行是 errText 自己的兜底，绝不能写回 window.api.errText】
     * 一次批量把「e.message || String(e)」收敛到 errText 时，这条也被顺带改了，
     * 结果就是 errText 调用自己 —— 递归到栈溢出。凡是给 errText 提供原料的
     * 表达式都要保留原样。 */
    const msg = e.message || String(e);
    /* 【这条兜底也要跟语言走】上面匹配到的分支已经做了中英分叉，
     * 这里漏了：英文界面下认不出的错误会变成
     * "EPERM ...\n建议：..."—— 前半句英文、后半句中文。 */
    const en2 = !!(w.i18n && w.i18n.lang === 'en');
    return e.advice ? (msg + (en2 ? '\nTip: ' : '\n建议：') + e.advice) : msg;
  }

  // 浏览器模式下的假 sys:stats 心跳。原来把定时器 id 丢掉、还把布尔值塞进
  // 全是 Set 的 listeners Map（键空间污染），既停不掉空转的 interval，
  // 又可能让同名的真实事件触发 set.forEach is not a function。
  let fakeStatsTimer = null;
  function startFakeStats() {
    if (fakeStatsTimer) return;
    fakeStatsTimer = setInterval(() => {
      const set = listeners.get('sys:stats');
      if (!set || set.size === 0) return; // 没人监听就空转，不做事
      set.forEach(fn => { try { fn({ cpu: 8 + Math.random() * 30, memUsed: 8e9, memTotal: 16e9, memPct: 50 + Math.random() * 10 }); } catch (e) {} });
    }, 1500);
  }
  function stopFakeStatsIfIdle() {
    const set = listeners.get('sys:stats');
    if (fakeStatsTimer && (!set || set.size === 0)) { clearInterval(fakeStatsTimer); fakeStatsTimer = null; }
  }

  function on(ev, cb) {
    if (isDesktop) return native.on(ev, cb);
    if (!listeners.has(ev)) listeners.set(ev, new Set());
    listeners.get(ev).add(cb);
    if (ev === 'sys:stats') startFakeStats();
    return () => {
      listeners.get(ev)?.delete(cb);
      if (ev === 'sys:stats') stopFakeStatsIfIdle();
    };
  }

  function getPathForFile(file) {
    if (isDesktop && native.getPathForFile) return native.getPathForFile(file);
    return file.name; // 浏览器模式只有文件名
  }

  /* isDev：开发态为 true（打包版默认 false），供「只在开发态挂测试钩子」使用。
   * 浏览器演示模式也算 dev（方便本地调试）。 */
  const isDev = native ? !!native.isDev : true;
  /* evalExpr：安全表达式求值（同步调用 preload 桥，不经 IPC）。
   * 浏览器演示模式返回 null，由调用方给出降级提示。 */
  const evalExpr = native && native.evalExpr ? native.evalExpr : null;
  window.api = { invoke, on, isDesktop, isDev, getPathForFile, errText, evalExpr };
})();
