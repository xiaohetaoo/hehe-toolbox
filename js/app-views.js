(function (root) {
    'use strict';
    function createAppViews(ctx) {
        const { window, document, T, R, state, Prefs, div, h, icon, iconLg, makeButtonLike, toolVisible, openTool, showView, MD, MN, MI, TN, TD, isDangerTool, isDangerEnabled, highlightHit: _highlightHit, isEnterCommit, invoke, Channels, isDesktop, setThemeAttr, prefsFromBroadcast, toast, IS_STANDALONE, bootParams, getBreadcrumbEl } = ctx;
        async function changeTheme(mode, origin) {
            const apply = async () => {
                try {
                    await invoke(Channels.CHANNELS.STORE.SET, 'settings.theme', mode);
                    prefsFromBroadcast.theme = false;
                    if (isDesktop) {
                        try {
                            const isDark = await invoke(Channels.CHANNELS.APP.SET_THEME, mode);
                            setThemeAttr(typeof isDark === 'boolean' ? (isDark ? 'dark' : 'light') : mode);
                        }
                        catch (e) {
                            setThemeAttr(mode);
                        }
                    }
                    else {
                        setThemeAttr(mode);
                    }
                }
                catch (e) {
                    toast(T('app.themeFail', { err: window.api.errText(e) }), 'error');
                }
            };
            const doc = document;
            const supportsVT = typeof doc.startViewTransition === 'function' && !!origin;
            if (!supportsVT || !doc.startViewTransition || !origin) {
                await apply();
                return;
            }
            try {
                const vt = doc.startViewTransition(apply);
                await vt.ready.then(() => {
                    const x = origin.x, y = origin.y;
                    const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
                    document.documentElement.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] }, { duration: 420, easing: 'ease-in-out', pseudoElement: '::view-transition-new(root)' });
                }).catch(() => { });
                await vt.updateCallbackDone.catch(() => { });
            }
            catch (e) {
                await apply();
            }
        }
        function searchResultRow(t, q) {
            const mod = R.MODULES.find(m => m.id === t.module);
            const row = div('search-result');
            const main = div('sr-main');
            main.appendChild(icon(t.icon || 'tool'));
            main.appendChild(h('span', { class: 'sr-name', html: _highlightHit(TN(t), q, window.ui.escapeHtml) }));
            if (isDangerTool(t.id))
                main.appendChild(h('span', { class: 'sr-danger' }, isDangerEnabled(t.id) ? T('badge.danger') : T('badge.disabled')));
            main.appendChild(h('span', { class: 'sr-module' }, mod ? MN(mod) : ''));
            row.appendChild(main);
            row.appendChild(h('span', { class: 'sr-desc', title: TD(t) }, TD(t)));
            makeButtonLike(row, TN(t) + (mod ? '（' + MN(mod) + '）' : ''));
            if (window.LazyLib)
                window.LazyLib.attachPreload(row, t);
            return row;
        }
        function renderBreadcrumb() {
            const bc = getBreadcrumbEl();
            if (!bc)
                return;
            bc.innerHTML = '';
            const v = state.view;
            if (IS_STANDALONE) {
                const tb = R.get(bootParams.tool || '');
                bc.appendChild(div('bc-node bc-current', tb ? TN(tb) : (bootParams.tool || '')));
                return;
            }
            const trail = buildBreadcrumbTrail(v);
            trail.forEach((node, i) => appendCrumbNode(node, i, trail, v));
        }
        function buildBreadcrumbTrail(v) {
            const trail = [];
            trail.push({ text: T('nav.home'), go: () => showView({ type: 'home' }) });
            if (v.type === 'module') {
                const m = R.MODULES.find(x => x.id === v.moduleId);
                if (m)
                    trail.push({ text: MN(m), go: () => showView({ type: 'module', moduleId: m.id }) });
            }
            else if (v.type === 'tool') {
                const t = R.get(v.toolId || '');
                const m = t && R.MODULES.find(x => x.id === t.module);
                if (m)
                    trail.push({ text: MN(m), go: () => showView({ type: 'module', moduleId: m.id }) });
                if (t)
                    trail.push({ text: TN(t), go: null });
            }
            else if (v.type === 'fav') {
                trail.push({ text: T('nav.favorites'), go: null });
            }
            else if (v.type === 'settings') {
                trail.push({ text: T('settings.title'), go: null });
            }
            else if (v.type === 'about') {
                trail.push({ text: T('settings.title'), go: () => showView({ type: 'settings' }) });
                trail.push({ text: T('settings.about'), go: null });
            }
            return trail;
        }
        function crumbGoFor(node, i, trail, v) {
            const last = i === trail.length - 1;
            const previous = i > 0 ? trail[i - 1] : null;
            let go = node.go || (last && previous ? previous.go : null);
            if (go && i === 0 && v.type === 'home')
                go = null;
            return { last, previous, go };
        }
        function appendCrumbNode(node, i, trail, v) {
            const { last, previous, go } = crumbGoFor(node, i, trail, v);
            const bc = getBreadcrumbEl();
            if (!bc)
                return;
            if (i > 0)
                bc.appendChild(h('span', { class: 'bc-sep' }, '/'));
            const cls = 'bc-node' + (last ? ' bc-current' : '') + (go ? ' bc-link' : '');
            const title = go && last && previous ? T('nav.backTo', { name: previous.text }) : null;
            const el = h('span', {
                class: cls,
                title,
                onclick: go ? (e) => { e.preventDefault(); go(); } : null
            }, node.text);
            if (go) {
                el.setAttribute('role', 'link');
                el.setAttribute('tabindex', '0');
                el.addEventListener('keydown', (e) => {
                    const ke = e;
                    if (ke.key === 'Enter') {
                        ke.preventDefault();
                        go();
                    }
                });
            }
            bc.appendChild(el);
        }
        function nearbyTools(raw, limit) {
            const q = String(raw || '').toLowerCase().replace(/\s+/g, '');
            const max = Math.max(3, Math.min(limit || 5, 5));
            const all = (R.all || []).filter(toolVisible);
            if (!q)
                return all.slice(0, max);
            const bigrams = [];
            for (let i = 0; i < q.length - 1; i++)
                bigrams.push(q.slice(i, i + 2));
            const scored = [];
            all.forEach((t) => {
                const hay = [t.name, t.nameEn, t.desc, t.descEn, t.id, Array.isArray(t.keywords) ? t.keywords.join(' ') : ''].join(' ').toLowerCase().replace(/\s+/g, '');
                let score = 0;
                if (hay.includes(q))
                    score += 30;
                for (const b of bigrams)
                    if (hay.includes(b))
                        score += 6;
                const seen = new Set();
                for (const c of q) {
                    if (!seen.has(c) && hay.includes(c)) {
                        score += 2;
                        seen.add(c);
                    }
                }
                if (score > 0)
                    scored.push({ t, score });
            });
            scored.sort((a, b) => b.score - a.score);
            const out = scored.slice(0, max).map(x => x.t);
            if (out.length < 3) {
                for (const t of all) {
                    if (out.length >= 3)
                        break;
                    if (!out.includes(t))
                        out.push(t);
                }
            }
            return out.slice(0, max);
        }
        function renderHome(page) {
            const HB = window.HolidayBanner;
            if (HB)
                HB.mount(page);
            else if (window.LazyLib)
                window.LazyLib.ensure('holidayBanner').then(() => {
                    const HB2 = window.HolidayBanner;
                    if (page.isConnected !== false && HB2)
                        HB2.mount(page);
                }).catch(() => { });
            const hero = div('home-hero');
            const heroTop = div('home-hero-top');
            heroTop.appendChild(h('h1', null, T('app.name')));
            heroTop.appendChild(h('p', null, T('app.tagline', { n: (R.all ? R.all.length : 0) })));
            hero.appendChild(heroTop);
            const hs = div('home-search');
            hs.setAttribute('role', 'search');
            const inp = h('input', {
                class: 'hs-input',
                type: 'search',
                placeholder: T('search.placeholder'),
                autocomplete: 'off',
                spellcheck: 'false',
                'aria-label': T('search.aria'),
                'aria-describedby': 'hs-hint'
            });
            hs.appendChild(h('span', { class: 'hs-icon' }, icon('search', 'icon-lg')));
            hs.appendChild(inp);
            hs.appendChild(h('span', { class: 'hs-kbd', id: 'hs-hint' }, 'Ctrl K'));
            hero.appendChild(hs);
            const results = div('home-results');
            hero.appendChild(results);
            page.appendChild(hero);
            const browse = div('home-browse');
            const guideSlot = div('home-guide-slot');
            browse.appendChild(guideSlot);
            const mountGuide = () => {
                const HomeGuide = window.HomeGuide;
                if (!HomeGuide || typeof HomeGuide.mount !== 'function')
                    return false;
                if (guideSlot.isConnected === false)
                    return true;
                HomeGuide.mount(guideSlot);
                return true;
            };
            if (!mountGuide()) {
                const LazyLib = window.LazyLib;
                if (LazyLib && typeof LazyLib.ensure === 'function') {
                    Promise.resolve(LazyLib.ensure('homeGuide')).then(() => { mountGuide(); }).catch(() => { });
                }
            }
            let hlIndex = -1;
            let current = [];
            let pointerMoved = false;
            let pointerMovedListener = null;
            const markPointerMoved = () => { pointerMoved = true; pointerMovedListener = null; };
            let lastQuery = null;
            function armPointerMoved() {
                if (pointerMovedListener) {
                    window.removeEventListener('mousemove', pointerMovedListener);
                }
                pointerMovedListener = markPointerMoved;
                window.addEventListener('mousemove', markPointerMoved, { once: true, passive: true });
            }
            armPointerMoved();
            let intentLoading = null;
            function ensureIntentSearch(queryText) {
                if (window.IntentCatalog || intentLoading)
                    return;
                if (!window.LazyLib || typeof window.LazyLib.ensure !== 'function')
                    return;
                intentLoading = Promise.resolve(window.LazyLib.ensure('intentSearch')).then(() => {
                    intentLoading = null;
                    if (inp.value.trim() === queryText)
                        renderResults();
                }).catch(() => { intentLoading = null; });
            }
            function intentMatchesOf(queryText) {
                if (queryText.length < 2 || !window.IntentCatalog || !window.IntentUI)
                    return [];
                try {
                    return window.IntentCatalog.search ? window.IntentCatalog.search(queryText, 3) : [];
                }
                catch (e) {
                    return [];
                }
            }
            function appendIntentSection(queryText, matches) {
                if (!matches.length || !window.IntentUI)
                    return;
                window.IntentUI.renderMatches(results, matches, { compact: true, query: queryText });
            }
            function renderResults() {
                const q = inp.value;
                lastQuery = q;
                results.innerHTML = '';
                hlIndex = -1;
                pointerMoved = false;
                armPointerMoved();
                current = q.trim() ? R.search(q).filter(toolVisible) : [];
                if (!q.trim()) {
                    results.classList.remove('show');
                    browse.classList.remove('hidden');
                    return;
                }
                results.classList.add('show');
                browse.classList.add('hidden');
                const queryText = q.trim();
                ensureIntentSearch(queryText);
                const intentMatches = intentMatchesOf(queryText);
                if (!current.length) {
                    if (intentMatches.length) {
                        appendIntentSection(queryText, intentMatches);
                        results.appendChild(div('hs-keyhint', T('search.keyHint')));
                        return;
                    }
                    const near = nearbyTools(q.trim(), 5);
                    const emptyBody = div('');
                    emptyBody.appendChild(div('hs-empty-title', T('search.empty', { q: q.trim() })));
                    emptyBody.appendChild(div('hs-empty-tip', T('search.emptyTip')));
                    if (near.length) {
                        const nearWrap = div('hs-near');
                        nearWrap.appendChild(div('hs-near-title', T('search.nearTitle')));
                        const nearList = div('hs-near-list');
                        near.forEach((t) => {
                            const row = div('near-tool', icon(t.icon || 'tool'), h('span', null, TN(t)));
                            makeButtonLike(row, TN(t));
                            row.addEventListener('click', () => openTool(t.id));
                            nearList.appendChild(row);
                        });
                        nearWrap.appendChild(nearList);
                        emptyBody.appendChild(nearWrap);
                    }
                    emptyBody.appendChild(div('hs-keyhint', T('search.keyHint')));
                    results.appendChild(div('hs-empty', h('span', { class: 'hs-empty-icon' }, iconLg('search')), emptyBody));
                    return;
                }
                const head = div('hs-head', h('span', null, T('search.results', { n: current.length })), h('span', { class: 'hs-head-tip' }, T('search.hint')));
                results.appendChild(head);
                current.forEach((t, i) => {
                    const row = searchResultRow(t, q);
                    row.classList.add('hs-row');
                    makeButtonLike(row);
                    row.addEventListener('click', () => openTool(t.id));
                    row.addEventListener('mouseenter', () => { if (pointerMoved)
                        setHl(i, true); });
                    results.appendChild(row);
                });
                appendIntentSection(queryText, intentMatches);
            }
            function setHl(i, fromMouse) {
                if (fromMouse && hlIndex >= 0)
                    return;
                if (i === hlIndex && results.querySelectorAll('.hs-row.hl').length === 1)
                    return;
                const rows = [...results.querySelectorAll('.hs-row')];
                hlIndex = i;
                rows.forEach((el, k) => el.classList.toggle('hl', k === i));
                if (rows[i])
                    rows[i].scrollIntoView({ block: 'nearest' });
            }
            function clearSearch() {
                inp.value = '';
                renderResults();
                inp.focus();
            }
            const ui = window.ui;
            inp.addEventListener('input', ui.debounce(renderResults, 90));
            inp.addEventListener('keydown', (e) => {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    if (!current.length)
                        return;
                    const step = e.key === 'ArrowDown' ? 1 : -1;
                    setHl((hlIndex + step + current.length) % current.length);
                }
                else if (isEnterCommit(e)) {
                    e.preventDefault();
                    if (inp.value !== lastQuery)
                        renderResults();
                    const t = current[hlIndex >= 0 ? hlIndex : 0];
                    if (t)
                        openTool(t.id);
                }
                else if (e.key === 'Escape') {
                    if (inp.value) {
                        e.preventDefault();
                        clearSearch();
                    }
                    else
                        inp.blur();
                }
            });
            let recentCardEl = null;
            function saveRecentChange(prevRec, prevPin) {
                state.recents = Array.isArray(state.recents) ? state.recents : [];
                state.recentsPinned = Array.isArray(state.recentsPinned) ? state.recentsPinned : [];
                Promise.all([
                    invoke(Channels.CHANNELS.STORE.SET, 'recents', (state.recents || []).slice()),
                    invoke(Channels.CHANNELS.STORE.SET, 'recentsPinned', (state.recentsPinned || []).slice()),
                ]).catch((e) => {
                    state.recents = prevRec;
                    state.recentsPinned = prevPin;
                    renderRecentCard();
                    toast(T('home.recentSaveFail', { err: window.api.errText(e) }), 'error');
                });
            }
            function setRecentPinned(id, pin) {
                const prevRec = (state.recents || []).slice();
                const prevPin = (state.recentsPinned || []).slice();
                if (!Array.isArray(state.recents))
                    state.recents = [];
                if (!Array.isArray(state.recentsPinned))
                    state.recentsPinned = [];
                if (pin) {
                    if (!state.recents.includes(id))
                        state.recents.unshift(id);
                    state.recentsPinned = [id, ...state.recentsPinned.filter((x) => x !== id)];
                }
                else {
                    state.recentsPinned = state.recentsPinned.filter((x) => x !== id);
                }
                renderRecentCard();
                saveRecentChange(prevRec, prevPin);
            }
            function removeRecent(id) {
                const prevRec = (state.recents || []).slice();
                const prevPin = (state.recentsPinned || []).slice();
                state.recents = (state.recents || []).filter((x) => x !== id);
                state.recentsPinned = (state.recentsPinned || []).filter((x) => x !== id);
                renderRecentCard();
                saveRecentChange(prevRec, prevPin);
            }
            function openRecentMenu(t, x, y) {
                const pinned = Array.isArray(state.recentsPinned) && state.recentsPinned.includes(t.id);
                const items = [
                    { label: T(pinned ? 'home.unpin' : 'home.pin'), run: () => setRecentPinned(t.id, !pinned) },
                    { label: T('home.removeRecent'), danger: true, run: () => removeRecent(t.id) },
                ];
                const CM = window.CardMenu;
                if (CM && typeof CM.openMenu === 'function')
                    CM.openMenu(x, y, items);
            }
            function renderRecentCard() {
                if (recentCardEl && recentCardEl.parentNode)
                    recentCardEl.parentNode.removeChild(recentCardEl);
                recentCardEl = null;
                const recentCap = Prefs.get('recentLimit');
                if (!Array.isArray(state.recents))
                    state.recents = [];
                const baseRecent = state.recents.slice(0, recentCap);
                const recList = state.recents;
                const pinList = Array.isArray(state.recentsPinned) ? state.recentsPinned : [];
                const inRecent = new Set(recList);
                const ordered = [...pinList.filter((id) => inRecent.has(id)), ...baseRecent.filter((id) => !pinList.includes(id))];
                const recents = (recentCap > 0 ? ordered.slice(0, recentCap) : []).map((id) => R.get(id)).filter(toolVisible);
                if (!recents.length)
                    return;
                const card = div('card home-recent');
                card.appendChild(div('card-title', icon('clock'), T('home.recent')));
                const row = div('recent-row');
                recents.forEach((t) => {
                    const pinned = pinList.includes(t.id);
                    const chip = div('recent-chip' + (pinned ? ' pinned' : ''));
                    const openBtn = h('button', { type: 'button', class: 'recent-open', onclick: () => openTool(t.id) }, icon(t.icon || 'tool'), h('span', null, TN(t)));
                    openBtn.title = T('home.recentChipTip', { name: TN(t) });
                    const more = h('button', { type: 'button', class: 'recent-more', 'aria-label': T('home.recentMenu', { name: TN(t) }) }, '⋯');
                    more.addEventListener('click', (e) => {
                        e.stopPropagation();
                        const r = more.getBoundingClientRect();
                        openRecentMenu(t, r.left, r.bottom + 2);
                    });
                    chip.addEventListener('contextmenu', (e) => { e.preventDefault(); openRecentMenu(t, e.clientX, e.clientY); });
                    chip.addEventListener('keydown', (e) => {
                        const ke = e;
                        if (ke.key === 'ContextMenu' || (ke.shiftKey && ke.key === 'F10')) {
                            ke.preventDefault();
                            const r = chip.getBoundingClientRect();
                            openRecentMenu(t, r.left, r.bottom);
                        }
                    });
                    chip.appendChild(openBtn);
                    chip.appendChild(more);
                    row.appendChild(chip);
                });
                card.appendChild(row);
                recentCardEl = card;
                browse.insertBefore(card, guideSlot.nextSibling);
            }
            renderRecentCard();
            const sec = div('card');
            sec.appendChild(div('card-title', icon('grid'), T('home.categories')));
            sec.appendChild(div('home-cats', ...R.MODULES.map(m => {
                const count = R.byModule(m.id).filter(toolVisible).length;
                const c = div('home-cat');
                makeButtonLike(c);
                c.title = MD(m);
                c.appendChild(h('span', { class: 'hc-icon' }, iconLg(m.icon || 'tool')));
                c.appendChild(h('span', { class: 'hc-name' }, MN(m)));
                c.appendChild(h('span', { class: 'hc-count' }, String(count)));
                const intro = MI(m);
                if (intro) {
                    const first = String(intro).split(/[。；;]|\.[ ]/)[0];
                    c.appendChild(h('span', { class: 'hc-intro' }, first));
                }
                c.addEventListener('click', () => showView({ type: 'module', moduleId: m.id }));
                return c;
            })));
            browse.appendChild(sec);
            page.appendChild(browse);
            renderResults();
        }
        function fillPendingClipText(page, text) {
            const ta = (page.querySelector('textarea:not(.readonly)') || page.querySelector('textarea'));
            if (!ta)
                return;
            ta.value = text;
            try {
                ta.dispatchEvent(new Event('input', { bubbles: false }));
            }
            catch (e) { }
            ta.focus();
            try {
                ta.setSelectionRange(ta.value.length, ta.value.length);
            }
            catch (e) { }
        }
        function routePendingClipImage(page, toolId, dataUrl) {
            const api = window.api;
            const Ch = window.Channels && window.Channels.CHANNELS;
            if (!api || !Ch || !Ch.CLIP || !Ch.CLIP.SAVE_IMAGE)
                return;
            api.invoke(Ch.CLIP.SAVE_IMAGE, dataUrl).then((r) => {
                if (!r || !r.path)
                    return;
                const el = page.querySelector('.picker'), picker = el && el.__picker;
                if (!picker || !picker.consumePendingDrop) {
                    try {
                        api.invoke(Ch.CLIP.REMOVE_IMAGES, [r.path]).catch(() => { });
                    }
                    catch (e) { }
                    return;
                }
                const m = /\.([a-z0-9]+)$/i.exec(String(r.path));
                window.__pendingDrop = { paths: [r.path], exts: [m ? m[1].toLowerCase() : 'png'], at: Date.now() };
                setTimeout(() => {
                    try {
                        if (picker.routePending)
                            picker.routePending();
                        else
                            picker.consumePendingDrop(toolId);
                    }
                    catch (e) { /* 交接失败不影响主功能 */ }
                }, 0);
            }).catch(() => { });
        }
        function consumePendingClip(page, toolId) {
            try {
                const p = window.ClipActions && window.ClipActions.takePendingClip
                    ? window.ClipActions.takePendingClip(toolId, 30000) : null;
                if (!p)
                    return;
                if (p.text)
                    fillPendingClipText(page, p.text);
                if (p.dataUrl)
                    routePendingClipImage(page, toolId, p.dataUrl);
            }
            catch (e) { /* 交接失败不影响工具主功能 */ }
        }
        return { changeTheme, searchResultRow, renderBreadcrumb, renderHome, consumePendingClip };
    }
    root.AppViews = { create: createAppViews };
})((typeof window !== 'undefined' ? window : globalThis));
