'use strict';
/* 托盘菜单的创建与重建。
 *
 * 主进程只持有 tray 句柄；菜单模板、快捷项拼装、错误兜底都放在这里，
 * 避免 main.js 继续变长。Electron 的 Tray/Menu 由调用方注入，模块本身
 * 不 require electron，因此可以在纯 Node 里测模板/快捷项。
 */
const TrayMenuItems = require('./tray-menu-items');

function errorHandler(showMainWindow, send) {
  return function (e) {
    const notify = () => send('tray:err', (e && e.message) || String(e));
    let r;
    try { r = showMainWindow(); } catch (err) { notify(); return; }
    /* 主窗重建中 showMainWindow 会等页面加载完；同步 mock 仍立即通知 */
    if (r && typeof r.then === 'function') {
      r.then((ok) => { if (ok !== false) notify(); }).catch(() => {});
    } else {
      notify();
    }
  };
}

function create(deps) {
  const d = deps || {};
  try {
    const tray = new d.Tray(d.iconPath);
    tray.setToolTip(d.tooltip);
    const quick = TrayMenuItems.build({
      TrayActions: d.TrayActions,
      stored: d.stored,
      lang: d.lang,
      snipStart: d.snipStart,
      pinClipboardImage: d.pinClipboardImage,
      showMainWindow: d.showMainWindow,
      send: d.send,
      clipboard: d.clipboard,
      fsp: d.fsp,
      snipTmp: d.snipTmp,
      noClipImg: d.noClipImg,
      onError: d.onError,
    });
    /** @type {any[]} */
    const template = [
      { label: d.showLabel, click: d.showMainWindow },
      { type: 'separator' },
      ...quick,
    ];
    /* 如果用户把快捷项全关了，就不留连续两条分隔线。 */
    if (quick.length) template.push({ type: 'separator' });
    template.push({ label: d.quitLabel, click: () => { d.quit(); } });
    tray.setContextMenu(d.Menu.buildFromTemplate(template));
    tray.on('double-click', d.showMainWindow);
    return tray;
  } catch (e) {
    console.error('tray failed', e);
    return null;
  }
}

module.exports = { create, errorHandler };
