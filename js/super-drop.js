/* 超级拖拽：给「不知道文件怎么打开」的人一张卡。
 *
 * ============ 和 js/drop-open.js 的分工 ============
 * drop-open.js 负责「接住拖拽事件 + 按扩展名路由到内置工具」。
 * 本文件负责「在路由之前，先用小白能懂的话说明这是什么，并给一个
 * 打开/安装按钮」。原来的工具候选不会消失，只是收进卡片底部默认折叠的
 * 「原来的拖拽选择」，不抢推荐打开方式的主位。
 *
 * ============ 程序/安装包只做介绍 ============
 * exe/msi 这类文件不能在这里查看内部，也不应该由工具箱直接运行。
 * 它们的卡片只说明「这是什么、有什么风险」，不提供打开、运行或定位按钮，
 * 只保留关闭；多文件列表里的入口也写成「查看说明」。
 *
 * ============ 其余文件围绕一个主按钮 ============
 * 目标用户不知道「默认程序」「关联」「解码器」这些概念。界面上同时出现
 * 「用系统打开」「用 PotPlayer 打开」「下载」「选择其他应用」会让他先愣住。
 * 所以：
 *   · 已安装 → 主按钮「打开」；
 *   · 未安装 → 主按钮「安装 X 并打开」；
 *   · 其余操作一律收进「更多」。
 *
 * ============ 预览 ============
 * 图片/视频/音频用 file://（CSP 已允许 media-src file: / img-src file:）；
 * PDF 用 pdfjs-dist 渲染第一页；文本用 FS.READ_TEXT 截前几千字。
 * 预览失败不阻断打开 —— 卡片会降级成一句「点打开用软件查看」。
 */
