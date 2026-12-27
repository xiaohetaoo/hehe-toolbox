'use strict';
/* 节日与纪念日的纯逻辑：判定「今天是什么日子」、算「距离某个纪念日还有几天」。
 *
 * ============ 为什么单独抽成 lib ============
 * 这段逻辑有两个消费者：
 *   · 首页顶部那条横幅（js/holiday-banner.js）—— 每次回首页都要判断一次；
 *   · 「节日与纪念日」工具页（js/tools/festival.js）—— 要看未来 30 天。
 * 写在任一界面文件里，另一处就得复制一份；而**节日表最怕两处各改一半**
 * （端午改了、横幅认、工具页不认）。抽到 lib 之后两边查同一张表，
 * 并且能在 Node 里直接单测 —— 节气/农历/跨年这些边界不需要起 Electron。
 *
 * ============ 农历依赖主进程，所以本模块只吃「算好的农历结果」 ============
 * 农历换算用主进程的 solarlunar（CH.LUNAR.S2L），渲染层不重复实现一份。
 * 调用方把 { lMonth, lDay, isLeap, isTerm, term } 传进来即可；
 * 传 null 表示「农历不可用」（超出 1900–2100 / IPC 失败），
 * 此时只判公历节日 —— 不会因为没有农历就把整条横幅吞掉。
 *
 * ============ 表里没有的东西，是刻意没有的 ============
 * 1) 不写政治性纪念日、不写宗教节日，只保留「大多数人会当个日子过」的公历
 *    节日 + 传统农历节日 + 清明（唯一的节气节日）。
 * 2) 不写「除夕」：除夕是腊月的**最后一天**，而 solarlunar 只给「今天是
 *    腊月廿几」，判断最后一天要再看明天的农历月 —— 多一次 IPC，错一天就
 *    会连着两年不显示。宁可不做，也不做一个偶尔不灵的。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else {
    /** @type {any} */
    const g = root;
    g.Holidays = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* 公历节日。rgb 是横幅的着色（不是主题色）：只用来给卡片底加一层很淡的
   * 渐变，浅色/深色主题下都不会压过正文对比度，见 holiday-banner 的 CSS。 */
  const SOLAR = [
    { m: 1, d: 1, id: 'new-year', zh: '元旦', en: "New Year's Day", greetZh: '新的一年，先把要做的事排个序', greetEn: 'A new year — line up what matters first', rgb: '214,69,69' },
    { m: 2, d: 14, id: 'valentine', zh: '情人节', en: "Valentine's Day", greetZh: '记得给在意的人说句话', greetEn: 'Say something kind to someone you care about', rgb: '219,88,138' },
    { m: 3, d: 8, id: 'womens-day', zh: '妇女节', en: "Women's Day", greetZh: '今天适合早点收工', greetEn: 'A good day to wrap up early', rgb: '198,102,160' },
    { m: 4, d: 1, id: 'april-fool', zh: '愚人节', en: "April Fools' Day", greetZh: '玩笑归玩笑，文件别乱删', greetEn: 'Joke around — but do not delete files', rgb: '120,140,200' },
    { m: 5, d: 1, id: 'labour-day', zh: '劳动节', en: 'Labour Day', greetZh: '假期愉快，出门前记得备份', greetEn: 'Enjoy the break — back up before you go', rgb: '72,150,120' },
    { m: 5, d: 4, id: 'youth-day', zh: '青年节', en: 'Youth Day', greetZh: '还年轻，就还有得折腾', greetEn: 'Still young, still room to tinker', rgb: '72,140,180' },
    { m: 6, d: 1, id: 'childrens-day', zh: '儿童节', en: "Children's Day", greetZh: '给自己也买点好吃的', greetEn: 'Get yourself a treat too', rgb: '236,150,70' },
    { m: 9, d: 10, id: 'teachers-day', zh: '教师节', en: "Teachers' Day", greetZh: '给老师发条消息', greetEn: 'Drop your teacher a message', rgb: '120,160,90' },
    { m: 10, d: 1, id: 'national-day', zh: '国庆节', en: 'National Day', greetZh: '假期愉快，重要文件先备份', greetEn: 'Happy holiday — back up important files first', rgb: '214,69,69' },
    { m: 12, d: 24, id: 'christmas-eve', zh: '平安夜', en: 'Christmas Eve', greetZh: '记得吃个苹果', greetEn: 'Have an apple', rgb: '90,160,120' },
    { m: 12, d: 25, id: 'christmas', zh: '圣诞节', en: 'Christmas', greetZh: '给自己放半天假', greetEn: 'Take half a day off', rgb: '200,80,80' },
  ];

  /* 农历节日。m/d 是**农历**月日；isLeap 为真的闰月不算节日
   * （闰五月初五不是端午，这一点 solarlunar 会明确给出 isLeap）。 */
  const LUNAR = [
    { m: 1, d: 1, id: 'spring-festival', zh: '春节', en: 'Spring Festival', greetZh: '新年好，愿你今年顺顺利利', greetEn: 'Happy New Year — may it go smoothly', rgb: '214,69,69' },
    { m: 1, d: 15, id: 'lantern', zh: '元宵节', en: 'Lantern Festival', greetZh: '吃碗汤圆，年就算过完了', greetEn: 'A bowl of tangyuan closes the season', rgb: '226,120,80' },
    { m: 2, d: 2, id: 'dragon-head', zh: '龙抬头', en: 'Dragon Head Raising', greetZh: '今天宜剪头发', greetEn: 'A good day for a haircut', rgb: '90,140,170' },
    { m: 5, d: 5, id: 'dragon-boat', zh: '端午节', en: 'Dragon Boat Festival', greetZh: '粽子甜咸都行，别吵', greetEn: 'Sweet or savoury — both are fine', rgb: '70,150,120' },
    { m: 7, d: 7, id: 'qixi', zh: '七夕', en: 'Qixi Festival', greetZh: '该说的话今天就说了吧', greetEn: 'Say it today', rgb: '200,110,160' },
    { m: 8, d: 15, id: 'mid-autumn', zh: '中秋节', en: 'Mid-Autumn Festival', greetZh: '月亮很圆，记得抬头看一眼', greetEn: 'The moon is full — look up', rgb: '214,150,70' },
    { m: 9, d: 9, id: 'double-ninth', zh: '重阳节', en: 'Double Ninth', greetZh: '给家里打个电话', greetEn: 'Call home', rgb: '180,120,90' },
    { m: 12, d: 8, id: 'laba', zh: '腊八', en: 'Laba Festival', greetZh: '喝碗腊八粥', greetEn: 'Have some Laba porridge', rgb: '170,120,80' },
    { m: 12, d: 23, id: 'xiaonian', zh: '小年', en: 'Little New Year', greetZh: '开始收拾屋子了', greetEn: 'Time to tidy up', rgb: '200,100,80' },
  ];

  /* 节气节日：只有清明。它按太阳黄经定，农历/公历都不是固定日期，
   * 只能靠 solarlunar 的 isTerm/term 判定。 */
  const TERMS = [
    { term: '清明', id: 'qingming', zh: '清明', en: 'Qingming', greetZh: '适合出去走走', greetEn: 'A good day for a walk', rgb: '90,150,120' },
  ];

  const ALL = [].concat(
    SOLAR.map((x) => Object.assign({ kind: 'solar' }, x)),
    LUNAR.map((x) => Object.assign({ kind: 'lunar' }, x)),
    TERMS.map((x) => Object.assign({ kind: 'term' }, x)),
  );

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function solarFestival(date) {
    for (const f of SOLAR) {
      if (f.m === date.m && f.d === date.d) return Object.assign({}, f, { kind: 'solar' });
    }
    return null;
  }

  function termFestival(lunar) {
    if (!lunar.isTerm) return null;
    for (const f of TERMS) if (f.term === lunar.term) return Object.assign({}, f, { kind: 'term' });
    return null;
  }

  function lunarFestival(lunar) {
    /* 闰月不算节日：闰五月初五不是端午。 */
    if (lunar.isLeap) return null;
    for (const f of LUNAR) {
      if (f.m === lunar.lMonth && f.d === lunar.lDay) return Object.assign({}, f, { kind: 'lunar' });
    }
    return null;
  }

  /**
   * 判定某一天是什么节日。
   * @param {{y:number,m:number,d:number}} date 公历（m 从 1 起）
   * @param {{lMonth?:number,lDay?:number,isLeap?:boolean,isTerm?:boolean,term?:string}|null} [lunar]
   * @returns {Object|null} 命中时返回带 kind 的节日对象副本
   */
  function detect(date, lunar) {
    if (!date || !isFinite(date.y) || !isFinite(date.m) || !isFinite(date.d)) return null;
    const solar = solarFestival(date);
    if (solar) return solar;
    /* lunar 可能是数字 -1（solarlunar 越界）或 null —— 都不是对象，直接判字段会抛 TypeError。 */
    if (!lunar || typeof lunar !== 'object') return null;
    /* 节气日也可能正好是某个农历节日，未命中节气时继续判农历。 */
    return termFestival(lunar) || lunarFestival(lunar);
  }

  /* 用 UTC 天序号做差，绕开夏令时与本地时区：本地时间在 23:59 与 00:01
   * 之间做差会出现 0.99 天，四舍五入之后「明天」变成「今天」。 */
  function dayIndex(y, m, d) { return Math.floor(Date.UTC(y, m - 1, d) / 86400000); }

  function daysInMonth(m, y) {
    return new Date(Date.UTC(y || 2001, m, 0)).getUTCDate();
  }

  /**
   * 距离下一个「每年这一天」还有多少天（0 = 就是今天）。
   * 2 月 29 日在平年按 3 月 1 日算 —— Date.UTC 自动进位，
   * 与「闰日生日在平年顺延」的通常做法一致。
   * @param {{y:number,m:number,d:number}} base 参照日（通常是今天）
   * @param {number} m @param {number} d
   * @returns {number} 0..366
   */
  function anniversaryDays(base, m, d) {
    const t = dayIndex(base.y, base.m, base.d);
    let days = dayIndex(base.y, m, d) - t;
    if (days < 0) days = dayIndex(base.y + 1, m, d) - t;
    return days;
  }

  /**
   * 未来 horizon 天内要过的纪念日（含今天），按天数升序。
   * @param {Array<{name:string,m:number,d:number}>} list
   * @param {{y:number,m:number,d:number}} base 参照日（通常是今天）
   * @param {number} [horizon]
   */
  function upcoming(list, base, horizon) {
    const span = isFinite(horizon) ? Number(horizon) : 30;
    if (!Array.isArray(list) || !base) return [];
    return list
      .map((item) => ({ item: item, days: anniversaryDays(base, item.m, item.d) }))
      .filter((x) => x.days >= 0 && x.days <= span)
      .sort((a, b) => a.days - b.days);
  }

  const MAX_ITEMS = 40;
  const NAME_MAX = 24;

  /**
   * 清洗 store 里读出来的纪念日。手改 hehe-data.json、旧版本残留、导入的
   * 脏数据都会走到这里，所以「不信任输入」：
   *   · 名字去掉控制字符、限长 24；
   *   · 月日必须是真实存在的日期（2 月 30 日这种直接丢）；
   *   · 同名同日期去重（重复条目会让横幅连着显示两条一样的）；
   *   · 最多 40 条（再多横幅与列表都没有意义，还拖慢每次渲染）。
   * @param {any} raw
   * @returns {Array<{id:string,name:string,m:number,d:number}>}
   */
  function normalize(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const seen = new Set();
    for (const it of raw) {
      if (!it || typeof it !== 'object') continue;
      const name = String(it.name == null ? '' : it.name)
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, NAME_MAX);
      if (!name) continue;
      const m = Math.round(Number(it.m));
      const d = Math.round(Number(it.d));
      if (!(m >= 1 && m <= 12)) continue;
      /* 2 月允许 29：闰日生日是真实存在的，平年顺延到 3 月 1 日。 */
      const max = m === 2 ? 29 : daysInMonth(m, 2001);
      if (!(d >= 1 && d <= max)) continue;
      const key = m + '-' + d + '-' + name;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ id: String(it.id || ('a-' + m + '-' + d + '-' + out.length)), name: name, m: m, d: d });
      if (out.length >= MAX_ITEMS) break;
    }
    return out;
  }

  /**
   * 给横幅/列表用的一句「什么时候」：今天 / 明天 / 还有 N 天。
   * @param {number} days
   * @returns {{key:string, n?:number}}
   */
  function whenKey(days) {
    const n = Math.round(Number(days) || 0);
    if (n <= 0) return { key: 'today' };
    if (n === 1) return { key: 'tomorrow' };
    return { key: 'inDays', n: n };
  }

  /** 人类可读的日期：3 月 8 日 / Mar 8（用于副标题）。 */
  function dateText(m, d, lang) {
    if (lang === 'en') return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1] + ' ' + d;
    return m + ' 月 ' + d + ' 日';
  }

  /** 「今天」的 y/m/d，供调用方少写一次 new Date()。 */
  function today(now) {
    const t = now instanceof Date ? now : new Date();
    return { y: t.getFullYear(), m: t.getMonth() + 1, d: t.getDate() };
  }

  /** 从 base 起连续 horizon+1 天（含今天）；用日期字段做 UTC 进位，避免把天序号误当毫秒。 */
  function nextDays(base, horizon) {
    if (!base || typeof base !== 'object') return [];
    const y = Number(base.y), m = Number(base.m), d = Number(base.d);
    if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)
      || y < 1 || m < 1 || m > 12 || d < 1 || d > daysInMonth(m, y)) return [];
    const n = isFinite(horizon) ? Math.max(0, Math.min(3660, Math.floor(Number(horizon)))) : 30;
    const out = [];
    for (let i = 0; i <= n; i++) {
      /* 不能直接用 Date.UTC(y, ...)：0–99 年会被当成 1900–1999 年，
       * 且 2 月 31 日之类的非法日期会静默进位到 3 月；上面已按当月天数校验。 */
      const t = new Date(0);
      t.setUTCFullYear(y, m - 1, d + i);
      out.push({ y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), days: i });
    }
    return out;
  }

  /** 用于 store 的键名（横幅「今天不再显示」记的是哪一天）。 */
  function ymd(date) { return date.y + '-' + pad2(date.m) + '-' + pad2(date.d); }

  return {
    SOLAR, LUNAR, TERMS, ALL,
    detect, anniversaryDays, upcoming, normalize, whenKey, dateText, today, nextDays, ymd, daysInMonth,
  };
});