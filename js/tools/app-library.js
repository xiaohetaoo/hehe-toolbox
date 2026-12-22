/* 模块：系统与硬件 —— 软件库（常用软件的「装没装 / 怎么装」一览）
 *
 * ============ 为什么要有这一页 ============
 * 原来的软件清单只在两个地方出现：超级拖拽的「打不开时推荐」和
 * 设置→依赖安装。前者是上下文式出现（拖了文件才看到），后者只有
 * FFmpeg / Office 这几项核心依赖。用户想「我机器上还缺什么」时，
 * 没有一个能从头看到尾的地方。
 *
 * ============ 它不新写一套安装逻辑 ============
 * 安装走 SettingsPanel.installCatalogApp（winget 安装 + 进度 + 三条失败分支
 * 都已在那里处理过，含「另一个窗口正在装」「装完但没在固定路径找到」）。
 * 这一页只负责「列出、分组、筛选、画卡片」，安装按钮把 appId 交给它。
 * 两份安装实现 = 两份失败提示 = 用户看到的说法不一致。
 *
 * ============ 检测只查已知路径，不扫盘 ============
 * SUPER.DETECT 查的是 lib/app-catalog.js 里登记的固定路径 + App Paths 注册表，
 * 不遍历磁盘。所以「未安装」严格说是「没在已知位置找到」——
 * 页面上必须写清这一点，否则装在 D:\Tools\ 的用户会以为程序认错了。
 */
