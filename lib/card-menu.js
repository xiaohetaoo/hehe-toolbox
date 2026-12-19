/* 工具卡片的「说明 / 隐藏」能力：问号图标、右键菜单、隐藏状态持久化。
 *
 * ============ 为什么单独一个文件 ============
 * js/app.js 与 js/ui.js 都在「巨型文件」棘轮名单里（上限 2850 / 1557 行，
 * 当前各只剩 1 行余量），新功能往里加代码必须先压缩别处，代价与风险都不划算。
 * 卡片上的问号、右键菜单、隐藏列表三件事彼此独立于外壳的导航与标签页逻辑，
 * 放进独立模块后：app.js 只需在 toolCard() 里调一次 decorate()，
 * 设置页只需在 drawBody() 里加一个分支。
 *
 * ============ 隐藏的语义 ============
 * 隐藏只影响「卡片出现在哪」：首页最近使用、首页分类计数、模块页网格、
 * 收藏页网格、首页搜索结果都会过滤掉被隐藏的工具。
 * 已经打开的标签页、命令面板（Ctrl+K）不受影响 —— 隐藏是整理界面，
 * 不是权限控制，用户仍能主动搜到并打开它。
 *
 * ============ 持久化 ============
 * 走与收藏/最近使用同一套通道（Channels.CHANNELS.STORE.GET/SET，键名 hiddenTools）。
 * 写盘失败必须回滚内存状态再报错，否则界面与磁盘不一致（toggleFavorite 已有先例）。
 */
