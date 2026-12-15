/* 输入 / 结果中转站：把「手里这个东西」和「要用的工具」接起来。
 *
 * ============ 为什么还要一个中转站 ============
 * 剪贴板动作面板（Ctrl+Shift+V）解决的是「剪贴板里的内容 → 推荐工具」；
 * 拖拽解决的是「文件 → 推荐工具」。但两者都是「一次性动作」：
 *   · 拖进来的文件想先放一放，等会儿再处理；
 *   · 工具 A 的结果想直接送去工具 B，而不是先存盘再翻工具列表；
 *   · 同一批输入想连着试几个工具。
 * 这个面板把这些留在同一个地方：上方是当前输入（文本/图片/文件），
 * 中间是可用动作，下方是本次会话的结果暂存。
 *
 * ============ 边界 ============
 * 结果暂存是**内存队列**，不写 store、不跨重启：它解决的是"这一会儿
 * 要来回倒腾"，不是归档。需要长期保存请用保存按钮落到磁盘。
 * 目前没有工具主动往这里推结果（各工具的输出形态差异太大），
 * 提供 InputHub.pushResult() 给后续接入；面板里的「收取剪贴板」
 * 是最直接的补充方式。
 */
(function () {
  'use strict';

  const MAX_RESULTS = 8;
  const MAX_INPUT_BYTES = 4 * 1024 * 1024;
  let modal = null;
  let inputEl = null;
  let resultListEl = null;
  let dropDepth = 0;
  let current = null;
  let results = [];
  let hubBtn = null;

  const ui = () => window.ui;
  const T = (k, vars) => (window.i18n ? window.i18n.t(k, vars) : k);

  function close() {
    if (modal) { try { modal.close(); } catch (e) {} modal = null; }
    inputEl = null;
    resultListEl = null;
  }

  function setCurrent(next) {
    current = next || null;
    paintInput();
  }

  function isEmpty() {
    return !current || (!current.text && !current.dataUrl && !(current.paths && current.paths.length));
  }

  /* ---------- 输入区 ---------- */

  function makeDropZone() {
    const zone = ui().div('input-hub-drop');
    zone.appendChild(ui().div('input-hub-drop-title', T('hub.dropTitle')));
    zone.appendChild(ui().div('input-hub-drop-sub', T('hub.dropSub')));
    const row = ui().div('input-hub-drop-actions');
    row.appendChild(ui().btn(T('hub.chooseFiles'), 'btn-secondary', chooseFiles, 'folder'));
    row.appendChild(ui().btn(T('hub.readClipboard'), 'btn-secondary', readClipboard, 'clipboard'));
    zone.appendChild(row);

    zone.addEventListener('dragenter', (e) => {
      if (!e.dataTransfer || !hasFiles(e.dataTransfer)) return;
      e.preventDefault(); e.stopPropagation();
      dropDepth++;
      zone.classList.add('on');
    });
    zone.addEventListener('dragover', (e) => {
      if (!e.dataTransfer || !hasFiles(e.dataTransfer)) return;
      e.preventDefault(); e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    });
    zone.addEventListener('dragleave', (e) => {
      e.stopPropagation();
      dropDepth = Math.max(0, dropDepth - 1);
      if (!dropDepth) zone.classList.remove('on');
    });
    zone.addEventListener('drop', async (e) => {
      if (!e.dataTransfer || !hasFiles(e.dataTransfer)) return;
      e.preventDefault(); e.stopPropagation();
      dropDepth = 0; zone.classList.remove('on');
      const files = [...e.dataTransfer.files];
      if (files.length) await takeFiles(files);
    });
    return zone;
  }

  function hasFiles(dt) {
    const types = dt && dt.types;
    return !!(types && Array.prototype.indexOf.call(types, 'Files') >= 0);
  }

  async function chooseFiles() {
    try {
      const paths = await window.api.invoke(window.Channels.CHANNELS.DIALOG.OPEN, {
        properties: ['openFile', 'multiSelections'],
      });
      if (!paths || !paths.length) return;
      setCurrent({ kind: 'files', paths: Array.isArray(paths) ? paths : [paths], text: '' });
    } catch (e) {
      ui().toast(T('hub.pickFail', { e: window.api.errText(e) }), 'error');
    }
  }

  async function takeFiles(files) {
    const paths = [];
    for (const f of files) {
      try {
        const p = window.api.getPathForFile(f);
        if (p) paths.push(p);
      } catch (e) { /* 网络拖入的文件没有本地路径 */ }
    }
    if (!paths.length) {
      ui().toast(T('hub.noLocalPath'), 'warn');
      return;
    }
    /* 拖进来的是文件夹时不能按扩展名推荐工具：一个叫 "素材.zip" 的
     * 文件夹会被误判成压缩包。先用批量 stat 把目录摘出去，只对文件
     * 做路由；文件夹本身给一句说明，不猜它想干什么。 */
    let dirs = [];
    try {
      const stats = await window.api.invoke(window.Channels.CHANNELS.FS.STAT_MULTI, paths);
      if (Array.isArray(stats)) {
        dirs = paths.filter((p, i) => stats[i] && stats[i].isDir === true);
      }
    } catch (e) { /* stat 失败就按文件处理，路由层会忽略认不出的扩展名 */ }
    const filesOnly = paths.filter((p) => dirs.indexOf(p) === -1);
    if (!filesOnly.length) {
      ui().toast(T('hub.onlyDirs'), 'info');
      return;
    }
    setCurrent({ kind: 'files', paths: filesOnly, dirs, text: '' });
  }

  async function readClipboard(opts) {
    const CA = window.ClipActions;
    if (!CA || !CA.readClipboard) return;
    let clip = null;
    try { clip = await CA.readClipboard(); } catch (e) {}
    if (!clip) {
      if (!opts || !opts.quiet) ui().toast(T('hub.clipboardEmpty'), 'info');
      return;
    }
    /* 自动读剪贴板是异步的：如果用户已经先拖入/粘贴了内容，不能拿
     * 剪贴板的旧内容把它盖掉。 */
    if (opts && opts.onlyIfEmpty && !isEmpty()) return;
    setCurrent({
      kind: clip.isImage ? 'image' : 'text',
      text: clip.isImage ? '' : String(clip.text || ''),
      dataUrl: clip.dataUrl || '',
      imageSize: clip.imageSize || null,
    });
  }

  function paintInput() {
    if (!inputEl) return;
    inputEl.innerHTML = '';
    if (isEmpty()) {
      inputEl.appendChild(makeDropZone());
      return;
    }

    const head = ui().div('input-hub-input-head');
    const label = current.kind === 'files' ? T('hub.files', { n: current.paths.length })
      : current.kind === 'image' ? T('hub.image')
        : T('hub.text');
    head.appendChild(ui().div('input-hub-kind', label));
    head.appendChild(ui().btn(T('hub.clear'), 'btn-sm btn-text', () => setCurrent(null), 'x'));
    inputEl.appendChild(head);

    if (current.kind === 'files') {
      const list = ui().div('input-hub-files');
      for (const p of current.paths.slice(0, 20)) {
        list.appendChild(ui().div('input-hub-file mono', p));
      }
      if (current.paths.length > 20) list.appendChild(ui().div('field-hint', T('hub.moreFiles', { n: current.paths.length - 20 })));
      inputEl.appendChild(list);
      if (current.dirs && current.dirs.length) {
        inputEl.appendChild(ui().div('field-hint', T('hub.dirsSkipped', { n: current.dirs.length })));
      }
      inputEl.appendChild(fileActions(current.paths));
      return;
    }

    if (current.kind === 'image' && current.dataUrl) {
      const im = document.createElement('img');
      im.src = current.dataUrl;
      im.className = 'input-hub-thumb';
      inputEl.appendChild(im);
    } else {
      const pre = ui().div('input-hub-preview mono');
      const text = String(current.text || '');
      pre.textContent = text.slice(0, 1200) + (text.length > 1200 ? '…' : '');
      inputEl.appendChild(pre);
      if (text.length > 1200) {
        inputEl.appendChild(ui().div('field-hint', T('hub.previewHint', { n: text.length })));
      }
    }

    const analysis = window.ClipAnalyze
      ? window.ClipAnalyze.analyze({ text: current.text || '', isImage: current.kind === 'image', imageSize: current.imageSize })
      : null;
    if (!analysis || analysis.kind === 'empty') {
      inputEl.appendChild(ui().div('empty-tip', T('hub.noActions')));
      return;
    }
    const acts = ui().div('input-hub-actions');
    let first = true;
    for (const id of analysis.actions) {
      const act = window.ClipAnalyze.ACTIONS[id];
      if (!act) continue;
      const b = ui().btn(act.label, first ? 'btn-primary' : 'btn-secondary', async () => {
        close();
        await window.ClipActions.runAction(id, {
          text: current.text || '',
          isImage: current.kind === 'image',
          dataUrl: current.dataUrl || '',
          imageSize: current.imageSize,
        }, analysis);
      }, act.icon);
      first = false;
      acts.appendChild(b);
    }
    if (!acts.childElementCount) inputEl.appendChild(ui().div('empty-tip', T('hub.noActions')));
    else inputEl.appendChild(acts);
  }

  /* 文件输入：先给路由候选，不猜。唯一候选直接打开，多候选交给拖拽模块
   * 的选择面板（同一套交互，避免这里再写一份）。 */
  function fileActions(paths) {
    const wrap = ui().div('input-hub-actions');
    const Route = window.DropRoute;
    if (!Route) {
      wrap.appendChild(ui().div('field-hint', T('hub.routeUnavailable')));
      return wrap;
    }
    const r = Route.route(paths);
    if (!r.candidates.length) {
      wrap.appendChild(ui().div('field-hint', T('hub.noTool', { exts: r.exts.join('、') || '?' })));
      return wrap;
    }
    for (const id of r.candidates.slice(0, 6)) {
      const tool = window.Registry && window.Registry.get(id);
      const label = tool ? (window.TN ? window.TN(tool) : tool.name) : id;
      wrap.appendChild(ui().btn(label, 'btn-secondary', () => {
        close();
        if (r.candidates.length === 1) window.DropOpen.openWithTool(id, paths, r);
        else window.DropOpen.showPicker(paths, r);
      }, 'external'));
    }
    return wrap;
  }

  /* ---------- 结果暂存 ---------- */

  function pushResult(item) {
    if (!item) return false;
    const text = typeof item === 'string' ? item : String(item.text || '');
    const path = typeof item === 'object' ? String(item.path || '') : '';
    if (!text && !path) return false;
    if (text.length > MAX_INPUT_BYTES) return false;
    results.unshift({
      id: 'r' + Date.now() + Math.random().toString(16).slice(2, 6),
      label: (typeof item === 'object' && item.label) ? String(item.label) : T('hub.untitledResult'),
      text,
      path,
      at: Date.now(),
    });
    results = results.slice(0, MAX_RESULTS);
    paintResults();
    return true;
  }

  function paintResults() {
    if (!resultListEl) return;
    resultListEl.innerHTML = '';
    if (!results.length) {
      resultListEl.appendChild(ui().div('jt-empty', T('hub.noResults')));
      return;
    }
    for (const r of results) {
      const row = ui().div('input-hub-result');
      const head = ui().div('input-hub-result-head',
        ui().div('input-hub-result-name', r.label),
        ui().div('field-hint', new Date(r.at).toLocaleTimeString()));
      row.appendChild(head);
      const preview = r.path || r.text.slice(0, 240) + (r.text.length > 240 ? '…' : '');
      row.appendChild(ui().div('input-hub-result-text mono', preview));
      const actions = ui().div('input-hub-result-actions');
      if (r.path) {
        actions.appendChild(ui().btn(T('hub.openPath'), 'btn-sm btn-text', async () => {
          try { await window.api.invoke(window.Channels.CHANNELS.FS.SHOW_ITEM, r.path); } catch (e) {}
        }, 'folder'));
      } else {
        actions.appendChild(ui().btn(T('hub.copy'), 'btn-sm btn-text', async () => {
          try { await window.api.invoke(window.Channels.CHANNELS.CLIP.WRITE_TEXT, r.text); ui().toast(T('hub.copied'), 'success', 1500); } catch (e) {}
        }, 'copy'));
        actions.appendChild(ui().btn(T('hub.sendToTool'), 'btn-sm btn-text', () => {
          close();
          const clip = { text: r.text, isImage: false };
          const analysis = window.ClipAnalyze.analyze(clip);
          const first = analysis.actions && analysis.actions[0];
          if (first) window.ClipActions.runAction(first, clip, analysis);
        }, 'arrow-right'));
      }
      actions.appendChild(ui().btn(T('hub.remove'), 'btn-sm btn-text', () => {
        results = results.filter((x) => x.id !== r.id);
        paintResults();
      }, 'trash'));
      row.appendChild(actions);
      resultListEl.appendChild(row);
    }
  }

  /* ---------- 面板 ---------- */

  function open() {
    if (modal) { close(); return; }
    const body = document.createElement('div');
    body.className = 'input-hub';
    body.setAttribute('tabindex', '0');

    body.appendChild(ui().div('field-hint', T('hub.intro')));
    inputEl = ui().div('input-hub-input');
    body.appendChild(inputEl);
    paintInput();

    const resultHead = ui().div('input-hub-section-head');
    resultHead.appendChild(ui().div('input-hub-section-title', T('hub.results')));
    resultHead.appendChild(ui().btn(T('hub.collectClipboard'), 'btn-sm btn-text', async () => {
      const CA = window.ClipActions;
      if (!CA || !CA.readClipboard) return;
      try {
        const clip = await CA.readClipboard();
        if (!clip) { ui().toast(T('hub.clipboardEmpty'), 'info'); return; }
        pushResult({ label: T('hub.clipboardResult'), text: clip.isImage ? '' : String(clip.text || '') });
      } catch (e) {}
    }, 'clipboard'));
    body.appendChild(resultHead);
    resultListEl = ui().div('input-hub-results');
    body.appendChild(resultListEl);
    paintResults();

    /* 粘贴：文本/图片/文件都接。stopPropagation 防止粘贴到工具页的输入框。 */
    body.addEventListener('paste', async (e) => {
      const dt = e.clipboardData;
      if (!dt) return;
      if (dt.files && dt.files.length) {
        e.preventDefault();
        await takeFiles([...dt.files]);
        return;
      }
      const text = dt.getData('text/plain');
      if (text && text.trim()) {
        e.preventDefault();
        setCurrent({ kind: 'text', text });
      }
    });

    body.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
    });

    modal = ui().modal({
      title: T('hub.title'),
      width: 640,
      body,
      onClose: () => { modal = null; },
      foot: [ui().btn(T('common.close'), 'btn-secondary', () => close())],
    });
    setTimeout(() => { try { body.focus(); } catch (e) {} }, 0);
    /* 打开时先看一眼剪贴板：多数用户是"复制完才点进来"。
     * 剪贴板为空就保持拖拽/选择文件的引导，不弹错误。 */
    readClipboard({ onlyIfEmpty: true, quiet: true });
  }

  function mount(host) {
    if (!host || !window.ui) return;
    /* 切语言会整壳重建：旧按钮随旧壳销毁，这里必须能在新宿主上重建，
     * 不能用一个全局标记把自己永久锁死。 */
    if (hubBtn && hubBtn.parentElement === host) return;
    if (hubBtn && hubBtn.parentElement) hubBtn.remove();
    const b = window.ui.h('button', { class: 'tb-btn', title: T('hub.title') }, window.ui.icon('layers', 'icon-lg'));
    b.addEventListener('click', open);
    hubBtn = b;
    host.appendChild(b);
  }

  window.InputHub = { open, close, pushResult, mount };
})();