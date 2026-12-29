/* UI 组件与工具函数库（TypeScript 源）。 */
(function () {
  interface UiFormatShape {
    fmtBytes: (n: number) => string; fmtNum: (n: number) => string; pad2: (n: number) => string;
    fmtTime: (ms: number) => string; fmtDate: (ms: number) => string;
    debounce: (fn: (...args: unknown[]) => void, ms: number) => (...args: unknown[]) => void;
    escapeHtml: (s: unknown) => string;
    decorateToast: (el: HTMLElement, type: string, text: string, ms: number, copyFn: (s: string) => void) => number;
  }
  interface UiFilesApi {
    dropzone: (...a: unknown[]) => unknown;
    fileList: (...a: unknown[]) => unknown;
    filePicker: (...a: unknown[]) => unknown;
    expandDroppedPaths: (...a: unknown[]) => Promise<unknown>;
    expandNotice: (...a: unknown[]) => string;
  }
  interface UiWindowShape {
    Channels: { CHANNELS: Record<string, Record<string, string>> };
    api: { invoke: (ch: string, ...args: unknown[]) => Promise<unknown>; isDesktop: boolean; errText: (e: unknown) => string };
    UiFormat: UiFormatShape;
    i18n?: I18nLike;
    iconSvg: (name: string, cls?: string) => string;
    iconSvgLg: (name: string, cls?: string) => string;
    UiTable?: { renderTable: (deps: { h: typeof h; div: typeof div; TT: (k: string, fb: string) => string; NodeCtor: typeof Node }, opts: unknown) => HTMLElement };
    UiFiles?: { createFiles: (deps: Record<string, unknown>) => UiFilesApi };
    CardMenu?: unknown;
    Canvas2d: { get: (canvas: HTMLCanvasElement) => CanvasRenderingContext2D };
  }
  interface ModalOpts {
    title?: string;
    body?: HTMLElement | ((bodyEl: HTMLElement, modalEl: HTMLElement) => void);
    foot?: HTMLElement[];
    width?: number | string;
    onClose?: (() => void) | null;
  }
  interface ModalHandle { close: () => void; el: HTMLElement; body: HTMLElement }
  interface ConfirmOpts { title?: string; message?: unknown; danger?: boolean; okText?: string; cancelText?: string }
  interface PromptOpts { title?: string; label?: string; value?: string; placeholder?: string; okText?: string }
  interface GuardOpts {
    state?: { busy?: boolean };
    before?: () => void;
    after?: () => void;
  }
  interface SwitchEl extends HTMLElement {
    __disabled?: boolean;
    set: (v: unknown) => void;
    setDisabled: (v: unknown) => void;
  }
  interface ProgressHandle { el: HTMLElement; etaEl: HTMLElement; set: (pct: number) => void; hide: () => void; show: () => void }
  const w = Object(window) as unknown as UiWindowShape;
  const Channels = w.Channels;
  const { invoke, isDesktop } = w.api;
  const UiFormat = w.UiFormat;
  const { fmtBytes, fmtNum, pad2, fmtTime, fmtDate, debounce, escapeHtml, decorateToast } = UiFormat;

  function applyHAttr(el: HTMLElement, k: string, v: unknown): void {
    if (v == null) return;
    if (k === 'class') el.className = String(v);
    else if (k === 'html') el.innerHTML = String(v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k in el && k !== 'type' && k !== 'value') { try { (el as unknown as Record<string, unknown>)[k] = v; } catch (e) { el.setAttribute(k, String(v)); } }
    else el.setAttribute(k, String(v));
  }

  function appendHChildren(el: HTMLElement, children: unknown[]): void {
    for (const c of children.flat(Infinity) as unknown[]) {
      if (c == null || c === false) continue;
      if (typeof c === 'string' || typeof c === 'number') { el.appendChild(document.createTextNode(String(c))); continue; }
      if (c instanceof Node) { el.appendChild(c); continue; }
      if (typeof c === 'object') {
        const style = (c as { style?: CSSStyleDeclaration }).style;
        if (style) Object.assign(el.style, style);
      }
    }
  }

  function h(tag: string, attrs?: Record<string, unknown> | null, ...children: unknown[]): HTMLElement & { value: string; type: string; html: string } {
    const el = document.createElement(tag) as HTMLElement & { value: string; type: string; html: string };
    if (attrs) for (const [k, v] of Object.entries(attrs)) applyHAttr(el, k, v);
    appendHChildren(el, children);
    return el;
  }
  const div = (cls?: string, ...ch: unknown[]): HTMLElement & { value: string; type: string; html: string } => h('div', { class: cls }, ...ch);

  function isEnterCommit(e: KeyboardEvent | null | undefined): boolean {
    if (!e || e.key !== 'Enter') return false;
    return !e.isComposing && e.keyCode !== 229;
  }

  function makeButtonLike(el: HTMLElement, label?: string): HTMLElement {
    if (!el || el.nodeType !== 1) return el;
    el.setAttribute('role', 'button');
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
    const name = label || el.getAttribute('aria-label') || el.getAttribute('title') || (el.textContent || '').trim();
    if (name) el.setAttribute('aria-label', name);
    el.addEventListener('keydown', (e) => {
      const ke = e as KeyboardEvent;
      if (ke.target !== el) return;
      if (ke.key === 'Enter' || ke.key === ' ' || ke.key === 'Spacebar') {
        ke.preventDefault();
        el.click();
      }
    });
    return el;
  }
  function focusable<T extends HTMLElement | null | undefined>(el: T): T {
    if (el && el.nodeType === 1) el.classList.add('kb-focusable');
    return el;
  }
  const icon = (name: string, cls?: string): Node => { const t = h('span'); t.innerHTML = w.iconSvg(name, cls); return t.firstChild as Node; };
  const iconLg = (name: string, cls?: string): Node => { const t = h('span'); t.innerHTML = w.iconSvgLg(name, cls); return t.firstChild as Node; };

  const TT = (key: string, fallback: string): string => {
    try {
      if (w.i18n && w.i18n.t) {
        const v = w.i18n.t(key);
        return (v && v !== key) ? v : fallback;
      }
    } catch (e) {}
    return fallback;
  };
  const TV = (key: string, vars: Record<string, unknown>, fallback: string): string => {
    try {
      if (w.i18n && w.i18n.t) {
        const v = w.i18n.t(key, vars as Record<string, string | number>);
        return (v && v !== key) ? v : fallback;
      }
    } catch (e) {}
    return fallback;
  };

  let toastBox: HTMLElement | null = null;
  const toastText = (m: unknown): string => {
    if (typeof m === 'string' && m) return m;
    if (m && typeof m === 'object') {
      const mm = (m as { message?: unknown }).message;
      if (typeof mm === 'string' && mm) return mm;
    }
    if (m != null && typeof m !== 'object') return String(m);
    return TT('common.opFailed', '操作失败');
  };
  function toast(msg: unknown, type?: string, ms?: number): void {
    if (type === undefined) type = 'info';
    if (ms === undefined) ms = 2000;
    const text = toastText(msg);
    if (!toastBox || !toastBox.isConnected) {
      toastBox = div('toast-container');
      toastBox.setAttribute('role', 'status');
      toastBox.setAttribute('aria-live', 'polite');
      toastBox.setAttribute('aria-atomic', 'false');
      document.body.appendChild(toastBox);
    }
    const iconName = type === 'success' ? 'check' : type === 'error' ? 'x' : type === 'warn' ? 'alert' : 'info';
    const t = div(`toast toast-${type}`, icon(iconName), h('span', null, text));
    ms = decorateToast(t, type, text, ms, copyText);
    toastBox.appendChild(t);
    setTimeout(() => { t.classList.add('leaving'); setTimeout(() => t.remove(), 260); }, ms);
  }

  interface OverlayEntry { close: () => void }
  let openOverlays = new Set<OverlayEntry>();
  function topOverlay(): OverlayEntry | null {
    let last: OverlayEntry | null = null;
    for (const e of openOverlays) last = e;
    return last;
  }
  function onModalKeydown(e: KeyboardEvent): void {
    if (e.key !== 'Escape') return;
    const top = topOverlay();
    if (!top) return;
    e.preventDefault();
    e.stopPropagation();
    top.close();
  }
  let modalKeyBound = false;
  function bindModalKeys(): void {
    if (modalKeyBound) return;
    modalKeyBound = true;
    document.addEventListener('keydown', onModalKeydown, true);
  }

  function modal(opts: ModalOpts): ModalHandle {
    const { title, body, foot, width, onClose } = opts;
    const mask = div('modal-mask');
    const m = div('modal');
    if (width) m.style.width = typeof width === 'number' ? width + 'px' : width;
    const bodyEl = div('modal-body');
    if (typeof body === 'function') body(bodyEl, m); else if (body) bodyEl.appendChild(body);
    const titleId = nextId('modal-title');
    const closeBtn = div('modal-close', icon('x'));
    makeButtonLike(closeBtn, TT('dialog.close', '关闭'));
    const head = div('modal-head', h('span', { id: titleId }, title), closeBtn);
    m.setAttribute('role', 'dialog');
    m.setAttribute('aria-modal', 'true');
    m.setAttribute('aria-labelledby', titleId);
    const opener = /** @type {HTMLElement | null} */ ((document.activeElement || null) as HTMLElement | null);
    let closed = false;
    const close = (): void => {
      if (closed) return;
      closed = true;
      openOverlays.delete(entry);
      mask.remove();
      try { if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus(); } catch (e) {}
      if (onClose) onClose();
    };
    const entry: OverlayEntry = { close };
    openOverlays.add(entry);
    closeBtn.addEventListener('click', close);
    mask.addEventListener('mousedown', (e) => { if ((e.button === undefined || e.button === 0) && e.target === mask) close(); });
    m.addEventListener('keydown', (e) => {
      const ke = e as KeyboardEvent;
      if (ke.key !== 'Tab') return;
      const nodes = Array.from(m.querySelectorAll('button, [tabindex]:not([tabindex="-1"]), input, select, textarea, a[href]'))
        .filter((n) => !(n as HTMLButtonElement).disabled && (n as HTMLElement).offsetParent !== null) as HTMLElement[];
      if (!nodes.length) return;
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (!ke.shiftKey && document.activeElement === last) { ke.preventDefault(); first.focus(); }
      else if (ke.shiftKey && (document.activeElement === first || document.activeElement === m)) { ke.preventDefault(); last.focus(); }
    });
    m.appendChild(head); m.appendChild(bodyEl);
    if (foot && foot.length) {
      const f = div('modal-foot');
      for (const b of foot) f.appendChild(b);
      m.appendChild(f);
    }
    m.tabIndex = -1;
    mask.appendChild(m);
    document.body.appendChild(mask);
    bindModalKeys();
    /** @type {HTMLElement | null} */
    const firstBtn = m.querySelector('button, input, textarea') as HTMLElement | null;
    if (firstBtn) firstBtn.focus(); else m.focus();
    return { close, el: m, body: bodyEl };
  }
  function confirmBox({ title, message, danger, okText, cancelText }: ConfirmOpts): Promise<boolean> {
    if (danger === undefined) danger = false;
    const ttl = title != null ? title : TT('dialog.confirmTitle', '确认操作');
    const okT = okText != null ? okText : TT('dialog.ok', '确定');
    const cancelT = cancelText != null ? cancelText : TT('dialog.cancel', '取消');
    return new Promise((resolve) => {
      let done = false;
      const okBtn = h('button', { class: danger ? 'btn btn-danger' : 'btn btn-primary', onclick: () => { done = true; md.close(); resolve(true); } }, okT);
      const cancelBtn = h('button', { class: 'btn btn-secondary', onclick: () => { done = true; md.close(); resolve(false); } }, cancelT);
      const md = modal({
        title: ttl, onClose: () => { if (!done) resolve(false); },
        body: (b) => { b.appendChild(h('div', { style: { userSelect: 'text', whiteSpace: 'pre-wrap' } }, message)); },
        foot: [cancelBtn, okBtn]
      });
    });
  }
  function alertBox(message: unknown, title?: string): ModalHandle {
    if (title === undefined) title = TT('dialog.alertTitle', '提示');
    if (message && typeof message === 'object' && !Array.isArray(message)
        && typeof (message as { message?: unknown }).message === 'string') {
      const wrong = message as { message: string; title?: string };
      if ((title === '提示' || title === 'Notice') && typeof wrong.title === 'string' && wrong.title) title = wrong.title;
      console.warn('alertBox 收到配置对象，已按 alertBox(message, title) 兼容处理：', wrong.title || '(无标题)');
      message = wrong.message;
    }
    let mdRef: ModalHandle | null = null;
    const box = modal({
      title,
      body: (b) => b.appendChild(h('div', { style: { userSelect: 'text', whiteSpace: 'pre-wrap' } }, message)),
      foot: [h('button', { class: 'btn btn-primary', onclick: () => { if (mdRef) mdRef.close(); } }, TT('dialog.ack', '知道了'))]
    });
    mdRef = box;
    return box;
  }
  function promptBox({ title, label, value, placeholder: ph, okText }: PromptOpts): Promise<string | null> {
    if (label === undefined) label = '';
    if (value === undefined) value = '';
    if (ph === undefined) ph = '';
    if (okText == null) okText = TT('dialog.ok', '确定');
    return new Promise((resolve) => {
      let result: string | null = null;
      const input = h('input', { class: 'input', value, placeholder: ph, style: { width: '100%' } });
      const ok = h('button', { class: 'btn btn-primary', onclick: () => { result = input.value; md.close(); } }, okText);
      const md = modal({
        title, onClose: () => resolve(result),
        body: (b) => { if (label) b.appendChild(h('div', { style: { marginBottom: '8px' } }, label)); b.appendChild(input); },
        foot: [h('button', { class: 'btn btn-secondary', onclick: () => md.close() }, TT('dialog.cancel', '取消')), ok]
      });
      input.addEventListener('keydown', (e) => { if (isEnterCommit(e as KeyboardEvent)) ok.click(); });
    });
  }

  async function copyText(text: string): Promise<boolean> {
    try {
      if (isDesktop) await invoke(Channels.CHANNELS.CLIP.WRITE_TEXT, text);
      else await navigator.clipboard.writeText(text);
      toast(TT('common.copied', '已复制'), 'success', 1200);
      return true;
    } catch (e) { toast(TT('dialog.copyFailPrefix', '复制失败：') + w.api.errText(e), 'error'); return false; }
  }

  function renderTable(opts: unknown): HTMLElement {
    const U = w.UiTable;
    return U ? U.renderTable({ h, div, TT, NodeCtor: Node }, opts) : div('empty-tip', '表格组件加载失败，请重新打开工具');
  }

  function switchEl(checked: boolean, onChange?: ((v: boolean) => void) | null, label?: string): SwitchEl {
    const s = div('switch' + (checked ? ' on' : '')) as unknown as SwitchEl;
    s.setAttribute('role', 'switch');
    s.setAttribute('tabindex', '0');
    s.setAttribute('aria-checked', checked ? 'true' : 'false');
    if (label) s.setAttribute('aria-label', label);
    const toggle = (): void => {
      if (s.__disabled) return;
      s.classList.toggle('on');
      const nowOn = s.classList.contains('on');
      s.setAttribute('aria-checked', nowOn ? 'true' : 'false');
      if (onChange) onChange(nowOn);
    };
    s.addEventListener('click', toggle);
    s.addEventListener('keydown', (e) => {
      const ke = e as KeyboardEvent;
      if (ke.key === ' ' || ke.key === 'Spacebar') {
        ke.preventDefault();
        toggle();
      }
    });
    s.set = (v: unknown): void => {
      s.classList.toggle('on', !!v);
      s.setAttribute('aria-checked', v ? 'true' : 'false');
    };
    s.setDisabled = (v: unknown): void => {
      const off = !!v;
      s.classList.toggle('disabled', off);
      s.setAttribute('tabindex', off ? '-1' : '0');
      s.setAttribute('aria-disabled', off ? 'true' : 'false');
      s.__disabled = off;
    };
    return s;
  }

  let filesApi: UiFilesApi | null = null;
  function files(): UiFilesApi {
    if (!filesApi) {
      if (!w.UiFiles || typeof w.UiFiles.createFiles !== 'function') throw new Error('文件区组件尚未加载');
      filesApi = w.UiFiles.createFiles({ Channels, TT, TV, div, fmtBytes, h, iconLg, invoke, modal, toast });
    }
    return filesApi;
  }
  const dropzone = (...a: unknown[]): unknown => files().dropzone(...a), fileList = (...a: unknown[]): unknown => files().fileList(...a), filePicker = (...a: unknown[]): unknown => files().filePicker(...a), expandDroppedPaths = (...a: unknown[]): Promise<unknown> => files().expandDroppedPaths(...a), expandNotice = (...a: unknown[]): string => files().expandNotice(...a);

  function lineChart(canvas: HTMLCanvasElement, chartOpts: { max?: number; fill?: boolean; color?: string } = {}): { draw: (data: number[], opts?: { max?: number }) => void } {
    const { max = 100, fill = true, color } = chartOpts;
    const ctx = w.Canvas2d.get(canvas);
    function draw(data: number[], opts: { max?: number } = {}): void {
      const dpr = window.devicePixelRatio || 1;
      const ww = canvas.clientWidth, hh = canvas.clientHeight;
      if (!ww || !hh) return;
      canvas.width = ww * dpr; canvas.height = hh * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, ww, hh);
      const cs = getComputedStyle(document.documentElement);
      const c = color || cs.getPropertyValue('--primary').trim() || '#165DFF';
      const border = cs.getPropertyValue('--border').trim() || '#E5E6EB';
      const textC = cs.getPropertyValue('--text-3').trim() || '#86909C';
      ctx.strokeStyle = border; ctx.lineWidth = 1; ctx.font = '10px sans-serif'; ctx.fillStyle = textC;
      const yMax = opts.max != null ? opts.max : max;
      for (let i = 0; i <= 4; i++) {
        const y = (hh - 18) * (i / 4) + 2;
        ctx.beginPath(); ctx.moveTo(28, y); ctx.lineTo(ww - 4, y); ctx.stroke();
        ctx.fillText(String(Math.round(yMax * (1 - i / 4))), 2, y + 3);
      }
      if (!data || data.length < 2) return;
      const step = (ww - 36) / (data.length - 1);
      const py = (v: number): number => 2 + (hh - 18) * (1 - Math.min(v, yMax) / yMax);
      ctx.beginPath();
      data.forEach((v, i) => { const x = 30 + i * step; i === 0 ? ctx.moveTo(x, py(v)) : ctx.lineTo(x, py(v)); });
      ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke();
      if (fill) {
        ctx.lineTo(30 + (data.length - 1) * step, hh - 16); ctx.lineTo(30, hh - 16); ctx.closePath();
        ctx.fillStyle = c + '22'; ctx.fill();
      }
    }
    return { draw };
  }

  function progressEl(): ProgressHandle {
    const p = div('progress', div('progress-fill'));
    p.style.width = '160px';
    const label = h('span', { class: 'progress-eta' }, '');
    label.style.display = 'none';
    const wrap = h('span', { class: 'progress-wrap' }, p, label);
    let startedAt = 0;
    let samples = 0;
    let lastPct = -1;
    let finished = false;
    return {
      el: wrap,
      etaEl: label,
      set(pct: number): void {
        const n = Number(pct), v = Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
        (p.firstChild as HTMLElement).style.width = v + '%';
        if (finished || (lastPct >= 0 && v < lastPct)) {
          startedAt = 0; samples = 0; finished = false;
        }
        lastPct = v;
        if (!startedAt) { startedAt = Date.now(); samples = 1; return; }
        samples++;
        if (samples < 3 || v < 8 || v >= 100) {
          label.style.display = 'none';
          if (v >= 100) finished = true;
          return;
        }
        const elapsed = Date.now() - startedAt;
        const remainMs = elapsed / (v / 100) - elapsed;
        if (!isFinite(remainMs) || remainMs <= 0) { label.style.display = 'none'; return; }
        label.textContent = fmtDuration(remainMs);
        label.style.display = '';
      },
      hide(): void { wrap.style.display = 'none'; label.style.display = 'none'; },
      show(): void { wrap.style.display = ''; p.style.display = ''; (p.firstChild as HTMLElement).style.width = '0%'; startedAt = 0; samples = 0; finished = false; lastPct = -1; label.style.display = 'none'; }
    };
  }
  function fmtDuration(ms: number): string {
    const s = Math.round(ms / 1000);
    if (s < 5) return TT('duration.soon', '即将完成');
    if (s < 60) return TV('duration.sec', { n: s }, '约 ' + s + ' 秒');
    const m = Math.round(s / 60);
    if (m < 60) return TV('duration.min', { n: m }, '约 ' + m + ' 分钟');
    const hh = Math.floor(m / 60);
    return TV('duration.hour', { h: hh, m: m % 60 }, '约 ' + hh + ' 小时 ' + (m % 60) + ' 分');
  }
  function loadingBlock(text: string = TT('common.loading', '加载中…')): HTMLElement { return div('loading-block', h('span', { class: 'spinner' }), text); }
  function fieldRow(label: unknown, control: HTMLElement, hint?: unknown): HTMLElement {
    const row = div('form-row');
    const target = control && control.nodeType === 1
      ? (control.matches('input, select, textarea') ? control : control.querySelector('input, select, textarea') as HTMLElement | null)
      : null;
    let labelEl: HTMLElement | null = null;
    if (label) {
      labelEl = h('label', { class: 'form-label' }, label);
      if (target) {
        if (!target.id) target.id = nextId('field');
        labelEl.setAttribute('for', target.id);
      }
      row.appendChild(labelEl);
    }
    row.appendChild(control);
    if (hint) {
      const hintEl = h('span', { class: 'field-hint', id: nextId('field-hint') }, hint);
      row.appendChild(hintEl);
      if (target) target.setAttribute('aria-describedby', hintEl.id);
    }
    return row;
  }
  function btn(text: unknown, cls?: string, onClick?: ((ev?: MouseEvent) => void) | null, iconName?: string | null): HTMLButtonElement {
    const b = h('button', { class: 'btn ' + (cls || 'btn-primary'), onclick: onClick }, iconName ? icon(iconName) : null) as unknown as HTMLButtonElement;
    const label = text == null ? '' : String(text);
    if (label) b.appendChild(h('span', { class: 'btn-label' }, label));
    return b;
  }
  function kvGrid(pairs: Array<[unknown, unknown]>): HTMLElement {
    const grid = h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: '12px' } });
    for (const [k, v] of pairs) {
      const val = v == null || v === '' ? '-' : (v instanceof Node ? v : String(v));
      grid.appendChild(div('',
        h('div', { style: { fontSize: '12px', color: 'var(--text-2)' } }, k),
        h('div', { style: { fontSize: '14px', color: 'var(--text-1)', marginTop: '2px', wordBreak: 'break-all', userSelect: 'text' } }, val)));
    }
    return grid;
  }
  function placeholder(iconName: string, title: string, desc: string): HTMLElement {
    return div('placeholder-box', iconSvgBox(iconName, 44), h('h3', null, title), h('p', null, desc));
  }
  function iconSvgBox(name: string, size: number): Node {
    const t = h('div');
    t.innerHTML = w.iconSvg(name).replace('class="icon "', `class="icon" style="width:${size}px;height:${size}px"`);
    return t.firstChild || t;
  }

  let _idSeq = 0;
  function nextId(prefix?: string): string {
    return String(prefix || '') + Date.now() + '-' + (++_idSeq);
  }

  function resetShellForRebuild(): void {
    for (const entry of [...openOverlays]) {
      try { entry.close(); } catch (e) { console.warn('modal close', e); }
    }
    openOverlays = new Set();
    toastBox = null;
  }

  function guard<F extends (...args: unknown[]) => unknown>(fn: F, opts?: GuardOpts): (...args: Parameters<F>) => Promise<unknown> {
    const o = opts || {};
    const state = (o.state && typeof o.state === 'object') ? o.state : { busy: false };
    return async function guarded(this: unknown, ...args: Parameters<F>): Promise<unknown> {
      if (state.busy) return;
      state.busy = true;
      try {
        if (typeof o.before === 'function') o.before();
        return await fn.apply(this, args);
      } finally {
        state.busy = false;
        try { if (typeof o.after === 'function') o.after(); } catch (e) { console.warn('guard after', e); }
      }
    };
  }

  (window as unknown as { h?: unknown }).h = h;
  Object.assign(window, { h, div, isEnterCommit, icon, iconLg, btn, toast, copyText, fmtBytes, fmtNum, fmtTime, fmtDate, pad2, debounce, escapeHtml, renderTable, switchEl, dropzone, fileList, filePicker, lineChart, progressEl, loadingBlock, fieldRow, kvGrid, placeholder, modal, confirmBox, alertBox, promptBox, nextId, guard });
  (window as unknown as { ui?: unknown }).ui = { h, div, isEnterCommit, icon, iconLg, makeButtonLike, focusable, expandDroppedPaths, expandNotice, fmtBytes, fmtNum, fmtTime, fmtDate, pad2, debounce, escapeHtml, toast, modal, confirmBox, alertBox, promptBox, copyText, renderTable, switchEl, dropzone, fileList, filePicker, lineChart, progressEl, loadingBlock, fieldRow, btn, kvGrid, placeholder, nextId, resetShellForRebuild, guard };
})();
