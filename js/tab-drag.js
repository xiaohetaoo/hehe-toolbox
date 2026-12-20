/* 标签栏拖拽：左右重排 / 拖出成独立窗口（从 js/app.js 拆出，纯渲染层模块）。
 * 通过 createTabDrag(ctx) 注入宿主依赖，所有状态保存在该实例闭包内。 */
(function (root) {
  'use strict';
  function createTabDrag(ctx) {
    const { state, renderTabs, invoke, Channels, T, TN, R, toast, icon, div, h, requestAnimationFrame } = ctx;
    const document = ctx.document;
  const TAB_DRAG_THRESHOLD = 40;
  const TAB_REORDER_THRESHOLD = 6;

  let dragGhostEl = null;
  function ensureDragGhost() {
    if (dragGhostEl && dragGhostEl.isConnected) return dragGhostEl;
    dragGhostEl = div('tab-drag-ghost');
    dragGhostEl.style.display = 'none';
    document.body.appendChild(dragGhostEl);
    return dragGhostEl;
  }
  function hideDragGhost() {
    if (dragGhostEl) { dragGhostEl.style.display = 'none'; dragGhostEl.innerHTML = ''; }
  }

  let dropMarkerEl = null;
  function ensureDropMarker() {
    if (dropMarkerEl && dropMarkerEl.isConnected) return dropMarkerEl;
    dropMarkerEl = div('tab-drop-marker');
    dropMarkerEl.style.display = 'none';
    document.body.appendChild(dropMarkerEl);
    return dropMarkerEl;
  }
  function hideDropMarker() {
    if (dropMarkerEl) { dropMarkerEl.style.display = 'none'; }
  }

  function computeDropTarget(bar, movingId, clientX) {
    const tabs = [...bar.querySelectorAll('.tab')].filter((el) => el.dataset.toolId !== movingId);
    const rects = tabs.map((el) => {
      const r = el.getBoundingClientRect();
      /* width 缺失时用 right-left 兜底（测试桩可能不给 width），避免中线判据 NaN。 */
      return { id: (el.dataset && el.dataset.toolId) || '', left: r.left, right: r.right,
        width: (typeof r.width === 'number') ? r.width : (r.right - r.left) };
    });
    const barLeft = bar.getBoundingClientRect().left;
    const TO = (typeof window !== 'undefined' && window.TabOrder)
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
    if (from < 0) return false;
    /* targetIndex 是"去掉它之后"的下标；夹在合法范围内 */
    const to = Math.max(0, Math.min(targetIndex, state.tabs.length - 1));
    if (from === to) return false;
    state.tabs.splice(from, 1);
    state.tabs.splice(to, 0, movingId);
    return true;
  }

  function attachTabDragDelegation(bar) {
    if (!bar || bar.__heheTabDrag) return null;
    bar.__heheTabDrag = true;

    let dragState = null;
    let rafPending = false;
    let lastX = 0, lastY = 0;

    /* 拖出/重排松手后浏览器会紧跟一次 click；吞掉它，避免顺带切换标签。 */
    let swallowClickUntil = 0;
    const onClickCapture = (e) => {
      if (!swallowClickUntil) return;
      const eat = Date.now() <= swallowClickUntil; swallowClickUntil = 0;
      if (eat) { e.stopPropagation(); e.preventDefault(); }
    };
    const applyGhostPos = () => {
      rafPending = false;
      if (!dragState || !dragGhostEl || dragGhostEl.style.display === 'none') return;
      /* 偏移 14px 让预览不被指针挡住，用户能看见自己抓着的是什么 */
      dragGhostEl.style.transform = 'translate3d(' + (lastX + 14) + 'px,' + (lastY + 14) + 'px,0)';
    };
    const scheduleGhostPos = (x, y) => {
      lastX = x; lastY = y;
      if (rafPending) return;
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
      if (e.button !== 0) return;                       // 只认主键
      swallowClickUntil = 0;                            // 新一次按下不继承上一次拖拽的吞 click 窗口
      const tab = e.target.closest && e.target.closest('.tab');
      if (!tab) return;
      if (e.target.closest('.tab-close')) return;       // 点关闭按钮 ≠ 拖走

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

    const onMove = (e) => {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      const st = dragState;
      const dx = e.clientX - st.startX;
      const dy = e.clientY - st.startY;
      const adx = Math.abs(dx), ady = Math.abs(dy);

      const barRect = bar.getBoundingClientRect();
      const outLeft = e.clientX < barRect.left;
      const outRight = e.clientX > barRect.right;
      const outVert = e.clientY < barRect.top || e.clientY > barRect.bottom;
      const outside = outLeft || outRight || outVert;
      const horizontalOut = (outLeft || outRight) && adx > TAB_REORDER_THRESHOLD;
      const verticalOut = outVert && ady > TAB_DRAG_THRESHOLD;
      const nowOut = outside
        ? (horizontalOut || verticalOut)
        : (ady > TAB_DRAG_THRESHOLD && ady > adx * 2);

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
              if (dragState !== st || !st.out) return;
              if (!url) {
                ghost.innerHTML = '';
                const t = R.get(st.toolId);
                ghost.appendChild(div('tab-drag-ghost-fallback',
                  t ? icon(t.icon, 'icon-lg') : null,
                  t ? TN(t) : (st.toolId || '')));
              } else {
                ghost.innerHTML = '';
                ghost.appendChild(h('img', { src: url, alt: '' }));
              }
              const gx = lastX || e.clientX;
              const gy = lastY || e.clientY;
              ghost.style.transform = 'translate3d(' + (gx + 14) + 'px,' + (gy + 14) + 'px,0)';
              ghost.style.display = '';
              ghost.classList.add('show');
              scheduleGhostPos(gx, gy);
            });
          }
        } else {
          hideDragGhost();
          bar.classList.remove('dragging');
          st.ghostReady = false;
        }
      }

      if (!st.out) {
        const movingHorizontally = adx > TAB_REORDER_THRESHOLD && adx > ady;
        if (movingHorizontally) {
          st.reorder = true;
          st.tabEl.classList.add('tab-reorder');
          bar.classList.add('dragging');
          const target = computeDropTarget(bar, st.toolId, e.clientX);
          st.targetIndex = target.index;
          showDropMarker(bar, target.x);
        } else if (st.reorder) {
          /* 又拖回到阈值以内：撤掉重排视觉，避免"只是抖了一下"留下痕迹 */
          st.reorder = false;
          st.tabEl.classList.remove('tab-reorder');
          hideDropMarker();
        }
      }

      if (st.out) scheduleGhostPos(e.clientX, e.clientY);
    };

    const finish = (e) => {
      if (!dragState || (e && e.pointerId !== dragState.pointerId)) return;
      const st = dragState;
      dragState = null;
      clearVisual(st);
      if (!st.toolId) return;
      /* 拖出/重排（含落点没变）都属于拖拽手势，不能顺带触发切换标签的 click。 */
      if (st.out || st.reorder) swallowClickUntil = Date.now() + 400;

      if (st.out) {
        invoke(Channels.CHANNELS.APP.OPEN_TOOL_WINDOW, st.toolId).catch((err) => {
          toast(err ? window.api.errText(err) : T('app.windowFail'), 'error');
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
    const onCancel = (e) => {
      if (!dragState || (e && e.pointerId !== dragState.pointerId)) return;
      const st = dragState;
      dragState = null;
      /* 同样要把 st 传进去 —— 置空之后再读全局是读不到的。 */
      clearVisual(st);
    };

    bar.addEventListener('pointerdown', onDown);
    bar.addEventListener('click', onClickCapture, true);
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', finish);
    document.addEventListener('pointercancel', onCancel);

    return function unsubTabDrag() {
      try { bar.removeEventListener('pointerdown', onDown); } catch (e) {}
      try { bar.removeEventListener('click', onClickCapture, true); } catch (e) {}
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', finish);
      document.removeEventListener('pointercancel', onCancel);
      try { delete bar.__heheTabDrag; } catch (e) { bar.__heheTabDrag = false; }
      const st = dragState;
      dragState = null;
      clearVisual(st);
    };
  }

  /* 取内容区缩略图。失败返回 null（调用方降级成图标卡片）。 */
  async function captureContentThumb() {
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
    return { attachTabDragDelegation, computeDropTarget, reorderTabs, captureContentThumb, ensureDragGhost, hideDragGhost };
  }
  root.TabDrag = { create: createTabDrag };
})(/** @type {any} */ (typeof window !== 'undefined' ? window : globalThis));
