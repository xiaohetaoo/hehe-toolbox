/* 首页顶部的「今天是什么日子」横幅：节日当天显示节日，纪念日临近时显示倒数。
 *
 * ============ 为什么是横幅而不是整页换皮 ============
 * 「节日皮肤」最容易做过头：整页换背景色、换强调色，结果是
 *   · 深色主题下那套渐变往往把正文对比度压到 3:1 以下；
 *   · 用户为了看清楚又去改主题，改完发现节日过了还得改回来。
 * 所以这里只加一条**很窄的卡片**：左边一个图标，中间一句话，右边两个动作。
 * 底色是同一套事件色 + 低透明度，靠 CSS 变量在明暗两套主题下各自取一档，
 * 正文仍然是 --text-1 / --text-2，对比度不受影响。
 *
 * ============ 什么时候不显示 ============
 *   · 设置里关掉了（festival.enabled = false）；
 *   · 用户当天点了「今天不再显示」（festival.mute = 'YYYY-MM-DD'，只挡当天）；
 *   · 今天既不是节日，7 天内也没有纪念日（远处的东西天天提示等于噪音）；
 *   · 农历不可用时，只判公历节日 —— 不会因为拿不到农历就整条不显示。
 *
 * ============ 和「节日与纪念日」工具页的分工 ============
 * 横幅只负责「今天提一句」，添加/修改纪念日、看未来 30 天都在工具页里。
 * 横幅右侧的「管理」直接调 App.openTool('festival')，不自己再写一套表单。
 */
