/* 贴图窗渲染逻辑：提示语言、拖动移动与滚轮缩放。 */
(function () {
  interface PinBridge {
    invoke(channel: string, ...args: unknown[]): Promise<unknown>;
    isDev?: boolean;
  }
  type Pair = [number, number];
  type Edge = 'start' | 'end';
  const params = new URLSearchParams(location.search);
  const winId = params.get('id');
  const src = params.get('src');
  const img = document.getElementById('pic') as HTMLImageElement;
  const hint = document.getElementById('hint') as HTMLElement;
  const hehe = (window as unknown as { hehe?: PinBridge }).hehe;
  function applyHintLang(): void {
    hint.textContent = document.documentElement.lang === 'en'
      ? 'Drag to move · Scroll to zoom · Double-click / Esc to close'
      : '拖动移动 · 滚轮缩放 · 双击 / Esc 关闭';
  }
  applyHintLang();
  window.addEventListener('hehe-lang', applyHintLang);
  if (src) {
    img.src = 'file:///' + encodeURI(src.replace(/\\/g, '/')).replace(/#/g, '%23').replace(/\?/g, '%3F');
  } else {
    hint.textContent = document.documentElement.lang === 'en' ? 'No image to display' : '没有可显示的图片';
    hint.classList.add('show');
  }
  img.onload = () => { hint.classList.add('show'); setTimeout(() => hint.classList.remove('show'), 2600); };

  let dragging = false, grabDX = 0, grabDY = 0, pending: Pair | null = null, raf = 0;
  function push(): void {
    if (raf || !pending || !hehe) return;
    raf = requestAnimationFrame(() => { raf = 0; if (pending && hehe) hehe.invoke(window.Channels.CHANNELS.WIN.PIN_MOVE, winId, pending[0], pending[1]).catch(() => {}); });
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

  let pendingResize: Pair | null = null, resizeRaf = 0;
  function pushResize(w: number, h: number): void {
    pendingResize = [w, h];
    if (resizeRaf || !hehe) return;
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0;
      if (pendingResize && hehe) {
        hehe.invoke(window.Channels.CHANNELS.WIN.PIN_RESIZE, winId, pendingResize[0], pendingResize[1]).catch(() => {});
      }
    });
  }
  window.addEventListener('wheel', (e) => {
    e.preventDefault();
    const dir = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const maxW = Math.max(80, Math.round((window.screen.availWidth || 1920) * 2));
    const maxH = Math.max(60, Math.round((window.screen.availHeight || 1080) * 2));
    const scale = Math.min(dir, maxW / window.innerWidth, maxH / window.innerHeight);
    const w = Math.max(80, Math.round(window.innerWidth * scale));
    const h = Math.max(60, Math.round(window.innerHeight * scale));
    pushResize(w, h);
  }, { passive: false });

  function closePin(): void { try { if (hehe) hehe.invoke(window.Channels.CHANNELS.WIN.PIN_CLOSE, winId).catch(() => {}); } catch (e) {} try { window.close(); } catch (e) {} }
  window.addEventListener('dblclick', closePin);
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePin(); });
})();