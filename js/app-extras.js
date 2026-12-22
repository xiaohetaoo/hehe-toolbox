/* 外壳的启动附加项：轻量模式、剪贴板暂停标记、顶栏功能入口。
 *
 * 这些逻辑都只碰 DOM / localStorage / IPC，不参与路由与状态机；从 app.js
 * 抽出来可以把巨型文件压回棘轮基线以内，也避免每次加一个顶栏按钮就往
 * app.js 里塞几行。所有入口都做存在性检查，模块缺失时外壳仍能启动。
 */
(function () {
  'use strict';

  function applyLiteMode(enabled) {
    /* 只挂一个类，样式见 css/app.css 的 html.lite-mode。幂等。 */
    try { document.documentElement.classList.toggle('lite-mode', enabled === true); } catch (e) {}
  }

  let titlebarHost = null;
  function mountTitlebar(host) {
    if (!host) return;
    titlebarHost = host;
    if (window.JobIndicator) window.JobIndicator.mount(host);
    if (window.InputHub) window.InputHub.mount(host);
  }
  /* R341：InputHub 随 dropOps 首帧后加载；壳已经建好时补挂到最近一次记录的宿主。 */
  function mountInputHub(host) {
    const target = host || titlebarHost;
    if (target && window.InputHub) window.InputHub.mount(target);
  }

  function init(deps) {
    const { Prefs, invoke, Channels } = deps || {};
    /* 首帧前应用轻量模式：类早一点挂上，首帧就不会先播一遍动画再关。 */
    try { if (Prefs) applyLiteMode(Prefs.get('liteMode') === true); } catch (e) {}
    /* 剪贴板暂停是全局开关：工具页只读 window.__clipPaused，先按存储恢复一次。 */
    if (typeof invoke === 'function' && Channels) {
      invoke(Channels.CHANNELS.STORE.GET, 'settings.clipPaused', false)
        .then((v) => { window.__clipPaused = v === true; })
        .catch(() => {});
    }
  }

  /* R341：英文词典是首屏外分片；切语言前统一走这里等待，失败静默回退中文。 */
  function ensureLangReady(lang) {
    const i = window.i18n;
    if (!i || typeof i.ensureLang !== 'function') return Promise.resolve();
    return i.ensureLang(lang).catch(() => {});
  }
  /* 词典已就绪（中文或英文分片已加载）时同步回调，避免广播切语言晚一拍。 */
  function applyLangWhenReady(lang, fn) {
    const i = window.i18n;
    if (!i || typeof i.isReady !== 'function' || i.isReady(lang)) { fn(); return; }
    ensureLangReady(lang).then(fn);
  }

  /* R341：首帧后懒加载的拖放/剪贴板/输入中转与拖拽排序。 */
  function bindDropOps() {
    if (!(window.DropOpen || window.ClipActions || window.InputHub)) return false;
    try { if (window.DropOpen && window.DropOpen.bind) window.DropOpen.bind(); } catch (e) { console.warn('drop bind', e); }
    try { if (window.ClipActions && window.ClipActions.bind) window.ClipActions.bind(); } catch (e) { console.warn('clip bind', e); }
    mountInputHub();
    return true;
  }

  function createPostBoot(deps) {
    const d = deps || {};
    const onDropOps = typeof d.onDropOps === 'function' ? d.onDropOps : () => true;
    const onDragSort = typeof d.onDragSort === 'function' ? d.onDragSort : () => {};
    let dropOpsReady = false;
    let dropOpsLoading = null;
    let dragSortLoading = null;
    function finishDropOps() { if (!dropOpsReady && onDropOps() !== false) dropOpsReady = true; }
    function loadDropOps() {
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
    function loadDragSort() {
      if (!window.LazyLib || typeof window.LazyLib.ensure !== 'function') { onDragSort(); return Promise.resolve(); }
      if (!dragSortLoading) {
        dragSortLoading = window.LazyLib.ensure('dragSort').then(onDragSort).catch((e) => {
          dragSortLoading = null;
          console.warn('drag sort load', e && e.message ? e.message : e);
        });
      }
      return dragSortLoading;
    }
    function schedule() {
      const kick = () => { loadDropOps(); loadDragSort(); };
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(kick, 0));
      else setTimeout(kick, 0);
    }
    return { loadDropOps, loadDragSort, schedule };
  }

  /* R341：模块页比 dragSort 脚本更早打开时，加载完成且页面仍在文档里再补挂。 */
  function whenLazy(name, fn) {
    const L = window.LazyLib;
    const run = () => { try { fn(); } catch (e) {} };
    if (!L || typeof L.ensure !== 'function') { run(); return Promise.resolve(); }
    return L.ensure(name).then(run).catch(() => {});
  }

  function createTabDrag(d) {
    let bound = null;
    return function initTabDrag() {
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

  function installNumberWheelGuard() {
    document.addEventListener('wheel', (e) => {
      const el = e.target;
      if (!(el instanceof window.HTMLInputElement) || el.type !== 'number') return;
      if (document.activeElement === el) return; // 已聚焦：用户明确在操作它
      e.preventDefault();
    }, { passive: false });
  }

  let updateAvailUnsub = null;
  function bindUpdateAvailable(d) {
    if (!d || !d.isDesktop) return;
    if (typeof updateAvailUnsub === 'function') { try { updateAvailUnsub(); } catch (e) {} }
    updateAvailUnsub = d.on(d.Channels.CHANNELS.UPDATE.AVAILABLE, (p) => {
      if (!p || !p.latest) return;
      try { d.toast(d.t('update.availableToast', { v: p.latest }), 'success', 6000); } catch (e) { /* 提示失败不影响任何功能 */ }
    });
  }

  window.AppExtras = {
    applyLiteMode, mountTitlebar, mountInputHub, init,
    ensureLangReady, applyLangWhenReady, bindDropOps, createPostBoot, whenLazy,
    createTabDrag, installNumberWheelGuard, bindUpdateAvailable,
  };
})();