(function () {
  const STORE_KEY = 'hiddenTools';

  /** @type {Set<string>} */
  let hidden = new Set();
  let loaded = false;
  /** 上一次 load() 是否读失败（内存里的空列表不可信，见 ensureLoaded）。 */
  let loadFailed = false;
  const listeners = [];

  /** 读全局对象的唯一出口。返回类型标成 any：window 上挂的是本项目自建的
   *  CardMenu / ToolHelp / App / api / Channels，tsc 的 Window 类型里没有它们，
   *  写成 window.CardMenu 会报 TS2339（lib/settings-panel.js 用的是同一招）。 */
  const win = () => (typeof window !== 'undefined' ? /** @type {any} */ (window) : null);
  const T = (k, v) => {
    const w = win();
    return (w && w.i18n && w.i18n.t) ? w.i18n.t(k, v) : k;
  };
  const ui = () => { const w = win(); return (w && w.ui) || null; };
  const registry = () => { const w = win(); return (w && w.Registry) || null; };
  const helpOf = () => { const w = win(); return (w && w.ToolHelp) || null; };
  const currentLang = () => {
    const w = win();
    return (w && w.i18n && w.i18n.lang) || 'zh';
  };

  /** 只留字符串、去掉空串与重复项；坏数据（对象/数字/null）一律丢弃。 */
  function sanitize(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    const seen = new Set();
    for (const x of list) {
      if (typeof x !== 'string' || !x) continue;
      if (seen.has(x)) continue;
      seen.add(x);
      out.push(x);
    }
    return out;
  }

  /** 纯状态替换（不落盘）。测试与 load() 都走这里，保证两条路径同一套清洗规则。 */
  function setHiddenList(list) {
    hidden = new Set(sanitize(list));
    return hiddenIds();
  }

  function hiddenIds() { return [...hidden]; }
  function isHidden(id) { return typeof id === 'string' && hidden.has(id); }
  /** 给 app.js 的列表过滤用：非对象、已隐藏的都剔除。 */
  function filterTools(list) {
    if (!Array.isArray(list)) return [];
    return list.filter((t) => t && !hidden.has(t.id));
  }
  /** 单个工具是否应当显示（app.js 里写成 .filter(window.toolVisible)）。 */
  function toolVisible(t) { return !!(t && !hidden.has(t.id)); }

  function onChange(fn) { if (typeof fn === 'function') listeners.push(fn); }
  function notify() {
    for (const fn of listeners) { try { fn(hiddenIds()); } catch (e) { console.error('[card-menu] 监听器出错', e); } }
    const w = win();
    if (w && w.App && typeof w.App.refresh === 'function') {
      try { w.App.refresh(); } catch (e) { console.error('[card-menu] 刷新界面失败', e); }
    }
  }

  /** 读一次 store；读失败按「没有隐藏」处理，不能让首页打不开。 */
  async function load() {
    const w = win();
    if (!w || !w.api || !w.Channels) { loaded = true; return hiddenIds(); }
    try {
      const v = await w.api.invoke(w.Channels.CHANNELS.STORE.GET, STORE_KEY, []);
      setHiddenList(v);
      loadFailed = false;
    } catch (e) {
      setHiddenList([]);
      /* 【这份空列表不可信】读失败时内存里是空的，而磁盘上可能有 20 条隐藏记录。
       * 之后任何一次写盘（隐藏一张卡）都会把磁盘上那份**整个覆盖掉** ——
       * 用户只是隐藏了一张卡，却悄悄丢掉了之前隐藏的所有卡。 */
      loadFailed = true;
    }
    loaded = true;
    return hiddenIds();
  }

  /**
   * 写盘之前调用：上次读取失败时先重读一次，读不到就抛。
   *
   * 【为什么宁可不改也不能写】读失败时内存里的 hidden 是空的，
   * 直接写等于用空列表覆盖磁盘上的真实数据。抛错只损失「这一次隐藏操作」，
   * 覆盖则是永久丢数据。
   */
  async function ensureLoaded() {
    if (!loadFailed) return;
    const w = win();
    if (!w || !w.api || !w.Channels) { loadFailed = false; return; }
    try {
      const v = await w.api.invoke(w.Channels.CHANNELS.STORE.GET, STORE_KEY, []);
      setHiddenList(v);
      loadFailed = false;
    } catch (e) {
      throw new Error('读取已隐藏的卡片失败，为避免覆盖已有数据已取消本次操作');
    }
  }

  /** 把当前集合写回 store。失败回滚到 prev 并抛给调用方，由调用方决定怎么提示。 */
  async function persist(nextList, prevList) {
    const w = win();
    hidden = new Set(nextList);
    if (!w || !w.api || !w.Channels) return;   // 非桌面环境：只改内存
    try {
      await w.api.invoke(w.Channels.CHANNELS.STORE.SET, STORE_KEY, nextList);
    } catch (e) {
      hidden = new Set(prevList);
      throw e;
    }
  }

  async function hideTool(tool) {
    const id = tool && tool.id;
    if (!id) return false;
    /* 【只有 loadFailed 时才 await】保证正常路径下「隐藏」仍然是
     * 调用即改内存（persist 里同步赋值），右键菜单那类同步断言不会被
     * 一个多余的 microtask 打乱。 */
    if (loadFailed) {
      try { await ensureLoaded(); } catch (e) {
        const u = ui();
        if (u && u.toast) u.toast(T('card.hideFailed') + String(e && e.message || e), 'error');
        return false;
      }
    }
    if (hidden.has(id)) return false;
    const prev = hiddenIds();
    const next = [...prev, id];
    try {
      await persist(next, prev);
    } catch (e) {
      const u = ui();
      if (u && u.toast) u.toast(T('card.hideFailed') + (win().api && win().api.errText ? win().api.errText(e) : String(e && e.message || e)), 'error');
      return false;
    }
    const u = ui();
    if (u && u.toast) u.toast(T('card.hideToast', { name: nameOf(tool) }), 'success', 2600);
    notify();
    return true;
  }

  async function restoreTool(id) {
    if (!id) return false;
    if (loadFailed) {
      try { await ensureLoaded(); } catch (e) {
        const u = ui();
        if (u && u.toast) u.toast(T('card.hideFailed') + String(e && e.message || e), 'error');
        return false;
      }
    }
    if (!hidden.has(id)) return false;
    const prev = hiddenIds();
    const next = prev.filter((x) => x !== id);
    try {
      await persist(next, prev);
    } catch (e) {
      const u = ui();
      if (u && u.toast) u.toast(T('card.hideFailed') + (win().api && win().api.errText ? win().api.errText(e) : String(e && e.message || e)), 'error');
      return false;
    }
    const u = ui();
    if (u && u.toast) u.toast(T('card.restoredToast', { name: nameOf({ id }) }), 'success', 1800);
    notify();
    return true;
  }

  async function restoreAll() {
    if (loadFailed) {
      try { await ensureLoaded(); } catch (e) {
        const u = ui();
        if (u && u.toast) u.toast(T('card.hideFailed') + String(e && e.message || e), 'error');
        return false;
      }
    }
    if (!hidden.size) return false;
    const prev = hiddenIds();
    try {
      await persist([], prev);
    } catch (e) {
      const u = ui();
      if (u && u.toast) u.toast(T('card.hideFailed') + (win().api && win().api.errText ? win().api.errText(e) : String(e && e.message || e)), 'error');
      return false;
    }
    const u = ui();
    if (u && u.toast) u.toast(T('card.restoredAllToast'), 'success', 1800);
    notify();
    return true;
  }

  function nameOf(tool) {
    const R = registry();
    const t = tool && tool.id && R && R.get ? (R.get(tool.id) || tool) : tool;
    if (!t) return '';
    return R && R.toolName ? R.toolName(t) : (t.name || t.id || '');
  }
  function descOf(tool) {
    const R = registry();
    if (!tool) return '';
    return R && R.toolDesc ? R.toolDesc(tool) : (tool.desc || '');
  }

  /* ---------------- 说明弹窗 ---------------- */
  let helpLoading = false;
  function openHelp(tool) {
    const u = ui();
    if (!u || !tool) return null;
    let H = helpOf();
    if (!H) {
      const w = win();
      if (w && w.LazyLib && !helpLoading) {
        helpLoading = true;
        w.LazyLib.ensure('toolHelp').then(() => { helpLoading = false; openHelp(tool); }).catch(() => { helpLoading = false; });
      }
      return null;
    }
    const text = (H && H.has(tool.id)) ? H.get(tool.id, currentLang()) : '';
    const body = u.div('tool-help-body');
    const d = descOf(tool);
    if (d) body.appendChild(u.div('tool-help-desc', d));
    body.appendChild(u.div('tool-help-text', text || T('help.noText')));
    const closeBtn = u.btn(T('dialog.close'), 'btn-secondary', () => md.close());
    const openBtn = u.btn(T('card.open'), 'btn-primary', () => {
      md.close();
      const w = win();
      if (w && w.App && typeof w.App.openTool === 'function') w.App.openTool(tool.id);
    }, 'external');
    const md = u.modal({ title: nameOf(tool), body, foot: [closeBtn, openBtn], width: 520 });
    return md;
  }

  /* ---------------- 右键菜单 ---------------- */
  let menuEl = null;
  let menuCleanup = null;

  function closeMenu() {
    if (menuCleanup) { try { menuCleanup(); } catch (e) {} menuCleanup = null; }
    if (menuEl && menuEl.parentNode) menuEl.parentNode.removeChild(menuEl);
    menuEl = null;
  }

  /**
   * 打开一个轻量右键菜单。
   * @param {number} x 视口坐标
   * @param {number} y 视口坐标
   * @param {Array<{label:string, icon?:string, danger?:boolean, run:Function}>} items
   */
  function openMenu(x, y, items) {
    const u = ui();
    if (!u || !Array.isArray(items) || !items.length) return null;
    closeMenu();
    const el = u.div('ctx-menu');
    el.setAttribute('role', 'menu');
    const rows = [];
    items.forEach((it) => {
      const row = u.div('ctx-item' + (it.danger ? ' danger' : ''),
        it.icon ? u.icon(it.icon) : null, u.h('span', { class: 'ctx-label' }, it.label));
      u.makeButtonLike(row, it.label);
      u.focusable(row);
      row.setAttribute('role', 'menuitem');
      row.addEventListener('click', () => { closeMenu(); try { it.run(); } catch (e) { console.error('[card-menu] 菜单项出错', e); } });
      rows.push(row);
      el.appendChild(row);
    });
    document.body.appendChild(el);
    menuEl = el;

    /* 贴边修正：先量尺寸再定位，否则靠右/靠下时会溢出窗口。 */
    const rect = el.getBoundingClientRect();
    const left = Math.max(8, Math.min(x, window.innerWidth - rect.width - 8));
    const top = Math.max(8, Math.min(y, window.innerHeight - rect.height - 8));
    el.style.left = left + 'px';
    el.style.top = top + 'px';

    const onDown = (e) => { if (!el.contains(e.target)) closeMenu(); };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); closeMenu(); return; }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const i = rows.indexOf(document.activeElement);
      /* 焦点不在任何一项上时（例如点了菜单空白处，activeElement 变成 body）：
       * 下键从头开始、上键从末尾开始。原来用 (i±1+n)%n 会算成倒数第二项。 */
      const next = i < 0
        ? rows[e.key === 'ArrowDown' ? 0 : rows.length - 1]
        : rows[(i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length];
      if (next) next.focus();
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', closeMenu);
    window.addEventListener('scroll', closeMenu, true);
    menuCleanup = () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', closeMenu);
      window.removeEventListener('scroll', closeMenu, true);
    };
    /* 键盘用户从右键键（Shift+F10 / 菜单键）进来时焦点还在卡片上，
     * 这里把焦点放进菜单第一项，上下键才能接着用。 */
    if (rows[0]) rows[0].focus();
    return el;
  }

  /* ---------------- 卡片装饰 ---------------- */
  /**
   * 给一张工具卡补上：toolId 数据属性、问号图标、右键菜单。
   * 幂等：同一张卡重复调用不会挂两份监听（模块页与收藏页都走 toolCard()，
   * 而 decorate 可能被未来的调用方重复触发）。
   * @param {HTMLElement} card
   * @param {{id:string}} tool
   */
  function decorate(card, tool) {
    const u = ui();
    if (!u || !card || !tool || !tool.id) return card;
    if (card.dataset && !card.dataset.toolId) card.dataset.toolId = tool.id;
    /* 幂等标记挂在 DOM 节点上，声明成 any 才能写自定义属性（TS2339）。 */
    const node = /** @type {any} */ (card);
    if (node.__heheDecorated) return card;
    node.__heheDecorated = true;

    const help = u.div('tc-help', u.icon('help'));
    u.makeButtonLike(help, T('card.help'));
    u.focusable(help);
    help.title = T('card.help');
    help.addEventListener('click', (e) => { e.stopPropagation(); openHelp(tool); });
    card.appendChild(help);
    /* CSS 用 .tool-card.has-help .tc-name 给右上角图标留白。
     * 快捷启动等复用 .tool-card 的卡片不走 decorate，也就不会拿到这个类，
     * 居中标题不会被无谓地推左。 */
    if (card.classList) card.classList.add('has-help');

    card.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      openMenu(e.clientX, e.clientY, [
        { label: T('card.help'), icon: 'help', run: () => openHelp(tool) },
        { label: T('card.hide'), icon: 'eye-off', danger: true, run: () => { hideTool(tool); } },
      ]);
    });
    return card;
  }

  /* ---------------- 设置页：隐藏的卡片 ---------------- */
  /**
   * 往 body 里画「隐藏的卡片」分区：说明一行 + 列表（每行一个恢复按钮）+ 全部恢复。
   * 恢复后只重画本分区，不整页重建（整页重建会把用户所在的分区重置掉）。
   * @param {HTMLElement} body
   */
  function renderHiddenSection(body) {
    const u = ui();
    if (!u || !body) return;
    const draw = () => {
      body.innerHTML = '';
      body.appendChild(u.div('set-row', u.div('',
        u.div('set-label', T('settings.hidden')),
        u.div('set-desc', T('settings.hiddenDesc')))));
      const ids = hiddenIds();
      if (!ids.length) {
        body.appendChild(u.div('empty-tip', T('settings.hiddenEmpty')));
        return;
      }
      const R = registry();
      const list = u.div('hidden-list');
      ids.forEach((id) => {
        const t = R && R.get ? R.get(id) : null;
        if (!t) return;   // 工具已不存在：不在界面上显示，保留在 store 里不碍事
        const row = u.div('hidden-row',
          u.div('hidden-name', nameOf(t)),
          u.div('hidden-desc', descOf(t)));
        const b = u.btn(T('card.restore'), 'btn-secondary btn-sm', () => {
          restoreTool(id).then(() => draw());
        }, 'rotate');
        row.appendChild(b);
        list.appendChild(row);
      });
      const n = list.childNodes.length;
      if (n) {
        body.appendChild(u.div('set-row', u.div('set-label', T('settings.hiddenCount', { n }))));
        body.appendChild(list);
        body.appendChild(u.div('set-row', u.btn(T('card.restoreAll'), 'btn-secondary', () => {
          restoreAll().then(() => draw());
        }, 'rotate')));
      } else {
        body.appendChild(u.div('empty-tip', T('settings.hiddenEmpty')));
      }
    };
    draw();
  }

  const api = {
    STORE_KEY,
    load,
    isHidden,
    hiddenIds,
    setHiddenList,
    filterTools,
    toolVisible,
    onChange,
    hideTool,
    restoreTool,
    restoreAll,
    decorate,
    openHelp,
    openMenu,
    closeMenu,
    renderHiddenSection,
    isLoaded: () => loaded,
  };

  if (typeof module === 'object' && module && module.exports) module.exports = api;
  const w = win();
  if (w) {
    w.CardMenu = api;
    /* app.js 的四处列表过滤直接写 .filter(window.toolVisible)，
     * 省掉在 app.js 里再包一层（那里只剩 1 行余量）。 */
    w.toolVisible = toolVisible;
  }
})();
