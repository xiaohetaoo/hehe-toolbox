/* 模块：生活辅助 —— 节日与纪念日
 *
 * ============ 它解决的是「今天/最近是什么日子」 ============
 * 日历页能查农历，但那是「我想知道某天是初几」；这一页回答的是另一个问题：
 * 「今天是不是个日子」「我离某某的生日还有几天」。所以它不做月历，只做三块：
 *   ① 今天：公历 + 农历 + 节日（含一句应景的话）；
 *   ② 未来 30 天：会遇到的节日（公历 + 农历 + 清明这类节气）；
 *   ③ 我的纪念日：自己加的（生日、结婚纪念日、还贷日……），可增可删。
 *
 * ============ 判定逻辑不在这里 ============
 * 节日表、农历判定、倒数天数全在 lib/holidays.js（纯函数、有单测）。
 * 这里只负责「取农历 → 喂给纯函数 → 画出来」，以及**写盘**。
 *
 * ============ 农历只取整月，不逐日取 ============
 * 「未来 30 天」若一天一次 IPC，就是 30 次往返（日历页踩过同样的坑，
 * 见 ipc 里 LUNAR.MONTH 的注释）。这里按「月」取两次（本月 + 下月），
 * 再从数组里按日取，跨月时自动多取一个月。
 *
 * ============ 写盘失败必须说出来 ============
 * 纪念日是本页唯一的持久数据。STORE.SET 失败（磁盘满、数据文件被占用）时
 * 若只是静默回滚，用户会以为「加了又没了」是 bug。见 saveList。
 */
