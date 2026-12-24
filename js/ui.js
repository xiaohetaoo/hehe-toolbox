/* UI 组件与工具函数库 */
(function () {
  const Channels = window.Channels;   // IPC 通道名常量（见 lib/channels.js）
  /* eslint-disable-next-line no-unused-vars -- 解构里引入了但没用到的工具函数。它们来自共享模块，整组解构是既有写法；只删某个名字会让这一行与上下游不一致，而 eslint 的 --fix 不处理这种"部分未使用"的解构。留着不影响行为。 */
  const { invoke, on, isDesktop } = window.api;
  const UiFormat = window.UiFormat;
  const { fmtBytes, fmtNum, pad2, fmtTime, fmtDate, debounce, escapeHtml, decorateToast } = UiFormat;

  /* ---------- DOM 构建 ---------- */
  function applyHAttr(el, k, v) {
    if (v == null) return;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in el && k !== 'type' && k !== 'value') { try { el[k] = v; } catch (e) { el.setAttribute(k, v); } }
    else el.setAttribute(k, v);
  }

  function appendHChildren(el, children) {
    for (const c of children.flat(Infinity)) {
      if (c == null || c === false) continue;
      if (typeof c === 'string' || typeof c === 'number') { el.appendChild(document.createTextNode(String(c))); continue; }
      if (c instanceof Node) { el.appendChild(c); continue; }
      if (typeof c === 'object' && c.style) { Object.assign(el.style, c.style); continue; }
    }
  }

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) applyHAttr(el, k, v);
    appendHChildren(el, children);
    return el;
  }
  const div = (cls, ...ch) => h('div', { class: cls }, ...ch);
  /* 【IME 组合态下按下的 Enter 不是「确认」】
   *
   * 输入框普遍是「回车即提交」（重命名、新建、搜索、命令面板、笔记）。
   * 中文 / 日文用户打拼音时，**选词那一次回车**会先给一个 keydown，
   * 浏览器在组合期间的 KeyboardEvent 带 isComposing=true（部分输入法
   * 只给 keyCode 229、key 也是 "Process"）。若只看 e.key === 'Enter'，
   * 就会出现「拼音还没选完就提交了」：重命名变成半截拼音、
   * 命令面板直接执行了当前高亮项。
   *
   * 判据两条一起看，任一命中就不当提交：
   *   · isComposing —— 标准的组合态标记
   *   · keyCode === 229 —— 老输入法 / 合成事件只给这个
   * 两条都不命中才是真回车。已有的 snip-2 里做过同样处理，这里收口成
   * 一个函数，供其余输入框复用，避免各页各写一份又漏掉一半。
   *
   * @param {KeyboardEvent} e
   * @returns {boolean}
   */
  function isEnterCommit(e) {
    if (!e || e.key !== 'Enter') return false;
    return !e.isComposing && e.keyCode !== 229;
  }
  /* 【把「长得像按钮的 div」变成真的可用键盘操作】
   *
   * 界面里大量可点击元素是 div（导航项、工具卡、首页分类、最近使用胶囊），
   * 它们只挂了 addEventListener('click')。后果很具体：
   *   · Tab 键走不到它们（div 默认不进 tab 序列）
   *   · 聚焦不到 → 回车/空格也不会有反应
   *   · 读屏软件读不出「这是个按钮」
   * 也就是说，100 个工具页对纯键盘用户是完全不可达的。
   *
   * 为什么不用 <button> 重新渲染：这些元素的内部结构（图标 + 多行文字 +
   * 右上角星标 + 绝对定位的角标）依赖当前 div 的 flex/绝对定位关系，
   * 换成 button 会继承浏览器默认的 button 样式与基线，需要重写一批 CSS，
   * 且极易碰坏现有排版。加 role + tabindex 是等效且风险低的做法。
   *
   * 【为什么不自己监听 keydown】
   * 原生 button 对 Enter / Space 的行为差异很细（Space 在 keyup 触发，
   * 且要防止页面滚动）。与其自己实现两份，不如把事件转成 click 交给
   * 已有的 handler —— 这样点击与键盘走的是**同一条代码路径**，
   * 不会出现「鼠标能用、键盘走另一条分支」的分叉。
   *
   * @param {HTMLElement} el    目标元素
   * @param {string} [label]    无障碍名称（读屏读的那句话）；缺省用元素的 title
   */
  function makeButtonLike(el, label) {
    if (!el || el.nodeType !== 1) return el;
    el.setAttribute('role', 'button');
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
    const name = label || el.getAttribute('aria-label') || el.getAttribute('title') || (el.textContent || '').trim();
    if (name) el.setAttribute('aria-label', name);
    el.addEventListener('keydown', (e) => {
      // 只处理从自身发出的按键；子元素里的输入框不该被这里拦
      if (e.target !== el) return;
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
        // 阻止 Space 的默认翻页行为，否则按下空格页面会跳一下
        e.preventDefault();
        el.click();
      }
    });
    return el;
  }
  /* 给一组元素补上可见的焦点环类名（具体样式在 app.css）。
   * 单独一个函数是为了让「哪些元素支持键盘」这件事在一处可查。 */
  function focusable(el) {
    if (el && el.nodeType === 1) el.classList.add('kb-focusable');
    return el;
  }
  const icon = (name, cls) => { const t = h('span'); t.innerHTML = window.iconSvg(name, cls); return t.firstChild; };
  const iconLg = (name, cls) => { const t = h('span'); t.innerHTML = window.iconSvgLg(name, cls); return t.firstChild; };

  /* ---------- 格式化（实现见 lib/ui-format.js） ---------- */
  /* ui.js 是最底层的组件库，加载早于 app.js，拿不到那边的 T()。
   * 这里自己包一层：i18n 还没加载时回退到传入的中文默认值，
   * 保证组件库单独被引用（或加载顺序异常）时也不会抛错、不显示空白。 */
  const TT = (key, fallback) => {
    try {
      if (window.i18n && window.i18n.t) {
        const v = window.i18n.t(key);
        // t() 找不到键时会原样返回键名，这时用 fallback 更可读
        return (v && v !== key) ? v : fallback;
      }
    } catch (e) {}
    return fallback;
  };
  /* 带插值的版本：{n}/{size} 这类占位符必须走 i18n.t(key, vars)。 */
  const TV = (key, vars, fallback) => {
    try {
      if (window.i18n && window.i18n.t) {
        const v = window.i18n.t(key, vars);
        return (v && v !== key) ? v : fallback;
      }
    } catch (e) {}
    return fallback;
  };

    /* ---------- Toast ---------- */
  let toastBox = null;
  /* 非字符串输入（Error / 抛出的字符串 / 普通对象）统一成可读文本；全空时落到 common.opFailed */
  const toastText = (m) => (typeof m === 'string' && m) || (m && m.message) || (m != null && typeof m !== 'object' && String(m)) || TT('common.opFailed', '操作失败');
  function toast(msg, type, ms) { if (type === undefined) type = 'info'; if (ms === undefined) ms = 2000;
    const text = toastText(msg);
    /* 切语言会 body.innerHTML='' 整壳重建，缓存的 toastBox 成游离节点、提示不显示；每次用前确认仍在文档上 */
    if (!toastBox || !toastBox.isConnected) {
      toastBox = div('toast-container');
      toastBox.setAttribute('role', 'status');
      toastBox.setAttribute('aria-live', 'polite');
      toastBox.setAttribute('aria-atomic', 'false');
      document.body.appendChild(toastBox);
    }
    const iconName = type === 'success' ? 'check' : type === 'error' ? 'x' : type === 'warn' ? 'alert' : 'info';
    const t = div(`toast toast-${type}`, icon(iconName), h('span', null, text));
    /* 错误用 alert 立即播报，其余走容器的 polite（R24-39）。 */
    ms = decorateToast(t, type, text, ms, copyText);
    toastBox.appendChild(t);
    setTimeout(() => { t.classList.add('leaving'); setTimeout(() => t.remove(), 260); }, ms);
  }

  /* ---------- 弹窗 ---------- */
  /* 记录当前打开的遮罩层。
   * 切换界面语言会整壳重建（document.body.innerHTML = ''），
   * 那时如果正有确认弹窗开着，它的 promise 会永远悬着——
   * 调用方的 await 卡死，后续代码一行都不执行，且没有任何报错。
   * 所以重建前要主动把它们按「取消」收场。 */
  let openOverlays = new Set();

  /* 【堆叠顺序：openOverlays 是插入有序的 Set，最后进来的就是最上层】
   * Escape 只允许关掉最上面那一层。若所有层同时响应，用户按一次 Esc
   * 会把底下的弹窗一起关掉 —— 那些弹窗背后的操作可能还没完成。 */
  function topOverlay() {
    let last = null;
    for (const e of openOverlays) last = e;
    return last;
  }
  /* 【Escape 必须能关弹窗】
   * 原来 modal() 只注册了「点 ×」和「点遮罩」两种关闭方式。而项目里
   * 每个辅助窗口（pin / ruler / snip）和主搜索框都处理了 Escape，
   * 唯独弹窗没有 —— 破坏性操作的二次确认（删除文件、关机、目录搬家）
   * 只能靠鼠标取消，键盘用户按下 Esc 毫无反应。
   * 监听挂在 document 上：焦点可能在遮罩外的任意控件上。 */
  function onModalKeydown(e) {
    if (e.key !== 'Escape') return;
    const top = topOverlay();
    if (!top) return;
    e.preventDefault();
    e.stopPropagation();
    top.close();
  }
  let modalKeyBound = false;
  function bindModalKeys() {
    if (modalKeyBound) return;
    modalKeyBound = true;
    document.addEventListener('keydown', onModalKeydown, true);
  }

  /* 【danger 参数已移除】
   * 它曾经是个空分支（`if (danger) { // 主按钮标红由调用方构造 }`），
   * 什么都不做却让读者以为漏了实现。真正决定按钮样式的是 confirmBox
   * 自己（它给 ok 按钮加 btn-danger），modal 不需要知道危险与否。 */
  /** @param {{title?: any, body?: any, foot?: any, width?: any, onClose?: Function}} opts */ function modal({ title, body, foot, width, onClose }) {
    const mask = div('modal-mask');
    const m = div('modal');
    if (width) m.style.width = typeof width === 'number' ? width + 'px' : width;
    const bodyEl = div('modal-body');
    if (typeof body === 'function') body(bodyEl, m); else if (body) bodyEl.appendChild(body);
    /* 读屏器需要知道这是一个模态对话框、标题是什么（R24-38）。 */
    const titleId = nextId('modal-title');
    const closeBtn = div('modal-close', icon('x'));
    makeButtonLike(closeBtn, TT('dialog.close', '关闭'));
    const head = div('modal-head', h('span', { id: titleId }, title), closeBtn);
    m.setAttribute('role', 'dialog');
    m.setAttribute('aria-modal', 'true');
    m.setAttribute('aria-labelledby', titleId);
    const opener = /** @type {HTMLElement|null} */ (document.activeElement);
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      openOverlays.delete(entry);
      mask.remove();
      /* 关闭后把焦点还给打开它的那个控件；控件已被重建时跳过。 */
      try { if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus(); } catch (e) {}
      onClose && onClose();
    };
    const entry = { close };
    openOverlays.add(entry);
    closeBtn.addEventListener('click', close);
    /* mousedown 而非 click：选字后松手落在遮罩上，click 会误关弹窗；只认主键。 */
    mask.addEventListener('mousedown', (e) => { if ((e.button === undefined || e.button === 0) && e.target === mask) close(); });
    /* 轻量 Tab 循环：不让焦点跑到遮罩后面的页面上。 */
    m.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const nodes = Array.from(m.querySelectorAll('button, [tabindex]:not([tabindex="-1"]), input, select, textarea, a[href]'))
        .filter((n) => !n.disabled && n.offsetParent !== null);
      if (!nodes.length) return;
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && (document.activeElement === first || document.activeElement === m)) { e.preventDefault(); last.focus(); }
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
    const firstBtn = m.querySelector('button, input, textarea');
    if (firstBtn) firstBtn.focus(); else m.focus();
    return { close, el: m, body: bodyEl };
  }
  function confirmBox({ title, message, danger, okText, cancelText }) { if (danger === undefined) danger = false;
    /* 默认文案必须在此处求值（不能写在参数默认值里）：参数默认值在**定义**
     * 时就绑定了，切语言后不会跟着变。 */
    const ttl = title != null ? title : TT('dialog.confirmTitle', '确认操作');
    const okT = okText != null ? okText : TT('dialog.ok', '确定');
    const cancelT = cancelText != null ? cancelText : TT('dialog.cancel', '取消');
    return new Promise((resolve) => {
      let done = false;
      const okBtn = h('button', { class: danger ? 'btn btn-danger' : 'btn btn-primary', onclick: () => { done = true; md.close(); resolve(true); } }, okT);
      const cancelBtn = h('button', { class: 'btn btn-secondary', onclick: () => { done = true; md.close(); resolve(false); } }, cancelT);
      const md = modal({
        title: ttl, onClose: () => { if (!done) resolve(false); },
        // pre-wrap：message 里的 \n 要能真正换行，否则多行提示会被压成一长段
        body: (b) => { b.appendChild(h('div', { style: { userSelect: 'text', whiteSpace: 'pre-wrap' } }, message)); },
        foot: [cancelBtn, okBtn]
      });
    });
  }
  function alertBox(message, title) { if (title === undefined) title = TT('dialog.alertTitle', '提示');
    /* 【兼容误传对象，并且必须吵一声】
     * 真实缺陷：js/tools/file-tools.js 里曾两处把配置对象当第一个实参传进来
     * （形如 alertBox 后面跟一个左花括号，里面是 title 与 message 两个字段）。
     * 对象被当作 message 交给 h('div', null, message)，而 h 的子节点只认
     * 字符串/数字/Node/带 style 的对象，普通对象直接丢弃 —— 弹出来是
     * 标题「提示」+ 正文空白。讽刺的是那两处的注释正写着「失败原因必须可见」。
     *
     * 调用点已改对，但这里再挡一层：别人（或未来的我）按配置对象写也不会
     * 得到一个空白框，而且 console.warn 会把调用方点名出来 —— 空白框本身
     * 是无声的，没有任何线索能指回是哪次调用。
     * 注意：只认带 message 字段的对象，避免把真的想显示对象字面量的调用误改。 */
    if (message && typeof message === 'object' && !Array.isArray(message)
        && typeof message.message === 'string') {
      if ((title === '提示' || title === 'Notice') && typeof message.title === 'string' && message.title) title = message.title;
      const wrong = message;
      console.warn('alertBox 收到配置对象，已按 alertBox(message, title) 兼容处理：', wrong.title || '(无标题)');
      message = wrong.message;
    }
    /* pre-wrap：失败明细是多行的（每个文件一行的 原因：…），没有它整段会被
     * 压成一长条，横着读几十个文件根本对不上号。confirmBox 里同样的处理。 */
    /* 【关闭必须走 modal 给的 close()，不能 closest('.modal-mask').remove()】
     * 直接 remove 只把节点摘掉，openOverlays 里那条记录还留着 ——
     * 于是它成了"幽灵遮罩"：之后按 Escape 时 topOverlay() 取到的是它，
     * close() 里 mask.remove() 对已脱离文档的节点无害，但真正该关的
     * 下一层弹窗要按两次 Esc 才轮得到。
     * 用 foot 里注入的 md.close 保证两条路径收口到同一处。 */
    let mdRef = null;
    const box = modal({
      title,
      body: (b) => b.appendChild(h('div', { style: { userSelect: 'text', whiteSpace: 'pre-wrap' } }, message)),
      foot: [h('button', { class: 'btn btn-primary', onclick: () => mdRef.close() }, TT('dialog.ack', '知道了'))]
    });
    mdRef = box;
    return box;
  }
  /* eslint-disable-next-line no-shadow -- 内层变量与外层同名。内层在该作用域内立即被覆盖赋值，不存在"想读外层却读到内层"的路径；改名会让局部代码与上下游脱节。已逐行确认无语义影响。 */
  function promptBox({ title, label, value, placeholder, okText }) { if (label === undefined) label = ''; if (value === undefined) value = ''; if (placeholder === undefined) placeholder = '';
    // 同 confirmBox：默认文案必须运行时取，否则切语言后不跟随
    if (okText == null) okText = TT('dialog.ok', '确定');
    return new Promise((resolve) => {
      let result = null;
      const input = h('input', { class: 'input', value, placeholder, style: { width: '100%' } });
      const ok = h('button', { class: 'btn btn-primary', onclick: () => { result = input.value; md.close(); } }, okText);
      const md = modal({
        title, onClose: () => resolve(result),
        body: (b) => { if (label) b.appendChild(h('div', { style: { marginBottom: '8px' } }, label)); b.appendChild(input); },
        foot: [h('button', { class: 'btn btn-secondary', onclick: () => md.close() }, TT('dialog.cancel', '取消')), ok]
      });
      input.addEventListener('keydown', (e) => { if (isEnterCommit(e)) ok.click(); });
    });
  }

  /* ---------- 剪贴板 ---------- */
  async function copyText(text) {
    try {
      if (isDesktop) await invoke(Channels.CHANNELS.CLIP.WRITE_TEXT, text);
      else await navigator.clipboard.writeText(text);
      toast(TT('common.copied', '已复制'), 'success', 1200);
      return true;
    } catch (e) { toast(TT('dialog.copyFailPrefix', '复制失败：') + window.api.errText(e), 'error'); return false; }
  }

  /* ---------- 表格（实现见 lib/ui-table.js） ---------- */
  const UiTable = window.UiTable;
  function renderTable(opts) { return UiTable.renderTable({ h, div, TT, NodeCtor: Node }, opts); }

  /* ---------- 开关 ---------- */
  /* 【开关必须是键盘可达的】
   * 它是个 div + click 监听，默认：
   *   · Tab 走不到（div 不进 tab 序列）→ 键盘用户够不着任何开关
   *   · 读屏软件读不出「这是个开关、现在开着还是关着」
   * 而设置页所有行为开关（开机自启、关闭到托盘、高危功能那一整屏）都用它。
   *
   * 用 role="switch" + aria-checked 而不是 role="button"：
   * 读屏会念「开关，已开启」，比「按钮」准确。
   * 空格键切换是 role=switch 的约定行为；Enter 不作为切换键
   * （那是 button 的约定，混用会让用户按回车意外打开高危功能）。
   *
   * @param {boolean} checked 初始状态
   * @param {(v:boolean)=>void} onChange 切换回调
   * @param {string} [label] 无障碍名称；缺省时由调用方后续用 aria-label 补
   */
  function switchEl(checked, onChange, label) {
    const s = div('switch' + (checked ? ' on' : ''));
    s.setAttribute('role', 'switch');
    s.setAttribute('tabindex', '0');
    s.setAttribute('aria-checked', checked ? 'true' : 'false');
    if (label) s.setAttribute('aria-label', label);
    const toggle = () => {
      /* 被 setDisabled 禁用时，点击/空格都不该有任何反应。
       * 判据放在这里而不是摘监听器：反复禁用/启用后摘挂容易漏挂。 */
      if (s.__disabled) return;
      s.classList.toggle('on');
      const nowOn = s.classList.contains('on');
      /* 【aria-checked 必须跟着状态走】否则读屏软件的播报与实际状态
       * 永远停在初始值，用户会以为开关没响应。 */
      s.setAttribute('aria-checked', nowOn ? 'true' : 'false');
      onChange && onChange(nowOn);
    };
    s.addEventListener('click', toggle);
    s.addEventListener('keydown', (e) => {
      if (e.key === ' ' || e.key === 'Spacebar') {
        /* 必须 preventDefault：空格默认会滚动页面，
         * 用户按一下开关、整个设置页往下跳一屏。 */
        e.preventDefault();
        toggle();
      }
    });
    s.set = (v) => {
      s.classList.toggle('on', !!v);
      s.setAttribute('aria-checked', v ? 'true' : 'false');
    };
    /* 【setDisabled：禁用而不是隐藏】
     * 用在「本机没有可用硬件编码器」这类场景：开关留着可见，用户能看出
     * 这个功能存在、也能看出当前不可用；直接隐藏会让人以为功能不存在。
     *
     * 三个动作缺一不可：
     *   · disabled 类（视觉变灰，CSS 里 pointer-events:none）
     *   · tabindex=-1（键盘不能再 Tab 到它，否则读屏用户会读到"不可用"却仍能按）
     *   · aria-disabled（读屏软件要能播报出禁用状态，只靠 disabled 类它读不到） */
    s.setDisabled = (v) => {
      const off = !!v;
      s.classList.toggle('disabled', off);
      s.setAttribute('tabindex', off ? '-1' : '0');
      s.setAttribute('aria-disabled', off ? 'true' : 'false');
      /* 事件监听不摘除，而是用标志位挡住：
       * 摘了再挂容易在反复禁用/启用后漏挂（本项目有过这类回归）。
       * toggle 里检查这个标志即可。 */
      s.__disabled = off;
    };
    return s;
  }

  /* 拖拽区、文件列表与文件选择器已拆到 js/ui-files.js（R415）；这里只注入共享基础能力。 */
  const filesApi = window.UiFiles && window.UiFiles.createFiles({ Channels, TT, TV, div, fmtBytes, h, iconLg, invoke, modal, toast });
  if (!filesApi) throw new Error('UiFiles 未加载');
  const { dropzone, fileList, filePicker, expandDroppedPaths, expandNotice } = filesApi;

  /* ---------- 迷你折线图 ---------- */
  /** @param {HTMLCanvasElement} canvas @param {{max?: number, fill?: boolean, color?: string}} [opts] */ function lineChart(canvas, { max = 100, fill = true, color } = {}) {
    const ctx = window.Canvas2d.get(canvas);
    function draw(data, opts = {}) {
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth, hh = canvas.clientHeight;
      if (!w || !hh) return;
      canvas.width = w * dpr; canvas.height = hh * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, hh);
      const cs = getComputedStyle(document.documentElement);
      const c = color || cs.getPropertyValue('--primary').trim() || '#165DFF';
      const border = cs.getPropertyValue('--border').trim() || '#E5E6EB';
      const textC = cs.getPropertyValue('--text-3').trim() || '#86909C';
      // grid
      ctx.strokeStyle = border; ctx.lineWidth = 1; ctx.font = '10px sans-serif'; ctx.fillStyle = textC;
      const yMax = opts.max != null ? opts.max : max;
      for (let i = 0; i <= 4; i++) {
        const y = (hh - 18) * (i / 4) + 2;
        ctx.beginPath(); ctx.moveTo(28, y); ctx.lineTo(w - 4, y); ctx.stroke();
        ctx.fillText(String(Math.round(yMax * (1 - i / 4))), 2, y + 3);
      }
      if (!data || data.length < 2) return;
      const step = (w - 36) / (data.length - 1);
      const py = (v) => 2 + (hh - 18) * (1 - Math.min(v, yMax) / yMax);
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

  /* ---------- 通用小部件 ---------- */
  /* 进度条。
   * 【为什么 set() 要自己算时间而不是让调用方传】
   * 调用方只知道自己处理到第几项（set(37)），不知道总耗时——
   * 而「还要等多久」必须由进度条自己按速率推算：拿第一次 set 到现在的
   * 时间差 ÷ 已完成百分比 = 预估总时长。
   *
   * 【为什么要等一会儿才显示剩余时间】
   * 刚开始的几项耗时波动极大（第一张图可能因为解码预热慢 3 倍），
   * 此时推算出来的"还要 8 分钟"通常离谱，显示它只会误导。
   * 所以：进度 < 8% 或样本不足 3 个时不显示，宁可不显示也别瞎猜。
   *
   * 【保留旧接口】
   * 原先是 { el, set, hide, show }，40 多处调用只用了 set(pct)。
   * 这里全部保持兼容，只是多了一个可选的文字节点。 */
  function progressEl() {
    const p = div('progress', div('progress-fill'));
    p.style.width = '160px';
    const label = h('span', { class: 'progress-eta' }, '');
    label.style.display = 'none';
    /* 【把剩余时间塞进 el 自己里面，而不是要求 15 个调用点各改一行】
     * 那些调用点统一是 `div('form-row', startBtn, prog.el, status)`，
     * 只放了进度条本身。如果 etaEl 是独立节点，就得逐个改成 prog.el + prog.etaEl，
     * 15 处改动、漏一处就是"这个工具永远不显示剩余时间"。
     * 包进 el 内部则所有调用点自动获得这个能力，且不改变 el 的尺寸语义
     * （外面包一层 inline-flex，宽度仍由 inner 的 160px 决定）。 */
    const wrap = h('span', { class: 'progress-wrap' }, p, label);
    let startedAt = 0;
    let samples = 0;
    /* 【跨次运行必须复位，否则第二轮的「剩余时间」整轮偏大】
     * 原实现只在 startedAt 为 0 时记起点，而 startedAt 一旦写上就再没人清零。
     * 于是一个进度条被同一个工具复用两次时（点「开始」→ 完成 → 再点「开始」），
     * 第二轮 elapsed 里含着上一轮的全部耗时：
     *   真实这轮 10 秒跑到 50% → 理应「还剩约 10 秒」；
     *   实际 elapsed 是 120 秒 → 显示「还剩约 2 分钟」。
     * 进度越靠前偏得越狠，而用户完全无从判断它为什么这么慢。
     *
     * 判据取两条，任一成立即视为新一轮：
     *   · 上次已经到过 100%（正常跑完）
     *   · 这次的值比上次小（调用方手动把进度拨回去重新开始）
     * 两条都是"事件层面明确的新一段"，不需要调用方额外声明，
     * 所以 40 多个调用点一个都不用改 —— 这正是修在组件里的理由。 */
    let lastPct = -1;
    let finished = false;
    return {
      el: wrap,
      etaEl: label,
      set(pct) {
        const n = Number(pct), v = Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
        p.firstChild.style.width = v + '%';
        if (finished || (lastPct >= 0 && v < lastPct)) {
          startedAt = 0; samples = 0; finished = false;
        }
        lastPct = v;
        // 首次调用记为起点；之后按速率推算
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
      hide() { wrap.style.display = 'none'; label.style.display = 'none'; },
      show() { wrap.style.display = ''; p.style.display = ''; p.firstChild.style.width = '0%'; startedAt = 0; samples = 0; finished = false; lastPct = -1; label.style.display = 'none'; }
    };
  }
  /* 把毫秒说成人话。刻意只保留一个量级：
   * 「约 1 分 30 秒」比「1 分 29.7 秒」更好读，也避免数字频繁跳动。 */
  function fmtDuration(ms) {
    const s = Math.round(ms / 1000);
    if (s < 5) return TT('duration.soon', '即将完成');
    if (s < 60) return TV('duration.sec', { n: s }, '约 ' + s + ' 秒');
    const m = Math.round(s / 60);
    if (m < 60) return TV('duration.min', { n: m }, '约 ' + m + ' 分钟');
    const hh = Math.floor(m / 60);
    return TV('duration.hour', { h: hh, m: m % 60 }, '约 ' + hh + ' 小时 ' + (m % 60) + ' 分');
  }
  function loadingBlock(text = TT('common.loading', '加载中…')) { return div('loading-block', h('span', { class: 'spinner' }), text); }
  function fieldRow(label, control, hint) {
    const row = div('form-row');
    /* label 与控件互绑：包装型控件取内部第一个可聚焦元素（R24-39）。 */
    const target = control && control.nodeType === 1
      ? (control.matches('input, select, textarea') ? control : control.querySelector('input, select, textarea'))
      : null;
    let labelEl = null;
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
  /* 【按钮文本必须单独包一层 span】
   * 之前是 h('button', {...}, icon(iconName), text) —— 文本作为**裸文本节点**塞进去。
   * 于是想换文案的地方只能 `btn.textContent = '新文案'`，而那会清掉整个子节点列表，
   * 连左边那个 svg 图标一起干掉：图标闪烁一次就永久消失了。
   * 实际踩到的：文本编解码那 5 个「编码/解码」切换按钮，
   * 初始有图标，点一下变成纯文字。
   *
   * 包一层 .btn-label 之后，改文案写成 `b.querySelector('.btn-label').textContent = x`
   * 即可保住图标。不叫 span 是为了 querySelector 能稳定命中
   * （按钮里可能还有别的 span，比如 .icon 本身）。
   *
   * 注意：文本为空的按钮（纯图标按钮）不生成这个 span，
   * 否则 flex gap 会多出一个 0 宽的元素，把图标挤偏。 */
  function btn(text, cls, onClick, iconName) {
    const b = h('button', { class: 'btn ' + (cls || 'btn-primary'), onclick: onClick }, iconName ? icon(iconName) : null);
    const label = text == null ? '' : String(text);
    if (label) b.appendChild(h('span', { class: 'btn-label' }, label));
    return b;
  }
  /* 双栏转换布局 */
  function convertLayout({ inputLabel = TT('pane.input', '输入内容'), outputLabel = TT('pane.output', '转换结果'), btnText = TT('pane.convert', '转换'), btnIcon = 'arrow-right', realtime = false, onConvert, height }) {
    const root = div('');
    const leftHead = div('pane-head', h('span', null, inputLabel), h('span', { class: 'pane-count' }, ''));
    const clearBtn = h('button', { class: 'btn btn-text btn-sm', onclick: () => { ta.value = ''; update(); fire(); } }, TT('list.clear', '清空'));
    leftHead.appendChild(div('pane-actions', clearBtn));
    const ta = h('textarea', { class: 'pane-ta', placeholder: TT('pane.placeholderIn', '请输入内容…') });
    if (height) ta.style.minHeight = height + 'px';
    const rightHead = div('pane-head', h('span', null, outputLabel));
    const copyBtn = h('button', { class: 'btn btn-text btn-sm', onclick: () => out.value && copyText(out.value) }, TT('common.copy', '复制'));
    rightHead.appendChild(div('pane-actions', copyBtn));
    const out = h('textarea', { class: 'pane-ta readonly', readonly: true, placeholder: TT('pane.placeholderOut', '结果将显示在这里…') });
    if (height) out.style.minHeight = height + 'px';
    const mid = div('split-mid');
    if (!realtime) {
      mid.appendChild(btn(btnText, 'btn-primary btn-lg', () => fire(), btnIcon));
    }
    const leftWrap = div('', leftHead, ta);
    const rightWrap = div('', rightHead, out);
    const pane = realtime
      ? div('split-pane no-btn', leftWrap, rightWrap)
      : div('split-pane', leftWrap, mid, rightWrap);
    root.appendChild(pane);
    const errTip = div('field-err', '');
    errTip.style.display = 'none';
    root.appendChild(errTip);
    function update() { leftHead.querySelector('.pane-count').textContent = ta.value ? TV('pane.chars', { n: ta.value.length }, `${ta.value.length} 字符`) : ''; }
    function fire() {
      errTip.style.display = 'none';
      try {
        const r = onConvert(ta.value);
        out.value = r == null ? '' : String(r);
      } catch (e) {
        out.value = '';
        /* 【过一层人话】这里冒上来的是 onConvert 没自己捕获的意外异常，
         * atob / TextDecoder 抛的都是英文原文（"Failed to execute 'atob' …"）。
         * errText 认得出就给中文归因 + 建议，认不出原样返回 —— 不会更差。 */
        errTip.textContent = '⚠ ' + window.api.errText(e);
        errTip.style.display = 'block';
      }
    }
    ta.addEventListener('input', () => { update(); if (realtime) fire(); });
    update();
    return { el: root, input: ta, output: out, fire, setInput(v) { ta.value = v; update(); fire(); } };
  }
  function kvGrid(pairs) {
    const grid = h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: '12px' } });
    for (const [k, v] of pairs) {
      const val = v == null || v === '' ? '-' : (v instanceof Node ? v : String(v));
      /* 【标签用 --text-2 而不是 --text-3】k 是「主机名」「IPv4 地址」这类字段名，
       * 用户靠它理解下面那行值是什么 —— 12px + --text-3（3.24:1）读起来吃力。
       * 实测全量扫描这一处占 14 处。值本身已用 --text-1（16:1），层级区分足够。 */
      grid.appendChild(div('',
        h('div', { style: { fontSize: '12px', color: 'var(--text-2)' } }, k),
        h('div', { style: { fontSize: '14px', color: 'var(--text-1)', marginTop: '2px', wordBreak: 'break-all', userSelect: 'text' } }, val)));
    }
    return grid;
  }
  function placeholder(iconName, title, desc) {
    return div('placeholder-box', iconSvgBox(iconName, 44), h('h3', null, title), h('p', null, desc));
  }
  function iconSvgBox(name, size) {
    const t = h('div');
    t.innerHTML = window.iconSvg(name).replace('class="icon "', `class="icon" style="width:${size}px;height:${size}px"`);
    return t.firstChild || t;
  }

  /* 生成不重复的本地 id。
   * 【为什么不用纯 Date.now()】同一毫秒内连续添加两条会得到相同 id：
   * 快捷启动「删除」按 id 查找，撞号就会删错项；命令收藏同理。
   * 时间戳 + 进程内自增序号即可彻底避免（无需引入 uuid 依赖）。 */
  let _idSeq = 0;
  function nextId(prefix) {
    return String(prefix || '') + Date.now() + '-' + (++_idSeq);
  }

  /* 整壳重建（切换界面语言）前调用：
   * 1) 把还开着的弹窗按「取消」收场，避免它们的 promise 永远悬着；
   * 2) 丢弃 toast 容器引用，下次 toast() 会挂到新 body 上。
   * 幂等，重建前后都能安全调用。 */
  function resetShellForRebuild() {
    for (const entry of [...openOverlays]) {
      try { entry.close(); } catch (e) { console.warn('modal close', e); }
    }
    openOverlays = new Set();
    toastBox = null;
  }

  /* 防重入的**统一收口**。
   *
   * 【为什么要这个助手】
   * 工具页的异步按钮普遍是「先置 running = true，跑完在 finally 里复位」。
   * 但中间那些「提前 return」的校验分支（没选文件、没填密码、
   * 在保存对话框点取消、没装 FFmpeg……）如果忘了复位，
   * running 就永远停在 true —— 按钮彻底没反应，只有切页重建才恢复。
   * 这类 bug 一共出现过 7 次，全是逐处手写造成的差异。
   *
   * 用法：
   *   const start = guard(() => { flag = true; ...; flag = false; });
   * 或者帮它管标志本身：
   *   const start = guard(async () => { ...业务... }, {
   *     before: () => { goBtn.disabled = true; },
   *     after:  () => { goBtn.disabled = false; },
   *   });
   *
   * 无论中间怎么 return、抛异常，after 与状态复位都保证执行，
   * 而且并发的第二次点击会被直接挡掉（不用调用方自己写 if (running) return）。
   */
  function guard(fn, opts) {
    const o = opts || {};
    /* opts.state 允许同一工具页的多个按钮共用一个闭包（R24-30）：
     * 旧实现每个 guard() 自带独立 busy，四个 PDF 操作可两两并发。 */
    const state = (o.state && typeof o.state === 'object') ? o.state : { busy: false };
    return async function guarded(...args) {
      if (state.busy) return;              // 防重入：真正并发时挡住第二次
      state.busy = true;
      try {
        if (typeof o.before === 'function') o.before();
        return await fn.apply(this, args);
      } finally {
        state.busy = false;                // 关键：任何 return / throw 都会走到这里
        try { if (typeof o.after === 'function') o.after(); } catch (e) { console.warn('guard after', e); }
      }
    };
  }

  window.h = h; // 全局 DOM 构建函数，供所有工具直接使用
  // 全局兜底：工具文件即使遗漏解构也能直接使用这些助手
  Object.assign(window, { h, div, isEnterCommit, icon, iconLg, btn, toast, copyText, fmtBytes, fmtNum, fmtTime, fmtDate, pad2, debounce, escapeHtml, renderTable, switchEl, dropzone, fileList, filePicker, lineChart, progressEl, loadingBlock, fieldRow, convertLayout, kvGrid, placeholder, modal, confirmBox, alertBox, promptBox, nextId, guard });
  window.ui = { h, div, isEnterCommit, icon, iconLg, makeButtonLike, focusable, expandDroppedPaths, expandNotice, fmtBytes, fmtNum, fmtTime, fmtDate, pad2, debounce, escapeHtml, toast, modal, confirmBox, alertBox, promptBox, copyText, renderTable, switchEl, dropzone, fileList, filePicker, lineChart, progressEl, loadingBlock, fieldRow, btn, convertLayout, kvGrid, placeholder, nextId, resetShellForRebuild, guard };
})();
