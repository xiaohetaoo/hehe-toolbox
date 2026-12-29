/* 屏幕量尺渲染逻辑：刻度绘制、拖动移动与边缘拉伸。 */
(function () {
    const params = new URLSearchParams(location.search);
    let EN = document.documentElement.lang === 'en';
    const hehe = window.hehe;
    function applyLang() {
        EN = document.documentElement.lang === 'en';
        const rzS = document.getElementById('rzStart'), rzE = document.getElementById('rzEnd');
        const toggle = document.getElementById('toggle'), close = document.getElementById('close');
        if (rzS)
            rzS.title = EN ? 'Drag to shorten' : '拖动可缩短标尺';
        if (rzE)
            rzE.title = EN ? 'Drag to lengthen' : '拖动可伸长标尺';
        if (toggle)
            toggle.title = EN ? 'Toggle orientation' : '横竖切换';
        if (close)
            close.title = EN ? 'Close (or double-click ruler / Esc)' : '关闭(或双击标尺 / Esc)';
    }
    applyLang();
    window.addEventListener('hehe-lang', applyLang);
    let dir = params.get('dir') === 'v' ? 'v' : 'h';
    document.documentElement.dataset.dir = dir;
    const canvas = document.getElementById('c');
    const tip = document.getElementById('tip');
    function draw() {
        const dpr = window.devicePixelRatio || 1;
        const w = window.innerWidth, h = window.innerHeight;
        canvas.width = w * dpr;
        canvas.height = h * dpr;
        canvas.style.width = w + 'px';
        canvas.style.height = h + 'px';
        const ctx = window.Canvas2d.get(canvas);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = 'rgba(15,23,42,0.82)';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.font = '10px Consolas, monospace';
        ctx.lineWidth = 1;
        const PHYS_MAJOR = 100, PHYS_MID = 50, PHYS_MINOR = 10;
        if (dir === 'h') {
            ctx.beginPath();
            ctx.moveTo(0, h - 6);
            ctx.lineTo(w, h - 6);
            ctx.stroke();
            for (let phys = 0; phys <= Math.ceil(w * dpr); phys += PHYS_MINOR) {
                const x = phys / dpr;
                const len = phys % PHYS_MAJOR === 0 ? 14 : phys % PHYS_MID === 0 ? 9 : 5;
                ctx.beginPath();
                ctx.moveTo(x, h - 6);
                ctx.lineTo(x, h - 6 - len);
                ctx.stroke();
                if (phys % PHYS_MAJOR === 0 && phys > 0)
                    ctx.fillText(String(phys), x + 2, h - 22);
            }
        }
        else {
            ctx.beginPath();
            ctx.moveTo(6, 0);
            ctx.lineTo(6, h);
            ctx.stroke();
            for (let phys = 0; phys <= Math.ceil(h * dpr); phys += PHYS_MINOR) {
                const y = phys / dpr;
                const len = phys % PHYS_MAJOR === 0 ? 14 : phys % PHYS_MID === 0 ? 9 : 5;
                ctx.beginPath();
                ctx.moveTo(6, y);
                ctx.lineTo(6 + len, y);
                ctx.stroke();
                if (phys % PHYS_MAJOR === 0 && phys > 0) {
                    ctx.save();
                    ctx.translate(16, y - 2);
                    ctx.rotate(-Math.PI / 2);
                    ctx.fillText(String(phys), 0, 8);
                    ctx.restore();
                }
            }
        }
        if (hehe && hehe.isDev)
            window.__drawn = true;
    }
    let dragging = false, grabDX = 0, grabDY = 0, pendingMove = null, moveRaf = 0;
    let resizing = null, pendingResize = null, resizeRaf = 0;
    function pushResize(len, edge) {
        pendingResize = [len, edge];
        if (resizeRaf || !hehe)
            return;
        resizeRaf = requestAnimationFrame(() => {
            resizeRaf = 0;
            if (!pendingResize || !hehe)
                return;
            const [l, eg] = pendingResize;
            const w = dir === 'h' ? l : window.innerWidth;
            const h = dir === 'h' ? window.innerHeight : l;
            hehe.invoke(window.Channels.CHANNELS.WIN.RULER_RESIZE, Math.round(w), Math.round(h), eg).catch(() => { });
        });
    }
    function pushMove() {
        if (moveRaf || !pendingMove || !hehe)
            return;
        moveRaf = requestAnimationFrame(() => {
            moveRaf = 0;
            if (pendingMove && hehe)
                hehe.invoke(window.Channels.CHANNELS.WIN.RULER_MOVE, pendingMove[0], pendingMove[1]).catch(() => { });
        });
    }
    window.addEventListener('mousedown', (e) => {
        const target = /** @type {Element | null} */ (void 0, e.target);
        if (target && target.closest('#ctrl'))
            return;
        const rz = target ? target.closest('.rz') : null;
        if (rz) {
            resizing = {
                edge: rz.id === 'rzStart' ? 'start' : 'end',
                w0: window.innerWidth, h0: window.innerHeight,
                sx0: e.screenX, sy0: e.screenY
            };
            return;
        }
        dragging = true;
        grabDX = e.screenX - window.screenX;
        grabDY = e.screenY - window.screenY;
    });
    window.addEventListener('mousemove', (e) => {
        if (resizing) {
            const d = dir === 'h' ? (e.screenX - resizing.sx0) : (e.screenY - resizing.sy0);
            const len = resizing.edge === 'end'
                ? (dir === 'h' ? resizing.w0 + d : resizing.h0 + d)
                : (dir === 'h' ? resizing.w0 - d : resizing.h0 - d);
            pushResize(len, resizing.edge);
            tip.style.display = 'block';
            tip.style.left = (e.clientX + 12) + 'px';
            tip.style.top = Math.max(2, e.clientY - 22) + 'px';
            tip.textContent = Math.round(Math.max(len, 0)) + ' px';
            return;
        }
        if (dragging) {
            pendingMove = [e.screenX - grabDX, e.screenY - grabDY];
            pushMove();
        }
        const v = dir === 'h' ? e.screenX - window.screenX : e.screenY - window.screenY;
        tip.style.display = 'block';
        tip.style.left = (e.clientX + 12) + 'px';
        tip.style.top = Math.max(2, e.clientY - 22) + 'px';
        tip.textContent = v + ' px';
    });
    window.addEventListener('mouseup', () => { dragging = false; resizing = null; pendingMove = null; pendingResize = null; });
    document.addEventListener('mouseout', (e) => { if (!e.relatedTarget) {
        tip.style.display = 'none';
        dragging = false;
        resizing = null;
        pendingMove = null;
        pendingResize = null;
    } });
    window.addEventListener('blur', () => { dragging = false; resizing = null; pendingMove = null; pendingResize = null; });
    window.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
    function closeRuler() {
        try {
            if (hehe)
                hehe.invoke(window.Channels.CHANNELS.WIN.RULER_CLOSE).catch(() => { });
        }
        catch (e) { }
        try {
            window.close();
        }
        catch (e) { }
    }
    const closeBtn = document.getElementById('close');
    const bar = document.getElementById('bar');
    const toggle = document.getElementById('toggle');
    if (closeBtn)
        closeBtn.addEventListener('click', closeRuler);
    if (bar)
        bar.addEventListener('dblclick', closeRuler);
    if (toggle)
        toggle.addEventListener('click', async () => {
            try {
                if (hehe) {
                    await hehe.invoke(window.Channels.CHANNELS.WIN.RULER, dir === 'h' ? 'v' : 'h');
                    return;
                }
            }
            catch (e) { }
            closeRuler();
        });
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape')
        closeRuler(); });
    window.addEventListener('resize', draw);
    draw();
})();