(function () {
    const Channels = window.Channels;
    const { register } = window.Registry;
    const { div, btn, h, icon, toast, switchEl } = window.ui;
    const { invoke } = window.api;
    const Holidays = window.Holidays;
    const MOD = 'life';
    const T = (zh, vars) => (typeof TT === 'function' ? TT('festival', zh, vars) : zh);
    const isEn = () => !!(window.i18n && window.i18n.lang === 'en');
    const K_ENABLED = 'festival.enabled';
    const K_LIST = 'festival.anniversaries';
    register({
        id: 'festival', name: '节日与纪念日', nameEn: 'Festivals & Dates', module: MOD, icon: 'gift', i18n: true,
        desc: '今天是什么日子、离某个纪念日还有几天；可自己添加纪念日',
        descEn: 'What today is, how many days until a date you care about, and your own list of anniversaries',
        keywords: ['节日', '纪念日', '生日', '农历', '倒数', '中秋', '春节'],
        render(page) {
            if (!Holidays) {
                page.appendChild(div('empty-tip', T('节日模块没有加载成功，请重启后再试。')));
                return;
            }
            const H = Holidays;
            const date = H.today();
            const alive = () => page.isConnected !== false;
            let enabled = true;
            let list = [];
            /* 写盘串行化：快速连点「添加/删除」或连续拨开关时，后一次读到旧值时
             * 会覆盖前一次结果；且初始化异步读回也可能把用户刚做的改动改回去。 */
            let enabledTouched = false, enabledChain = Promise.resolve(true);
            let listChain = Promise.resolve(true);
            let listReadyResolve = null;
            const listReady = new Promise((r) => { listReadyResolve = () => r(true); });
            function resolveListReady() { const fn = listReadyResolve; if (fn) {
                listReadyResolve = null;
                fn();
            } }
            let upcomingSeq = 0;
            /* 农历按「年-月」缓存整月数组：未来 30 天最多横跨两个月，
             * 所以最多两次 IPC，而不是 30 次。 */
            const monthCache = new Map();
            async function lunarMonth(y, m) {
                const key = y + '-' + m;
                if (monthCache.has(key))
                    return monthCache.get(key) ?? null;
                let arr = null;
                try {
                    const r = await invoke(Channels.CHANNELS.LUNAR.MONTH, y, m);
                    arr = (r && Array.isArray(r.items)) ? r.items : null;
                }
                catch (e) {
                    arr = null;
                }
                monthCache.set(key, arr);
                return arr;
            }
            /** 取某天的农历；越界/失败返回 null（上层只判公历节日）。 */
            async function lunarOf(y, m, d) {
                const arr = await lunarMonth(y, m);
                if (!arr)
                    return null;
                const item = arr[d - 1];
                return (item && typeof item === 'object') ? item : null;
            }
            function applySw() {
                try {
                    sw.classList.toggle('on', enabled);
                    sw.setAttribute('aria-checked', enabled ? 'true' : 'false');
                }
                catch (e) { }
            }
            function saveEnabled(v) {
                enabledTouched = true;
                const run = enabledChain.then(async () => {
                    try {
                        await invoke(Channels.CHANNELS.STORE.SET, K_ENABLED, v);
                        enabled = v;
                        return true;
                    }
                    catch (e) {
                        /* 写盘失败时把开关视觉退回最后一次确认保存的状态，避免界面说开着而磁盘没存。 */
                        applySw();
                        if (alive())
                            toast(T('保存失败：{e}', { e: window.api.errText(e) }), 'error');
                        return false;
                    }
                });
                enabledChain = run.catch(() => false);
                return run;
            }
            function changeList(builder) {
                const run = listChain.then(async () => {
                    await listReady;
                    const next = builder(list);
                    if (!next)
                        return false;
                    try {
                        await invoke(Channels.CHANNELS.STORE.SET, K_LIST, next);
                        list = next;
                        paintList();
                        paintUpcoming();
                        return true;
                    }
                    catch (e) {
                        /* 不更新内存里的 list —— 界面必须与磁盘一致，否则用户以为加上了。 */
                        if (alive())
                            toast(T('保存失败：{e}', { e: window.api.errText(e) }), 'error', 4200);
                        return false;
                    }
                });
                listChain = run.catch(() => false);
                return run;
            }
            /* ---------- 今天 ---------- */
            const todayCard = div('card');
            todayCard.appendChild(div('card-title', icon('gift'), ' ' + T('今天')));
            const todayBody = div('fest-today');
            todayCard.appendChild(todayBody);
            page.appendChild(todayCard);
            /* ---------- 未来 30 天 ---------- */
            const upCard = div('card');
            upCard.appendChild(div('card-title', icon('calendar'), ' ' + T('未来 30 天')));
            const upBody = div('fest-upcoming');
            upCard.appendChild(upBody);
            page.appendChild(upCard);
            /* ---------- 我的纪念日 ---------- */
            const annivCard = div('card');
            annivCard.appendChild(div('card-title', icon('heart'), ' ' + T('我的纪念日')));
            const nameInput = h('input', { class: 'input input-sm', type: 'text', maxlength: '24', placeholder: T('例如：妈妈的生日') });
            const monthSel = h('select', { class: 'select input-sm' });
            const daySel = h('select', { class: 'select input-sm' });
            for (let m = 1; m <= 12; m++) {
                monthSel.appendChild(h('option', { value: String(m) }, T('{m} 月', { m: m })));
            }
            monthSel.value = String(date.m);
            function fillDays() {
                const m = Number(monthSel.value) || 1;
                const max = m === 2 ? 29 : H.daysInMonth(m, 2001);
                const keep = Number(daySel.value) || 1;
                daySel.innerHTML = '';
                for (let d = 1; d <= max; d++)
                    daySel.appendChild(h('option', { value: String(d) }, T('{d} 日', { d: d })));
                daySel.value = String(Math.min(keep, max));
            }
            fillDays();
            monthSel.addEventListener('change', fillDays);
            const addBtn = btn(T('添加'), 'btn-primary btn-sm', async () => {
                const name = nameInput.value.trim();
                if (!name) {
                    toast(T('先给这个日子起个名字'), 'warn');
                    nameInput.focus();
                    return;
                }
                const m = Number(monthSel.value), d = Number(daySel.value);
                /* 查重与条数上限放进队列里按最新 list 判断，避免连点两次都通过校验。 */
                const ok = await changeList((cur) => {
                    if (cur.some((x) => x.m === m && x.d === d && x.name === name)) {
                        if (alive())
                            toast(T('这一条已经在列表里了'), 'warn');
                        return null;
                    }
                    /* 上限与 normalize 保持一致（40 条）：到顶了要明说，
                     * 否则 normalize 会静默丢掉这一条，用户只觉得「加了没反应」。 */
                    if (cur.length >= 40) {
                        if (alive())
                            toast(T('最多只能保存 40 条纪念日'), 'warn');
                        return null;
                    }
                    return H.normalize(cur.concat([{ name: name, m: m, d: d }]));
                });
                if (ok) {
                    nameInput.value = '';
                    if (alive())
                        toast(T('已添加：{name}', { name: name }), 'success', 2200);
                }
            });
            nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter')
                addBtn.click(); });
            annivCard.appendChild(div('form-row', h('span', { class: 'form-label' }, T('名称')), nameInput, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('日期')), monthSel, daySel, addBtn));
            annivCard.appendChild(div('field-hint', T('纪念日按「每年这一天」重复，不需要写年份；2 月 29 日在平年按 3 月 1 日算。')));
            const listBox = div('anniv-list');
            annivCard.appendChild(listBox);
            page.appendChild(annivCard);
            /* ---------- 首页横幅开关 ---------- */
            const optCard = div('card');
            optCard.appendChild(div('card-title', icon('sliders'), ' ' + T('显示')));
            const sw = switchEl(true, (v) => { saveEnabled(v); }, T('在首页顶部显示「今天是什么日子」'));
            optCard.appendChild(div('form-row', h('span', { class: 'form-label' }, T('首页横幅')), sw));
            optCard.appendChild(div('field-hint', T('只在今天确实是节日、或 7 天内有过纪念日时出现；也可以当天点「×」收起。')));
            page.appendChild(optCard);
            function paintToday(lunar) {
                todayBody.innerHTML = '';
                const fest = H.detect(date, lunar);
                const line = [date.y + '-' + (date.m < 10 ? '0' : '') + date.m + '-' + (date.d < 10 ? '0' : '') + date.d];
                if (lunar && lunar.monthCn)
                    line.push(T('农历{m}{d}', { m: lunar.monthCn, d: lunar.dayCn || '' }));
                todayBody.appendChild(div('fest-date', line.join(' · ')));
                if (fest) {
                    const name = isEn() ? fest.en : fest.zh;
                    const greet = isEn() ? fest.greetEn : fest.greetZh;
                    todayBody.appendChild(div('fest-name', name));
                    if (greet)
                        todayBody.appendChild(div('fest-greet', greet));
                }
                else {
                    todayBody.appendChild(div('field-hint', T('今天不是节日。下面是最近会遇到的几个。')));
                }
            }
            async function paintUpcoming() {
                /* 并发重绘保护：保存/删除会触发多次重绘，旧的一轮若在 await 之后继续
                 * 往同一个容器 append，会把行重复塞进去。以最后一次调用为准。 */
                const my = ++upcomingSeq;
                upBody.innerHTML = '';
                const days = H.nextDays(date, 30);
                const monthLoads = new Map();
                for (const day of days) {
                    const key = day.y + '-' + day.m;
                    if (!monthLoads.has(key))
                        monthLoads.set(key, lunarMonth(day.y, day.m));
                }
                await Promise.all(Array.from(monthLoads.values()));
                if (my !== upcomingSeq)
                    return;
                const lunarAt = (y, m, dd) => {
                    const arr = monthCache.get(y + '-' + m);
                    if (!arr)
                        return null;
                    const item = arr[dd - 1];
                    return (item && typeof item === 'object') ? item : null;
                };
                const rows = H.upcomingHolidays(date, 30, lunarAt);
                /* 纪念日混排进来：用户真正在意的是「接下来哪个先到」，
                 * 分成两张表会让他自己去比日期。 */
                const soon = H.upcoming(list, date, 30);
                for (const s of soon) {
                    rows.push({ y: date.y, m: s.item.m, d: s.item.d, anniv: s.item, days: s.days });
                }
                if (my !== upcomingSeq)
                    return;
                rows.sort((a, b) => a.days - b.days);
                if (!rows.length) {
                    upBody.appendChild(div('empty-tip', T('未来 30 天没有节日，也没有纪念日。')));
                    return;
                }
                for (const r of rows) {
                    const row = div('fest-row');
                    const when = r.days === 0 ? T('今天') : r.days === 1 ? T('明天') : T('还有 {n} 天', { n: r.days });
                    row.appendChild(div('fest-row-when', when));
                    row.appendChild(div('fest-row-date', H.dateText(r.m, r.d, isEn() ? 'en' : 'zh')));
                    const label = r.anniv
                        ? r.anniv.name
                        : (r.fest ? (isEn() ? r.fest.en : r.fest.zh) : '');
                    row.appendChild(div('fest-row-name' + (r.anniv ? ' anniv' : ''), label));
                    upBody.appendChild(row);
                }
            }
            function paintList() {
                listBox.innerHTML = '';
                if (!list.length) {
                    listBox.appendChild(div('empty-tip', T('还没有添加纪念日。上面填个名字和日期就能加。')));
                    return;
                }
                for (const item of list) {
                    const row = div('anniv-row');
                    row.appendChild(div('anniv-name', item.name));
                    row.appendChild(div('anniv-date', H.dateText(item.m, item.d, isEn() ? 'en' : 'zh')));
                    const days = H.anniversaryDays(date, item.m, item.d);
                    row.appendChild(div('anniv-days', days === 0 ? T('今天') : T('还有 {n} 天', { n: days })));
                    const del = btn(T('删除'), 'btn-sm btn-text', async () => {
                        const target = { name: item.name, m: item.m, d: item.d };
                        /* 按字段匹配而非对象引用：添加/规范化会生成新对象，旧引用可能对不上。 */
                        const ok = await changeList((cur) => cur.filter((x) => !(x.name === target.name && x.m === target.m && x.d === target.d)));
                        if (ok && alive())
                            toast(T('已删除'), 'success', 1800);
                    });
                    row.appendChild(del);
                    listBox.appendChild(row);
                }
            }
            /* 首屏：先画「今天」与开关（不依赖 IPC），再补农历、未来 30 天与列表。 */
            paintToday(null);
            paintList();
            upBody.appendChild(div('empty-tip', T('正在读取农历…')));
            (async () => {
                try {
                    const [e, raw, lunar] = await Promise.all([
                        invoke(Channels.CHANNELS.STORE.GET, K_ENABLED, true),
                        invoke(Channels.CHANNELS.STORE.GET, K_LIST, []),
                        lunarOf(date.y, date.m, date.d),
                    ]);
                    /* 用户可能在读回前已拨过开关：不要把旧值盖回去。 */
                    if (!enabledTouched) {
                        enabled = e !== false;
                        /* switchEl 返回的是 div.switch（用 class="on" + aria-checked 表示状态），
                         * 不是 <input>，所以没有 .checked 可写。 */
                        applySw();
                    }
                    list = H.normalize(raw);
                    resolveListReady();
                    paintToday(lunar);
                    paintList();
                    await paintUpcoming();
                }
                catch (err) {
                    resolveListReady();
                    upcomingSeq++;
                    upBody.innerHTML = '';
                    upBody.appendChild(div('empty-tip', T('读取失败：{e}', { e: window.api.errText(err) })));
                }
            })();
        },
    });
})();
