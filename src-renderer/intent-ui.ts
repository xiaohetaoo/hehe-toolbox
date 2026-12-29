/* 需求词推荐卡：首页搜索、命令面板、软件库共用。
 * 只做「展示 + 跳转到软件库详情/打开官方页面」，不会在这里直接安装任何软件。 */
(function () {
  'use strict';

  interface AppMeta {
    name: string;
    note: string;
    size: string;
    license: string;
    installLabel: string;
    app: AppCatalogEntryLike;
  }

  interface CardOptions {
    compact?: boolean;
    query?: string;
    noHeading?: boolean;
    onApp?: (appId: string, intentId: string) => void;
    onGuide?: (guideId: string) => void;
  }

  let pendingTarget: PendingLibraryTarget | null = null;

  function lang(): 'en' | 'zh' {
    return window.i18n && window.i18n.lang === 'en' ? 'en' : 'zh';
  }

  function L(zh: string, en: string): string {
    return lang() === 'en' ? en : zh;
  }

  function el(tag: string, cls?: string, text?: string): HTMLElement {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function appOf(appId: string): AppCatalogEntryLike | null {
    const catalog = window.AppCatalog;
    return catalog && catalog.get ? catalog.get(appId) : null;
  }

  function appMeta(appId: string): AppMeta | null {
    const catalog = window.AppCatalog;
    const app = appOf(appId);
    if (!app || !catalog) return null;
    const en = lang() === 'en';
    const mode = catalog.installModeOf ? catalog.installModeOf(appId) : null;
    let installLabel = L('打开官网', 'Open website');
    if (mode === 'winget') installLabel = L('通过 winget 安装', 'Install via winget');
    else if (app.direct) installLabel = L('下载官方安装包', 'Download official installer');
    return {
      name: en ? app.nameEn : app.nameZh,
      note: en ? app.noteEn : app.noteZh,
      size: en ? app.sizeEn : app.sizeZh,
      license: catalog.licenseOf ? catalog.licenseOf(appId, lang()) : '',
      installLabel,
      app,
    };
  }

  function invokeApi(channel: string, arg: string): Promise<unknown> {
    try {
      if (window.api && typeof window.api.invoke === 'function') return window.api.invoke(channel, arg);
    } catch (e) { /* fall through */ }
    return Promise.resolve({ ok: false });
  }

  function toastError(err: unknown): void {
    const msg = err instanceof Error ? err.message : String(err || '');
    if (window.ui && typeof window.ui.toast === 'function') window.ui.toast(msg, 'error');
  }

  function openGuide(guideId: string): void {
    const guide = window.IntentCatalog && window.IntentCatalog.guideOf(guideId);
    if (!guide || !/^https:\/\//.test(guide.url)) return;
    const shell = window.Channels && window.Channels.CHANNELS.SHELL;
    if (!shell || !window.api) return;
    invokeApi(shell.OPEN_URL, guide.url).catch(toastError);
  }

  function openApp(appId: string, intentId?: string): void {
    const lib = window.AppLibraryUI;
    if (lib && typeof lib.focusApp === 'function') {
      if (window.App && typeof window.App.openTool === 'function') window.App.openTool('app-library');
      lib.focusApp(appId, intentId || '');
      return;
    }
    pendingTarget = { appId: appId || '', intentId: intentId || '' };
    if (window.App && typeof window.App.openTool === 'function') window.App.openTool('app-library');
  }

  function openSearch(query: string): void {
    const q = String(query || '').trim();
    const lib = window.AppLibraryUI;
    if (lib && typeof lib.focusSearch === 'function') {
      if (window.App && typeof window.App.openTool === 'function') window.App.openTool('app-library');
      lib.focusSearch(q);
      return;
    }
    pendingTarget = { query: q };
    if (window.App && typeof window.App.openTool === 'function') window.App.openTool('app-library');
  }

  function consumePending(): PendingLibraryTarget | null {
    const target = pendingTarget;
    pendingTarget = null;
    return target;
  }

  function setPendingForTest(target: PendingLibraryTarget | null): void {
    pendingTarget = target;
  }

  function buildGuideButton(
    guideId: string,
    label?: string | null,
    cls?: string | null,
    handler?: (guideId: string) => void
  ): HTMLButtonElement | null {
    const guide = window.IntentCatalog && window.IntentCatalog.guideOf(guideId);
    if (!guide) return null;
    const en = lang() === 'en';
    const button = el('button', cls || 'btn-ghost intent-alt-btn', label || L('打开官方页面', 'Open official page')) as HTMLButtonElement;
    button.type = 'button';
    button.setAttribute('data-guide', guide.id);
    button.title = en ? guide.nameEn : guide.nameZh;
    button.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (typeof handler === 'function') handler(guide.id);
      else openGuide(guide.id);
    });
    return button;
  }

  function buildAppButton(
    appId: string,
    intentId: string,
    label?: string | null,
    cls?: string | null,
    handler?: (appId: string, intentId: string) => void
  ): HTMLButtonElement {
    const button = el('button', cls || 'btn-primary intent-main-btn', label || L('查看并安装', 'View & install')) as HTMLButtonElement;
    button.type = 'button';
    button.setAttribute('data-app', appId);
    button.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (typeof handler === 'function') handler(appId, intentId);
      else openApp(appId, intentId);
    });
    return button;
  }

  function buildAppEntry(
    entry: IntentEntryLike,
    intent: IntentLike,
    index: number,
    options: CardOptions
  ): HTMLElement | null {
    const en = lang() === 'en';
    const appId = entry.appId || '';
    const meta = appMeta(appId);
    if (!meta) return null;
    const row = el('div', index === 0 ? 'intent-entry primary' : 'intent-entry alt');
    const main = el('div', 'intent-entry-main');
    main.appendChild(el('div', 'intent-app-name', meta.name));
    main.appendChild(el('div', 'intent-reason', en ? entry.reasonEn : entry.reasonZh));
    const metaText = [meta.size, meta.license, meta.installLabel].filter(Boolean).join(' · ');
    if (metaText) main.appendChild(el('div', 'intent-meta', metaText));
    row.appendChild(main);
    if (index === 0) {
      const label = appId === 'uvr' ? L('查看并安装 UVR', 'View & install UVR') : L('查看并安装', 'View & install');
      row.appendChild(buildAppButton(appId, intent.id, label, null, options.onApp));
    } else {
      row.appendChild(buildAppButton(appId, intent.id, meta.name, 'btn-ghost intent-alt-btn', options.onApp));
    }
    return row;
  }

  function resolveGuide(entry: IntentEntryLike) {
    const catalog = window.IntentCatalog;
    return catalog ? catalog.guideOf(entry.guideId || '') : null;
  }

  function buildGuideEntry(entry: IntentEntryLike, index: number, options: CardOptions): HTMLElement | null {
    const en = lang() === 'en';
    const guide = resolveGuide(entry);
    if (!guide) return null;
    const primary = index === 0;
    const guideId = entry.guideId || '';
    const row = el('div', primary ? 'intent-entry primary' : 'intent-entry alt');
    const main = el('div', 'intent-entry-main');
    main.appendChild(el('div', 'intent-app-name', en ? guide.nameEn : guide.nameZh));
    main.appendChild(el('div', 'intent-reason', en ? entry.reasonEn : entry.reasonZh));
    if (primary && !options.compact) main.appendChild(el('div', 'intent-meta', en ? guide.reqEn : guide.reqZh));
    row.appendChild(main);
    const label = primary
      ? (guide.kind === 'website' ? L('打开官网', 'Open website') : L('查看官方仓库', 'View official repo'))
      : (en ? guide.nameEn : guide.nameZh);
    const cls = primary ? 'btn-primary intent-main-btn' : 'btn-ghost intent-alt-btn';
    const btn = buildGuideButton(guideId, label, cls, options.onGuide);
    if (btn) row.appendChild(btn);
    return row;
  }

  function buildIntentCard(intent: IntentLike, opts?: CardOptions): HTMLElement {
    const options: CardOptions = opts || {};
    const en = lang() === 'en';
    const card = el('div', 'intent-card' + (options.compact ? ' compact' : ''));
    card.setAttribute('data-intent', intent.id);
    const head = el('div', 'intent-head');
    head.appendChild(el('div', 'intent-title', en ? intent.titleEn : intent.titleZh));
    card.appendChild(head);

    const entries = Array.isArray(intent.entries) ? intent.entries : [];
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const row = entry.appId
        ? buildAppEntry(entry, intent, i, options)
        : (entry.guideId ? buildGuideEntry(entry, i, options) : null);
      if (row) card.appendChild(row);
    }

    const warning = en ? intent.warningEn : intent.warningZh;
    if (warning) {
      const w = el('div', 'intent-warning', warning);
      w.setAttribute('role', 'note');
      card.appendChild(w);
    }
    return card;
  }

  function sectionHeading(matches: unknown[], query: string): string {
    const catalog = window.IntentCatalog;
    const ambiguous = !!(catalog && catalog.hasSharedExactAlias && catalog.hasSharedExactAlias(matches, query));
    return ambiguous
      ? L('「' + query + '」可能指这几种需求，请选择：', '“' + query + '” could mean several things — choose one:')
      : L('工具箱没有内置这个功能，可以另外安装这些软件：', 'Not built in — you can install these external apps:');
  }

  function renderMatches(container: HTMLElement | null, matches: unknown[], opts?: CardOptions): number {
    if (!container || !Array.isArray(matches) || !matches.length) return 0;
    const options: CardOptions = opts || {};
    const query = options.query || '';
    const wrap = el('div', 'intent-section' + (options.compact ? ' compact' : ''));
    if (!options.noHeading) wrap.appendChild(el('div', 'intent-section-title', sectionHeading(matches, query)));
    const list = el('div', 'intent-list');
    for (const item of matches) {
      const raw = item && typeof item === 'object' && 'intent' in item
        ? (item as { intent: IntentLike }).intent
        : item as IntentLike;
      if (raw && raw.id) list.appendChild(buildIntentCard(raw, options));
    }
    wrap.appendChild(list);
    container.appendChild(wrap);
    return matches.length;
  }

  function nameOfIntent(intentId: string): string {
    const catalog = window.IntentCatalog;
    const intent = catalog ? catalog.get(intentId) : null;
    if (!intent) return '';
    return lang() === 'en' ? intent.titleEn : intent.titleZh;
  }

  window.IntentUI = {
    buildIntentCard, renderMatches, openApp, openSearch, openGuide, consumePending, setPendingForTest,
    appMeta, nameOfIntent, L,
  };
})();