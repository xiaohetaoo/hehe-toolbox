(function (root) {
    'use strict';
    function createTabDrag(ctx) {
        const { state, renderTabs, invoke, Channels, T, TN, R, toast, icon, div, h, requestAnimationFrame } = ctx;
        const document = ctx.document;
        const TAB_DRAG_THRESHOLD = 40;
        const TAB_REORDER_THRESHOLD = 6;
        async function captureContentThumb() {
            try {
                const el = document.querySelector('.content');
                if (!el)
                    return null;
                const r = el.getBoundingClientRect();
                if (r.width < 20 || r.height < 20)
                    return null;
                const url = await invoke(Channels.CHANNELS.WIN.THUMBNAIL, {
                    x: r.left, y: r.top, width: r.width, height: r.height,
                });
                return typeof url === 'string' && url.indexOf('data:') === 0 ? url : null;
            }
            catch (e) {
                return null;
            }
        }
        let dragGhostEl = null;
        function ensureDragGhost() {
            if (dragGhostEl && dragGhostEl.isConnected)
                return dragGhostEl;
            dragGhostEl = div('tab-drag-ghost');
            dragGhostEl.style.display = 'none';
            document.body.appendChild(dragGhostEl);
            return dragGhostEl;
        }
        function hideDragGhost() {
            if (dragGhostEl) {
                dragGhostEl.style.display = 'none';
                dragGhostEl.innerHTML = '';
            }
        }
        let dropMarkerEl = null;
        function ensureDropMarker() {
            if (dropMarkerEl && dropMarkerEl.isConnected)
                return dropMarkerEl;
            dropMarkerEl = div('tab-drop-marker');
            dropMarkerEl.style.display = 'none';
            document.body.appendChild(dropMarkerEl);
            return dropMarkerEl;
        }
        function hideDropMarker() {
            if (dropMarkerEl) {
                dropMarkerEl.style.display = 'none';
            }
        }
        function computeDropTarget(bar, movingId, clientX) {
            const tabs = [...bar.querySelectorAll('.tab')].filter((el) => el.dataset.toolId !== movingId);
            const rects = tabs.map((el) => {
                const r = el.getBoundingClientRect();
                const he = el;
                return { id: (he.dataset && he.dataset.toolId) || '', left: r.left, right: r.right,
                    width: (typeof r.width === 'number') ? r.width : (r.right - r.left) };
            });
            const barLeft = bar.getBoundingClientRect().left;
            const TO = (typeof window !== 'undefined' && root.TabOrder)
                || (typeof globalThis !== 'undefined' && globalThis.TabOrder) || null;
            const out = TO
                ? TO.computeDropTarget(rects, clientX, barLeft)
                : { index: rects.length, x: barLeft + 16 };
            return { index: out.index, beforeEl: tabs[out.index] || null, x: out.x };
        }
        function showDropMarker(bar, x) {
            const marker = ensureDropMarker();
            const r = bar.getBoundingClientRect();
            marker.style.position = 'fixed';
            marker.style.left = x + 'px';
            marker.style.top = r.top + 'px';
            marker.style.height = r.height + 'px';
            marker.style.display = '';
        }
        function reorderTabs(movingId, targetIndex) {
            const from = state.tabs.indexOf(movingId);
            if (from < 0)
                return false;
            const to = Math.max(0, Math.min(targetIndex, state.tabs.length - 1));
            if (from === to)
                return false;
            state.tabs.splice(from, 1);
            state.tabs.splice(to, 0, movingId);
            return true;
        }
        function attachTabDragDelegation(bar) {
            if (!bar || bar.__heheTabDrag)
                return null;
            bar.__heheTabDrag = true;
            function tabDragOutsideOf(e, barRect, adx, ady) {
                const dxOutLeft = e.clientX < barRect.left;
                const dxOutRight = e.clientX > barRect.right;
                const outVert = e.clientY < barRect.top || e.clientY > barRect.bottom;
                const outside = dxOutLeft || dxOutRight || outVert;
                const horizontalOut = (dxOutLeft || dxOutRight) && adx > TAB_REORDER_THRESHOLD;
                const verticalOut = outVert && ady > TAB_DRAG_THRESHOLD;
                return outside ? (horizontalOut || verticalOut) : (ady > TAB_DRAG_THRESHOLD && ady > adx * 2);
            }
            let dragState = null;
            let rafPending = false;
            let lastX = 0, lastY = 0;
            let swallowClickUntil = 0;
            const onClickCapture = (e) => {
                if (!swallowClickUntil)
                    return;
                const eat = Date.now() <= swallowClickUntil;
                swallowClickUntil = 0;
                if (eat) {
                    e.stopPropagation();
                    e.preventDefault();
                }
            };
            const applyGhostPos = () => {
                rafPending = false;
                if (!dragState || !dragGhostEl || dragGhostEl.style.display === 'none')
                    return;
                dragGhostEl.style.transform = 'translate3d(' + (lastX + 14) + 'px,' + (lastY + 14) + 'px,0)';
            };
            const scheduleGhostPos = (x, y) => {
                lastX = x;
                lastY = y;
                if (rafPending)
                    return;
                rafPending = true;
                requestAnimationFrame(applyGhostPos);
            };
            const clearVisual = (st) => {
                const tabEl = st && st.tabEl;
                if (tabEl) {
                    tabEl.classList.remove('tab-drag-out');
                    tabEl.classList.remove('tab-reorder');
                }
                if (!tabEl && bar && typeof bar.querySelectorAll === 'function') {
                    for (const el of bar.querySelectorAll('.tab')) {
                        el.classList.remove('tab-drag-out');
                        el.classList.remove('tab-reorder');
                    }
                }
                hideDragGhost();
                hideDropMarker();
                bar.classList.remove('dragging');
            };
            const onDown = (e) => {
                if (e.button !== 0)
                    return;
                swallowClickUntil = 0;
                const target = e.target;
                const tab = target.closest && target.closest('.tab');
                if (!tab)
                    return;
                if (target.closest('.tab-close'))
                    return;
                dragState = {
                    toolId: tab.dataset.toolId || '',
                    tabEl: tab,
                    startX: e.clientX,
                    startY: e.clientY,
                    out: false,
                    reorder: false,
                    targetIndex: 0,
                    ghostReady: false,
                    pointerId: e.pointerId,
                };
                try {
                    tab.setPointerCapture(e.pointerId);
                }
                catch (err) { /* 合成事件不支持，忽略 */ }
            };
            function paintTabGhost(ghost, st, url, x, y) {
                ghost.innerHTML = '';
                if (!url) {
                    const t = R.get(st.toolId);
                    ghost.appendChild(div('tab-drag-ghost-fallback', t ? icon(t.icon, 'icon-lg') : null, t ? TN(t) : (st.toolId || '')));
                }
                else {
                    ghost.appendChild(h('img', { src: url, alt: '' }));
                }
                ghost.style.transform = 'translate3d(' + (x + 14) + 'px,' + (y + 14) + 'px,0)';
                ghost.style.display = '';
                ghost.classList.add('show');
                scheduleGhostPos(x, y);
            }
            function updateTabReorder(st, e, adx, ady) {
                const movingHorizontally = adx > TAB_REORDER_THRESHOLD && adx > ady;
                if (movingHorizontally) {
                    st.reorder = true;
                    st.tabEl.classList.add('tab-reorder');
                    bar.classList.add('dragging');
                    const target = computeDropTarget(bar, st.toolId, e.clientX);
                    st.targetIndex = target.index;
                    showDropMarker(bar, target.x);
                }
                else if (st.reorder) {
                    st.reorder = false;
                    st.tabEl.classList.remove('tab-reorder');
                    hideDropMarker();
                }
            }
            const onMove = (e) => {
                if (!dragState || e.pointerId !== dragState.pointerId)
                    return;
                const st = dragState;
                const dx = e.clientX - st.startX;
                const dy = e.clientY - st.startY;
                const adx = Math.abs(dx), ady = Math.abs(dy);
                const nowOut = tabDragOutsideOf(e, bar.getBoundingClientRect(), adx, ady);
                if (nowOut !== st.out) {
                    st.out = nowOut;
                    st.tabEl.classList.toggle('tab-drag-out', nowOut);
                    if (nowOut) {
                        st.reorder = false;
                        st.tabEl.classList.remove('tab-reorder');
                        hideDropMarker();
                        bar.classList.add('dragging');
                        const ghost = ensureDragGhost();
                        if (!st.ghostReady) {
                            st.ghostReady = true;
                            captureContentThumb().then((url) => {
                                if (dragState !== st || !st.out)
                                    return;
                                paintTabGhost(ghost, st, url, lastX || e.clientX, lastY || e.clientY);
                            });
                        }
                    }
                    else {
                        hideDragGhost();
                        bar.classList.remove('dragging');
                        st.ghostReady = false;
                    }
                }
                if (!st.out)
                    updateTabReorder(st, e, adx, ady);
                if (st.out)
                    scheduleGhostPos(e.clientX, e.clientY);
            };
            const finish = (e) => {
                if (!dragState || (e && e.pointerId !== dragState.pointerId))
                    return;
                const st = dragState;
                dragState = null;
                clearVisual(st);
                if (!st.toolId)
                    return;
                if (st.out || st.reorder)
                    swallowClickUntil = Date.now() + 400;
                if (st.out) {
                    invoke(Channels.CHANNELS.APP.OPEN_TOOL_WINDOW, st.toolId).catch((err) => {
                        toast(err && root.api ? root.api.errText(err) : T('app.windowFail'), 'error');
                    });
                    return;
                }
                if (!st.reorder)
                    return;
                const from = state.tabs.indexOf(st.toolId);
                const changed = reorderTabs(st.toolId, st.targetIndex);
                if (!changed)
                    return;
                void from;
                renderTabs();
            };
            const onCancel = (e) => {
                if (!dragState || (e && e.pointerId !== dragState.pointerId))
                    return;
                const st = dragState;
                dragState = null;
                clearVisual(st);
            };
            bar.addEventListener('pointerdown', onDown);
            bar.addEventListener('click', onClickCapture, true);
            document.addEventListener('pointermove', onMove);
            document.addEventListener('pointerup', finish);
            document.addEventListener('pointercancel', onCancel);
            return function unsubTabDrag() {
                try {
                    bar.removeEventListener('pointerdown', onDown);
                }
                catch (e) { }
                try {
                    bar.removeEventListener('click', onClickCapture, true);
                }
                catch (e) { }
                document.removeEventListener('pointermove', onMove);
                document.removeEventListener('pointerup', finish);
                document.removeEventListener('pointercancel', onCancel);
                try {
                    delete bar.__heheTabDrag;
                }
                catch (e) {
                    bar.__heheTabDrag = false;
                }
                const st = dragState;
                dragState = null;
                clearVisual(st);
            };
        }
        return { attachTabDragDelegation, computeDropTarget, reorderTabs, captureContentThumb, ensureDragGhost, hideDragGhost };
    }
    root.TabDrag = { create: createTabDrag };
})((typeof window !== 'undefined' ? window : globalThis));
