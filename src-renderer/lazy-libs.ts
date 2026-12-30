/* 首屏非关键脚本的按需加载器（TypeScript 源，挂 window.LazyLib）。 */
(function () {
  'use strict';
  interface ToolLoaderApi { preload: (file: string) => Promise<unknown> }
  interface ToolLike { id?: string; lazy?: boolean; file?: string; icon?: string }
  interface RegistryLike {
    MODULES?: Array<{ id: string }>;
    get: (id: string) => ToolLike | undefined;
    byModule: (id: string) => ToolLike[];
  }
  interface SettingsApi { register: (ctx: unknown) => Record<string, unknown> }
  interface FavBatchApi { renderFavPage: (page: HTMLElement, opts: Record<string, unknown>) => void }
  interface LazyWindow {
    i18n?: I18nLike;
    ToolLoader?: ToolLoaderApi;
    SettingsPanel?: SettingsApi;
    AppSettings?: Record<string, unknown>;
    FavBatchUI?: FavBatchApi;
    Prefs?: { get: (k: string) => unknown };
    LazyLib?: unknown;
  }
  const w = Object(window) as unknown as LazyWindow;
  const GROUPS: Record<string, string[]> = {
    markdown: [
      'node_modules/marked/marked.min.js',
      'node_modules/dompurify/dist/purify.min.js',
    ],
    settings: [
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
      'lib/settings-extra-pure.js',
      'lib/settings-extra.js',
      'lib/settings-deps-apps.js',
      'lib/settings-deps-helpers.js',
      'lib/settings-deps.js',
      'lib/settings-feedback.js',
      'lib/catalog-install-flow.js',
      'lib/settings-sections.js',
      'lib/settings-panel-history.js',
      'lib/settings-panel.js',
      'js/onboarding.js',
    ],
    cmdk: ['lib/app-catalog.js', 'lib/intent-catalog.js', 'js/intent-ui.js', 'js/cmdk.js'],
    intentSearch: ['lib/app-catalog.js', 'lib/intent-catalog.js', 'js/intent-ui.js'],
    dropOps: [
      'js/ui-files.js',
      'lib/drop-route.js',
      'lib/file-kind.js',
      'lib/app-catalog.js',
      'lib/super-drop-prefs.js',
      'lib/open-check.js',
      'lib/clip-analyze.js',
      'lib/super-drop-state.js',
      'js/super-drop-parts.js',
      'js/super-drop.js',
      'js/drop-open.js',
      'js/clip-actions.js',
      'js/input-hub.js',
      'js/paste-drop.js',
    ],
    dragSort: ['js/card-drag.js', 'js/tab-drag.js'],
    jobIndicator: ['lib/job-progress.js', 'js/job-indicator.js'],
    toolUiSupport: ['js/ui-files.js', 'js/result-actions.js', 'js/tool-params.js', 'js/a11y.js'],
    onboarding: ['js/onboarding-state.js', 'js/onboarding.js'],
    holidayBanner: ['lib/holidays.js', 'js/holiday-banner.js'],
    homeGuide: ['lib/home-guide.js'],
    favBatch: ['js/card-drag.js', 'lib/fav-batch.js', 'lib/fav-batch-ui.js'],
    toolHelp: ['lib/tool-help.js'],
    regexWorker: ['lib/regex-worker.js'],
  };

  const loaded = new Map<string, Promise<void>>();

  function loadOne(src: string): Promise<void> {
    if (loaded.has(src)) return loaded.get(src) as Promise<void>;
    const p = new Promise<void>((resolve, reject) => {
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

  async function ensure(name: string): Promise<unknown> {
    const files = GROUPS[name];
    if (!files) throw new Error('未知懒加载组：' + name);
    if (window.i18n && window.i18n.lang === 'zh' && typeof window.i18n.ensureZh === 'function') {
      try {
        await window.i18n.ensureZh();
      } catch (e) {
        const em = e as { message?: string };
        console.warn('zh dict load failed', em && em.message ? em.message : e);
      }
    }
    await Promise.all(files.map((f) => loadOne(f)));
    return window;
  }

  function attachPreload(el: HTMLElement | null, tool: ToolLike | null | undefined, delay?: number): void {
    if (!el || !tool || !tool.lazy || !tool.file) return;
    const TL = w.ToolLoader;
    if (!TL || typeof TL.preload !== 'function') return;
    let timer = 0;
    let fired = false;
    const fire = (): void => {
      if (timer) { clearTimeout(timer); timer = 0; }
      if (fired) return;
      fired = true;
      try {
        const p = TL.preload(tool.file as string);
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch (e) {}
    };
    const go = (): void => {
      if (timer || fired) return;
      timer = window.setTimeout(fire, delay == null ? 140 : delay);
    };
    const cancel = (): void => { if (timer) { clearTimeout(timer); timer = 0; } };
    el.addEventListener('pointerenter', go);
    el.addEventListener('pointerleave', cancel);
    el.addEventListener('focusin', go);
    el.addEventListener('focusout', cancel);
    el.addEventListener('pointerdown', fire, { passive: true });
  }

  function scheduleIdlePreload(files: string[]): void {
    const queue = Array.isArray(files) ? files.slice() : [];
    const TL = w.ToolLoader;
    if (!queue.length || !TL || typeof TL.preload !== 'function') return;
    const run = (): void => {
      let i = 0;
      const next = (): void => {
        if (i >= queue.length) return;
        let p: Promise<unknown> | null = null;
        try { p = TL.preload(queue[i++]); } catch (e) { p = null; }
        if (p && typeof p.then === 'function') p.then(next, next);
        else next();
      };
      next();
    };
    const kick = (): void => {
      if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(run, { timeout: 3000 });
      else setTimeout(run, 1200);
    };
    if (document.readyState === 'complete') kick();
    else window.addEventListener('load', kick, { once: true });
  }

  const MAX_IDLE_PREFETCH = 6;
  function pickFallbackTool(registry: RegistryLike, m: { id: string }, seen: Set<string>): ToolLike | null {
    for (const t of (registry.byModule(m.id) || [])) {
      if (t && t.lazy && t.id && !seen.has(t.id)) return t;
    }
    return null;
  }
  function collectPrefetchFiles(favorites: string[], recents: string[], registry: RegistryLike, max: number): string[] {
    const files: string[] = [], seen = new Set<string>();
    const add = (t: ToolLike | null | undefined): void => {
      if (!t || !t.lazy || !t.file || !t.id || seen.has(t.id) || files.length >= max) return;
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
  function idlePrefetchDisabled(): boolean {
    try { return !!(w.Prefs && typeof w.Prefs.get === 'function' && w.Prefs.get('liteMode') === true); }
    catch (e) { return false; }
  }
  function scheduleIdleFor(standalone: boolean, favorites: string[], recents: string[], registry: RegistryLike | null | undefined): void {
    const TL = w.ToolLoader;
    if (standalone || !registry || !TL || typeof TL.preload !== 'function') return;
    if (idlePrefetchDisabled()) return;
    scheduleIdlePreload(collectPrefetchFiles(favorites, recents, registry, MAX_IDLE_PREFETCH));
  }

  function bindSettings(buildCtx: () => unknown, aliveView?: () => boolean): {
    ensure: () => Promise<Record<string, unknown>>;
    render: (page: HTMLElement, onFail: (e: unknown) => void) => void;
    open: (section: string, capId: string, onFail: (e: unknown) => void) => void;
  } {
    let api: Record<string, unknown> | null = null;
    let pending: Promise<Record<string, unknown>> | null = null;
    const load = (): Promise<Record<string, unknown>> => {
      if (api) return Promise.resolve(api);
      if (pending) return pending;
      pending = ensure('settings').then(() => {
        const SP = w.SettingsPanel;
        if (!SP || typeof SP.register !== 'function') throw new Error('设置模块未加载');
        api = SP.register(buildCtx()) || {};
        w.AppSettings = api;
        return api;
      }).catch((e) => { pending = null; throw e; });
      return pending;
    };
    const alive = (page: HTMLElement): boolean => page.isConnected !== false && (!aliveView || !!aliveView());
    return {
      ensure: load,
      render(page: HTMLElement, onFail: (e: unknown) => void): void {
        load().then((s) => {
          if (!alive(page)) return;
          if (s && typeof s.renderSettings === 'function') (s.renderSettings as (p: HTMLElement) => void)(page);
        }).catch((e: unknown) => { if (alive(page)) onFail(e); });
      },
      open(section: string, capId: string, onFail: (e: unknown) => void): void {
        load().then((s) => {
          if (s && typeof s.openSettings === 'function') (s.openSettings as (a: string, b: string) => void)(section, capId);
        }).catch(onFail);
      },
    };
  }

  interface FavPageOpts {
    toolCard: unknown;
    render: () => void;
    div: (cls?: string, ...children: unknown[]) => HTMLElement;
    T: (k: string) => string;
  }
  function renderFavPage(page: HTMLElement, opts: FavPageOpts): void {
    const draw = (U: FavBatchApi): void => U.renderFavPage(page, { toolCard: opts.toolCard, onRender: () => opts.render() });
    const U = w.FavBatchUI;
    if (U) { draw(U); return; }
    const fail = (): void => {
      if (page.isConnected === false) return;
      page.innerHTML = '';
      page.appendChild(opts.div('card', opts.div('empty-tip', opts.T('fav.empty'))));
    };
    page.appendChild(opts.div('card', opts.div('empty-tip', opts.T('common.loading'))));
    ensure('favBatch').then(() => {
      if (page.isConnected === false) return;
      page.innerHTML = '';
      const U2 = w.FavBatchUI;
      if (U2) draw(U2); else fail();
    }).catch(fail);
  }

  const LazyWindowApi = window as unknown as { LazyLib?: unknown };
  LazyWindowApi.LazyLib = { ensure, loadOne, GROUPS, attachPreload, scheduleIdlePreload, scheduleIdleFor, bindSettings, renderFavPage };
})();
