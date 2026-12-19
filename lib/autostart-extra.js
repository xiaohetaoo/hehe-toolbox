'use strict';
/* 开机自启页的「其他自启来源 + 开机加速建议」渲染（UMD）。
 * 从 js/tools/sys-tools.js 拆出，避免巨型文件继续变长。 */
(function (root, factory) {
  const API = factory();
  if (typeof module === 'object' && module.exports) module.exports = API;
  else {
    /** @type {any} */
    const g = root;
    g.AutostartExtra = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const CAP = 40;

  function sectionCard(deps, title, total, rows, emptyText) {
    const { div, h, T } = deps;
    const card = div('card', div('card-title', title,
      h('span', { class: 'field-hint' }, total + T(' 个'))));
    if (!rows.length) { card.appendChild(div('empty-tip', emptyText)); return card; }
    for (const r of rows) {
      card.appendChild(div('form-row',
        h('span', { class: 'mono', style: { flex: '1', wordBreak: 'break-all', fontSize: '12px' } }, r.name),
        r.meta ? h('span', { class: 'tag tag-gray' }, r.meta) : null,
        r.hint ? h('span', { class: 'field-hint', style: { fontSize: '11px' } }, r.hint) : null));
    }
    if (total > rows.length) card.appendChild(div('field-hint', T('只显示前 {v0} 个（共 {v1} 个）', { v0: rows.length, v1: total })));
    return card;
  }

  function adviceCard(deps, inv) {
    const { div, h, T } = deps;
    const SA = /** @type {any} */ (rootGlobal()).StartupAdvice;
    if (!SA) return null;
    const adv = SA.analyze(inv, inv.run || []);
    if (!adv || !adv.total) return null;
    const card = div('card');
    card.appendChild(div('card-title', T('开机加速建议（按名称推测）')));
    card.appendChild(div('field-hint',
      T('共 {v0} 个自启项：{v1} 个建议保留，{v2} 个可考虑关闭，{v3} 个需要确认。判断只根据名称与命令行，不确定的项目请先确认用途。', {
        v0: adv.total, v1: adv.keep, v2: adv.optional, v3: adv.review,
      })));
    const levelText = { keep: T('建议保留'), optional: T('可考虑关闭'), review: T('需要确认') };
    const levelClass = { keep: 'tag tag-green', optional: 'tag tag-gray', review: 'tag tag-orange' };
    const levelWhy = {
      keep: T('看起来是安全、驱动、输入法或系统组件，建议保留'),
      optional: T('名称像更新、托盘、同步或反馈助手；关闭前先确认软件是否依赖它自动更新或同步'),
      review: T('名称看不出用途，先确认这是什么软件再决定'),
    };
    for (const it of adv.items.slice(0, 12)) {
      const row = div('form-row');
      row.appendChild(h('span', { style: { fontWeight: 500, flex: '1', minWidth: '160px' } }, it.name));
      row.appendChild(h('span', { class: levelClass[it.level] || 'tag tag-gray' }, levelText[it.level] || T('需要确认')));
      row.appendChild(h('span', { class: 'field-hint', style: { flex: '2', minWidth: '220px' } },
        (levelWhy[it.level] || '') + '，' + (it.canDisable ? T('可在上方「自启项」里禁用（可恢复）') : T('这里只做只读展示，改动需到 Windows 对应界面'))));
      card.appendChild(row);
    }
    if (adv.items.length > 12) card.appendChild(div('field-hint', T('只显示前 12 项（共 {v0} 项）', { v0: adv.items.length })));
    return card;
  }

  function rootGlobal() {
    return typeof globalThis !== 'undefined' ? globalThis : {};
  }

  async function loadExtra(extraBox, force, deps) {
    const { div, h, btn, toast, invoke, Channels, T } = deps;
    extraBox.innerHTML = '';
    extraBox.appendChild(deps.ui.loadingBlock(T('读取启动文件夹 / 计划任务 / 自启服务…')));
    let inv;
    try { inv = await invoke(Channels.CHANNELS.AUTOSTART.INVENTORY, { force: !!force }); }
    catch (e) {
      extraBox.innerHTML = '';
      extraBox.appendChild(div('empty-tip', T('读取失败：') + deps.errText(e)));
      return;
    }
    extraBox.innerHTML = '';
    const adv = adviceCard(deps, inv);
    if (adv) extraBox.appendChild(adv);
    const openPanel = (p) => {
      if (!p) { toast(T('系统没有提供这个入口'), 'warn'); return; }
      invoke(Channels.CHANNELS.FS.OPEN_PATH, p, { allowUnsafe: true }).catch((e) => toast(deps.errText(e), 'error'));
    };
    const head = div('card', div('card-title', T('其他自启来源（只读）')),
      div('field-hint', T('这三类同样会开机自动运行，但改动需要系统工具或管理员权限 —— 本工具只做展示，不代改。')));
    for (const d of (inv.startupDirs || [])) {
      head.appendChild(div('form-row', h('span', { style: { fontWeight: 500 } }, d.label),
        h('span', { class: 'field-hint mono', style: { flex: '1', wordBreak: 'break-all', fontSize: '11px' } }, d.dir),
        d.exists ? btn(T('打开'), 'btn-sm btn-text', () => openPanel(d.dir), 'external') : h('span', { class: 'tag tag-gray' }, T('不存在'))));
    }
    head.appendChild(div('form-row',
      btn(T('打开任务计划'), 'btn-sm btn-secondary', () => openPanel((inv.panels || {}).tasks), 'external'),
      btn(T('打开服务'), 'btn-sm btn-secondary', () => openPanel((inv.panels || {}).services), 'external')));
    extraBox.appendChild(head);
    const dirRows = (inv.startupDirs || []).flatMap((d) => (d.items || []).map((it) => ({ name: it.name, hint: d.label })));
    extraBox.appendChild(sectionCard(deps, T('启动文件夹里的项目'), dirRows.length, dirRows.slice(0, CAP), T('启动文件夹是空的')));
    const tRows = (inv.tasks || []).map((t) => ({ name: t.name, meta: t.state, hint: t.path }));
    extraBox.appendChild(sectionCard(deps, T('计划任务（不含 Microsoft 系统任务）'), tRows.length, tRows.slice(0, CAP), T('没有第三方计划任务')));
    const sRows = (inv.services || []).map((s) => ({ name: s.displayName, meta: s.state, hint: s.name }));
    extraBox.appendChild(sectionCard(deps, T('自动启动的服务'), sRows.length, sRows.slice(0, CAP), T('没有自动启动的服务')));
  }

  return { loadExtra, sectionCard, adviceCard };
});