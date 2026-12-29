(function () {
  'use strict';
  const w = window;
  const Channels = w.Channels;
  const { invoke } = w.api;
  const { h, div, btn, icon } = w.ui;

  const POLL_IDLE_MS = 10000;
  const POLL_BUSY_MS = 2000;
  const HISTORY_KEY = 'hehe-task-history';
  const HISTORY_MAX = 20;

  interface CompletedItem {
    id: string;
    label: string;
    endedAt: number;
    elapsedSec: number;
    progress: number | null;
    cancelled?: true;
  }

  let hostEl: HTMLElement | null = null;
  let wrapEl: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastItems: JobIndicatorItem[] = [];
  let panelEl: HTMLElement | null = null;
  let panelDocHandler: ((ev: MouseEvent) => void) | null = null;
  let polling = false;
  let completed: CompletedItem[] = loadHistory();
  const progressById = new Map<string, number>();
  let progressPaintTimer: number | null = null;
  const cancelledIds = new Set<string>();
  let taskbarTimer: ReturnType<typeof setTimeout> | null = null;
  let taskbarLastKey = '';
  let eventsBound = false;

  function sendTaskFeedback(data: Record<string, unknown>): void {
    const ch = Channels.CHANNELS.APP && Channels.CHANNELS.APP.TASK_FEEDBACK;
    if (!ch) return;
    try { Promise.resolve(invoke(ch, data)).catch(() => {}); } catch (e) { /* 系统不支持时静默降级 */ }
  }

  function pushTaskbar(): void {
    const items = lastItems || [];
    if (!items.length) {
      if (taskbarLastKey !== 'none') { taskbarLastKey = 'none'; sendTaskFeedback({ progress: -1 }); }
      return;
    }
    const vals: number[] = [];
    for (const it of items) {
      const p = progressById.has(it.id) ? progressById.get(it.id) : it.progress;
      if (typeof p === 'number' && Number.isFinite(p)) vals.push(Math.max(0, Math.min(100, p)));
    }
    let key: string;
    let payload: Record<string, unknown>;
    if (!vals.length) {
      key = 'ind';
      payload = { progress: 0, mode: 'indeterminate' };
    } else {
      const avg = vals.reduce((a: number, b: number) => a + b, 0) / vals.length / 100;
      key = 'p' + Math.round(avg * 100);
      payload = { progress: avg, mode: 'normal' };
    }
    if (key === taskbarLastKey) return;
    taskbarLastKey = key;
    sendTaskFeedback(payload);
  }

  function scheduleTaskbar(): void {
    if (taskbarTimer) return;
    taskbarTimer = setTimeout(() => { taskbarTimer = null; pushTaskbar(); }, 180);
  }

  function fmtElapsed(sec: number): string {
    const lang = w.i18n && w.i18n.lang;
    return w.JobQueue ? w.JobQueue.fmtElapsed(sec, lang) : sec + 's';
  }

  const T = (k: string, vars?: Record<string, string | number>): string => (w.i18n ? w.i18n.t(k, vars) : k);
  const TIER_KEY: Record<string, string> = { kill: 'jobs.tierKill', bg: 'jobs.tierBg', long: 'jobs.tierLong' };
  function tierDesc(tier?: string): string {
    const key = TIER_KEY[tier || ''];
    return key ? T(key) : '';
  }

  function isCompletedItem(x: unknown): x is CompletedItem {
    if (!x || typeof x !== 'object') return false;
    const o = x as { id?: unknown; label?: unknown };
    return typeof o.id === 'string' && typeof o.label === 'string';
  }

  function loadHistory(): CompletedItem[] {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
      if (!Array.isArray(raw)) return [];
      return raw.filter(isCompletedItem).slice(0, HISTORY_MAX);
    } catch (e) { return []; }
  }
  function saveHistory(): void {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(completed.slice(0, HISTORY_MAX))); } catch (e) { /* ignore */ }
  }
  function rememberCompleted(prev: JobIndicatorItem[], next: JobIndicatorItem[]): CompletedItem[] {
    const alive = new Set((next || []).map((x: JobIndicatorItem) => x.id));
    let changed = false;
    const finished: CompletedItem[] = [];
    for (const it of (prev || [])) {
      if (!it || !it.id || alive.has(it.id)) continue;
      const pct = progressById.get(it.id);
      const wasCancelled = cancelledIds.has(it.id);
      if (wasCancelled) cancelledIds.delete(it.id);
      const entry: CompletedItem = {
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

  function summaryOf(items: JobIndicatorItem[]): string {
    if (!items.length) return '';
    if (items.length === 1) {
      return items[0].label ? T('jobs.summaryOne', { name: items[0].label }) : T('jobs.summaryOneNoName');
    }
    return T('jobs.summaryN', { n: items.length });
  }

  async function refresh(): Promise<void> {
    if (polling) return;
    polling = true;
    let raw: unknown;
    try {
      raw = await invoke(Channels.CHANNELS.JOB.LIST);
    } catch (e) {
      polling = false;
      schedule();
      return;
    }
    polling = false;
    const next: JobIndicatorItem[] = (Array.isArray(raw) ? raw : []).map((it: unknown) => {
      const o = (it && typeof it === 'object') ? it as Record<string, unknown> : {};
      const id = String(o.id == null ? '' : o.id);
      const progress = progressById.has(id) ? progressById.get(id) : (typeof o.progress === 'number' ? o.progress : null);
      const startedAt = Number(o.startedAt) || 0;
      const elapsedSec = startedAt > 0
        ? Math.max(0, Math.round((Date.now() - startedAt) / 1000))
        : (Number(o.elapsedSec) || 0);
      return Object.assign({} as JobIndicatorItem, o, { id, progress, elapsedSec });
    });
    const finished = rememberCompleted(lastItems, next);
    const liveIds = new Set(next.map((x: JobIndicatorItem) => x.id));
    for (const id of [...progressById.keys()]) if (!liveIds.has(id)) progressById.delete(id);
    lastItems = next;
    render();
    scheduleTaskbar();
    if (finished.some((x: CompletedItem) => !x.cancelled)) {
      const notify = !w.Prefs || w.Prefs.get('jobDoneNotify') !== false;
      if (notify) sendTaskFeedback({ flash: true });
    }
    schedule();
  }

  function schedule(): void {
    if (timer) { clearTimeout(timer); timer = null; }
    const ms = lastItems.length ? POLL_BUSY_MS : POLL_IDLE_MS;
    timer = setTimeout(() => {
      if (document.hidden && !lastItems.length) { schedule(); return; }
      refresh();
    }, ms);
  }

  function progressBar(pct: number | null | undefined): HTMLElement {
    const track = div('jt-bar');
    const fill = div('jt-bar-fill');
    fill.style.width = Math.max(0, Math.min(100, Number(pct) || 0)) + '%';
    track.appendChild(fill);
    return track;
  }

  function render(): void {
    if (!wrapEl) return;
    const Q = w.JobQueue;
    const sum: JobIndicatorSummary = Q ? Q.summarize(lastItems) : { count: lastItems.length, items: lastItems, summary: '' };
    wrapEl.dataset.count = String(sum.count);
    wrapEl.title = sum.count ? summaryOf(sum.items || []) : T('jobs.center');
    wrapEl.classList.toggle('jt-idle', sum.count === 0);
    const labelEl = wrapEl.querySelector<HTMLElement>('.jt-label');
    if (labelEl) {
      labelEl.textContent = sum.count ? String(sum.count) : '';
      labelEl.style.display = sum.count ? '' : 'none';
    }
    if (panelEl && !panelEl.isConnected) closePanel();
    if (panelEl) fillPanel(sum.items || []);
  }

  function closePanel(): void {
    if (panelDocHandler) {
      document.removeEventListener('mousedown', panelDocHandler, true);
      panelDocHandler = null;
    }
    if (panelEl) { panelEl.remove(); panelEl = null; }
  }

  function activeRow(it: JobIndicatorItem): HTMLElement {
    const pct = typeof it.progress === 'number' ? it.progress : null;
    const row = div('jt-row');
    const head = div('jt-row-head',
      div('jt-row-name', it.label || it.id),
      div('jt-row-pct', pct == null ? '' : Math.round(pct) + '%'));
    row.appendChild(head);
    row.appendChild(div('jt-row-meta', tierDesc(it.tier) + ' · ' + T('jobs.running', { t: fmtElapsed(Number(it.elapsedSec) || 0) })));
    if (pct != null) row.appendChild(progressBar(pct));
    row.appendChild(div('jt-row-actions', btn(T('jobs.cancel'), 'btn-sm btn-danger-plain', async () => {
      try {
        const res = await invoke(Channels.CHANNELS.JOB.KILL, it.id) as { ok?: boolean; reason?: string; cancelled?: boolean } | null;
        if (res && res.ok === false) {
          w.ui.toast(res.reason === 'not-owner' ? T('jobs.notOwner') : T('jobs.cancelFailed'), 'warn', 4500);
        } else if (res && res.ok === true && res.cancelled === true) {
          cancelledIds.add(it.id);
          if (cancelledIds.size > 50) {
            const first = cancelledIds.values().next().value;
            if (first !== undefined) cancelledIds.delete(first);
          }
        }
        await refresh();
      } catch (e) {
        w.ui.toast(T('jobs.cancelError', { e: w.api.errText(e) }), 'error', 5000);
      }
    }, 'square')));
    row.dataset.jobId = it.id;
    return row;
  }

  function completedRow(it: CompletedItem): HTMLElement {
    const row = div('jt-row jt-row-done');
    row.appendChild(div('jt-row-head',
      div('jt-row-name', it.label || it.id),
      div('jt-row-done-tag' + (it.cancelled ? ' jt-row-cancelled-tag' : ''), it.cancelled ? T('jobs.cancelled') : T('jobs.done'))));
    const when = it.endedAt ? new Date(it.endedAt).toLocaleTimeString() : '';
    row.appendChild(div('jt-row-meta', when + (it.elapsedSec ? ' · ' + fmtElapsed(it.elapsedSec) : '')));
    if (typeof it.progress === 'number') row.appendChild(progressBar(it.progress));
    return row;
  }

  function activeSig(items: JobIndicatorItem[]): string {
    return items.map((it: JobIndicatorItem) => [it.id, it.label || it.id, it.tier || '', typeof it.progress === 'number' ? 1 : 0].join('\u0001')).join('\u0002');
  }
  function doneSig(list: CompletedItem[]): string {
    return list.map((it: CompletedItem) => [it.id, it.label || it.id, it.endedAt || 0, it.cancelled ? 1 : 0].join('\u0001')).join('\u0002');
  }

  function updateActiveRow(activeList: HTMLElement, it: JobIndicatorItem): void {
    let row: Element | null = null;
    for (const el of activeList.querySelectorAll('.jt-row')) {
      if ((el as HTMLElement).dataset.jobId === String(it.id)) { row = el; break; }
    }
    if (!row) return;
    const pct = typeof it.progress === 'number' ? it.progress : null;
    const pctEl = row.querySelector('.jt-row-pct');
    if (pctEl) pctEl.textContent = pct == null ? '' : Math.round(pct) + '%';
    const metaEl = row.querySelector('.jt-row-meta');
    if (metaEl) metaEl.textContent = tierDesc(it.tier) + ' · ' + T('jobs.running', { t: fmtElapsed(Number(it.elapsedSec) || 0) });
    if (pct != null) {
      let bar = row.querySelector('.jt-bar');
      if (!bar) {
        bar = progressBar(pct);
        const actions = row.querySelector('.jt-row-actions');
        row.insertBefore(bar, actions || null);
      }
      const fill = bar.querySelector('.jt-bar-fill');
      if (fill) (fill as HTMLElement).style.width = Math.max(0, Math.min(100, Number(pct) || 0)) + '%';
    }
  }

  function fillPanel(items: JobIndicatorItem[]): void {
    if (!panelEl) return;
    const activeList = panelEl.querySelector<HTMLElement>('.jt-active-list');
    const doneList = panelEl.querySelector<HTMLElement>('.jt-done-list');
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

    const clearBtn = panelEl.querySelector<HTMLButtonElement>('.jt-clear');
    if (clearBtn) clearBtn.disabled = completed.length === 0;
  }

  function paintProgressSoon(): void {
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
          if (fill) (fill as HTMLElement).style.width = Math.max(0, Math.min(100, pct)) + '%';
        }
      }
    });
  }

  function openPanel(): void {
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
    panelDocHandler = (ev: MouseEvent): void => {
      if (panelEl && !panelEl.contains(ev.target as Node | null) && !wrapEl?.contains(ev.target as Node | null)) closePanel();
    };
    setTimeout(() => {
      if (panelDocHandler) document.addEventListener('mousedown', panelDocHandler, true);
    }, 0);
    fillPanel(lastItems);
    if (wrapEl.parentElement) wrapEl.parentElement.appendChild(panelEl);
  }

  function mount(host: HTMLElement | null): void {
    if (!host) return;
    if (wrapEl && hostEl === host) { refresh(); return; }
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

    if (!eventsBound) {
      eventsBound = true;
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) refresh();
      });
      w.api.on?.('job:progress', (d: unknown) => {
        const P = w.JobProgress;
        const id = P ? P.idOf(d) : (d && typeof d === 'object' ? (d as { id?: string }).id : undefined);
        const pct = P ? P.percentOf(d) : null;
        if (!id || pct == null) return;
        progressById.set(id, pct);
        paintProgressSoon();
        scheduleTaskbar();
      });
    }
    refresh();
  }

  w.JobIndicator = { mount, refresh, POLL_IDLE_MS, POLL_BUSY_MS };
})();