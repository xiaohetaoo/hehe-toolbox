/* 模块：生活辅助 —— 番茄钟 / 日历农历 / 便签待办 / 屏幕标尺 */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    /* Lint 说明：解构里引入了没用到的工具函数，属于共享模块既有写法。 */
    const { div, btn, toast, pad2, fmtDate, makeButtonLike } = window.ui;
    const { invoke, isDesktop } = window.api;
    const MOD = 'life';
    /* ---------- 番茄钟 / 倒计时 ---------- */
    const T = (zh, vars) => (typeof TT === 'function' ? TT('life', zh, vars) : zh);
    register({ i18n: true,
        id: 'pomodoro', name: '番茄钟 / 倒计时', nameEn: 'Pomodoro', module: MOD, icon: 'timer',
        desc: '专注计时、正计时、倒计时，完成自动提醒', descEn: 'Pomodoro timer with focus and break cycles',
        keywords: ['番茄钟', '专注', '倒计时', '计时'],
        render(page) {
            let mode = 'pomodoro'; // pomodoro | countdown | stopwatch
            let total = 25 * 60, remain = 25 * 60, running = false, timer = null, startTs = 0;
            let swElapsed = 0; // 秒表已累计秒数：暂停时冻结，开始时用它扣回锚点
            const display = h('div', { class: 'stat-num', style: { fontSize: '64px', textAlign: 'center', fontVariantNumeric: 'tabular-nums', position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)' } }, '25:00');
            /* 【状态文字用 --text-2】这是「专注模式 · 25 分钟」「休息 · 5 分钟」——
             * 用户靠它确认当前处于哪个阶段，13px 正文配 3.24:1 容易看漏。 */
            const statusText = h('div', { style: { textAlign: 'center', color: 'var(--text-2)', marginBottom: '10px' } }, T('专注模式 · 25 分钟'));
            // 数字叠在圆环中央，作为一个整体呈现
            const ring = h('div', { style: { position: 'relative', display: 'flex', justifyContent: 'center', margin: '10px 0 18px' } });
            const canvas = h('canvas', { width: 220, height: 220 });
            ring.appendChild(canvas);
            ring.appendChild(display);
            const workIn = h('input', { type: 'number', class: 'input input-sm', value: '25', min: '1', max: '120', style: { width: '70px' } });
            const restIn = h('input', { type: 'number', class: 'input input-sm', value: '5', min: '1', max: '60', style: { width: '70px' } });
            const countIn = h('input', { type: 'number', class: 'input input-sm', value: '4', min: '1', max: '20', style: { width: '70px' } });
            let pomodoros = 0, targetPomodoros = 4, phase = 'work';
            /* 【「已完成」必须是可更新的节点，不是一次性文本】
             * 原来是 h('span', ..., `已完成 ${pomodoros}`) —— 字符串在 render 时就定死了，
             * 之后 pomodoros 再变也不会刷新，用户永远看到「已完成 0」。 */
            const doneEl = h('span', { class: 'field-hint' }, '');
            function paintDone() { doneEl.textContent = T('已完成 {v0} / {v1}', { v0: pomodoros, v1: targetPomodoros }); }
            /* 【「目标番茄数」输入框必须真的被读取】
             * countIn 原来创建后从未被读过，targetPomodoros 恒为 4 ——
             * 用户改成 8 也没用，toast 里永远显示 (1/4)。
             * 在一轮开始之前（setMode 与 start 的第一次开始）读一次即可：
             * 中途改目标会让「已完成 N」的含义漂移。 */
            function readTarget() {
                const v = parseInt(countIn.value, 10);
                targetPomodoros = Math.max(1, Math.min(20, Number.isFinite(v) ? v : 4));
                paintDone();
            }
            /* 【时长必须夹取】`<input min max>` 只约束步进按钮，用户直接敲 0、
             * -5 或 9999 都能填进去：0 被 `|| 25` 悄悄换成 25；-5 得到 total=-300，
             * 第一个 tick 就判「到点」，用户看到的是"点开始立刻完成"；9999 分钟
             * 则让这一轮永远结束不了、环上的进度也失去意义。休息时长同理。
             * 夹到界面标称的范围（专注 1-120 分、休息 1-60 分），与 README 一致。 */
            function readMinutes(el, def, max) {
                const v = parseInt(el.value, 10);
                const n = Number.isFinite(v) ? v : def;
                return Math.min(max, Math.max(1, n)) * 60;
            }
            function fmt(sec) { sec = Math.max(0, Math.ceil(sec)); return `${pad2(Math.floor(sec / 60))}:${pad2(sec % 60)}`; }
            function drawRing(ratio, color) {
                const ctx = window.Canvas2d.get(canvas);
                const cs = getComputedStyle(document.documentElement);
                ctx.clearRect(0, 0, 220, 220);
                ctx.lineWidth = 10;
                ctx.strokeStyle = cs.getPropertyValue('--border').trim() || '#E5E6EB';
                ctx.beginPath();
                ctx.arc(110, 110, 95, 0, Math.PI * 2);
                ctx.stroke();
                ctx.strokeStyle = color || cs.getPropertyValue('--primary').trim() || '#165DFF';
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.arc(110, 110, 95, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.001, ratio));
                ctx.stroke();
            }
            function tick() {
                const elapsed = (Date.now() - startTs) / 1000;
                if (mode === 'stopwatch') {
                    display.textContent = fmt(elapsed);
                    display.style.fontSize = '48px';
                    drawRing((elapsed % 60) / 60);
                    return;
                }
                remain = total - elapsed;
                if (remain <= 0) {
                    finishPhase();
                    return;
                }
                display.textContent = fmt(remain);
                drawRing(remain / total);
            }
            /* 【系统通知必须收口，而且绝不能抛到调用方】
             * finishPhase() 由 setInterval(tick, 200) 调起。裸的 new Notification()
             * 在通知权限被拒 / 平台不支持 / 构造参数异常时会抛，而这三处正好写在
             * 状态推进语句**之前**：
             *   · 倒计时分支：抛了之后 remain = total; resetDisplay(); 永远执行不到
             *     —— 正好把「再点开始会立刻又结束」那个已修回归重新引回来；
             *   · 番茄钟分支：phase / total / remain / start() 全被跳过，
             *     状态机停在半途，界面不再走动。
             * 全项目另外两处（app.js、sys-tools.js）本来就包了 try/catch，
             * 只有这三处漏了 —— 收成一个助手，以后不会再漏。 */
            function notify(body) {
                try {
                    if (typeof Notification === 'undefined')
                        return;
                    /* 权限未授予时构造会直接抛（或被静默丢弃），先判一次更稳。 */
                    if (Notification.permission === 'denied')
                        return;
                    new Notification(T('核核工具箱'), { body: body });
                }
                catch (e) { /* 通知失败不影响计时 */ }
            }
            async function finishPhase() {
                stop();
                if (mode === 'countdown') {
                    display.textContent = '00:00';
                    /* 【这里曾有一句 clip:write-text ''，已删除】
                     * 倒计时结束会**清空用户剪贴板** —— 而番茄钟、休息两条分支都没有
                     * 这个动作，代码里也找不出任何理由解释它（不是粘贴、不是复制）。
                     * 用户可能正好复制了一段要粘贴的内容，倒计时一响就没了。
                     * 提醒本身已经由 toast + Notification 完成，不需要碰剪贴板。 */
                    toast(T('⏰ 倒计时结束！'), 'success', 4000);
                    notify(T('倒计时结束！'));
                    /* 【结束后必须把 remain 复位，否则再点「开始计时」会立刻又结束】
                     * remain 此刻已经是 <= 0。start() 按
                     *   startAt = Date.now() - (total - remain) * 1000
                     * 重锚，remain<=0 意味着"已经过去的时间 >= total"，
                     * 于是第一个 tick 立刻判定到点、再弹一次「倒计时结束」。
                     * 用户看到的是：再点开始 -> 马上又弹一次完成提示 -> 必须先点「重置」。
                     * 番茄钟分支末尾本来就有 remain = total; resetDisplay();，
                     * 这里是唯一漏掉复位的一条路径。
                     * 只复位、不自动 start —— 保持"结束后不自动重启"的现有行为。 */
                    remain = total;
                    resetDisplay();
                    return;
                }
                if (phase === 'work') {
                    pomodoros++;
                    paintDone();
                    toast(T('完成一个番茄！({v0}/{v1})，休息一下', { v0: pomodoros, v1: targetPomodoros }), 'success', 4000);
                    const restMin = readMinutes(restIn, 5, 60) / 60;
                    notify(T('完成第 {v0} 个番茄，休息 {v1} 分钟', { v0: pomodoros, v1: restMin }));
                    phase = 'rest';
                    total = restMin * 60;
                    statusText.textContent = T('休息中 · {v0} 分钟', { v0: restMin });
                }
                else {
                    toast(T('休息结束，开始新番茄'), 'success', 3000);
                    notify(T('休息结束，开始新的专注！'));
                    phase = 'work';
                    total = readMinutes(workIn, 25, 120);
                    statusText.textContent = T('专注模式 · 第 {v0} 个番茄', { v0: pomodoros + 1 });
                }
                remain = total;
                resetDisplay();
                start();
            }
            function resetDisplay() {
                display.textContent = fmt(mode === 'stopwatch' ? 0 : total);
                drawRing(1);
            }
            function start() {
                if (running)
                    return;
                running = true;
                /* 【秒表必须从暂停点续计】原来秒表分支写死 `- 0`，锚点被拉回当前时刻，
                 * 于是「暂停 → 再点开始」等于把已计时清零重来（番茄钟/倒计时因为
                 * 用 (total - remain) 重锚而没这个问题）。
                 * 这里给秒表另存一个已计秒数 swElapsed，暂停时冻结，开始时扣回去。 */
                if (mode === 'stopwatch') {
                    startTs = Date.now() - swElapsed * 1000;
                }
                else {
                    startTs = Date.now() - (total - remain) * 1000;
                }
                timer = setInterval(tick, 200);
            }
            function stop() {
                // 暂停/切换前先把秒表的已计时冻结下来，供 start() 扣回
                if (mode === 'stopwatch' && running)
                    swElapsed = (Date.now() - startTs) / 1000;
                running = false;
                if (timer != null)
                    clearInterval(timer);
                timer = null;
            }
            /* 【切页处理】计时器跨页存续是常见预期，但整页销毁时 DOM 也没了，
             * 计时器留着会变成「看不见还在跑」的幽灵任务。
             * 折中做法：切页时停表，但**明确告知**用户已经停了，
             * 而不是静默归零让人以为功能坏了。 */
            /* 【页面生命周期】交给 lib/page-lifecycle 统一调度。
             * 模块没加载时退回下面的原始注册，行为与迁移前完全一致。 */
            const lclife = window.PageLifecycle
                ? window.PageLifecycle.create('life', {
                    onLeave() {
                        if (!running)
                            return;
                        stop();
                        toast(T('计时已暂停（离开页面会导致计时停止）'), 'warn', 2600);
                    },
                })
                : null;
            if (lclife) {
                window.App.onCleanup(() => lclife.leave());
            }
            else {
                /* 退回原实现 */
                window.App.onCleanup(() => {
                    if (!running)
                        return;
                    stop();
                    toast(T('计时已暂停（离开页面会导致计时停止）'), 'warn', 2600);
                });
            }
            ;
            function setMode(m) {
                stop();
                mode = m;
                phase = 'work';
                swElapsed = 0; // 切模式/重置都要把秒表累计清零，否则「重置」后会从旧值接着走
                if (m === 'pomodoro') {
                    readTarget();
                    total = readMinutes(workIn, 25, 120);
                    statusText.textContent = T('专注模式 · 第 {v0} 个番茄', { v0: pomodoros + 1 });
                    display.style.fontSize = '64px';
                }
                else if (m === 'countdown') {
                    total = readMinutes(workIn, 25, 120);
                    statusText.textContent = T('倒计时模式');
                    display.style.fontSize = '64px';
                }
                else {
                    statusText.textContent = T('正计时（秒表）');
                    display.style.fontSize = '48px';
                }
                remain = total;
                resetDisplay();
            }
            const btns = {};
            for (const [m, label, iconName] of [['pomodoro', T('番茄钟'), 'timer'], ['countdown', T('倒计时'), 'clock'], ['stopwatch', T('正计时'), 'activity']]) {
                btns[m] = btn(label, 'btn-sm btn-secondary', () => {
                    setMode(m);
                    Object.values(btns).forEach(b => b.className = 'btn btn-sm btn-seg btn-secondary');
                    btns[m].className = 'btn btn-sm btn-seg btn-primary';
                }, iconName);
                btns[m].classList.add('btn-seg');
            }
            const startBtn = btn(T('开始计时'), 'btn-primary', () => {
                if (mode === 'countdown') {
                    total = readMinutes(workIn, 25, 120);
                    /* 【改了时长要把 remain 拉回新上界】原先是 25 分钟倒计时暂停在
                     * 10:00，用户把时长改成 5 分再点开始：total=300、remain=600，
                     * 重锚后倒计时从 10:00 往下走、圆环进度超过 100%，看起来完全坏了。 */
                    if (remain > total)
                        remain = total;
                }
                start();
            }, 'play');
            const pauseBtn = btn(T('暂停'), 'btn-secondary', () => { stop(); if (mode !== 'stopwatch')
                startTs = Date.now() - (total - remain) * 1000; }, 'timer');
            const resetBtn = btn(T('重置'), 'btn-secondary', () => { stop(); setMode(mode); }, 'refresh');
            drawRing(1);
            page.appendChild(div('card', div('card-title', T('模式'), ...Object.values(btns)), statusText, ring, div('form-row', startBtn, pauseBtn, resetBtn)));
            page.appendChild(div('card', div('card-title', T('参数')), div('form-row', h('span', { class: 'form-label' }, T('专注时长（分）')), workIn, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('休息（分）')), restIn, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('目标番茄数')), countIn, doneEl)));
            /* 首屏就把「已完成 0 / 目标 N」算出来（原来这里是一次性文本，永远是 0）。
             * 加 change 监听：用户改目标后立刻反映到文案上，不用等到开始计量。 */
            readTarget();
            countIn.addEventListener('change', readTarget);
        }
    });
    /* ---------- 日历与农历 ---------- */
    register({ i18n: true,
        id: 'calendar-lunar', name: '日历与农历', nameEn: 'Calendar & Lunar', module: MOD, icon: 'calendar',
        desc: '公农历互转、月历视图、节日与节气查询', descEn: 'Solar and lunar date conversion with festivals and the 24 solar terms',
        keywords: ['日历', '农历', '节气', '黄历'],
        render(page) {
            const alive = () => page.isConnected !== false;
            /* 【today 不能只在 render 时取一次】工具箱常驻后台，用户很可能开着过夜：
             * 固定的 `const today` 会让第二天的日历仍把昨天标成「今天」，
             * 而「今天」按钮（唯一的纠正入口）也会跳回昨天。每次重绘取一次。 */
            let today = new Date();
            let viewYear = today.getFullYear(), viewMonth = today.getMonth();
            const header = div('form-row');
            const grid = div('');
            const info = div('');
            let drawSeq = 0; // 连续点 ‹/› 时丢弃过期的绘制，避免两份日历交错
            async function loadMonthData(year, month, token) {
                try {
                    const r = await invoke(Channels.CHANNELS.LUNAR.MONTH, year, month);
                    if (token !== drawSeq)
                        return undefined;
                    const norm = (x) => (x && x !== -1 && x.yearCn ? x : null);
                    return r && Array.isArray(r.items) ? r.items.map(norm) : null;
                }
                catch (e) {
                    return null;
                }
            }
            async function fetchOneLunar(year, month, day, token) {
                try {
                    const got = await invoke(Channels.CHANNELS.LUNAR.S2L, year, month, day);
                    if (token !== drawSeq)
                        return undefined;
                    return (got && got !== -1 && got.yearCn) ? got : null;
                }
                catch (e) {
                    return null;
                }
            }
            function lunarLabelOf(l) {
                if (!l)
                    return '';
                return l.isTerm ? (l.term || '') : (l.lDay === 1 ? l.monthCn : l.dayCn);
            }
            function makeCalendarDayCell(d, l) {
                const lunarText = lunarLabelOf(l);
                const isToday = d === today.getDate() && viewMonth === today.getMonth() && viewYear === today.getFullYear();
                const td = h('td', { style: { padding: '8px 4px', borderRadius: '6px', cursor: 'pointer', background: isToday ? 'var(--primary)' : 'transparent', color: isToday ? '#fff' : 'var(--text-1)' } }, h('div', { style: { fontWeight: isToday ? 600 : 400 } }, String(d)), h('div', { style: { fontSize: '11px', color: isToday ? 'rgba(255,255,255,0.85)' : 'var(--text-2)' } }, lunarText));
                makeButtonLike(td, viewYear + '-' + pad2(viewMonth + 1) + '-' + pad2(d) + (lunarText ? ' ' + lunarText : ''));
                td.addEventListener('click', () => showInfo(viewYear, viewMonth + 1, d));
                return td;
            }
            async function draw() {
                const t = ++drawSeq;
                today = new Date(); // 跨零点后重绘 / 点「今天」都以最新日期为准
                header.innerHTML = '';
                header.appendChild(btn('‹', 'btn-sm btn-secondary', () => { viewMonth--; if (viewMonth < 0) {
                    viewMonth = 11;
                    viewYear--;
                } draw(); }));
                header.appendChild(h('span', { style: { fontWeight: 600, fontSize: '16px', minWidth: '140px', textAlign: 'center' } }, T('{v0} 年 {v1} 月', { v0: viewYear, v1: viewMonth + 1 })));
                header.appendChild(btn('›', 'btn-sm btn-secondary', () => { viewMonth++; if (viewMonth > 11) {
                    viewMonth = 0;
                    viewYear++;
                } draw(); }));
                header.appendChild(btn(T('今天'), 'btn-sm btn-text', () => { const now = new Date(); viewYear = now.getFullYear(); viewMonth = now.getMonth(); draw(); }));
                grid.innerHTML = '';
                const first = new Date(viewYear, viewMonth, 1);
                const days = new Date(viewYear, viewMonth + 1, 0).getDate();
                const startWeek = first.getDay();
                const table = h('table', { style: { width: '100%', borderCollapse: 'collapse', textAlign: 'center' } });
                const thead = h('thead', null, h('tr', null, ...[T('日'), T('一'), T('二'), T('三'), T('四'), T('五'), T('六')].map(d => h('th', { scope: 'col', style: { padding: '8px 4px', color: 'var(--text-2)', fontWeight: 500 } }, d))));
                const tbody = h('tbody');
                let row = h('tr');
                const monthData = await loadMonthData(viewYear, viewMonth + 1, t);
                if (monthData === undefined)
                    return;
                for (let i = 0; i < startWeek; i++)
                    row.appendChild(h('td'));
                for (let d = 1; d <= days; d++) {
                    let l = monthData ? monthData[d - 1] : null;
                    if (!l && !monthData) {
                        l = await fetchOneLunar(viewYear, viewMonth + 1, d, t);
                        if (l === undefined)
                            return;
                    }
                    row.appendChild(makeCalendarDayCell(d, l));
                    if ((startWeek + d) % 7 === 0) {
                        tbody.appendChild(row);
                        row = h('tr');
                    }
                }
                if (row.children.length)
                    tbody.appendChild(row);
                table.appendChild(thead);
                table.appendChild(tbody);
                if (t !== drawSeq)
                    return;
                grid.appendChild(table);
                if (monthData && monthData.every((x) => !x)) {
                    grid.appendChild(div('field-hint', T('这个月超出农历可换算范围（约 1900–2100 年），只显示公历。')));
                }
            }
            // 详情请求同样要序号守卫：连续点 3 号、15 号时，若 3 号的 IPC 后返回，
            // 标题用的是后一次的 y/m/d，内容却是 3 号的农历 —— 用户看到自相矛盾的数据。
            let infoSeq = 0;
            async function showInfo(y, m, d) {
                const token = ++infoSeq;
                try {
                    const l = await invoke(Channels.CHANNELS.LUNAR.S2L, y, m, d);
                    if (token !== infoSeq)
                        return; // 已切到别的日期，丢弃过期响应
                    info.innerHTML = '';
                    /* 【越界日期要如实说，不能拼 undefined】solarlunar 返回 -1 时
                     * 原来会拼出「undefined年 undefinedundefined」这种卡片。 */
                    if (!l || l === -1 || !l.yearCn) {
                        info.appendChild(div('field-hint', T('这个日期超出农历可换算范围（约 1900–2100 年）。')));
                        return;
                    }
                    const card = div('card');
                    card.style.marginTop = '12px';
                    card.appendChild(div('card-title', T('{v0}-{v1}-{v2} 农历信息', { v0: y, v1: pad2(m), v2: pad2(d) })));
                    card.appendChild(window.ui.kvGrid([
                        [T('农历'), T('{v0}年 {v1}{v2}', { v0: l.yearCn, v1: l.monthCn, v2: l.dayCn })],
                        [T('生肖'), l.animal], [T('干支'), T('{v0}年 {v1}月 {v2}日', { v0: l.gzYear, v1: l.gzMonth, v2: l.gzDay })],
                        [T('节气'), l.isTerm ? l.term : T('无')], [T('星期'), l.ncWeek]
                    ]));
                    info.appendChild(card);
                }
                catch (e) {
                    if (token === infoSeq && alive())
                        toast(window.api.errText(e), 'error');
                }
            }
            // 公历→农历 & 农历→公历 转换器
            const convCard = div('card', div('card-title', T('公历 ↔ 农历 互转')));
            const sIn = h('input', { type: 'date', class: 'input input-sm' });
            sIn.value = `${today.getFullYear()}-${pad2(today.getMonth() + 1)}-${pad2(today.getDate())}`;
            const sBtn = btn(T('公历 → 农历'), 'btn-sm btn-primary', async () => {
                try {
                    /* 清空日期框后点按钮不能把 [0, undefined, undefined] 送进 IPC */
                    if (!sIn.value)
                        return toast(T('请先选择公历日期'), 'warn');
                    const [y, m, d] = sIn.value.split('-').map(Number);
                    if (!y || !m || !d)
                        return toast(T('公历日期不完整'), 'warn');
                    const l = await invoke(Channels.CHANNELS.LUNAR.S2L, y, m, d);
                    if (!alive())
                        return;
                    /* solarlunar 对越界日期返回 -1（实测 1800-01-01）—— 直接取属性
                     * 会显示「undefined年 undefinedundefined」 */
                    if (!l || l === -1 || !l.yearCn) {
                        sOut.textContent = T('这个日期超出农历可换算范围（约 1900–2100 年）');
                        return;
                    }
                    sOut.textContent = T('{v0}年 {v1}{v2}（{v3}年 · {v4}{v5}{v6}）', { v0: l.yearCn, v1: l.monthCn, v2: l.dayCn, v3: l.animal, v4: l.gzYear, v5: l.gzMonth, v6: l.gzDay });
                }
                catch (e) {
                    if (alive())
                        toast(window.api.errText(e), 'error');
                }
            });
            const sOut = h('span', { style: { userSelect: 'text' } }, '');
            const lY = h('input', { type: 'number', class: 'input input-sm', value: String(today.getFullYear()), style: { width: '90px' } });
            const lM = h('input', { type: 'number', class: 'input input-sm', value: '1', min: '1', max: '12', style: { width: '60px' } });
            const lD = h('input', { type: 'number', class: 'input input-sm', value: '1', min: '1', max: '30', style: { width: '60px' } });
            const lLeap = h('input', { type: 'checkbox', class: 'checkbox' });
            const lBtn = btn(T('农历 → 公历'), 'btn-sm btn-secondary', async () => {
                try {
                    const r = await invoke(Channels.CHANNELS.LUNAR.L2S, parseInt(lY.value), parseInt(lM.value), parseInt(lD.value), lLeap.checked);
                    if (!alive())
                        return;
                    if (r === -1) {
                        lOut.textContent = T('无效的农历日期');
                        return;
                    }
                    lOut.textContent = `${r.cYear}-${pad2(r.cMonth)}-${pad2(r.cDay)}`;
                }
                catch (e) {
                    if (alive())
                        lOut.textContent = window.api.errText(e);
                }
            });
            const lOut = h('span', { style: { userSelect: 'text' } }, '');
            convCard.appendChild(div('form-row', sIn, sBtn, sOut));
            convCard.appendChild(div('form-row', lY, T('年 农历'), lM, T('月'), lD, h('label', { class: 'field-hint' }, lLeap, T('闰月')), lBtn, lOut));
            page.appendChild(div('card', header, grid));
            page.appendChild(convCard);
            page.appendChild(info);
            draw();
            showInfo(today.getFullYear(), today.getMonth() + 1, today.getDate());
        }
    });
    /* ---------- 便签 / 待办 ---------- */
    register({ i18n: true,
        id: 'notes', name: '便签 / 待办', nameEn: 'Sticky Notes & To-do', module: MOD, icon: 'note',
        desc: '桌面便签与待办清单，本地保存', descEn: 'Desktop sticky notes and a to-do list, saved locally',
        keywords: ['便签', '待办', 'todo', '清单'],
        render(page) {
            const alive = () => page.isConnected !== false;
            const list = div('');
            const input = h('input', { class: 'input', placeholder: T('记录一条待办 / 便签，回车添加…'), style: { flex: '1' } });
            /* 坏 store 归一：notes 被手改成对象/字符串，或数组里混入 null/缺字段，
             * 下面任何一次 .length/.push/.find 都会抛。R24-02 的剩余点位之一。 */
            const asNotes = (raw) => (Array.isArray(raw) ? raw : [])
                .filter((x) => !!x && typeof x === 'object' && typeof x.id === 'string' && typeof x.text === 'string');
            /* 读-改-写串行化：两趟并发读同一旧数组时，后写会覆盖先写（丢条目/勾选回滚）。 */
            let writeChain = Promise.resolve();
            let loadSeq = 0;
            function mutate(fn) {
                const runTask = async () => {
                    try {
                        const items = asNotes(await invoke(Channels.CHANNELS.STORE.GET, 'notes', []));
                        await fn(items);
                        await invoke(Channels.CHANNELS.STORE.SET, 'notes', items);
                        await load();
                    }
                    catch (e) {
                        /* 【写盘失败不能装作成功】
                         * STORE.SET 失败（磁盘满、hehe-data.json 被占用、配额上限）
                         * 时原来什么都不说：复选框照样打勾、条目标为删除，界面全对，
                         * 可重启之后全部回滚 —— 用户会以为「便签有 bug，老是丢东西」。
                         * 这里必须说一次原因，并把异常继续往上传，让 add() 保留输入框。 */
                        try {
                            const msg = window.api.errText ? window.api.errText(e) : e?.message || String(e);
                            if (alive())
                                toast(T('便签保存失败：') + msg, 'error', 5000);
                        }
                        catch (e2) { }
                        throw e;
                    }
                };
                /* 上一轮失败后 writeChain 已经 rejected；若把恢复函数放在 .then 的第二个参数，
                 * 下一次 mutate 的 runTask 会被跳过却返回 resolved Promise，导致用户随后添加/勾选/删除
                 * 被静默丢弃。与 withEnvLock 一致：本轮失败照常向调用方抛出，但队列自身恢复可继续执行。 */
                const run = writeChain.then(runTask, runTask);
                writeChain = run.then(() => { }, () => { });
                return run;
            }
            async function load() {
                const loadToken = ++loadSeq;
                let items;
                try {
                    items = asNotes(await invoke(Channels.CHANNELS.STORE.GET, 'notes', []));
                }
                catch (e) {
                    if (loadToken === loadSeq && alive()) {
                        const msg = window.api.errText ? window.api.errText(e) : e?.message || String(e);
                        toast(T('便签读取失败：') + msg, 'error', 5000);
                    }
                    return;
                }
                if (loadToken !== loadSeq || !alive())
                    return;
                list.innerHTML = '';
                if (!items.length) {
                    list.appendChild(div('empty-tip', T('还没有便签，添加第一条吧')));
                    return;
                }
                for (const it of [...items].sort((a, b) => (Number(a.done) - Number(b.done)) || (b.time - a.time))) {
                    const cb = h('input', { type: 'checkbox', class: 'checkbox', checked: it.done });
                    cb.addEventListener('change', () => {
                        /* 失败已由 mutate 内部 toast；这里吞掉 rejection 只为避免
                         * 未处理的 promise 在控制台里堆栈刷屏。
                         * 【但界面要退回真实状态】勾选框是用户点下去的，写盘失败时
                         * mutate 已把原因说清，可这一行仍然显示「已勾上」——
                         * 用户以为已经改成功，直到下次刷新才发现又变回去了。
                         * 重新 load() 一次，让界面与磁盘上的内容一致。 */
                        mutate((cur) => {
                            const t = cur.find(x => x.id === it.id);
                            if (t)
                                t.done = cb.checked;
                        }).catch(() => { load().catch(() => { }); });
                    });
                    const row = div('form-row', cb, h('span', { style: { flex: '1', textDecoration: it.done ? 'line-through' : 'none', color: it.done ? 'var(--text-3)' : 'var(--text-1)', userSelect: 'text' } }, it.text), h('span', { class: 'field-hint' }, fmtDate(it.time, false)), btn(T('删除'), 'btn-sm btn-text', () => {
                        mutate((cur) => {
                            const idx = cur.findIndex(x => x.id === it.id);
                            if (idx >= 0)
                                cur.splice(idx, 1); // 重复点击时条目已删，避免 splice(-1) 误删末条
                        }).catch(() => { });
                    }));
                    list.appendChild(row);
                }
            }
            async function add() {
                const text = input.value.trim();
                if (!text)
                    return;
                /* 写盘失败时保留输入框里的文字 —— 清空会让人以为"已经加上了"，
                 * 而那条内容其实从没落盘。 */
                let ok = false;
                try {
                    await mutate((items) => {
                        items.push({ id: 'n' + Date.now(), text, done: false, time: Date.now() });
                    });
                    ok = true;
                }
                catch (e) { }
                if (ok)
                    input.value = '';
            }
            input.addEventListener('keydown', (e) => { if (isEnterCommit(e))
                add(); });
            page.appendChild(div('card', div('card-title', T('我的便签')), div('form-row', input, btn(T('添加'), 'btn-primary', add))));
            page.appendChild(div('card', div('card-title', T('清单')), list));
            /* 离页时旧读取结果会被存活守卫丢弃，回到页面必须重读一次。 */
            const lcNotes = window.registerPageLifecycle
                ? window.registerPageLifecycle('notes', { onEnter() { load(); } })
                : null;
            if (!lcNotes)
                window.App.onEnter(() => { load(); });
            load();
        }
    });
    /* ---------- 屏幕标尺 ---------- */
    register({ i18n: true,
        id: 'screen-ruler', name: '屏幕标尺', nameEn: 'Screen Ruler', module: MOD, icon: 'ruler',
        desc: '像素级透明悬浮标尺，横竖切换，实时读数', descEn: 'Measure pixels on screen with a horizontal or vertical ruler',
        keywords: ['标尺', '像素', '测量'],
        render(page) {
            page.appendChild(window.ui.placeholder('ruler', T('屏幕标尺'), T('点击下方按钮将打开一个透明悬浮的像素标尺窗口：支持横向 / 纵向切换；拖动标尺两端可伸长或缩短（最短 160 像素）；拖动标尺中部可挪位置；双击标尺或按 Esc 关闭。')));
            const openBtn = btn(T('打开横向标尺'), 'btn-primary btn-lg', () => openRuler('h'), 'ruler');
            const openVBtn = btn(T('打开纵向标尺'), 'btn-secondary btn-lg', () => openRuler('v'), 'ruler');
            async function openRuler(dir) {
                if (!isDesktop)
                    return toast(T('桌面端可用'), 'warn');
                try {
                    await invoke(Channels.CHANNELS.WIN.RULER, dir);
                }
                catch (e) {
                    if (page.isConnected !== false)
                        toast(window.api.errText(e), 'error');
                }
            }
            page.appendChild(div('card', div('form-row', openBtn, ' ', openVBtn)));
        }
    });
})();
