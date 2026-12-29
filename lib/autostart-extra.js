'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["AutostartExtra"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.sectionCard = sectionCard;
  exports.adviceCard = adviceCard;
  exports.loadExtra = loadExtra;
  const CAP = 40;
  function rootGlobal() {
      return (typeof globalThis !== 'undefined' ? globalThis : {});
  }
  function sourceLabel(T, src) {
      if (src === 'run')
          return T('注册表自启');
      if (src === 'task')
          return T('计划任务');
      if (src === 'service')
          return T('自启服务');
      if (src === '启动文件夹')
          return T('启动文件夹');
      if (src === '当前用户启动文件夹')
          return T('当前用户启动文件夹');
      if (src === '所有用户启动文件夹')
          return T('所有用户启动文件夹');
      return String(src || '');
  }
  function sectionCard(deps, title, total, rows, emptyText) {
      const { div, h, T } = deps;
      const card = div('card');
      card.appendChild(div('card-title', title, h('span', { class: 'card-title-meta' }, total + T(' 个'))));
      if (!rows.length) {
          card.appendChild(div('empty-tip', emptyText));
          return card;
      }
      const list = div('info-list');
      for (const r of rows) {
          list.appendChild(div('info-row', div('info-row-main', h('div', { class: 'info-row-title' }, r.name), r.hint ? h('div', { class: 'info-row-sub' }, r.hint) : null), r.meta ? h('span', { class: 'tag tag-gray' }, r.meta) : null));
      }
      card.appendChild(list);
      if (total > rows.length)
          card.appendChild(div('field-hint info-list-more', T('只显示前 {v0} 个（共 {v1} 个）', { v0: rows.length, v1: total })));
      return card;
  }
  function adviceCard(deps, inv) {
      const { div, h, T } = deps;
      const SA = rootGlobal().StartupAdvice;
      if (!SA)
          return null;
      const invObj = (inv || {});
      const adv = SA.analyze(inv, invObj.run || []);
      if (!adv || !adv.total)
          return null;
      const card = div('card');
      card.appendChild(div('card-title', T('开机加速建议（按名称推测）'), h('span', { class: 'card-title-meta' }, adv.total + T(' 项'))));
      const levelText = { keep: T('建议保留'), optional: T('可考虑关闭'), review: T('需要确认') };
      const levelClass = { keep: 'tag tag-green', optional: 'tag tag-gray', review: 'tag tag-orange' };
      const levelWhy = {
          keep: T('看起来是安全、驱动、输入法或系统组件，建议保留'),
          optional: T('名称像更新、托盘、同步或反馈助手；关闭前先确认软件是否依赖它自动更新或同步'),
          review: T('名称看不出用途，先确认这是什么软件再决定'),
      };
      card.appendChild(div('advice-summary', div('advice-stat advice-stat--keep', h('strong', null, String(adv.keep)), h('span', null, levelText.keep)), div('advice-stat advice-stat--optional', h('strong', null, String(adv.optional)), h('span', null, levelText.optional)), div('advice-stat advice-stat--review', h('strong', null, String(adv.review)), h('span', null, levelText.review))));
      const legend = div('advice-legend');
      for (const lv of ['keep', 'optional', 'review']) {
          legend.appendChild(div('advice-legend-row', h('span', { class: levelClass[lv] }, levelText[lv]), h('span', { class: 'field-hint' }, levelWhy[lv])));
      }
      card.appendChild(legend);
      const shown = adv.items.slice(0, 12);
      const list = div('info-list');
      for (const it of shown) {
          list.appendChild(div('info-row', div('info-row-main', h('div', { class: 'info-row-title' }, it.name), h('div', { class: 'info-row-sub' }, sourceLabel(T, it.source))), h('span', { class: levelClass[it.level] || 'tag tag-gray' }, levelText[it.level] || levelText.review)));
      }
      card.appendChild(list);
      if (adv.items.length > 12)
          card.appendChild(div('field-hint info-list-more', T('只显示前 12 项（共 {v0} 项）', { v0: adv.items.length })));
      if (shown.some((it) => !it.canDisable)) {
          card.appendChild(div('field-hint advice-foot', T('注册表自启项可在上方「自启项」里直接禁用（可恢复）；启动文件夹、计划任务和服务这里只读，需到 Windows 对应界面修改。')));
      }
      return card;
  }
  async function loadExtra(extraBox, force, deps) {
      const { div, h, btn, toast, invoke, Channels, T } = deps;
      extraBox.innerHTML = '';
      extraBox.appendChild(div('card', deps.ui.loadingBlock(T('读取启动文件夹 / 计划任务 / 自启服务…'))));
      let inv;
      try {
          inv = await invoke(Channels.CHANNELS.AUTOSTART.INVENTORY, { force: !!force });
      }
      catch (e) {
          extraBox.innerHTML = '';
          extraBox.appendChild(div('card', div('empty-tip', T('读取失败：') + deps.errText(e))));
          return;
      }
      extraBox.innerHTML = '';
      const adv = adviceCard(deps, inv);
      if (adv)
          extraBox.appendChild(adv);
      const openPanel = (p) => {
          if (!p) {
              toast(T('系统没有提供这个入口'), 'warn');
              return;
          }
          invoke(Channels.CHANNELS.FS.OPEN_PATH, p, { allowUnsafe: true }).catch((e) => toast(deps.errText(e), 'error'));
      };
      const head = div('card');
      head.appendChild(div('card-title', T('其他自启来源（只读）')));
      head.appendChild(div('field-hint', T('这三类同样会开机自动运行，但改动需要系统工具或管理员权限 —— 本工具只做展示，不代改。')));
      const dirs = inv.startupDirs || [];
      if (dirs.length) {
          const list = div('info-list');
          for (const d of dirs) {
              list.appendChild(div('info-row', div('info-row-main', h('div', { class: 'info-row-title' }, d.label), h('div', { class: 'info-row-sub mono' }, d.dir)), div('info-row-actions', d.exists ? btn(T('打开'), 'btn-sm btn-text', () => openPanel(d.dir), 'external') : h('span', { class: 'tag tag-gray' }, T('不存在')))));
          }
          head.appendChild(list);
      }
      head.appendChild(div('form-row autostart-actions', btn(T('打开任务计划'), 'btn-sm btn-secondary', () => openPanel((inv.panels || {}).tasks), 'external'), btn(T('打开服务'), 'btn-sm btn-secondary', () => openPanel((inv.panels || {}).services), 'external')));
      extraBox.appendChild(head);
      const dirRows = dirs.flatMap((d) => (d.items || []).map((it) => ({ name: it.name, hint: d.label })));
      extraBox.appendChild(sectionCard(deps, T('启动文件夹里的项目'), dirRows.length, dirRows.slice(0, CAP), T('启动文件夹是空的')));
      const tRows = (inv.tasks || []).map((t) => ({ name: t.name, meta: t.state, hint: t.path }));
      extraBox.appendChild(sectionCard(deps, T('计划任务（不含 Microsoft 系统任务）'), tRows.length, tRows.slice(0, CAP), T('没有第三方计划任务')));
      const sRows = (inv.services || []).map((s) => ({ name: s.displayName, meta: s.state, hint: s.name }));
      extraBox.appendChild(sectionCard(deps, T('自动启动的服务'), sRows.length, sRows.slice(0, CAP), T('没有自动启动的服务')));
  }

  return exports;
});
