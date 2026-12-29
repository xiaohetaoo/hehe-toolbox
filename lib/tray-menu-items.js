"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.build = build;
function snipClick(snipStart, fail) {
    return () => { snipStart().catch(fail); };
}
function pinClick(pinImage, fail) {
    return () => { pinImage().catch(fail); };
}
function ocrClick(d, showMain, send, fail) {
    return async () => {
        let file = null;
        let sent = false;
        try {
            const clip = d.clipboard;
            const img = clip.readImage();
            if (img.isEmpty()) {
                fail(new Error(String(d.noClipImg)));
                return;
            }
            file = d.snipTmp();
            await d.fsp.writeFile(file, img.toPNG());
            const rawReady = showMain();
            const ready = rawReady;
            if (ready && typeof ready.then === 'function') {
                if (await rawReady === false)
                    return;
            }
            else if (rawReady === false)
                return;
            send('snip:ocr', file);
            sent = true;
        }
        catch (e) {
            fail(e);
        }
        finally {
            if (file && !sent) {
                try {
                    await d.fsp.rm(file, { force: true });
                }
                catch (e2) { /* 清理失败不覆盖主错误 */ }
            }
        }
    };
}
function toolClick(toolId, showMain, send, fail) {
    return () => {
        const open = () => send('app:open-tool', toolId);
        let r;
        try {
            r = showMain();
        }
        catch (e) {
            fail(e);
            return;
        }
        const thenable = r;
        if (r && typeof thenable.then === 'function') {
            thenable.then((ok) => { if (ok !== false)
                open(); }).catch(fail);
        }
        else if (r !== false) {
            open();
        }
    };
}
function clickFor(item, d, ctx) {
    if (item.kind === 'snip')
        return snipClick(ctx.snipStart, ctx.fail);
    if (item.kind === 'pin')
        return pinClick(ctx.pinImage, ctx.fail);
    if (item.kind === 'ocr')
        return ocrClick(d, ctx.showMain, ctx.send, ctx.fail);
    if (item.kind === 'tool' && item.toolId)
        return toolClick(item.toolId, ctx.showMain, ctx.send, ctx.fail);
    return null;
}
function build(deps) {
    const d = deps || {};
    if (!d.TrayActions || !d.TrayActions.all)
        return [];
    const visible = new Set(d.TrayActions.normalize(d.stored));
    const ctx = {
        showMain: typeof d.showMainWindow === 'function' ? d.showMainWindow : function () { return undefined; },
        send: typeof d.send === 'function' ? d.send : function () { return undefined; },
        fail: typeof d.onError === 'function' ? d.onError : function () { return undefined; },
        snipStart: typeof d.snipStart === 'function' ? d.snipStart : function () { return Promise.reject(new Error('snipStart unavailable')); },
        pinImage: typeof d.pinClipboardImage === 'function' ? d.pinClipboardImage : function () { return Promise.reject(new Error('pinClipboardImage unavailable')); },
    };
    const out = [];
    for (const item of d.TrayActions.all()) {
        if (!visible.has(item.id || ''))
            continue;
        const click = clickFor(item, d, ctx);
        if (click)
            out.push({ label: d.TrayActions.label(item, d.lang), click });
    }
    return out;
}
