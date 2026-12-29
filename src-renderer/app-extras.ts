/* 外壳的启动附加项：轻量模式、剪贴板暂停标记、顶栏功能入口（TypeScript 源）。 */
(function () {
  'use strict';
  interface I18nExt { ensureLang?: (lang: string) => Promise<unknown>; isReady?: (lang: string) => boolean }
  interface PrefsShape { get: (k: string) => unknown }
  interface ExtraChannels { CHANNELS: { STORE: { GET: string }; UPDATE: { AVAILABLE: string } } }
  interface InitDeps { Prefs?: PrefsShape; invoke?: (ch: string, ...args: unknown[]) => Promise<unknown>; Channels?: ExtraChannels }
  interface PostBootDeps { onDropOps?: () => boolean | void; onDragSort?: () => void }
  interface TabDragDeps {
    state: unknown; renderTabs: unknown; invoke: unknown; Channels: unknown; T: unknown; TN: unknown; R: unknown;
    toast: unknown; icon: unknown; div: unknown; h: unknown; raf: unknown; onBound: (bound: unknown) => void;
  }
  interface UpdateDeps {
    isDesktop?: boolean; on: (ch: string, cb: (p: { latest?: string }) => void) => () => void;
    Channels: ExtraChannels; toast: (msg: string, kind?: string, ms?: number) => void;
    t: (k: string, vars?: Record<string, unknown>) => string;
  }
  function applyLiteMode(enabled: unknown): void {
    try { document.documentElement.classList.toggle('lite-mode', enabled === true); } catch (e) {}
  }

  let titlebarHost: HTMLElement | null = null;
  let jobIndicatorHost: HTMLElement | null = null;
  function mountTitlebar(host: HTMLElement | null): void {
    if (!host) return;
    titlebarHost = host;
    if (window.JobIndicator) window.JobIndicator.mount(host);
    if (window.InputHub) window.InputHub.mount(host);
  }
  function mountJobIndicatorHost(host: HTMLElement | null): void {
    if (!host) return;
    jobIndicatorHost = host;
    if (window.JobIndicator) window.JobIndicator.mount(host);
  }
  function mountInputHub(host?: HTMLElement | null): void {
    const target = host || titlebarHost;
    if (target && window.InputHub) window.InputHub.mount(target);
  }

  function init(deps?: InitDeps): void {
    const { Prefs, invoke, Channels } = deps || {};
    try { if (Prefs) applyLiteMode(Prefs.get('liteMode') === true); } catch (e) {}
    if (typeof invoke === 'function' && Channels) {
      invoke(Channels.CHANNELS.STORE.GET, 'settings.clipPaused', false)
        .then((v) => { window.__clipPaused = v === true; })
        .catch(() => {});
    }
  }

  function ensureLangReady(lang: string): Promise<unknown> {
    const i = window.i18n as (I18nLike & I18nExt) | undefined;
    if (!i || typeof i.ensureLang !== 'function') return Promise.resolve();
    return i.ensureLang(lang).catch(() => {});
  }
  function applyLangWhenReady(lang: string, fn: () => void): void {
    const i = window.i18n as (I18nLike & I18nExt) | undefined;
    if (!i || typeof i.isReady !== 'function' || i.isReady(lang)) { fn(); return; }
    ensureLangReady(lang).then(fn);
  }

  function bindDropOps(): boolean {
    if (!(window.DropOpen || window.ClipActions || window.InputHub)) return false;
    try { if (window.DropOpen && window.DropOpen.bind) window.DropOpen.bind(); } catch (e) { console.warn('drop bind', e); }
    const CA = window.ClipActions as (ClipActionsLike & { bind?: () => void }) | undefined;
    try { if (CA && CA.bind) CA.bind(); } catch (e) { console.warn('clip bind', e); }
    mountInputHub();
    return true;
  }

  function createPostBoot(deps?: PostBootDeps): { loadDropOps: () => Promise<unknown>; loadDragSort: () => Promise<unknown>; loadJobIndicator: () => Promise<unknown>; schedule: () => void } {
    const d = deps || {};
    const onDropOps = typeof d.onDropOps === 'function' ? d.onDropOps : (): boolean => true;
    const onDragSort = typeof d.onDragSort === 'function' ? d.onDragSort : (): void => {};
    let dropOpsReady = false;
    let dropOpsLoading: Promise<unknown> | null = null;
    let dragSortLoading: Promise<unknown> | null = null;
    function finishDropOps(): void { if (!dropOpsReady && onDropOps() !== false) dropOpsReady = true; }
    function loadDropOps(): Promise<unknown> {
      if (dropOpsReady) return Promise.resolve();
      if (!(window.DropOpen || window.ClipActions || window.InputHub)
        && window.LazyLib && typeof window.LazyLib.ensure === 'function') {
        if (!dropOpsLoading) {
          dropOpsLoading = window.LazyLib.ensure('dropOps').then(finishDropOps).catch((e) => {
            dropOpsLoading = null;
            console.warn('drop ops load', e && e.message ? e.message : e);
          });
        }
        return dropOpsLoading;
      }
      finishDropOps();
      return Promise.resolve();
    }
    function loadDragSort(): Promise<unknown> {
      if (!window.LazyLib || typeof window.LazyLib.ensure !== 'function') { onDragSort(); return Promise.resolve(); }
      if (!dragSortLoading) {
        dragSortLoading = window.LazyLib.ensure('dragSort').then(onDragSort).catch((e) => {
          dragSortLoading = null;
          console.warn('drag sort load', e && e.message ? e.message : e);
        });
      }
      return dragSortLoading;
    }
    let jobIndicatorLoading: Promise<unknown> | null = null;
    function loadJobIndicator(): Promise<unknown> {
      if (window.JobIndicator) {
        const host = jobIndicatorHost || titlebarHost;
        if (host) window.JobIndicator.mount(host);
        return Promise.resolve();
      }
      if (!window.LazyLib || typeof window.LazyLib.ensure !== 'function') return Promise.resolve();
      if (!jobIndicatorLoading) {
        jobIndicatorLoading = window.LazyLib.ensure('jobIndicator').then(() => {
          const host = jobIndicatorHost || titlebarHost;
          if (host && window.JobIndicator) window.JobIndicator.mount(host);
        }).catch((e) => {
          jobIndicatorLoading = null;
          console.warn('job indicator load', e && e.message ? e.message : e);
        });
      }
      return jobIndicatorLoading;
    }
    function schedule(): void {
      let kicked = false;
      const kick = (): void => { if (kicked) return; kicked = true; loadDropOps(); loadDragSort(); loadJobIndicator(); };
      if (typeof requestAnimationFrame === 'function') {
        try { requestAnimationFrame(() => setTimeout(kick, 0)); } catch (e) { /* 退到定时器兜底 */ }
        setTimeout(kick, 120);
      } else setTimeout(kick, 0);
    }
    return { loadDropOps, loadDragSort, loadJobIndicator, schedule };
  }

  function whenLazy(name: string, fn: () => void): Promise<unknown> {
    const L = window.LazyLib;
    const run = (): void => { try { fn(); } catch (e) {} };
    if (!L || typeof L.ensure !== 'function') { run(); return Promise.resolve(); }
    return L.ensure(name).then(run).catch(() => {});
  }

  function createTabDrag(d: TabDragDeps): () => void {
    let bound: unknown = null;
    return function initTabDrag(): void {
      if (bound || !window.TabDrag || typeof window.TabDrag.create !== 'function') return;
      const TabDrag = window.TabDrag.create({
        state: d.state, renderTabs: d.renderTabs, invoke: d.invoke, Channels: d.Channels,
        T: d.T, TN: d.TN, R: d.R, toast: d.toast, icon: d.icon, div: d.div, h: d.h,
        requestAnimationFrame: d.raf, document, TabOrder: window.TabOrder || null,
      });
      bound = TabDrag.attachTabDragDelegation;
      d.onBound(bound);
    };
  }

  function installNumberWheelGuard(): void {
    const HTMLInput = (window as unknown as { HTMLInputElement: typeof HTMLInputElement }).HTMLInputElement;
    document.addEventListener('wheel', (e) => {
      const el = e.target;
      if (!(el instanceof HTMLInput) || el.type !== 'number') return;
      if (document.activeElement === el) return;
      e.preventDefault();
    }, { passive: false });
  }

  let updateAvailUnsub: (() => void) | null = null;
  function bindUpdateAvailable(d?: UpdateDeps): void {
    if (!d || !d.isDesktop) return;
    if (typeof updateAvailUnsub === 'function') { try { updateAvailUnsub(); } catch (e) {} }
    updateAvailUnsub = d.on(d.Channels.CHANNELS.UPDATE.AVAILABLE, (p) => {
      if (!p || !p.latest) return;
      try { d.toast(d.t('update.availableToast', { v: p.latest }), 'success', 6000); } catch (e) { /* 提示失败不影响任何功能 */ }
    });
  }

  (window as unknown as { AppExtras?: unknown }).AppExtras = {
    applyLiteMode, mountTitlebar, mountJobIndicatorHost, mountInputHub, init,
    ensureLangReady, applyLangWhenReady, bindDropOps, createPostBoot, whenLazy,
    createTabDrag, installNumberWheelGuard, bindUpdateAvailable,
  };
})();
