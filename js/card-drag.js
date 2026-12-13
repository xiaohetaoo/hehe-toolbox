/* 卡片网格的拖拽排序 + 丝滑动画。
 *
 * ============ 为什么单独一个模块 ============
 * 拖拽这事的复杂度全在"手感"上：指针捕获、滚动边界、其他卡片的让位、
 * 落位动画、取消回弹。如果塞进 app.js 会和渲染逻辑搅在一起，
 * 既难改也难测。
 *
 * ============ 用 Pointer Events 而不是 HTML5 drag ============
 * HTML5 的 draggable 有两个硬伤：
 *   ① 拖拽影像由浏览器绘制，样式不可控（半透明截图，和界面风格不搭）
 *   ② 移动过程中的位置更新是异步的，做不出"其他卡片实时让位"的效果
 * 用 pointerdown/move/up 自己实现，才能做到：
 *   · 拖起来那一刻卡片轻微放大 + 阴影 + 跟手
 *   · 其他卡片用 transform 平滑让位（不是瞬间跳）
 *   · 松手后落下时有个短回弹
 *
 * ============ 为什么用 FLIP 而不是 CSS transition 让位 ============
 * 卡片位置由 grid 布局决定，改变顺序时浏览器会瞬间重排。
 * 想让它"滑过去"，须先记录旧位置（First）、改完布局量新位置（Last），
 * 再用 transform 从旧位置倒放回新位置（Invert），最后过渡到 0（Play）。
 * 这就是 FLIP —— 只用 transform，不触发布局，60fps 稳。
 */

