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
  const snipStart = typeof d.snipStart === 'function' ? d.snipStart : function () { return Promise.reject(new Error('snipStart unavailable')); };
  const pinImage = typeof d.pinClipboardImage === 'function' ? d.pinClipboardImage : function () { return Promise.reject(new Error('pinClipboardImage unavailable')); };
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
        let file = null, sent = false; try {
          const img = d.clipboard.readImage();
          if (img.isEmpty()) { fail(new Error(d.noClipImg)); return; }
          file = d.snipTmp(); await d.fsp.writeFile(file, img.toPNG());
          const ready = showMain(); if (ready && ready.then ? (await ready === false) : ready === false) return;
          send('snip:ocr', file); sent = true;
        } catch (e) { fail(e); }
        finally {
          /* 已交给渲染层消费的图由 OCR 页面回收；没交出去的必须在这里删，否则重建失败会漏一张全屏 PNG。 */
          if (file && !sent) { try { await d.fsp.rm(file, { force: true }); } catch (e2) {} }
        }
      } });
    } else if (item.kind === 'tool' && item.toolId) {
      out.push({ label, click: () => { const open = () => send('app:open-tool', item.toolId); let r; try { r = showMain(); } catch (e) { fail(e); return; } if (r && r.then) r.then((ok) => { if (ok !== false) open(); }).catch(fail); else if (r !== false) open(); } });
    }
  }
  return out;
}

module.exports = { build };
