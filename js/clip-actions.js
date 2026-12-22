/* 剪贴板动作面板（Ctrl+Shift+V）。
 *
 * ============ 它解决什么 ============
 * 用户复制了一张图，想标注 —— 只能先保存成文件、再打开截图工具。
 * 复制了一段 JSON，想格式化 —— 得打开工具、再粘贴一次。
 * 复制了一个网址，想 ping —— 同上。
 * 这类"我手里有这个，对它做点什么"的动作每天几十次，而路径却是
 * 「先想清楚这属于哪个工具，再去翻 103 个」。这个面板把顺序倒过来：
 * **先看内容，再给动作**。
 *
 * ============ 为什么是独立窗口而不是页面内浮层 ============
 *   · 用户可能在任何工具页里按这个键，浮层要能被任何页面复用；
 *   · 面板需要"读剪贴板 → 分析 → 显示"三步，独立窗可以不打断当前工作；
 *   · 但**打开独立窗口比页面内浮层重得多**（一个新 BrowserWindow 约
 *     200ms + 一次 IPC 往返）。所以这里用**页面内浮层**（ui.modal），
 *     只有在主窗口不可见时才退回"先显示主窗再弹浮层"。
 *
 * ============ 快捷键为什么不用 globalShortcut ============
 * globalShortcut 是**系统级**的：注册了 Ctrl+Shift+V 之后，
 * 用户在浏览器里按 Ctrl+Shift+V（Chrome 的"粘贴为纯文本"）会被我们抢走 ——
 * 那是明确的越权。所以只在这个应用窗口内响应。
 */
