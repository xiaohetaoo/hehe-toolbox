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
 *
 * ============ FLIP 的测量必须区分「视觉位置」和「布局位置」============
 * 让位动画进行中时，卡片的 getBoundingClientRect() 带着尚未归零的 transform。
 * 之前每次 pointermove 都拿它当"新布局位置"，且只要有变化就重新跑一遍 FLIP：
 * 旧动画还没结束又发一次，dx/dy 会按正在动画中的视觉位置重新算，把卡片
 * 反射到相反方向（甚至直接甩出内容区），用户看到的就是拖拽时整片卡片消失、
 * 原位置留下大片空白。所以这里：
 *   · 目标序号只按布局位置计算（offsetLeft/offsetTop，天然不含 transform）
 *   · 只有占位块序号真的变了才动 DOM / 跑 FLIP
 *   · FLIP 的起点用「改 DOM 前那一刻的视觉位置」保证连贯，终点用「改 DOM 后
 *     的布局位置」保证不会把动画中间态当成落点
 */
(function (root) {
    const DRAG_THRESHOLD = 4; // 移动超过 4px 才算拖拽（区分点击）
    const LIFT_SCALE = 1.03; // 拿起时放大
    const RETURN_MS = 180; // 取消时回弹
    /* 卡片拖拽显式状态机：与 lib/flow-state.js 的 card-drag 规格保持一致，
     * 重复 press / 未拿起就 drop 等乱序事件会在这里被拒绝并记录。 */
    const DRAG_FLOW = {
        states: ['idle', 'pressing', 'dragging', 'dropped', 'cancelled'],
        initial: 'idle',
        transitions: {
            idle: { press: 'pressing' },
            pressing: { start: 'dragging', release: 'idle', cancel: 'idle' },
            dragging: { drop: 'dropped', cancel: 'cancelled' },
            dropped: { settle: 'idle' },
            cancelled: { settle: 'idle' },
        },
    };
    function createDragFlow(opts) {
        const o = opts || {};
        let state = DRAG_FLOW.initial;
        const violations = [];
        function dispatch(event) {
            const to = (DRAG_FLOW.transitions[state] || {})[event];
            if (!to) {
                violations.push({ from: state, event, code: 'ILLEGAL_TRANSITION' });
                const line = '[flow:card-drag] 拒绝非法状态转移：' + state + ' --' + event + '--> (该事件在当前状态不可用)';
                if (typeof o.logger === 'function')
                    o.logger(line);
                else if (!o.quiet)
                    console.warn(line);
                return { ok: false, from: state, event, code: 'ILLEGAL_TRANSITION' };
            }
            const from = state;
            state = to;
            return { ok: true, from, to, event };
        }
        return {
            current: () => state,
            dispatch,
            reset: () => { state = DRAG_FLOW.initial; },
            violations: () => violations.slice(),
        };
    }
    /**
     * 读一个元素的「视觉位置」（含 FLIP transform），用于拖拽让位动画的起点。
     */
    function rectOf(el) {
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
    }
    /**
     * 读一个元素的「布局位置」：offsetLeft/offsetTop 不受 transform 影响。
     * 让位动画进行中时 getBoundingClientRect 会带着过渡中的位移，不能用来
     * 判断"卡片真正该落在哪"。假 DOM（测试环境）没有 offsetLeft，退回 rectOf。
     */
    function layoutBoxOf(el) {
        const parent = el.offsetParent;
        if (el && typeof el.offsetLeft === 'number' && typeof el.offsetTop === 'number' &&
            parent && typeof parent.getBoundingClientRect === 'function') {
            const pr = parent.getBoundingClientRect();
            return {
                left: pr.left + (parent.clientLeft || 0) + el.offsetLeft,
                top: pr.top + (parent.clientTop || 0) + el.offsetTop,
                width: el.offsetWidth,
                height: el.offsetHeight,
            };
        }
        return rectOf(el);
    }
    function prefersReducedMotion() {
        try {
            return !!(root && typeof root.matchMedia === 'function' &&
                root.matchMedia('(prefers-reduced-motion: reduce)').matches);
        }
        catch (e) {
            return false;
        }
    }
    /**
     * 对一批卡片做 FLIP 动画：从 oldRects 里记录的视觉位置滑到当前布局位置。
     * 整批先写入起始 transform、统一强制回流一次、再统一切到过渡终点，
     * 避免逐张读写交错引起的布局抖动。
     *
     * @param {HTMLElement[]} cards
     * @param {Map<HTMLElement, object>} oldRects 改 DOM 前各卡片的视觉位置
     * @param {number} duration ms
     */
    function flip(cards, oldRects, duration) {
        const pending = [];
        if (!Array.isArray(cards) || !cards.length)
            return;
        for (const el of cards) {
            const before = oldRects && typeof oldRects.get === 'function' ? oldRects.get(el) : null;
            if (!before)
                continue;
            const after = layoutBoxOf(el);
            const dx = before.left - after.left;
            const dy = before.top - after.top;
            /* 位置没变就不动 —— 避免给没动的卡片也加一次动画（会闪） */
            if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5)
                continue;
            pending.push({ el, dx, dy });
        }
        if (!pending.length)
            return;
        if (prefersReducedMotion()) {
            for (const p of pending) {
                p.el.style.transition = '';
                p.el.style.transform = '';
            }
            return;
        }
        for (const p of pending) {
            p.el.style.transition = 'none';
            p.el.style.transform = 'translate(' + p.dx + 'px,' + p.dy + 'px)';
        }
        /* 强制读一次布局，让上面的起始 transform 生效（否则浏览器会合并掉） */
        void pending[0].el.offsetWidth;
        for (const p of pending) {
            p.el.style.transition = 'transform ' + duration + 'ms cubic-bezier(.2,.8,.2,1)';
            p.el.style.transform = '';
        }
    }
    /**
     * 让一个网格支持拖拽排序。
     *
     * @param {HTMLElement} gridEl 容器（.tool-grid）
     * @param {{idOf?: Function, onReorder?: Function, getOrder?: Function, flowOpts?: Object}} [opts]
     * @returns {{destroy:Function}}
     */
    function attach(gridEl, opts) {
        if (!gridEl || typeof gridEl.addEventListener !== 'function') {
            return { destroy() { } };
        }
        const o = opts || {};
        /* 拖拽会话放在每个 attach 实例内部：收藏页和模块页各挂各的网格，
         * 共用模块级 session/dragging 时两个网格会互相覆盖状态。 */
        let session = null;
        let dragging = null;
        const flow = createDragFlow(o.flowOpts || {});
        /* 只有真正挂了拖拽的网格才显示抓取光标；快捷启动等复用 .tool-card
         * 但没有拖拽的卡片不能暗示“可拖”，否则用户按下发现拖不动。 */
        if (gridEl.classList)
            gridEl.classList.add('card-drag-enabled');
        /** 网格里所有可拖的卡片（顺序与 DOM 一致） */
        /** @returns {HTMLElement[]} */
        function cards() {
            return Array.from(gridEl.querySelectorAll('.tool-card'));
        }
        function idOfEl(el) {
            if (typeof o.idOf === 'function')
                return o.idOf(el);
            return el && el.dataset ? (el.dataset.toolId || null) : null;
        }
        /* 相对网格的布局位置：和滚动位置无关，用来判断「这次重排到底谁真的换了格」。
         * 如果直接用视口坐标，拖拽途中滚轮滚一下就会让所有卡片看起来都"移动了"。 */
        function gridLocalOf(el) {
            const box = layoutBoxOf(el);
            const g = gridEl.getBoundingClientRect();
            return { left: box.left - g.left, top: box.top - g.top, width: box.width, height: box.height };
        }
        /* ---- 拖完不能顺带触发 click ----
         * 拖拽期间卡片被挪到 body 下、松手再插回网格，pointerdown 与 pointerup 的
         * 目标始终是同一张卡片，浏览器会照常派发一次 click —— 于是每拖一次就顺带
         * 把工具打开了，用户会以为"拖拽没做、点了就跳走"。这里在 document 的捕获
         * 阶段把「刚拖完」的那一次 click 吃掉（400ms 窗口，只吃一次）。 */
        let swallowUntil = 0;
        function onClickCapture(e) {
            if (!swallowUntil || Date.now() > swallowUntil) {
                swallowUntil = 0;
                return;
            }
            swallowUntil = 0;
            e.stopPropagation();
            e.preventDefault();
        }
        document.addEventListener('click', onClickCapture, true);
        /* 让位动画结束后把内联 transition 清掉，否则 .tool-card 自己的 hover 过渡
         * （box-shadow / border-color / background）会被一行内联 transition 永久覆盖。 */
        function onFlipEnd(e) {
            if (!e || e.propertyName !== 'transform')
                return;
            const el = e.target;
            if (!el || el === dragging)
                return;
            if (!el.classList || !el.classList.contains('tool-card'))
                return;
            if (el.style && el.style.transition)
                el.style.transition = '';
        }
        gridEl.addEventListener('transitionend', onFlipEnd);
        /* ---- 按下：记录起点，先不进入拖拽 ---- */
        function onPointerDown(e) {
            if (e.isPrimary === false)
                return;
            /* 已经有拖拽在进行时忽略第二根手指/第二个指针，不能覆盖当前会话 */
            if (session && session.started)
                return;
            /* 只处理鼠标左键 / 触摸 / 笔 */
            if (e.pointerType === 'mouse' && e.button !== 0)
                return;
            const target = e.target;
            const el = target && target.closest ? target.closest('.tool-card') : null;
            if (!el)
                return;
            /* 【点在星星/问号上不开始拖】收藏按钮和说明按钮要能正常点击 */
            if (target && target.closest && (target.closest('.tc-star') || target.closest('.tc-help')))
                return;
            session = {
                el,
                startX: e.clientX,
                startY: e.clientY,
                lastX: e.clientX,
                lastY: e.clientY,
                pointerId: e.pointerId,
                started: false,
                originRect: rectOf(el),
            };
            flow.reset();
            flow.dispatch('press');
        }
        /* ---- 移动：超过阈值才真正开始拖 ---- */
        function onPointerMove(e) {
            if (!session || e.pointerId !== session.pointerId)
                return;
            /* 【鼠标没按键却收到 move】上一轮的 pointerup 丢在了窗口外（没有指针捕获时
             * 很常见），此时不能只把 session 置空 —— 那样被拖卡片会永远留在 body、
             * 占位块和 body 的拖拽类也永远留着。按当前位置正常落位并完整清理。 */
            if (e.pointerType === 'mouse' && e.buttons === 0) {
                const s = session;
                session = null;
                if (s && s.started)
                    finishDrag(s, undefined, undefined, false);
                return;
            }
            if (!session.started) {
                const dx = e.clientX - session.startX;
                const dy = e.clientY - session.startY;
                if (Math.hypot(dx, dy) < DRAG_THRESHOLD)
                    return;
                beginDrag();
            }
            if (!session || !session.started)
                return;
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
            if (session && !session.started && e.pointerId === session.pointerId) {
                session = null;
                flow.dispatch('release');
            }
        }
        function onWindowBlur() {
            if (!session || !session.started)
                return;
            const s = session;
            session = null;
            finishDrag(s, undefined, undefined, false);
        }
        function onLostPointerCapture(e) {
            if (!session || !session.started)
                return;
            if (e && e.pointerId !== session.pointerId)
                return;
            const s = session;
            session = null;
            finishDrag(s, undefined, undefined, false);
        }
        function beginDrag() {
            const s = session;
            if (!s)
                return;
            const el = s.el;
            flow.dispatch('start');
            dragging = el;
            s.started = true;
            s.placeholder = document.createElement('div');
            s.placeholder.className = 'tool-card-placeholder';
            /* 占位块吃掉原卡片的位置，视觉上不塌陷 */
            s.placeholder.style.width = s.originRect.width + 'px';
            s.placeholder.style.height = s.originRect.height + 'px';
            gridEl.insertBefore(s.placeholder, el);
            el.classList.add('tool-card-dragging');
            /* 【拖拽期间禁止选中文字】
             * 按下并移动时浏览器会顺手选中路径上经过的文字，松手后留一片高亮。
             * css/app.css 里早就写了 `body.card-dragging-active { user-select: none; }`，
             * 但从来没有代码加过这个类 —— 规则一直悬空，等于没写。 */
            document.body.classList.add('card-dragging-active');
            /* 上一次拖拽的落位 transition 可能还没结束；先清掉，让 .tool-card-dragging
             * 自己的过渡规则接管，避免残留的 180ms transform 过渡干扰拿起动画。 */
            el.style.transition = '';
            el.style.transform = '';
            el.style.width = s.originRect.width + 'px';
            el.style.height = s.originRect.height + 'px';
            /* 放到 body 下，脱离 grid 布局才能自由跟随指针 */
            document.body.appendChild(el);
            /* 记录其它卡片的布局位置（不含 transform），供后续判断哪些卡片真的换了位 */
            s.layoutRects = new Map();
            for (const c of cards()) {
                if (c !== el)
                    s.layoutRects.set(c, gridLocalOf(c));
            }
            /* 指针捕获：鼠标拖出窗口外再松开时仍能收到 pointerup，不会卡在拖拽态 */
            try {
                if (typeof el.setPointerCapture === 'function' && typeof s.pointerId === 'number') {
                    el.setPointerCapture(s.pointerId);
                }
            }
            catch (e) { }
            if (typeof el.addEventListener === 'function')
                el.addEventListener('lostpointercapture', onLostPointerCapture);
            if (root && typeof root.addEventListener === 'function')
                root.addEventListener('blur', onWindowBlur);
            /* 全局 pointerup / pointercancel：拖到网格外也能收到并收尾。
             * pointermove 在 attach() 时就已挂在 document 上（不能在这里加，更不能在
             * pointerup 时移除 —— 否则一次拖拽之后第二次就再也拖不动了）。 */
            document.addEventListener('pointerup', onPointerUp, true);
            document.addEventListener('pointercancel', onPointerUp, true);
        }
        function positionGhost(x, y) {
            const s = session;
            if (!s)
                return;
            const el = s.el;
            const w = s.originRect.width;
            const h = s.originRect.height;
            el.style.transform =
                'translate(' + (x - w / 2) + 'px,' + (y - h / 2) + 'px) scale(' + LIFT_SCALE + ')';
        }
        /**
         * 根据指针坐标算「插到第几张卡片之前」。
         * 按布局行分组，行内按卡片中线判断左右；指针在网格上方 → 最前，
         * 在网格下方 → 最后。全部用布局位置，不受让位动画中的 transform 影响。
         * 对当前落点相邻的卡片中线留 6px 死区：指针停在两格边界上时手指微抖
         * 不会让占位块在两个位置之间反复横跳。
         */
        function groupRows(all) {
            const rows = [];
            for (let i = 0; i < all.length; i++) {
                const r = layoutBoxOf(all[i]);
                const last = rows[rows.length - 1];
                if (!last || Math.abs(r.top - last.top) > Math.max(1, Math.min(r.height, last.height) * 0.5)) {
                    rows.push({ top: r.top, bottom: r.top + r.height, height: r.height, items: [] });
                }
                const row = rows[rows.length - 1];
                row.items.push({ index: i, rect: r });
                if (r.top < row.top)
                    row.top = r.top;
                if (r.top + r.height > row.bottom)
                    row.bottom = r.top + r.height;
            }
            return rows;
        }
        function nearestRow(rows, y) {
            let row = null;
            for (const rw of rows) {
                if (y >= rw.top && y <= rw.bottom)
                    return rw;
            }
            let best = Infinity;
            for (const rw of rows) {
                let d = 0;
                if (y < rw.top)
                    d = rw.top - y;
                else if (y > rw.bottom)
                    d = y - rw.bottom;
                if (d < best) {
                    best = d;
                    row = rw;
                }
            }
            return row;
        }
        function insertionIndexAt(all, x, y, currentIndex) {
            if (!all.length)
                return 0;
            const rows = groupRows(all);
            if (y < rows[0].top)
                return 0;
            if (y > rows[rows.length - 1].bottom)
                return all.length;
            const row = nearestRow(rows, y);
            if (!row)
                return all.length;
            const SLOP = 6;
            for (const it of row.items) {
                const center = it.rect.left + it.rect.width / 2;
                if (currentIndex === it.index) {
                    if (x > center + SLOP)
                        continue;
                    return it.index;
                }
                if (currentIndex === it.index + 1) {
                    if (x >= center - SLOP)
                        return it.index + 1;
                    return it.index;
                }
                if (x <= center)
                    return it.index;
            }
            return row.items[row.items.length - 1].index + 1;
        }
        function currentPlaceholderIndex(ph, all) {
            const kids = /** @type {HTMLElement[]} */ Array.from(gridEl.children || []);
            let idx = 0;
            for (const child of kids) {
                if (child === ph)
                    return idx;
                if (child && child.classList && child.classList.contains('tool-card'))
                    idx++;
            }
            return all.length;
        }
        /** 找到指针当前落点对应的插入位置，把占位块移过去 */
        function updatePlaceholder(x, y) {
            const s = session;
            if (!s)
                return;
            const all = cards(); // 不含被拖的（已在 body 下）
            const ph = s.placeholder;
            if (!ph)
                return;
            const currentIndex = currentPlaceholderIndex(ph, all);
            const nextIndex = insertionIndexAt(all, x, y, currentIndex);
            if (nextIndex === currentIndex)
                return;
            /* 起点：改 DOM 前各卡片此刻的视觉位置（可能正处于上一段让位动画中，
             * 用当前视觉位置才能无缝接上，而不是跳回旧格位） */
            const beforeVisual = new Map();
            for (const c of all)
                beforeVisual.set(c, rectOf(c));
            const target = all[nextIndex] || null;
            if (target)
                gridEl.insertBefore(ph, target);
            else
                gridEl.appendChild(ph);
            /* 终点：改 DOM 后的布局位置（不受 transform 影响） */
            const nextLayouts = new Map();
            const moved = [];
            for (const c of all) {
                const next = gridLocalOf(c);
                nextLayouts.set(c, next);
                const old = s.layoutRects && s.layoutRects.get(c);
                if (!old || Math.abs(old.left - next.left) > 0.5 || Math.abs(old.top - next.top) > 0.5)
                    moved.push(c);
            }
            s.layoutRects = nextLayouts;
            if (moved.length)
                flip(moved, beforeVisual, 160);
        }
        function releasePointerCapture(el, pointerId) {
            try {
                if (el && typeof el.releasePointerCapture === 'function' && typeof pointerId === 'number') {
                    if (typeof el.hasPointerCapture !== 'function' || el.hasPointerCapture(pointerId)) {
                        el.releasePointerCapture(pointerId);
                    }
                }
            }
            catch (e) { }
        }
        function detachActiveDrag(s) {
            document.removeEventListener('pointerup', onPointerUp, true);
            document.removeEventListener('pointercancel', onPointerUp, true);
            if (root && typeof root.removeEventListener === 'function')
                root.removeEventListener('blur', onWindowBlur);
            try {
                const el0 = s.el;
                if (el0 && typeof el0.removeEventListener === 'function')
                    el0.removeEventListener('lostpointercapture', onLostPointerCapture);
            }
            catch (e) { }
            releasePointerCapture(s.el, s.pointerId);
        }
        function settleDraggedElement(s) {
            const el = s.el;
            const ph = s.placeholder;
            el.classList.remove('tool-card-dragging');
            el.style.transition = '';
            el.style.transform = '';
            el.style.width = '';
            el.style.height = '';
            /* 把卡片放回占位块的位置，然后移除占位块 */
            if (ph && ph.parentElement) {
                ph.parentElement.insertBefore(el, ph);
                ph.remove();
            }
            else {
                gridEl.appendChild(el);
            }
            dragging = null;
        }
        function playDropAnimation(s, cancelX, cancelY) {
            const el = s.el;
            const nowRect = rectOf(el);
            const dropX = Number.isFinite(s.dropX) ? s.dropX : (Number.isFinite(s.lastX) ? s.lastX : cancelX);
            const dropY = Number.isFinite(s.dropY) ? s.dropY : (Number.isFinite(s.lastY) ? s.lastY : cancelY);
            if (!(s.originRect && typeof dropX === 'number' && typeof dropY === 'number' && Number.isFinite(dropX) && Number.isFinite(dropY)))
                return;
            const dx = (dropX - s.originRect.width / 2) - nowRect.left;
            const dy = (dropY - s.originRect.height / 2) - nowRect.top;
            if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1)
                return;
            el.style.transition = 'none';
            el.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
            void el.offsetWidth;
            el.style.transition = 'transform ' + RETURN_MS + 'ms cubic-bezier(.2,.8,.2,1)';
            el.style.transform = '';
            const onSettle = (ev) => {
                if (ev.propertyName !== 'transform')
                    return;
                el.removeEventListener('transitionend', onSettle);
                el.style.transition = '';
            };
            el.addEventListener('transitionend', onSettle);
        }
        function notifyReorder() {
            if (typeof o.onReorder !== 'function')
                return;
            try {
                const ids = cards().map(idOfEl).filter((x) => typeof x === 'string' && Boolean(x));
                o.onReorder(ids);
            }
            catch (err) { /* 持久化失败不该影响界面 */ }
        }
        function finishDrag(s, cancelX, cancelY, swallow) {
            flow.dispatch(swallow ? 'drop' : 'cancel');
            flow.dispatch('settle');
            detachActiveDrag(s);
            /* 与 beginDrag 成对：漏掉这一句会让全站从此不能选中任何文字 */
            document.body.classList.remove('card-dragging-active');
            settleDraggedElement(s);
            /* 真的拖过才需要吞 click（只是按下没移动的不吞，否则点不开工具）。
             * 只有 pointerup 收尾才可能紧跟一次浏览器 click；blur / 失联恢复不吞，
             * 否则用户切回来后 400ms 内的正常点击会被莫名吃掉。 */
            if (swallow)
                swallowUntil = Date.now() + 400;
            playDropAnimation(s, cancelX, cancelY);
            notifyReorder();
        }
        function onPointerUp(e) {
            if (!session || e.pointerId !== session.pointerId)
                return;
            const s = session;
            session = null;
            if (!s.started) {
                dragging = null;
                return;
            }
            finishDrag(s, undefined, undefined, e.type === 'pointerup');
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
         * 这里在 attach 时就挂到 document 捕获阶段，并且只在 destroy() 时移除
         * （以前 onPointerUp 里顺手 remove 了它，导致同页第一次拖完就再也拖不动）。 */
        document.addEventListener('pointermove', onPointerMove, true);
        document.addEventListener('pointerup', onPointerEndIdle, true);
        document.addEventListener('pointercancel', onPointerEndIdle, true);
        /* 【选择 dragstart 也拦掉】否则 Chromium 会尝试原生拖拽图片/文字 */
        function onDragStart(e) { e.preventDefault(); }
        gridEl.addEventListener('pointerdown', onPointerDown);
        gridEl.addEventListener('dragstart', onDragStart);
        function cleanupDestroyDragState() {
            if (dragging) {
                /* 切页/重绘正好发生在拖拽中途时，被拖的卡片在 body 下，占位块还在网格里。
                 * 这里必须把卡片换回占位块，否则页面快照里只剩一个空占位，卡片永久消失。 */
                try {
                    const ph = (session && session.placeholder) ||
                        (typeof gridEl.querySelector === 'function' ? gridEl.querySelector('.tool-card-placeholder') : null);
                    if (ph && ph.parentElement)
                        ph.parentElement.insertBefore(dragging, ph);
                    else if (dragging.parentElement === document.body)
                        gridEl.appendChild(dragging);
                    if (ph)
                        ph.remove();
                    dragging.classList.remove('tool-card-dragging');
                    dragging.style.transition = '';
                    dragging.style.transform = '';
                    dragging.style.width = '';
                    dragging.style.height = '';
                }
                catch (e) { }
            }
            else if (session && session.placeholder) {
                try {
                    session.placeholder.remove();
                }
                catch (e) { }
            }
        }
        function clearInlineCardStyles() {
            /* 让位动画可能还在进行，连带清掉其它卡片上残留的内联 transition/transform */
            try {
                for (const c of cards()) {
                    if (c && c.style) {
                        if (c.style.transition)
                            c.style.transition = '';
                        if (c.style.transform)
                            c.style.transform = '';
                    }
                }
            }
            catch (e) { }
        }
        return {
            destroy() {
                gridEl.removeEventListener('pointerdown', onPointerDown);
                gridEl.removeEventListener('dragstart', onDragStart);
                gridEl.removeEventListener('transitionend', onFlipEnd);
                if (gridEl.classList)
                    gridEl.classList.remove('card-drag-enabled');
                document.removeEventListener('pointerup', rememberDrop, true);
                document.removeEventListener('pointermove', onPointerMove, true);
                document.removeEventListener('pointerup', onPointerEndIdle, true);
                document.removeEventListener('pointercancel', onPointerEndIdle, true);
                document.removeEventListener('pointerup', onPointerUp, true);
                document.removeEventListener('pointercancel', onPointerUp, true);
                document.removeEventListener('click', onClickCapture, true);
                if (root && typeof root.removeEventListener === 'function')
                    root.removeEventListener('blur', onWindowBlur);
                if (session && session.started) {
                    try {
                        const el0 = session.el;
                        if (el0 && typeof el0.removeEventListener === 'function')
                            el0.removeEventListener('lostpointercapture', onLostPointerCapture);
                    }
                    catch (e) { }
                    releasePointerCapture(session.el, session.pointerId);
                }
                cleanupDestroyDragState();
                clearInlineCardStyles();
                dragging = null;
                session = null;
                /* 【拖拽态必须在这里也摘掉】body.card-dragging-active 上挂着
                 * user-select: none 与 cursor: grabbing（R39/R40）。若正好在拖拽中途
                 * 切页 / 卸载本模块，pointerup 不会再到达 document，这个类就一直留在
                 * body 上 —— 表现是全站从此选不中任何文字、光标永远是抓取手，
                 * 而且用户完全看不出原因。js/app.js 的 onCleanup 里有同样一句，
                 * 但那是"页面级清理"，模块级销毁必须自己兜住。 */
                try {
                    document.body.classList.remove('card-dragging-active');
                }
                catch (e) { }
            },
        };
    }
    /** @returns {{ state?: { favorites?: string[] }; refresh?: () => void; onCleanup?: (fn: () => void) => void } | undefined} */
    function appOfRoot(r) { return r.App; }
    /**
     * 收藏页排序：只重排当前可见的收藏，隐藏/失效收藏保留原索引。
     * 顺序来源是 App.state.favorites；写盘失败回滚并让 App.refresh() 重画。
     * @param {HTMLElement} gridEl
     * @returns {{destroy:Function}|null}
     */
    function attachFavorites(gridEl) {
        const App = appOfRoot(root);
        if (!App || !App.state)
            return null;
        const state = App.state;
        const h = attach(gridEl, {
            idOf: (el) => (el && el.dataset ? el.dataset.toolId || null : null),
            onReorder: (ids) => {
                if (!Array.isArray(ids) || !ids.length)
                    return;
                const old = Array.isArray(state.favorites) ? state.favorites.slice() : [];
                const visible = new Set(ids);
                let k = 0;
                const next = old.map((id) => (visible.has(id) ? ids[k++] : id));
                /* DOM 与 state 对不上（收藏在拖拽期间被删/加）时不动数据，避免丢收藏。 */
                if (k !== ids.length)
                    return;
                state.favorites = next;
                const api = root.api;
                const ch = root.Channels;
                const fail = (e) => {
                    state.favorites = old;
                    const msg = '收藏顺序保存失败：' + ((api && api.errText) ? api.errText(e) : String(e?.message || e));
                    if (root.ui && root.ui.toast)
                        root.ui.toast(msg, 'error');
                    if (typeof App.refresh === 'function')
                        App.refresh();
                };
                try {
                    Promise.resolve((api && ch) ? api.invoke(ch.CHANNELS.STORE.SET, 'favorites', next) : null).catch(fail);
                }
                catch (e) {
                    fail(e);
                }
            },
        });
        if (h && typeof App.onCleanup === 'function') {
            App.onCleanup(() => {
                try {
                    h.destroy();
                }
                catch (e) { }
                try {
                    const d = root.document;
                    if (d) {
                        d.querySelectorAll('.tool-card-dragging').forEach((el) => el.remove());
                        d.querySelectorAll('.tool-card-placeholder').forEach((el) => el.remove());
                        d.body.classList.remove('card-dragging-active');
                    }
                }
                catch (e) { }
            });
        }
        return h;
    }
    root.CardDrag = { attach, attachFavorites, rectOf, flip, createDragFlow, DRAG_FLOW, DRAG_THRESHOLD, RETURN_MS };
})(typeof globalThis !== 'undefined' ? globalThis : this);
