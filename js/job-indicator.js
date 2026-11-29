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
  let polling = false;

  function fmtElapsed(sec) {
    return window.JobQueue ? window.JobQueue.fmtElapsed(sec) : sec + 's';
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
    wrapEl.title = sum.summary;
    wrapEl.dataset.count = String(sum.count);
    const labelEl = wrapEl.querySelector('.jt-label');
    if (labelEl) labelEl.textContent = String(sum.count);
    /* 面板开着时同步刷新内容 */
    if (panelEl) fillPanel(sum.items);
  }

  function closePanel() {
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
          div('jt-row-meta', (window.JobQueue ? window.JobQueue.TIERS[it.tier].descZh : '') +
            ' · 已运行 ' + fmtElapsed(it.elapsedSec))),
        btn('取消', 'btn-sm btn-danger-plain', async () => {
          try {
            await invoke(Channels.CHANNELS.JOB.KILL, it.id);
            await refresh();
          } catch (e) {
            window.ui.toast('取消失败：' + window.api.errText(e), 'error', 5000);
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
    panelEl.appendChild(div('jt-panel-title', '后台任务'));
    panelEl.appendChild(div('jt-list'));
    /* 点面板外面关掉 */
    const onDoc = (ev) => {
      if (panelEl && !panelEl.contains(ev.target) && !wrapEl.contains(ev.target)) {
        closePanel();
        document.removeEventListener('mousedown', onDoc, true);
      }
    };
    setTimeout(() => document.addEventListener('mousedown', onDoc, true), 0);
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
    if (!mount._bound) {
      mount._bound = true;
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) refresh();
      });
    }
    refresh();
  }

  window.JobIndicator = { mount, refresh, POLL_IDLE_MS, POLL_BUSY_MS };
})();
