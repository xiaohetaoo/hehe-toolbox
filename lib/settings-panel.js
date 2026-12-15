'use strict';
/* 设置页：六个分区 + 关于页 + 崩溃报告区（从 js/app.js 拆出）。

 * ============ 依赖怎么传的 ============
 * 分三类，每类都有明确理由：
 *
 * ① 局部状态，跟着搬 —— drawToken / focusDangerCap
 *    用 AST 核实过：设置页外没有任何代码引用它们（除了各自的声明行）。
 *    声明一起搬进来，函数体一个字都不用改。
 *
 * ② 跨域状态，同名形参 + setter —— settingsSection / currentAccent / lang
 *    它们被设置页外的地方读写（renderContent 读分区、setAccent 写主题色、
 *    applyLang 写语言）。模块内以同名形参接收，所以**读取的写法完全不用改**；
 *    只有 settingsSection 的赋值要改成调用注入的 setter。
 *    为什么不传值：绘制是异步的，快照会让防竞态令牌比对永远相等。
 *
 * ③ 不可变依赖，直接注入 —— T / Channels / state / Prefs 等 17 个
 *
 * ============ 为什么不重新生成代码 ============
 * 前 4 次尝试都用「重新拼装整个文件」的方式（重新生成解构块、JSDoc、
 * 重新缩进、包裹 UMD），每次都踩不同的坑：解构块被二次替换、
 * JSDoc 吞进注释、自声明函数与注入项撞车。而这台机器上没有
 * escodegen 之类的代码生成器 —— 手写 printer 是另一个工程。
 *
 * 这次改成「按行号切割 + 只在必须改的行上做行内替换」：
 * 函数体**原样保留**，格式与注释一个字符都不动。改动面从
 * "重新生成 900 行"缩到"替换 3 行赋值"。
 */

/* 【UMD 双环境导出】浏览器挂 win.SettingsPanel，Node 用 module.exports。
 * 只写 module.exports 会让浏览器报 "module is not defined" → 整页白屏。 */
