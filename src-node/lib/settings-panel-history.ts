/* 设置页「关于」分区的更新历史弹窗（TypeScript 源）。
 * 从 lib/settings-panel.js 拆出：历史列表渲染、Markdown 懒加载与失败兜底独立维护。 */
import type { SettingsCtx, SettingsWindow, InvokeFn, HFn, DivFn } from './settings-types';

interface HistoryDeps {
  win: SettingsWindow;
  T: SettingsCtx['T'];
  Channels: SettingsCtx['Channels'];
  invoke: InvokeFn;
  h: HFn;
  div: DivFn;
  ensureMarkdownLib: () => Promise<void>;
}

function createHistory(d: HistoryDeps): { openUpdateHistory: (versions: Array<Record<string, unknown>>, currentVersion?: string) => void } {
  const { win, T, Channels, invoke, h, div, ensureMarkdownLib } = d;

  function errMsg(e: unknown): string {
    if (e && typeof e === 'object' && 'message' in e) return String((e as { message?: unknown }).message || '');
    return String(e);
  }

  function openUpdateHistory(versions: Array<Record<string, unknown>>, currentVersion?: string): void {
    const hint = div('field-hint', T('about.historyHint', { n: versions.length }));
    const list = div('release-history-list');

    for (let i = 0; i < versions.length; i++) {
      const entry = versions[i] || {};
      const isCurrent = !!currentVersion && String(entry.version) === currentVersion;
      const item = h<HTMLDetailsElement>('details', {
        class: 'release-history-item' + (isCurrent ? ' is-current' : ''),
        open: i === 0,
      });
      const summary = h('summary', { class: 'release-history-summary' });
      summary.appendChild(h('span', { class: 'release-history-version' }, 'v' + String(entry.version)));
      summary.appendChild(h('span', {
        class: 'release-history-name',
        title: String(entry.title || entry.summary || ''),
      }, String(entry.title || entry.summary || T('about.historyUntitled'))));
      if (isCurrent) {
        summary.appendChild(h('span', { class: 'release-history-badge' }, T('about.historyCurrent')));
      }
      item.appendChild(summary);

      const content = div('release-history-content');
      item.appendChild(content);
      let loaded = false;
      let loading = false;
      const fill = async () => {
        if (loaded || loading) return;
        if (!content.isConnected) return;
        loading = true;
        content.textContent = '';
        content.appendChild(div('field-hint', T('about.historyLoading')));
        try {
          const r = await invoke(Channels.CHANNELS.APP.UPDATE_HISTORY, entry.version);
          if (!content.isConnected) return; // 弹窗已关，不再改动已丢弃的 DOM
          content.textContent = '';
          const md = r && typeof r === 'object' && 'markdown' in r && r.markdown ? String((r as { markdown?: unknown }).markdown) : '';
          if (!md) throw new Error(T('about.historyUntitled'));
          await ensureMarkdownLib(); if (!content.isConnected) return;
          /* 有 marked + DOMPurify 才渲染 HTML，缺一个退回纯文本，绝不把未净化 HTML 塞进 DOM。 */
          if (!win.marked || !win.DOMPurify) {
            content.appendChild(h('pre', { class: 'release-history-raw' }, md));
          } else {
            const view = div('md-view release-history-md');
            view.innerHTML = win.DOMPurify.sanitize(win.marked.parse(md));
            content.appendChild(view);
          }
          loaded = true;
        } catch (e) {
          if (!content.isConnected) return;
          content.textContent = '';
          content.appendChild(div('field-err', T('about.historyLoadFail', {
            err: errMsg(e),
          })));
        } finally {
          loading = false;
        }
      };
      const details = item as unknown as HTMLDetailsElement;
      details.addEventListener('toggle', () => { if (details.open) fill(); });
      list.appendChild(item);
      if (details.open) setTimeout(fill, 0);
    }

    const ui = win.ui as { modal: (o: { title: string; body: (b: HTMLElement) => void; width?: number }) => void };
    ui.modal({
      title: T('about.historyTitle'),
      body: (b: HTMLElement) => {
        b.appendChild(hint);
        b.appendChild(list);
      },
      width: 820,
    });
  }

  return { openUpdateHistory };
}

export { createHistory };
export type { HistoryDeps };