(function () {
  const { h, div, icon, toast } = window.ui;
  const Channels = window.Channels;
  const Holidays = window.Holidays;

  const K_ENABLED = 'festival.enabled';
  const K_LIST = 'festival.anniversaries';
  const K_MUTE = 'festival.mute';

  /* 当天农历只取一次：横幅每次回首页都会重画，而农历对同一天是常量。
   * 键里带年月日，跨零点自然失效。失败也缓存（缓存 null），
   * 否则农历 IPC 坏掉时每次回首页都要等一次超时。 */
  let lunarCache = { key: '', data: null };

  const T = (k, vars) => (window.i18n ? window.i18n.t(k, vars) : k);
  const isEn = () => !!(window.i18n && window.i18n.lang === 'en');

  function todayDate() {
    return Holidays && Holidays.today ? Holidays.today() : { y: 0, m: 0, d: 0 };
  }

  async function lunarOf(date) {
    const key = (Holidays && Holidays.ymd ? Holidays.ymd(date) : '') + '';
    if (!key) return null;
    if (lunarCache.key === key) return lunarCache.data;
    let data = null;
    try {
      data = await window.api.invoke(Channels.CHANNELS.LUNAR.S2L, date.y, date.m, date.d);
    } catch (e) {
      data = null;
    }
    /* solarlunar 越界返回 -1（数字）。上层的 detect 能容忍，但缓存里统一
     * 归一成 null，免得下游有人对数字取字段。 */
    if (!data || typeof data !== 'object') data = null;
    lunarCache = { key: key, data: data };
    return data;
  }

  function greetOf(festival) {
    if (!festival) return '';
    return isEn() ? (festival.greetEn || '') : (festival.greetZh || '');
  }

  function nameOf(festival) {
    if (!festival) return '';
    return isEn() ? (festival.en || '') : (festival.zh || '');
  }

  /**
   * 决定今天显示什么。纯计算，不碰 DOM，便于调试。
   * @returns {{kind:'festival'|'anniversary', festival?:Object, item?:Object, days?:number}|null}
   */
  function decide(date, lunar, list) {
    if (!Holidays) return null;
    const festival = Holidays.detect(date, lunar);
    if (festival) return { kind: 'festival', festival: festival };
    const soon = Holidays.upcoming(list, date, 7);
    if (soon.length) return { kind: 'anniversary', item: soon[0].item, days: soon[0].days };
    return null;
  }

  function buildBanner(view, date, page) {
    const rgb = view.kind === 'festival'
      ? (view.festival && view.festival.rgb) || '120,140,200'
      : '120,140,200';
    const box = div('festival-banner');
    box.style.setProperty('--fb-tint', rgb);

    const ic = div('fb-icon');
    try { ic.appendChild(icon(view.kind === 'festival' ? 'gift' : 'calendar')); } catch (e) { /* 图标只是装饰 */ }
    box.appendChild(ic);

    const body = div('fb-body');
    let title = '';
    let sub = '';
    if (view.kind === 'festival') {
      const f = view.festival;
      title = nameOf(f) + ' · ' + Holidays.dateText(date.m, date.d, isEn() ? 'en' : 'zh');
      sub = greetOf(f);
    } else {
      const it = view.item;
      const w = Holidays.whenKey(view.days);
      const when = w.key === 'today' ? T('festival.today')
        : w.key === 'tomorrow' ? T('festival.tomorrow')
          : T('festival.inDays', { n: w.n });
      title = T('festival.anniversaryTitle', { name: it.name, when: when });
      sub = T('festival.anniversarySub');
    }
    body.appendChild(div('fb-title', title));
    if (sub) body.appendChild(div('fb-sub', sub));
    box.appendChild(body);

    const actions = div('fb-actions');
    const manage = h('button', { class: 'btn btn-sm btn-text', type: 'button' }, T('festival.manage'));
    manage.addEventListener('click', () => {
      try { window.App.openTool('festival'); } catch (e) { toast(window.api.errText(e), 'error'); }
    });
    actions.appendChild(manage);
    const close = h('button', {
      class: 'fb-close', type: 'button', title: T('festival.muteToday'), 'aria-label': T('festival.muteToday'),
    }, '×');
    close.addEventListener('click', async () => {
      const alive = () => !page || page.isConnected !== false;
      /* 先收掉自己再写盘：写盘失败也不该让横幅一直卡在屏幕上点不掉。 */
      box.remove();
      try { await window.api.invoke(Channels.CHANNELS.STORE.SET, K_MUTE, Holidays.ymd(date)); } catch (e) { /* 下次启动再显示 */ }
      if (alive()) toast(T('festival.mutedToday'), 'success', 2400);
    });
    actions.appendChild(close);
    box.appendChild(actions);
    return box;
  }

  function mount(page) {
    if (!page || !Holidays || page.__festivalSlot) return;
    /* 标记防止同一次渲染里被挂两次（renderHome 只在开头调一次，
     * 但保活/重建路径上多调一次不该叠出两条横幅）。 */
    page.__festivalSlot = true;
    const slot = div('festival-slot');
    /* 插在页面最前面，不是 appendChild：横幅是首页顶部的第一条内容，
     * 追加到末尾会掉到分类卡片下面（.festival-slot 的 margin 是「下 12px」，
     * 也说明它本该在上方）。 */
    page.insertBefore(slot, page.firstChild);

    const date = todayDate();
    if (!date.y) { slot.remove(); return; }

    (async () => {
      let enabled = true;
      let list = [];
      let mute = '';
      try {
        const [e, l, m] = await Promise.all([
          window.api.invoke(Channels.CHANNELS.STORE.GET, K_ENABLED, true),
          window.api.invoke(Channels.CHANNELS.STORE.GET, K_LIST, []),
          window.api.invoke(Channels.CHANNELS.STORE.GET, K_MUTE, ''),
        ]);
        enabled = e !== false;
        list = Holidays.normalize(l);
        mute = typeof m === 'string' ? m : '';
      } catch (err) {
        /* store 读不到（极早期/纯浏览器预览）就按默认值走：
         * 横幅不是关键路径，不该因此报错弹窗。 */
      }
      if (!enabled || mute === Holidays.ymd(date)) { slot.remove(); return; }
      /* 用户已经离开首页：不要往一个脱离文档的节点里塞东西，
       * 也不要把这次判断带进下一次渲染（slot 已随页面销毁）。 */
      if (!slot.isConnected) return;
      const lunar = await lunarOf(date);
      if (!slot.isConnected) return;
      const view = decide(date, lunar, list);
      if (!view) { slot.remove(); return; }
      slot.appendChild(buildBanner(view, date, page));
    })().catch(() => { try { slot.remove(); } catch (e) { /* ignore */ } });
  }

  window.HolidayBanner = { mount, decide };
})();