"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.errorHandler = errorHandler;
exports.create = create;
/* 托盘菜单创建与重建（TypeScript 源）。 */
const TrayMenuItems = require('./tray-menu-items');
function errorHandler(showMainWindow, send) {
    return function (e) {
        const notify = () => send('tray:err', (e && e.message) || String(e));
        let r;
        try {
            r = showMainWindow();
        }
        catch (err) {
            notify();
            return;
        }
        const thenable = r;
        if (r && typeof thenable.then === 'function') {
            thenable.then((ok) => { if (ok !== false)
                notify(); }).catch(() => { });
        }
        else {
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
            TrayActions: d.TrayActions, stored: d.stored, lang: d.lang, snipStart: d.snipStart, pinClipboardImage: d.pinClipboardImage,
            showMainWindow: d.showMainWindow, send: d.send, clipboard: d.clipboard, fsp: d.fsp, snipTmp: d.snipTmp, noClipImg: d.noClipImg, onError: d.onError,
        });
        const template = [
            { label: d.showLabel, click: d.showMainWindow },
            { type: 'separator' },
            ...quick,
        ];
        if (quick.length)
            template.push({ type: 'separator' });
        template.push({ label: d.quitLabel, click: () => { d.quit(); } });
        tray.setContextMenu(d.Menu.buildFromTemplate(template));
        tray.on('double-click', d.showMainWindow);
        return tray;
    }
    catch (e) {
        console.error('tray failed', e);
        return null;
    }
}