(function () {
  'use strict';

  function tr(key, vars, fallback) {
    try {
      const i = window.i18n;
      if (i && typeof i.t === 'function') {
        const v = i.t(key, vars);
        if (v && v !== key) return v;
      }
    } catch (e) {}
    return fallback;
  }
  function actLabel(act) {
    return tr('clipAct.act.' + act.id, null, act.label);
  }

  let modalEl = null;

  /** 取剪贴板内容：先试文本，再试图片。 */
  async function readClipboard() {
    const api = window.api;
    const Ch = window.Channels && window.Channels.CHANNELS;
    if (!api || !Ch || !Ch.CLIP) return null;
    // 文本优先：用户在文本框里复制的多数是文本
    try {
      const text = await api.invoke(Ch.CLIP.READ_TEXT);
      if (text && String(text).trim()) return { text: String(text), isImage: false };
    } catch (e) { /* 继续试图片 */ }
    try {
      const img = await api.invoke(Ch.CLIP.READ_IMAGE);
      if (img) {
        /* 图片尺寸：剪贴板通道只给 dataURL，用 Image 解出宽高。
         * 拿不到就不显示尺寸（不影响动作）。 */
        const size = await new Promise((resolve) => {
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

  async function panelOpenUrl(analysis) {
    await window.api.invoke(window.Channels.CHANNELS.SHELL.OPEN_URL, analysis.raw.url);
    close();
  }
  async function panelRevealPath(analysis) {
    await window.api.invoke(window.Channels.CHANNELS.FS.SHOW_ITEM, analysis.raw.path);
    close();
  }
  async function panelPathProps(analysis) {
    /* 属性面板没有专门的通道，用现有的 fs:stat 拼一屏基本信息 */
    await showPathProps(analysis.raw.path, modalEl);
  }
  async function panelCopyPath(actionId, analysis) {
    /* 【三个"复制为…"动作】纯文本变换，直接写剪贴板后关面板。
     * 复制完自动关：用户要的是内容，不是"已复制"的提示墙。 */
    const p = String(analysis.raw.path || '');
    let out = p;
    if (actionId === 'pathUnix') {
      /* WSL / Git Bash 都吃正斜杠。UNC 的 \\server\share 转成
       * //server/share 也合法 —— 一并处理，不做特例。 */
      out = p.replace(/\\/g, '/');
    } else if (actionId === 'pathName') {
      /* 统一走 lib/path-text.js：目录路径带结尾反斜杠时不能得到空串。 */
      out = window.PathText.basename(p);
    } else {
      /* 统一走 lib/path-text.js：C:\foo 的“所在目录”必须是 C:\，
       * 不能是盘符相对路径 C:。 */
      out = window.PathText.dirname(p) || p;
    }
    const api = window.api;
    const Ch = window.Channels && window.Channels.CHANNELS;
    await api.invoke(Ch.CLIP.WRITE_TEXT, out);
    const shown = out.length > 40 ? out.slice(0, 40) + '…' : out;
    window.ui.toast(tr('clipAct.copied', { out: shown }, '已复制：' + shown), 'success');
    close();
  }
  function panelImageData(panelClip, analysis) {
    return panelClip.dataUrl || (analysis.kind === 'base64image' ? normalizeDataUrl(panelClip.text) : '');
  }
  async function panelImagePin(panelClip, analysis) {
    /* 优先用面板已经读到的这张图：从输入中转站拖入/粘贴的图片不在
     * 系统剪贴板里，PIN_CLIPBOARD 会贴错图或直接报「剪贴板中没有图片」。
     * 只有拿不到 dataUrl 时才回退去读剪贴板。 */
    const api = window.api;
    const Ch = window.Channels.CHANNELS;
    const du = panelImageData(panelClip, analysis);
    if (du && /^data:image\//i.test(du)) await api.invoke(Ch.SNIP.FINISH, { action: 'pin', dataUrl: du });
    else await api.invoke(Ch.SNIP.PIN_CLIPBOARD);
    close();
  }
  async function panelImageSave(panelClip, analysis) {
    const api = window.api;
    const Ch = window.Channels.CHANNELS;
    const out = await api.invoke(Ch.DIALOG.SAVE, { title: tr('clipAct.saveTitle', null, '保存剪贴板图片'), defaultPath: 'clipboard.png' });
    if (!out) return;
    const du = panelImageData(panelClip, analysis);
    if (!du) { window.ui.toast(tr('clipAct.noImage', null, '没有可保存的图片'), 'error'); return; }
    const b64 = String(du).split(',')[1] || '';
    await api.invoke(Ch.FS.WRITE_FILE_B64, out, b64);
    window.ui.toast(tr('clipAct.saved', { out }, '已保存：' + out), 'success');
    close();
  }
  async function panelHashHint(analysis) {
    /* 剪贴板里本来就是哈希值，用户多半是想拿它比对某个文件。
     * 这里给一句说明而不是假装能做什么 —— 误导比不提供更糟。 */
    const algo = (analysis.raw && analysis.raw.algo) || '';
    window.ui.toast(tr('clipAct.hashHint', { algo }, '剪贴板里是 ' + algo + ' 值。用它比对文件请打开「哈希校验」工具'), 'info', 4000);
    close();
  }
  async function runPanelAction(actionId, panelClip, analysis) {
    const handlers = {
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
    /* ---- 面板自己处理的动作（不需要打开工具页） ---- */
    try {
      await handler();
    } catch (e) {
      window.ui.toast(tr('clipAct.opFail', { e: window.api.errText(e) }, '操作失败：' + window.api.errText(e)), 'error');
    }
  }
  function queueClipForTool(act, toolClip, analysis) {
    /* 【把内容送进工具页】
     * 与拖拽共用同一个交接队列（window.__pendingDrop 的兄弟）：
     * 工具页不知道面板从哪来，它只关心"有没有待处理内容"。 */
    window.__pendingClip = {
      /* 【记下目标工具】取用侧 takePendingClip 要按它过滤，见那边说明。 */
      toolId: act.tool,
      kind: analysis.kind,
      text: toolClip.isImage ? '' : String(toolClip.text || ''),
      dataUrl: panelImageData(toolClip, analysis),
      raw: analysis.raw || null,
      at: Date.now(),
    };
    close();
    try { window.App.openTool(act.tool); } catch (e) {
      /* 目标工具打不开时清掉交接队列，避免之后打开别的工具被旧内容误投。 */
      window.__pendingClip = null;
    }
  }

  /** 执行一个动作。 */
  async function runAction(actionId, clip, analysis) {
    const A = window.ClipAnalyze && window.ClipAnalyze.ACTIONS;
    const act = A && A[actionId];
    if (!act) return;
    if (!act.tool) {
      await runPanelAction(actionId, clip, analysis);
      return;
    }
    /* ---- 交给工具页 ---- */
    queueClipForTool(act, clip, analysis);
  }

  /** "abc" 这种裸 base64 补成 data URL，才能交给图片通道。 */
  function normalizeDataUrl(text) {
    const t = String(text || '').trim();
    if (/^data:image\//i.test(t)) return t;
    if (!t) return '';
    /* 按魔数猜 mime，猜不到就按 png 处理（图片通道接受 png 最稳）。
     * 渲染层只有 atob，没有 Buffer —— 这个文件是纯浏览器脚本，
     * 不是 lib/ 那种双环境模块。 */
    try {
      const bin = atob(t.replace(/\s/g, ''));
      const b0 = bin.charCodeAt(0), b1 = bin.charCodeAt(1), b2 = bin.charCodeAt(2);
      if (b0 === 0xff && b1 === 0xd8 && b2 === 0xff) return 'data:image/jpeg;base64,' + t;
      if (bin.slice(0, 4) === 'GIF8') return 'data:image/gif;base64,' + t;
      if (bin.slice(0, 4) === 'RIFF') return 'data:image/webp;base64,' + t;
    } catch (e) { /* 忽略 */ }
    return 'data:image/png;base64,' + t;
  }

  /** 路径属性：没有专门的通道，用现有的 stat + 目录列表拼一屏。 */
  async function showPathProps(p, ownerModal) {
    const api = window.api;
    const Ch = window.Channels && window.Channels.CHANNELS;
    const ui = window.ui;
    const myOwner = ownerModal === undefined ? modalEl : ownerModal;
    let st = null;
    try { st = await api.invoke(Ch.FS.STAT, p); } catch (e) { st = null; }
    /* STAT 等待期间面板可能已被 Esc/遮罩关闭，或是用户又开了别的面板：
     * 迟到的属性面板不能再凭空弹出或顶掉当前面板。 */
    if (modalEl !== myOwner) return;
    const rows = [];
    rows.push([tr('clipAct.propPath', null, '路径'), p]);
    if (st) {
      rows.push([tr('clipAct.propType', null, '类型'), st.isDir ? tr('clipAct.propDir', null, '文件夹') : tr('clipAct.propFile', null, '文件')]);
      if (!st.isDir && st.size != null) rows.push([tr('clipAct.propSize', null, '大小'), ui.fmtBytes(st.size)]);
      if (st.mtime) rows.push([tr('clipAct.propMtime', null, '修改时间'), ui.fmtDate(st.mtime)]);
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
      /* 锁的是：没有 onClose 时，Esc/点遮罩关掉后 modalEl 仍指向已销毁的
       * 实例；下一次 Ctrl+Shift+V 会走「再按一次就收起」分支，面板打不开。 */
      onClose: () => { if (modalEl === m) modalEl = null; },
      foot: [ui.btn(tr('clipAct.reveal', null, '在资源管理器打开'), 'btn-secondary', async () => {
        try { await api.invoke(Ch.FS.SHOW_ITEM, p); } catch (e) {}
      }, 'folder'), ui.btn(tr('dialog.close', null, '关闭'), 'btn-primary', () => { if (modalEl) modalEl.close(); })],
    });
    modalEl = m;
  }

  /* 读取剪贴板是异步 IPC；在它返回前 modalEl 仍是 null，连按两次会各建一个
   * 模态、后一个覆盖 modalEl，前一个成孤儿（R24-03）。 */
  let opening = false;

  function close() {
    if (modalEl) { try { modalEl.close(); } catch (e) {} modalEl = null; }
  }

  /** 显示面板。 */
  function appendClipPreview(ui, body, clip, analysis) {
    /* ---- 内容预览卡 ---- */
    const head = ui.div('clip-act-head');
    head.appendChild(ui.div('clip-act-kind', analysis.label));
    head.appendChild(ui.div('clip-act-detail', analysis.detail || ''));
    body.appendChild(head);

    if (clip && clip.isImage && clip.dataUrl) {
      const im = document.createElement('img');
      im.src = clip.dataUrl;
      im.className = 'clip-act-thumb';
      body.appendChild(im);
    } else if (analysis.kind === 'text' || analysis.kind === 'json' || analysis.kind === 'mojibake') {
      const pre = ui.div('clip-act-preview mono');
      /* 【截断要留痕】600 字是预览上限，但原来是硬切：长文本（日志、报错堆栈）
       * 正好切在一行中间，用户看不出后面还有内容，会以为剪贴板就是这些。
       * 现在补省略号与一行说明，讲清「预览多少字 / 实际多少字」。 */
      const clipText = clip && clip.text ? clip.text : '';
      pre.textContent = clipText.slice(0, 600) + (clipText.length > 600 ? '…' : '');
      body.appendChild(pre);
      if (clipText.length > 600) {
        body.appendChild(ui.div('field-hint',
          tr('clipAct.previewHint', { n: clipText.length }, '预览只显示前 600 字（全文 ' + clipText.length + ' 字）；下面的动作会用完整内容')));
      }
    } else if (analysis.kind === 'color') {
      /* 颜色值给个色块，比一行 #RRGGBB 直观 */
      const box = ui.div('clip-act-color');
      box.style.background = String((clip && clip.text) || '').trim();
      body.appendChild(box);
    }
  }
  function openEmptyClipModal(ui, body) {
    body.appendChild(ui.div('empty-tip', tr('clipAct.empty', null, '剪贴板里没有可用内容。先复制点什么再按 Ctrl+Shift+V。')));
    modalEl = ui.modal({
      title: tr('clipAct.title', null, '剪贴板动作'), width: 520, body,
      /* 同上：空剪贴板这一屏也必须清掉 modalEl，否则 Esc 关闭后
       * 快捷键只会走「收起」分支，永远弹不出下一次面板。 */
      onClose: () => { modalEl = null; },
      foot: [ui.btn(tr('dialog.close', null, '关闭'), 'btn-primary', () => close())],
    });
  }
  function appendClipActions(ui, C, body, clip, analysis) {
    /* ---- 动作按钮 ---- */
    const list = ui.div('clip-act-list');
    let firstBtn = null;
    /* 实际渲染出来的动作顺序：数字键与按钮必须一一对应，不能直接用
     * analysis.actions 的下标（其中可能有 ACTIONS 里不存在的 id 被跳过）。 */
    const shownIds = [];
    for (const id of analysis.actions) {
      const act = C.ACTIONS[id];
      if (!act) continue;
      shownIds.push(id);
      const b = ui.btn(actLabel(act), 'btn-secondary clip-act-btn', async () => {
        await runAction(id, clip || {}, analysis);
      }, act.icon);
      /* 第一个是"最推荐"的，用主色强调 */
      if (!firstBtn) { b.className = 'btn btn-primary clip-act-btn'; firstBtn = b; }
      list.appendChild(b);
    }
    body.appendChild(ui.div('clip-act-hint', tr('clipAct.hint', null, '按数字键 1-9 直接执行，Esc 关闭')));
    body.appendChild(list);

    /* ---- 数字键快捷执行 ---- */
    body.addEventListener('keydown', (e) => {
      const n = Number(e.key);
      const id = n >= 1 && n <= 9 ? shownIds[n - 1] : null;
      if (id) {
        e.preventDefault();
        runAction(id, clip || {}, analysis);
      }
    });
  }
  function showClipPanel(ui, C, clip, analysis) {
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
  async function show() {
    const ui = window.ui;
    const C = window.ClipAnalyze;
    if (!ui || !C) return;
    if (modalEl) { close(); return; }   // 再按一次就收起（开关式）
    if (opening) return;                // 读取剪贴板期间的第二次触发直接忽略

    opening = true;
    let clip;
    try {
      clip = await readClipboard();
    } catch (e) {
      /* readClipboard 目前内部会吞掉单次 IPC 失败并返回 null；这里兜的是
       * 将来改动或 Image 构造等同步异常。不能让它变成未处理 rejection，
       * 否则用户按快捷键只会看到「没反应」，控制台里才有错误。 */
      try { ui.toast(tr('clipAct.readFail', { e: window.api.errText(e) }, '读取剪贴板失败：' + window.api.errText(e)), 'error'); } catch (err) {}
      return;
    } finally {
      opening = false;                  // 只挡 IPC 往返窗口，后续同步建 DOM 不再放行第二次
    }
    const analysis = C.analyze(clip || { text: '' });
    showClipPanel(ui, C, clip, analysis);
  }

  /* ---- 快捷键绑定（窗口内，不是系统级）---- */
  function bind() {
    if (window.__clipActionsBound) return;
    window.__clipActionsBound = true;
    document.addEventListener('keydown', (e) => {
      /* Ctrl+Shift+V。
       * 【为什么不用 e.key === 'V'】大小写与输入法状态下 key 可能不同，
       * 统一的判据是 e.code === 'KeyV'。 */
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.code === 'KeyV' || e.key === 'V' || e.key === 'v')) {
        e.preventDefault();
        e.stopPropagation();
        show();
      }
    }, true);
  }

  /** 工具页取待处理内容（与拖拽的 takePending 同构）。
   *
   * 【必须按 toolId 过滤】原实现从头到尾没读过 toolId，
   * 注释却承诺「只有发起方是它时才返回」。后果：面板把内容交给工具 A，
   * A 还没来得及消费、用户先切到工具 B，B 就把内容取走了 ——
   * 与拖拽队列那边同一个缺陷（审查报告 F6）。
   * 不匹配时只返回 null、不清空队列，用户切回 A 仍能拿到。 */
  function takePendingClip(toolId, maxAge) {
    const p = window.__pendingClip;
    if (!p) return null;
    if (Date.now() - (p.at || 0) > (maxAge || 30000)) { window.__pendingClip = null; return null; }
    /* 入队时没有 toolId 的（早期形态/外部写入）保持"谁先看到谁用"。 */
    if (p.toolId && toolId && p.toolId !== toolId) return null;
    window.__pendingClip = null;
    return p;
  }

  const API = { show, bind, takePendingClip, runAction, readClipboard };
  /* 只挂 window：js/** 是纯浏览器环境（eslint 的 browser globals 里
   * 没有 module），写 UMD 尾部会被 lint 判 no-undef。
   * 需要单测的部分都在 lib/ 里（lib/clip-analyze.js、lib/sensitive.js）。 */
  if (typeof window !== 'undefined') window.ClipActions = API;
})();