(function (root) {
  /** 正在被拖的卡片 */
  let dragging = null;
  /** 拖拽会话的状态 */
  let session = null;

  const DRAG_THRESHOLD = 4;      // 移动超过 4px 才算拖拽（区分点击）
  const LIFT_SCALE = 1.03;       // 拿起时放大
  const RETURN_MS = 180;         // 取消时回弹

  /**
   * 读一个元素的「视觉位置」用于 FLIP。
   * 用 getBoundingClientRect 而不是 offsetTop —— 后者不含滚动影响。
   */
  function rectOf(el) {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  }

  /**
   * 对所有卡片做 FLIP 动画：从 oldRects 的位置滑到当前位置。
   * @param {HTMLElement[]} cards
   * @param {Map<HTMLElement, object>} oldRects
   * @param {number} duration ms
   */
  function flip(cards, oldRects, duration) {
    for (const el of cards) {
      const before = oldRects.get(el);
      if (!before) continue;
      const after = rectOf(el);
      const dx = before.left - after.left;
      const dy = before.top - after.top;
      /* 位置没变就不动 —— 避免给没动的卡片也加一次动画（会闪） */
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;

      el.style.transition = 'none';
      el.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
      /* 强制读一次布局，让上面的 transform 生效（否则浏览器会合并掉） */
      void el.offsetWidth;
      el.style.transition = 'transform ' + duration + 'ms cubic-bezier(.2,.8,.2,1)';
      el.style.transform = '';
    }
  }

  /**
   * 让一个网格支持拖拽排序。
   *
   * @param {HTMLElement} gridEl 容器（.tool-grid）
   * @param {object} opts
   * @param {()=>string[]} opts.getOrder   取当前 id 序
   * @param {(ids:string[])=>void} opts.onReorder 排序完成后回调（用于持久化）
   * @param {(el:HTMLElement)=>string|null} opts.idOf 从元素取工具 id
   * @returns {{destroy:Function}}
   */
  /**
   * @param {HTMLElement} gridEl
   * @param {{idOf?: Function, onReorder?: Function, getOrder?: Function}} [opts]
   */
  function attach(gridEl, opts) {
    if (!gridEl || typeof gridEl.addEventListener !== 'function') {
      return { destroy() {} };
    }
    const o = opts || {};
    /* 只有真正挂了拖拽的网格才显示抓取光标；快捷启动等复用 .tool-card
     * 但没有拖拽的卡片不能暗示“可拖”，否则用户按下发现拖不动。 */
    if (gridEl.classList) gridEl.classList.add('card-drag-enabled');

    /** 网格里所有可拖的卡片（顺序与 DOM 一致） */
    function cards() {
      return /** @type {HTMLElement[]} */ (Array.from(gridEl.querySelectorAll('.tool-card')));
    }

    function idOfEl(el) {
      if (typeof o.idOf === 'function') return o.idOf(el);
      return el && el.dataset ? (el.dataset.toolId || null) : null;
    }

    /* ---- 拖完不能顺带触发 click ----
     * 拖拽期间卡片被挪到 body 下、松手再插回网格，pointerdown 与 pointerup 的
     * 目标始终是同一张卡片，浏览器会照常派发一次 click —— 于是每拖一次就顺带
     * 把工具打开了，用户会以为"拖拽没做、点了就跳走"。这里在 document 的捕获
     * 阶段把「刚拖完」的那一次 click 吃掉（400ms 窗口，只吃一次）。 */
    let swallowUntil = 0;
    function onClickCapture(e) {
      if (!swallowUntil || Date.now() > swallowUntil) { swallowUntil = 0; return; }
      swallowUntil = 0;
      e.stopPropagation();
      e.preventDefault();
    }
    document.addEventListener('click', onClickCapture, true);

    /* ---- 按下：记录起点，先不进入拖拽 ---- */
    function onPointerDown(e) {
      /* 只处理鼠标左键 / 触摸 / 笔 */
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const el = e.target && e.target.closest ? e.target.closest('.tool-card') : null;
      if (!el) return;
      /* 【点在星星/问号上不开始拖】收藏按钮和说明按钮要能正常点击 */
      if (e.target.closest && (e.target.closest('.tc-star') || e.target.closest('.tc-help'))) return;

      session = {
        el,
        startX: e.clientX,
        startY: e.clientY,
        pointerId: e.pointerId,
        started: false,
        originRect: rectOf(el),
      };
    }

    /* ---- 移动：超过阈值才真正开始拖 ---- */
    function onPointerMove(e) {
      if (!session || e.pointerId !== session.pointerId) return;
      /* 【鼠标没按键却收到 move】上一轮的 pointerup 丢在了窗口外，session 还留着；
       * 不丢掉的话卡片会"自己被拖走"（用户只是把鼠标划过网格）。 */
      if (e.pointerType === 'mouse' && e.buttons === 0) { session = null; return; }
      if (!session.started) {
        const dx = e.clientX - session.startX;
        const dy = e.clientY - session.startY;
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        beginDrag();
      }
      if (!session || !session.started) return;
      /* 记下最后一次有效坐标：pointercancel（系统手势打断、触屏被接管）不带坐标，
       * 落位动画要用"最后停在哪"而不是 undefined。 */
      session.lastX = e.clientX;
      session.lastY = e.clientY;
      positionGhost(e.clientX, e.clientY);
      updatePlaceholder(e.clientX, e.clientY);
    }

    /* ---- 没拖起来就松手：把 session 清掉 ----
     * 【为什么必须有】按下后直接松手（普通点击）时 onPointerUp 还没注册，
     * session 会一直留着；下一次鼠标只是划过网格，onPointerMove 就会拿这个
     * 陈旧 session 去比阈值 —— 没按鼠标卡片却被"拿起"跟着指针跑。 */
    function onPointerEndIdle(e) {
      if (session && !session.started && e.pointerId === session.pointerId) session = null;
    }

    function beginDrag() {
      const el = session.el;
      dragging = el;
      session.started = true;
      session.placeholder = document.createElement('div');
      session.placeholder.className = 'tool-card-placeholder';
      /* 占位块吃掉原卡片的位置，视觉上不塌陷 */
      session.placeholder.style.width = session.originRect.width + 'px';
      session.placeholder.style.height = session.originRect.height + 'px';
      gridEl.insertBefore(session.placeholder, el);
      el.classList.add('tool-card-dragging');
      /* 【拖拽期间禁止选中文字】
       * 按下并移动时浏览器会顺手选中路径上经过的文字，松手后留一片高亮。
       * css/app.css 里早就写了 `body.card-dragging-active { user-select: none; }`，
       * 但从来没有代码加过这个类 —— 规则一直悬空，等于没写。 */
      document.body.classList.add('card-dragging-active');
      el.style.width = session.originRect.width + 'px';
      el.style.height = session.originRect.height + 'px';
      /* 放到 body 下，脱离 grid 布局才能自由跟随指针 */
      document.body.appendChild(el);
      /* 记录其它卡片的旧位置，供让位动画用 */
      session.othersRects = new Map();
      for (const c of cards()) {
        if (c !== el) session.othersRects.set(c, rectOf(c));
      }
      /* 加全局监听：拖到网格外也能继续 */
      document.addEventListener('pointermove', onPointerMove, true);
      document.addEventListener('pointerup', onPointerUp, true);
      document.addEventListener('pointercancel', onPointerUp, true);
    }

    function positionGhost(x, y) {
      const el = session.el;
      const w = session.originRect.width;
      const h = session.originRect.height;
      el.style.transform =
        'translate(' + (x - w / 2) + 'px,' + (y - h / 2) + 'px) scale(' + LIFT_SCALE + ')';
    }

    /** 找到指针当前落点对应的插入位置，把占位块移过去 */
    function updatePlaceholder(x, y) {
      const all = cards();          // 不含被拖的（已在 body 下）
      let target = null;
      for (const c of all) {
        const r = c.getBoundingClientRect();
        /* 命中判定：落点在卡片中心点的左上区域就算"插到它前面" */
        if (x < r.left + r.width / 2 && y < r.top + r.height) { target = c; break; }
        if (x >= r.left && x <= r.right && y < r.top + r.height / 2) { target = c; break; }
      }
      const ph = session.placeholder;
      if (!ph) return;
      const before = rectOf(ph);
      if (target) gridEl.insertBefore(ph, target);
      else gridEl.appendChild(ph);
      /* 位置变了就做让位动画 */
      const moved = cards().filter((c) => {
        const old = session.othersRects.get(c);
        if (!old) return false;
        const now = rectOf(c);
        return Math.abs(old.left - now.left) > 0.5 || Math.abs(old.top - now.top) > 0.5;
      });
      if (moved.length) {
        /* 更新记录，避免下次重复动画 */
        const snapshot = new Map();
        for (const c of cards()) snapshot.set(c, rectOf(c));
        flip(moved, session.othersRects, 160);
        session.othersRects = snapshot;
      }
      void before;
    }

    function onPointerUp(e) {
      if (!session || e.pointerId !== session.pointerId) return;
      const s = session;
      session = null;
      document.removeEventListener('pointermove', onPointerMove, true);
      document.removeEventListener('pointerup', onPointerUp, true);
      document.removeEventListener('pointercancel', onPointerUp, true);
      /* 与 beginDrag 成对：漏掉这一句会让全站从此不能选中任何文字 */
      document.body.classList.remove('card-dragging-active');

      if (!s.started) { dragging = null; return; }

      const el = s.el;
      const ph = s.placeholder;
      el.classList.remove('tool-card-dragging');
      el.style.transform = '';
      el.style.width = '';
      el.style.height = '';
      /* 把卡片放回占位块的位置，然后移除占位块 */
      if (ph && ph.parentElement) {
        ph.parentElement.insertBefore(el, ph);
        ph.remove();
      } else {
        gridEl.appendChild(el);
      }
      dragging = null;
      /* 真的拖过才需要吞 click（只是按下没移动的不吞，否则点不开工具） */
      swallowUntil = Date.now() + 400;

      /* 落位动画：从"松手处"滑到"最终格位"（短促，不拖沓）
       *
       * 【原来这段是空的 —— 注释写了动画，代码一次都没播过】
       * 原写法是
       *     el.style.transition = 'none';
       *     el.style.transform  = 'translate(...)';
       *     el.style.transform  = '';        ← 与上一行在同一帧被合并
       *     el.style.transition = '';
       * 浏览器把同帧内的两次 transform 赋值合并成最后一次（''），于是既没有
       * 起始位移也没有过渡 —— 松手瞬间跳到位。而且偏移量里 `- w/2 + w/2`
       * 自己抵消了，只剩 x 方向的一半错误。
       * 正确做法与上面的 flip() 一致：先落到起始位移、**强制读一次布局**
       * 让这一帧生效，再清空 transform 交给 transition 滑回去。
       * 松手坐标优先用 pointerup 的，pointercancel 没有坐标时退回最后一次移动位置。 */
      const nowRect = rectOf(el);
      const dropX = Number.isFinite(s.dropX) ? s.dropX : s.lastX;
      const dropY = Number.isFinite(s.dropY) ? s.dropY : s.lastY;
      if (s.originRect && Number.isFinite(dropX) && Number.isFinite(dropY)) {
        /* 拖拽期间卡片中心一直对齐指针（见 positionGhost），落位也从那里起算 */
        const dx = (dropX - s.originRect.width / 2) - nowRect.left;
        const dy = (dropY - s.originRect.height / 2) - nowRect.top;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
          el.style.transition = 'none';
          el.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
          void el.offsetWidth;                    // 关键：不读布局，下面的清空会把起始位移一起吃掉
          el.style.transition = 'transform ' + RETURN_MS + 'ms cubic-bezier(.2,.8,.2,1)';
          el.style.transform = '';
          /* 动画结束后清掉内联 transition，恢复 .tool-card 自己的 hover 过渡。
           * 必须按 propertyName 过滤：class 移除引起的 box-shadow 过渡也会触发
           * transitionend，用 once 会被它抢先消费掉。 */
          const onSettle = (ev) => {
            if (ev.propertyName !== 'transform') return;
            el.removeEventListener('transitionend', onSettle);
            el.style.transition = '';
          };
          el.addEventListener('transitionend', onSettle);
        }
      }

      /* 通知调用方持久化新顺序 */
      if (typeof o.onReorder === 'function') {
        try {
          const ids = cards().map(idOfEl).filter((x) => typeof x === 'string' && x);
          o.onReorder(ids);
        } catch (err) { /* 持久化失败不该影响界面 */ }
      }
    }

    /* 记录松手坐标（给落位动画用） */
    function rememberDrop(e) {
      if (session && session.started) {
        session.dropX = e.clientX;
        session.dropY = e.clientY;
      }
    }
    document.addEventListener('pointerup', rememberDrop, true);

    /* 【移动监听必须在按下之前就挂上 —— 这是拖拽一直没反应的真凶】
     * 原来 pointermove 只在 beginDrag() 里挂到 document 上，而 beginDrag 又只能
     * 由 onPointerMove 自己触发：第一次移动时没有任何监听器，onPointerMove 永远
     * 不会被调用，阈值判定、占位块、让位动画、落位、onReorder 整条链一次都没跑过。
     * 现象就是用户看到的"卡片拖不动、拖拽改顺序没做"。
     * 这里在 attach 时就挂到 document 捕获阶段；beginDrag 里再挂一次是同参重复注册，
     * 按 DOM 规范会被忽略，不会触发两次。 */
    document.addEventListener('pointermove', onPointerMove, true);
    document.addEventListener('pointerup', onPointerEndIdle, true);
    document.addEventListener('pointercancel', onPointerEndIdle, true);

    /* 【选择 dragstart 也拦掉】否则 Chromium 会尝试原生拖拽图片/文字 */
    function onDragStart(e) { e.preventDefault(); }

    gridEl.addEventListener('pointerdown', onPointerDown);
    gridEl.addEventListener('dragstart', onDragStart);

    return {
      destroy() {
        gridEl.removeEventListener('pointerdown', onPointerDown);
        gridEl.removeEventListener('dragstart', onDragStart);
        if (gridEl.classList) gridEl.classList.remove('card-drag-enabled');
        document.removeEventListener('pointerup', rememberDrop, true);
        document.removeEventListener('pointermove', onPointerMove, true);
        document.removeEventListener('pointerup', onPointerEndIdle, true);
        document.removeEventListener('pointercancel', onPointerEndIdle, true);
        document.removeEventListener('pointerup', onPointerUp, true);
        document.removeEventListener('pointercancel', onPointerUp, true);
        document.removeEventListener('click', onClickCapture, true);
        if (dragging) {
          /* 切页/重绘正好发生在拖拽中途时，被拖的卡片在 body 下，占位块还在网格里。
           * 这里必须把卡片换回占位块，否则页面快照里只剩一个空占位，卡片永久消失。 */
          try {
            const ph = session && session.placeholder;
            if (ph && ph.parentElement) ph.parentElement.insertBefore(dragging, ph);
            else if (dragging.parentElement === document.body) gridEl.appendChild(dragging);
            if (ph) ph.remove();
            dragging.classList.remove('tool-card-dragging');
            dragging.style.transform = '';
            dragging.style.width = '';
            dragging.style.height = '';
          } catch (e) {}
        }
        dragging = null;
        session = null;
        /* 【拖拽态必须在这里也摘掉】body.card-dragging-active 上挂着
         * user-select: none 与 cursor: grabbing（R39/R40）。若正好在拖拽中途
         * 切页 / 卸载本模块，pointerup 不会再到达 document，这个类就一直留在
         * body 上 —— 表现是全站从此选不中任何文字、光标永远是抓取手，
         * 而且用户完全看不出原因。js/app.js 的 onCleanup 里有同样一句，
         * 但那是"页面级清理"，模块级销毁必须自己兜住。 */
        try { document.body.classList.remove('card-dragging-active'); } catch (e) {}
      },
    };
  }

  /**
   * 收藏页排序：只重排当前可见的收藏，隐藏/失效收藏保留原索引。
   * 顺序来源是 App.state.favorites；写盘失败回滚并让 App.refresh() 重画。
   * @param {HTMLElement} gridEl
   * @returns {{destroy:Function}|null}
   */
  function attachFavorites(gridEl) {
    const App = root && /** @type {any} */ (root).App;
    if (!App || !App.state) return null;
    const h = attach(gridEl, {
      idOf: (el) => (el && el.dataset ? el.dataset.toolId || null : null),
      onReorder: (ids) => {
        if (!Array.isArray(ids) || !ids.length) return;
        const old = Array.isArray(App.state.favorites) ? App.state.favorites.slice() : [];
        const visible = new Set(ids);
        let k = 0;
        const next = old.map((id) => (visible.has(id) ? ids[k++] : id));
        /* DOM 与 state 对不上（收藏在拖拽期间被删/加）时不动数据，避免丢收藏。 */
        if (k !== ids.length) return;
        App.state.favorites = next;
        const api = root.api;
        const ch = root.Channels;
        const fail = (e) => {
          App.state.favorites = old;
          const msg = '收藏顺序保存失败：' + ((api && api.errText) ? api.errText(e) : String((e && e.message) || e));
          if (root.ui && root.ui.toast) root.ui.toast(msg, 'error');
          if (typeof App.refresh === 'function') App.refresh();
        };
        try {
          Promise.resolve((api && api.invoke && ch) ? api.invoke(ch.CHANNELS.STORE.SET, 'favorites', next) : null).catch(fail);
        } catch (e) { fail(e); }
      },
    });
    if (h && typeof App.onCleanup === 'function') {
      App.onCleanup(() => {
        try { h.destroy(); } catch (e) {}
        try {
          const d = root.document;
          if (d) {
            d.querySelectorAll('.tool-card-dragging').forEach((el) => el.remove());
            d.querySelectorAll('.tool-card-placeholder').forEach((el) => el.remove());
            d.body.classList.remove('card-dragging-active');
          }
        } catch (e) {}
      });
    }
    return h;
  }

  /** @type {any} */
  const g = root;
  g.CardDrag = { attach, attachFavorites, rectOf, flip, DRAG_THRESHOLD, RETURN_MS };
})(typeof globalThis !== 'undefined' ? globalThis : this);