(function () {
  'use strict';

  const invoke = window.api.invoke;
  const on = window.api.on;
  let active = null; // { m, offProgress }
  /* 连续拖入两次时，INFO 请求可能乱序返回。没有令牌的话，先拖入的
   * 慢请求会覆盖后拖入的卡片（用户看到的是上一个文件）。 */
  let openSeq = 0;

  function T(key, fallback, vars) {
    try {
      if (window.i18n && window.i18n.t) {
        const v = window.i18n.t(key, vars);
        if (v && v !== key) return v;
      }
    } catch (e) { /* 语言模块还没加载时用 fallback */ }
    return fallback;
  }
  function lang() {
    try { return window.i18n && window.i18n.lang === 'en' ? 'en' : 'zh'; } catch (e) { return 'zh'; }
  }
  function appName(id) {
    return window.AppCatalog ? window.AppCatalog.nameOf(id, lang()) : id;
  }
  /* primary 是主进程挑出的「现在就能用的软件」：默认软件没装、但备选里
   * 有已装的（例如 VLC/WPS）时，primary 会指向备选。 */
  function appOf(info) { return info.primary || info.recommended; }

  function isCustomApp(app) {
    return !!(app && app.custom && typeof app.custom.path === 'string');
  }

  function isSystemChoice(info) {
    return !!(info && (info.system || (info.primary && info.primary.system)));
  }

  function appDisplayName(app) {
    if (!app) return '';
    if (app.custom && app.custom.name) return app.custom.name;
    return app.nameZh || app.nameEn || appName(app.id);
  }

  function customPref(pathValue, name) {
    return window.SuperDropPrefs
      ? window.SuperDropPrefs.custom(pathValue, name)
      : { type: 'custom', path: pathValue, name: name || '程序' };
  }

  /* 文件对话框的过滤器不是安全边界：用户可以把过滤器切到“所有文件”，
   * 或在文件名框里直接粘贴别的路径。只接受目录模块认可的绝对 exe/com，
   * 否则 applyCustom 会先把状态改成“将用某程序打开”，保存时却被丢掉。 */
  function validCustomPref(pathValue, name) {
    const pref = customPref(pathValue, name);
    if (window.SuperDropPrefs && !window.SuperDropPrefs.isCustom(pref)) return null;
    return pref;
  }

  /* 用户显式选择存在 store 的 settings.superDropApps；卡片和设置页共用
   * lib/super-drop-prefs.js 的清洗规则。读失败时用空对象，不阻塞拖拽。 */
  async function loadPreferred() {
    try {
      const raw = await invoke(window.Channels.CHANNELS.STORE.GET,
        (window.SuperDropPrefs && window.SuperDropPrefs.KEY) || 'settings.superDropApps', {});
      return window.SuperDropPrefs ? window.SuperDropPrefs.normalize(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function appPool(info) {
    const out = [];
    const push = (app) => {
      if (!app || !app.id) return;
      const i = out.findIndex((x) => x.id === app.id);
      if (i >= 0) {
        /* alternatives 里有 installed/exePath；recommended 只是目录信息。
         * 同一个 id 时保留带安装状态的那一份。 */
        if (app.installed !== undefined && out[i].installed === undefined) out[i] = app;
        return;
      }
      out.push(app);
    };
    push(info.recommended);
    for (const app of (info.alternatives || [])) push(app);
    return out;
  }

  function appById(info, appId) {
    for (const app of appPool(info)) if (app.id === appId) return app;
    return null;
  }

  /** 把卡片切到用户选的软件；只改渲染层展示，不写 store。
   * 主进程的 SUPER.INFO 已经按同一份偏好算过 primary；这里处理用户在
   * 卡片里临时换一个软件的情况。 */
  function applyApp(info, appId) {
    const app = appById(info, appId);
    if (!app) return false;
    info.primary = app;
    info.installed = !!app.installed;
    info.exePath = app.exePath || null;
    info.selectedAppId = appId;
    info.system = false;
    info.customMissing = false;
    return true;
  }

  function applySystem(info) {
    info.primary = null;
    info.system = true;
    info.installed = true;
    info.exePath = null;
    info.customMissing = false;
    info.selectedAppId = window.SuperDropPrefs ? window.SuperDropPrefs.SYSTEM : '__system__';
  }

  function applyCustom(info, custom) {
    const c = customPref(custom.path, custom.name);
    info.primary = {
      id: window.SuperDropPrefs ? window.SuperDropPrefs.CUSTOM : '__custom__',
      nameZh: c.name,
      nameEn: c.name,
      noteZh: c.path,
      noteEn: c.path,
      officialUrl: '',
      installed: true,
      exePath: c.path,
      custom: c,
    };
    info.system = false;
    info.installed = true;
    info.exePath = c.path;
    info.customMissing = false;
    info.selectedAppId = info.primary.id;
  }

  function appStateText(app) {
    if (app && app.installed) return T('super.appFound', '已找到');
    /* 只有 alwaysAvailable（例如 Windows 照片）才能说「系统自带」。
     * builtin 对 Word/Excel/3D 查看器只表示「没有独立安装包、可由系统关联
     * 打开」，并不代表机器上真的装了；把它写成系统自带会让用户误以为
     * 拖进去一定能打开。 */
    if (app && app.alwaysAvailable) return T('super.appBuiltin', '系统自带');
    return T('super.appMissing', '未找到');
  }

  function appRoleText(info, app) {
    return app && info.recommended && app.id === info.recommended.id
      ? T('super.appRecommended', '推荐')
      : T('super.appAlternative', '备选');
  }
  function kindLabel(k) { return lang() === 'en' ? k.labelEn : k.labelZh; }
  function kindDesc(k) { return lang() === 'en' ? k.descEn : k.descZh; }
  function fmtSize(n) { return (window.ui && window.ui.fmtBytes) ? window.ui.fmtBytes(n) : String(n || 0); }
  function fmtDate(ms) { return (window.ui && window.ui.fmtDate) ? window.ui.fmtDate(ms) : ''; }
  function setText(el, text) { if (el) el.textContent = text; }
  function setBtnLabel(btn, text) {
    if (!btn) return;
    const label = btn.querySelector('.btn-label');
    if (label) label.textContent = text;
    else btn.textContent = text;
  }
  function disabled(btn, v) {
    if (!btn) return;
    btn.disabled = !!v;
    btn.classList.toggle('disabled', !!v);
  }

  function closeActive() {
    /* 关掉当前卡片也会作废仍在路上的拖入请求，避免用户关窗后旧请求
     * 又把新卡片弹出来。 */
    openSeq += 1;
    if (!active) return;
    const a = active;
    active = null;
    try { if (a.offProgress) a.offProgress(); } catch (e) { /* ignore */ }
    try { a.m.close(); } catch (e) { /* already closed */ }
  }

  function metaLine(info) {
    if (info.isDir) return T('super.folderMeta', '文件夹');
    const bits = [kindLabel(info.kind)];
    if (info.size) bits.push(fmtSize(info.size));
    if (info.mtime) bits.push(fmtDate(info.mtime));
    return bits.join(' · ');
  }

  function statusFromMap(entry) {
    return { kind: entry[0], text: T(entry[1], entry[2]) };
  }

  function statusSpecial(info) {
    const riskMap = {
      executable: ['danger', 'super.dangerExec', '这是程序或安装包，运行可能改变电脑设置；请只运行你信任来源的文件。'],
      script: ['warn', 'super.dangerScript', '这是脚本文件，里面是会自动执行的命令。默认用记事本打开，不要直接运行不认识的脚本。'],
      macro: ['warn', 'super.dangerMacro', '这个文档带有宏。打开前请确认来源可信。'],
      link: ['warn', 'super.dangerLink', '这是一个快捷方式或链接文件，可能指向别的位置。'],
    };
    if (riskMap[info.kind.risk]) return statusFromMap(riskMap[info.kind.risk]);
    if (info.kind.id === 'archive') {
      return { kind: 'warn', text: T('super.archiveStatus', '这是一个压缩包。点下面的「解压到旁边文件夹」，先解压再使用里面的文件。') };
    }
    if (isSystemChoice(info)) {
      return { kind: 'ok', text: T('super.systemStatus', '将交给 Windows 的默认关联程序打开。') };
    }
    if (info.customMissing) {
      return { kind: 'danger', text: T('super.customMissing', '之前选择的程序已经不在了，请在「打开方式」里重新选择。') };
    }
    return null;
  }

  function statusForApp(info) {
    const app = appOf(info);
    if (isCustomApp(app)) {
      return { kind: 'ok', text: T('super.customStatus', '将用 {app} 打开。', { app: appDisplayName(app) }) };
    }
    if (app && info.installed) {
      return { kind: 'ok', text: T('super.installed', '已经找到 {app}，可以直接打开。', { app: appDisplayName(app) }) };
    }
    if (!app) return { kind: 'warn', text: T('super.noApp', '暂时没有找到合适的软件。可以先在文件夹里看看，或选择其他应用。') };
    if (app.canInstall) {
      return { kind: 'warn', text: T('super.notInstalled', '没有找到能打开它的软件。建议安装 {app}（{size}）。', { app: appDisplayName(app), size: (lang() === 'en' ? app.sizeEn : app.sizeZh) || '' }) };
    }
    if (app.builtin) {
      return { kind: 'warn', text: T('super.tryDefault', '没有找到 {app}，先试着用电脑上已有的软件打开。', { app: appDisplayName(app) }) };
    }
    return { kind: 'warn', text: T('super.notInstalledManual', '没有找到能打开它的软件。可以打开官网下载，或选择其他应用。') };
  }

  function statusFor(info) {
    if (info.isDir) return { kind: 'ok', text: T('super.folderStatus', '这是一个文件夹，点下面的按钮打开。') };
    const special = statusSpecial(info);
    return special || statusForApp(info);
  }

  /* 程序/安装包不能在这里查看内部，也不应由工具箱直接运行。
   * 范围与 FileKind 的 risk === 'executable' 保持一致。 */
  function isIntroOnly(info) {
    return !!(info && info.kind && info.kind.risk === 'executable');
  }

  function primaryLabel(info) {
    if (info.isDir) return T('super.openFolder', '打开文件夹');
    if (info.kind.id === 'archive') return T('super.extract', '解压到旁边文件夹');
    if (info.kind.risk === 'script') {
      /* 记事本都找不到时不要写「用记事本打开」再拦下来；直接给一个
       * 安全且能执行的出口。 */
      const app = appOf(info);
      if (!app || !info.installed) return T('super.reveal', '在文件夹中显示');
      return T('super.openInNotepad', '用记事本打开');
    }
    if (isSystemChoice(info)) return T('super.open', '打开');
    const app = appOf(info);
    if (isCustomApp(app)) {
      return info.customMissing
        ? T('super.chooseOther', '选择其他程序…')
        : T('super.open', '打开');
    }
    if (app && !info.installed) {
      if (app.canInstall) return T('super.installAndOpen', '安装 {app} 并打开', { app: appDisplayName(app) });
      if (app.builtin) return T('super.open', '打开');
      return T('super.official', '打开官网下载');
    }
    return T('super.open', '打开');
  }

  function showStatus(el, status) {
    if (!el) return;
    el.className = 'sd-status ' + (status.kind || 'warn');
    el.textContent = status.text;
  }

  function openUrl(url) {
    if (!url) return Promise.resolve();
    return invoke(window.Channels.CHANNELS.SHELL.OPEN_URL, url);
  }

  async function reveal(path) {
    try { await invoke(window.Channels.CHANNELS.FS.SHOW_ITEM, path); } catch (e) { /* 仅提示，不阻断 */ }
  }

  async function openDefault(info) {
    return invoke(window.Channels.CHANNELS.SUPER.OPEN, info.path);
  }

  async function openWith(info, appId, customPath) {
    if (customPath) return invoke(window.Channels.CHANNELS.SUPER.OPEN, info.path, undefined, customPath);
    return invoke(window.Channels.CHANNELS.SUPER.OPEN, info.path, appId);
  }

  /** 压缩包旁的默认解压目录：同目录、去扩展名；不建任何东西，
   * SEVEN.EXTRACT 自己负责创建和安全检查。 */
  function archiveOutDir(p) {
    const s = String(p || '');
    const slash = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'));
    if (slash <= 0) return s + '_解压';
    const dir = s.slice(0, slash);
    const file = s.slice(slash + 1);
    const base = (file.replace(/\.[^.]+$/, '') || '解压').replace(/\.tar$/i, '');
    return dir + s.charAt(slash) + base;
  }

  async function extractArchive(info, statusEl, primaryBtn) {
    const outDir = archiveOutDir(info.path);
    showStatus(statusEl, { kind: 'warn', text: T('super.extracting', '正在解压到旁边文件夹…') });
    disabled(primaryBtn, true);
    try {
      const r = await invoke(window.Channels.CHANNELS.SEVEN.EXTRACT, {
        archive: info.path,
        outDir,
        uniqueOutDir: true,
      });
      const actual = (r && r.outDir) || outDir;
      showStatus(statusEl, { kind: 'ok', text: T('super.extracted', '已解压到 {dir}', { dir: actual }) });
      setBtnLabel(primaryBtn, T('super.openExtractDir', '打开解压后的文件夹'));
      toast(T('super.extractedToast', '解压完成'), 'success');
      return actual;
    } catch (e) {
      showError(statusEl, e, T('super.extractFailed', '解压失败：{err}', {
        err: window.api.errText ? window.api.errText(e) : String((e && e.message) || e),
      }));
      return null;
    } finally {
      disabled(primaryBtn, false);
    }
  }

  function toast(msg, type) {
    if (window.ui && window.ui.toast) window.ui.toast(msg, type || 'info');
  }

  /* 打开失败时，把错误放进状态行；不弹第二个模态框，避免小白被叠窗。 */
  function showError(statusEl, err, prefix) {
    const msg = window.api.errText ? window.api.errText(err) : String((err && err.message) || err);
    showStatus(statusEl, { kind: 'danger', text: (prefix || T('super.openFailed', '打开失败：{err}', { err: msg })) });
  }

  /* ---------- 打开方式下拉框 ----------
   * 小白不需要知道「默认程序」；但已经知道自己想用哪个软件的人，也不该
   * 只能去「更多」里找。下拉框同时承担三件事：
   *   · 列出推荐 + 全部备选（未安装的也在，不再从界面上消失）；
   *   · 选中未安装项时，右侧出现「下载」按钮；
   *   · 选择会写进 settings.superDropApps，下次拖入同类型文件仍然生效。
   */
  function pickerInitialValue(info, P, current) {
    if (isSystemChoice(info) && !info.kind.unsafeDefault) return P ? P.SYSTEM : '__system__';
    if (isCustomApp(current)) return P ? P.CUSTOM : '__custom__';
    if (current) return current.id;
    return '';
  }

  function appendPickerApps(select, info, pool) {
    for (const app of pool) {
      const role = appRoleText(info, app);
      const state = appStateText(app);
      const opt = window.ui.h('option', {
        value: app.id,
        title: role + ' · ' + appDisplayName(app) + ' · ' + state,
      }, appDisplayName(app) + ' · ' + state);
      select.appendChild(opt);
    }
  }

  function updateSavedCustomOption(customOpt, info, P) {
    if (!P) return;
    const preferredForKind = info.preferred && info.preferred[info.kind.id];
    if (P.isCustom(preferredForKind)) {
      customOpt.textContent = T('super.customSaved', { app: preferredForKind.name });
    }
  }

  function snapshotInfo(info) {
    return {
      primary: info.primary,
      installed: info.installed,
      exePath: info.exePath,
      system: info.system,
      selectedAppId: info.selectedAppId,
      customMissing: info.customMissing,
      preferred: info.preferred,
    };
  }

  function makeAppPicker(info, statusEl, getPrimaryBtn, onDownloaded, onSelected) {
    const P = window.SuperDropPrefs;
    /* 以 SuperDropPrefs.canChoose 为唯一判据：压缩包、文件夹、脚本、
     * 程序都不该出现“打开方式”下拉框。旧代码手写条件时漏了文件夹，
     * 用户能给文件夹选一个 exe，保存后点打开才报错。 */
    if (!P || !P.canChoose || !P.canChoose(info.kind)) return null;
    const pool = appPool(info);
    const row = window.ui.div('sd-open-with');
    row.appendChild(window.ui.div('sd-open-with-label',
      T('super.openWithLabel', '打开方式')));

    const select = window.ui.h('select', {
      class: 'select sd-app-select',
      'aria-label': T('super.openWithLabel', '打开方式'),
    });
    appendPickerApps(select, info, pool);
    const systemOpt = window.ui.h('option', { value: P ? P.SYSTEM : '__system__' },
      T('super.systemDefault', '系统默认程序'));
    let customOpt = window.ui.h('option', { value: P ? P.CUSTOM : '__custom__' },
      T('super.chooseOther', '选择其他程序…'));
    /* .js/.py 的系统关联可能是解释器，选择「系统默认」会绕过编辑器的
     * 安全路径；这类格式不展示该系统选项，但保留目录软件与自定义程序。 */
    if (!info.kind.unsafeDefault) select.appendChild(systemOpt);
    select.appendChild(customOpt);
    const current = appOf(info);
    updateSavedCustomOption(customOpt, info, P);
    const initialValue = pickerInitialValue(info, P, current);
    if (initialValue) select.value = initialValue;
    row.appendChild(select);

    /* change 事件触发时 select.value 已经是新值；取消自定义选择要回到
     * 上一项，必须自己记住它，不能从 info.selectedAppId 临时推。 */
    let lastValue = select.value;
    const download = window.ui.btn(T('super.download', '下载'), 'btn-text btn-sm sd-app-download', async () => {
      const app = appById(info, select.value);
      if (!app || !app.officialUrl) return;
      try {
        await openUrl(app.officialUrl);
        showStatus(statusEl, { kind: 'warn', text: T('super.downloadHint', '下载安装后，回到这里点“重新检查”。') });
        if (typeof onDownloaded === 'function') onDownloaded();
      } catch (e) {
        showError(statusEl, e);
      }
    }, 'download');

    const refreshDownload = () => {
      const app = appById(info, select.value);
      const show = !!(app && !app.installed && app.officialUrl);
      download.style.display = show ? '' : 'none';
      if (!app) return;
      setBtnLabel(download, T('super.download', '下载'));
      download.title = T('super.downloadApp', '打开 {app} 官网下载', { app: appDisplayName(app) });
    };

    async function pickCustom() {
      try {
        const picked = await window.api.invoke(window.Channels.CHANNELS.DIALOG.OPEN, {
          title: T('super.chooseOtherTitle', '选择用来打开这类文件的程序'),
          properties: ['openFile'],
          filters: [{ name: T('super.programFilter', '程序'), extensions: ['exe', 'com'] }],
        });
        /* DIALOG.OPEN 返回的是 filePaths 数组（取消才是 null）。把数组
         * 当字符串判断会让「选择其他程序…」永远静默失败。 */
        const file = Array.isArray(picked) ? picked[0] : picked;
        if (!file || typeof file !== 'string') return null;
        const pref = validCustomPref(file);
        if (!pref) {
          toast(T('super.customInvalid', '请选择 .exe 或 .com 程序。'), 'error');
          return null;
        }
        return pref;
      } catch (e) {
        showError(statusEl, e);
        return null;
      }
    }

    function rollbackCustomChoice(before, beforeInfo) {
      Object.assign(info, beforeInfo);
      select.value = before || '';
      lastValue = before || '';
      const oldPref = beforeInfo.preferred && beforeInfo.preferred[info.kind.id];
      customOpt.textContent = P && P.isCustom(oldPref)
        ? T('super.customSaved', { app: oldPref.name })
        : T('super.chooseOther', '选择其他程序…');
      showStatus(statusEl, statusFor(info));
      setBtnLabel(getPrimaryBtn(), primaryLabel(info));
      refreshDownload();
    }

    async function saveChoicePreference(stored, before, beforeInfo) {
      if (!P) return;
      try {
        const next = P.set(info.preferred || {}, info.kind.id, stored, info.kind.appId);
        info.preferred = next;
        /* 保存完成前禁止点主按钮：SUPER.OPEN 只认 store 里已保存的
         * 自定义路径，抢在写盘前点会得到“还没有保存”的误报。 */
        const btn = getPrimaryBtn();
        if (btn) disabled(btn, true);
        try {
          await invoke(window.Channels.CHANNELS.STORE.SET, P.KEY, next);
        } finally {
          if (btn) disabled(btn, false);
        }
      } catch (e) {
        /* 自定义程序不能像普通 appId 一样“只在本卡生效”：打开时主进程
         * 会校验 store 里的已保存路径。写盘失败必须把卡的状态、下拉框和
         * 文案一起回退，否则用户看到“将用 X 打开”，点下去却报未保存。 */
        if (P && P.isCustom(stored)) {
          rollbackCustomChoice(before, beforeInfo);
          toast(T('super.customSaveFail',
            '没能保存这个自定义程序，已恢复原来的打开方式。'), 'error');
          return;
        }
        /* 普通 appId / 系统默认不阻塞本次打开：只是下次拖入会退回默认。 */
        toast(T('super.prefSaveFail',
          '这个选择只在本次生效：没能保存到设置，下次拖入同类型文件会恢复默认。'), 'error');
      }
    }

    select.addEventListener('change', async () => {
      const before = lastValue || info.selectedAppId || pickerInitialValue(info, P, current) || '';
      /* 自定义程序必须等写盘成功才能真的被 SUPER.OPEN 接受。写盘失败时
       * 要把整个展示状态一起回退，不能只弹 toast —— 否则卡片显示“将用
       * 某程序打开”，点下去主进程却以“尚未保存”拒绝。 */
      const beforeInfo = snapshotInfo(info);
      const value = select.value;
      let stored = value;
      if (value === (P ? P.SYSTEM : '__system__')) {
        applySystem(info);
      } else if (value === (P ? P.CUSTOM : '__custom__')) {
        const picked = await pickCustom();
        if (!picked) {
          select.value = before || '';
          return;
        }
        applyCustom(info, picked);
        stored = picked;
        customOpt.textContent = T('super.customSaved', { app: picked.name || T('super.chooseOther', '选择其他程序…') });
      } else if (!applyApp(info, value)) {
        select.value = before || '';
        return;
      }
      lastValue = select.value;
      showStatus(statusEl, statusFor(info));
      setBtnLabel(getPrimaryBtn(), primaryLabel(info));
      refreshDownload();
      /* 用户换了一个打开方式，之前「安装失败后改成了重新检查」的状态
       * 必须作废；否则选到一个同样未安装的新软件后，主按钮会去重新探测
       * 而不是安装，用户会看到按钮点了没反应。 */
      if (typeof onSelected === 'function') onSelected();
      /* 偏好写盘失败不阻塞本次打开：下次拖入会退回目录默认值。
       * 这里 await 一下，避免用户刚选完自定义程序、立刻点打开时主进程
       * 还没看到保存路径而提示「尚未保存」。 */
      await saveChoicePreference(stored, before, beforeInfo);
    });

    row.appendChild(download);
    refreshDownload();

    /* 重新检测后，下拉框里的「已找到 / 未找到」和下载按钮都要跟着变。
     * 以前 makeRecheck 只改状态行和主按钮，选项仍写着“未找到”，
     * 用户会以为检测没生效。 */
    function refreshOptions() {
      const poolNow = appPool(info);
      for (const opt of Array.from(select.options)) {
        const app = poolNow.find((item) => item.id === opt.value);
        if (!app) continue;
        const role = appRoleText(info, app);
        const state = appStateText(app);
        opt.textContent = appDisplayName(app) + ' · ' + state;
        opt.title = role + ' · ' + appDisplayName(app) + ' · ' + state;
      }
      refreshDownload();
    }
    return { row, refreshOptions };
  }

  /* ---------- 预览 ---------- */
  function previewBox() {
    const wrap = window.ui.div('sd-preview');
    wrap.style.display = 'none';
    return wrap;
  }

  function showPreviewMessage(wrap, text) {
    if (!wrap) return;
    wrap.innerHTML = '';
    wrap.appendChild(window.ui.div('sd-preview-note', text));
    wrap.style.display = '';
  }

  function fillImagePreview(wrap, info) {
    if (!info.previewUrl) return;
    const img = window.ui.h('img', { src: info.previewUrl, alt: info.name });
    img.className = 'sd-preview-img';
    const meta = window.ui.div('sd-preview-meta', '');
    img.addEventListener('load', () => {
      if (img.naturalWidth && img.naturalHeight) {
        setText(meta, T('super.imageSize', '{w} × {h}', { w: img.naturalWidth, h: img.naturalHeight }));
      }
    });
    img.addEventListener('error', () => {
      if (wrap.isConnected) showPreviewMessage(wrap, T('super.previewFailed', '预览失败，点“打开”用软件查看。'));
    });
    wrap.appendChild(img);
    wrap.appendChild(meta);
    wrap.style.display = '';
  }

  function fillVideoPreview(wrap, info) {
    if (!info.previewUrl) return;
    const video = window.ui.h('video', { src: info.previewUrl, controls: true, preload: 'metadata' });
    video.className = 'sd-preview-video';
    const meta = window.ui.div('sd-preview-meta', '');
    video.addEventListener('loadedmetadata', () => {
      const bits = [];
      if (video.videoWidth && video.videoHeight) bits.push(video.videoWidth + ' × ' + video.videoHeight);
      if (isFinite(video.duration)) bits.push(window.ui.fmtTime(video.duration * 1000));
      setText(meta, bits.join(' · '));
    });
    video.addEventListener('error', () => {
      if (wrap.isConnected) showPreviewMessage(wrap, T('super.previewUnsupported', '这个文件暂时不能在这里预览，点“打开”用软件查看。'));
    });
    wrap.appendChild(video);
    wrap.appendChild(meta);
    wrap.style.display = '';
  }

  function fillAudioPreview(wrap, info) {
    if (!info.previewUrl) return;
    const audio = window.ui.h('audio', { src: info.previewUrl, controls: true, preload: 'metadata' });
    audio.className = 'sd-preview-audio';
    wrap.appendChild(audio);
    wrap.style.display = '';
  }

  async function fillTextPreview(wrap, info) {
    if (info.size > 1024 * 1024) {
      showPreviewMessage(wrap, T('super.previewTooLarge', '文件较大，已跳过预览。'));
      return;
    }
    try {
      const r = await invoke(window.Channels.CHANNELS.FS.READ_TEXT, info.path);
      /* 卡片可能已经被关闭；异步读取回来时不要再往脱离文档的节点里写。 */
      if (!wrap.isConnected) return;
      /* FS.READ_TEXT 返回 { content, size, encoding }，不是裸字符串；
       * 老代码直接 String(r) 会渲染成 "[object Object]"。 */
      const text = (r && typeof r === 'object' && 'content' in r) ? r.content : r;
      const pre = window.ui.h('pre', { class: 'sd-preview-text' });
      pre.textContent = String(text || '').slice(0, 4000);
      wrap.appendChild(pre);
      wrap.style.display = '';
    } catch (e) {
      if (wrap.isConnected) showPreviewMessage(wrap, T('super.previewFailed', '预览失败，点“打开”用软件查看。'));
    }
  }

  function decodeBase64Bytes(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function ensurePdfWorker() {
    if (!window.pdfjsLib.GlobalWorkerOptions.workerSrc) {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'node_modules/pdfjs-dist/build/pdf.worker.min.js';
    }
  }

  async function renderPdfFirstPage(wrap, pdf) {
    const page = await pdf.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(1.4, 420 / base.width);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.className = 'sd-preview-pdf';
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    await page.render({ canvasContext: window.Canvas2d.get(canvas), viewport }).promise;
    if (!wrap.isConnected) return;
    wrap.appendChild(canvas);
    wrap.appendChild(window.ui.div('sd-preview-meta',
      T('super.pdfPages', '共 {n} 页', { n: pdf.numPages })));
    wrap.style.display = '';
  }

  async function destroyPdfDoc(pdf) {
    /* 卡片在中途关闭时上面会提前 return；PDF.js 的文档/worker 不会因为
     * DOM 脱离文档而自动释放，连续拖入大 PDF 会积压 worker 内存。 */
    if (pdf && typeof pdf.destroy === 'function') {
      try { await pdf.destroy(); } catch (e) { /* 已销毁或 worker 已退出 */ }
    }
  }

  async function fillPdfPreview(wrap, info) {
    /* pdf.js 不再随首屏加载；只有真的拖进 PDF 才拉，失败就退化成“点打开”。 */
    try { await window.Vendor.ensure('pdfjs'); } catch (e) {
      if (wrap.isConnected) showPreviewMessage(wrap, T('super.previewFailed', '预览失败，点“打开”用软件查看。'));
      return;
    }
    if (!window.pdfjsLib) {
      showPreviewMessage(wrap, T('super.previewUnsupported', '这个文件暂时不能在这里预览，点“打开”用软件查看。'));
      return;
    }
    if (info.size > 30 * 1024 * 1024) {
      showPreviewMessage(wrap, T('super.previewTooLarge', '文件较大，已跳过预览。'));
      return;
    }
    let pdf = null;
    try {
      const r = await invoke(window.Channels.CHANNELS.FS.READ_FILE_B64, info.path);
      if (!wrap.isConnected) return;
      const bytes = decodeBase64Bytes(r.b64 || '');
      ensurePdfWorker();
      pdf = await window.pdfjsLib.getDocument({ data: bytes, isEvalSupported: false }).promise;
      if (!wrap.isConnected) return;
      await renderPdfFirstPage(wrap, pdf);
    } catch (e) {
      if (wrap.isConnected) showPreviewMessage(wrap, T('super.previewFailed', '预览失败，点“打开”用软件查看。'));
    } finally {
      /* 显式 destroy，失败也不影响已经展示的预览。 */
      await destroyPdfDoc(pdf);
    }
  }

  function mountPreview(wrap, info) {
    if (!info || info.isDir || info.kind.risk === 'executable') return;
    const p = info.kind.preview;
    /* CSV 是文本，预览没问题；xlsx/xls 是二进制，硬读会是一屏乱码。 */
    if (p === 'text' && info.kind.id === 'spreadsheet'
      && ['csv', 'tsv'].indexOf(String(info.ext || '').toLowerCase()) < 0) return;
    if (p === 'image') fillImagePreview(wrap, info);
    else if (p === 'video') fillVideoPreview(wrap, info);
    else if (p === 'audio') fillAudioPreview(wrap, info);
    else if (p === 'text') fillTextPreview(wrap, info);
    else if (p === 'pdf') fillPdfPreview(wrap, info);
  }

  /* ---------- 更多操作 ---------- */
  function moreOpenHandler(statusEl, runner) {
    return async () => {
      try { await runner(); closeActive(); }
      catch (e) { showError(statusEl, e); }
    };
  }

  function addOpenMore(add, statusEl, text, runner) {
    return add(text, 'external', moreOpenHandler(statusEl, runner));
  }

  function appendArchiveMore(add, info, statusEl, seen, mainApp) {
    const seven = appById(info, '7zip');
    if (seven && seven.installed) {
      seen.add('7zip');
      addOpenMore(add, statusEl, T('super.openArchiveApp', '用 {app} 打开压缩包', { app: appDisplayName(seven) }), () => openWith(info, '7zip'));
      return;
    }
    if (mainApp && mainApp.installed && mainApp.id !== '7zip') {
      seen.add(mainApp.id);
      addOpenMore(add, statusEl, T('super.openArchiveApp', '用 {app} 打开压缩包', { app: appDisplayName(mainApp) }), () => openWith(info, mainApp.id));
    }
  }

  function appendMorePrimary(add, info, statusEl, seen) {
    const mainApp = appOf(info);
    if (isSystemChoice(info)) {
      addOpenMore(add, statusEl, T('super.openDefault', '用电脑已有的程序打开'), () => openDefault(info));
      return;
    }
    if (isCustomApp(mainApp) && !info.customMissing) {
      addOpenMore(add, statusEl, T('super.openWith', '用 {app} 打开', { app: appDisplayName(mainApp) }), () => openWith(info, null, mainApp.custom.path));
      return;
    }
    /* 压缩包主按钮固定是解压；想先看看压缩包结构的人，可以从更多里
     * 用压缩软件打开。用户明确要求保留「用 7-Zip 打开」——即使自动
     * 检测把另一个压缩软件提成了 primary，也优先给 7-Zip 留一个入口。 */
    if (info.kind.id === 'archive') {
      appendArchiveMore(add, info, statusEl, seen, mainApp);
      return;
    }
    if (mainApp && info.installed && !isSystemChoice(info) && !isCustomApp(mainApp)) {
      /* 系统默认与自定义程序在上一段已经加过入口；这里再走一遍会生成
       * 重复项（自定义程序还会带着目录里不存在的 __custom__ id 去打开，
       * 点下去只会报错）。只给普通目录软件补「用 X 打开」。 */
      seen.add(mainApp.id);
      addOpenMore(add, statusEl, T('super.openWith', '用 {app} 打开', { app: appDisplayName(mainApp) }), () => openWith(info, mainApp.id));
    }
  }

  function appendAltMore(add, info, statusEl, seen) {
    /* 备选程序：只列已安装的，避免给小白再制造选择困难。
     * 资源管理器不是压缩包阅读器，压缩包不再给它一个「用资源管理器打开」
     * 的入口；这与设置页和 choosePrimary 的安全边界保持一致。
     * 去重统一用 seen：系统默认分支没有加 mainApp，此时推荐软件仍在
     * 备选里，应该继续出现在「更多」中；旧逻辑无条件跳过 mainApp.id，
     * 会让选了系统默认的用户少一个已安装的推荐入口。 */
    for (const alt of (info.alternatives || [])) {
      if (!alt || !alt.installed || seen.has(alt.id)) continue;
      if (info.kind.id === 'archive' && alt.id === 'explorer') continue;
      seen.add(alt.id);
      addOpenMore(add, statusEl, T('super.openWith', '用 {app} 打开', { app: appName(alt.id) }), () => openWith(info, alt.id));
    }
  }

  function appendMissingAppMore(add, info, statusEl) {
    const mainApp = appOf(info);
    /* 推荐软件没找到，不等于电脑上一定没有能开的程序（例如 WPS 装在 D 盘、
     * 或系统关联是商店应用）。给一个不安装也能试的出口，避免小白被“安装”
     * 按钮堵死。程序/脚本不在此列：它们必须走风险确认。 */
    if (mainApp && !info.installed && info.kind.risk !== 'executable' && info.kind.risk !== 'script') {
      addOpenMore(add, statusEl, T('super.openDefault', '用电脑已有的程序打开'), () => openDefault(info));
    }
  }

  function appendScriptRunMore(add, info, statusEl) {
    add(T('super.runScript', '仍要运行（有风险）'), 'alert', async () => {
      const ok = await window.ui.confirmBox({
        title: T('super.runTitle', '确认运行这个文件？'),
        message: T('super.runScriptConfirm', '这是脚本，运行后可能自动改动文件或设置。只有在你信任它时才继续。'),
        danger: true,
        okText: T('super.runAnywayShort', '仍要打开'),
      });
      if (!ok) return;
      try { await openDefault(info); closeActive(); }
      catch (e) { showError(statusEl, e); }
    }, true);
  }

  function appendCopyPathMore(add, info) {
    add(T('super.copyPath', '复制文件路径'), 'copy', async () => {
      try { await window.ui.copyText(info.path); toast(T('super.copied', '路径已复制')); }
      catch (e) { toast(T('super.copyFail', '复制失败'), 'error'); }
    });
  }

  function makeMore(info, statusEl, onRecheck) {
    const more = window.ui.div('sd-more');
    more.style.display = 'none';
    const title = window.ui.div('sd-more-title', T('super.moreTitle', '更多操作'));
    more.appendChild(title);

    const add = (text, icon, fn, danger) => {
      const b = window.ui.btn(text, 'btn-text btn-sm' + (danger ? ' sd-danger-text' : ''), fn, icon);
      more.appendChild(b);
      return b;
    };

    const seen = new Set();
    appendMorePrimary(add, info, statusEl, seen);
    appendAltMore(add, info, statusEl, seen);
    appendMissingAppMore(add, info, statusEl);
    addOpenMore(add, statusEl, T('super.chooseApp', '选择其他应用'), () => invoke(window.Channels.CHANNELS.SUPER.OPEN_WITH_DIALOG, info.path));
    add(T('super.reveal', '在文件夹中显示'), 'folder', async () => {
      await reveal(info.path);
      closeActive();
    });
    if (info.kind.risk === 'script') appendScriptRunMore(add, info, statusEl);
    appendCopyPathMore(add, info);
    if (onRecheck) {
      add(T('super.retry', '重新检查'), 'refresh', onRecheck);
    }
    return more;
  }

  /* ---------- 原来的拖拽选择 ----------
   * 超级拖拽是新的主路径，但原来的「按扩展名交给工具箱里的工具」不能丢。
   * 它现在收进一个默认折叠的 <details>：小白先看到的是「这是什么、怎么打开」，
   * 需要批量处理时再展开，不会一上来就被一屏工具名吓到。 */
  function makeLegacy(opts) {
    if (!opts || typeof opts.onToolbox !== 'function') return null;
    const details = document.createElement('details');
    details.className = 'sd-legacy';
    const summary = document.createElement('summary');
    summary.className = 'sd-legacy-summary';
    summary.textContent = T('super.legacyTitle', '原来的拖拽选择');
    details.appendChild(summary);
    details.appendChild(window.ui.div('sd-legacy-hint',
      T('super.legacyHint', '不想用上面的推荐打开方式？可以按文件类型交给核核工具箱里的工具处理。')));
    details.appendChild(window.ui.btn(T('super.useToolbox', '用核核工具箱处理'), 'btn-secondary btn-sm', () => {
      closeActive();
      opts.onToolbox();
    }, 'grid'));
    return details;
  }

  /* ---------- 安装 ---------- */
  function installRetryUi(statusEl, primaryBtn, setRecheck, status) {
    showStatus(statusEl, status);
    setBtnLabel(primaryBtn, T('super.retry', '重新检查'));
    disabled(primaryBtn, false);
    if (setRecheck) setRecheck(true);
  }

  function installOutcome(r) {
    if (r && r.ok && r.installed) return 'installed';
    if (r && r.ok && r.needsCheck) return 'needsCheck';
    if (r && r.busy) return 'busy';
    if (r && r.fallback) return 'fallback';
    return 'failed';
  }

  async function openInstallPage(app, statusEl, primaryBtn, setRecheck) {
    try {
      await openUrl(app.officialUrl);
      showStatus(statusEl, { kind: 'warn', text: T('super.downloadHint', '下载安装后，回到这里点“重新检查”。') });
      setBtnLabel(primaryBtn, T('super.retry', '重新检查'));
      if (setRecheck) setRecheck(true);
    } catch (e) {
      /* 官网打不开必须落到卡片状态里，不能只留一条未捕获拒绝。 */
      showError(statusEl, e);
    }
  }

  function applyInstallProgress(d, appId, progressEl) {
    if (!d || d.appId !== appId) return;
    if (d.percent != null) {
      progressEl.classList.remove('indeterminate');
      const fill = progressEl.querySelector('.sd-progress-fill');
      if (fill) fill.style.width = Math.max(0, Math.min(100, d.percent)) + '%';
    }
    /* 主进程的 d.message 是中文兜底文案；界面已经用 T('super.installing')
     * 显示了同一条状态，不能再把它覆盖成中文（英文界面会闪中文）。 */
  }

  async function applyInstallOutcome(info, app, statusEl, primaryBtn, setRecheck, r) {
    const outcome = installOutcome(r);
    if (outcome === 'installed') {
      info.installed = true;
      if (r.exePath) info.exePath = r.exePath;
      showStatus(statusEl, { kind: 'ok', text: T('super.installDone', '安装完成，正在打开…') });
      setBtnLabel(primaryBtn, T('super.open', '打开'));
      disabled(primaryBtn, false);
      try { await openWith(info, app.id); closeActive(); } catch (e) { showError(statusEl, e); }
      return;
    }
    if (outcome === 'needsCheck') {
      /* winget 成功但固定路径没找到：可能装到了别的盘。不能报“安装失败”，
       * 也不能直接打开（没有 exePath）；让用户重新检测一次。 */
      installRetryUi(statusEl, primaryBtn, setRecheck, {
        kind: 'warn',
        text: T('super.installNeedsCheck', '安装已完成，但没有找到程序路径。请点“重新检查”。'),
      });
      return;
    }
    if (outcome === 'busy') {
      /* 另一个窗口正在装同一个软件。主进程的 r.error 是中文兜底，
       * 英文界面不能直接显示；用本地化文案并让用户稍后重新检查。 */
      installRetryUi(statusEl, primaryBtn, setRecheck, { kind: 'warn', text: T('super.installBusy', '这个软件正在安装，请稍候。') });
      return;
    }
    if (outcome === 'fallback') {
      /* r.error 里是主进程的具体原因（winget 缺失等）。中文界面可以
       * 带上；英文界面只显示本地化结论，避免中英混排。 */
      const reason = lang() === 'zh' && r.error ? r.error + ' ' : '';
      installRetryUi(statusEl, primaryBtn, setRecheck, {
        kind: 'warn',
        text: reason + T('super.installFallback', '无法自动安装，请从官网下载后重试。')
          + ' ' + T('super.downloadHint', '下载安装后，回到这里点“重新检查”。'),
      });
      if (r.officialUrl) openUrl(r.officialUrl).catch(() => {});
      return;
    }
    const msg = lang() === 'zh' && r && r.error
      ? T('super.installFailed', '安装失败：{err}', { err: r.error })
      : T('super.installFailedShort', '安装失败');
    installRetryUi(statusEl, primaryBtn, setRecheck, { kind: 'danger', text: msg });
  }

  function showInstallCatch(statusEl, primaryBtn, setRecheck, e) {
    showError(statusEl, e, T('super.installFailed', '安装失败：{err}', {
      err: (window.api.errText ? window.api.errText(e) : String((e && e.message) || e)),
    }));
    setBtnLabel(primaryBtn, T('super.retry', '重新检查'));
    disabled(primaryBtn, false);
    if (setRecheck) setRecheck(true);
  }

  async function installApp(info, statusEl, primaryBtn, progressEl, setRecheck, isOpen) {
    const app = appOf(info);
    if (!app) return;
    /* 安装期间用户可能关掉旧卡片、又拖入新文件；进度监听只能挂在
     * 发起安装的那张卡上，不能覆盖新卡的 offProgress（否则新卡关闭时
     * 会误退订旧安装，旧安装的进度条则永远留在内存里）。 */
    const ownerCard = active;
    if (!app.canInstall) {
      await openInstallPage(app, statusEl, primaryBtn, setRecheck);
      return;
    }
    disabled(primaryBtn, true);
    showStatus(statusEl, { kind: 'warn', text: T('super.installing', '正在安装 {app}…', { app: appName(app.id) }) });
    progressEl.style.display = '';
    progressEl.classList.add('indeterminate');
    const off = on(window.Channels.CHANNELS.SUPER.INSTALL_PROGRESS, (d) => applyInstallProgress(d, app.id, progressEl));
    if (ownerCard && active === ownerCard) ownerCard.offProgress = off;
    try {
      const r = await invoke(window.Channels.CHANNELS.SUPER.INSTALL, app.id);
      /* 用户可能等不及把卡片关了；安装是主进程的事，但“装完自动打开”
       * 不能越过用户已经关窗的意图。 */
      if (isOpen && !isOpen()) return;
      await applyInstallOutcome(info, app, statusEl, primaryBtn, setRecheck, r);
    } catch (e) {
      showInstallCatch(statusEl, primaryBtn, setRecheck, e);
    } finally {
      try { off(); } catch (e) { /* ignore */ }
      if (active && active.offProgress === off) active.offProgress = null;
      progressEl.classList.remove('indeterminate');
      /* 安装结束（成功/失败/回退官网）都不再需要进度条。以前只在开头
       * 显示、从不收起，失败后卡片会永久留一条空进度条，像还在安装。 */
      progressEl.style.display = 'none';
    }
  }

  function makeRecheck(info, statusEl, getPrimaryBtn, onDetected) {
    return async () => {
      if (isSystemChoice(info)) {
        showStatus(statusEl, { kind: 'ok', text: T('super.systemStatus', '将交给 Windows 的默认关联程序打开。') });
        setBtnLabel(getPrimaryBtn(), T('super.open', '打开'));
        return;
      }
      if (isCustomApp(appOf(info))) {
        if (info.customMissing) {
          showStatus(statusEl, statusFor(info));
          setBtnLabel(getPrimaryBtn(), T('super.chooseOther', '选择其他程序…'));
          return;
        }
        showStatus(statusEl, { kind: 'ok', text: T('super.customStatus', '将用 {app} 打开。', { app: appDisplayName(appOf(info)) }) });
        setBtnLabel(getPrimaryBtn(), T('super.open', '打开'));
        return;
      }
      try {
        const r = await invoke(window.Channels.CHANNELS.SUPER.DETECT);
        const detected = (r && r.detected) || {};
        const app = appOf(info);
        const available = !!(app && (detected[app.id] || app.alwaysAvailable));
        info.installed = available;
        info.exePath = available && detected[app.id] ? detected[app.id] : null;
        if (typeof onDetected === 'function') onDetected(detected);
        if (info.installed) {
          showStatus(statusEl, { kind: 'ok', text: T('super.installed', '已经找到 {app}，可以直接打开。', { app: appName(app.id) }) });
          setBtnLabel(getPrimaryBtn(), T('super.open', '打开'));
        } else {
          showStatus(statusEl, { kind: 'warn', text: T('super.recheckFail', '还是没有找到，可能安装没有完成。') });
        }
      } catch (e) {
        showError(statusEl, e);
      }
    };
  }

  /* ---------- 单文件卡 ---------- */
  function showSingle(info, opts) {
    closeActive();
    if (!info) return;
    const body = window.ui.div('super-drop');
    const head = window.ui.div('sd-head');
    const iconWrap = window.ui.div('sd-icon', window.ui.icon(info.kind.icon || 'file'));
    const infoWrap = window.ui.div('sd-info');
    const name = window.ui.div('sd-name', info.name || info.path || '');
    const meta = window.ui.div('sd-meta', metaLine(info));
    infoWrap.appendChild(name);
    infoWrap.appendChild(meta);
    head.appendChild(iconWrap);
    head.appendChild(infoWrap);
    body.appendChild(head);

    body.appendChild(window.ui.div('sd-desc', kindDesc(info.kind)));

    const statusEl = window.ui.div('sd-status');
    const status = statusFor(info);
    showStatus(statusEl, status);
    body.appendChild(statusEl);

    /* 主按钮和「重新检查」状态要在下拉框回调里共用，所以先声明。
     * 下拉框只在有多个可选软件、且不是脚本/程序时出现：
     * 脚本必须保持「用记事本打开」的安全主按钮，程序只做介绍。 */
    let primaryBtn;
    let recheckMode = false;
    let appPicker = null;
    let extractedDir = null;

    if (isIntroOnly(info)) {
      body.appendChild(window.ui.div(
        'sd-readonly-note',
        T('super.introOnly', '这类文件只做介绍，核核工具箱不会运行或打开它。')
      ));
      let m;
      const closeBtn = window.ui.btn(T('super.close', '关闭'), 'btn-secondary', () => {
        if (m) m.close();
      });
      m = window.ui.modal({
        title: T('super.title', '这个文件是什么？'),
        width: 560,
        body,
        foot: [closeBtn],
        onClose: () => { if (active && active.m === m) active = null; },
      });
      active = { m, offProgress: null };
      setTimeout(() => { try { closeBtn.focus(); } catch (e) { /* ignore */ } }, 0);
      return;
    }

    if (!info.isDir && info.kind.risk !== 'script' && info.kind.id !== 'archive') {
      appPicker = makeAppPicker(info, statusEl, () => primaryBtn, () => {
        recheckMode = true;
        setBtnLabel(primaryBtn, T('super.retry', '重新检查'));
      }, () => { recheckMode = false; });
      if (appPicker) body.appendChild(appPicker.row);
    }

    const preview = previewBox();
    body.appendChild(preview);

    const progressEl = window.ui.div('sd-progress');
    progressEl.style.display = 'none';
    progressEl.appendChild(window.ui.div('sd-progress-fill'));
    body.appendChild(progressEl);

    /* 先建按钮占位，更多区里的“重新检查”和主按钮要互相改文案。 */
    let more;
    /* 安装失败/回退官网后，主按钮文案会变成「重新检查」。
     * 这个标记保证下一次点击走检测，而不是又把 winget 安装跑一遍。 */
    const recheck = makeRecheck(info, statusEl, () => primaryBtn, (detected) => {
      if (!appPicker) return;
      for (const app of appPool(info)) {
        app.installed = !!(detected[app.id] || app.alwaysAvailable);
        app.exePath = detected[app.id] || null;
      }
      appPicker.refreshOptions();
    });
    more = makeMore(info, statusEl, info.kind.id === 'archive' ? null : recheck);
    body.appendChild(more);
    const legacy = makeLegacy(opts);
    if (legacy) body.appendChild(legacy);

    const moreBtn = window.ui.btn(T('super.more', '更多'), 'btn-secondary', () => {
      const isOpen = more.style.display !== 'none';
      more.style.display = isOpen ? 'none' : '';
    }, 'chev-down');
    async function handleRecheckPrimary() {
      if (!recheckMode) return false;
      if (info.installed) {
        recheckMode = false;
        return false;
      }
      await recheck();
      return true;
    }
    async function openExplorerPrimary() {
      try { await openWith(info, 'explorer'); closeActive(); } catch (e) { showError(statusEl, e); }
    }
    async function handleArchivePrimary() {
      if (extractedDir) {
        try { await invoke(window.Channels.CHANNELS.FS.OPEN_PATH, extractedDir); closeActive(); } catch (e) { showError(statusEl, e); }
        return;
      }
      extractedDir = await extractArchive(info, statusEl, primaryBtn);
    }
    async function handleSystemPrimary() {
      try { await openDefault(info); closeActive(); }
      catch (e) { showError(statusEl, e); more.style.display = ''; }
    }
    async function handleCustomPrimary() {
      if (info.customMissing) {
        showStatus(statusEl, statusFor(info));
        const sel = appPicker && appPicker.row.querySelector('.sd-app-select');
        if (sel) sel.focus();
        return;
      }
      const custom = appOf(info).custom;
      try { await openWith(info, null, custom.path); closeActive(); }
      catch (e) { showError(statusEl, e); more.style.display = ''; }
    }
    async function handleScriptPrimary() {
      /* 脚本的主按钮写的是「用记事本打开」，就必须真的用记事本。
       * 不能落到「系统默认程序」：.bat/.cmd 的默认动作是执行，点一下
       * 就可能把脚本跑起来，和界面承诺相反。 */
      if (!appOf(info) || !info.installed) {
        showStatus(statusEl, { kind: 'warn', text: T('super.scriptNoEditor', '没有找到记事本，已阻止直接运行。可以先在文件夹里查看。') });
        await reveal(info.path);
        return;
      }
      try { await openWith(info, 'notepad'); closeActive(); }
      catch (e) { showError(statusEl, e); more.style.display = ''; }
    }
    async function handleAppPrimary() {
      const app = appOf(info);
      if (app && !info.installed) {
        if (app.canInstall) {
          await installApp(info, statusEl, primaryBtn, progressEl,
            (v) => { recheckMode = v; }, () => !!(active && active.m === m));
        } else if (app.builtin) {
          try { await openDefault(info); closeActive(); }
          catch (e) { showError(statusEl, e); more.style.display = ''; }
        } else {
          try {
            await openUrl(app.officialUrl);
            showStatus(statusEl, { kind: 'warn', text: T('super.downloadHint', '下载安装后，回到这里点“重新检查”。') });
            setBtnLabel(primaryBtn, T('super.retry', '重新检查'));
            recheckMode = true;
          } catch (e) { showError(statusEl, e); }
        }
        return;
      }
      try {
        if (app) await openWith(info, app.id);
        else await openDefault(info);
        closeActive();
      } catch (e) {
        showError(statusEl, e);
        more.style.display = '';
      }
    }
    async function handlePrimaryClick() {
      if (await handleRecheckPrimary()) return;
      if (info.isDir) return openExplorerPrimary();
      if (info.kind.id === 'archive') return handleArchivePrimary();
      if (isSystemChoice(info)) return handleSystemPrimary();
      if (isCustomApp(appOf(info))) return handleCustomPrimary();
      if (info.kind.risk === 'script') return handleScriptPrimary();
      return handleAppPrimary();
    }
    primaryBtn = window.ui.btn(primaryLabel(info), 'btn-primary btn-lg', handlePrimaryClick,
      info.isDir ? 'folder' : (info.kind.risk === 'script' ? 'file-text' : 'external'));

    /* 主按钮在右侧（符合现有弹窗习惯），「更多」在左侧；焦点仍先给主按钮。 */
    const m = window.ui.modal({
      title: T('super.title', '这个文件是什么？'),
      width: 560,
      body,
      foot: [moreBtn, primaryBtn],
      onClose: () => {
        if (!active || active.m !== m) return;
        const off = active.offProgress;
        active = null;
        if (off) { try { off(); } catch (e) { /* ignore */ } }
      },
    });
    active = { m, offProgress: null };
    /* 主按钮在右侧（符合现有弹窗习惯），但焦点必须落在它身上：
     * 小白打开卡片后直接按回车，应该执行「打开」而不是展开「更多」。 */
    setTimeout(() => { try { primaryBtn.focus(); } catch (e) { /* ignore */ } }, 0);
    mountPreview(preview, info);
  }

  /* ---------- 多文件总览 ---------- */
  function buildManyMeta(info) {
    let meta = info.error ? info.error : metaLine(info);
    const mainApp = appOf(info);
    /* 压缩包的主按钮走内置 7za 解压，不依赖 7-Zip 图形界面；
     * 多文件总览里再说「需要 7-Zip」会与单卡片的解压按钮自相矛盾。 */
    if (mainApp && !info.installed && !info.isDir
      && !(info.kind && info.kind.id === 'archive')) {
      meta += ' · ' + T('super.needApp', '需要 {app}', { app: appName(mainApp.id) });
    }
    return meta;
  }

  function needsSingleCard(info, introOnly, mainApp) {
    if (introOnly) return true;
    return info.kind.risk === 'script'
      || info.kind.risk === 'macro'
      || info.kind.risk === 'link'
      || info.kind.id === 'archive'
      || (mainApp && !info.installed);
  }

  async function handleManyRowClick(info, opts, introOnly, mainApp) {
    if (!info || info.error) return;
    if (info.isDir) {
      try { await openWith(info, 'explorer'); closeActive(); } catch (e) { toast(window.api.errText ? window.api.errText(e) : String(e), 'error'); }
      return;
    }
    if (needsSingleCard(info, introOnly, mainApp)) {
      closeActive();
      showSingle(info, opts);
      return;
    }
    try {
      if (isSystemChoice(info)) await openDefault(info);
      else if (isCustomApp(mainApp)) await openWith(info, null, mainApp.custom.path);
      else if (mainApp) await openWith(info, mainApp.id);
      else await openDefault(info);
      closeActive();
    } catch (e) {
      closeActive();
      showSingle(info, opts);
    }
  }

  function appendManyRow(list, info, opts) {
    const row = window.ui.div('sd-file-row');
    row.appendChild(window.ui.div('sd-file-icon', window.ui.icon(info.kind ? info.kind.icon : 'file')));
    const infoEl = window.ui.div('sd-file-info');
    infoEl.appendChild(window.ui.div('sd-file-name', info.name || info.path || ''));
    infoEl.appendChild(window.ui.div('sd-file-meta', buildManyMeta(info)));
    row.appendChild(infoEl);

    const introOnly = isIntroOnly(info);
    const mainApp = appOf(info);
    const action = window.ui.btn(
      introOnly ? T('super.viewInfo', '查看说明') : T('super.open', '打开'),
      'btn-text btn-sm',
      () => handleManyRowClick(info, opts, introOnly, mainApp),
      info.isDir ? 'folder' : (introOnly ? 'info' : 'external')
    );
    if (info.error) {
      action.disabled = true;
      action.classList.add('disabled');
      action.setAttribute('aria-label', T('super.unavailable', '这个文件暂时打不开'));
    }
    row.appendChild(action);
    list.appendChild(row);
  }

  function showMany(infos, opts) {
    closeActive();
    const body = window.ui.div('super-drop');
    const head = window.ui.div('sd-head sd-head-many');
    const iconWrap = window.ui.div('sd-icon', window.ui.icon('grid'));
    const infoWrap = window.ui.div('sd-info');
    infoWrap.appendChild(window.ui.div('sd-name', T('super.multiTitle', '你拖入了 {n} 个项目', { n: infos.length })));
    infoWrap.appendChild(window.ui.div('sd-meta', T('super.multiHint', '先看看每个是什么，再决定打开哪个；也可以交给工具箱批量处理。')));
    head.appendChild(iconWrap);
    head.appendChild(infoWrap);
    body.appendChild(head);

    const list = window.ui.div('sd-file-list');
    for (const info of infos) appendManyRow(list, info, opts);
    body.appendChild(list);

    const statusEl = window.ui.div('sd-status warn', T('super.multiStatus', '先看看每个是什么；能打开的直接打开，只能介绍的点「查看说明」。'));
    body.appendChild(statusEl);
    const legacy = makeLegacy(opts);
    if (legacy) body.appendChild(legacy);

    const foot = [];
    foot.push(window.ui.btn(T('super.close', '关闭'), 'btn-secondary', () => closeActive()));

    const m = window.ui.modal({
      title: T('super.multiTitle', '你拖入了 {n} 个项目', { n: infos.length }),
      width: 620,
      body,
      foot,
      onClose: () => { if (active && active.m === m) active = null; },
    });
    active = { m, offProgress: null };
  }

  /**
   * 入口：drop-open.js 在展开目录之前调用。
   * @param {string[]} paths
   * @param {{onToolbox?: Function}} [opts]
   */
  function attachPreferred(infos, preferred) {
    /* 让下拉框写回偏好时有基线；SUPER.INFO 已经按同一份偏好选过 primary。 */
    for (const info of infos) {
      if (info && typeof info === 'object') info.preferred = preferred;
    }
  }

  async function fetchOpenInfos(list, preferred, seq) {
    try {
      const infos = await invoke(window.Channels.CHANNELS.SUPER.INFO, list, preferred);
      if (seq !== openSeq) return null;
      if (!Array.isArray(infos) || !infos.length) return null;
      return infos;
    } catch (e) {
      if (seq === openSeq) {
        toast(window.api.errText ? window.api.errText(e) : String((e && e.message) || e), 'error');
      }
      return null;
    }
  }

  function hasSingleError(infos) {
    return !!(infos.length === 1 && infos[0] && infos[0].error);
  }

  function presentInfos(infos, opts) {
    if (infos.length === 1) showSingle(infos[0], opts);
    else showMany(infos, opts);
  }

  async function open(paths, opts) {
    const list = (Array.isArray(paths) ? paths : [paths]).filter((p) => typeof p === 'string' && p);
    if (!list.length) return false;
    const seq = ++openSeq;
    const preferred = await loadPreferred();
    if (seq !== openSeq) return false;
    const infos = await fetchOpenInfos(list, preferred, seq);
    if (!infos) return false;
    attachPreferred(infos, preferred);
    if (hasSingleError(infos)) {
      toast(infos[0].error, 'error');
      return false;
    }
    presentInfos(infos, opts);
    return true;
  }

  window.SuperDrop = { open, close: closeActive };
})();
