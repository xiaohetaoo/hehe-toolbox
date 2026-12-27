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
      /* 设置页会直接读这几个软件目录与偏好清洗函数；若 dropOps 还没在首帧后
       * 加载完，这里先补上，同一路径由 loaded 去重，不会重复执行。 */
      'lib/file-kind.js',
      'lib/app-catalog.js',
      'lib/super-drop-prefs.js',
      'lib/config-bundle.js',
      'lib/env-health.js',
      'lib/startup-report.js',
      'lib/dependency-catalog.js',
      'lib/settings-spec.js',
      'lib/tray-actions.js',
      'lib/settings-format.js',
      'lib/onboarding-state.js',
      'lib/onboarding-entry.js',
      'lib/settings-extra.js',
      'lib/settings-deps.js',
      'lib/settings-feedback.js',
      'lib/settings-sections.js',
      'lib/settings-panel.js',
      'js/onboarding.js',
    ],
    cmdk: ['lib/app-catalog.js', 'js/cmdk.js'],
    /* R341 首帧后工作后移：全局拖放/剪贴板动作/输入中转站不是首屏渲染必需，
     * 首帧完成后再按序加载并绑定；工具加载器会在打开工具页前补一次 ensure。 */
    dropOps: [
      'lib/drop-route.js',
      'lib/file-kind.js',
      'lib/app-catalog.js',
      'lib/super-drop-prefs.js',
      'lib/open-check.js',
      'lib/clip-analyze.js',
      'js/super-drop-parts.js',
      'js/super-drop.js',
      'js/drop-open.js',
      'js/clip-actions.js',
      'js/input-hub.js',
      'js/paste-drop.js',
    ],
    dragSort: ['js/card-drag.js', 'js/tab-drag.js'],
    onboarding: ['js/onboarding-state.js', 'js/onboarding.js'],
    holidayBanner: ['lib/holidays.js', 'js/holiday-banner.js'],
    favBatch: ['js/card-drag.js', 'lib/fav-batch.js', 'lib/fav-batch-ui.js'],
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
    let fired = false;
    const fire = () => {
      if (timer) { clearTimeout(timer); timer = 0; }
      if (fired) return;
      fired = true;
      try {
        const p = window.ToolLoader.preload(tool.file);
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch (e) {}
    };
    const go = () => {
      if (timer || fired) return;
      timer = window.setTimeout(fire, delay == null ? 140 : delay);
    };
    const cancel = () => { if (timer) { clearTimeout(timer); timer = 0; } };
    el.addEventListener('pointerenter', go);
    el.addEventListener('pointerleave', cancel);
    el.addEventListener('focusin', go);
    el.addEventListener('focusout', cancel);
    /* 按下就立刻预热（比悬停 140ms 更早；命中已 fired 时为幂等空操作）。 */
    el.addEventListener('pointerdown', fire, { passive: true });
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
   * 新用户没有收藏/最近时，从各模块首个常用工具补足到 6 个；轻量模式完全跳过预取。
   * 独立工具窗口不预取；registry 由 app.js 传入（R.get）。 */
  const MAX_IDLE_PREFETCH = 6;
  function pickFallbackTool(registry, m, seen) {
    for (const t of (registry.byModule(m.id) || [])) {
      if (t && t.lazy && !seen.has(t.id)) return t;
    }
    return null;
  }
  function collectPrefetchFiles(favorites, recents, registry, max) {
    const files = [], seen = new Set();
    const add = (t) => {
      if (!t || !t.lazy || !t.file || seen.has(t.id) || files.length >= max) return;
      seen.add(t.id);
      files.push(t.file);
    };
    for (const id of (favorites || []).concat(recents || [])) {
      if (!id || seen.has(id)) continue;
      add(registry.get(id));
    }
    if (files.length >= max || !Array.isArray(registry.MODULES) || typeof registry.byModule !== 'function') return files;
    for (const m of registry.MODULES) {
      add(pickFallbackTool(registry, m, seen));
      if (files.length >= max) break;
    }
    return files;
  }
  function idlePrefetchDisabled() {
    try { return !!(window.Prefs && typeof window.Prefs.get === 'function' && window.Prefs.get('liteMode') === true); }
    catch (e) { return false; }
  }
  function scheduleIdleFor(standalone, favorites, recents, registry) {
    if (standalone || !registry || !window.ToolLoader || typeof window.ToolLoader.preload !== 'function') return;
    if (idlePrefetchDisabled()) return;
    scheduleIdlePreload(collectPrefetchFiles(favorites, recents, registry, MAX_IDLE_PREFETCH));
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