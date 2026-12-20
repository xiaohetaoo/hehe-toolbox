/* 首屏非关键脚本的按需加载器（挂 window.LazyLib）。
 *
 * 首屏只同步加载外壳与路由必须的脚本；下面这些只在用户真正用到时再读盘解析：
 *   · markdown：marked + DOMPurify，只在 Markdown 预览/笔记渲染/发布说明里用
 *   · settings：配置迁移、设置扩展、设置面板、新手引导，只在第一次打开设置时用
 *   · cmdk / onboarding / holidayBanner / favBatch / toolHelp / regexWorker
 * 同一个文件只注入一次，并发请求共享同一个 Promise；失败后清掉记录允许重试。
 * 与 js/tool-loader.js（按工具加载）和 js/vendor-loader.js（第三方库）互补。 */
(function () {
  'use strict';

  const GROUPS = {
    markdown: [
      'node_modules/marked/marked.min.js',
      'node_modules/dompurify/dist/purify.min.js',
    ],
    settings: [
      'lib/config-bundle.js',
      'lib/env-health.js',
      'lib/startup-report.js',
      'lib/onboarding-state.js',
      'lib/onboarding-entry.js',
      'lib/settings-extra.js',
      'lib/settings-deps.js',
      'lib/settings-panel.js',
      'js/onboarding.js',
    ],
    cmdk: ['js/cmdk.js'],
    onboarding: ['js/onboarding-state.js', 'js/onboarding.js'],
    holidayBanner: ['lib/holidays.js', 'js/holiday-banner.js'],
    favBatch: ['lib/fav-batch.js', 'lib/fav-batch-ui.js'],
    toolHelp: ['lib/tool-help.js'],
    regexWorker: ['lib/regex-worker.js'],
  };

  const loaded = new Map();

  function loadOne(src) {
    if (loaded.has(src)) return loaded.get(src);
    const p = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = false;
      s.onload = () => resolve();
      s.onerror = () => {
        if (s.parentNode) s.parentNode.removeChild(s);
        loaded.delete(src);
        reject(new Error('脚本加载失败：' + src));
      };
      (document.head || document.documentElement).appendChild(s);
    });
    loaded.set(src, p);
    return p;
  }

  async function ensure(name) {
    const files = GROUPS[name];
    if (!files) throw new Error('未知懒加载组：' + name);
    /* async=false 的脚本按插入顺序执行；一次性插入并按 Promise.all 等待，
     * 组内多个文件可并行下载解析，依赖顺序仍由浏览器保证。 */
    await Promise.all(files.map((f) => loadOne(f)));
    return window;
  }

  /* 工具卡/搜索结果悬停 140ms 或键盘聚焦时预取对应工具脚本（英文模式含词典）。
   * 短暂划过不触发；真正点击时 ToolLoader.ensure 复用同一个 Promise。 */
  function attachPreload(el, tool, delay) {
    if (!el || !tool || !tool.lazy || !tool.file) return;
    if (!window.ToolLoader || typeof window.ToolLoader.preload !== 'function') return;
    let timer = 0;
    const go = () => {
      if (timer) return;
      timer = window.setTimeout(() => {
        timer = 0;
        try {
          const p = window.ToolLoader.preload(tool.file);
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch (e) {}
      }, delay == null ? 140 : delay);
    };
    const cancel = () => { if (timer) { clearTimeout(timer); timer = 0; } };
    el.addEventListener('pointerenter', go);
    el.addEventListener('pointerleave', cancel);
    el.addEventListener('focusin', go);
    el.addEventListener('focusout', cancel);
  }

  /* 空闲时段按顺序预取收藏/最近工具脚本：一次只加载一个，不跟用户刚点的工具抢资源。 */
  function scheduleIdlePreload(files) {
    const queue = Array.isArray(files) ? files.slice() : [];
    if (!queue.length || !window.ToolLoader || typeof window.ToolLoader.preload !== 'function') return;
    const run = () => {
      let i = 0;
      const next = () => {
        if (i >= queue.length) return;
        let p = null;
        try { p = window.ToolLoader.preload(queue[i++]); } catch (e) { p = null; }
        if (p && typeof p.then === 'function') p.then(next, next);
        else next();
      };
      next();
    };
    const kick = () => {
      if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(run, { timeout: 3000 });
      else setTimeout(run, 1200);
    };
    if (document.readyState === 'complete') kick();
    else window.addEventListener('load', kick, { once: true });
  }

  /* 启动收尾用：把收藏/最近里可预加载的工具文件挑出来交给 scheduleIdlePreload。
   * 独立工具窗口不预取；registry 由 app.js 传入（R.get）。 */
  function scheduleIdleFor(standalone, favorites, recents, registry) {
    if (standalone || !registry || !window.ToolLoader || typeof window.ToolLoader.preload !== 'function') return;
    const files = [], seen = new Set();
    for (const id of (favorites || []).concat(recents || [])) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const t = registry.get(id);
      if (t && t.lazy && t.file) files.push(t.file);
    }
    scheduleIdlePreload(files);
  }

  /* 设置面板的延迟注册：buildCtx 在首次 ensure 时构造，加载成功后只注册一次；
   * 失败清掉 pending 允许重试。render/open 都由调用方提供失败兜底。 */
  function bindSettings(buildCtx, aliveView) {
    let api = null;
    let pending = null;
    const load = () => {
      if (api) return Promise.resolve(api);
      if (pending) return pending;
      pending = ensure('settings').then(() => {
        const SP = window.SettingsPanel;
        if (!SP || typeof SP.register !== 'function') throw new Error('设置模块未加载');
        api = SP.register(buildCtx()) || {};
        window.AppSettings = api;
        return api;
      }).catch((e) => { pending = null; throw e; });
      return pending;
    };
    const alive = (page) => page.isConnected !== false && (!aliveView || !!aliveView());
    return {
      ensure: load,
      render(page, onFail) {
        load().then((s) => {
          if (!alive(page)) return;
          if (s && typeof s.renderSettings === 'function') s.renderSettings(page);
        }).catch((e) => { if (alive(page)) onFail(e); });
      },
      open(section, capId, onFail) {
        load().then((s) => {
          if (s && typeof s.openSettings === 'function') s.openSettings(section, capId);
        }).catch(onFail);
      },
    };
  }

  /* 收藏页批量管理的延迟接线：lib/fav-batch*.js 没加载时先显示加载占位，
   * 失败/模块缺失退回空态卡（不白屏）。 */
  function renderFavPage(page, opts) {
    const draw = (U) => U.renderFavPage(page, { toolCard: opts.toolCard, onRender: () => opts.render() });
    const U = window.FavBatchUI;
    if (U) return draw(U);
    const fail = () => {
      if (page.isConnected === false) return;
      page.innerHTML = '';
      page.appendChild(opts.div('card', opts.div('empty-tip', opts.T('fav.empty'))));
    };
    page.appendChild(opts.div('card', opts.div('empty-tip', opts.T('common.loading'))));
    ensure('favBatch').then(() => {
      if (page.isConnected === false) return;
      page.innerHTML = '';
      const U2 = window.FavBatchUI;
      if (U2) draw(U2); else fail();
    }).catch(fail);
  }

  window.LazyLib = { ensure, loadOne, GROUPS, attachPreload, scheduleIdlePreload, scheduleIdleFor, bindSettings, renderFavPage };
})();