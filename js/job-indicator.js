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
    for (const it of (prev || [])) {
      if (!it || !it.id || alive.has(it.id)) continue;
      const pct = progressById.get(it.id);
      completed.unshift({
        id: it.id,
        label: it.label || it.id,
        endedAt: Date.now(),
        elapsedSec: Number(it.elapsedSec) || 0,
        progress: typeof pct === 'number' ? pct : null,
      });
      progressById.delete(it.id);
      changed = true;
    }
    if (changed) {
      completed = completed.slice(0, HISTORY_MAX);
      saveHistory();
    }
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
    rememberCompleted(lastItems, next);
    lastItems = next;
    render();
    schedule();
  }

  function schedule() {
    if (timer) { clearTimeout(timer); timer = null; }
    const ms = lastItems.length ? POLL_BUSY_MS : POLL_IDLE_MS;
    timer = setTimeout(() => {
      if (document.hidden) { schedule(); return; }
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
      div('jt-row-done-tag', T('jobs.done'))));
    const when = it.endedAt ? new Date(it.endedAt).toLocaleTimeString() : '';
    row.appendChild(div('jt-row-meta', when + (it.elapsedSec ? ' · ' + fmtElapsed(it.elapsedSec) : '')));
    if (typeof it.progress === 'number') row.appendChild(progressBar(it.progress));
    return row;
  }

  function fillPanel(items) {
    if (!panelEl) return;
    const activeList = panelEl.querySelector('.jt-active-list');
    const doneList = panelEl.querySelector('.jt-done-list');
    if (!activeList || !doneList) return;
    activeList.innerHTML = '';
    doneList.innerHTML = '';
    if (!items.length) {
      activeList.appendChild(div('jt-empty', T('jobs.none')));
    } else {
      for (const it of items) activeList.appendChild(activeRow(it));
    }
    if (!completed.length) {
      doneList.appendChild(div('jt-empty', T('jobs.emptyDone')));
    } else {
      for (const it of completed.slice(0, 10)) doneList.appendChild(completedRow(it));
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
      });
    }
    refresh();
  }

  window.JobIndicator = { mount, refresh, POLL_IDLE_MS, POLL_BUSY_MS };
})();