/* 首页顶部的「今天是什么日子」横幅（TypeScript 源）。 */
(function () {
    const w = Object(window);
    const { h, div, icon, toast } = w.ui;
    const Channels = w.Channels;
    const Holidays = w.Holidays;
    const K_ENABLED = 'festival.enabled';
    const K_LIST = 'festival.anniversaries';
    const K_MUTE = 'festival.mute';
    let lunarCache = { key: '', data: null };
    const T = (k, vars) => (w.i18n ? w.i18n.t(k, vars) : k);
    const isEn = () => !!(w.i18n && w.i18n.lang === 'en');
    function todayDate() {
        return Holidays && Holidays.today ? Holidays.today() : { y: 0, m: 0, d: 0 };
    }
    async function lunarOf(date) {
        const key = (Holidays && Holidays.ymd ? Holidays.ymd(date) : '') + '';
        if (!key)
            return null;
        if (lunarCache.key === key)
            return lunarCache.data;
        let data = null;
        try {
            data = await w.api.invoke(Channels.CHANNELS.LUNAR.S2L, date.y, date.m, date.d);
        }
        catch (e) {
            data = null;
        }
        if (!data || typeof data !== 'object')
            data = null;
        lunarCache = { key: key, data: data };
        return data;
    }
    function greetOf(festival) {
        if (!festival)
            return '';
        return isEn() ? (festival.greetEn || '') : (festival.greetZh || '');
    }
    function nameOf(festival) {
        if (!festival)
            return '';
        return isEn() ? (festival.en || '') : (festival.zh || '');
    }
    function decide(date, lunar, list) {
        if (!Holidays)
            return null;
        const festival = Holidays.detect(date, lunar);
        if (festival)
            return { kind: 'festival', festival: festival };
        const soon = Holidays.upcoming(list, date, 7);
        if (soon.length)
            return { kind: 'anniversary', item: soon[0].item, days: soon[0].days };
        return null;
    }
    function buildBanner(view, date, page) {
        const rgb = view.kind === 'festival'
            ? (view.festival && view.festival.rgb) || '120,140,200'
            : '120,140,200';
        const box = div('festival-banner');
        box.style.setProperty('--fb-tint', rgb);
        const ic = div('fb-icon');
        try {
            ic.appendChild(icon(view.kind === 'festival' ? 'gift' : 'calendar'));
        }
        catch (e) { /* 图标只是装饰 */ }
        box.appendChild(ic);
        const body = div('fb-body');
        let title = '';
        let sub = '';
        if (view.kind === 'festival') {
            const f = view.festival;
            title = nameOf(f) + ' · ' + Holidays.dateText(date.m, date.d, isEn() ? 'en' : 'zh');
            sub = greetOf(f);
        }
        else {
            const it = view.item;
            const wk = Holidays.whenKey(view.days);
            const when = wk.key === 'today' ? T('festival.today')
                : wk.key === 'tomorrow' ? T('festival.tomorrow')
                    : T('festival.inDays', { n: wk.n });
            title = T('festival.anniversaryTitle', { name: it.name, when: when });
            sub = T('festival.anniversarySub');
        }
        body.appendChild(div('fb-title', title));
        if (sub)
            body.appendChild(div('fb-sub', sub));
        box.appendChild(body);
        const actions = div('fb-actions');
        const manage = h('button', { class: 'btn btn-sm btn-text', type: 'button' }, T('festival.manage'));
        manage.addEventListener('click', () => {
            try {
                w.App.openTool('festival');
            }
            catch (e) {
                toast(w.api.errText(e), 'error');
            }
        });
        actions.appendChild(manage);
        const close = h('button', {
            class: 'fb-close', type: 'button', title: T('festival.muteToday'), 'aria-label': T('festival.muteToday'),
        }, '×');
        close.addEventListener('click', async () => {
            box.remove();
            try {
                await w.api.invoke(Channels.CHANNELS.STORE.SET, K_MUTE, Holidays.ymd ? Holidays.ymd(date) : '');
            }
            catch (e) { /* 下次启动再显示 */ }
            const alive = () => !page || page.isConnected !== false;
            if (alive())
                toast(T('festival.mutedToday'), 'success', 2400);
        });
        actions.appendChild(close);
        box.appendChild(actions);
        return box;
    }
    function mount(page) {
        if (!page || !Holidays || page.__festivalSlot)
            return;
        page.__festivalSlot = true;
        const slot = div('festival-slot');
        page.insertBefore(slot, page.firstChild);
        const date = todayDate();
        if (!date.y) {
            slot.remove();
            return;
        }
        (async () => {
            let enabled = true;
            let list = [];
            let mute = '';
            try {
                const [e, l, m] = await Promise.all([
                    w.api.invoke(Channels.CHANNELS.STORE.GET, K_ENABLED, true),
                    w.api.invoke(Channels.CHANNELS.STORE.GET, K_LIST, []),
                    w.api.invoke(Channels.CHANNELS.STORE.GET, K_MUTE, ''),
                ]);
                enabled = e !== false;
                list = Holidays.normalize(l);
                mute = typeof m === 'string' ? m : '';
            }
            catch (err) {
                /* store 读不到按默认值走 */
            }
            if (!enabled || mute === (Holidays.ymd ? Holidays.ymd(date) : '')) {
                slot.remove();
                return;
            }
            if (!slot.isConnected)
                return;
            const lunar = await lunarOf(date);
            if (!slot.isConnected)
                return;
            const view = decide(date, lunar, list);
            if (!view) {
                slot.remove();
                return;
            }
            slot.appendChild(buildBanner(view, date, page));
        })().catch(() => { try {
            slot.remove();
        }
        catch (e) { /* ignore */ } });
    }
    w.HolidayBanner = { mount, decide };
})();