(function (root) {
/** 【window 的类型声明在 js/ 下，lib/ 里看不到】用 any 别名取，
 * 与 lib/ 下其他双环境模块的写法一致（它们要么不碰 window，
 * 要么在注释里说明为什么需要断言）。 */
/** @type {any} */
const win = (typeof window !== 'undefined') ? window : {};

/**
 * @param {{T: any, Channels: any, state: any, render: any, applyLang: any,
 *   applyLangLabels: any, KEEPALIVE_MIN: any, KEEPALIVE_MAX_LIMIT: any,
 *   applyKeepAliveLimit: any, Prefs: any, MN: any, changeTheme: any,
 *   ACCENTS: any, setAccent: any, refresh: any, showView: any,
 *   makeButtonLike: any, invoke: any, isDesktop: any, on: any,
 *   div: any, iconLg: any, h: any, icon: any,
 *   toast: any, switchEl: any, btn: any, confirmBox: any,
 *   requestAnimationFrame: any, fmtBytes: any,
 *   settingsSectionGetter: Function, settingsSectionSetter: Function,
 *   currentAccentGetter: Function, langGetter: Function}} ctx
 */
function register(ctx) {
  const {
    T, Channels, state, render,
    applyLang, applyLangLabels, KEEPALIVE_MIN, KEEPALIVE_MAX_LIMIT,
    applyKeepAliveLimit, Prefs, MN, changeTheme,
    ACCENTS, setAccent, refresh, showView,
    makeButtonLike, invoke, isDesktop, on,
    div, iconLg, h, icon,
    toast, switchEl, btn, confirmBox,
    requestAnimationFrame, fmtBytes,
    settingsSectionGetter, settingsSectionSetter,
    currentAccentGetter, langGetter,
  } = ctx;

  /* 【局部状态，跟着设置页搬过来】AST 核实：设置页外无引用。
   *   drawToken      —— 防竞态令牌：先 ++token 拿号码，异步回来比对是否过期
   *   focusDangerCap —— 危险操作面板要聚焦的项 */
  let drawToken = 0;
  let focusDangerCap = null;
  /* 「关于」分区的活动清理器：分区切换会整块重画 body，旧订阅必须先退掉；
   * 页面真正离开时再由 App.onCleanup 统一收尾。两者共用同一份最新闭包。 */
  let aboutCleanupLive = null;
  let aboutCleanupRegistered = false;
  /* 分区切换与页面离开共用：只清理当前关于分区还挂着的那一组订阅。 */
  function cleanupAboutSection() {
    const fn = aboutCleanupLive;
    aboutCleanupLive = null;
    if (!fn) return;
    try { fn(); } catch (e) { /* 旧订阅已失效 */ }
  }
  /* 【跨域状态的本地副本】它们是 getter 注入的，因为传值只是快照 ——
   * 绘制是异步的，快照会让"切了标签但内容不变"。每次绘制前先同步一次。 */
  let settingsSection = 'general';
  let currentAccent = '';
  let lang = 'zh';
  function syncCrossState() {
    settingsSection = settingsSectionGetter();
    currentAccent = currentAccentGetter();
    lang = langGetter();
  }
  function renderSettings(page) {
    syncCrossState();
    page.appendChild(div('tool-header', div('th-icon', iconLg('settings')), div('', h('h2', null, T('settings.title')), h('div', { class: 'th-desc' }, T('settings.subtitle')))));
    const wrap = div('settings-wrap');
    const nav = div('settings-nav');
    const body = div('settings-body');
    /* 【分区表在 lib/settings-spec.js】它是纯数据（id / i18n key / 图标名），
     * 零闭包依赖，所以能安全地从 app.js 抽出去。
     * 剩下的绘制逻辑（43 个依赖、7 个可变闭包状态）留在原地 ——
     * 硬拆会把"可独立修改"的收益抵消掉，反而更难维护。
     * 规格模块缺失时退回最小集合，页面不至于开天窗。 */
    const specifications = win.SettingsSpec;
    const sections = specifications
      ? specifications.sections(T)
      : [{ id: 'general', name: T('settings.general'), icon: 'settings' }];
    let current = sections.some(s => s.id === settingsSection) ? settingsSection : 'general';
    function drawBody() {
      const token = ++drawToken;
      /* 离开关于分区（或重画关于）时先退掉旧订阅；App.onCleanup 只在
       * 页面真正离开时执行，管不到设置内部的分区切换。 */
      cleanupAboutSection();
      body.innerHTML = '';
      nav.querySelectorAll('.settings-nav-item').forEach(el => el.classList.toggle('active', el.dataset.sid === current));
      if (current === 'general') drawGeneral(body, token);
      else if (current === 'tray') drawTray(body, token);
      else if (current === 'superdrop') drawSuperDrop(body, token);
      else if (current === 'deps') drawDeps(body, token);
      else if (current === 'defaults') drawDefaults(body, token);
      else if (current === 'appearance') drawAppearance(body, token);
      else if (current === 'danger') drawDanger(body, token);
      else if (current === 'about') drawAbout(body, token);
      /* 「隐藏的卡片」不是本模块的绘制逻辑：列表、恢复按钮与状态都在
       * lib/card-menu.js 里（它同时负责卡片上的问号与右键菜单）。
       * 这里只做转发，避免把同一份隐藏状态在两个文件里各画一遍。 */
      else if (current === 'hidden') drawHidden(body);
      else drawData(body, token);
    }
    for (const s of sections) {
      const item = div('settings-nav-item', icon(s.icon), ' ' + s.name);
      makeButtonLike(item, s.name);
      item.dataset.sid = s.id;
      item.addEventListener('click', () => {
        current = s.id;
        settingsSection = s.id;
        /* 【只写本地副本不够】切换分区后，开启高危功能等操作会触发
         * refresh() 重绘；renderSettings 开头会 syncCrossState() 从 app.js
         * 取回分区。若这里不写 setter，app.js 仍停在 'general'，重绘后
         * 用户就会从「高危功能」被弹回「通用」。 */
        settingsSectionSetter(s.id);
        drawBody();
      });
      nav.appendChild(item);
    }
    wrap.appendChild(nav); wrap.appendChild(body);
    page.appendChild(wrap);
    drawBody();
  }
  function hotkeyErrorText(errors) {
    const reason = (Array.isArray(errors) && errors[0] && errors[0].reason) || '';
    return reason === 'reserved' ? T('settings.hotkeyReserved')
      : reason === 'needs-modifier' ? T('settings.hotkeyNeedMod')
        : String(reason).startsWith('duplicate') ? T('settings.hotkeyDup')
          : T('settings.hotkeyBad');
  }
  async function drawGeneral(body, token) {
    /* ---- 语言选择放在最上面：它是「整个界面长什么样」的开关，
         比开机自启、托盘这些具体行为更高一层，用户找它时预期在第一屏 ---- */
    const langRow = div('set-row', div('',
      div('set-label', T('settings.language')),
      div('set-desc', T('settings.languageDesc'))));
    const langSel = h('select', { class: 'select input-sm' },
      h('option', { value: 'zh' }, '简体中文'),
      h('option', { value: 'en' }, 'English'));
    let curLang = 'zh';
    try { curLang = (await invoke(Channels.CHANNELS.STORE.GET, 'settings.lang', null)) || (win.i18n ? win.i18n.detect() : 'zh'); }
    catch (e) { curLang = 'zh'; }
    langSel.value = (function () {
      /* 存的值可能是 'EN' / 'zh-CN' 这类变体（手改配置文件或旧版本留下的），
       * 直接赋给 select 会匹配不到 option、显示成空白（看起来像"没设置语言"）。
       * 统一过一遍 normalize 再落到两个合法值之一。 */
      const norm = win.i18n && win.i18n.normalize ? win.i18n.normalize(curLang) : 'zh';
      return norm === 'en' ? 'en' : 'zh';
    })();
    langSel.addEventListener('change', async () => {
      const v = langSel.value;
      const prev = (win.i18n && win.i18n.normalize ? win.i18n.normalize(curLang) : 'zh') === 'en' ? 'en' : 'zh';
      /* 写盘失败不能继续切换：这个 select 的值已经先变了，如果只 catch 后
       * 照常 applyLang，用户会看到英文界面、以为保存成功，重启又回中文。
       * 浏览器预览没有持久化，允许只在本页生效。 */
      try {
        await invoke(Channels.CHANNELS.STORE.SET, 'settings.lang', v);
      } catch (e) {
        if (isDesktop) {
          langSel.value = prev;
          toast(T('settings.langSaveFail', {
            err: (e && e.message) || String(e),
          }), 'error', 2600);
          return;
        }
      }
      curLang = v;
      applyLang(v);
      /* toast 必须在 applyLangLabels() **之后**发：
       * 重建会换掉整个 body，先发的那条会挂在已被丢弃的容器上，用户看不到。
       *
       * 【文案用的是**新**语言】applyLang(v) 已在上一步切好了当前语言，
       * 所以这里 T('settings.langSwitched.en/zh') 取到的是切换**之后**的语言。
       * 举例：从中文切到 English，提示语是英文的
       * 「Language switched to English」，而不是中文的「...切换为 English」。
       * 这是刻意的：切换后整壳已经是新语言了，提示跟随新语言才和界面一致；
       * 若混用旧语言，用户会看到「一半中文一半英文」的瞬间。
       * （早期注释写成「用户原来的语言更自然」，那是笔误，实现一直如此。） */
      settingsSectionSetter('general');
      applyLangLabels();
      toast(T('settings.langSwitched.' + (v === 'en' ? 'en' : 'zh')), 'success', 1600);
    });
    langRow.appendChild(div('set-control', langSel));
    if (token !== undefined && token !== drawToken) return;
    body.appendChild(langRow);

    const row1 = div('set-row', div('', div('set-label', T('settings.autostart')), div('set-desc', T('settings.autostartDesc'))));
    try {
      const enabled = await invoke(Channels.CHANNELS.APP.GET_AUTOSTART);
      const sw = switchEl(enabled, async (v) => { try { await invoke(Channels.CHANNELS.APP.SET_AUTOSTART, v); toast(v ? T('settings.autostartOn') : T('settings.autostartOff'), 'success'); } catch (e) { toast(e.message, 'error'); sw.set(!v); } });
      row1.appendChild(div('set-control', sw));
    } catch (e) { row1.appendChild(div('set-control', h('span', { class: 'field-hint' }, T(isDesktop ? 'settings.autostartReadFail' : 'settings.browserNA')))); }

    // 后两项的 await 也要各自兜底：任一 IPC 拒绝都会让整个「通用」面板空白，
    // 而且是以 unhandled rejection 形式静默失败。失败时降级成一行提示即可。
    let closeToTray = true;
    try { closeToTray = await invoke(Channels.CHANNELS.STORE.GET, 'settings.closeToTray', true); } catch (e) { console.error('读取托盘设置失败', e); }
    const row2 = div('set-row', div('', div('set-label', T('settings.tray')), div('set-desc', T('settings.trayDesc'))));
    const closeSwitch = switchEl(closeToTray, async (v) => {
      try {
        await invoke(Channels.CHANNELS.STORE.SET, 'settings.closeToTray', v);
      } catch (e) {
        /* 写盘失败要拨回开关：只弹错误而保持新状态，会让用户以为设置已生效。 */
        closeSwitch.set(!v);
        toast(e.message, 'error');
      }
    });
    row2.appendChild(div('set-control', closeSwitch));

    const row3 = div('set-row', div('', div('set-label', T('settings.hotkey')), div('set-desc', T('settings.hotkeyDesc'))));
    let hotkey = 'Alt+Shift+H';
    try { hotkey = await invoke(Channels.CHANNELS.STORE.GET, 'settings.hotkey', 'Alt+Shift+H'); } catch (e) { console.error('读取热键设置失败', e); }
    const hkInput = h('input', { class: 'input input-sm', value: hotkey, style: { width: '140px', textAlign: 'center' } });
    const hkBtn = btn(T('settings.apply'), 'btn-sm btn-primary', async () => {
      const v = hkInput.value.trim();
      const previous = hotkey;
      try {
        const ok = await invoke(Channels.CHANNELS.APP.SET_HOTKEY, v);
        if (!ok) {
          /* 主进程拒绝新组合键时，输入框不能继续显示一个实际没生效的值；
           * 否则用户会以为已经换成新键，实际仍用旧键。 */
          hkInput.value = previous;
          toast(T('settings.hotkeyFail'), 'error');
          return;
        }
        try {
          await invoke(Channels.CHANNELS.STORE.SET, 'settings.hotkey', v);
        } catch (err) {
          /* 主进程已经换成新快捷键，但没写进磁盘；不把主进程拨回去，
           * 用户会看到“保存失败”却仍能用新键，重启后又会悄悄变回旧键。
           * 回滚主进程与输入框，保证界面、实际行为、磁盘三者一致。 */
          try { await invoke(Channels.CHANNELS.APP.SET_HOTKEY, previous); } catch (e) { /* 回滚失败也无法再补救，至少提示已给 */ }
          hkInput.value = previous;
          toast(T('settings.hotkeySaveFail', { err: (err && err.message) || String(err) }), 'error');
          return;
        }
        hotkey = v;
        toast(T('settings.hotkeyOk'), 'success');
      } catch (e) {
        /* IPC 直接拒绝注册时同样把输入框拨回旧键，不能让界面显示未生效值。 */
        hkInput.value = previous;
        toast(e.message, 'error');
      }
    });
    row3.appendChild(div('set-control', hkInput, ' ', hkBtn));

    if (token !== undefined && token !== drawToken) return; // 分区已切换，丢弃过期绘制
    body.appendChild(row1); body.appendChild(row2); body.appendChild(row3);

    /* ---- 硬件加速：视频编码用显卡 ---- */
    /* 【三态：null = 从没设置过，按"检测到就用"处理】
     * 用户的要求是「检测到可用硬件就默认开启」，所以没设置过时开关要显示为
     * "开"（前提是探测到硬件），而不是显示"关"却偷偷在用硬件 ——
     * 那种不一致比默认值本身更让人困惑。 */
    let hwPref = null;
    try { hwPref = await invoke(Channels.CHANNELS.STORE.GET, 'settings.hwAccel', null); }
    catch (e) { console.error('读取硬件加速设置失败', e); }
    /* 【状态与「为什么」都在开关这一行左侧】探测结果必须看得见：开了开关却没变快，
     * 得能分清是没装 ffmpeg 还是本机没有可用编码器。早期它被拆成第二条 set-row，
     * 「检测中…」就悬在两条分隔线之间；现在状态与 why 都紧跟说明，视觉上是一块。 */
    const hwStatus = div('field-hint set-status', T('settings.hwDetect'));
    const hwRow = div('set-row', div('',
      div('set-label', T('settings.hwAccel')),
      div('set-desc', T('settings.hwAccelDesc')),
      hwStatus,
      div('set-desc set-why', T('settings.hwWhy'))));
    let hwTouched = false;
    const hwSwitch = switchEl(hwPref === true, async (v) => {
      hwTouched = true;
      try {
        await invoke(Channels.CHANNELS.STORE.SET, 'settings.hwAccel', v);
        toast(v ? T('settings.hwAccelOn') : T('settings.hwAccelOff'), 'success');
      } catch (e) { toast(e.message, 'error'); hwSwitch.set(!v); }
    });
    hwRow.appendChild(div('set-control', hwSwitch));
    if (token !== undefined && token !== drawToken) return;
    body.appendChild(hwRow);

    /* 状态分色：需要用户动手的状态（没装 ffmpeg / 没可用编码器）用警告色，中性信息留灰字。 */
    const setHwStatus = (text, tone) => { hwStatus.textContent = text; hwStatus.className = 'field-hint set-status' + (tone ? ' set-status-' + tone : ''); };
    invoke(Channels.CHANNELS.FFMPEG.HW_PROBE).then((p) => {
      if (token !== undefined && token !== drawToken) return; // 分区切走了，别写进已丢弃的 DOM
      if (!p || p.reason === 'NO_FFMPEG') { setHwStatus(T('settings.hwNoFfmpeg'), 'warn'); return; }
      if (p.available) setHwStatus(T('settings.hwFound', { name: p.name || p.family || 'GPU' }));
      else setHwStatus(T('settings.hwNone'), 'warn');
      /* 没设置过时，把开关同步成"实际会不会走硬件"，让显示与行为一致。
       * 但用户已经手动点过开关就不能覆盖：否则探测在 1 秒后回来，
       * 会把用户刚做的选择拨回去，而 store 里其实已经是用户的值。 */
      if ((hwPref === null || hwPref === undefined) && !hwTouched) hwSwitch.set(!!p.available);
      /* 本机没有可用硬件时把开关也禁掉：留着可点但永远不生效，
       * 用户会反复点它试图"修好"，那是最糟的交互。 */
      if (!p.available && hwSwitch && typeof hwSwitch.setDisabled === 'function') hwSwitch.setDisabled(true);
    }).catch((e) => {
      console.error('硬件编码探测失败', e);
      if (token !== undefined && token !== drawToken) return;
      setHwStatus(T('settings.hwNone'), 'warn');
    });

    /* ---- 标签页保活上限 ---- */
    /* 【为什么要让用户自己调】
     * 保活页带着完整 DOM（截图/OCR 一页可能几十 MB）。
     * 常开十几个标签的人希望切回来别丢状态；只用两三个轻量工具的人
     * 希望别白占内存。这是纯偏好，没有"正确值"。 */
    let kaLimit = 6;
    try { kaLimit = await invoke(Channels.CHANNELS.STORE.GET, 'settings.keepAlive', 6); }
    catch (e) { console.error('读取保活上限失败', e); }
    if (token !== undefined && token !== drawToken) return;
    const kaRow = div('set-row', div('',
      div('set-label', T('settings.keepAlive')),
      div('set-desc', T('settings.keepAliveDesc'))));
    const kaSel = h('select', { class: 'select input-sm' });
    for (let n = KEEPALIVE_MIN; n <= KEEPALIVE_MAX_LIMIT; n++) {
      kaSel.appendChild(h('option', { value: String(n) }, T('settings.keepAliveUnit', { n })));
    }
    /* 存值越界时（手工改过配置文件）夹回合法区间再显示，
     * 否则 select.value 会变成空字符串，界面看起来像"没选"。 */
    kaSel.value = String(applyKeepAliveLimit(kaLimit));
    /* change 事件触发时 select 的值已经是新值，必须单独记住上一次
     * **成功应用**的值，否则失败回滚会把新值再赋一遍（看起来像没回滚）。 */
    let kaCurrent = kaSel.value;
    kaSel.addEventListener('change', async () => {
      const previous = kaCurrent;
      const n = applyKeepAliveLimit(kaSel.value);
      kaSel.value = String(n);
      kaSel.disabled = true;
      try {
        await invoke(Channels.CHANNELS.STORE.SET, 'settings.keepAlive', n);
        kaCurrent = String(n);
        toast(T('settings.keepAliveOk', { n }), 'success', 1600);
      } catch (e) {
        /* 写盘失败把选择与实际上限都退回旧值，避免“界面显示 8，重启变 6”。 */
        kaSel.value = previous;
        applyKeepAliveLimit(previous);
        toast(e.message, 'error');
      } finally {
        kaSel.disabled = false;
      }
    });
    kaRow.appendChild(div('set-control', kaSel));
    body.appendChild(kaRow);

    /* ================= 快捷键自定义 =================
     * 【为什么值得做】Ctrl+K 原来是硬编码的。用户如果和别的软件撞键
     * （某些输入法、IDE、截图工具），没有任何办法绕开，只能不用这个功能。
     *
     * 【为什么存主进程】设置要跨重启保留。渲染层 localStorage 在切语言
     * 重建整壳时会随壳一起丢，所以走 STORE。
     *
     * 【非法组合当场拒绝】用 lib/hotkey.js 的 validate：无修饰键的单词键
     * 会干扰正常输入、系统保留键根本收不到、两个动作撞同一个键时后设的
     * 会静默失效 —— 这三类都在保存前拦下。 */
    const hkCard = div('card', div('card-title', T('settings.hotkeys')));
    hkCard.appendChild(div('field-hint', T('settings.hotkeysDesc')));

    /* 动作清单：以后加新的可自定义快捷键，改这里就行 */
    const HKEY_ACTIONS = [
      { id: 'commandPalette', key: 'settings.hotkeyCmdPalette', def: 'Ctrl+K' },
      { id: 'clipActions', key: 'settings.hotkeyClipActions', def: 'Ctrl+Shift+V' },
    ];
    let hkMap = {};
    try {
      const rawHk = await invoke(Channels.CHANNELS.STORE.GET, 'settings.hotkeys', {});
      hkMap = (rawHk && typeof rawHk === 'object' && !Array.isArray(rawHk)) ? rawHk : {};
    } catch (e) { hkMap = {}; }

    for (const act of HKEY_ACTIONS) {
      const curHk = hkMap[act.id] || act.def;
      const actLabel = T(act.key);
      /* 录制框：点一下进入「请按键」，按下组合键就填进去。
       * 用 readonly input 而不是普通输入框 —— 用户不该手打，
       * 手打很容易拼出应用其实收不到的组合。 */
      const hkBox = h('input', {
        class: 'input input-sm',
        readonly: 'readonly',
        value: win.Hotkey ? win.Hotkey.display(curHk) : curHk,
        style: { width: '170px', textAlign: 'center', cursor: 'pointer' },
        title: T('settings.hotkeyTip'),
      });
      let hkRecording = false;
      hkBox.addEventListener('click', () => {
        hkRecording = true;
        hkBox.value = T('settings.hotkeyPress');
        hkBox.style.color = 'var(--accent, #0a7)';
      });
      hkBox.addEventListener('blur', () => {
        if (!hkRecording) return;
        hkRecording = false;
        const back = hkMap[act.id] || act.def;
        hkBox.value = win.Hotkey ? win.Hotkey.display(back) : back;
        hkBox.style.color = '';
      });
      hkBox.addEventListener('keydown', async (e) => {
        if (!hkRecording) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Escape') { hkBox.blur(); return; }
        const HK = win.Hotkey;
        const combo = HK ? HK.normalize(e) : '';
        if (!combo) return;   // 只按了修饰键：继续等主键
        /* 只按「改这一个」来校验，避免与别的动作撞键。
         * 不能只把已存在的自定义项放进 trial：漏掉的动作用的是默认键，
         * 例如 commandPalette 没有自定义项时默认 Ctrl+K，用户把
         * clipActions 设成 Ctrl+K，只校验 hkMap 会漏掉这次冲突。 */
        const trial = {};
        for (const a of HKEY_ACTIONS) trial[a.id] = hkMap[a.id] || a.def;
        trial[act.id] = combo;
        const vh = HK ? HK.validate(trial) : { ok: true, errors: [] };
        if (!vh.ok) {
          toast(hotkeyErrorText(vh.errors), 'warn', 4000);
          return;
        }
        /* 先写盘再改内存与界面：写盘失败时不能显示“已保存”，
         * 否则重启后组合键会悄悄回到旧值。 */
        const previousHk = hkMap[act.id] || act.def;
        const nextHkMap = Object.assign({}, hkMap, { [act.id]: combo });
        try {
          await invoke(Channels.CHANNELS.STORE.SET, 'settings.hotkeys', nextHkMap);
        } catch (err) {
          hkRecording = false;
          hkBox.value = HK ? HK.display(previousHk) : previousHk;
          hkBox.style.color = '';
          toast(T('settings.hotkeySaveFail', { err: (err && err.message) || String(err) }), 'error');
          return;
        }
        hkMap = nextHkMap;
        state.hotkeys = Object.assign({}, hkMap);   // 让 onDocKey 立刻生效
        hkRecording = false;
        hkBox.value = HK ? HK.display(combo) : combo;
        hkBox.style.color = '';
        toast(T('settings.hotkeySaved'), 'success', 1600);
      });

      const hkReset = btn(T('settings.hotkeyReset'), 'btn-sm btn-text', async () => {
        /* 同样先写盘再改本地：失败时保留原组合键，不能显示已恢复默认。 */
        const nextHkMap = Object.assign({}, hkMap);
        delete nextHkMap[act.id];
        /* 恢复默认也可能与另一个动作的自定义键撞车（例如用户先把
         * clipActions 改成 Ctrl+K，再恢复 commandPalette 的默认 Ctrl+K）。
         * 不校验就写盘，两个动作会静默失效一个。校验时必须把**所有**
         * 动作都按“自定义值或默认值”补全，否则被重置的这个动作不在
         * nextHkMap 里，validate 看不到它即将恢复的默认键。 */
        if (win.Hotkey) {
          const trial = {};
          for (const a of HKEY_ACTIONS) trial[a.id] = nextHkMap[a.id] || a.def;
          const vh = win.Hotkey.validate(trial);
          if (!vh.ok) {
            toast(hotkeyErrorText(vh.errors), 'warn', 4000);
            return;
          }
        }
        try {
          await invoke(Channels.CHANNELS.STORE.SET, 'settings.hotkeys', nextHkMap);
        } catch (err) {
          toast(T('settings.hotkeySaveFail', { err: (err && err.message) || String(err) }), 'error');
          return;
        }
        hkMap = nextHkMap;
        state.hotkeys = Object.assign({}, hkMap);   // 让 onDocKey 立刻生效
        hkBox.value = win.Hotkey ? win.Hotkey.display(act.def) : act.def;
        toast(T('settings.hotkeySaved'), 'success', 1600);
      });

      hkCard.appendChild(div('set-row',
        div('', div('set-label', actLabel)),
        div('set-control', hkBox, ' ', hkReset)));
    }
    body.appendChild(hkCard);
  }
  /* ---- 托盘快捷项 ---- */
  /* 原生托盘菜单不能换肤，但可以决定显示哪些动作。这里只做“开/关”：
   * 显示主界面和退出固定保留，任何用户都不该把托盘菜单关到没有出口。
   * 快捷项清单来自 lib/tray-actions.js，主进程与设置页共用，避免两边
   * 各写一份 id 表后出现「设置里能勾、菜单里没有」。 */
  async function drawTray(body, token) {
    const TA = win.TrayActions;
    if (!TA || !TA.all) {
      body.appendChild(div('empty-tip', T('settings.trayUnavailable')));
      return;
    }
    let stored = null;
    let readFailed = false;
    try { stored = await invoke(Channels.CHANNELS.STORE.GET, 'settings.trayActions', null); }
    catch (e) { readFailed = true; console.error('读取托盘快捷项失败', e); }
    if (token !== undefined && token !== drawToken) return;
    if (readFailed) {
      /* 读不到真实偏好时绝不能按默认值画勾选：用户随后一勾就会把
       * 自己原来的自定义项覆盖掉。宁可先不提供编辑入口。 */
      body.appendChild(div('empty-tip', T('settings.trayUnavailable')));
      return;
    }

    const actions = TA.all();
    const visible = new Set(TA.normalize(stored));
    const card = div('card');
    card.appendChild(div('card-title', T('settings.trayMenu')));
    card.appendChild(div('field-hint', T('settings.trayMenuDesc')));

    const list = div('tray-list');
    const inputs = [];
    for (const item of actions) {
      const cb = h('input', { class: 'checkbox', type: 'checkbox' });
      cb.checked = visible.has(item.id);
      const row = h('label', { class: 'tray-item' },
        cb,
        h('span', { class: 'tray-item-name' }, T('settings.trayAction.' + item.id)));
      cb.addEventListener('change', async () => {
        const next = actions
          .filter((a) => {
            const input = inputs.find((x) => x.id === a.id);
            return input && input.cb.checked;
          })
          .map((a) => a.id);
        list.querySelectorAll('input').forEach((x) => { x.disabled = true; });
        try {
          /* 主进程的 SET_TRAY_ACTIONS 会同时写 store 并重建菜单；
           * 这里不要再前置写一次 store，否则第二步失败时会出现
           * 「界面已回滚、store 却记住新值」的分叉。 */
          await invoke(Channels.CHANNELS.APP.SET_TRAY_ACTIONS, next);
          toast(T('settings.traySaved'), 'success', 1600);
        } catch (e) {
          toast(e.message, 'error');
          cb.checked = !cb.checked;
        } finally {
          list.querySelectorAll('input').forEach((x) => { x.disabled = false; });
        }
      });
      inputs.push({ id: item.id, cb });
      list.appendChild(row);
    }
    card.appendChild(list);
    card.appendChild(div('field-hint', T('settings.trayFixed')));
    const reset = btn(T('settings.trayReset'), 'btn-sm', async () => {
      const def = TA.defaults();
      try {
        /* 同勾选逻辑：由主进程统一写 store 并重建菜单，避免双写半成功。 */
        await invoke(Channels.CHANNELS.APP.SET_TRAY_ACTIONS, def);
        for (const x of inputs) x.cb.checked = def.indexOf(x.id) !== -1;
        toast(T('settings.trayResetDone'), 'success', 1600);
      } catch (e) { toast(e.message, 'error'); }
    });
    card.appendChild(div('set-row', div('', div('set-desc', T('settings.trayResetDesc'))), div('set-control', reset)));
    body.appendChild(card);
  }

  /* ============ 通用：安装一个 app-catalog 里的软件 ============
   *
   * 依赖安装页和超级拖拽设置卡的压缩包行都要「一键安装 + 显示进度 + 失败回官网」。
   * 这段 UI 逻辑只放在设置模块内部，供本文件两个入口复用；拖拽浮层里的同名
   * 流程在 js/super-drop.js，卡片结构与状态节点不同，不强行合并。真正的
   * winget 能力仍在主进程 ipc/file-actions.js 的 SUPER.INSTALL 里。
   *
   * 调用方传 stateEl / buttonEl 并决定安装成功后的展示；本函数不假设
   * 卡片长什么样，因此设置页两个入口可以共用。
   */
  async function installCatalogApp(appId, stateEl, buttonEl, onInstalled) {
    if (!isDesktop) {
      toast(T('settings.depsDesktopOnly'), 'warn');
      return;
    }
    const app = win.AppCatalog && win.AppCatalog.get(appId);
    if (!app) {
      toast(T('settings.depsUnknownApp'), 'error');
      return;
    }
    if (buttonEl) buttonEl.disabled = true;
    if (stateEl) stateEl.textContent = T('settings.depsInstalling');
    const alive = () => !stateEl || stateEl.isConnected !== false;
    const off = on(Channels.CHANNELS.SUPER.INSTALL_PROGRESS, (d) => {
      if (!d || d.appId !== appId || !stateEl || !alive()) return;
      stateEl.textContent = d.percent != null
        ? T('settings.depsInstallingPct', { n: Math.max(0, Math.min(100, d.percent)) })
        : T('settings.depsInstalling');
    });
    try {
      const r = await invoke(Channels.CHANNELS.SUPER.INSTALL, appId);
      /* 用户在安装期间离开了设置页：结果仍由主进程落盘，但不要再写已经
       * 脱离文档的节点（否则会留下对旧 DOM 的引用直到页面卸载）。 */
      if (!alive()) return;
      if (r && r.ok && r.installed) {
        if (stateEl) stateEl.textContent = T('settings.depsReady');
        if (onInstalled) onInstalled(r);
        toast(T('settings.depsInstallDone', { app: win.AppCatalog.nameOf(appId, lang) }), 'success', 2600);
      } else if (r && r.ok && r.needsCheck) {
        /* winget 退出码为 0 但没在固定路径找到 exe：可能装到了别的盘。
         * 这不算失败，但也不能谎报「已就绪」。 */
        if (stateEl) stateEl.textContent = T('settings.depsInstalledNoPath');
        if (onInstalled) onInstalled(r);
        toast(T('settings.depsInstalledNoPath'), 'warn', 5000);
      } else if (r && r.busy) {
        /* 另一个窗口已经在装同一个软件。绝不能落到下面的「改为官网下载」：
         * 那会让用户以为浏览器没弹出来是程序坏了。 */
        if (stateEl) stateEl.textContent = T('settings.depsBusy');
        toast(T('settings.depsBusy'), 'warn', 3600);
      } else {
        const msg = (r && r.error) || T('settings.depsInstallFail', { err: '' });
        if (stateEl) stateEl.textContent = r && r.fallback
          ? T('settings.depsManual')
          : T('settings.depsInstallFail', { err: msg });
        toast(msg, 'warn', 5200);
        if (r && r.fallback && r.officialUrl) {
          try { await invoke(Channels.CHANNELS.SHELL.OPEN_URL, r.officialUrl); } catch (e) { /* 用户可手动点官网 */ }
        }
      }
    } catch (e) {
      const msg = (e && e.message) || String(e);
      if (stateEl) stateEl.textContent = T('settings.depsInstallFail', { err: msg });
      toast(T('settings.depsInstallFail', { err: msg }), 'error', 5200);
    } finally {
      try { off(); } catch (e) { /* ignore */ }
      if (buttonEl) buttonEl.disabled = false;
    }
  }

  /* ============ 设置 → 超级拖拽 ============
   *
   * 这个分区不是开关，而是一张「说明书」：把 lib/file-kind.js 里的文件类型
   * 和 lib/app-catalog.js 里的推荐软件摊开给用户看。面向的是不知道文件
   * 怎么打开的小白 —— 他们需要在拖入前先知道「这个工具能认什么、会推荐
   * 哪个软件」，而不是看到一个空白的拖拽框。
   *
   * 【数据不在这里复制第二份】格式与软件全部从 FileKind / AppCatalog
   * 现有目录生成；新增一种格式或换推荐软件时，设置页自动跟着变。
   *
   * 【检测状态只作提示】detected 只覆盖有固定安装路径的软件；标「未找到」
   * 不等于没装（可能装在 D 盘或绿色版），所以文案写「未找到」而不是
   * 「未安装」，并在底部说明这一点。
   */
  async function drawSuperDrop(body, token) {
    const FK = win.FileKind;
    if (!FK || !FK.KINDS || !FK.EXT_KIND) {
      body.appendChild(div('empty-tip', T('settings.superDropUnavailable')));
      return;
    }
    /* 检测要扫注册表与常见安装目录，慢的时候能明显感到卡顿。
     * 先放一条占位，用户至少知道页面正在加载，而不是点了没反应。 */
    const loading = div('empty-tip dep-loading', T('settings.superDropLoading'));
    body.appendChild(loading);
    let detected = {};
    let detectOk = true;
    if (isDesktop) {
      try {
        const r = await invoke(Channels.CHANNELS.SUPER.DETECT);
        detected = (r && r.detected) || {};
      } catch (e) {
        detected = {};
        detectOk = false;
      }
    }
    let preferred = {};
    let prefReadOk = true;
    try {
      const SDP = win.SuperDropPrefs;
      const raw = await invoke(Channels.CHANNELS.STORE.GET,
        (SDP && SDP.KEY) || 'settings.superDropApps', {});
      preferred = SDP ? SDP.normalize(raw) : (raw && typeof raw === 'object' ? raw : {});
    } catch (e) {
      preferred = {};
      prefReadOk = false;
    }
    if (token !== undefined && token !== drawToken) return;
    if (loading.isConnected) loading.remove();

    const catalog = win.AppCatalog;
    const appName = (id) => (catalog && catalog.nameOf ? catalog.nameOf(id, lang) : id);
    const appMeta = (id) => (catalog && catalog.get ? catalog.get(id) : null);

    /* 扩展名按类型归组。EXT_KIND 是唯一真相来源，KINDS 只提供显示名与软件。 */
    const extsByKind = {};
    for (const ext of Object.keys(FK.EXT_KIND)) {
      const id = FK.EXT_KIND[ext];
      if (!Object.prototype.hasOwnProperty.call(FK.KINDS, id)) continue;
      (extsByKind[id] = extsByKind[id] || []).push(ext);
    }
    for (const id of Object.keys(extsByKind)) extsByKind[id].sort();

    /* 固定顺序：先媒体、文档，再文件、程序，最后是专业格式。
     * 与首页工具分类的直觉顺序一致，不按字母序。 */
    const ORDER = ['video', 'image', 'vector', 'audio', 'pdf', 'word',
      'spreadsheet', 'slides', 'text', 'code', 'script', 'archive',
      'executable', 'font', 'ebook', 'cad', 'model3d', 'disk'];
    const kinds = [];
    for (const id of ORDER) {
      if (FK.KINDS[id] && extsByKind[id] && extsByKind[id].length) kinds.push(id);
    }
    for (const id of Object.keys(FK.KINDS)) {
      if (id === 'unknown' || id === 'folder' || ORDER.indexOf(id) !== -1) continue;
      if (extsByKind[id] && extsByKind[id].length) kinds.push(id);
    }

    const refreshBtn = btn(T('settings.depsRefresh'), 'btn-sm btn-text', () => render());
    body.appendChild(div('set-row', div('',
      div('set-label', T('settings.superDrop')),
      div('set-desc', T('settings.superDropDesc'))), div('set-control', refreshBtn)));
    body.appendChild(div('sdg-intro',
      T('settings.superDropCount', {
        kinds: kinds.length,
        exts: Object.keys(FK.EXT_KIND).length,
      })));
    if (!detectOk) {
      body.appendChild(div('field-hint dep-detect-warn', T('settings.superDropDetectFail')));
    }
    if (!prefReadOk) {
      body.appendChild(div('field-hint dep-detect-warn', T('settings.superDropPrefReadFail')));
    }

    /* 18 种格式一屏放不下；给一个搜索框，按格式名/扩展名即时过滤。
     * 不改变下拉框和检测逻辑，只是少让用户滚几屏。 */
    const searchRow = div('sdg-tools');
    const search = h('input', {
      class: 'input input-sm sdg-search',
      type: 'search',
      placeholder: T('settings.superDropSearch'),
      'aria-label': T('settings.superDropSearch'),
    });
    searchRow.appendChild(search);
    body.appendChild(searchRow);

    const grid = div('sdg-grid');
    const noMatch = div('empty-tip sdg-empty', T('settings.superDropNoMatch'));
    noMatch.style.display = 'none';
    const filterCards = () => {
      /* 用户从文件后缀复制过来的通常是 “.mp4”，而 data-search 里存的是
       * “mp4”；不剥掉前导点会让最自然的一种输法永远搜不到。 */
      const q = String(search.value || '').trim().toLowerCase().replace(/^[\s.]+/, '');
      let visible = 0;
      for (const card of grid.querySelectorAll('.sdg-card')) {
        const hit = !q || String(card.dataset.search || '').indexOf(q) !== -1;
        card.style.display = hit ? '' : 'none';
        if (hit) visible += 1;
      }
      noMatch.style.display = visible ? 'none' : '';
    };
    search.addEventListener('input', filterCards);
    for (const id of kinds) {
      const kind = FK.KINDS[id];
      const card = div('sdg-card');
      /* data-kind 让测试与脚本能按**类型 id** 找卡，与界面语言无关。
       * 之前只能靠标题文本匹配（'代码'），英文界面下找不到 ——
       * 2026-12-12 的 CI 就因为测试写了 includes('代码') 而红了 9 条。 */
      card.dataset.kind = id;
      card.dataset.search = [id, kind.labelZh, kind.labelEn]
        .concat(extsByKind[id])
        .join(' ')
        .toLowerCase();
      card.appendChild(div('sdg-card-head',
        div('sdg-icon', icon(kind.icon || 'file')),
        div('sdg-title', lang === 'en' ? (kind.labelEn || kind.labelZh) : (kind.labelZh || kind.labelEn))));
      /* 扩展名全量放在 title 与搜索索引里即可；卡片正面只展示前 12 个，
       * 否则图片/代码卡的标签会堆成七八行，把相邻卡片拉得很高。 */
      const extList = extsByKind[id];
      const shownExts = extList.slice(0, 12);
      const extNodes = shownExts.map((ext) => h('span', { class: 'sdg-ext' }, '.' + ext));
      if (extList.length > shownExts.length) {
        extNodes.push(h('span', {
          class: 'sdg-ext sdg-ext-more',
          title: extList.join(' '),
        }, '+' + (extList.length - shownExts.length)));
      }
      card.appendChild(div('sdg-exts', ...extNodes));

      const apps = div('sdg-apps');
      const P = win.SuperDropPrefs;
      const appIds = (P ? P.appIds(kind) : [kind.appId].concat(kind.altApps || [])
        .filter((appId, i, arr) => appId && arr.indexOf(appId) === i))
        /* 资源管理器不是压缩包阅读器；与卡片、OpenCheck 的安全边界保持一致。 */
        .filter((appId) => !(id === 'archive' && appId === 'explorer'));
      const stateOf = (appId, app) => {
        if (isDesktop && detected[appId]) {
          return { installed: true, text: T('settings.superDropDetected') };
        }
        /* 只有 alwaysAvailable 才是「不依赖安装路径也一定在」的系统能力
         * （例如 Windows 照片）。builtin 只表示「没有独立安装包 / 可由系统
         * 关联打开」，Word、Excel、3D 查看器等仍可能根本没装；把 builtin
         * 当成已安装会让设置页谎报「系统自带」，用户拖入文件后才发现打不开。 */
        if (isDesktop && app && app.alwaysAvailable) {
          return { installed: true, text: T('settings.superDropBuiltin') };
        }
        if (app && !app.builtin) {
          /* 有固定路径却没命中，或目录里根本没有可检测路径，都按
           * 「未找到」提示；不能把「无法检测」写成「已安装」。 */
          return { installed: false, text: T('settings.superDropNotDetected') };
        }
        if (app && app.builtin) {
          /* builtin 但没有 alwaysAvailable：Word/Excel/3D 查看器这类
           * 依赖用户另装或系统应用商店的条目，同样不能报「已找到」。 */
          return { installed: false, text: T('settings.superDropNotDetected') };
        }
        return { installed: false, text: '' };
      };
      const appText = (appId, app, appState) => {
        const role = appId === kind.appId
          ? T('settings.superDropRecommended')
          : T('settings.superDropAlternative');
        return role + ' · ' + appName(appId) + (appState.text ? ' · ' + appState.text : '');
      };
      /* 脚本不能因为“换编辑器”绕过风险提示，程序必须走系统确认；
       * 压缩包主按钮固定是解压；这三类在设置页也不提供下拉框，否则会
       * 保存一个卡片永远不用的偏好，用户会以为设置坏了。 */
      const kindForPref = Object.assign({}, kind, { id });
      const canPick = P ? P.canChoose(kindForPref)
        : (kind.risk !== 'script' && kind.risk !== 'executable' && id !== 'archive');

      if (!canPick) {
        if (id === 'archive') {
          /* 压缩包主按钮仍是「解压」，不能改成某个第三方软件打开；但
           * 设置页要把可用的压缩软件都列出来，否则用户只看到 7-Zip，
           * 会以为 Bandizip / 360压缩 没被支持。每一行都带状态与补救入口：
           * 未安装 → 一键安装 / 官网下载；已安装 → 只留官网。 */
          const archiveApps = appIds
            .map((appId) => ({ id: appId, app: appMeta(appId) }))
            .filter((x) => x.app);
          for (const { id: appId, app } of archiveApps) {
            const appState = stateOf(appId, app);
            const primary = appId === kind.appId;
            const stateEl = div(
              'sdg-state' + (appState.installed ? ' sdg-ok' : ' sdg-missing'),
              appState.text
            );
            const row = div('sdg-app-row');
            const box = div('sdg-app' + (primary ? ' sdg-app-primary' : ''),
              div('sdg-role', primary ? T('settings.superDropRecommended') : T('settings.superDropAlternative')),
              div('sdg-name', appName(appId)),
              stateEl);
            const actions = div('sdg-app-actions');
            if (!appState.installed && app.wingetId) {
              const installBtn = btn(T('settings.depsInstallShort'), 'btn-sm btn-text', async () => {
                await installCatalogApp(appId, stateEl, installBtn, (r) => {
                  if (r && r.installed) {
                    stateEl.textContent = T('settings.superDropDetected');
                    stateEl.className = 'sdg-state sdg-ok';
                  } else {
                    stateEl.textContent = T('settings.depsInstalledNoPath');
                  }
                  /* winget 已返回成功但固定路径没找到时，再点一次安装只会
                   * 得到「已安装」，不会让路径出现；把按钮收掉，避免死循环。 */
                  if (installBtn) installBtn.remove();
                });
              });
              installBtn.title = T('settings.depsInstall');
              actions.appendChild(installBtn);
            }
            if (app.officialUrl) {
              const officialBtn = btn(
                T('settings.depsOfficialShort'),
                'btn-sm btn-text',
                () => {
                  invoke(Channels.CHANNELS.SHELL.OPEN_URL, app.officialUrl)
                    .catch((e) => toast((e && e.message) || String(e), 'error'));
                }
              );
              officialBtn.title = appState.installed ? T('settings.depsOfficialOpen') : T('settings.depsOfficial');
              actions.appendChild(officialBtn);
            }
            row.appendChild(box);
            row.appendChild(actions);
            apps.appendChild(row);
          }
          apps.appendChild(div('sdg-none', T('settings.superDropArchiveFixed')));
        } else if (appIds.length) {
          const app = appMeta(kind.appId);
          const appState = stateOf(kind.appId, app);
          apps.appendChild(div('sdg-app sdg-app-primary',
            div('sdg-role', T('settings.superDropRecommended')),
            div('sdg-name', appName(kind.appId)),
            appState.text ? div('sdg-state' + (appState.installed ? ' sdg-ok' : ''), appState.text) : null));
          apps.appendChild(div('sdg-none', T('settings.superDropFixed')));
        } else {
          apps.appendChild(div('sdg-app sdg-none', T('settings.superDropIntroOnly')));
        }
      } else {
        const savedVal = preferred[id];
        const savedValid = P ? P.isValidFor(kindForPref, savedVal) : false;
        const selected = savedValid
          ? (typeof savedVal === 'string' ? savedVal : (P ? P.CUSTOM : '__custom__'))
          : (appIds.indexOf(kind.appId) !== -1 ? kind.appId
            : (P ? P.SYSTEM : '__system__'));
        const pick = div('sdg-pick');
        const sel = h('select', {
          class: 'select sdg-app-select',
          'aria-label': T('settings.superDropPick'),
        });
        sel.dataset.kind = id;
        sel.dataset.recommended = kind.appId || '';
        for (const appId of appIds) {
          const app = appMeta(appId);
          const appState = stateOf(appId, app);
          const text = appText(appId, app, appState);
          const opt = h('option', {
            value: appId,
            title: text,
            selected: appId === selected ? 'selected' : undefined,
          }, text);
          sel.appendChild(opt);
        }
        const systemValue = P ? P.SYSTEM : '__system__';
        const customValue = P ? P.CUSTOM : '__custom__';
        sel.appendChild(h('option', {
          value: systemValue,
          selected: selected === systemValue ? 'selected' : undefined,
        }, T('settings.superDropSystem')));
        const customName = P && P.isCustom(savedVal) ? savedVal.name : '';
        const customOpt = h('option', {
          value: customValue,
          selected: selected === customValue ? 'selected' : undefined,
        }, customName
          ? T('settings.superDropCustomSaved', { app: customName })
          : T('settings.superDropCustom'));
        sel.appendChild(customOpt);
        sel.value = selected;
        /* 读不到已保存偏好时，select 里显示的是默认值，不是用户原来的选择。
         * 此时允许修改会把默认值整份写回去，覆盖掉读取失败前的偏好；
         * 先禁用选择，等刷新/重启重新读到偏好后再改。 */
        if (!prefReadOk) sel.disabled = true;
        pick.appendChild(sel);

        const download = btn(T('settings.superDropDownload'), 'btn-text btn-sm sdg-download', async () => {
          const app = appMeta(sel.value);
          if (!app || !app.officialUrl) return;
          try {
            await invoke(Channels.CHANNELS.SHELL.OPEN_URL, app.officialUrl);
            toast(T('settings.superDropDownloadHint'), 'info', 2200);
          } catch (e) {
            toast(e && e.message ? e.message : String(e), 'error');
          }
        }, 'download');
        const refreshDownload = () => {
          const app = appMeta(sel.value);
          const appState = stateOf(sel.value, app);
          download.style.display = (app && !appState.installed && app.officialUrl) ? '' : 'none';
          download.title = app
            ? T('settings.superDropDownloadApp', { app: appName(sel.value) })
            : '';
        };
        async function pickCustomApp() {
          try {
            /* 用 win.api.invoke 而不是闭包里的 invoke：和卡片一致，
             * 也让「选择其他程序」能在 E2E 里替换对话框返回值。 */
            const picked = await win.api.invoke(Channels.CHANNELS.DIALOG.OPEN, {
              title: T('settings.superDropCustomTitle'),
              properties: ['openFile'],
              filters: [{ name: T('settings.superDropProgramFilter'), extensions: ['exe', 'com'] }],
            });
            /* DIALOG.OPEN 返回 filePaths 数组；之前按字符串判断，导致
             * 下拉框选「选择其他程序…」后永远恢复原值。 */
            const file = Array.isArray(picked) ? picked[0] : picked;
            if (typeof file !== 'string' || !file) return null;
            /* 文件对话框的过滤器不是安全边界；P.set 会静默丢弃非 exe/com，
             * 但界面已经先显示成自定义程序，用户会以为保存成功。 */
            if (P && !P.isCustom(P.custom(file))) {
              toast(T('settings.superDropCustomInvalid'), 'error', 2400);
              return null;
            }
            return file;
          } catch (e) { return null; }
        }
        let lastValue = selected;
        sel.addEventListener('change', async () => {
          /* 先保存“改之前”的值：change 事件触发时 sel.value 已经是新值，
           * 再读它会把取消自定义选择恢复成刚选中的“选择其他程序…”。 */
          const previous = lastValue;
          const previousPreferred = preferred;
          const previousCustomText = customOpt.textContent;
          let stored = sel.value;
          if (sel.value === customValue) {
            const picked = await pickCustomApp();
            if (!picked) {
              sel.value = previous;
              return;
            }
            stored = P ? P.custom(picked) : { type: 'custom', path: picked, name: 'Program' };
            customOpt.textContent = T('settings.superDropCustomSaved', {
              app: stored.name || picked,
            });
          }
          lastValue = sel.value;
          preferred = P
            ? P.set(preferred, id, stored, kind.appId)
            : Object.assign({}, preferred, { [id]: stored });
          refreshDownload();
          try {
            await invoke(Channels.CHANNELS.STORE.SET,
              (P && P.KEY) || 'settings.superDropApps', preferred);
            toast(T('settings.superDropSaved'), 'success', 1600);
          } catch (e) {
            /* 写盘失败要把下拉框、内存偏好和按钮状态一起还原：
             * 只弹错误而不还原，界面会显示新选择，重启后又变回旧值。 */
            preferred = previousPreferred;
            sel.value = previous;
            lastValue = previous;
            customOpt.textContent = previousCustomText;
            refreshDownload();
            toast(T('settings.superDropSaveFail'), 'error', 2600);
          }
        });
        refreshDownload();
        pick.appendChild(download);
        apps.appendChild(pick);
      }
      card.appendChild(apps);
      grid.appendChild(card);
    }
    body.appendChild(grid);
    body.appendChild(noMatch);
    body.appendChild(div('field-hint', { style: { marginTop: '10px' } },
      T('settings.superDropPickHint')));
    body.appendChild(div('field-hint', { style: { marginTop: '4px' } },
      T('settings.superDropUnsafeCodeNote')));
    body.appendChild(div('field-hint', { style: { marginTop: '4px' } },
      T('settings.superDropStatusNote')));
    body.appendChild(div('field-hint', { style: { marginTop: '4px' } },
      T('settings.superDropFolderNote')));
    body.appendChild(div('field-hint', { style: { marginTop: '4px' } },
      T('settings.superDropUnknownNote')));
    const resetRow = div('set-row', div('',
      div('set-label', T('settings.superDropReset')),
      div('set-desc', T('settings.superDropResetDesc'))));
    const resetBtn = btn(T('settings.superDropResetBtn'),
      'btn btn-secondary btn-sm sdg-reset', async () => {
        if (!(await confirmBox({
          title: T('settings.superDropReset'),
          message: T('settings.superDropResetDesc'),
          okText: T('settings.superDropResetBtn'),
        }))) return;
        try {
          await invoke(Channels.CHANNELS.STORE.SET,
            (win.SuperDropPrefs && win.SuperDropPrefs.KEY) || 'settings.superDropApps', {});
          preferred = {};
          toast(T('settings.superDropResetDone'), 'success', 1800);
          render();
        } catch (e) {
          toast(T('settings.superDropSaveFail'), 'error', 2600);
        }
      });
    /* 偏好读取失败时，界面显示的是默认值；此时允许“恢复默认”会把用户
     * 原来的选择直接覆盖掉，所以先禁用，等刷新成功后再开放。 */
    if (!prefReadOk) resetBtn.disabled = true;
    resetRow.appendChild(div('set-control', resetBtn));
    body.appendChild(resetRow);
  }
  /* ============ 设置 → 工具默认值 ============
   *
   * 【为什么只写一份循环而不是逐个手写 11 个 set-row】
   * 这些项的形状完全一样（一个标签 + 一句说明 + 一个控件），差异全在
   * lib/prefs-spec.js 的规格表里（默认值/区间/步长/单位）。
   * 手写 11 遍等于把规格表抄第二份 —— 改一处忘一处，而那正是把常量
   * 变成"统一的规格表"要避免的事。
   *
   * 分组只影响**显示顺序与标题**，不产生第二份数据源。 */
  /* 【偏好分组表在 lib/settings-spec.js】纯数据，零闭包依赖。
   * 与 SECTIONS 同一个道理：能安全抽出的只有"有哪些键、怎么分组"，
   * 真正绘制开关/下拉的部分依赖太多闭包状态，留在这里。 */
  const PREF_GROUPS = (win.SettingsSpec && win.SettingsSpec.prefGroups)
    ? win.SettingsSpec.prefGroups()
    : [];

  /* ============ 设置 → 依赖安装 ============
   *
   * "核心依赖"和"可选增强"分开：
   *   · 核心：FFmpeg（媒体工具）、LibreOffice（Office 转 PDF；有微软 Office 时可替代）；
   *   · 可选：7-Zip、Bandizip、360压缩、WPS、SumatraPDF、PotPlayer、Honeyview。
   *
   * 状态来自两条现成通道，不新开 IPC：
   *   · SUPER.DETECT  → app-catalog 里每个软件的固定路径探测；
   *   · FFMPEG.STATUS → 内部引擎是否可用。
   * 安装也复用 SUPER.INSTALL / FFMPEG.DOWNLOAD，进度走 SUPER.INSTALL_PROGRESS
   * 与 job:stream。这样依赖页不会成为第二套安装器，避免两边版本/参数漂移。
   */
  async function drawDeps(body, token) {
    const DC = win.DependencyCatalog;
    if (!DC || typeof DC.items !== 'function') {
      body.appendChild(div('empty-tip', T('settings.depsUnavailable')));
      return;
    }
    const catalog = win.AppCatalog;
    const items = DC.items();
    const coreItems = items.filter((x) => x.required);
    const optionalItems = items.filter((x) => !x.required);
    /* 检测要跑 FFmpeg -version 和 Office COM，最坏会等好几秒。
     * 先把 body 清空再 await 会让设置页空白一片，像点坏了；这里先放一条
     * 轻量占位，拿到结果、通过 token 校验后再换成真正的卡片。 */
    const loading = div('empty-tip dep-loading', T('settings.depsLoading'));
    body.appendChild(loading);
    let detected = {};
    let ffmpeg = null;
    let office = null;
    let detectOk = true;
    if (isDesktop) {
      try {
        const [d, f] = await Promise.all([
          invoke(Channels.CHANNELS.SUPER.DETECT).catch((e) => { detectOk = false; return null; }),
          invoke(Channels.CHANNELS.FFMPEG.STATUS).catch((e) => { detectOk = false; return null; }),
        ]);
        detected = (d && d.detected) || {};
        ffmpeg = f || null;
        /* LibreOffice 固定路径没找到时，才去确认 Microsoft Office。
         * 先看 SUPER.DETECT 是否已经找到 Office 的 exe（免一次 COM 探测）；
         * 找不到再问 OFFICE.STATUS —— 它会起 PowerShell 探 COM，最坏要等
         * 它的 20 秒超时，这里最多等 2.5 秒，绝不把整页卡住。 */
        if (!detected.libreoffice) {
          const officeByPath = !!(detected['office-word'] || detected['office-excel']
            || detected['office-powerpoint']);
          if (officeByPath) {
            office = { office: true, soffice: null };
          } else {
            const officeProbe = invoke(Channels.CHANNELS.OFFICE.STATUS).catch(() => null);
            let officeTimer = null;
            office = await Promise.race([
              officeProbe,
              new Promise((resolve) => {
                officeTimer = setTimeout(() => resolve(null), 2500);
              }),
            ]);
            if (officeTimer) clearTimeout(officeTimer);
          }
        }
      } catch (e) {
        detectOk = false;
      }
    }
    if (token !== undefined && token !== drawToken) return;
    if (loading.isConnected) loading.remove();

    const appName = (id) => (catalog && catalog.nameOf ? catalog.nameOf(id, lang) : id);
    const appMeta = (id) => (catalog && catalog.get ? catalog.get(id) : null);
    const officeReady = !!(detected.libreoffice || (office && (office.soffice || office.office)));
    const isReady = (item) => {
      if (item.id === 'libreoffice') return officeReady;
      return item.kind === 'engine'
        ? !!(ffmpeg && ffmpeg.ffmpeg)
        : !!(item.appId && detected[item.appId]);
    };
    const label = (item, zhKey, enKey) => (lang === 'en' ? item[enKey] : item[zhKey]);
    let coreReady = coreItems.filter(isReady).length;
    const summaryEl = h('span', {
      class: 'tag ' + (coreReady === coreItems.length ? 'tag-green' : 'tag-orange'),
    }, T('settings.depsSummary', { ready: coreReady, total: coreItems.length }));
    const updateSummary = () => {
      summaryEl.textContent = T('settings.depsSummary', { ready: coreReady, total: coreItems.length });
      summaryEl.className = 'tag ' + (coreReady === coreItems.length ? 'tag-green' : 'tag-orange');
    };

    const refreshBtn = btn(T('settings.depsRefresh'), 'btn-sm btn-text', () => render());
    body.appendChild(div('set-row', div('',
      div('set-label', T('settings.deps')),
      div('set-desc', T('settings.depsDesc'))), div('set-control', refreshBtn)));
    if (!detectOk) body.appendChild(div('field-hint dep-detect-warn', T('settings.depsDetectFail')));
    body.appendChild(div('dep-summary', summaryEl,
      h('span', { class: 'dep-summary-note' }, T('settings.depsStatusNote'))));

    function makeSection(title, desc, list, sectionIcon) {
      const card = div('card dep-section');
      card.appendChild(div('card-title', icon(sectionIcon), ' ' + title));
      card.appendChild(div('set-desc dep-section-desc', desc));
      const grid = div('dep-grid');
      for (const item of list) grid.appendChild(makeCard(item));
      card.appendChild(grid);
      return card;
    }

    function makeCard(item) {
      const app = item.appId ? appMeta(item.appId) : null;
      let ready = isReady(item);
      const name = item.kind === 'engine' ? label(item, 'nameZh', 'nameEn') : appName(item.appId);
      const size = item.sizeZh
        ? label(item, 'sizeZh', 'sizeEn')
        : (app ? (lang === 'en' ? app.sizeEn : app.sizeZh) : '');
      const note = label(item, 'noteZh', 'noteEn');
      const officialUrl = item.officialUrl || (app && app.officialUrl);
      const card = div('dep-card');
      const readyText = item.id === 'libreoffice' && office && office.office && !office.soffice
        ? T('settings.depsOfficeCom')
        : T('settings.depsReady');
      const tag = h('span', { class: 'tag ' + (ready ? 'tag-green' : 'tag-gray') },
        ready ? readyText : T('settings.depsMissing'));
      card.appendChild(div('dep-head',
        div('dep-icon', icon(item.icon || 'box')),
        div('dep-title',
          div('dep-name', name),
          div('dep-meta', (item.required ? T('settings.depsRequiredTag') : T('settings.depsOptionalTag'))
            + (size ? ' · ' + size : ''))),
        tag));
      card.appendChild(div('dep-note', note));

      const actions = div('dep-actions');
      const stateEl = div('dep-status', '');
      let progress = null;
      if (win.ui && typeof win.ui.progressEl === 'function') {
        progress = win.ui.progressEl();
        progress.hide();
      }
      let installBtn = null;
      const canInstall = item.kind === 'engine' || (app && app.wingetId);
      if (!ready && canInstall && isDesktop) {
        installBtn = btn(T('settings.depsInstall'), 'btn-sm btn-text', async () => {
          if (item.kind === 'engine') {
            await installFfmpegEngine(item, stateEl, tag, installBtn, progress, () => {
              if (!ready && item.required) {
                ready = true;
                coreReady += 1;
                updateSummary();
              }
            });
          } else {
            await installCatalogApp(item.appId, stateEl, installBtn, (r) => {
              if (r && r.installed) {
                tag.textContent = T('settings.depsReady');
                tag.className = 'tag tag-green';
                if (!ready && item.required) {
                  ready = true;
                  coreReady += 1;
                  updateSummary();
                }
              } else if (r && r.needsCheck) {
                /* winget 装完了但固定路径没找到：状态已由公共函数写成
                 * 「安装完成但未找到」，这里不再重复安装。 */
                tag.textContent = T('settings.depsInstalledNoPath');
                tag.className = 'tag tag-orange';
              }
              if (installBtn) installBtn.remove();
            });
          }
        });
        actions.appendChild(installBtn);
      }
      if (officialUrl) {
        actions.appendChild(btn(
          ready ? T('settings.depsOfficialOpen') : T('settings.depsOfficial'),
          'btn-sm btn-text',
          () => {
            invoke(Channels.CHANNELS.SHELL.OPEN_URL, officialUrl)
              .catch((e) => toast((e && e.message) || String(e), 'error'));
          }
        ));
      }
      card.appendChild(actions);
      if (progress) card.appendChild(progress.el);
      card.appendChild(stateEl);
      return card;
    }

    async function installFfmpegEngine(item, stateEl, tagEl, buttonEl, progress, onReady) {
      if (!isDesktop) {
        toast(T('settings.depsDesktopOnly'), 'warn');
        return;
      }
      const seq = String(Math.floor(Math.random() * 10000)).padStart(4, '0');
      const reqId = String(Date.now()) + seq;
      const jobId = 'dl' + reqId;
      let unsub = null;
      if (buttonEl) buttonEl.disabled = true;
      if (progress) { progress.show(); progress.set(0); }
      stateEl.textContent = T('settings.depsFfmpegDownload');
      const alive = () => stateEl.isConnected !== false;
      unsub = win.JobPrefix && win.JobPrefix.subscribe
        ? win.JobPrefix.subscribe('dl', (d) => {
          if (!alive()) return;
          try {
            const j = JSON.parse(d.data || '{}');
            if (j.stage === 'extract') {
              stateEl.textContent = T('settings.depsFfmpegExtract');
              return;
            }
            if (j.totalMB) {
              stateEl.textContent = T('settings.depsFfmpegProgress', {
                a: (Number(j.mb) || 0).toFixed(1),
                b: (Number(j.totalMB) || 0).toFixed(1),
                c: Math.round(Number(j.pct) || 0),
              });
              if (progress) progress.set(Number(j.pct) || 0);
            }
          } catch (e) { /* 单条进度解析失败不能打断下载 */ }
        }, { claimId: jobId })
        : null;
      try {
        const r = await invoke(Channels.CHANNELS.FFMPEG.DOWNLOAD, 'npmmirror', reqId);
        if (!alive()) return;
        if (r && r.ffmpeg) {
          if (progress) progress.set(100);
          stateEl.textContent = T('settings.depsFfmpegDone');
          tagEl.textContent = T('settings.depsReady');
          tagEl.className = 'tag tag-green';
          if (buttonEl) buttonEl.remove();
          if (typeof onReady === 'function') onReady();
          toast(T('settings.depsInstallDone', { app: 'FFmpeg' }), 'success', 2600);
        } else {
          stateEl.textContent = T('settings.depsFfmpegFail');
        }
      } catch (e) {
        const msg = (win.api && win.api.errText) ? win.api.errText(e) : String(e);
        stateEl.textContent = T('settings.depsFfmpegFail');
        toast(T('settings.depsInstallFail', { err: msg }), 'error', 5200);
      } finally {
        try { if (unsub) unsub(); } catch (e) { /* ignore */ }
        if (progress) progress.hide();
        if (buttonEl) buttonEl.disabled = false;
      }
    }

    body.appendChild(makeSection(T('settings.depsCore'), T('settings.depsCoreDesc'), coreItems, 'download'));
    body.appendChild(makeSection(T('settings.depsOptional'), T('settings.depsOptionalDesc'), optionalItems, 'box'));
    body.appendChild(div('field-hint dep-footnote', T('settings.depsFootnote')));
  }

  function drawDefaults(body, token) {
    if (!win.PrefsSpec) {
      body.appendChild(div('set-row', div('', div('set-desc', T('settings.prefGroup.unavailable')))));
      return;
    }
    const SPECS = win.PrefsSpec.SPECS;
    for (const g of PREF_GROUPS) {
      const card = div('card');
      card.appendChild(div('card-title', T(g.title)));
      for (const key of g.keys) {
        const spec = SPECS[key];
        if (!spec) continue;   // 规格表改了名字时不会整页炸
        const row = div('set-row', div('',
          div('set-label', T('pref.' + key)),
          div('set-desc', T('pref.' + key + '.desc'))));
        const cur = Prefs.get(key);
        let ctrl;
        if (spec.type === 'bool') {
          /* 布尔项用开关；回调里写 store 并提示。 */
          ctrl = switchEl(cur === true, async (v) => {
            try {
              await Prefs.set(key, v);
              toast(T('settings.prefSaved'), 'success', 1400);
            } catch (e) { toast(e.message, 'error'); ctrl.set(!v); }
          });
        } else {
          /* 数值项用下拉而不是输入框：
           * ① 区间/步长已经在规格表里了，下拉天然不会越界；
           * ② 数字框要额外处理滚轮、空值、非数字，而下拉没有这些问题。 */
          ctrl = h('select', { class: 'select input-sm' });
          for (let n = spec.min; n <= spec.max; n += spec.step) {
            const label = spec.unit ? (n + ' ' + spec.unit) : String(n);
            ctrl.appendChild(h('option', { value: String(n) }, label));
          }
          /* 【normalize 保证返回值一定落在网格上】
           * 早期版本这里还要判"是否在选项里、否则回落到默认值"，
           * 那是在补偿 normalize 没做步长对齐的缺陷 —— 结果就是
           * 手工改配置文件写 80、界面显示成空选中（真机踩过）。
           * 现在对齐逻辑在规格层统一做好了，这里直接赋即可。 */
          ctrl.value = String(win.PrefsSpec.normalize(key, cur));
          ctrl.addEventListener('change', async () => {
            try {
              const n = await Prefs.set(key, ctrl.value);
              ctrl.value = String(n);
              toast(T('settings.prefSaved'), 'success', 1400);
            } catch (e) {
              /* Prefs.set 已把内存缓存回滚；这里把下拉框也拉回真实值，
               * 避免界面显示新值、磁盘还是旧值。 */
              ctrl.value = String(Prefs.get(key));
              toast(e.message, 'error');
            }
          });
        }
        row.appendChild(div('set-control', ctrl));
        card.appendChild(row);
      }
      body.appendChild(card);
    }
    if (token !== undefined && token !== drawToken) return;
  }

  function drawAppearance(body, token) {
    /* ---- 第一块：明暗模式 ---- */
    const row = div('set-row', div('', div('set-label', T('settings.mode')), div('set-desc', T('settings.appearanceDesc'))));
    body.appendChild(row);

    /* Win11 风格主题卡片：迷你预览 + 点击即切换。
       预览色值全部走 CSS 变量（见下方 MODE_VARS），不再写死十六进制。 */
    const grid = div('theme-cards');
    const MODES = [
      { id: 'light', name: T('settings.mode.light') },
      { id: 'dark', name: T('settings.mode.dark') },
      { id: 'system', name: T('settings.mode.system') }
    ];
    let currentMode = null;
    const cards = [];
    /* 预览用 CSS 变量而不是写死色值：这样预览会跟着当前配色主题走，
       否则选了鎏金/樱粉，明暗预览里还是极地白的灰底，看着自相矛盾。 */
    const MODE_VARS = {
      light: { page: 'var(--l-page-bg)', card: 'var(--l-card-bg)', line: 'var(--l-border)', primary: 'var(--l-primary)' },
      dark: { page: 'var(--d-page-bg)', card: 'var(--d-card-bg)', line: 'var(--d-border)', primary: 'var(--d-primary)' }
    };
    function preview(m) {
      const pv = div('theme-preview');
      const isSystem = m.id === 'system';
      // 跟随系统：左浅右深拼接
      pv.style.background = isSystem
        ? 'linear-gradient(115deg, var(--l-page-bg) 49.5%, var(--d-page-bg) 50.5%)'
        : MODE_VARS[m.id].page;
      const v = MODE_VARS[isSystem ? 'light' : m.id];
      const v2 = MODE_VARS[isSystem ? 'dark' : m.id];
      const bar = div('tp-titlebar');
      bar.style.background = isSystem
        ? 'linear-gradient(115deg, var(--l-card-bg) 49.5%, var(--d-card-bg) 50.5%)'
        : v.card;
      const bodyEl = div('tp-body');
      const side = div('tp-side');
      side.style.background = isSystem
        ? 'linear-gradient(115deg, var(--l-card-bg) 49.5%, var(--d-card-bg) 50.5%)'
        : v.card;
      const content = div('tp-content');
      for (let i = 0; i < 3; i++) {
        const line = div('tp-line');
        if (i === 0) {
          // 第一根用主题主色，让预览体现当前配色
          line.style.background = isSystem
            ? 'linear-gradient(115deg, var(--l-primary) 49.5%, var(--d-primary) 50.5%)'
            : v.primary;
          line.style.height = '16px'; line.style.borderRadius = '4px'; line.style.width = '70%';
        } else {
          line.style.background = i === 1 ? v.line : v2.line;
        }
        content.appendChild(line);
      }
      bodyEl.appendChild(side); bodyEl.appendChild(content);
      pv.appendChild(bar); pv.appendChild(bodyEl);
      const check = div('tc-check', icon('check'));
      check.style.position = 'absolute';
      pv.style.position = 'relative';
      pv.appendChild(check);
      return pv;
    }
    function refreshSelected() {
      cards.forEach(c => c.el.classList.toggle('selected', c.mode === currentMode));
    }
    for (const m of MODES) {
      const card = div('theme-card');
      card.appendChild(preview(m));
      card.appendChild(div('tc-name2', MN(m) + (m.id === 'system' ? T('settings.mode.auto') : '')));
      card.addEventListener('click', async (e) => {
        const rect = card.getBoundingClientRect();
        await changeTheme(m.id, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
        /* 分区已切走时这张卡属于已丢弃的 DOM，别再改 currentMode（R24-33）。 */
        if (token !== undefined && token !== drawToken) return;
        /* 以磁盘里的值为准：写盘失败时 changeTheme 只弹错、不改主题，
         * 这里若直接设成 m.id 就会出现“勾在新卡片上、界面还是旧主题”。 */
        let savedMode = m.id;
        try { savedMode = await invoke(Channels.CHANNELS.STORE.GET, 'settings.theme', m.id); }
        catch (err) { savedMode = m.id; }
        if (token !== undefined && token !== drawToken) return;
        currentMode = savedMode || m.id;
        refreshSelected();
      });
      cards.push({ el: card, mode: m.id });
      grid.appendChild(card);
    }
    invoke(Channels.CHANNELS.STORE.GET, 'settings.theme', 'system').then(m => {
      if (token !== undefined && token !== drawToken) return;
      currentMode = m || 'system'; refreshSelected();
    }).catch(() => { /* 读不到就保持未选中，别让设置页因一次读失败空白 */ });
    // 主题卡片放在标题下方独立区域
    row.style.display = 'block';
    row.appendChild(grid);

    /* ---- 第二块：配色主题 ---- */
    const row2 = div('set-row', div('', div('set-label', T('settings.accent')), div('set-desc', T('settings.accentDesc'))));
    body.appendChild(row2);

    const accentGrid = div('accent-grid');
    const accentSwatches = [];
    function refreshAccent() {
      accentSwatches.forEach(sw => sw.el.classList.toggle('selected', sw.id === currentAccent));
    }
    for (const a of ACCENTS) {
      const card = div('accent-card');
      card.dataset.accent = a.id; // 预览块用 data-accent 取到该套主题的 CSS 变量
      const sw = div('accent-swatches');
      // 上下两个色点分别取该主题的浅色主色与深色主色
      const lightDot = div('accent-dot light');
      const darkDot = div('accent-dot dark');
      sw.appendChild(lightDot); sw.appendChild(darkDot);
      card.appendChild(sw);
      card.appendChild(div('tc-name2', a.name));
      card.appendChild(div('accent-desc', a.desc));
      card.addEventListener('click', async () => {
        try {
          await invoke(Channels.CHANNELS.STORE.SET, 'settings.accent', a.id);
        } catch (e) {
          /* 桌面版写盘失败不能继续换色并报“已应用”：那会让用户以为
           * 下次启动还会是这个配色。浏览器预览没有主进程存储，直接生效。 */
          if (isDesktop) {
            toast(T('settings.accentFail', { err: (e && e.message) || String(e) }), 'error');
            return;
          }
        }
        setAccent(a.id);
        refreshAccent();
        toast(T('settings.accentOk', { name: a.name }), 'success', 1200);
      });
      accentSwatches.push({ el: card, id: a.id });
      accentGrid.appendChild(card);
    }
    refreshAccent();
    row2.style.display = 'block';
    row2.appendChild(accentGrid);
    // 侧边栏收起已由侧栏底部按钮提供，此处不再重复放开关
  }
  /* 高危功能：默认全部关闭，逐项开启。开启任一项都会二次确认。 */
  async function drawDanger(body, token) {
    let info;
    try { info = await invoke(Channels.CHANNELS.DANGEROUS.LIST); }
    catch (e) {
      body.appendChild(div('field-err', T('danger.readFail', { err: e.message })));
      return;
    }
    if (token !== undefined && token !== drawToken) return;

    /* 横幅标题必须跟真实开关状态走：原先无论开了几项都写「未启用」，
     * 用户开启能力后回到本页会以为没有生效。 */
    const caps = Array.isArray(info.caps) ? info.caps : [];
    const enabledCount = caps.filter((c) => c && c.enabled).length;
    const banner = div('danger-banner');
    const bannerTitle = enabledCount === 0
      ? T('danger.disabled')
      : (caps.length > 0 && enabledCount >= caps.length)
        ? T('danger.allEnabled')
        : T('danger.partial', { n: enabledCount });
    banner.appendChild(div('danger-banner-title', icon('alert'), bannerTitle));
    /* 【{name} 必须真的传进来】danger.text 里带 {name} 占位符，
     * 早期调用时一个变量都没传，于是中英界面都原样显示
     * 「「{name}」涉及的破坏性操作……」—— 占位符直接漏在界面上。
     * 这条横幅讲的是整个分区，所以传分区名（危险功能本身）。 */
    banner.appendChild(div('danger-banner-text', enabledCount === 0
      ? T('danger.text', { name: T('danger.category') })
      : T('danger.partialText', { n: enabledCount })));
    body.appendChild(banner);

    for (const c of caps) {
      const row = div('set-row danger-row');
      /* 给行一个可寻址的标记：跳转时要靠它找到"这一项"。
       * data-cap 用能力 id（file-delete / junk-clean…），与主进程
       * DANGEROUS_CAPS 的 id 一致，不是显示名 —— 显示名会随语言变。 */
      row.dataset.cap = c.id;
      const left = div('');
      left.appendChild(div('set-label', c.name));
      left.appendChild(div('set-desc', c.desc));
      row.appendChild(left);
      const sw = switchEl(c.enabled, async (v) => {
        // 开启高危能力必须二次确认，且要复述具体是哪个能力
        if (v) {
          const ok = await confirmBox({
            title: T('danger.enableTitle'),
            message: T('danger.enableMsg', { name: c.name, desc: c.desc }),
            danger: true, okText: T('danger.enableOk')
          });
          if (!ok) { sw.set(false); return; }
        }
        try {
          await invoke(Channels.CHANNELS.DANGEROUS.SET, c.id, v);
          /* refresh() 会重建整个设置页 DOM，滚动容器回到顶部；高危开关
           * 多半在页面下半段，用户一开就“飞回顶部”会以为点错了。
           * 先记下滚动位置，重绘后还原。 */
          const scroller = body.closest ? body.closest('.content') : null;
          const scrollTop = scroller ? scroller.scrollTop : 0;
          await refresh(); // 重新读取高危状态并重绘，工具卡片的红/灰随之更新
          if (scroller) scroller.scrollTop = scrollTop;
          toast(v ? T('danger.enabled', { name: c.name }) : T('danger.disabledToast', { name: c.name }), v ? 'warn' : 'success');
        } catch (e) { sw.set(!v); toast(e.message, 'error'); }
      }, c.name);
      row.appendChild(div('set-control', sw));
      body.appendChild(row);

      /* 【定位到调用方指定的那个开关】
       * 这段必须在 row 已经 append 之后 —— scrollIntoView 对游离节点无效，
       * 拿不到布局也就没有滚动。 */
      if (focusDangerCap === c.id) {
        focusDangerCap = null;   // 只消费一次：之后的重绘不再抢焦点
        /* 下一帧再滚：此时 body 刚填完，若同帧滚动，浏览器可能还没算好
         * 布局高度（尤其 danger 分区是异步画的，banner 高度依赖字体）。
         * prefers-reduced-motion 下仍然滚动（那是位置信息，不是装饰），
         * 但去掉高亮动画 —— 交给 CSS 的 media query 处理。 */
        requestAnimationFrame(() => {
          try { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { row.scrollIntoView(); }
          row.classList.add('danger-row-focus');
          /* 高亮闪一下就去掉：留下常驻的边框会让用户以为这一项被选中了。 */
          setTimeout(() => row.classList.remove('danger-row-focus'), 1600);
          /* 把焦点也移过去，键盘用户可以立刻按空格开启 ——
           * 这正是这类"被门禁拦住"场景下用户唯一想做的动作。 */
          try { const swEl = row.querySelector('.switch'); if (swEl) swEl.focus(); } catch (e) {}
        });
      }
    }

    const tip = div('field-hint', { style: { marginTop: '14px' } }, T('danger.tip'));
    body.appendChild(tip);
    /* 【开发环境不走门禁，必须在这里说明而不是让用户/后来的审查者猜】
     * "改用户 PATH 却不在高危清单里"看起来像漏洞，实际是产品决策
     * （默认加入 + 可撤销 + 只写 HKCU + 改前备份）。不写明，下一个人
     * 会把它当缺陷加回门禁 —— 那会把「默认加入用户环境」的默认行为挡死。
     * 审查记录 docs/review-round5.md P2-9 与交接文档坑 31 都指向这里。 */
    const envNote = div('field-hint', { style: { marginTop: '4px' } }, T('danger.envNote'));
    body.appendChild(envNote);
  }
  async function drawData(body, token) {
    let userData = T('settings.browserMode');
    if (isDesktop) { try { userData = (await invoke(Channels.CHANNELS.APP.GET_INFO)).userData; } catch (e) {} }
    if (token !== undefined && token !== drawToken) return;
    body.appendChild(div('set-row', div('', div('set-label', T('data.dir')), div('set-desc', T('data.dirDesc')), div('set-desc mono', userData)), div('set-control', btn(T('data.openDir'), 'btn-sm btn-secondary', async () => {
      if (!isDesktop) return toast(T('settings.browserNA'), 'warn');
      try { await invoke(Channels.CHANNELS.FS.OPEN_PATH, userData); } catch (e) { toast(e.message, 'error'); }
    }))));
    body.appendChild(div('set-row', div('', div('set-label', T('data.clear')), div('set-desc', T('data.clearDesc'))), div('set-control', btn(T('data.clearBtn'), 'btn-sm btn-danger-plain', async () => {
      if (!(await confirmBox({ title: T('data.clear'), message: T('data.clearConfirm'), danger: true, okText: T('data.clearBtn') }))) return;
      const prevRecents = Array.isArray(state.recents) ? state.recents.slice() : [];
      try {
        await invoke(Channels.CHANNELS.STORE.SET, 'recents', []);
      } catch (e) {
        toast(T('data.clearFail') + ((e && e.message) || e), 'error');
        return;
      }
      try {
        await invoke(Channels.CHANNELS.STORE.SET, 'clipHistory', []);
      } catch (e) {
        /* 两个键不是原子写入：最近使用已经清掉、剪贴板没清掉时，
         * 不能只报失败就结束，否则重启后最近使用凭空消失、剪贴板还在，
         * 用户看到的是“清了一半”。把最近使用恢复成清空前的内容。 */
        try { await invoke(Channels.CHANNELS.STORE.SET, 'recents', prevRecents); } catch (e2) { /* 恢复失败只能保留上一轮的值 */ }
        toast(T('data.clearFail') + ((e && e.message) || e), 'error');
        return;
      }
      state.recents = [];
      toast(T('data.clearOk'), 'success');
      render();
    }))));
    body.appendChild(div('set-row', div('', div('set-label', T('data.privacy')), div('set-desc', T('data.privacyDesc')))));
    await drawCrashSection(body, token);
    if (token !== undefined && token !== drawToken) return;
    drawFactorySection(body, token);
  }
  /* 「隐藏的卡片」分区。绘制逻辑在 lib/card-menu.js（它持有隐藏集合与持久化），
   * 这里只转发；模块缺失时给出空态而不是空白面板 —— 空白面板会让用户以为
   * 「设置项丢了」，而实际只是脚本没加载。 */
  function drawHidden(body) {
    const cm = win.CardMenu;
    if (!cm || typeof cm.renderHiddenSection !== 'function') {
      body.appendChild(div('empty-tip', T('settings.hiddenEmpty')));
      return;
    }
    cm.renderHiddenSection(body);
  }

  /* ============ 崩溃日志（设置 → 数据 的最后一个分区） ============
   * 打包后的 exe 没有控制台，出问题时用户手上没有任何可查的东西。
   * 这里给一个入口：上次是否异常退出 / 有没有日志 / 能不能直接发给我们。
   *
   * 【为什么日志正文要点开才读】
   * 日志可能有几十 KB。设置页一打开就读会把整段文本塞进 IPC 与 DOM，
   * 而 99% 的情况下用户并不需要看它 —— 只在点「查看」时才按需拉。
   *
   * 【为什么单独一个函数而不是塞进 drawData】
   * drawData 已经有一堆 await，出错时的 token 校验会越来越难跟踪。
   * 拆开之后这一段的失败只影响它自己的区块，不会让整个「数据」面板空白。 */
  async function drawCrashSection(body, token) {
    let info = null;
    try { info = await invoke(Channels.CHANNELS.APP.CRASH_INFO); } catch (e) { info = null; }
    if (token !== undefined && token !== drawToken) return;

    // 读不到（浏览器模式 / 老版本主进程）就整块不显示，不占位、不报错
    if (!info) return;

    const crashed = !!info.lastSessionCrashed;
    const hasLog = info.count > 0;

    const detail = div('set-row-detail');
    detail.style.display = 'none';
    detail.style.marginTop = '8px';

    const viewBtn = btn(T('crash.view'), 'btn-sm btn-secondary', async () => {
      if (detail.style.display === 'none') {
        try {
          const r = await invoke(Channels.CHANNELS.APP.CRASH_READ, 32 * 1024);
          detail.innerHTML = '';
          if (!r || !r.text) {
            detail.appendChild(div('field-hint', T('crash.empty')));
          } else {
            if (r.truncated) detail.appendChild(div('field-hint', T('crash.truncated')));
            // 用 <pre> 而不是 div：日志里的缩进与换行必须原样保留，
            // 堆栈一旦折行就没法看了。用户选择复制，所以不设 user-select:none。
            const pre = h('pre', { class: 'crash-log' }, r.text);
            detail.appendChild(pre);
          }
        } catch (e) {
          detail.innerHTML = '';
          detail.appendChild(div('field-err', T('crash.readFail', { err: (e && e.message) || String(e) })));
        }
        detail.style.display = 'block';
      } else {
        detail.style.display = 'none';
      }
    });
    /* data 属性只为可测性：文案随语言变（"查看" / "View"），
     * 测试按文本找按钮在英文界面下会失效。 */
    viewBtn.dataset.crashView = '1';

    const row = div('set-row', div('',
      div('set-label', hasLog || crashed ? T('crash.title') : T('crash.titleEmpty')),
      div('set-desc', hasLog
        ? T('crash.descCount', { n: info.count, size: fmtBytes(info.totalBytes) })
        : T('crash.descNone')),
      // 上次异常退出是一次性提示：这次启动告诉用户，之后就该消失
      crashed ? div('set-desc', { style: { color: 'var(--warning-text)', marginTop: '2px' } }, icon('alert'), T('crash.lastAbnormal')) : null
    ));
    const ctl = div('set-control', { style: { display: 'flex', gap: '6px' } });
    if (hasLog) ctl.appendChild(viewBtn);
    ctl.appendChild(btn(T('crash.openDir'), 'btn-sm btn-text', async () => {
      try { await invoke(Channels.CHANNELS.APP.CRASH_REVEAL); } catch (e) { toast(e.message, 'error'); }
    }));
    if (hasLog) {
      ctl.appendChild(btn(T('crash.clear'), 'btn-sm btn-text', async () => {
        if (!(await confirmBox({ title: T('crash.clear'), message: T('crash.clearConfirm'), okText: T('crash.clear') }))) return;
        try {
          const n = await invoke(Channels.CHANNELS.APP.CRASH_CLEAR);
          toast(T('crash.cleared', { n: n }), 'success');
          render();
        } catch (e) { toast(e.message, 'error'); }
      }));
    }
    row.appendChild(ctl);
    body.appendChild(row);
    body.appendChild(detail);
  }

  /* ============ 恢复出厂设置（数据页的最后一个动作） ============
   * 放在崩溃日志之后，而不是夹在「清除使用记录」旁边：它清空的范围包含
   * 收藏、快捷项与笔记，破坏性远大于日常清理，需要用户滚到页尾才能碰到。
   *
   * 备份由主进程负责。界面只做二次确认和忙碌态，不自己删任何文件 ——
   * 渲染层没有权限知道 userData 下哪些目录属于应用，哪些是用户文件。 */
  function drawFactorySection(body, token) {
    if (token !== undefined && token !== drawToken) return;
    const resetBtn = btn(T('data.factoryBtn'), 'btn-sm btn-danger-plain', async () => {
      if (!isDesktop) return toast(T('data.factoryBrowser'), 'warn');
      if (!(await confirmBox({
        title: T('data.factory'),
        message: T('data.factoryConfirm'),
        danger: true,
        okText: T('data.factoryBtn'),
      }))) return;
      resetBtn.disabled = true;
      resetBtn.textContent = T('data.factoryBusy');
      try {
        await invoke(Channels.CHANNELS.APP.FACTORY_RESET, 'RESET');
        toast(T('data.factoryOk'), 'success');
      } catch (e) {
        resetBtn.disabled = false;
        resetBtn.textContent = T('data.factoryBtn');
        toast(T('data.factoryFail') + ((e && e.message) || e), 'error');
      }
    });
    if (!isDesktop) {
      resetBtn.disabled = true;
      resetBtn.title = T('data.factoryBrowser');
    }
    const row = div('set-row factory-reset-row',
      div('', div('set-label', T('data.factory')), div('set-desc', T('data.factoryDesc'))),
      div('set-control', resetBtn));
    body.appendChild(row);
  }

  /* ============ 更新历史（关于页内） ============
   * 数据来自 docs/release-notes/vX.Y.Z.md（见 lib/release-notes.js）。
   * 列表只取元数据，点开某一版才通过 IPC 读正文 —— 设置页打开时
   * 不该为了一个折叠区把 50 多份 Markdown 全搬进渲染进程。 */
  function openUpdateHistory(versions, currentVersion) {
    const hint = div('field-hint', T('about.historyHint', { n: versions.length }));
    const list = div('release-history-list');

    for (let i = 0; i < versions.length; i++) {
      const entry = versions[i] || {};
      const isCurrent = !!currentVersion && entry.version === currentVersion;
      const item = h('details', {
        class: 'release-history-item' + (isCurrent ? ' is-current' : ''),
        open: i === 0,
      });
      const summary = h('summary', { class: 'release-history-summary' });
      summary.appendChild(h('span', { class: 'release-history-version' }, 'v' + entry.version));
      summary.appendChild(h('span', {
        class: 'release-history-name',
        title: entry.title || entry.summary || '',
      }, entry.title || entry.summary || T('about.historyUntitled')));
      if (isCurrent) {
        summary.appendChild(h('span', { class: 'release-history-badge' }, T('about.historyCurrent')));
      }
      item.appendChild(summary);

      const content = div('release-history-content');
      item.appendChild(content);
      let loaded = false;
      let loading = false;
      const fill = async () => {
        if (loaded || loading) return;
        /* 弹窗已经关掉时不再发 IPC：setTimeout(fill, 0) 可能在用户
         * 快速关闭后才执行，日志内容没必要再读。 */
        if (!content.isConnected) return;
        loading = true;
        content.textContent = '';
        content.appendChild(div('field-hint', T('about.historyLoading')));
        try {
          const r = await invoke(Channels.CHANNELS.APP.UPDATE_HISTORY, entry.version);
          if (!content.isConnected) return; // 弹窗已关，不再改动已丢弃的 DOM
          content.textContent = '';
          const md = r && r.markdown ? String(r.markdown) : '';
          if (!md) throw new Error(T('about.historyUntitled'));
          /* 与 dev.js 的 Markdown 预览保持同一策略：有 marked + DOMPurify
           * 才渲染 HTML，缺一个就退回纯文本，绝不把未净化的 HTML 塞进 DOM。 */
          if (!win.marked || !win.DOMPurify) {
            content.appendChild(h('pre', { class: 'release-history-raw' }, md));
          } else {
            const view = div('md-view release-history-md');
            view.innerHTML = win.DOMPurify.sanitize(win.marked.parse(md));
            content.appendChild(view);
          }
          loaded = true;
        } catch (e) {
          if (!content.isConnected) return;
          content.textContent = '';
          content.appendChild(div('field-err', T('about.historyLoadFail', {
            err: (e && e.message) || String(e),
          })));
        } finally {
          loading = false;
        }
      };
      item.addEventListener('toggle', () => { if (item.open) fill(); });
      list.appendChild(item);
      /* details 在 modal 的 body 回调里才真正挂到 DOM。这里同步调用 fill()
       * 时 content 还没连接，若 IPC 恰好很快返回，isConnected 检查会把结果
       * 丢掉，首个版本永远停在「正在读取」。推迟到本轮调用栈结束后再读。 */
      if (item.open) setTimeout(fill, 0);
    }

    win.ui.modal({
      title: T('about.historyTitle'),
      body: (b) => {
        b.appendChild(hint);
        b.appendChild(list);
      },
      width: 820,
    });
  }

  async function drawUpdateHistory(body, token) {
    /* 浏览器调试模式没有主进程，读不到 docs；整块不显示，不留死按钮。 */
    if (!isDesktop) return;

    const meta = div('set-desc', T('about.historyLoading'));
    const row = div('set-row',
      div('', div('set-label', T('about.history')), meta));
    const openBtn = btn(T('about.historyOpen'), 'btn-sm btn-secondary', () => {});
    openBtn.dataset.releaseHistory = '1';
    openBtn.disabled = true;
    row.appendChild(div('set-control', openBtn));
    body.appendChild(row);

    let data;
    try {
      data = await invoke(Channels.CHANNELS.APP.UPDATE_HISTORY);
    } catch (e) {
      if (token !== undefined && token !== drawToken) return;
      meta.textContent = T('about.historyLoadFail', { err: (e && e.message) || String(e) });
      return;
    }
    if (token !== undefined && token !== drawToken) return;

    const versions = data && Array.isArray(data.versions) ? data.versions : [];
    if (!versions.length) {
      meta.textContent = T('about.historyEmpty');
      return;
    }
    meta.textContent = T('about.historyCount', { n: versions.length });
    openBtn.disabled = false;
    openBtn.onclick = () => openUpdateHistory(versions, data.currentVersion || '');
  }

  /* ============ 关于（设置页的一个分区，不再是独立页面） ============
     原来「关于」是侧栏一级入口、独占一整页，但内容只有版本号、运行环境三行
     和「检查更新」，一页装这点东西太薄，还多占一个导航位。
     现在作为设置的第五个分区，复用同一套 set-row 排版。
     注意：它仍然是**唯一的版本/更新入口**，别处不要再放检查更新。 */
  async function drawAbout(body, token) {
    /* 正常入口已经由 drawBody 清理过一次；这里再兜一次，保证直接调用
     * drawAbout（测试/极端分支）也不会把上一份订阅带进来。 */
    cleanupAboutSection();
    /* 页面级退订必须在下一次 await 之前登记：GET_INFO / 更新历史都可能
     * 等一会儿，用户若在这段时间离开设置页，runPageCleanup 已经清空队列，
     * 之后回来的异步绘制再登记清理函数就会挂到下一页上，旧订阅永远没人退。
     * 这里先登记；清理器同时让 drawToken 前进，下面 await 回来会直接放弃。 */
    if (win.App && typeof win.App.onCleanup === 'function' && !aboutCleanupRegistered) {
      aboutCleanupRegistered = true;
      win.App.onCleanup(() => {
        aboutCleanupRegistered = false;
        drawToken += 1;
        const fn = aboutCleanupLive;
        aboutCleanupLive = null;
        if (fn) { try { fn(); } catch (e) {} }
      });
    }
    let info;
    try { info = await invoke(Channels.CHANNELS.APP.GET_INFO); }
    catch (e) {
      body.appendChild(div('field-hint', T('settings.readInfoFail', { err: (e && e.message || e) })));
      return;
    }
    if (token !== undefined && token !== drawToken) return;

    /* 本次「检查更新」的退订函数，存在这个页面的闭包里。
     * 之前是每次点击都 win.App.onCleanup(() => unsub…)，而 onCleanup 按
     * 函数引用去重，每次都是新闭包 → 去重必然失效，连点五次就积五个。
     * 改成页面级只登记一个清理：它读的是这段闭包里最新的 updUnsub。 */
    let updUnsub = null;
    let autoUpdUnsub = null;

    const updLine = h('div', { class: 'field-hint', style: { padding: '8px 4px 0' } }, '');
    const updActions = div('', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', padding: '8px 4px 0' } });
    const checkBtn = btn(T('about.checkUpdate'), 'btn-sm btn-secondary', checkUpdate);

    /* ===== 自动更新（NSIS 安装版）=====
     * 这一块只在安装版有意义：便携版没有安装目录可替换，主进程
     * 的 shouldAutoUpdate 会直接判定为 portable 并跳过。
     * 【为什么不显示在便携版】让用户看到"自动更新"却没有效果是最差的体验，
     * 所以这里先查状态，state 为 idle 且不是安装版就整块隐藏。 */
    const autoUpdLine = h('div', {
      class: 'field-hint',
      style: { padding: '8px 4px 0', display: 'none' },
    });
    const installNowBtn = btn(T('update.installNow'), 'btn-sm btn-primary', async () => {
      /* 【这里必须用户主动点】下载是静默的，安装不是。
       * 主进程还会再查一次"有没有任务在跑"，有就拒绝 —— 避免把用户的活扔掉。 */
      installNowBtn.disabled = true;
      try {
        await invoke(Channels.CHANNELS.UPDATE.INSTALL_NOW);
        autoUpdLine.textContent = T('update.installing');
      } catch (e) {
        installNowBtn.disabled = false;
        autoUpdLine.textContent = win.api.errText(e);
        autoUpdLine.style.color = 'var(--danger-text, #C62828)';
      }
    }, 'download');
    installNowBtn.style.display = 'none';

    /* 刷新自动更新状态：主进程是唯一真相来源，渲染层不自己算 */
    async function refreshAutoUpdate() {
      try {
        const st = await invoke(Channels.CHANNELS.UPDATE.AUTO_STATE);
        /* idle 且没有下载好的包 → 整块不显示，不占版面 */
        if (!st || (st.state === 'idle' && !st.readyToInstall)) {
          autoUpdLine.style.display = 'none';
          installNowBtn.style.display = 'none';
          return;
        }
        autoUpdLine.style.display = '';
        autoUpdLine.textContent = st.text || '';
        autoUpdLine.style.color = st.state === 'error' ? 'var(--danger-text, #C62828)' : '';
        /* 只有"下载完成"才给安装按钮 —— 其他状态给按钮点了也没用 */
        installNowBtn.style.display = st.readyToInstall ? '' : 'none';
      } catch (e) {
        /* 查状态失败不打扰用户：这块本来就是可选的 */
        autoUpdLine.style.display = 'none';
        installNowBtn.style.display = 'none';
      }
    }

    /* 订阅主进程推来的状态（下载进度等）。
     * 【必须登记退订】这是全局通道，不订阅会自动累积。 */
    try {
      autoUpdUnsub = win.api.on(Channels.CHANNELS.UPDATE.STATE_PUSH, () => { refreshAutoUpdate(); });
    } catch (e) { autoUpdUnsub = null; }
    refreshAutoUpdate();

    /* 把本次绘制的两条退订合成一个清理器。分区切换时 drawAbout 开头会
     * 主动调用上一份；页面离开时由只登记一次的 App.onCleanup 兜底。
     * 这样既不会在分区来回切换时累积监听，也不会因为每次重画都登记新
     * 闭包而让 onCleanup 的去重失效。 */
    const cleanupAbout = () => {
      if (updUnsub) { try { updUnsub(); } catch (e) {} updUnsub = null; }
      if (autoUpdUnsub) { try { autoUpdUnsub(); } catch (e) {} autoUpdUnsub = null; }
    };
    aboutCleanupLive = cleanupAbout;


    // 顶部品牌行：图标 + 名称 + 版本号，右侧放「检查更新」
    const head = div('about-head');
    head.appendChild(h('img', { src: 'assets/icon.png', alt: '' }));
    head.appendChild(div('',
      div('about-name', T('about.brand')),
      div('set-desc', (lang === 'en' ? 'HeHe Toolbox' : 'HeHe Toolbox') + ' v' + info.appVersion)));
    // 第二个参数必须是类名字符串：div(cls, ...children) 只认字符串类名，
    // 传 { class: 'x' } 这种对象会被 h() 静默丢掉（h 只处理 {style} 对象），
    // 按钮就贴不到右边了。
    head.appendChild(div('about-head-btn', checkBtn));
    body.appendChild(head);
    body.appendChild(win.ui.kvGrid([
      [T('about.os'), `Electron ${info.electron} · Chromium ${info.chrome}`],
      [T('about.userShort'), info.username + '@' + info.hostname],
      [T('data.dir'), info.userData]
    ]));
    body.appendChild(win.OnboardingEntry && win.OnboardingEntry.build({ ui: { div, btn }, T, win })); // 新手引导入口（lib/onboarding-entry.js）
    body.appendChild(updLine);
    body.appendChild(updActions);
    /* 【自动更新那块挂在这里】手动检查/下载的 UI 在上面（updLine + updActions），
     * 自动更新是独立的一条状态 + 一个「立即重启安装」按钮，两者不冲突：
     * 手动那块负责便携版，自动这块只对安装版显示。 */
    body.appendChild(autoUpdLine);
    body.appendChild(installNowBtn);
    await drawUpdateHistory(body, token);

    // 清理「已经应用过」的旧安装包（刚下载、还没装的新包会被主进程按版本号豁免）
    // 同时回收 exe 旁的历史 .bak：每次升级会留两套备份（.bak + .bak.<时间戳>），
    // 时间戳那套以前从不清理，升几次就在用户目录里堆几份 100MB。
    invoke(Channels.CHANNELS.UPDATE.CLEANUP).then((r) => {
      if (r && r.removed) console.log('[update] 清理旧安装包', r.removed, '个', (r.bytes / 1048576).toFixed(1) + 'MB', '保留', r.kept || 0, '个');
      if (r && r.bakRemoved) console.log('[update] 回收历史备份', r.bakRemoved, '个', (r.bakBytes / 1048576).toFixed(1) + 'MB');
    }).catch(() => {});

    async function checkUpdate(ev) {
      /* 这次绘制对应的令牌：用户切到别的分区后 drawToken 会变，
       * 已经发出的检查/下载回调不能再往脱离文档的旧节点里写。 */
      const runToken = token;
      const stillHere = () => runToken === undefined || runToken === drawToken;
      const trigger = ev && (ev.currentTarget || ev.target);
      if (trigger && trigger.disabled) return;
      if (trigger) trigger.disabled = true;
      updLine.textContent = T('update.checking');
      updActions.innerHTML = '';
      /* 上一次点击可能还挂着订阅（下载未完成时离开页面），先退掉再开新的，
       * 否则连点几次就有几份 job:stream 监听同时更新同一个 updLine。 */
      if (updUnsub) { try { updUnsub(); } catch (e) {} updUnsub = null; }
      /* 【dlId / unsub 必须在 try 之外声明 —— 这不是风格问题，是正确性问题】
       * let 是块级作用域：写在 try 里面，finally 就是另一个块，读不到它，
       * 运行时会抛 `ReferenceError: dlId is not defined`（是抛错，不是 undefined）。
       *
       * 后果比「变量为空」严重得多：
       *   · finally 里排在 dlId 后面的 `updUnsub = unsub;` 永远执行不到 ——
       *     那句「失败路径也要退订」的注释完全落空，监听器就一直挂在这个页面上；
       *   · try 里的 return 被 finally 抛出的异常顶掉，checkUpdate 每次都以
       *     rejected promise 结束（调用方拿不到正常返回值）；
       *   · 用户完全看不见：UI 文案在抛错之前就已经写进 updLine 了。 */
      let dlId = null;
      let unsub = null;
      try {
        const r = await invoke(Channels.CHANNELS.UPDATE.CHECK, { force: true });
        if (!stillHere()) return;
        if (r.throttled) { updLine.textContent = T('update.throttled', { s: r.retryAfter, v: r.latest }); return; }
        if (!r.hasUpdate) { updLine.textContent = T('update.latest', { v: r.current }); return; }
        updLine.textContent = T('update.found', { latest: r.latest, current: r.current });
        /* 安装版走 electron-updater 时没有 assetUrl；htmlUrl 缺失时也必须
         * 回退到一个真实可用的页面，不能把 undefined 拼进文案。 */
        if (!r.assetUrl) { updLine.textContent = T('update.manual', { latest: r.latest, url: r.htmlUrl || 'https://github.com/xiaohetaoo/hehe-toolbox/releases/latest' }); return; }
        const out = info.userData + '/update/' + r.assetName;
        // job:stream 是全局通道：TTS/ffmpeg/卸载等任务也会广播 {done:true} 或 {pct}。
        // 不比对 id 就会把别人的退出事件当成下载失败（显示“✗ 下载失败：undefined”），
        // 进度数字也会被别的任务污染。先拿到 dl.id 再比对，拿到之前只缓冲不显示。
        // （dlId 在 try 之外已声明 —— 这里不能再写 let，那会遮蔽外层变量，
        //   finally 照样读到永远为 null 的外层那份。见 checkUpdate 开头的说明。）
        const pendingEvents = [];
        unsub = on('job:stream', (d) => {
          if (!stillHere()) {
            if (unsub) { unsub(); unsub = null; }
            return;
          }
          if (!dlId) { pendingEvents.push(d); return; }
          handleStream(d);
        });
        /* 先登记，分区切换时 cleanupAboutSection 才能立即退掉这条监听；
         * 只等 finally 才赋 updUnsub 的话，用户在下载期间切页会漏掉。 */
        updUnsub = unsub;
        function handleStream(d) {
          if (!stillHere()) {
            if (unsub) { unsub(); unsub = null; }
            return;
          }
          if (!d || d.id !== dlId) return;
          try {
            const j = JSON.parse(d.data);
            if (j.pct != null) updLine.textContent = T('update.downloading', { latest: r.latest, pct: (j.pct || 0).toFixed(0), mb: (j.mb || 0).toFixed(1) });
            if (!j.done) return;
            if (unsub) { unsub(); unsub = null; }
            if (!j.ok) { updLine.textContent = T('update.downloadFail', { err: (j.error || '') }); return; }
            updLine.textContent = T('update.downloaded', { v: r.latest, path: out });
            toast(T('update.readyToast'), 'success');
            updActions.appendChild(btn(T('update.confirmOk'), 'btn-sm btn-primary', async () => {
              if (!(await confirmBox({ title: T('update.confirmTitle'), message: T('update.confirmMsg', { v: r.latest }), okText: T('update.confirmOk') }))) return;
              try {
                const ap = await invoke(Channels.CHANNELS.UPDATE.APPLY, { newExe: out });
                updLine.textContent = T('update.applying');
                if (ap && ap.rollbackScript) updActions.appendChild(div('field-hint', T('update.rollbackScript', { path: ap.rollbackScript })));
              } catch (e) { updLine.textContent = T('update.applyFail', { err: (e && e.message) || String(e) }); }
            }, 'send'));
            updActions.appendChild(btn(T('update.openDir'), 'btn-sm btn-secondary', () => invoke(Channels.CHANNELS.FS.SHOW_ITEM, out).catch(() => {})));
          } catch (e) {}
        }
        // 先把这份包登记为“待安装”，update:cleanup 见到它就不会删
        await invoke(Channels.CHANNELS.UPDATE.MARK_PENDING, r.assetName).catch(() => {});
        if (!stillHere()) {
          if (unsub) { unsub(); unsub = null; }
          return;
        }
        const dl = await invoke(Channels.CHANNELS.NET.DOWNLOAD, { url: r.assetUrl, out });
        if (!stillHere()) {
          if (unsub) { unsub(); unsub = null; }
          return;
        }
        if (!dl || !dl.id) {
          if (unsub) { unsub(); unsub = null; }
          updLine.textContent = T('update.startFail');
          return;
        }
        dlId = dl.id;
        // 补发在拿到 id 之前就到达的事件（下载极快时 done 会比返回值更早到）
        const buffered = pendingEvents.splice(0);
        for (const d of buffered) handleStream(d);
      } catch (e) { updLine.textContent = T('update.checkFail', { err: (e && e.message) || String(e) }); }
      finally {
        if (trigger) trigger.disabled = false;
        // 失败路径也要退订，否则监听器会一直挂在这个页面上
        if (!dlId || updLine.textContent.startsWith('✗')) { if (unsub) { unsub(); unsub = null; } }
        updUnsub = stillHere() ? unsub : null;
      }
    }
  }

  function openSettings(section, capId) {
    /* 【必须走 setter】settingsSection 是 app.js 持有的跨域状态（renderContent 也读它）。
     * 本地副本只是绘制缓存，直接写本地会让「跳到某个分区」的请求丢失 ——
     * 实测表现是点「高危功能」跳转后仍停在「通用」。 */
    if (typeof section === 'string' && section) {
      settingsSection = section;
      settingsSectionSetter(section);
    }
    /* 【定位请求必须先记在模块级】showView → render → renderSettings 是一条
     * 同步链路，drawDanger 又要在开关渲染完之后才滚动 —— 中间隔着一次 await
     * （它要先问主进程要能力清单）。用模块级变量把意图带过去，
     * 比往整条链路里传参数改动面小得多。 */
    focusDangerCap = (typeof capId === 'string' && capId) ? capId : null;
    showView({ type: 'settings' });
  }

  return {
    openSettings, renderSettings,
    drawGeneral, drawDefaults, drawAppearance, drawDanger,
    /* installCatalogApp：软件库页复用同一份 winget 安装流程（这里不另写一套）。 */
    drawData, drawCrashSection, drawAbout, installCatalogApp,
  };
}

  const api = { register };
  /* 【与 lib/sort-tools.js、lib/pinyin.js 保持同一写法】
   * root 是 globalThis，直接取属性 tsc 会报
   * "Property 'Settings' does not exist on type typeof globalThis"。
   * 这是项目里所有 UMD 模块的统一写法。 */
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  /** @type {any} */
  const g = root;
  if (g) g.SettingsPanel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
