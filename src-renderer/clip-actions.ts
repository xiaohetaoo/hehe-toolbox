/* 剪贴板动作面板（Ctrl+Shift+V）（TypeScript 源）。 */
(function () {
  'use strict';
  interface ClipLike { text?: string; isImage?: boolean; dataUrl?: string }
  interface ClipAnalysis {
    kind: string; label?: string; detail?: string; actions: string[];
    raw: { url?: string; path?: string; algo?: string; [key: string]: unknown };
  }
  interface ClipActionDef { id: string; label: string; icon?: string; tool?: string }
  interface ClipAnalyzeExt {
    ACTIONS: Record<string, ClipActionDef>;
    analyze: (clip: ClipLike) => ClipAnalysis;
  }
  interface ClipUiExt extends UiFactory {
    kvGrid: (rows: Array<[unknown, unknown]>) => HTMLElement;
    modal: (opts: { title: string; width?: number; body: HTMLElement; foot?: HTMLElement[]; onClose?: () => void }) => UiModal;
    toClipboard?: unknown;
  }
  interface ClipApi {
    invoke: (ch: string, ...args: unknown[]) => Promise<unknown>;
    errText: (e: unknown) => string;
  }
  interface ClipWindow {
    i18n?: I18nLike;
    api: ClipApi;
    ui: ClipUiExt;
    Channels?: { CHANNELS?: Record<string, Record<string, string>> };
    ClipAnalyze?: ClipAnalyzeExt;
    PathText: { dirname: (p: string) => string; basename?: (p: string) => string };
    App: { openTool: (id: string) => void };
    ClipActions?: unknown;
  }
  const w = Object(window) as unknown as ClipWindow;
  function tr(key: string, vars: Record<string, unknown> | null, fallback: string): string {
    try {
      const i = w.i18n;
      if (i && typeof i.t === 'function') {
        const v = i.t(key, (vars || undefined) as Record<string, string | number> | undefined);
        if (v && v !== key) return v;
      }
    } catch (e) {}
    return fallback;
  }
  function actLabel(act: ClipActionDef): string {
    return tr('clipAct.act.' + act.id, null, act.label);
  }

  let modalEl: UiModal | null = null;

  async function readClipboard(): Promise<{ text: string; isImage: boolean; imageSize?: { w: number; h: number } | null; dataUrl?: string } | null> {
    const api = w.api;
    const Ch = w.Channels && w.Channels.CHANNELS;
    if (!api || !Ch || !Ch.CLIP) return null;
    try {
      const text = await api.invoke(Ch.CLIP.READ_TEXT);
      if (text && String(text).trim()) return { text: String(text), isImage: false };
    } catch (e) { /* 继续试图片 */ }
    try {
      const img = await api.invoke(Ch.CLIP.READ_IMAGE);
      if (img && typeof img === 'string') {
        const size = await new Promise<{ w: number; h: number } | null>((resolve) => {
          try {
            const im = new Image();
            im.onload = () => resolve({ w: im.naturalWidth, h: im.naturalHeight });
            im.onerror = () => resolve(null);
            im.src = img;
          } catch (e) { resolve(null); }
        });
        return { text: '', isImage: true, imageSize: size, dataUrl: img };
      }
    } catch (e) { /* 空剪贴板 */ }
    return null;
  }

  async function panelOpenUrl(analysis: ClipAnalysis): Promise<void> {
    const Ch = w.Channels!.CHANNELS!;
    await w.api.invoke(Ch.SHELL.OPEN_URL, analysis.raw.url);
    close();
  }
  async function panelRevealPath(analysis: ClipAnalysis): Promise<void> {
    const Ch = w.Channels!.CHANNELS!;
    await w.api.invoke(Ch.FS.SHOW_ITEM, analysis.raw.path);
    close();
  }
  async function panelPathProps(analysis: ClipAnalysis): Promise<void> {
    await showPathProps(analysis.raw.path as string, modalEl);
  }
  async function panelCopyPath(actionId: string, analysis: ClipAnalysis): Promise<void> {
    const p = String(analysis.raw.path || '');
    let out = p;
    if (actionId === 'pathUnix') {
      out = p.replace(/\\/g, '/');
    } else if (actionId === 'pathName') {
      out = window.PathText.basename!(p);
    } else {
      out = window.PathText.dirname(p) || p;
    }
    const api = w.api;
    const Ch = w.Channels!.CHANNELS!;
    await api.invoke(Ch.CLIP.WRITE_TEXT, out);
    const shown = out.length > 40 ? out.slice(0, 40) + '…' : out;
    w.ui.toast(tr('clipAct.copied', { out: shown }, '已复制：' + shown), 'success');
    close();
  }
  function panelImageData(panelClip: ClipLike, analysis: ClipAnalysis): string {
    return panelClip.dataUrl || (analysis.kind === 'base64image' ? normalizeDataUrl(panelClip.text || '') : '');
  }
  async function panelImagePin(panelClip: ClipLike, analysis: ClipAnalysis): Promise<void> {
    const api = w.api;
    const Ch = w.Channels!.CHANNELS!;
    const du = panelImageData(panelClip, analysis);
    if (du && /^data:image\//i.test(du)) await api.invoke(Ch.SNIP.FINISH, { action: 'pin', dataUrl: du });
    else await api.invoke(Ch.SNIP.PIN_CLIPBOARD);
    close();
  }
  async function panelImageSave(panelClip: ClipLike, analysis: ClipAnalysis): Promise<void> {
    const api = w.api;
    const Ch = w.Channels!.CHANNELS!;
    const out = await api.invoke(Ch.DIALOG.SAVE, { title: tr('clipAct.saveTitle', null, '保存剪贴板图片'), defaultPath: 'clipboard.png' }) as string | null;
    if (!out) return;
    const du = panelImageData(panelClip, analysis);
    if (!du) { w.ui.toast(tr('clipAct.noImage', null, '没有可保存的图片'), 'error'); return; }
    const b64 = String(du).split(',')[1] || '';
    await api.invoke(Ch.FS.WRITE_FILE_B64, out, b64);
    w.ui.toast(tr('clipAct.saved', { out }, '已保存：' + out), 'success');
    close();
  }
  async function panelHashHint(analysis: ClipAnalysis): Promise<void> {
    const algo = (analysis.raw && analysis.raw.algo) || '';
    w.ui.toast(tr('clipAct.hashHint', { algo }, '剪贴板里是 ' + algo + ' 值。用它比对文件请打开「哈希校验」工具'), 'info', 4000);
    close();
  }
  async function runPanelAction(actionId: string, panelClip: ClipLike, analysis: ClipAnalysis): Promise<void> {
    const handlers: Record<string, () => Promise<void>> = {
      urlOpen: () => panelOpenUrl(analysis),
      pathReveal: () => panelRevealPath(analysis),
      pathProps: () => panelPathProps(analysis),
      pathUnix: () => panelCopyPath('pathUnix', analysis),
      pathName: () => panelCopyPath('pathName', analysis),
      pathDir: () => panelCopyPath('pathDir', analysis),
      imgPin: () => panelImagePin(panelClip, analysis),
      imgSave: () => panelImageSave(panelClip, analysis),
      hashNone: () => panelHashHint(analysis),
    };
    const handler = handlers[actionId];
    if (!handler) return;
    try {
      await handler();
    } catch (e) {
      w.ui.toast(tr('clipAct.opFail', { e: w.api.errText(e) }, '操作失败：' + w.api.errText(e)), 'error');
    }
  }
  function queueClipForTool(act: ClipActionDef, toolClip: ClipLike, analysis: ClipAnalysis): void {
    window.__pendingClip = {
      toolId: act.tool,
      kind: analysis.kind,
      text: toolClip.isImage ? '' : String(toolClip.text || ''),
      dataUrl: panelImageData(toolClip, analysis),
      raw: analysis.raw || null,
      at: Date.now(),
    };
    close();
    try { w.App.openTool(act.tool!); } catch (e) {
      window.__pendingClip = null;
    }
  }

  async function runAction(actionId: string, clip: ClipLike, analysis: ClipAnalysis): Promise<void> {
    const A = w.ClipAnalyze && w.ClipAnalyze.ACTIONS;
    const act = A && A[actionId];
    if (!act) return;
    if (!act.tool) {
      await runPanelAction(actionId, clip, analysis);
      return;
    }
    queueClipForTool(act, clip, analysis);
  }

  function normalizeDataUrl(text: unknown): string {
    const t = String(text || '').trim();
    if (/^data:image\//i.test(t)) return t;
    if (!t) return '';
    try {
      const bin = atob(t.replace(/\s/g, ''));
      const b0 = bin.charCodeAt(0), b1 = bin.charCodeAt(1), b2 = bin.charCodeAt(2);
      if (b0 === 0xff && b1 === 0xd8 && b2 === 0xff) return 'data:image/jpeg;base64,' + t;
      if (bin.slice(0, 4) === 'GIF8') return 'data:image/gif;base64,' + t;
      if (bin.slice(0, 4) === 'RIFF') return 'data:image/webp;base64,' + t;
    } catch (e) { /* 忽略 */ }
    return 'data:image/png;base64,' + t;
  }

  async function showPathProps(p: string, ownerModal?: UiModal | null): Promise<void> {
    const api = w.api;
    const Ch = w.Channels && w.Channels.CHANNELS;
    const ui = w.ui;
    const myOwner = ownerModal === undefined ? modalEl : ownerModal;
    let st: { isDir?: boolean; size?: number; mtime?: number } | null = null;
    try { st = await api.invoke(Ch!.FS.STAT, p) as { isDir?: boolean; size?: number; mtime?: number } | null; } catch (e) { st = null; }
    if (modalEl !== myOwner) return;
    const rows: Array<[string, unknown]> = [];
    rows.push([tr('clipAct.propPath', null, '路径'), p]);
    if (st) {
      rows.push([tr('clipAct.propType', null, '类型'), st.isDir ? tr('clipAct.propDir', null, '文件夹') : tr('clipAct.propFile', null, '文件')]);
      if (!st.isDir && st.size != null) rows.push([tr('clipAct.propSize', null, '大小'), ui.fmtBytes(st.size)]);
      if (st.mtime) rows.push([tr('clipAct.propMtime', null, '修改时间'), (ui.fmtDate ? ui.fmtDate(st.mtime) : String(st.mtime))]);
    } else {
      rows.push([tr('clipAct.propNote', null, '说明'), tr('clipAct.propMissing', null, '路径不存在或无法访问')]);
    }
    const body = document.createElement('div');
    body.appendChild(ui.kvGrid(rows));
    if (modalEl) { modalEl.close(); modalEl = null; }
    const m = ui.modal({
      title: tr('clipAct.propsTitle', null, '路径属性'),
      width: 520,
      body,
      onClose: () => { modalEl = null; },
      foot: [ui.btn(tr('clipAct.reveal', null, '在资源管理器打开'), 'btn-secondary', async () => {
        try { await api.invoke(Ch!.FS.SHOW_ITEM, p); } catch (e) {}
      }, 'folder'), ui.btn(tr('dialog.close', null, '关闭'), 'btn-primary', () => { if (modalEl) modalEl.close(); })],
    });
    modalEl = m;
  }

  let opening = false;

  function close(): void {
    if (modalEl) { try { modalEl.close(); } catch (e) {} modalEl = null; }
  }

  function appendTextPreview(ui: ClipUiExt, body: HTMLElement, clip: ClipLike | null | undefined): void {
    const pre = ui.div('clip-act-preview mono');
    const clipText = clip && clip.text ? clip.text : '';
    pre.textContent = clipText.slice(0, 600) + (clipText.length > 600 ? '…' : '');
    body.appendChild(pre);
    if (clipText.length > 600) {
      body.appendChild(ui.div('field-hint',
        tr('clipAct.previewHint', { n: clipText.length }, '预览只显示前 600 字（全文 ' + clipText.length + ' 字）；下面的动作会用完整内容')));
    }
  }
  function appendClipPreview(ui: ClipUiExt, body: HTMLElement, clip: ClipLike | null | undefined, analysis: ClipAnalysis): void {
    const head = ui.div('clip-act-head');
    head.appendChild(ui.div('clip-act-kind', analysis.label || ''));
    head.appendChild(ui.div('clip-act-detail', analysis.detail || ''));
    body.appendChild(head);
    if (clip && clip.isImage && clip.dataUrl) {
      const im = document.createElement('img');
      im.src = clip.dataUrl;
      im.className = 'clip-act-thumb';
      body.appendChild(im);
    } else if (analysis.kind === 'text' || analysis.kind === 'json' || analysis.kind === 'mojibake') {
      appendTextPreview(ui, body, clip);
    } else if (analysis.kind === 'color') {
      const box = ui.div('clip-act-color');
      box.style.background = String((clip && clip.text) || '').trim();
      body.appendChild(box);
    }
  }
  function openEmptyClipModal(ui: ClipUiExt, body: HTMLElement): void {
    body.appendChild(ui.div('empty-tip', tr('clipAct.empty', null, '剪贴板里没有可用内容。先复制点什么再按 Ctrl+Shift+V。')));
    modalEl = ui.modal({
      title: tr('clipAct.title', null, '剪贴板动作'), width: 520, body,
      onClose: () => { modalEl = null; },
      foot: [ui.btn(tr('dialog.close', null, '关闭'), 'btn-primary', () => close())],
    });
  }
  function appendClipActions(ui: ClipUiExt, C: ClipAnalyzeExt, body: HTMLElement, clip: ClipLike | null | undefined, analysis: ClipAnalysis): void {
    const list = ui.div('clip-act-list');
    let firstBtn: HTMLButtonElement | null = null;
    const shownIds: string[] = [];
    for (const id of analysis.actions) {
      const act = C.ACTIONS[id];
      if (!act) continue;
      shownIds.push(id);
      const b = ui.btn(actLabel(act), 'btn-secondary clip-act-btn', async () => {
        await runAction(id, clip || {}, analysis);
      }, act.icon);
      if (!firstBtn) { b.className = 'btn btn-primary clip-act-btn'; firstBtn = b; }
      list.appendChild(b);
    }
    body.appendChild(ui.div('clip-act-hint', tr('clipAct.hint', null, '按数字键 1-9 直接执行，Esc 关闭')));
    body.appendChild(list);
    body.addEventListener('keydown', (e) => {
      const ke = e as KeyboardEvent;
      const n = Number(ke.key);
      const id = n >= 1 && n <= 9 ? shownIds[n - 1] : null;
      if (id) {
        ke.preventDefault();
        runAction(id, clip || {}, analysis);
      }
    });
  }
  function showClipPanel(ui: ClipUiExt, C: ClipAnalyzeExt, clip: ClipLike | null | undefined, analysis: ClipAnalysis): void {
    const body = document.createElement('div');
    appendClipPreview(ui, body, clip, analysis);
    if (analysis.kind === 'empty') { openEmptyClipModal(ui, body); return; }
    appendClipActions(ui, C, body, clip, analysis);
    modalEl = ui.modal({
      title: tr('clipAct.title', null, '剪贴板动作'),
      width: 560,
      body,
      onClose: () => { modalEl = null; },
      foot: [ui.btn(tr('dialog.close', null, '关闭'), 'btn-secondary', () => close())],
    });
    setTimeout(() => { try { body.setAttribute('tabindex', '0'); body.focus(); } catch (e) {} }, 0);
  }
  async function show(): Promise<void> {
    const ui = w.ui;
    const C = w.ClipAnalyze;
    if (!ui || !C) return;
    if (modalEl) { close(); return; }
    if (opening) return;

    opening = true;
    let clip: ClipLike | null;
    try {
      clip = await readClipboard();
    } catch (e) {
      try { ui.toast(tr('clipAct.readFail', { e: w.api.errText(e) }, '读取剪贴板失败：' + w.api.errText(e)), 'error'); } catch (err) {}
      return;
    } finally {
      opening = false;
    }
    const analysis = C.analyze(clip || { text: '' });
    showClipPanel(ui, C, clip, analysis);
  }

  function bind(): void {
    if (window.__clipActionsBound) return;
    window.__clipActionsBound = true;
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.code === 'KeyV' || e.key === 'V' || e.key === 'v')) {
        e.preventDefault();
        e.stopPropagation();
        show();
      }
    }, true);
  }

  function takePendingClip(toolId: string, maxAge?: number): { toolId?: string; kind?: string; text?: string; dataUrl?: string; raw?: unknown; at?: number } | null {
    const p = window.__pendingClip;
    if (!p) return null;
    if (Date.now() - (p.at || 0) > (maxAge || 30000)) { window.__pendingClip = null; return null; }
    if (p.toolId && toolId && p.toolId !== toolId) return null;
    window.__pendingClip = null;
    return p;
  }

  const API = { show, bind, takePendingClip, runAction, readClipboard };
  if (typeof window !== 'undefined') (window as unknown as { ClipActions?: unknown }).ClipActions = API;
})();
