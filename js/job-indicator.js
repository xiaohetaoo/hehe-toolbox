/* 任务中心：顶栏常驻入口 + 展开面板（进行中 / 最近完成）。
 *
 * ============ 为什么是「常驻入口」而不是「有任务才出现」============
 * 早期版本只在有任务时显示一个小胶囊，任务一结束就消失，用户既看不到
 * 刚跑完什么，也不知道这个功能在哪。现在顶栏固定放一个图标：
 *   · 没有任务时是低存在感的入口，点开能看到最近完成；
 *   · 有任务时显示数量徽标，进度条按 2 秒轮询 + job:progress 实时推进。
 *
 * ============ 进度为什么要自己记 ============
 * JOB.LIST 只返回任务元数据（主进程没有统一的进度表），真正的进度在
 * job:progress 广播里。这里按事件 id 收集百分比，轮询时合并进列表；
 * 没有 id 的进度事件无法归属，直接丢弃，避免把别的任务画到这一行。
 *
 * ============ 完成历史只存在本机 ============
 * 最多 20 条，localStorage 保存。它不是审计日志，只是让用户知道
 * 「刚才那个压制跑完了没有」；不写 store，避免把任务名/文件名同步到
 * 数据文件里。
 */
(function () {
  const Channels = window.Channels;
  const { invoke } = window.api;
  const { h, div, btn, icon } = window.ui;

  const POLL_IDLE_MS = 10000;
  const POLL_BUSY_MS = 2000;
  const HISTORY_KEY = 'hehe-task-history';
  const HISTORY_MAX = 20;

  let hostEl = null;
  let wrapEl = null;
  let timer = null;
  let lastItems = [];
  let panelEl = null;
  let panelDocHandler = null;
  let polling = false;
  let completed = loadHistory();
  let progressById = new Map();
  let progressPaintTimer = null;
  /* 用户主动点了「取消」的任务 id：任务从列表消失后 rememberCompleted
   * 会把它当作「已完成」写进历史，这里做个标记，历史行改显示「已取消」。 */
  let cancelledIds = new Set();
  /* 系统级反馈：任务栏进度 + 窗口不在前台时完成闪烁（由主进程按当前焦点决定）。 */
  let taskbarTimer = null;
  let taskbarLastKey = '';

  function sendTaskFeedback(data) {
    const ch = Channels.CHANNELS.APP && Channels.CHANNELS.APP.TASK_FEEDBACK;
    if (!ch) return;
    try { Promise.resolve(invoke(ch, data)).catch(() => {}); } catch (e) { /* 系统不支持时静默降级 */ }
  }

  function pushTaskbar() {
    const items = lastItems || [];
    if (!items.length) {
      if (taskbarLastKey !== 'none') { taskbarLastKey = 'none'; sendTaskFeedback({ progress: -1 }); }
      return;
    }
    const vals = [];
    for (const it of items) {
      const p = progressById.has(it.id) ? progressById.get(it.id) : it.progress;
      if (typeof p === 'number' && Number.isFinite(p)) vals.push(Math.max(0, Math.min(100, p)));
    }
    let key, payload;
    if (!vals.length) {
      key = 'ind';
      payload = { progress: 0, mode: 'indeterminate' };
    } else {
      const avg = vals.reduce((a, b) => a + b, 0) / vals.length / 100;
      key = 'p' + Math.round(avg * 100);
      payload = { progress: avg, mode: 'normal' };
    }
    if (key === taskbarLastKey) return;
    taskbarLastKey = key;
    sendTaskFeedback(payload);
  }

  function scheduleTaskbar() {
    if (taskbarTimer) return;
    taskbarTimer = setTimeout(() => { taskbarTimer = null; pushTaskbar(); }, 180);
  }

  function fmtElapsed(sec) {
    const lang = window.i18n && window.i18n.lang;
    return window.JobQueue ? window.JobQueue.fmtElapsed(sec, lang) : sec + 's';
  }

  const T = (k, vars) => (window.i18n ? window.i18n.t(k, vars) : k);
  const TIER_KEY = { kill: 'jobs.tierKill', bg: 'jobs.tierBg', long: 'jobs.tierLong' };
  function tierDesc(tier) {
    const key = TIER_KEY[tier];
    return key ? T(key) : '';
  }

  function loadHistory() {
    try {
      const raw = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
      if (!Array.isArray(raw)) return [];
      return raw.filter((x) => x && typeof x.id === 'string' && typeof x.label === 'string')
        .slice(0, HISTORY_MAX);
    } catch (e) { return []; }
  }
  function saveHistory() {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(completed.slice(0, HISTORY_MAX))); } catch (e) {}
  }
  function rememberCompleted(prev, next) {
    const alive = new Set((next || []).map((x) => x.id));
    let changed = false;
    const finished = [];
    for (const it of (prev || [])) {
      if (!it || !it.id || alive.has(it.id)) continue;
      const pct = progressById.get(it.id);
      const wasCancelled = cancelledIds.has(it.id);
      if (wasCancelled) cancelledIds.delete(it.id);
      const entry = {
        id: it.id,
        label: it.label || it.id,
        endedAt: Date.now(),
        elapsedSec: Number(it.elapsedSec) || 0,
        progress: typeof pct === 'number' ? pct : null,
        cancelled: wasCancelled ? true : undefined,
      };
      completed.unshift(entry);
      finished.push(entry);
      progressById.delete(it.id);
      changed = true;
    }
    if (changed) {
      completed = completed.slice(0, HISTORY_MAX);
      saveHistory();
    }
    return finished;
  }

  function summaryOf(items) {
    if (!items.length) return '';
    if (items.length === 1) {
      return items[0].label ? T('jobs.summaryOne', { name: items[0].label }) : T('jobs.summaryOneNoName');
    }
    return T('jobs.summaryN', { n: items.length });
  }

  async function refresh() {
    if (polling) return;
    polling = true;
    let raw;
    try {
      raw = await invoke(Channels.CHANNELS.JOB.LIST);
    } catch (e) {
      polling = false;
      schedule();
      return;
    }
    polling = false;
    const next = (Array.isArray(raw) ? raw : []).map((it) => Object.assign({}, it, {
      progress: progressById.has(it.id) ? progressById.get(it.id) : (typeof it.progress === 'number' ? it.progress : null),
      /* JOB.LIST 只返回 {id, label, startedAt, tier}（见 ipc/exec-process.js 的
       * CH.JOB.LIST），没有 elapsedSec 字段。原来这里直接读 it.elapsedSec，
       * 恒为 undefined → fmtElapsed(undefined) 恒显示「0 秒」，任务中心
       * 的「已运行时间」永远不动，最近完成的持续时间也恒为 0。
       * 从 startedAt 现算：主进程给的是毫秒时间戳。 */
      elapsedSec: it.startedAt > 0 ? Math.max(0, Math.round((Date.now() - it.startedAt) / 1000)) : (Number(it.elapsedSec) || 0),
    }));
    const finished = rememberCompleted(lastItems, next);
    /* 【快速结束的任务会让进度表无限增长】任务可能在两次轮询之间完成/取消，
     * rememberCompleted 只清上一轮列表里出现过的 id；从未进入 lastItems 的
     * 进度 id 若不清掉，长会话里会一直留在 Map 中。这里按最新活动列表回收，
     * 已经完成的历史进度仍保留在 completed（由 rememberCompleted 先取走）。 */
    const liveIds = new Set(next.map((x) => x.id));
    for (const id of [...progressById.keys()]) if (!liveIds.has(id)) progressById.delete(id);
    lastItems = next;
    render();
    scheduleTaskbar();
    if (finished.some((x) => !x.cancelled)) {
      const notify = !window.Prefs || window.Prefs.get('jobDoneNotify') !== false;
      if (notify) sendTaskFeedback({ flash: true });
    }
    schedule();
  }

  function schedule() {
    if (timer) { clearTimeout(timer); timer = null; }
    const ms = lastItems.length ? POLL_BUSY_MS : POLL_IDLE_MS;
    timer = setTimeout(() => {
      /* 窗口隐藏时仍需跟踪进行中的任务：否则任务栏进度不会更新，
       * 完成后的系统提醒也永远不会触发；空闲时保持低耗跳过。 */
      if (document.hidden && !lastItems.length) { schedule(); return; }
      refresh();
    }, ms);
  }

  function progressBar(pct) {
    const track = div('jt-bar');
    const fill = div('jt-bar-fill');
    fill.style.width = Math.max(0, Math.min(100, Number(pct) || 0)) + '%';
    track.appendChild(fill);
    return track;
  }

  function render() {
    if (!wrapEl) return;
    const Q = window.JobQueue;
    const sum = Q ? Q.summarize(lastItems) : { count: lastItems.length, items: lastItems, summary: '' };
    wrapEl.dataset.count = String(sum.count);
    wrapEl.title = sum.count ? summaryOf(sum.items || []) : T('jobs.center');
    wrapEl.classList.toggle('jt-idle', sum.count === 0);
    const labelEl = wrapEl.querySelector('.jt-label');
    if (labelEl) {
      labelEl.textContent = sum.count ? String(sum.count) : '';
      labelEl.style.display = sum.count ? '' : 'none';
    }
    /* 面板所在的顶栏可能随语言切换/整壳重建被摘掉：旧面板已不在文档里，
     * 但 panelEl 仍非空，下一次点图标只会走 closePanel 而什么都不显示。
     * 这里主动丢弃脱离文档的面板，恢复正常开关。 */
    if (panelEl && !panelEl.isConnected) closePanel();
    if (panelEl) fillPanel(sum.items || []);
  }

  function closePanel() {
    if (panelDocHandler) {
      document.removeEventListener('mousedown', panelDocHandler, true);
      panelDocHandler = null;
    }
    if (panelEl) { panelEl.remove(); panelEl = null; }
  }

  function activeRow(it) {
    const pct = typeof it.progress === 'number' ? it.progress : null;
    const row = div('jt-row');
    const head = div('jt-row-head',
      div('jt-row-name', it.label || it.id),
      div('jt-row-pct', pct == null ? '' : Math.round(pct) + '%'));
    row.appendChild(head);
    row.appendChild(div('jt-row-meta', tierDesc(it.tier) + ' · ' + T('jobs.running', { t: fmtElapsed(it.elapsedSec) })));
    if (pct != null) row.appendChild(progressBar(pct));
    row.appendChild(div('jt-row-actions', btn(T('jobs.cancel'), 'btn-sm btn-danger-plain', async () => {
      try {
        const res = await invoke(Channels.CHANNELS.JOB.KILL, it.id);
        if (res && res.ok === false) {
          window.ui.toast(
            res.reason === 'not-owner' ? T('jobs.notOwner') : T('jobs.cancelFailed'),
            'warn', 4500);
        } else if (res && res.ok === true && res.cancelled === true) {
          /* 只有真的取消了才记：任务刚好自然结束时 cancelled 为 false，
           * 不能把它误标成「已取消」。集合设个上限避免长跑进程无限增长。 */
          cancelledIds.add(it.id);
          if (cancelledIds.size > 50) cancelledIds.delete(cancelledIds.values().next().value);
        }
        await refresh();
      } catch (e) {
        window.ui.toast(T('jobs.cancelError', { e: window.api.errText(e) }), 'error', 5000);
      }
    }, 'square')));
    row.dataset.jobId = it.id;
    return row;
  }

  function completedRow(it) {
    const row = div('jt-row jt-row-done');
    row.appendChild(div('jt-row-head',
      div('jt-row-name', it.label || it.id),
      div('jt-row-done-tag' + (it.cancelled ? ' jt-row-cancelled-tag' : ''), it.cancelled ? T('jobs.cancelled') : T('jobs.done'))));
    const when = it.endedAt ? new Date(it.endedAt).toLocaleTimeString() : '';
    row.appendChild(div('jt-row-meta', when + (it.elapsedSec ? ' · ' + fmtElapsed(it.elapsedSec) : '')));
    if (typeof it.progress === 'number') row.appendChild(progressBar(it.progress));
    return row;
  }

  /* 结构签名：id / 名称 / 分级 / 是否有进度条。签名不变时只原地更新文本与
   * 宽度，不再 innerHTML 重建 —— 原实现每 2 秒把整张面板推倒重来，
   * 悬停与焦点丢失，按下和抬起之间按钮被换掉还会点空。 */
  function activeSig(items) {
    return items.map((it) => [it.id, it.label || it.id, it.tier || '', typeof it.progress === 'number' ? 1 : 0].join('\u0001')).join('\u0002');
  }
  function doneSig(list) {
    return list.map((it) => [it.id, it.label || it.id, it.endedAt || 0, it.cancelled ? 1 : 0].join('\u0001')).join('\u0002');
  }

  function updateActiveRow(activeList, it) {
    let row = null;
    for (const el of activeList.querySelectorAll('.jt-row')) {
      if (el.dataset.jobId === String(it.id)) { row = el; break; }
    }
    if (!row) return;
    const pct = typeof it.progress === 'number' ? it.progress : null;
    const pctEl = row.querySelector('.jt-row-pct');
    if (pctEl) pctEl.textContent = pct == null ? '' : Math.round(pct) + '%';
    const metaEl = row.querySelector('.jt-row-meta');
    if (metaEl) metaEl.textContent = tierDesc(it.tier) + ' · ' + T('jobs.running', { t: fmtElapsed(it.elapsedSec) });
    if (pct != null) {
      let bar = row.querySelector('.jt-bar');
      if (!bar) {
        bar = progressBar(pct);
        const actions = row.querySelector('.jt-row-actions');
        row.insertBefore(bar, actions || null);
      }
      const fill = bar.querySelector('.jt-bar-fill');
      if (fill) fill.style.width = Math.max(0, Math.min(100, Number(pct) || 0)) + '%';
    }
  }

  function fillPanel(items) {
    if (!panelEl) return;
    const activeList = panelEl.querySelector('.jt-active-list');
    const doneList = panelEl.querySelector('.jt-done-list');
    if (!activeList || !doneList) return;

    const aSig = activeSig(items);
    if (activeList.dataset.sig !== aSig) {
      activeList.dataset.sig = aSig;
      activeList.innerHTML = '';
      if (!items.length) {
        activeList.appendChild(div('jt-empty', T('jobs.none')));
      } else {
        for (const it of items) activeList.appendChild(activeRow(it));
      }
    } else {
      for (const it of items) updateActiveRow(activeList, it);
    }

    const doneTop = completed.slice(0, 10);
    const dSig = doneSig(doneTop);
    if (doneList.dataset.sig !== dSig) {
      doneList.dataset.sig = dSig;
      doneList.innerHTML = '';
      if (!doneTop.length) {
        doneList.appendChild(div('jt-empty', T('jobs.emptyDone')));
      } else {
        for (const it of doneTop) doneList.appendChild(completedRow(it));
      }
    }

    const clearBtn = panelEl.querySelector('.jt-clear');
    if (clearBtn) clearBtn.disabled = completed.length === 0;
  }

  /* 进度事件高频：同一帧只重画一次，避免每个事件都重建整张面板。 */
  function paintProgressSoon() {
    if (progressPaintTimer) return;
    progressPaintTimer = requestAnimationFrame(() => {
      progressPaintTimer = null;
      if (!panelEl) return;
      for (const [id, pct] of progressById) {
        const row = panelEl.querySelector('[data-job-id="' + String(id).replace(/"/g, '') + '"]');
        if (!row) continue;
        const pctEl = row.querySelector('.jt-row-pct');
        if (pctEl) pctEl.textContent = Math.round(pct) + '%';
        let bar = row.querySelector('.jt-bar');
        if (!bar) {
          bar = progressBar(pct);
          const actions = row.querySelector('.jt-row-actions');
          if (actions) row.insertBefore(bar, actions);
          else row.appendChild(bar);
        } else {
          const fill = bar.querySelector('.jt-bar-fill');
          if (fill) fill.style.width = Math.max(0, Math.min(100, pct)) + '%';
        }
      }
    });
  }

  function openPanel() {
    if (panelEl) { closePanel(); return; }
    if (!wrapEl || !wrapEl.parentElement) return;
    panelEl = div('jt-panel');
    panelEl.appendChild(div('jt-panel-head',
      div('jt-panel-title', T('jobs.center')),
      btn(T('jobs.clearDone'), 'btn-sm btn-text jt-clear', () => {
        completed = [];
        saveHistory();
        fillPanel(lastItems);
      }, 'trash')));
    panelEl.appendChild(div('jt-section-title', T('jobs.active')));
    panelEl.appendChild(div('jt-active-list'));
    panelEl.appendChild(div('jt-section-title', T('jobs.recent')));
    panelEl.appendChild(div('jt-done-list'));
    panelDocHandler = (ev) => {
      if (panelEl && !panelEl.contains(ev.target) && !wrapEl.contains(ev.target)) closePanel();
    };
    setTimeout(() => {
      if (panelDocHandler) document.addEventListener('mousedown', panelDocHandler, true);
    }, 0);
    fillPanel(lastItems);
    if (wrapEl.parentElement) wrapEl.parentElement.appendChild(panelEl);
  }

  /** 在主窗/独立窗顶栏挂上任务中心。重复调用安全。 */
  function mount(host) {
    if (!host) return;
    if (wrapEl && hostEl === host) { refresh(); return; }
    /* 换宿主（切语言整壳重建等）时旧面板还挂在旧壳里：必须先关掉，
     * 否则 panelEl 仍非空，新壳上第一次点图标只会被当成「关面板」。 */
    closePanel();
    if (wrapEl && wrapEl.parentElement) wrapEl.remove();
    hostEl = host;
    wrapEl = h('button', {
      class: 'jt-indicator jt-idle',
      title: T('jobs.center'),
    },
    h('span', { class: 'jt-icon' }, icon('activity')),
    h('span', { class: 'jt-label', style: { display: 'none' } }, '0'));
    wrapEl.addEventListener('click', openPanel);
    host.appendChild(wrapEl);

    const mountAny = /** @type {any} */ (mount);
    if (!mountAny._bound) {
      mountAny._bound = true;
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) refresh();
      });
      window.api.on('job:progress', (d) => {
        const P = window.JobProgress;
        const id = P ? P.idOf(d) : (d && d.id);
        const pct = P ? P.percentOf(d) : null;
        if (!id || pct == null) return;
        progressById.set(id, pct);
        paintProgressSoon();
        scheduleTaskbar();
      });
    }
    refresh();
  }

  window.JobIndicator = { mount, refresh, POLL_IDLE_MS, POLL_BUSY_MS };
})();