/* 模块：开发调试 —— 屏幕取色器（独立文件，避免单文件过大） */
(function () {
    const Channels = window.Channels;
    const { register } = window.Registry;
    const { escapeHtml, div, btn, toast, copyText } = window.ui;
    const { invoke, isDesktop } = window.api;
    const MOD = 'dev';
    const T = (zh, vars) => (typeof TT === 'function' ? TT('dev', zh, vars) : zh);
    /* ---------- 屏幕取色器 ---------- */
    register({ i18n: true,
        id: 'color-picker', name: '屏幕取色器', nameEn: 'Screen Color Picker', module: MOD, icon: 'target',
        desc: '截取屏幕后放大取色，支持 HEX/RGB 复制', descEn: 'Capture the screen, zoom in and copy the HEX / RGB value',
        keywords: ['取色', '拾色', '截屏', '颜色'],
        render(page) {
            const preview = h('div', { style: { width: '120px', height: '120px', borderRadius: '10px', border: '1px solid var(--border)', background: 'var(--page-bg)' } });
            const valEl = div('');
            valEl.style.marginTop = '10px';
            /* 取色器自己的 HSL/HSV 换算。
             * 不引用别处同名函数：color-convert 的 rgbToHsl 在另一个 register()
             * 的闭包里，这里拿不到（eslint 的 no-undef 已经指出来了）。 */
            function rgbToHsl(r, g, b) {
                const rr = r / 255, gg = g / 255, bb = b / 255;
                const max = Math.max(rr, gg, bb), min = Math.min(rr, gg, bb);
                const l = (max + min) / 2;
                let h = 0, sl = 0;
                if (max !== min) {
                    const d = max - min;
                    sl = l > 0.5 ? d / (2 - max - min) : d / (max + min);
                    if (max === rr)
                        h = ((gg - bb) / d + (gg < bb ? 6 : 0));
                    else if (max === gg)
                        h = ((bb - rr) / d + 2);
                    else
                        h = ((rr - gg) / d + 4);
                    h *= 60;
                }
                return [Math.round(h), Math.round(sl * 100), Math.round(l * 100)];
            }
            function rgbToHsv(r, g, b) {
                const rr = r / 255, gg = g / 255, bb = b / 255;
                const max = Math.max(rr, gg, bb), min = Math.min(rr, gg, bb);
                const v = max;
                const s2 = max === 0 ? 0 : (max - min) / max;
                let h = 0;
                if (max !== min) {
                    const d = max - min;
                    if (max === rr)
                        h = ((gg - bb) / d + (gg < bb ? 6 : 0));
                    else if (max === gg)
                        h = ((bb - rr) / d + 2);
                    else
                        h = ((rr - gg) / d + 4);
                    h *= 60;
                }
                return [Math.round(h), Math.round(s2 * 100), Math.round(v * 100)];
            }
            function calcPickPoint({ screenX, screenY, bounds, dpr, canvasW, canvasH }) {
                const scale = dpr || 1;
                const bx = (bounds && bounds.x) || 0;
                const by = (bounds && bounds.y) || 0;
                const px = Math.round((screenX - bx) * scale);
                const py = Math.round((screenY - by) * scale);
                const inX = px >= 0 && px < (canvasW || 0);
                const inY = py >= 0 && py < (canvasH || 0);
                if (!inX || !inY) {
                    /* 夹到最近的合法像素，便于界面仍能显示"边界处的颜色"而不是黑 */
                    const cx = Math.max(0, Math.min((canvasW || 1) - 1, px));
                    const cy = Math.max(0, Math.min((canvasH || 1) - 1, py));
                    return { px, py, cx, cy, inRange: false };
                }
                return { px, py, cx: px, cy: py, inRange: true };
            }
            /* ---- 历史色板 ---- */
            /* 存最近 12 个颜色。12 是两行 6 列的容量：
             * 再多会占掉取色区的位置，再少又不足以"取一组配色"。 */
            const HISTORY_MAX = 12;
            const history = []; // [{ hex, r, g, b }]
            const historyBox = div('color-history');
            /* 【取色覆盖层的清理句柄：只留最近一次】
             * 第四轮审查抓到的泄漏：原实现每次 pick() 都新建一个 cleanup 闭包并
             * 调 App.onCleanup(cleanup)。而 app.js 的 onCleanup 按**引用**去重
             * （indexOf），每次都是新函数 → 永远不命中；它也没有撤销接口，
             * 只在切页时统一执行。于是取 20 次色就在 pageCleanupFns 里堆 20 个
             * 闭包，每个都捕获整屏 canvas（1080p ≈ 8MB，4K ≈ 33MB）与 dataUrl，
             * 一直到离开页面才释放。
             * 现在：页面级只登记一个稳定闭包，pick() 只更新槽位里的清理函数。 */
            let pickCleanup = null;
            /* 【取色流程也要有代次与单飞】
             * 原实现只清了「已经建好的遮罩」，没有管「截图还在路上」的那一段：
             *   · 连点两次「开始取色」会并发两次 SCREEN.CAPTURE，两个遮罩叠在一起，
             *     pickCleanup 只留最后一个，先建的那个再也清不掉；
             *   · 截图 await 期间切页，onLeave 时 pickCleanup 还是 null，什么也没清；
             *     await 回来后仍会把遮罩挂到已经换掉的页面上。
             * 与媒体页的 runToken 同口径：每次取色拿一个代次，离页/重入都作废；
             * 作废后即使截图回来也只 remove 临时 img，不再碰 DOM。 */
            let pickSeq = 0;
            let picking = false;
            const dropPick = () => {
                pickSeq++;
                picking = false;
                if (!pickCleanup)
                    return;
                const fn = pickCleanup;
                pickCleanup = null;
                try {
                    fn();
                }
                catch (e) { /* 切页清理失败不影响主功能 */ }
            };
            /* 【页面生命周期】交给统一接入（模块缺失时是空壳，但 onLeave 仍执行）。 */
            const lcPicker = window.registerPageLifecycle
                ? window.registerPageLifecycle('color-picker', { onLeave: dropPick })
                : null;
            if (!lcPicker)
                window.App.onCleanup(dropPick);
            function rgbToHex(r, g, b) {
                return '#' + [r, g, b].map((x) => {
                    const v = Math.max(0, Math.min(255, Math.round(x)));
                    return v.toString(16).padStart(2, '0');
                }).join('').toUpperCase();
            }
            /* CSS 变量写法：design token 场景下比裸 HEX 好用得多 */
            function cssVarOf(hex) { return 'var(--c-' + hex.replace('#', '').toLowerCase() + ')'; }
            /* Win32 COLORREF 是 0x00BBGGRR（注意是 BGR 顺序，不是 RGB）——
             * 这个顺序反直觉，写反了得到的颜色会红蓝互换。 */
            function colorRefOf(r, g, b) {
                const v = ((b & 0xff) << 16) | ((g & 0xff) << 8) | (r & 0xff);
                return '0x' + v.toString(16).toUpperCase().padStart(6, '0');
            }
            function hslOf(r, g, b) {
                const [h, s, l] = rgbToHsl(r, g, b);
                return h + ', ' + s + '%, ' + l + '%';
            }
            function pushHistory(hex, r, g, b) {
                /* 去重：同一个颜色反复取（比如对着同一个按钮点了几次）
                 * 只留最近一次，否则历史里全是同一个色，没有参考价值。 */
                const i = history.findIndex((x) => x.hex === hex);
                if (i >= 0)
                    history.splice(i, 1);
                history.unshift({ hex, r, g, b });
                if (history.length > HISTORY_MAX)
                    history.length = HISTORY_MAX;
                paintHistory();
            }
            function paintHistory() {
                historyBox.innerHTML = '';
                if (!history.length) {
                    historyBox.appendChild(div('field-hint', T('取到的颜色会出现在这里，最多保留 ') + HISTORY_MAX + T(' 个')));
                    return;
                }
                history.forEach((c) => {
                    const chip = div('color-chip');
                    chip.style.background = c.hex;
                    chip.title = (c.hex || rgbToHex(c.r, c.g, c.b))
                        + ' · rgb(' + c.r + ', ' + c.g + ', ' + c.b + ')';
                    window.ui.makeButtonLike(chip, T('颜色 ') + c.hex);
                    /* 点击回填到主取色区，方便"再取一个对比"或复制别的格式 */
                    chip.addEventListener('click', () => {
                        /* 回填到主取色区：只有 preview 与 valEl 两个展示位，
                         * 不像 color-convert 那样有四组输入框。 */
                        preview.style.background = c.hex;
                        valEl.innerHTML = '<span class="mono" style="user-select:text">'
                            + c.hex + ' · rgb(' + c.r + ', ' + c.g + ', ' + c.b + ')</span> ';
                        valEl.appendChild(btn(T('复制 HEX'), 'btn-sm btn-text', () => copyText(c.hex)));
                        paintFormats(c.hex, c.r, c.g, c.b);
                    });
                    historyBox.appendChild(chip);
                });
            }
            /* 多格式输出行：四种"别的地方要用"的写法，各自一个复制按钮。
             * 取色器的价值有一半在"不用自己换算"——所以这里给的是成品字符串。 */
            const formatsBox = div('');
            function paintFormats(hex, r, g, b) {
                formatsBox.innerHTML = '';
                const [hh, ss, vv] = rgbToHsv(r, g, b);
                const rows = [
                    ['HEX', hex],
                    ['rgb()', 'rgb(' + r + ', ' + g + ', ' + b + ')'],
                    ['hsl()', 'hsl(' + hslOf(r, g, b).replace(/,\s*/g, ' ').replace(/%,\s*/g, '%, ').replace(', ', ', ') + ')'],
                    ['hsv()', 'hsv(' + hh + ', ' + ss + '%, ' + vv + '%)'],
                    [T('CSS 变量'), cssVarOf(hex)],
                    ['Win32 COLORREF', colorRefOf(r, g, b)],
                ];
                for (const [label, val] of rows) {
                    formatsBox.appendChild(div('form-row', h('span', { class: 'form-label', style: { minWidth: '110px' } }, label), h('code', { class: 'mono', style: { flex: '1', userSelect: 'text' } }, val), btn(T('复制'), 'btn-sm btn-text', () => copyText(val))));
                }
            }
            async function pick() {
                if (!isDesktop)
                    return toast(T('桌面端可用（需要屏幕捕获）'), 'warn');
                if (picking)
                    return;
                picking = true;
                const my = ++pickSeq;
                let shot = null;
                try {
                    const cap = await invoke(Channels.CHANNELS.SCREEN.CAPTURE);
                    if (my !== pickSeq)
                        return;
                    shot = h('img', { src: cap.dataUrl, style: { position: 'fixed', left: '-9999px', top: '-9999px' } });
                    document.body.appendChild(shot);
                    /* 图片加载失败时 onload 永远不会触发；只等 800ms 超时的话，
                     * 后面会拿 0×0 的画布继续建遮罩，表现为“取色器打开了但取不到色”。
                     * onerror 也 resolve，随后统一按 naturalWidth 判断并给出明确错误。 */
                    await new Promise((resolve) => {
                        if (shot.complete && shot.naturalWidth)
                            return resolve();
                        shot.onload = resolve;
                        shot.onerror = resolve;
                        setTimeout(resolve, 800);
                    });
                    if (my !== pickSeq)
                        return;
                    if (!shot.naturalWidth || !shot.naturalHeight)
                        throw new Error(T('屏幕截图加载失败（图片为空或格式不受支持）'));
                    const canvas = h('canvas');
                    canvas.width = shot.naturalWidth;
                    canvas.height = shot.naturalHeight;
                    const c2d = window.Canvas2d.get(canvas);
                    if (!c2d)
                        throw new Error(T('屏幕截图无法创建画布'));
                    c2d.drawImage(shot, 0, 0);
                    shot.remove();
                    shot = null;
                    // 放大镜遮罩
                    const mask = div('pick-overlay');
                    const mag = h('canvas', { class: 'pick-magnifier' });
                    mag.width = 160;
                    mag.height = 160;
                    const info = div('pick-info', T('移动鼠标取色，点击确认，Esc 取消'));
                    document.body.appendChild(mask);
                    document.body.appendChild(mag);
                    document.body.appendChild(info);
                    const ctx = window.Canvas2d.get(mag);
                    if (!ctx) {
                        mask.remove();
                        mag.remove();
                        info.remove();
                        throw new Error(T('放大镜无法创建画布'));
                    }
                    const dpr = cap.display.scaleFactor;
                    let cur = null;
                    function onMove(e) {
                        const pt = calcPickPoint({
                            screenX: e.screenX, screenY: e.screenY,
                            bounds: cap.display.bounds, dpr,
                            canvasW: canvas.width, canvasH: canvas.height,
                        });
                        cur = { px: pt.cx, py: pt.cy, css: { x: e.clientX, y: e.clientY }, inRange: pt.inRange };
                        const size = 40, half = 20;
                        ctx.imageSmoothingEnabled = false;
                        ctx.clearRect(0, 0, 160, 160);
                        if (pt.inRange) {
                            try {
                                ctx.drawImage(canvas, pt.px - half, pt.py - half, size, size, 0, 0, 160, 160);
                                ctx.strokeStyle = '#fff';
                                ctx.lineWidth = 2;
                                ctx.strokeRect(72, 72, 16, 16);
                            }
                            catch (err) { }
                        }
                        /* 放大镜 160×160，贴着鼠标右下放；靠近屏幕右下角时必须夹回
                         * 视口内，否则取色器自己的放大镜和说明会跑到屏幕外，用户看不到色值。 */
                        const vw = window.innerWidth, vh = window.innerHeight;
                        const mx = Math.min(Math.max(8, e.clientX + 20), Math.max(8, vw - 168));
                        const myTop = Math.min(Math.max(8, e.clientY + 20), Math.max(8, vh - 168));
                        mag.style.left = mx + 'px';
                        mag.style.top = myTop + 'px';
                        info.style.left = mx + 'px';
                        info.style.top = Math.min(myTop + 172, Math.max(8, vh - 28)) + 'px';
                        if (!pt.inRange) {
                            info.textContent = T('已超出屏幕范围（鼠标在其他显示器上）');
                            return;
                        }
                        try {
                            const d = ctx.getImageData(80, 80, 1, 1).data;
                            const hex = '#' + [d[0], d[1], d[2]].map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
                            info.textContent = `${hex}  rgb(${d[0]}, ${d[1]}, ${d[2]})`;
                        }
                        catch (err) { }
                    }
                    async function onClick() {
                        if (!cur)
                            return;
                        /* 越界时不要取色：那个点根本不在截图里，getImageData 给的是
                         * 画布边缘的残留像素（或是黑的），拿它当结果会误导用户。 */
                        if (!cur.inRange) {
                            toast(T('已超出屏幕范围，请把鼠标移到被截取的显示器上'), 'warn');
                            return;
                        }
                        try {
                            const d = ctx.getImageData(80, 80, 1, 1).data;
                            const hex = '#' + [d[0], d[1], d[2]].map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
                            preview.style.background = hex;
                            /* 【"复制为"面板必须跟着取色刷新】不调 paintFormats 的话，
                             * 面板一直停在初始默认色（#165DFF）的各格式 —— 用户取完色
                             * 照着复制，拿到的是另一个颜色的写法。历史色块点击路径有调，
                             * 主取色路径漏了，两条路径必须一致。 */
                            paintFormats(hex, d[0], d[1], d[2]);
                            /* 取到的颜色同时进历史色板：连续取几个色再一起去用是常态，
                             * 每取一个就覆盖上一个的话，用户必须"取一个粘一个"。 */
                            pushHistory(hex, d[0], d[1], d[2]);
                            valEl.innerHTML = `<span class="mono" style="user-select:text">${escapeHtml(hex)} · rgb(${d[0]}, ${d[1]}, ${d[2]})</span> `;
                            valEl.appendChild(btn(T('复制 HEX'), 'btn-sm btn-text', () => copyText(hex)));
                        }
                        catch (err) {
                            toast(T('取色失败'), 'error');
                        }
                        cleanup();
                    }
                    function onKey(e) { if (e.key === 'Escape')
                        cleanup(); }
                    function cleanup() {
                        mask.remove();
                        mag.remove();
                        info.remove();
                        document.removeEventListener('mousemove', onMove);
                        document.removeEventListener('keydown', onKey);
                        mask.removeEventListener('click', onClick);
                        /* 清空槽位：否则切页时会对已经清理过的对象再 remove 一次 */
                        if (pickCleanup === cleanup)
                            pickCleanup = null;
                        if (pickSeq === my)
                            picking = false;
                    }
                    /* 【只更新槽位，不要再往 onCleanup 里塞新闭包】见上面 pickCleanup 的说明 */
                    pickCleanup = cleanup;
                    mask.addEventListener('mousemove', onMove);
                    mask.addEventListener('click', onClick);
                    document.addEventListener('keydown', onKey);
                }
                catch (e) {
                    if (my === pickSeq)
                        toast(window.api.errText(e), 'error');
                }
                finally {
                    if (shot)
                        shot.remove();
                    if (my === pickSeq)
                        picking = false;
                }
            }
            page.appendChild(div('card', div('card-title', T('取色')), btn(T('开始取色'), 'btn-primary btn-lg', pick, 'target'), div('form-row', preview, valEl), div('field-hint', T('点击后截取当前屏幕，在放大镜中选取像素颜色，按 Esc 退出'))));
            page.appendChild(div('card', div('card-title', T('复制为')), div('field-hint', T('取色后这里会出现各种可直接粘贴的写法')), formatsBox));
            page.appendChild(div('card', div('card-title', T('历史色板')), div('field-hint', T('点色块可回填到上方并查看各格式')), historyBox, div('form-row', btn(T('清空历史'), 'btn-sm btn-text', () => {
                history.length = 0;
                paintHistory();
            }))));
            /* 初次渲染：两处都是空容器，不调一次的话页面刚打开时
             * "复制为"与"历史色板"两个卡片里什么都没有，看起来像坏了。 */
            paintHistory();
            paintFormats('#165DFF', 22, 93, 255);
        }
    });
})();
