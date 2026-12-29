'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["SettingsPanelHistory"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.createHistory = createHistory;
  function createHistory(d) {
      const { win, T, Channels, invoke, h, div, ensureMarkdownLib } = d;
      function errMsg(e) {
          if (e && typeof e === 'object' && 'message' in e)
              return String(e.message || '');
          return String(e);
      }
      function openUpdateHistory(versions, currentVersion) {
          const hint = div('field-hint', T('about.historyHint', { n: versions.length }));
          const list = div('release-history-list');
          for (let i = 0; i < versions.length; i++) {
              const entry = versions[i] || {};
              const isCurrent = !!currentVersion && String(entry.version) === currentVersion;
              const item = h('details', {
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
                  if (loaded || loading)
                      return;
                  if (!content.isConnected)
                      return;
                  loading = true;
                  content.textContent = '';
                  content.appendChild(div('field-hint', T('about.historyLoading')));
                  try {
                      const r = await invoke(Channels.CHANNELS.APP.UPDATE_HISTORY, entry.version);
                      if (!content.isConnected)
                          return; // 弹窗已关，不再改动已丢弃的 DOM
                      content.textContent = '';
                      const md = r && typeof r === 'object' && 'markdown' in r && r.markdown ? String(r.markdown) : '';
                      if (!md)
                          throw new Error(T('about.historyUntitled'));
                      await ensureMarkdownLib();
                      if (!content.isConnected)
                          return;
                      /* 有 marked + DOMPurify 才渲染 HTML，缺一个退回纯文本，绝不把未净化 HTML 塞进 DOM。 */
                      if (!win.marked || !win.DOMPurify) {
                          content.appendChild(h('pre', { class: 'release-history-raw' }, md));
                      }
                      else {
                          const view = div('md-view release-history-md');
                          view.innerHTML = win.DOMPurify.sanitize(win.marked.parse(md));
                          content.appendChild(view);
                      }
                      loaded = true;
                  }
                  catch (e) {
                      if (!content.isConnected)
                          return;
                      content.textContent = '';
                      content.appendChild(div('field-err', T('about.historyLoadFail', {
                          err: errMsg(e),
                      })));
                  }
                  finally {
                      loading = false;
                  }
              };
              const details = item;
              details.addEventListener('toggle', () => { if (details.open)
                  fill(); });
              list.appendChild(item);
              if (details.open)
                  setTimeout(fill, 0);
          }
          const ui = win.ui;
          ui.modal({
              title: T('about.historyTitle'),
              body: (b) => {
                  b.appendChild(hint);
                  b.appendChild(list);
              },
              width: 820,
          });
      }
      return { openUpdateHistory };
  }

  return exports;
});
