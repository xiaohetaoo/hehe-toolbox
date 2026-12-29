/* 标签栏拖拽：左右重排 / 拖出成独立窗口（TypeScript 源）。 */
interface TabDragRoot {
  api?: { errText: (e: unknown) => string };
  TabOrder?: { computeDropTarget: (rects: Array<{ id: string; left: number; right: number; width: number }>, x: number, barLeft: number) => { index: number; x: number } };
  TabDrag?: unknown;
}
(function (root: TabDragRoot) {
  'use strict';
  interface TabDragCtx {
    state: { tabs: string[] };
    renderTabs: () => void;
    invoke: (ch: string, ...args: unknown[]) => Promise<unknown>;
    Channels: { CHANNELS: { APP: { OPEN_TOOL_WINDOW: string }; WIN: { THUMBNAIL: string } } };
    T: (k: string) => string;
    TN: (t: unknown) => string;
    R: { get: (id: string) => { icon: string; name?: string } | undefined };
    toast: (msg: string, type?: string, ms?: number) => void;
    icon: (name: string, cls?: string) => HTMLElement;
    div: (cls?: string, ...children: unknown[]) => HTMLElement;
    h: (tag: string, attrs?: Record<string, unknown>, ...children: unknown[]) => HTMLElement;
    requestAnimationFrame: (cb: () => void) => number;
    document: Document & { body: HTMLElement };
  }
  function createTabDrag(ctx: TabDragCtx): {
    attachTabDragDelegation: (bar: (HTMLElement & { __heheTabDrag?: boolean }) | null) => (() => void) | null;
    computeDropTarget: (bar: HTMLElement, movingId: string, clientX: number) => { index: number; beforeEl: Element | null; x: number };
    reorderTabs: (movingId: string, targetIndex: number) => boolean;
    captureContentThumb: () => Promise<string | null>;
    ensureDragGhost: () => HTMLElement;
    hideDragGhost: () => void;
  } {
    const { state, renderTabs, invoke, Channels, T, TN, R, toast, icon, div, h, requestAnimationFrame } = ctx;
    const document = ctx.document;
    const TAB_DRAG_THRESHOLD = 40;
    const TAB_REORDER_THRESHOLD = 6;

    async function captureContentThumb(): Promise<string | null> {
      try {
        const el = document.querySelector('.content');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        if (r.width < 20 || r.height < 20) return null;
        const url = await invoke(Channels.CHANNELS.WIN.THUMBNAIL, {
          x: r.left, y: r.top, width: r.width, height: r.height,
        });
        return typeof url === 'string' && url.indexOf('data:') === 0 ? url : null;
      } catch (e) {
        return null;
      }
    }

    let dragGhostEl: HTMLElement | null = null;
    function ensureDragGhost(): HTMLElement {
      if (dragGhostEl && dragGhostEl.isConnected) return dragGhostEl;
      dragGhostEl = div('tab-drag-ghost');
      dragGhostEl.style.display = 'none';
      document.body.appendChild(dragGhostEl);
      return dragGhostEl;
    }
    function hideDragGhost(): void {
      if (dragGhostEl) { dragGhostEl.style.display = 'none'; dragGhostEl.innerHTML = ''; }
    }

    let dropMarkerEl: HTMLElement | null = null;
    function ensureDropMarker(): HTMLElement {
      if (dropMarkerEl && dropMarkerEl.isConnected) return dropMarkerEl;
      dropMarkerEl = div('tab-drop-marker');
      dropMarkerEl.style.display = 'none';
      document.body.appendChild(dropMarkerEl);
      return dropMarkerEl;
    }
    function hideDropMarker(): void {
      if (dropMarkerEl) { dropMarkerEl.style.display = 'none'; }
    }

    function computeDropTarget(bar: HTMLElement, movingId: string, clientX: number): { index: number; beforeEl: Element | null; x: number } {
      const tabs = [...bar.querySelectorAll('.tab')].filter((el) => (el as HTMLElement).dataset.toolId !== movingId);
      const rects = tabs.map((el) => {
        const r = el.getBoundingClientRect();
        const he = el as HTMLElement;
        return { id: (he.dataset && he.dataset.toolId) || '', left: r.left, right: r.right,
          width: (typeof r.width === 'number') ? r.width : (r.right - r.left) };
      });
      const barLeft = bar.getBoundingClientRect().left;
      const TO = (typeof window !== 'undefined' && root.TabOrder)
        || (typeof globalThis !== 'undefined' && (globalThis as unknown as TabDragRoot).TabOrder) || null;
      const out = TO
        ? TO.computeDropTarget(rects, clientX, barLeft)
        : { index: rects.length, x: barLeft + 16 };
      return { index: out.index, beforeEl: tabs[out.index] || null, x: out.x };
    }

    function showDropMarker(bar: HTMLElement, x: number): void {
      const marker = ensureDropMarker();
      const r = bar.getBoundingClientRect();
      marker.style.position = 'fixed';
      marker.style.left = x + 'px';
      marker.style.top = r.top + 'px';
      marker.style.height = r.height + 'px';
      marker.style.display = '';
    }

    function reorderTabs(movingId: string, targetIndex: number): boolean {
      const from = state.tabs.indexOf(movingId);
      if (from < 0) return false;
      const to = Math.max(0, Math.min(targetIndex, state.tabs.length - 1));
      if (from === to) return false;
      state.tabs.splice(from, 1);
      state.tabs.splice(to, 0, movingId);
      return true;
    }

    function attachTabDragDelegation(bar: (HTMLElement & { __heheTabDrag?: boolean }) | null): (() => void) | null {
      if (!bar || bar.__heheTabDrag) return null;
      bar.__heheTabDrag = true;

      function tabDragOutsideOf(e: PointerEvent, barRect: DOMRect, adx: number, ady: number): boolean {
        const dxOutLeft = e.clientX < barRect.left;
        const dxOutRight = e.clientX > barRect.right;
        const outVert = e.clientY < barRect.top || e.clientY > barRect.bottom;
        const outside = dxOutLeft || dxOutRight || outVert;
        const horizontalOut = (dxOutLeft || dxOutRight) && adx > TAB_REORDER_THRESHOLD;
        const verticalOut = outVert && ady > TAB_DRAG_THRESHOLD;
        return outside ? (horizontalOut || verticalOut) : (ady > TAB_DRAG_THRESHOLD && ady > adx * 2);
      }

      interface DragState {
        toolId: string; tabEl: HTMLElement; startX: number; startY: number; out: boolean; reorder: boolean;
        targetIndex: number; ghostReady: boolean; pointerId: number;
      }
      let dragState: DragState | null = null;
      let rafPending = false;
      let lastX = 0, lastY = 0;

      let swallowClickUntil = 0;
      const onClickCapture = (e: Event): void => {
        if (!swallowClickUntil) return;
        const eat = Date.now() <= swallowClickUntil; swallowClickUntil = 0;
        if (eat) { e.stopPropagation(); e.preventDefault(); }
      };
      const applyGhostPos = (): void => {
        rafPending = false;
        if (!dragState || !dragGhostEl || dragGhostEl.style.display === 'none') return;
        dragGhostEl.style.transform = 'translate3d(' + (lastX + 14) + 'px,' + (lastY + 14) + 'px,0)';
      };
      const scheduleGhostPos = (x: number, y: number): void => {
        lastX = x; lastY = y;
        if (rafPending) return;
        rafPending = true;
        requestAnimationFrame(applyGhostPos);
      };

      const clearVisual = (st: DragState | null): void => {
        const tabEl = st && st.tabEl;
        if (tabEl) {
          tabEl.classList.remove('tab-drag-out');
          tabEl.classList.remove('tab-reorder');
        }
        if (!tabEl && bar && typeof bar!.querySelectorAll === 'function') {
          for (const el of bar!.querySelectorAll('.tab')) {
            el.classList.remove('tab-drag-out');
            el.classList.remove('tab-reorder');
          }
        }
        hideDragGhost();
        hideDropMarker();
        bar!.classList.remove('dragging');
      };

      const onDown = (e: PointerEvent): void => {
        if (e.button !== 0) return;
        swallowClickUntil = 0;
        const target = e.target as HTMLElement;
        const tab = target.closest && target.closest('.tab') as HTMLElement | null;
        if (!tab) return;
        if (target.closest('.tab-close')) return;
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
        try { tab.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件不支持，忽略 */ }
      };

      function paintTabGhost(ghost: HTMLElement, st: DragState, url: string | null, x: number, y: number): void {
        ghost.innerHTML = '';
        if (!url) {
          const t = R.get(st.toolId);
          ghost.appendChild(div('tab-drag-ghost-fallback',
            t ? icon(t.icon, 'icon-lg') : null,
            t ? TN(t) : (st.toolId || '')));
        } else {
          ghost.appendChild(h('img', { src: url, alt: '' }));
        }
        ghost.style.transform = 'translate3d(' + (x + 14) + 'px,' + (y + 14) + 'px,0)';
        ghost.style.display = '';
        ghost.classList.add('show');
        scheduleGhostPos(x, y);
      }

      function updateTabReorder(st: DragState, e: PointerEvent, adx: number, ady: number): void {
        const movingHorizontally = adx > TAB_REORDER_THRESHOLD && adx > ady;
        if (movingHorizontally) {
          st.reorder = true;
          st.tabEl.classList.add('tab-reorder');
          bar!.classList.add('dragging');
          const target = computeDropTarget(bar!, st.toolId, e.clientX);
          st.targetIndex = target.index;
          showDropMarker(bar!, target.x);
        } else if (st.reorder) {
          st.reorder = false;
          st.tabEl.classList.remove('tab-reorder');
          hideDropMarker();
        }
      }

      const onMove = (e: PointerEvent): void => {
        if (!dragState || e.pointerId !== dragState.pointerId) return;
        const st = dragState;
        const dx = e.clientX - st.startX;
        const dy = e.clientY - st.startY;
        const adx = Math.abs(dx), ady = Math.abs(dy);
        const nowOut = tabDragOutsideOf(e, bar!.getBoundingClientRect(), adx, ady);

        if (nowOut !== st.out) {
          st.out = nowOut;
          st.tabEl.classList.toggle('tab-drag-out', nowOut);
          if (nowOut) {
            st.reorder = false;
            st.tabEl.classList.remove('tab-reorder');
            hideDropMarker();
            bar!.classList.add('dragging');
            const ghost = ensureDragGhost();
            if (!st.ghostReady) {
              st.ghostReady = true;
              captureContentThumb().then((url) => {
                if (dragState !== st || !st.out) return;
                paintTabGhost(ghost, st, url, lastX || e.clientX, lastY || e.clientY);
              });
            }
          } else {
            hideDragGhost();
            bar!.classList.remove('dragging');
            st.ghostReady = false;
          }
        }

        if (!st.out) updateTabReorder(st, e, adx, ady);
        if (st.out) scheduleGhostPos(e.clientX, e.clientY);
      };

      const finish = (e?: PointerEvent): void => {
        if (!dragState || (e && e.pointerId !== dragState.pointerId)) return;
        const st = dragState;
        dragState = null;
        clearVisual(st);
        if (!st.toolId) return;
        if (st.out || st.reorder) swallowClickUntil = Date.now() + 400;

        if (st.out) {
          invoke(Channels.CHANNELS.APP.OPEN_TOOL_WINDOW, st.toolId).catch((err: unknown) => {
            toast(err && root.api ? root.api.errText(err) : T('app.windowFail'), 'error');
          });
          return;
        }
        if (!st.reorder) return;

        const from = state.tabs.indexOf(st.toolId);
        const changed = reorderTabs(st.toolId, st.targetIndex);
        if (!changed) return;
        void from;
        renderTabs();
      };
      const onCancel = (e?: PointerEvent): void => {
        if (!dragState || (e && e.pointerId !== dragState.pointerId)) return;
        const st = dragState;
        dragState = null;
        clearVisual(st);
      };

      bar!.addEventListener('pointerdown', onDown as unknown as EventListener);
      bar!.addEventListener('click', onClickCapture, true);
      document.addEventListener('pointermove', onMove as unknown as EventListener);
      document.addEventListener('pointerup', finish as unknown as EventListener);
      document.addEventListener('pointercancel', onCancel as unknown as EventListener);

      return function unsubTabDrag(): void {
        try { bar!.removeEventListener('pointerdown', onDown as unknown as EventListener); } catch (e) {}
        try { bar!.removeEventListener('click', onClickCapture, true); } catch (e) {}
        document.removeEventListener('pointermove', onMove as unknown as EventListener);
        document.removeEventListener('pointerup', finish as unknown as EventListener);
        document.removeEventListener('pointercancel', onCancel as unknown as EventListener);
        try { delete bar.__heheTabDrag; } catch (e) { bar.__heheTabDrag = false; }
        const st = dragState;
        dragState = null;
        clearVisual(st);
      };
    }

    return { attachTabDragDelegation, computeDropTarget, reorderTabs, captureContentThumb, ensureDragGhost, hideDragGhost };
  }
  root.TabDrag = { create: createTabDrag };
})((typeof window !== 'undefined' ? window : globalThis) as unknown as TabDragRoot);
