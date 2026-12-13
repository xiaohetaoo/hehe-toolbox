/* 本文件由独立 HTML 页面加载，包进 IIFE 避免与其他辅助窗口的同名顶层变量在 tsc 全局作用域里冲突。 */
(function () {
    const params = new URLSearchParams(location.search);
    const winId = params.get('id');
    const src = params.get('src');
    const img = document.getElementById('pic');
    const hint = document.getElementById('hint');
    function applyHintLang() {
      hint.textContent = document.documentElement.lang === 'en'
        ? 'Drag to move · Scroll to zoom · Double-click / Esc to close'
        : '拖动移动 · 滚轮缩放 · 双击 / Esc 关闭';
    }
    applyHintLang();
    /* 贴图窗可能一直开着；主窗切语言后只改 <html lang> 不够，提示文字也要跟着换。 */
    window.addEventListener('hehe-lang', applyHintLang);
    /* 缺 src 时不要直接 replace（会抛 TypeError，把拖动/缩放脚本一起中断）。
     * 冒烟测试和误开页面走这条分支，显示一句提示即可。 */
    if (src) {
      img.src = 'file:///' + encodeURI(src.replace(/\\/g, '/')).replace(/#/g, '%23').replace(/\?/g, '%3F');
    } else {
      hint.textContent = document.documentElement.lang === 'en' ? 'No image to display' : '没有可显示的图片';
      hint.classList.add('show');
    }
    img.onload = () => { hint.classList.add('show'); setTimeout(() => hint.classList.remove('show'), 2600); };

    // 手动拖动（与标尺一致：app-region 会吞事件，改走 IPC）
    let dragging = false, grabDX = 0, grabDY = 0, pending = null, raf = 0;
    function push() {
      if (raf || !pending || !window.hehe) return;
      raf = requestAnimationFrame(() => { raf = 0; if (pending && window.hehe) hehe.invoke(window.Channels.CHANNELS.WIN.PIN_MOVE, winId, pending[0], pending[1]).catch(() => {}); });
    }
    window.addEventListener('mousedown', (e) => { dragging = true; grabDX = e.screenX - window.screenX; grabDY = e.screenY - window.screenY; });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      pending = [e.screenX - grabDX, e.screenY - grabDY];
      push();
    });
    window.addEventListener('mouseup', () => { dragging = false; pending = null; });
    document.addEventListener('mouseout', (e) => { if (!e.relatedTarget) { dragging = false; pending = null; } });
    window.addEventListener('blur', () => { dragging = false; pending = null; });

    // 滚轮缩放：改窗口尺寸，图片自适应
    let pendingResize = null, resizeRaf = 0;
    function pushResize(w, h) {
      pendingResize = [w, h];
      if (resizeRaf || !window.hehe) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        if (pendingResize && window.hehe) {
          hehe.invoke(window.Channels.CHANNELS.WIN.PIN_RESIZE, winId, pendingResize[0], pendingResize[1]).catch(() => {});
        }
      });
    }
    window.addEventListener('wheel', (e) => {
      e.preventDefault();
      const dir = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      /* 滚轮可以连发几十次；不封顶会请求出几万像素的窗口，
       * 透明贴图窗会一直占着 GPU 表面。以当前屏幕可用区的 2 倍为上限，
       * 两个方向用同一个缩放系数，避免宽高比被单独夹变形。 */
      const maxW = Math.max(80, Math.round((window.screen.availWidth || 1920) * 2));
      const maxH = Math.max(60, Math.round((window.screen.availHeight || 1080) * 2));
      const scale = Math.min(dir, maxW / window.innerWidth, maxH / window.innerHeight);
      const w = Math.max(80, Math.round(window.innerWidth * scale));
      const h = Math.max(60, Math.round(window.innerHeight * scale));
      pushResize(w, h);
    }, { passive: false });

    function closePin() { try { if (window.hehe) hehe.invoke(window.Channels.CHANNELS.WIN.PIN_CLOSE, winId).catch(() => {}); } catch (e) {} try { window.close(); } catch (e) {} }
    window.addEventListener('dblclick', closePin);
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePin(); });
  

})();
