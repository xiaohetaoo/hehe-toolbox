'use strict';
/* 托盘菜单快捷项的行为拼装。
 *
 * 主进程只负责把结果交给 Electron 的 Menu；这里不 require electron，
 * 依赖全部由调用方注入。这样做有两个好处：
 *   · main.js 不再继续变长（巨型文件棘轮要求先拆再加功能）；
 *   · 快捷项的行为可以在纯 Node 测试里用替身验证，不必起真实托盘。
 */
function build(deps) {
  const d = deps || {};
  if (!d.TrayActions || !d.TrayActions.all) return [];
  const visible = new Set(d.TrayActions.normalize(d.stored));
  const showMain = typeof d.showMainWindow === 'function' ? d.showMainWindow : function () {};
  const send = typeof d.send === 'function' ? d.send : function () {};
  const fail = typeof d.onError === 'function' ? d.onError : function () {};
  const snipStart = typeof d.snipStart === 'function'
    ? d.snipStart
    : function () { return Promise.reject(new Error('snipStart unavailable')); };
  const pinImage = typeof d.pinClipboardImage === 'function'
    ? d.pinClipboardImage
    : function () { return Promise.reject(new Error('pinClipboardImage unavailable')); };
  const out = [];
  for (const item of d.TrayActions.all()) {
    if (!visible.has(item.id)) continue;
    const label = d.TrayActions.label(item, d.lang);
    if (item.kind === 'snip') {
      out.push({ label, click: () => { snipStart().catch(fail); } });
    } else if (item.kind === 'pin') {
      out.push({ label, click: () => { pinImage().catch(fail); } });
    } else if (item.kind === 'ocr') {
      out.push({ label, click: async () => {
        try {
          const img = d.clipboard.readImage();
          if (img.isEmpty()) { fail(new Error(d.noClipImg)); return; }
          const file = d.snipTmp();
          await d.fsp.writeFile(file, img.toPNG());
          const ready = showMain(); if (ready && ready.then && await ready === false) { try { await d.fsp.rm(file, { force: true }); } catch (e2) {} return; }
          send('snip:ocr', file);
        } catch (e) { fail(e); }
      } });
    } else if (item.kind === 'tool' && item.toolId) {
      out.push({ label, click: () => { const w = () => send('app:open-tool', item.toolId); const r = showMain(); if (r && r.then) r.then(w).catch(fail); else w(); } });
    }
  }
  return out;
}

module.exports = { build };
