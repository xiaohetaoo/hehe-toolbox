/* 模块：全局命令面板（Ctrl+K）
 *
 * 【为什么单独做一个面板，而不是把首页搜索框搬过来】
 * 首页搜索只在首页可用；标题栏搜索只搜工具名，且不显示所属模块与快捷键。
 * 106 个工具的工具箱里，「输入两个字直达」是最高频的操作 ——
 * 它值得一个不依赖当前页面的浮层：无论在看哪个工具，Ctrl+K 都能唤起。
 *
 * 【搜索逻辑一行都不重写】
 * 排序/拼音/英文名/精确加成全在 Registry.search 里（那是 v0.5 起逐步
 * 调出来的，含大量实测注释）。这里只负责「把结果画出来 + 键盘导航」，
 * 排序规则只有一份 —— 两份会让两处搜索给出不同顺序，用户会以为坏了。
 *
 * 【命令不只是工具】
 * 面板里还能执行「返回首页」「打开设置」「切换主题」「切换语言」这类动作。
 * 它们与工具有同一个形状（id/name/desc/run），所以能共用一套搜索与渲染；
 * 关键词里塞了同义词（"设置" / "settings" / "偏好"），否则用户按英文搜不到。
 */
(function () {
  const { h, icon } = window.ui;
  /* 【不依赖 App 的本地化包装，直接用 Registry 的三个底层函数】
   * app.js 里的 TN/TD/MN 是它自己的闭包（`const TN = (t) => R.toolName(t)`），
   * 没有导出 —— 而它们本来就只是 Registry.toolName/toolDesc/modName 的薄包装。
   * 面板直接调底层，既不用改 app.js 的导出面，也不会因为壳重建而失效。 */
  const toolLabel = (t) => (window.Registry.toolName ? window.Registry.toolName(t) : (t && t.name) || '');
  const toolDesc = (t) => (window.Registry.toolDesc ? window.Registry.toolDesc(t) : (t && (t.desc || t.descEn)) || '');
  const modLabel = (m) => (window.Registry.modName ? window.Registry.modName(m) : m || '');

  /* 「动作」类命令：与工具同形状，但 run 直接执行 */
  const ACTIONS = [
    {
      id: '@home', name: '返回首页', nameEn: 'Go Home', icon: 'home',
      keywords: ['首页', 'home', '主页', '开始'],
      run: () => window.App.showView({ type: 'home' }),
    },
    {
      id: '@settings', name: '打开设置', nameEn: 'Open Settings', icon: 'settings',
      keywords: ['设置', 'settings', '偏好', 'preferences', '选项', '配置'],
      run: () => window.App.openSettings(),
    },
    {
      id: '@fav', name: '我的收藏', nameEn: 'Favorites', icon: 'star',
      keywords: ['收藏', 'favorites', 'star', '书签'],
      run: () => window.App.showView({ type: 'fav' }),
    },
    {
      id: '@theme', name: '切换深色 / 浅色主题', nameEn: 'Toggle Theme', icon: 'moon',
      keywords: ['主题', 'theme', '深色', '暗色', 'dark', '浅色', 'light', '外观'],
      run: () => window.App.toggleTheme && window.App.toggleTheme(),
    },
    {
      id: '@lang', name: '切换界面语言', nameEn: 'Switch Language', icon: 'globe',
      keywords: ['语言', 'language', '中文', 'english', '英文', 'i18n'],
      run: () => window.App.toggleLang && window.App.toggleLang(),
    },
    /* 【R240：设置分区也能直达】
     * 之前只能先「打开设置」再在左侧找分区。五个分区各给一条命令之后，
     * 「关掉高危开关」这类动作从三次点击变成一次搜索。
     * openSettings(section) 是 app.js 已有的入口，这里不新写跳转逻辑 ——
     * 直接写 showView({type:'settings'}) 会绕过 settingsSection 的 setter，
     * 表现为「跳过去仍停在通用」。 */
    {
      id: '@set-general', name: '设置：通用', nameEn: 'Settings: General', icon: 'sliders',
      keywords: ['设置', '通用', 'general', '开机', '启动', '语言'],
      run: () => window.App.openSettings('general'),
    },
    {
      id: '@set-appearance', name: '设置：外观', nameEn: 'Settings: Appearance', icon: 'palette',
      keywords: ['设置', '外观', 'appearance', '主题', '强调色', '字体', '密度'],
      run: () => window.App.openSettings('appearance'),
    },
    {
      id: '@set-danger', name: '设置：高危功能', nameEn: 'Settings: High-risk actions', icon: 'shield',
      keywords: ['设置', '高危', 'danger', '开关', '删除', '权限', '门禁'],
      run: () => window.App.openSettings('danger'),
    },
    {
      id: '@set-data', name: '设置：数据与隐私', nameEn: 'Settings: Data & privacy', icon: 'harddrive',
      keywords: ['设置', '数据', '隐私', 'data', '备份', '恢复', '崩溃日志', '依赖'],
      run: () => window.App.openSettings('data'),
    },
    {
      id: '@set-about', name: '设置：关于', nameEn: 'Settings: About', icon: 'info',
      keywords: ['设置', '关于', 'about', '版本', '更新', '开源', '许可'],
      run: () => window.App.openSettings('about'),
    },
    /* 【新手引导重看】引导只弹一次（存 onboard.guide），所以必须留一个
     * 随时能回来的入口；否则用户跳过之后就再也找不到那三步说明。 */
    {
      id: '@guide', name: '新手引导', nameEn: 'Getting started', icon: 'help',
      keywords: ['引导', '新手', '教程', '上手', 'guide', 'onboarding', '帮助'],
      run: () => {
        const show = () => { if (window.Onboarding) window.Onboarding.show(); };
        if (window.Onboarding) { show(); return; }
        if (window.LazyLib) window.LazyLib.ensure('onboarding').then(show).catch(() => {});
      },
    },
  ];

  /* 【R240：软件库条目进搜索】
   * 用户记得「PotPlayer」却记不住它在「软件库」的哪一组里 —— 搜索框是最短的路径。
   * 这些条目不直接调 winget 安装（静默安装不该是一个回车就能触发的事），
   * 而是打开软件库页，让用户看到「装没装 / 有多大 / 走官网还是 winget」再决定。 */
  function appCommands() {
    const C = window.AppCatalog;
    if (!C || typeof C.all !== 'function') return [];
    const out = [];
    for (const id of C.all()) {
      const app = C.get(id);
      if (!app) continue;
      const zh = app.nameZh || id;
      /* 变量名不能叫 en：模块里 en() 是「当前是不是英文界面」的判定函数，
       * 同名会把这个 string 遮住，下面 sub: en() 就变成「调用一个字符串」，
       * 整个命令面板只要输入两个字符就抛 TypeError。 */
      const enName = app.nameEn || zh;
      out.push({
        id: '@app:' + id,
        name: zh,
        nameEn: enName,
        icon: 'store',
        keywords: ['软件', '安装', 'app', 'download', id],
        sub: en() ? 'App library · install or open the vendor page' : '软件库 · 安装或跳官网',
        run: () => window.App.openTool('app-library'),
      });
    }
    return out;
  }

  /* 面板状态。做成模块级单例 —— 面板是「除了正在编辑的输入框，
   * 全局只有一个」的 UI，不需要每个页面一份。 */
  let mask = null;      // 遮罩层（含面板本体）
  let inputEl = null;
  let listEl = null;
  let items = [];       // 当前结果对应的命令对象
  let hlIndex = 0;      // 键盘高亮的下标

  /* 把命令统一成「有 name/nameEn/keywords」的形状去匹配。
   * 工具对象本来就有这些字段（Registry 的元数据），动作对象是我们自己写的。 */
  function haystack(cmd) {
    const parts = [cmd.name || '', cmd.nameEn || '', cmd.desc || '', cmd.descEn || ''];
    if (Array.isArray(cmd.keywords)) parts.push(cmd.keywords.join(' '));
    return parts.join(' ').toLowerCase();
  }

  /* 面板自己的少量文案（占位符/空态/底栏）也要跟界面语言走。
   * 之前命令面板是唯一"整块不随语言变"的地方：切到 English 后工具名与模块名
   * 都成了英文，但从占位符到底栏全是中文 —— 看起来像语言切换没生效。 */
  const en = () => !!(window.i18n && window.i18n.lang === 'en');

  /* 本地化名称：动作用固定中文；工具走 Registry 的本地化包装（英文界面显示英文名） */
  function label(cmd) {
    if (cmd.id && cmd.id.startsWith('@')) return en() ? (cmd.nameEn || cmd.name || '') : (cmd.name || '');
    return toolLabel(cmd);
  }
  function subLabel(cmd) {
    /* 少数命令自带副标题（软件库条目要说清「点下去会发生什么」：
     * 是安装还是打开页面）。有就直接用，不再拼模块名 + 描述。 */
    if (cmd.sub) return cmd.sub;
    if (cmd.id && cmd.id.startsWith('@')) return en() ? '' : (cmd.nameEn || '');
    /* 【cmd.module 是字符串 id，modName 要的是模块对象】直接传 id 进去，
     * modName 读 m.name/m.nameEn 全是 undefined —— 模块名静默丢失，
     * 副标题只剩描述。先按 id 查出模块对象再取本地化名。 */
    const modObj = cmd.module ? window.Registry.MODULES.find((m) => m.id === cmd.module) : null;
    const mod = modObj ? modLabel(modObj) : '';
    const d = toolDesc(cmd);
    return mod && d ? mod + ' · ' + d : (mod || d);
  }

  /* 【匹配策略】先用 Registry.search 拿工具（它含拼音与精确加成），
   * 再按关键词过滤动作。两者按「精确名命中优先」合并排序：
   * 用户敲 "设置" 时应该先看到「打开设置」而不是名字里含"设置"的工具。 */
  function query(raw) {
    const q = String(raw || '').trim();
    const ql = q.toLowerCase();
    const actionHits = q
      ? ACTIONS.filter((a) => haystack(a).includes(ql))
      : ACTIONS.slice(0, 3);
    /* 软件库条目只在输入 2 个字符以上时参与：一个字母会把 22 个软件全带出来，
     * 把真正想找的工具挤到看不见的地方。最多取 6 条 —— 再多也点不过来，
     * 去软件库页里筛更合适。 */
    const appHits = q.length >= 2
      ? appCommands().filter((a) => haystack(a).includes(ql)).slice(0, 6)
      : [];
    const toolHits = q ? window.Registry.search(q) : window.Registry.all.slice(0, 7);

    /* 精确名（中文名或英文名完全等于输入）的动作提到最前 */
    actionHits.sort((a, b) => {
      const ea = (a.name === q || (a.nameEn || '').toLowerCase() === ql) ? 0 : 1;
      const eb = (b.name === q || (b.nameEn || '').toLowerCase() === ql) ? 0 : 1;
      return ea - eb;
    });
    /* 顺序：命令 → 软件库 → 工具。工具放最后不是因为它不重要，而是
     * Registry.search 已经按拼音/精确加成排过序，插在中间会打乱它；
     * 而用户敲「设置」「引导」这类词时，本来要的就是命令。 */
    return actionHits.concat(appHits, toolHits).slice(0, 12);
  }

  function paint(raw) {
    items = query(raw);
    hlIndex = 0;
    listEl.innerHTML = '';
    if (!items.length) {
      listEl.appendChild(h('div', { class: 'cmdk-empty' }, en() ? 'No matching tools or commands' : '没有匹配的工具或命令'));
      return;
    }
    items.forEach((cmd, i) => {
      const isAction = cmd.id && cmd.id.startsWith('@');
      const row = h('div', { class: 'cmdk-row' + (i === 0 ? ' hl' : ''), id: 'cmdk-opt-' + i, role: 'option', 'aria-selected': i === 0 ? 'true' : 'false' });
      /* 图标：工具用自己的 icon，动作用内置名。
       * 图标缺失时不报错 —— icon() 对未知名返回空 SVG，比中断渲染好。 */
      try { row.appendChild(icon(cmd.icon || 'tool')); } catch (e) { /* 图标是装饰 */ }
      const main = h('div', { class: 'cmdk-main' });
      main.appendChild(h('div', { class: 'cmdk-name' }, label(cmd)));
      const sub = subLabel(cmd);
      if (sub) main.appendChild(h('div', { class: 'cmdk-sub' }, sub));
      row.appendChild(main);
      if (isAction) row.appendChild(h('span', { class: 'cmdk-tag' }, en() ? 'Action' : '命令'));
      /* 行由 listbox 光标（aria-activedescendant）导航，不再单独进 Tab 序列。 */
      row.tabIndex = -1;
      row.addEventListener('click', () => run(cmd));
      row.addEventListener('mouseenter', () => {
        hlIndex = i;
        [...listEl.children].forEach((el, k) => {
          el.classList.toggle('hl', k === i);
          el.setAttribute('aria-selected', k === i ? 'true' : 'false');
        });
      });
      listEl.appendChild(row);
    });
    if (inputEl && items.length) inputEl.setAttribute('aria-activedescendant', 'cmdk-opt-0');
  }

  function run(cmd) {
    close();
    try {
      if (cmd.id && cmd.id.startsWith('@')) cmd.run();
      else window.App.openTool(cmd.id);
    } catch (e) {
      /* 命令失败不能让面板卡死：先关面板再报错，用户能继续操作 */
      window.ui.toast(window.api.errText(e), 'error');
    }
  }

  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!items.length) return;
      hlIndex = (hlIndex + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      [...listEl.children].forEach((el, i) => {
        el.classList.toggle('hl', i === hlIndex);
        el.setAttribute('aria-selected', i === hlIndex ? 'true' : 'false');
      });
      if (inputEl) inputEl.setAttribute('aria-activedescendant', 'cmdk-opt-' + hlIndex);
      const el = listEl.children[hlIndex];
      if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (isEnterCommit(e)) {
      e.preventDefault();
      const target = items[hlIndex] || items[0];
      if (target) run(target);
    }
  }

  function close() {
    if (!mask) return;
    /* 按键监听挂在 document 上，关闭时必须摘掉，否则面板关了还在劫持 Esc。 */
    try { document.removeEventListener('keydown', onKey); } catch (e) {}
    const m = mask;
    mask = null; inputEl = null; listEl = null; items = [];
    m.classList.remove('show');
    /* 动画结束后再摘 DOM：立刻 remove 会让关闭没有过渡 */
    setTimeout(() => { try { m.remove(); } catch (e) {} }, 160);
  }

  function open() {
    if (mask) { if (inputEl) inputEl.focus(); return; }
    mask = h('div', { class: 'cmdk-mask' });
    const panel = h('div', { class: 'cmdk-panel' });
    const head = h('div', { class: 'cmdk-head' });
    inputEl = h('input', {
      class: 'cmdk-input', type: 'text', spellcheck: 'false', autocomplete: 'off',
      placeholder: en() ? 'Search tools or commands (↑↓ to select, Enter to open)' : '搜索工具或命令（输入即搜，↑↓ 选择，回车直达）',
    });
    inputEl.setAttribute('aria-label', en() ? 'Search tools or commands' : '搜索工具或命令');
    inputEl.setAttribute('role', 'combobox');
    inputEl.setAttribute('aria-autocomplete', 'list');
    inputEl.setAttribute('aria-expanded', 'true');
    inputEl.setAttribute('aria-controls', 'cmdk-listbox');
    head.appendChild(icon('search'));
    head.appendChild(inputEl);
    head.appendChild(h('span', { class: 'cmdk-esc' }, 'Esc'));
    panel.appendChild(head);
    listEl = h('div', { class: 'cmdk-list', id: 'cmdk-listbox', role: 'listbox' });
    panel.appendChild(listEl);
    panel.appendChild(h('div', { class: 'cmdk-foot' },
      h('span', null, en() ? '↑↓ select' : '↑↓ 选择'), h('span', null, en() ? '↵ open' : '↵ 打开'), h('span', null, en() ? 'Esc close' : 'Esc 关闭')));
    mask.appendChild(panel);
    /* 点遮罩空白处关闭（与搜索下拉同一交互）：点在面板上不关 */
    mask.addEventListener('mousedown', (e) => { if (e.target === mask) close(); });
    inputEl.addEventListener('input', () => paint(inputEl.value));
    /* 【按键必须挂在 document，不能只挂输入框】
     * 第四轮审查：结果行是 div + makeButtonLike（带 tabindex=0），按 Tab
     * 就能把焦点移出行；此时 input 的 keydown 收不到事件 → Esc 关不掉、
     * ↑↓ 不移动，用户只能再按一次 Ctrl+K 或点遮罩。鼠标点击列表空白处
     * （焦点回到 body）同样会死。
     * 挪到 document 上后，无论焦点在输入框、某一行还是 body 都生效；
     * 关闭时同步摘掉（见 close）。 */
    document.addEventListener('keydown', onKey);
    document.body.appendChild(mask);
    /* 下一帧再加 show：同帧加类，transition 不会触发，面板是"闪现"出来的 */
    requestAnimationFrame(() => { if (mask) mask.classList.add('show'); });
    paint('');
    inputEl.focus();
  }

  function toggle() {
    if (mask) close(); else open();
  }

  window.CmdPalette = { open, close, toggle, isOpen: () => !!mask };
})();
