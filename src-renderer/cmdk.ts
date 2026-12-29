/* 模块：全局命令面板（Ctrl+K）（TypeScript 源）。 */
declare function isEnterCommit(e: KeyboardEvent): boolean;
(function () {
  interface CmdItem {
    id: string; name?: string; nameEn?: string; desc?: string; descEn?: string;
    icon?: string; keywords?: string[]; sub?: string; module?: string; run?: () => void;
  }
  interface CatalogEntry { nameZh?: string; nameEn?: string }
  interface AppCatalogShape { all?: () => string[]; get?: (id: string) => CatalogEntry | null }
  interface IntentEntry { appId?: string }
  interface IntentItem { id: string; titleZh: string; titleEn?: string; aliases?: string[]; entries?: IntentEntry[] }
  interface IntentMatch { intent: IntentItem }
  interface IntentCatalogShape { search?: (q: string, n: number) => IntentMatch[] }
  interface RegistryShape {
    toolName?: (t: CmdItem) => string;
    toolDesc?: (t: CmdItem) => string;
    modName?: (m: { id?: string; name?: string; nameEn?: string }) => string;
    MODULES: Array<{ id: string; name?: string; nameEn?: string }>;
    search: (q: string) => CmdItem[];
    all: CmdItem[];
  }
  interface CmdWindow {
    ui: UiFactory & { toast: (msg: string, kind?: string, ms?: number) => void };
    Registry: RegistryShape;
    AppCatalog?: AppCatalogShape;
    IntentCatalog?: IntentCatalogShape;
    IntentUI?: { openApp: (appId: string, intentId?: string) => void; openSearch: (q: string) => void };
    i18n?: I18nLike;
    Onboarding?: { show: () => void };
    LazyLib?: { ensure: (name: string) => Promise<unknown> };
    App: {
      showView: (v: { type: string }) => void; openSettings: (section?: string) => void;
      toggleTheme?: () => void; toggleLang?: () => void; openTool: (id: string) => void;
    };
    api: { errText: (e: unknown) => string };
  }
  const w = Object(window) as unknown as CmdWindow;
  const { h, icon } = w.ui;
  const toolLabel = (t: CmdItem): string => (w.Registry.toolName ? w.Registry.toolName(t) : (t && t.name) || '');
  const toolDesc = (t: CmdItem): string => (w.Registry.toolDesc ? w.Registry.toolDesc(t) : (t && (t.desc || t.descEn)) || '');
  const modLabel = (m: { id?: string; name?: string; nameEn?: string }): string => (w.Registry.modName ? w.Registry.modName(m) : m.id || '');

  const ACTIONS: CmdItem[] = [
    {
      id: '@home', name: '返回首页', nameEn: 'Go Home', icon: 'home',
      keywords: ['首页', 'home', '主页', '开始'],
      run: () => w.App.showView({ type: 'home' }),
    },
    {
      id: '@settings', name: '打开设置', nameEn: 'Open Settings', icon: 'settings',
      keywords: ['设置', 'settings', '偏好', 'preferences', '选项', '配置'],
      run: () => w.App.openSettings(),
    },
    {
      id: '@fav', name: '我的收藏', nameEn: 'Favorites', icon: 'star',
      keywords: ['收藏', 'favorites', 'star', '书签'],
      run: () => w.App.showView({ type: 'fav' }),
    },
    {
      id: '@theme', name: '切换深色 / 浅色主题', nameEn: 'Toggle Theme', icon: 'moon',
      keywords: ['主题', 'theme', '深色', '暗色', 'dark', '浅色', 'light', '外观'],
      run: () => w.App.toggleTheme && w.App.toggleTheme(),
    },
    {
      id: '@lang', name: '切换界面语言', nameEn: 'Switch Language', icon: 'globe',
      keywords: ['语言', 'language', '中文', 'english', '英文', 'i18n'],
      run: () => w.App.toggleLang && w.App.toggleLang(),
    },
    {
      id: '@set-general', name: '设置：通用', nameEn: 'Settings: General', icon: 'sliders',
      keywords: ['设置', '通用', 'general', '开机', '启动', '语言'],
      run: () => w.App.openSettings('general'),
    },
    {
      id: '@set-appearance', name: '设置：外观', nameEn: 'Settings: Appearance', icon: 'palette',
      keywords: ['设置', '外观', 'appearance', '主题', '强调色', '字体', '密度'],
      run: () => w.App.openSettings('appearance'),
    },
    {
      id: '@set-danger', name: '设置：高危功能', nameEn: 'Settings: High-risk actions', icon: 'shield',
      keywords: ['设置', '高危', 'danger', '开关', '删除', '权限', '门禁'],
      run: () => w.App.openSettings('danger'),
    },
    {
      id: '@set-data', name: '设置：数据与隐私', nameEn: 'Settings: Data & privacy', icon: 'harddrive',
      keywords: ['设置', '数据', '隐私', 'data', '备份', '恢复', '崩溃日志', '依赖'],
      run: () => w.App.openSettings('data'),
    },
    {
      id: '@set-about', name: '设置：关于', nameEn: 'Settings: About', icon: 'info',
      keywords: ['设置', '关于', 'about', '版本', '更新', '开源', '许可'],
      run: () => w.App.openSettings('about'),
    },
    {
      id: '@guide', name: '新手引导', nameEn: 'Getting started', icon: 'help',
      keywords: ['引导', '新手', '教程', '上手', 'guide', 'onboarding', '帮助'],
      run: () => {
        const show = (): void => { if (window.Onboarding) (window.Onboarding as { show: () => void }).show(); };
        if (window.Onboarding) { show(); return; }
        if (window.LazyLib) window.LazyLib.ensure('onboarding').then(show).catch(() => {});
      },
    },
  ];

  function appCommands(): CmdItem[] {
    const C = w.AppCatalog;
    if (!C || typeof C.all !== 'function' || typeof C.get !== 'function') return [];
    const out: CmdItem[] = [];
    for (const id of C.all()) {
      const app = C.get(id);
      if (!app) continue;
      const zh = app.nameZh || id;
      const enName = app.nameEn || zh;
      out.push({
        id: '@app:' + id,
        name: zh,
        nameEn: enName,
        icon: 'store',
        keywords: ['软件', '安装', 'app', 'download', id],
        sub: en() ? 'App library · install or open the vendor page' : '软件库 · 安装或跳官网',
        run: () => w.App.openTool('app-library'),
      });
    }
    return out;
  }

  function intentCommands(q: string): CmdItem[] {
    const IC = w.IntentCatalog;
    if (!IC || typeof IC.search !== 'function' || !q || q.length < 2) return [];
    const matches = IC.search(q, 3);
    if (!matches.length) return [];
    const enMode = en();
    return matches.map((m) => {
      const intent = m.intent;
      const first: IntentEntry = (intent.entries || [])[0] || {};
      return {
        id: '@intent:' + intent.id,
        name: intent.titleZh,
        nameEn: intent.titleEn,
        icon: 'download',
        keywords: (intent.aliases || []).concat(['软件', '安装', 'external', 'app']),
        sub: enMode ? 'Not built in · view external software recommendation' : '工具箱未内置 · 查看外部软件推荐',
        run: () => {
          if (!window.IntentUI) return;
          if (matches.length === 1 && first.appId) window.IntentUI.openApp(first.appId, intent.id);
          else window.IntentUI.openSearch(q);
        },
      };
    });
  }

  let mask: HTMLElement | null = null;
  let inputEl: HTMLInputElement | null = null;
  let listEl: HTMLElement | null = null;
  let items: CmdItem[] = [];
  let hlIndex = 0;

  function haystack(cmd: CmdItem): string {
    const parts = [cmd.name || '', cmd.nameEn || '', cmd.desc || '', cmd.descEn || ''];
    if (Array.isArray(cmd.keywords)) parts.push(cmd.keywords.join(' '));
    return parts.join(' ').toLowerCase();
  }

  const en = (): boolean => !!(w.i18n && w.i18n.lang === 'en');

  function label(cmd: CmdItem): string {
    if (cmd.id && cmd.id.startsWith('@')) return en() ? (cmd.nameEn || cmd.name || '') : (cmd.name || '');
    return toolLabel(cmd);
  }
  function subLabel(cmd: CmdItem): string {
    if (cmd.sub) return cmd.sub;
    if (cmd.id && cmd.id.startsWith('@')) return en() ? '' : (cmd.nameEn || '');
    const modObj = cmd.module ? w.Registry.MODULES.find((m) => m.id === cmd.module) : null;
    const mod = modObj ? modLabel(modObj) : '';
    const d = toolDesc(cmd);
    return mod && d ? mod + ' · ' + d : (mod || d);
  }

  function query(raw: string): CmdItem[] {
    const q = String(raw || '').trim();
    const ql = q.toLowerCase();
    const actionHits = q
      ? ACTIONS.filter((a) => haystack(a).includes(ql))
      : ACTIONS.slice(0, 3);
    const appHits = q.length >= 2
      ? appCommands().filter((a) => haystack(a).includes(ql)).slice(0, 6)
      : [];
    const toolHits = q ? (window as unknown as CmdWindow).Registry.search(q) : w.Registry.all.slice(0, 7);
    const intentHits = intentCommands(q);

    actionHits.sort((a, b) => {
      const ea = (a.name === q || (a.nameEn || '').toLowerCase() === ql) ? 0 : 1;
      const eb = (b.name === q || (b.nameEn || '').toLowerCase() === ql) ? 0 : 1;
      return ea - eb;
    });
    return actionHits.concat(toolHits, intentHits, appHits).slice(0, 12);
  }

  function paint(raw: string): void {
    items = query(raw);
    hlIndex = 0;
    if (!listEl) return;
    const list: HTMLElement = listEl;
    list.innerHTML = '';
    if (!items.length) {
      list.appendChild(h('div', { class: 'cmdk-empty' }, en() ? 'No matching tools or commands' : '没有匹配的工具或命令'));
      return;
    }
    items.forEach((cmd, i) => {
      const isAction = cmd.id && cmd.id.startsWith('@');
      const row = h('div', { class: 'cmdk-row' + (i === 0 ? ' hl' : ''), id: 'cmdk-opt-' + i, role: 'option', 'aria-selected': i === 0 ? 'true' : 'false' });
      try { row.appendChild(icon(cmd.icon || 'tool')); } catch (e) { /* 图标是装饰 */ }
      const main = h('div', { class: 'cmdk-main' });
      main.appendChild(h('div', { class: 'cmdk-name' }, label(cmd)));
      const sub = subLabel(cmd);
      if (sub) main.appendChild(h('div', { class: 'cmdk-sub' }, sub));
      row.appendChild(main);
      if (isAction) row.appendChild(h('span', { class: 'cmdk-tag' }, en() ? 'Action' : '命令'));
      /* 结果行是 div + makeButtonLike 的同一约定；列表由 listbox 光标导航，行本身不单列 Tab。 */
      row.tabIndex = -1;
      row.addEventListener('click', () => run(cmd));
      row.addEventListener('mouseenter', () => {
        hlIndex = i;
        if (!list) return;
        [...list.children].forEach((el, k) => {
          el.classList.toggle('hl', k === i);
          el.setAttribute('aria-selected', k === i ? 'true' : 'false');
        });
      });
      list.appendChild(row);
    });
    if (inputEl && items.length) inputEl.setAttribute('aria-activedescendant', 'cmdk-opt-0');
  }

  function run(cmd: CmdItem): void {
    close();
    try {
      if (cmd.id && cmd.id.startsWith('@')) { if (cmd.run) cmd.run(); }
      else w.App.openTool(cmd.id);
    } catch (e) {
      w.ui.toast(w.api.errText(e), 'error');
    }
  }

  function onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!items.length || !listEl) return;
      hlIndex = (hlIndex + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      [...listEl.children].forEach((el, i) => {
        el.classList.toggle('hl', i === hlIndex);
        el.setAttribute('aria-selected', i === hlIndex ? 'true' : 'false');
      });
      if (inputEl) inputEl.setAttribute('aria-activedescendant', 'cmdk-opt-' + hlIndex);
      const el = listEl.children[hlIndex] as HTMLElement | undefined;
      if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (isEnterCommit(e)) {
      e.preventDefault();
      const target = items[hlIndex] || items[0];
      if (target) run(target);
    }
  }

  function close(): void {
    if (!mask) return;
    try { document.removeEventListener('keydown', onKey); } catch (e) {}
    const m = mask;
    mask = null; inputEl = null; listEl = null; items = [];
    m.classList.remove('show');
    setTimeout(() => { try { m.remove(); } catch (e) {} }, 160);
  }

  function open(): void {
    if (mask) { if (inputEl) inputEl.focus(); return; }
    mask = h('div', { class: 'cmdk-mask' });
    const panel = h('div', { class: 'cmdk-panel' });
    const head = h('div', { class: 'cmdk-head' });
    inputEl = h('input', {
      class: 'cmdk-input', type: 'text', spellcheck: 'false', autocomplete: 'off',
      placeholder: en() ? 'Search tools or commands (↑↓ to select, Enter to open)' : '搜索工具或命令（输入即搜，↑↓ 选择，回车直达）',
    }) as unknown as HTMLInputElement;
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
    mask.addEventListener('mousedown', (e) => { if (e.target === mask) close(); });
    inputEl.addEventListener('input', () => paint(inputEl ? inputEl.value : ''));
    document.addEventListener('keydown', onKey);
    document.body.appendChild(mask);
    requestAnimationFrame(() => { if (mask) mask.classList.add('show'); });
    paint('');
    inputEl.focus();
  }

  function toggle(): void {
    if (mask) close(); else open();
  }

  (window as unknown as { CmdPalette?: unknown }).CmdPalette = { open, close, toggle, isOpen: () => !!mask };
})();
