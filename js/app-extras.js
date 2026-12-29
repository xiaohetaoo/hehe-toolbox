/* 外壳的启动附加项：轻量模式、剪贴板暂停标记、顶栏功能入口（TypeScript 源）。 */
(function () {
    'use strict';
    function applyLiteMode(enabled) {
        try {
            document.documentElement.classList.toggle('lite-mode', enabled === true);
        }
        catch (e) { }
    }
    let titlebarHost = null;
    let jobIndicatorHost = null;
    function mountTitlebar(host) {
        if (!host)
            return;
        titlebarHost = host;
        if (window.JobIndicator)
            window.JobIndicator.mount(host);
        if (window.InputHub)
            window.InputHub.mount(host);
    }
    function mountJobIndicatorHost(host) {
        if (!host)
            return;
        jobIndicatorHost = host;
        if (window.JobIndicator)
            window.JobIndicator.mount(host);
    }
    function mountInputHub(host) {
        const target = host || titlebarHost;
        if (target && window.InputHub)
            window.InputHub.mount(target);
    }
    function init(deps) {
        const { Prefs, invoke, Channels } = deps || {};
        try {
            if (Prefs)
                applyLiteMode(Prefs.get('liteMode') === true);
        }
        catch (e) { }
        if (typeof invoke === 'function' && Channels) {
            invoke(Channels.CHANNELS.STORE.GET, 'settings.clipPaused', false)
                .then((v) => { window.__clipPaused = v === true; })
                .catch(() => { });
        }
    }
    function ensureLangReady(lang) {
        const i = window.i18n;
        if (!i || typeof i.ensureLang !== 'function')
            return Promise.resolve();
        return i.ensureLang(lang).catch(() => { });
    }
    function applyLangWhenReady(lang, fn) {
        const i = window.i18n;
        if (!i || typeof i.isReady !== 'function' || i.isReady(lang)) {
            fn();
            return;
        }
        ensureLangReady(lang).then(fn);
    }
    function bindDropOps() {
        if (!(window.DropOpen || window.ClipActions || window.InputHub))
            return false;
        try {
            if (window.DropOpen && window.DropOpen.bind)
                window.DropOpen.bind();
        }
        catch (e) {
            console.warn('drop bind', e);
        }
        const CA = window.ClipActions;
        try {
            if (CA && CA.bind)
                CA.bind();
        }
        catch (e) {
            console.warn('clip bind', e);
        }
        mountInputHub();
        return true;
    }
    function createPostBoot(deps) {
        const d = deps || {};
        const onDropOps = typeof d.onDropOps === 'function' ? d.onDropOps : () => true;
        const onDragSort = typeof d.onDragSort === 'function' ? d.onDragSort : () => { };
        let dropOpsReady = false;
        let dropOpsLoading = null;
        let dragSortLoading = null;
        function finishDropOps() { if (!dropOpsReady && onDropOps() !== false)
            dropOpsReady = true; }
        function loadDropOps() {
            if (dropOpsReady)
                return Promise.resolve();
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
            if (!window.LazyLib || typeof window.LazyLib.ensure !== 'function') {
                onDragSort();
                return Promise.resolve();
            }
            if (!dragSortLoading) {
                dragSortLoading = window.LazyLib.ensure('dragSort').then(onDragSort).catch((e) => {
                    dragSortLoading = null;
                    console.warn('drag sort load', e && e.message ? e.message : e);
                });
            }
            return dragSortLoading;
        }
        let jobIndicatorLoading = null;
        function loadJobIndicator() {
            if (window.JobIndicator) {
                const host = jobIndicatorHost || titlebarHost;
                if (host)
                    window.JobIndicator.mount(host);
                return Promise.resolve();
            }
            if (!window.LazyLib || typeof window.LazyLib.ensure !== 'function')
                return Promise.resolve();
            if (!jobIndicatorLoading) {
                jobIndicatorLoading = window.LazyLib.ensure('jobIndicator').then(() => {
                    const host = jobIndicatorHost || titlebarHost;
                    if (host && window.JobIndicator)
                        window.JobIndicator.mount(host);
                }).catch((e) => {
                    jobIndicatorLoading = null;
                    console.warn('job indicator load', e && e.message ? e.message : e);
                });
            }
            return jobIndicatorLoading;
        }
        function schedule() {
            let kicked = false;
            const kick = () => { if (kicked)
                return; kicked = true; loadDropOps(); loadDragSort(); loadJobIndicator(); };
            if (typeof requestAnimationFrame === 'function') {
                try {
                    requestAnimationFrame(() => setTimeout(kick, 0));
                }
                catch (e) { /* 退到定时器兜底 */ }
                setTimeout(kick, 120);
            }
            else
                setTimeout(kick, 0);
        }
        return { loadDropOps, loadDragSort, loadJobIndicator, schedule };
    }
    function whenLazy(name, fn) {
        const L = window.LazyLib;
        const run = () => { try {
            fn();
        }
        catch (e) { } };
        if (!L || typeof L.ensure !== 'function') {
            run();
            return Promise.resolve();
        }
        return L.ensure(name).then(run).catch(() => { });
    }
    function createTabDrag(d) {
        let bound = null;
        return function initTabDrag() {
            if (bound || !window.TabDrag || typeof window.TabDrag.create !== 'function')
                return;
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
        const HTMLInput = window.HTMLInputElement;
        document.addEventListener('wheel', (e) => {
            const el = e.target;
            if (!(el instanceof HTMLInput) || el.type !== 'number')
                return;
            if (document.activeElement === el)
                return;
            e.preventDefault();
        }, { passive: false });
    }
    let updateAvailUnsub = null;
    function bindUpdateAvailable(d) {
        if (!d || !d.isDesktop)
            return;
        if (typeof updateAvailUnsub === 'function') {
            try {
                updateAvailUnsub();
            }
            catch (e) { }
        }
        updateAvailUnsub = d.on(d.Channels.CHANNELS.UPDATE.AVAILABLE, (p) => {
            if (!p || !p.latest)
                return;
            try {
                d.toast(d.t('update.availableToast', { v: p.latest }), 'success', 6000);
            }
            catch (e) { /* 提示失败不影响任何功能 */ }
        });
    }
    window.AppExtras = {
        applyLiteMode, mountTitlebar, mountJobIndicatorHost, mountInputHub, init,
        ensureLangReady, applyLangWhenReady, bindDropOps, createPostBoot, whenLazy,
        createTabDrag, installNumberWheelGuard, bindUpdateAvailable,
    };
})();
