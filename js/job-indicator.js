/* 任务指示器：顶栏显示「N 个任务进行中」，点开看列表并可以取消。
 *
 * ============ 解决什么 ============
 * 长任务（视频压制、批量 OCR、定时备份）跑的时候，用户切到别的页面后
 * 就完全失去感知：不知道还在不在跑、跑了多久、能不能停。要么干等，
 * 要么不敢动。
 *
 * ============ 为什么要轮询而不是事件 ============
 * 主进程的任务表是**被动**的（没有"任务开始/结束"的广播）。加广播要改
 * 几十个 handler 的登记与注销点，漏一处就永久显示"1 个任务进行中"。
 * 轮询只有一处逻辑，最坏情况是晚 2 秒发现任务结束 —— 那种误差用户
 * 感知不到，而"幽灵任务"是会被投诉的。
 *
 * 【什么时候不轮询】没有任务时降到 10 秒一次；有任务时 2 秒一次。
 * 页面隐藏（窗口最小化）时停掉，回来时立刻刷一次 —— 那是用户最可能
 * 检查进度的时刻。
 */
(function () {
  const Channels = window.Channels;
  const { invoke } = window.api;
  const { h, div, btn, icon } = window.ui;

  const POLL_IDLE_MS = 10000;
  const POLL_BUSY_MS = 2000;

  let hostEl = null;       // 挂载点（顶栏）
  let wrapEl = null;       // 指示器本体
  let timer = null;
  let lastItems = [];
  let panelEl = null;      // 展开的面板
  let panelDocHandler = null; // 点面板外面关掉用的 document 监听（必须能解绑）
  let polling = false;

  function fmtElapsed(sec) {
    /* 时长文案也要跟语言走：英文界面里"3 分钟"是整句里唯一的中文 */
    const lang = window.i18n && window.i18n.lang;
    return window.JobQueue ? window.JobQueue.fmtElapsed(sec, lang) : sec + 's';
  }

  /* 外壳文案走 js/i18n.js（与 app.js 的 T 同一套）。缺失时回退中文。 */
  const T = (k, vars) => (window.i18n ? window.i18n.t(k, vars) : k);
  /* tier 描述在 lib/job-queue.js 里带了中英两份，按当前语言取 */
  const TIER_KEY = { kill: 'jobs.tierKill', bg: 'jobs.tierBg', long: 'jobs.tierLong' };
  function tierDesc(tier) {
    const key = TIER_KEY[tier];
    return key ? T(key) : '';
  }
  /* 摘要从结构化数据现拼，不用 JobQueue.summarize 里那份中文 prompt ——
   * 那份是给 node 侧/日志用的，直接显示会把中文带到英文界面。 */
  function summaryOf(items) {
    if (!items.length) return '';
    if (items.length === 1) {
      return items[0].label ? T('jobs.summaryOne', { name: items[0].label }) : T('jobs.summaryOneNoName');
    }
    return T('jobs.summaryN', { n: items.length });
  }

  /** 拉一次任务列表并重绘。失败时静默保持上次状态（网络/主进程抖动不该闪）。 */
  async function refresh() {
    if (polling) return;
    polling = true;
    try {
      const raw = await invoke(Channels.CHANNELS.JOB.LIST);
      lastItems = Array.isArray(raw) ? raw : [];
    } catch (e) {
      /* 【不把失败显示成"0 个任务"】主进程一时没响应就报"没有任务"，
       * 用户会以为后台任务都挂了。保持上次状态更安全。 */
      polling = false;
      schedule();
      return;
    }
    polling = false;
    render();
    schedule();
  }

  function schedule() {
    if (timer) { clearTimeout(timer); timer = null; }
    const ms = lastItems.length ? POLL_BUSY_MS : POLL_IDLE_MS;
    timer = setTimeout(() => {
      if (document.hidden) { schedule(); return; }   // 窗口不可见：继续等，不请求
      refresh();
    }, ms);
  }

  function render() {
    if (!wrapEl) return;
    const Q = window.JobQueue;
    const sum = Q ? Q.summarize(lastItems) : { count: lastItems.length, items: lastItems, summary: '' };
    if (!sum.count) {
      wrapEl.style.display = 'none';
      closePanel();
      return;
    }
    wrapEl.style.display = '';
    wrapEl.title = summaryOf(sum.items || []);
    wrapEl.dataset.count = String(sum.count);
    const labelEl = wrapEl.querySelector('.jt-label');
    if (labelEl) labelEl.textContent = String(sum.count);
    /* 面板开着时同步刷新内容 */
    if (panelEl) fillPanel(sum.items);
  }

  function closePanel() {
    /* 【监听必须跟着面板一起收】原来只有「点面板外面」那条路径会
     * removeEventListener。面板因为任务跑完被 render() 关掉时，监听仍留在
     * document 上，且回调看到 panelEl 已经是 null 就直接返回 —— 于是它永远
     * 解不掉。之后每打开一次面板就多一个，mousedown 时一串空回调。
     * 收在这里，任何关闭路径都能解绑。 */
    if (panelDocHandler) {
      document.removeEventListener('mousedown', panelDocHandler, true);
      panelDocHandler = null;
    }
    if (panelEl) { panelEl.remove(); panelEl = null; }
  }

  function fillPanel(items) {
    if (!panelEl) return;
    const list = panelEl.querySelector('.jt-list');
    if (!list) return;
    list.innerHTML = '';
    for (const it of items) {
      const row = div('jt-row',
        div('jt-row-main',
          div('jt-row-name', it.label || it.id),
          div('jt-row-meta', tierDesc(it.tier) + ' · ' + T('jobs.running', { t: fmtElapsed(it.elapsedSec) }))),
        btn(T('jobs.cancel'), 'btn-sm btn-danger-plain', async () => {
          try {
            /* 【取消不一定成功，必须看返回值】
             * JOB.LIST 报的是**全部窗口**的任务（独立工具窗口启动的也在里面），
             * 而 JOB.KILL 走 cancelIfOwnedBy：不是本窗口起的任务会被拒
             * （{ ok:false, reason:'not-owner' }）。原来这里只 await 不看结果，
             * 用户在主窗口点取消 → 什么都没发生 → 2 秒后列表里任务还在，
             * 看上去像按钮坏了。 */
            const res = await invoke(Channels.CHANNELS.JOB.KILL, it.id);
            if (res && res.ok === false) {
              window.ui.toast(
                res.reason === 'not-owner'
                  ? T('jobs.notOwner')
                  : T('jobs.cancelFailed'),
                'warn', 4500);
            }
            await refresh();
          } catch (e) {
            window.ui.toast(T('jobs.cancelError', { e: window.api.errText(e) }), 'error', 5000);
          }
        }, 'square'));
      list.appendChild(row);
    }
  }

  function openPanel() {
    if (panelEl) { closePanel(); return; }
    const Q = window.JobQueue;
    const sum = Q ? Q.summarize(lastItems) : { items: lastItems };
    panelEl = div('jt-panel');
    panelEl.appendChild(div('jt-panel-title', T('jobs.title')));
    panelEl.appendChild(div('jt-list'));
    /* 点面板外面关掉。回调只负责判定，解绑统一由 closePanel 做。 */
    panelDocHandler = (ev) => {
      if (panelEl && !panelEl.contains(ev.target) && !wrapEl.contains(ev.target)) closePanel();
    };
    setTimeout(() => {
      if (panelDocHandler) document.addEventListener('mousedown', panelDocHandler, true);
    }, 0);
    fillPanel(sum.items || []);
    if (wrapEl.parentElement) wrapEl.parentElement.appendChild(panelEl);
  }

  /** 在主窗顶栏挂上指示器。重复调用是安全的（会复用已有节点）。 */
  function mount(host) {
    if (!host) return;
    if (wrapEl && hostEl === host) return;
    if (wrapEl && wrapEl.parentElement) wrapEl.remove();
    hostEl = host;
    wrapEl = h('button', {
      class: 'jt-indicator',
      style: { display: 'none' },
      title: '',
    },
    h('span', { style: { display: 'inline-flex', marginRight: '4px' } }, icon('activity')),
    h('span', { class: 'jt-label' }, '0'));
    wrapEl.addEventListener('click', openPanel);
    host.appendChild(wrapEl);
    /* 窗口重新可见时立刻刷一次 —— 用户切回来最想知道当前状态 */
    const mountAny = /** @type {any} */ (mount);
    if (!mountAny._bound) {
      mountAny._bound = true;
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) refresh();
      });
    }
    refresh();
  }

  window.JobIndicator = { mount, refresh, POLL_IDLE_MS, POLL_BUSY_MS };
})();