(function () {
  const Channels = window.Channels;
  const { register } = window.Registry;
  const { div, btn, h, icon, toast } = window.ui;
  const { invoke } = window.api;
  const MOD = 'system';
  const T = (zh, vars) => (typeof TT === 'function' ? TT('applib', zh, vars) : zh);
  const isEn = () => !!(window.i18n && window.i18n.lang === 'en');

  register({
    id: 'app-library', name: '软件库', nameEn: 'App Library', module: MOD, icon: 'store', i18n: true,
    desc: '常用软件一站看全：装没装、一键安装、不在就跳官网',
    descEn: 'Everyday apps in one place: what is installed, install in one click, or open the vendor page',
    keywords: ['软件', '软件库', '安装', '装机', 'winget', '依赖', '必备'],
    render(page) {
      const Catalog = window.AppCatalog;
      const Groups = window.AppGroups;
      if (!Catalog || !Groups) {
        page.appendChild(div('empty-tip', T('软件目录没有加载成功，请重启后再试。')));
        return;
      }
      const allIds = Catalog.all();
      /* 已检测到的 appId。null 表示「还没检测过」（与「一个都没装」区分开：
       * 后者是空对象，前者要显示「正在检测」，否则首屏会一瞬间全标成未安装）。 */
      let detected = null;
      let loading = true;
      let failed = false;
      let detectSeq = 0;
      let filter = 'all';
      let queryText = '';

      const summary = h('span', { class: 'tag tag-gray' }, T('正在检测…'));
      const refreshBtn = btn(T('重新检测'), 'btn-sm btn-text', () => { runDetect(); }, 'refresh');
      const search = h('input', {
        class: 'input input-sm lib-search', type: 'search', placeholder: T('搜索软件名…'),
        'aria-label': T('搜索软件名'),
      });
      search.addEventListener('input', () => { queryText = search.value.trim().toLowerCase(); paint(); });

      const chips = div('lib-chips');
      const FILTERS = [
        { id: 'all', zh: '全部', en: 'All' },
        { id: 'missing', zh: '未安装', en: 'Not installed' },
        { id: 'ready', zh: '已安装', en: 'Installed' },
      ];
      FILTERS.forEach((f) => {
        const c = h('button', { class: 'lib-chip' + (f.id === 'all' ? ' on' : ''), type: 'button' }, isEn() ? f.en : f.zh);
        c.dataset.filter = f.id;
        c.addEventListener('click', () => {
          filter = f.id;
          [...chips.children].forEach((el) => el.classList.toggle('on', el.dataset.filter === f.id));
          paint();
        });
        chips.appendChild(c);
      });

      const body = div('lib-body');

      const headCard = div('card lib-head');
      headCard.appendChild(div('card-title', icon('store'), ' ' + T('软件库'),
        h('span', { class: 'lib-title-tag' }, summary)));
      headCard.appendChild(div('set-desc', T('常用软件的安装状态一览。检测只查已知安装路径与注册表，不遍历磁盘；装在自定义目录里的软件可能显示为未安装。')));
      headCard.appendChild(div('lib-toolbar', search, chips, refreshBtn));
      page.appendChild(headCard);
      page.appendChild(body);

      function appName(app) { return isEn() ? app.nameEn || app.nameZh : app.nameZh; }
      function appNote(app) { return isEn() ? app.noteEn || app.noteZh : app.noteZh; }
      function appSize(app) { return isEn() ? app.sizeEn || app.sizeZh : app.sizeZh; }

      function readyOf(id) { return !!(detected && detected[id]); }

      function appTag(ready) {
        if (loading) return { text: T('检测中'), cls: 'tag-gray' };
        if (failed) return { text: T('检测失败'), cls: 'tag-gray' };
        return { text: ready ? T('已就绪') : T('未安装'), cls: ready ? 'tag-green' : 'tag-gray' };
      }

      async function resolveSettingsPanel() {
        let SP = window.AppSettings || null;
        if (!SP || typeof SP.installCatalogApp !== 'function') {
          try {
            SP = (window.App && typeof window.App.ensureSettings === 'function')
              ? await window.App.ensureSettings()
              : window.SettingsPanel;
          } catch (e) { SP = null; }
        }
        return SP;
      }

      function installAction(appId, stateEl, getBtn) {
        return async () => {
          const SP = await resolveSettingsPanel();
          if (!SP || typeof SP.installCatalogApp !== 'function') {
            toast(T('安装通道没有就绪，请到设置 → 依赖安装里操作。'), 'warn');
            return;
          }
          await SP.installCatalogApp(appId, stateEl, getBtn(), () => {
            /* 装完不一定能在固定路径找到（装到了别的盘），所以不信 onInstalled，
             * 重新检测一次为准；检测期间的「检测中」也不会把卡片错误标成绿色。 */
            runDetect();
          });
        };
      }

      function officialAction(url) {
        return async () => {
          try { await invoke(Channels.CHANNELS.SHELL.OPEN_URL, url); } catch (e) { toast(window.api.errText(e), 'error'); }
        };
      }

      /** 卡片按 dep-card 的骨架画：与设置→依赖安装一致，用户不用学两套版式。 */
      function makeCard(appId, groupIcon) {
        const app = Catalog.get(appId);
        if (!app) return null;
        const ready = readyOf(appId);
        const card = div('dep-card lib-card');
        const tag = appTag(ready);
        card.appendChild(div('dep-head',
          div('dep-icon', icon(groupIcon || 'box')),
          div('dep-title',
            div('dep-name', appName(app)),
            div('dep-meta', [appSize(app), app.discontinued ? T('官方已停止更新') : ''].filter(Boolean).join(' · '))),
          h('span', { class: 'tag ' + tag.cls }, tag.text)));
        const note = appNote(app);
        if (note) card.appendChild(div('dep-note', note));

        const actions = div('dep-actions');
        const stateEl = div('dep-status', '');
        actions.appendChild(stateEl);
        if (app.wingetId && !ready && !loading && !failed) {
          let installBtn = null;
          installBtn = btn(T('一键安装'), 'btn-sm btn-text', installAction(appId, stateEl, () => installBtn));
          actions.appendChild(installBtn);
        }
        if (app.officialUrl) {
          actions.appendChild(btn(app.wingetId ? T('官网') : T('去官网下载'), 'btn-sm btn-text', officialAction(app.officialUrl)));
        }
        card.appendChild(actions);
        return card;
      }

      function matches(appId) {
        const app = Catalog.get(appId);
        if (!app) return false;
        if (failed && filter !== 'all') return false;
        if (filter === 'ready' && !readyOf(appId)) return false;
        if (filter === 'missing' && readyOf(appId)) return false;
        if (!queryText) return true;
        const hay = [app.nameZh, app.nameEn, app.noteZh, app.noteEn].join(' ').toLowerCase();
        return hay.indexOf(queryText) >= 0;
      }

      function paint() {
        body.innerHTML = '';
        let shown = 0;
        for (const g of Groups.GROUPS) {
          const ids = g.apps.filter(matches);
          if (!ids.length) continue;
          shown += ids.length;
          const section = div('card dep-section');
          section.appendChild(div('card-title', icon(g.icon), ' ' + (isEn() ? g.en : g.zh)));
          section.appendChild(div('set-desc dep-section-desc', isEn() ? g.descEn : g.descZh));
          const grid = div('dep-grid');
          for (const id of ids) {
            const c = makeCard(id, g.icon);
            if (c) grid.appendChild(c);
          }
          section.appendChild(grid);
          body.appendChild(section);
        }
        if (!shown) {
          body.appendChild(div('empty-tip', loading ? T('正在检测已安装的软件…')
            : failed ? T('检测失败') : T('没有符合条件的软件。')));
        }
      }

      function updateSummary() {
        const ids = allIds.filter((id) => Catalog.get(id));
        const ready = ids.filter(readyOf).length;
        summary.textContent = failed
          ? T('检测失败')
          : loading
            ? T('正在检测…')
            : T('已安装 {ready} / {total}', { ready: ready, total: ids.length });
        /* lib-title-tag 必须留在 className 里：上面整串赋值会把标题旁的
         * 8px 间距一起抹掉，标签贴着「软件库」两个字。 */
        summary.className = 'tag lib-title-tag ' + (!loading && !failed && ready === ids.length ? 'tag-green' : 'tag-gray');
        refreshBtn.disabled = loading;
      }

      async function runDetect() {
        const my = ++detectSeq;
        loading = true; failed = false;
        updateSummary();
        paint();
        let next = {};
        try {
          const r = await invoke(Channels.CHANNELS.SUPER.DETECT);
          if (my !== detectSeq) return;
          next = (r && r.detected) || {};
        } catch (e) {
          if (my !== detectSeq) return;
          /* 检测失败与「都没装」在界面上必须能区分：给一条 toast，
           * 卡片保持灰色但文案说明是检测失败而不是未安装。 */
          if (page.isConnected !== false) toast(T('检测失败：') + window.api.errText(e), 'warn', 4200);
          loading = false;
          failed = true;
          detected = null;
          updateSummary();
          paint();
          return;
        }
        if (my !== detectSeq) return;
        loading = false;
        detected = next;
        updateSummary();
        paint();
      }

      /* 页面是保活的：从别的页回来时不重画 DOM，但「这中间用户可能装了软件」。
       * 所以复用时重跑一次检测（代价是一次 IPC + 注册表查询，很轻）。 */
      window.App.onEnter((toolId) => {
        if (toolId === 'app-library' && !loading) runDetect();
      });

      updateSummary();
      paint();
      runDetect();
    },
  });
})();