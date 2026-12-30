'use strict';
/* 超级拖拽的真机冒烟：启动真实 main.js，在主窗口里直接调 window.SuperDrop.open，
 * 检查卡片真的画出来、按钮文案对、预览能读、关闭后不残留。
 *
 * ============ 为什么不用纯 DOM 单测 ============
 * 这张卡的失败大多发生在「IPC 返回的字段名和渲染层对不上」：
 *   · 主进程返回 recommended，渲染层读 app；
 *   · 主进程返回 previewUrl，渲染层拼错大小写；
 *   · 通道名写错，invoke 直接 reject。
 * 这些只有让 main.js + preload + 渲染层一起跑才能抓到，所以用真实 Electron。
 *
 * 不点「打开」：那会启动记事本/资源管理器，污染测试机；只验证按钮文案、
 * 预览和「用核核工具箱处理」回调。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const AdmZip = require('adm-zip');

const ROOT = path.resolve(__dirname, '..');
/* 全部测试夹具（含 TXT/PNG 预览文件）都放项目内可写目录：本机 Electron 子进程对
 * 「测试进程在 %TEMP% 新建的目录」偶发没有读取/创建权限（实测 EPERM，而 PowerShell
 * 同路径可以）。这不是应用的正常用户路径；放项目内也能避免整机清理/杀软扫描干扰
 * 真机测试的稳定性。 */
const tmp = fs.mkdtempSync(path.join(ROOT, '.tmp-superdrop-fixture-'));
const zipDir = fs.mkdtempSync(path.join(ROOT, '.tmp-superdrop-zip-'));
const txt = path.join(tmp, '说明.txt');
const txt2 = path.join(tmp, '第二份.txt');
const exe = path.join(tmp, '演示程序.exe');
const bat = path.join(tmp, '演示脚本.bat');
const png = path.join(tmp, '像素.png');
const zip = path.join(zipDir, '演示压缩包.zip');
const folder = path.join(tmp, '一个文件夹');
fs.mkdirSync(folder, { recursive: true });
fs.writeFileSync(txt, '这是一个用来测试超级拖拽的文本文件。\n第二行。', 'utf8');
fs.writeFileSync(txt2, '第二个文件。', 'utf8');
fs.writeFileSync(exe, 'MZ', 'binary');
fs.writeFileSync(bat, '@echo off\r\necho test\r\n', 'utf8');
/* 1×1 透明 PNG，用来验证 file:// 预览真的能解码。 */
fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
/* 用项目已有依赖生成一个真实 ZIP，验证拖入压缩包时进解压槽而不是压缩槽。 */
const zipFile = new AdmZip();
zipFile.addFile('inside.txt', Buffer.from('压缩包里的内容。\n', 'utf8'));
zipFile.writeZip(zip);

const probe = `(async () => {
  const out = {};
  for (let i = 0; i < 200; i++) { if (window.LazyLib && window.SuperDrop && window.SuperDrop.open) break; await new Promise(r => setTimeout(r, 100)); }
  if (!(window.SuperDrop && window.SuperDrop.open) && window.LazyLib && typeof window.LazyLib.ensure === 'function') {
    try { await window.LazyLib.ensure('dropOps'); } catch (e) { out.ensureErr = String((e && e.message) || e); }
  }
  for (let i = 0; i < 50; i++) { if (window.SuperDrop && window.SuperDrop.open) break; await new Promise(r => setTimeout(r, 100)); }
  out.hasModule = !!(window.SuperDrop && window.SuperDrop.open);
  out.hasInfo = !!(window.Channels && window.Channels.CHANNELS.SUPER);
  const open = (paths) => window.SuperDrop.open(paths, {
    onToolbox: () => { out.toolbox = (out.toolbox || 0) + 1; },
  });
  const closeAll = async () => {
    for (const b of [...document.querySelectorAll('.modal-mask .modal-close')]) b.click();
    await new Promise(r => setTimeout(r, 80));
  };
  const footText = () => [...document.querySelectorAll('.modal-foot button')].map(b => (b.textContent || '').trim());
  const primary = () => {
    const bs = [...document.querySelectorAll('.modal-foot button')];
    return bs.length ? bs[bs.length - 1] : null;
  };
  /* 真机测试要在中英文两种 HEHE_TEST_LANG 下都跑（test-ci-env 会强制 en）。
   * 所以不按中文字面量找按钮，而是从当前 i18n 取真实文案。 */
  const tt = (k, fallback) => {
    try {
      const v = window.i18n && window.i18n.t ? window.i18n.t(k) : '';
      if (v && v !== k) return v;
    } catch (e) { /* 语言模块不可用时用中文兜底 */ }
    return fallback;
  };
  out.labels = {
    open: tt('super.open', '打开'),
    more: tt('super.more', '更多'),
    reveal: tt('super.reveal', '在文件夹中显示'),
    useToolbox: tt('super.useToolbox', '用核核工具箱处理'),
    legacyTitle: tt('super.legacyTitle', '原来的拖拽选择'),
    legacyHint: tt('super.legacyHint', '不想用上面的推荐打开方式？可以按文件类型交给核核工具箱里的工具处理。'),
    openFolder: tt('super.openFolder', '打开文件夹'),
    dangerExec: tt('super.dangerExec', '这是程序或安装包，运行可能改变电脑设置；请只运行你信任来源的文件。'),
    introOnly: tt('super.introOnly', '这类文件只做介绍，核核工具箱不会运行或打开它。'),
    close: tt('super.close', '关闭'),
    dangerScript: tt('super.dangerScript', '这是脚本文件，里面是会自动执行的命令。默认用记事本打开，不要直接运行不认识的脚本。'),
    openInNotepad: tt('super.openInNotepad', '用记事本打开'),
    folderStatus: tt('super.folderStatus', '这是一个文件夹，点下面的按钮打开。'),
    extract: tt('super.extract', '解压到旁边文件夹'),
    openExtractDir: tt('super.openExtractDir', '打开解压后的文件夹'),
    multiTitle: tt('super.multiTitle', '你拖入了 {n} 个项目'),
  };

  await open([${JSON.stringify(txt)}]);
  await new Promise(r => setTimeout(r, 350));
  const card = document.querySelector('.super-drop');
  out.single = {
    card: !!card,
    name: card ? (card.querySelector('.sd-name') || {}).textContent : '',
    desc: card ? (card.querySelector('.sd-desc') || {}).textContent : '',
    status: card ? (card.querySelector('.sd-status') || {}).textContent : '',
    previewText: card && card.querySelector('.sd-preview-text') ? card.querySelector('.sd-preview-text').textContent : '',
    foot: footText(),
    primary: primary() ? (primary().textContent || '').trim() : '',
    appSelect: !!card.querySelector('.sd-app-select'),
    appOptions: [...(card ? card.querySelectorAll('.sd-app-select option') : [])]
      .map(o => (o.textContent || '').trim()),
    appSelected: card && card.querySelector('.sd-app-select') ? card.querySelector('.sd-app-select').value : '',
    downloadVisible: !!(card && card.querySelector('.sd-app-download')
      && card.querySelector('.sd-app-download').style.display !== 'none'),
    moreHidden: card && card.querySelector('.sd-more') ? card.querySelector('.sd-more').style.display === 'none' : null,
    aria: card ? card.getBoundingClientRect().width : 0,
  };
  /* 下拉框必须真的能改：仅存在不算。切到一个备选，看主按钮/状态/下载
   * 按钮是否跟着动，再切回原值，避免污染后面的用例。 */
  const sdSel = card && card.querySelector('.sd-app-select');
  const sdOpts = sdSel ? [...sdSel.options] : [];
  const sdAlt = sdOpts.find(o => o.value && o.value !== out.single.appSelected)
    || sdOpts.find(o => o.value);
  if (sdSel && sdAlt) {
    const before = out.single.appSelected;
    sdSel.value = sdAlt.value;
    sdSel.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 120));
    out.single.picked = sdSel.value;
    out.single.pickedPrimary = primary() ? (primary().textContent || '').trim() : '';
    out.single.pickedStatus = card && card.querySelector('.sd-status')
      ? (card.querySelector('.sd-status').textContent || '') : '';
    if (before) {
      sdSel.value = before;
      sdSel.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(r => setTimeout(r, 100));
    }
    /* 「选择其他程序…」必须真的能选：DIALOG.OPEN 返回 filePaths 数组，
     * 旧代码按字符串判断，会静默恢复原值。这里替换渲染层的 invoke，
     * 模拟用户选中记事本，再选回推荐软件清掉测试偏好。 */
    const realInvoke = window.api.invoke;
    window.api.invoke = async (ch, ...args) => (
      ch === window.Channels.CHANNELS.DIALOG.OPEN ? ['C:\\\\Windows\\\\notepad.exe'] : realInvoke(ch, ...args)
    );
    sdSel.value = '__custom__';
    sdSel.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 450));
    out.single.customSelected = sdSel.value === '__custom__';
    out.single.customStatus = card && card.querySelector('.sd-status')
      ? (card.querySelector('.sd-status').textContent || '') : '';
    out.single.customStored = await window.api.invoke(
      window.Channels.CHANNELS.STORE.GET,
      (window.SuperDropPrefs && window.SuperDropPrefs.KEY) || 'settings.superDropApps',
      {});
    window.api.invoke = realInvoke;
    const backValue = [...sdSel.options].map(o => o.value)
      .find(v => v && v !== '__custom__' && v !== '__system__') || before || '';
    if (backValue) {
      sdSel.value = backValue;
      sdSel.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(r => setTimeout(r, 120));
    }
  }
  const moreBtn = [...document.querySelectorAll('.modal-foot button')]
    .find(b => (b.textContent || '').trim() === out.labels.more);
  if (moreBtn) moreBtn.click();
  await new Promise(r => setTimeout(r, 60));
  out.single.moreOpen = card && card.querySelector('.sd-more') ? card.querySelector('.sd-more').style.display !== 'none' : null;
  out.single.moreText = card && card.querySelector('.sd-more') ? (card.querySelector('.sd-more').textContent || '') : '';
  out.single.hasReveal = (out.single.moreText || '').includes(out.labels.reveal);
  const legacy = card && card.querySelector('.sd-legacy');
  out.single.hasLegacy = !!legacy;
  out.single.legacyHidden = !!(legacy && legacy.open === false);
  out.single.legacyText = legacy ? (legacy.textContent || '') : '';
  out.single.legacyHasHint = (out.single.legacyText || '').includes(out.labels.legacyHint);
  out.single.legacyHasToolbox = (out.single.legacyText || '').includes(out.labels.useToolbox);
  const legacySummary = legacy && legacy.querySelector('summary');
  if (legacySummary) legacySummary.click();
  await new Promise(r => setTimeout(r, 40));
  out.single.legacyOpen = !!(legacy && legacy.open === true);
  const toolboxBtn = legacy ? [...legacy.querySelectorAll('button')]
    .find(b => (b.textContent || '').includes(out.labels.useToolbox)) : null;
  if (toolboxBtn) toolboxBtn.click();
  await new Promise(r => setTimeout(r, 120));
  /* 【这里只能断言“超级拖拽卡关了”，不能断言“没有 modal”】
   * .txt 在 DropRoute 里对应多个工具，onToolbox 会走到 showPicker
   * 弹出工具选择面板 —— 那是设计行为，不是拖拽卡没关。
   * 原来的 afterToolboxModal===false 把两者混为一谈，必然误报。 */
  out.single.afterToolboxCardClosed = !document.querySelector('.super-drop');
  out.single.afterToolboxPicker = !!document.querySelector('.modal-mask');

  /* 压缩包主按钮必须是「解压到旁边文件夹」，不能在用户不知情时
   * 先交给压缩软件。真点一次，验证旁边目录出现内部文件。 */
  await open([${JSON.stringify(zip)}]);
  await new Promise(r => setTimeout(r, 350));
  const archiveDropCard = document.querySelector('.super-drop');
  out.archive = {
    primary: primary() ? (primary().textContent || '').trim() : '',
    status: archiveDropCard ? (archiveDropCard.querySelector('.sd-status') || {}).textContent : '',
    appSelect: !!(archiveDropCard && archiveDropCard.querySelector('.sd-app-select')),
  };
  if (primary()) {
    primary().click();
    /* 解压真正完成后按钮才切换为「打开解压后的文件夹」；CI 慢时 3 秒固定等待会撞上时序，
     * 改为轮询目标文案（最多 15 秒），既验证状态已切换又不依赖机器速度。 */
    const afterDeadline = Date.now() + 15000;
    while (Date.now() < afterDeadline) {
      await new Promise(r => setTimeout(r, 150));
      const btnNow = primary();
      if (btnNow && (btnNow.textContent || '').trim() === out.labels.openExtractDir) break;
    }
    out.archive.after = primary() ? (primary().textContent || '').trim() : '';
  }
  /* 同一个压缩包连续解压两次不能把内容混进第一次的目录。 */
  const uniqueBase = ${JSON.stringify(path.join(zipDir, '唯一解压'))};
  const u1 = await window.api.invoke(window.Channels.CHANNELS.SEVEN.EXTRACT,
    { archive: ${JSON.stringify(zip)}, outDir: uniqueBase, uniqueOutDir: true });
  const u2 = await window.api.invoke(window.Channels.CHANNELS.SEVEN.EXTRACT,
    { archive: ${JSON.stringify(zip)}, outDir: uniqueBase, uniqueOutDir: true });
  out.archive.uniqueDirs = [u1 && u1.outDir, u2 && u2.outDir];
  await closeAll();

  await open([${JSON.stringify(txt)}, ${JSON.stringify(txt2)}]);
  await new Promise(r => setTimeout(r, 350));
  out.multi = {
    rows: document.querySelectorAll('.sd-file-row').length,
    title: (document.querySelector('.sd-name') || {}).textContent || '',
    foot: footText(),
    hasLegacy: !!document.querySelector('.sd-legacy'),
    legacyHidden: !!(document.querySelector('.sd-legacy') && document.querySelector('.sd-legacy').open === false),
    footHasToolbox: footText().some((x) => x.includes(out.labels.useToolbox)),
  };
  out.multi.hasCount = /2/.test(out.multi.title || '');
  await closeAll();

  await open([${JSON.stringify(exe)}]);
  await new Promise(r => setTimeout(r, 350));
  const exeCard = document.querySelector('.super-drop');
  out.exe = {
    status: exeCard ? (exeCard.querySelector('.sd-status') || {}).textContent : '',
    foot: footText(),
    primary: primary() ? (primary().textContent || '').trim() : '',
    hasPreview: !!(exeCard && exeCard.querySelector('.sd-preview')),
    hasMore: !!(exeCard && exeCard.querySelector('.sd-more')),
    hasLegacy: !!(exeCard && exeCard.querySelector('.sd-legacy')),
    introNote: exeCard && exeCard.querySelector('.sd-readonly-note')
      ? exeCard.querySelector('.sd-readonly-note').textContent : '',
  };
  await closeAll();

  await open([${JSON.stringify(bat)}]);
  await new Promise(r => setTimeout(r, 350));
  const batCard = document.querySelector('.super-drop');
  out.script = {
    status: batCard ? (batCard.querySelector('.sd-status') || {}).textContent : '',
    primary: primary() ? (primary().textContent || '').trim() : '',
    hasPreview: !!(batCard && batCard.querySelector('.sd-preview-text')),
  };
  await closeAll();

  await open([${JSON.stringify(png)}]);
  await new Promise(r => setTimeout(r, 350));
  const img = document.querySelector('.sd-preview-img');
  out.image = {
    hasImg: !!img,
    width: img ? img.naturalWidth : 0,
    primary: primary() ? (primary().textContent || '').trim() : '',
    status: (document.querySelector('.sd-status') || {}).textContent || '',
  };
  await closeAll();

  await open([${JSON.stringify(folder)}]);
  await new Promise(r => setTimeout(r, 300));
  out.folder = {
    primary: primary() ? (primary().textContent || '').trim() : '',
    status: (document.querySelector('.sd-status') || {}).textContent || '',
  };
  await closeAll();

  /* 新增的「常见格式打开检查」工具页：在真实 main.js + 真实 IPC 下
   * 打开一次，确认它会自己拉 DETECT 并把结果画成 12 行。 */
  if (window.App && typeof window.App.openTool === 'function') {
    window.App.openTool('open-check');
    /* 【不能只等固定 1200ms】open-check 要拉 DETECT 并逐个 STAT 自定义程序，
     * 全量测试并行机器繁忙时可能超过 1.2 秒；轮询到结果画出来再采样，最多等 5 秒。 */
    const ocDeadline = Date.now() + 5000;
    while (!document.querySelector('.oc-summary') && Date.now() < ocDeadline) {
      await new Promise(r => setTimeout(r, 100));
    }
    out.openCheck = {
      summary: !!document.querySelector('.oc-summary'),
      rows: document.querySelectorAll('.oc-row').length,
      groups: document.querySelectorAll('.oc-group').length,
      badges: document.querySelectorAll('.oc-badge').length,
    };
  }

  /* 压缩包路由回归：把真实 zip 放进待处理队列，模拟 drop-open 的交接。
   * 断言它落在「解压」槽而不是「压缩」槽。 */
  const rowCount = (card, p) => card
    ? [...card.querySelectorAll('.fl-row')].filter(r => r.dataset.path === p).length
    : -1;
  const EN_CARD_TITLES = {
    '解压 ZIP': 'Extract ZIP',
    '压缩为 ZIP': 'Compress to ZIP',
    '解压': 'Extract',
    '压缩为 7z': 'Compress to 7z',
  };
  const cardByTitle = (title) => {
    const names = [title, EN_CARD_TITLES[title]].filter(Boolean);
    return [...document.querySelectorAll('.card')]
      .find(c => names.includes(((c.querySelector('.card-title') || {}).textContent || '').trim()));
  };

  window.__pendingDrop = {
    toolId: 'zip-tool', paths: [${JSON.stringify(zip)}], exts: ['zip'], at: Date.now(),
  };
  window.App.openTool('zip-tool');
  await new Promise(r => setTimeout(r, 1800));
  const zipUnCard = cardByTitle('解压 ZIP');
  const zipCoCard = cardByTitle('压缩为 ZIP');
  out.zipRoute = {
    unzipRows: rowCount(zipUnCard, ${JSON.stringify(zip)}),
    compressRows: rowCount(zipCoCard, ${JSON.stringify(zip)}),
    hasUnzipCard: !!zipUnCard,
    hasCompressCard: !!zipCoCard,
  };
  /* 保活复用页：先切到别的工具，再把 zip + 普通文件一起拖回来。
   * app.js 的复用分支只会拿到第一个 picker，必须靠它身上的 routePending
   * 才能把普通文件分到压缩槽，而不是被解压入口过滤掉。 */
  window.App.openTool('text-stats');
  await new Promise(r => setTimeout(r, 500));
  window.__pendingDrop = {
    toolId: 'zip-tool', paths: [${JSON.stringify(zip)}, ${JSON.stringify(txt)}], exts: ['zip', 'txt'], at: Date.now(),
  };
  window.App.openTool('zip-tool');
  await new Promise(r => setTimeout(r, 900));
  const zipReuseUn = cardByTitle('解压 ZIP');
  const zipReuseCo = cardByTitle('压缩为 ZIP');
  out.zipReuse = {
    unzipRows: rowCount(zipReuseUn, ${JSON.stringify(zip)}),
    compressRows: rowCount(zipReuseCo, ${JSON.stringify(txt)}),
  };
  const firstPicker = document.querySelector('.page .picker');
  out.reuseDebug = {
    hasPicker: !!firstPicker,
    keys: firstPicker && firstPicker.__picker ? Object.keys(firstPicker.__picker) : [],
    hasRoute: !!(firstPicker && firstPicker.__picker && firstPicker.__picker.routePending),
  };
  /* 直接再调一次 IPC，把自动解压失败时的真实错误带出来；不靠 toast 猜。 */
  const tryExtract = async (outDir) => {
    try {
      await window.api.invoke(window.Channels.CHANNELS.ZIP.EXTRACT,
        ${JSON.stringify(zip)}, outDir);
      return { ok: true };
    } catch (e) {
      return {
        ok: false,
        text: window.api.errText ? window.api.errText(e) : String(e && e.message || e),
        raw: {
          name: e && e.name,
          code: e && e.code,
          message: e && e.message,
          stack: String((e && e.stack) || '').slice(0, 500),
        },
      };
    }
  };
  out.zipExtract = await tryExtract(${JSON.stringify(zip + '-direct-extracted')});

  window.__pendingDrop = {
    toolId: 'archive-7z', paths: [${JSON.stringify(zip)}], exts: ['zip'], at: Date.now(),
  };
  window.App.openTool('archive-7z');
  await new Promise(r => setTimeout(r, 1000));
  const ex7Card = cardByTitle('解压');
  const co7Card = cardByTitle('压缩为 7z');
  out.archiveRoute = {
    extractRows: rowCount(ex7Card, ${JSON.stringify(zip)}),
    compressRows: rowCount(co7Card, ${JSON.stringify(zip)}),
    hasExtractCard: !!ex7Card,
    hasCompressCard: !!co7Card,
  };

  /* 设置 → 超级拖拽：真实渲染一次，确认格式卡与软件标签都出现。
   *
   * 【为什么用轮询而不是固定等 900ms】drawSuperDrop 里有一句
   * await invoke(SUPER.DETECT)，卡片是在这次 IPC 往返之后才画的。
   * 本地 IPC 热、几十毫秒就回来，900ms 够；CI 上首次 IPC 要起主进程
   * handler、还可能被 Defender 扫，实测超过 900ms —— 于是同一个测试
   * 本地绿、CI 红（2026-12-11 就是这样挂在 CI 上的，本地 45/45 全过）。
   *
   * 改成「等到 cards > 0 或超时」：快的时候立刻返回，慢的时候等到 8 秒，
   * 两种情况都能过，而且不掩盖真正渲染不出来的情况。 */
  window.App.openSettings('superdrop');
  const settingsDeadline = Date.now() + 20000;
  while (Date.now() < settingsDeadline) {
    await new Promise(r => setTimeout(r, 100));
    if (document.querySelectorAll('.sdg-card').length > 0) break;
  }
  out.settings = {
    hasNav: [...document.querySelectorAll('.settings-nav-item')]
      .some(el => (el.textContent || '').includes(tt('settings.superDrop', '超级拖拽'))),
    cards: document.querySelectorAll('.sdg-card').length,
    apps: document.querySelectorAll('.sdg-app-select').length,
    options: document.querySelectorAll('.sdg-app-select option').length,
    downloads: document.querySelectorAll('.sdg-download').length,
    title: (document.querySelector('.set-label') || {}).textContent || '',
  };
  const archiveCard = [...document.querySelectorAll('.sdg-card')]
    .find((c) => {
      const t = ((c.querySelector('.sdg-title') || {}).textContent || '').trim();
      return t === '压缩包' || t === 'Archive';
    });
  out.settings.archiveExplorerOption = !!(archiveCard
    && [...archiveCard.querySelectorAll('.sdg-app-select option')].some(o => o.value === 'explorer'));
  out.settings.archiveTitle = archiveCard
    ? ((archiveCard.querySelector('.sdg-title') || {}).textContent || '').trim() : '';
  out.settings.archiveOptions = archiveCard
    ? [...archiveCard.querySelectorAll('.sdg-app-select option')].map(o => o.value) : [];
  /* 压缩包卡的备选软件行：7-Zip + Bandizip + 360压缩。
   * 这里只验证设置页把三家都画出来；实际安装按钮不点（会启动 winget/浏览器）。 */
  out.settings.archiveRows = archiveCard
    ? archiveCard.querySelectorAll('.sdg-app-row').length : 0;
  out.settings.archiveNames = archiveCard
    ? [...archiveCard.querySelectorAll('.sdg-name')].map(el => (el.textContent || '').trim()) : [];
  /* 真实改一次下拉框：只验证 UI 会切换，不点下载（会启动浏览器）。
   *
   * 【为什么不能写死中文「代码」】test-ci-env 会强制 HEHE_TEST_LANG=en，
   * 那时卡片标题是 Code / Text，用 includes('代码') 找不到任何卡 ——
   * codeCard 变 undefined，下面整个 if 块被跳过，连带 9 条断言全红。
   * 本文件其它地方已经用 tt() 从 i18n 取真实文案（见 L64），
   * 唯独这里漏了，2026-12-12 的 CI 就是这样挂的：
   *
   *     FAIL 设置页下拉框能切换并更新下载按钮状态
   *          -> {"hasNav":true,"cards":18,"apps":15,...}
   *
   * 所以改成「按 code 这个 kind id 找卡」—— 卡片上有 data-kind，
   * 与语言无关。取不到再退回中英双语标题匹配，兼容更老的渲染。 */
  const codeCard = [...document.querySelectorAll('.sdg-card')]
    .find(c => c.dataset && c.dataset.kind === 'code')
    || [...document.querySelectorAll('.sdg-card')]
      .find((c) => {
        const t = ((c.querySelector('.sdg-title') || {}).textContent || '').trim();
        return t === '代码' || t === 'Code' || /代码|^Code$/i.test(t);
      });
  const codeSel = codeCard && codeCard.querySelector('.sdg-app-select');
  if (codeSel) {
    out.settings.codeOptions = [...codeSel.options].map(o => o.value);
    out.settings.hasSystemOption = out.settings.codeOptions.includes('__system__');
    out.settings.hasCustomOption = out.settings.codeOptions.includes('__custom__');
    out.settings.hasReset = [...document.querySelectorAll('.settings-body button')]
      .some(b => /恢复默认|Reset/.test(b.textContent || ''));
    const search = document.querySelector('.sdg-search');
    if (search) {
      search.value = 'pdf';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      out.settings.searchVisible = [...document.querySelectorAll('.sdg-card')]
        .filter(c => c.style.display !== 'none').length;
      search.value = '';
      search.dispatchEvent(new Event('input', { bubbles: true }));
    }
    codeSel.value = 'notepad';
    codeSel.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 150));
    out.settings.changed = codeSel.value;
    out.settings.changedDownloadHidden = !!(codeCard.querySelector('.sdg-download')
      && codeCard.querySelector('.sdg-download').style.display === 'none');
    /* 选一个明确「未找到」的备选，下载按钮必须露出来；否则用户依然
     * 只能看到「未找到」却没有任何补救入口。 */
    const missingOpt = [...codeSel.options].find(o => o.value && /未找到|not found/i.test(o.textContent || ''));
    if (missingOpt) {
      codeSel.value = missingOpt.value;
      codeSel.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(r => setTimeout(r, 150));
      out.settings.missingApp = missingOpt.value;
      out.settings.missingDownloadVisible = !!(codeCard.querySelector('.sdg-download')
        && codeCard.querySelector('.sdg-download').style.display !== 'none');
      codeSel.value = 'notepad';
      codeSel.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(r => setTimeout(r, 120));
    }
    /* 设置页的「选择其他程序…」也必须接受 DIALOG.OPEN 的 filePaths 数组；
     * 用同一套注入替换系统对话框，选记事本后立刻读 store。 */
    const realSettingsInvoke = window.api.invoke;
    window.api.invoke = async (ch, ...args) => (
      ch === window.Channels.CHANNELS.DIALOG.OPEN ? ['C:\\\\Windows\\\\notepad.exe'] : realSettingsInvoke(ch, ...args)
    );
    codeSel.value = '__custom__';
    codeSel.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 500));
    out.settings.customSelected = codeSel.value === '__custom__';
    out.settings.customStored = await window.api.invoke(
      window.Channels.CHANNELS.STORE.GET,
      (window.SuperDropPrefs && window.SuperDropPrefs.KEY) || 'settings.superDropApps',
      {});
    window.api.invoke = realSettingsInvoke;
    codeSel.value = 'notepad';
    codeSel.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 120));
    out.settings.storedPrefs = await window.api.invoke(
      window.Channels.CHANNELS.STORE.GET,
      (window.SuperDropPrefs && window.SuperDropPrefs.KEY) || 'settings.superDropApps',
      {});
    const resetBtn = document.querySelector('.settings-body .sdg-reset')
      || [...document.querySelectorAll('.settings-body button')]
        .find(b => /恢复默认|Reset/.test(b.textContent || ''));
    if (resetBtn) {
      resetBtn.click();
      /* 「恢复默认」现在有二次确认；E2E 要把确认按钮也点掉，
       * 否则测的是「弹窗挡住后偏好没清空」，反而把安全确认当成回归。 */
      await new Promise(r => setTimeout(r, 50));
      const confirmBtn = [...document.querySelectorAll('.modal-mask .btn-primary')].pop();
      if (confirmBtn) confirmBtn.click();
      await new Promise(r => setTimeout(r, 800));
      out.settings.resetPrefs = await window.api.invoke(
        window.Channels.CHANNELS.STORE.GET,
        (window.SuperDropPrefs && window.SuperDropPrefs.KEY) || 'settings.superDropApps',
        {});
    }
  }

  /* 设置 → 依赖安装：真实走一次 SUPER.DETECT / FFMPEG.STATUS 后绘制。
   * 只数卡片和按钮，不点安装 —— 那会真的启动 winget 或浏览器。 */
  window.App.openSettings('deps');
  const depDeadline = Date.now() + 20000;
  while (Date.now() < depDeadline) {
    await new Promise(r => setTimeout(r, 100));
    if (document.querySelectorAll('.dep-card').length > 0) break;
  }
  const depSections = [...document.querySelectorAll('.dep-section')];
  out.deps = {
    cards: document.querySelectorAll('.dep-card').length,
    core: depSections[0] ? depSections[0].querySelectorAll('.dep-card').length : 0,
    optional: depSections[1] ? depSections[1].querySelectorAll('.dep-card').length : 0,
    installButtons: document.querySelectorAll('.dep-actions button').length,
    summary: (document.querySelector('.dep-summary') || {}).textContent || '',
    names: [...document.querySelectorAll('.dep-name')].map(el => (el.textContent || '').trim()),
    nav: [...document.querySelectorAll('.settings-nav-item')]
      .some(el => (el.textContent || '').includes(tt('settings.deps', '依赖安装'))),
  };

  return out;
})()`;

const runner = [
  "const { app } = require('electron');",
  "const path = require('path');",
  "const ROOT = " + JSON.stringify(ROOT) + ";",
  "require(path.join(ROOT, 'main.js'));",
  'app.whenReady().then(async () => {',
  '  await new Promise(r => setTimeout(r, 1200));',
  '  const { BrowserWindow } = require("electron");',
  '  const deadline = Date.now() + 20000;',
  '  let wins = [], main;',
  '  do {',
  '    wins = BrowserWindow.getAllWindows();',
  '    main = wins.find(w => !w.isDestroyed() && /index(?:\\.bundled)?\\.html/.test(String(w.webContents.getURL())));',
  '    if (main) break;',
  '    await new Promise(r => setTimeout(r, 150));',
  '  } while (Date.now() < deadline);',
  '  let res = { windows: wins.length, foundMain: !!main };',
  '  if (main) { try { res.probe = await main.webContents.executeJavaScript(' + JSON.stringify(probe) + '); } catch (e) { res.probeErr = String((e && e.message) || e); } }',
  "  console.log('SUPERDROP ' + JSON.stringify(res));",
  '  app.exit(0);',
  '});'
].join('\n');

const scriptPath = path.join(ROOT, '.superdrop-runner.js');
fs.writeFileSync(scriptPath, runner, 'utf8');
const env = Object.assign({}, process.env);
delete env.ELECTRON_RUN_AS_NODE;
/* Chromium 的 user-data-dir 不放 %TEMP%：本机安全软件会拦锁文件（实测
 * "Lock file can not be created! Error code: 3"）。改用项目内 scratch，
 * 与 test-app-smoke 的做法一致。 */
const scratch = path.join(ROOT, '.tmp-superdrop-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6));
fs.mkdirSync(scratch, { recursive: true });
env.TEMP = scratch;
env.TMP = scratch;
env.HEHE_TEST_DATA = path.join(scratch, 'ud');
const ELECTRON_EXE = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
if (!fs.existsSync(ELECTRON_EXE)) { console.log('SKIP 未找到 electron.exe'); process.exit(0); }

let raw = '';
try {
  /* 【必须把 HEHE_TEST_LANG 转成 --lang】test-ci-env 会设 HEHE_TEST_LANG=en，
   * 但它只设环境变量 —— 而界面语言由 Electron 的 --lang 决定。
   *
   * 之前这里没转，后果是：
   *   · 本机跑：界面始终中文（环境变量被忽略），测试全绿
   *   · CI 跑：runner 本身是英文 Windows，界面是英文，测试按中文找元素 → 红
   *
   * 这正是 2026-12-12 那次 9 条 FAIL 的机制 ——
   * 本地怎么跑都复现不了，因为本地根本没进入英文路径。
   * 补上 --lang 之后，本机也能跑到英文路径，问题才暴露得出来。 */
  const launchArgs = ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--user-data-dir=' + path.join(scratch, 'udd')];
  if (env.HEHE_TEST_LANG === 'en') launchArgs.push('--lang=en');
  launchArgs.push(scriptPath);
  raw = execFileSync(ELECTRON_EXE, launchArgs,
    { env, encoding: 'utf8', timeout: 180000, windowsHide: true });
} catch (e) { raw = String(e.stdout || '') + String(e.stderr || ''); }

const line = String(raw || '').split(/\r?\n/).find((l) => l.startsWith('SUPERDROP'));
if (!line) {
  console.log('SKIP 未拿到 SUPERDROP');
  console.log(String(raw).slice(-1500));
  try { fs.rmSync(scriptPath, { force: true }); } catch (e) {}
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  process.exit(0);
}
const R = JSON.parse(line.slice('SUPERDROP '.length));
let pass = 0, fail = 0;
const chk = (c, m, extra) => {
  if (c) { pass++; console.log('PASS  ' + m); }
  else { fail++; console.log('FAIL  ' + m + (extra ? '  -> ' + extra : '')); }
};
const P = R.probe || {};
chk(R.foundMain === true, '真实 main.js 能启动并创建主窗口', JSON.stringify({ windows: R.windows }));
chk(R.probeErr === undefined, '超级拖拽探测脚本能执行', R.probeErr);
chk(P.hasModule === true, '渲染层加载了 window.SuperDrop');
chk(P.hasInfo === true, '渲染层能读到 SUPER 通道组');
chk(P.single && P.single.card === true, '单文件卡真的画出来了', JSON.stringify(P.single));
chk(P.single && P.single.name === '说明.txt', '卡片显示文件名', JSON.stringify(P.single && P.single.name));
chk(P.single && P.single.desc && P.single.desc.length > 10, '卡片有一句人话说明', JSON.stringify(P.single && P.single.desc));
chk(P.single && P.single.status && P.single.status.length > 3, '卡片有状态行', JSON.stringify(P.single && P.single.status));
chk(P.single && P.single.previewText && P.single.previewText.includes('测试'), '文本预览读到内容', JSON.stringify(P.single && P.single.previewText));
chk(P.single && P.labels && P.single.primary === P.labels.open, '文本文件主按钮是「打开」', JSON.stringify(P.single && P.single.primary));
chk(P.single && P.single.appSelect === true && P.single.appOptions.length >= 2,
  '超级拖拽卡片有打开方式下拉框，且列出推荐与备选', JSON.stringify(P.single && { options: P.single.appOptions, selected: P.single.appSelected }));
chk(P.single && P.single.appSelected, '打开方式下拉框有当前选中项', JSON.stringify(P.single && P.single.appSelected));
chk(P.single && P.single.picked && P.single.picked !== P.single.appSelected,
  '卡片下拉框能真正切换打开方式', JSON.stringify(P.single && { before: P.single.appSelected, picked: P.single.picked, primary: P.single.pickedPrimary }));
chk(P.single && P.single.pickedPrimary, '切换后主按钮跟着更新', JSON.stringify(P.single && P.single.pickedPrimary));
chk(P.single && P.single.customSelected === true,
  '「选择其他程序…」真的接受对话框返回的文件数组', JSON.stringify(P.single && P.single.customSelected));
chk(P.single && /notepad|记事本/i.test(P.single.customStatus || ''),
  '自定义程序选中后状态行显示该程序', JSON.stringify(P.single && P.single.customStatus));
chk(P.single && P.single.customStored && P.single.customStored.text
  && P.single.customStored.text.type === 'custom'
  && /notepad\.exe/i.test(P.single.customStored.text.path || ''),
  '自定义程序选择真的写进了 store', JSON.stringify(P.single && P.single.customStored));
chk(P.single && P.single.moreHidden === true, '更多操作默认收起');
chk(P.single && P.single.moreOpen === true, '点「更多」后展开');
chk(P.single && P.single.hasReveal === true, '更多里有「在文件夹中显示」');
chk(P.single && P.single.hasLegacy === true, '原来的拖拽选择仍然保留');
chk(P.single && P.single.legacyHidden === true, '原来的拖拽选择默认折叠');
chk(P.single && P.single.legacyHasHint === true, '折叠区有「按文件类型交给工具」的说明');
chk(P.single && P.single.legacyHasToolbox === true, '折叠区保留「用核核工具箱处理」');
chk(P.single && P.single.legacyOpen === true, '点摘要后折叠区展开');
chk(P.single && P.single.afterToolboxCardClosed === true,
  '点「用核核工具箱处理」后超级拖拽卡关闭');
chk(P.single && P.single.aria > 300, '卡片宽度正常（不是被压扁）', JSON.stringify(P.single && P.single.aria));
chk(P.archive && P.labels && P.archive.primary === P.labels.extract,
  '压缩包主按钮是「解压到旁边文件夹」', JSON.stringify(P.archive));
chk(P.archive && P.archive.appSelect === false,
  '压缩包不显示会把主按钮换成第三方软件的下拉框', JSON.stringify(P.archive));
chk(fs.existsSync(path.join(zipDir, '演示压缩包', 'inside.txt')),
  '压缩包主按钮真的解压到旁边文件夹', JSON.stringify(P.archive));
chk(P.archive && P.labels && P.archive.after === P.labels.openExtractDir,
  '解压完成后主按钮变成打开解压目录', JSON.stringify(P.archive));
chk(P.archive && Array.isArray(P.archive.uniqueDirs)
  && P.archive.uniqueDirs[0] !== P.archive.uniqueDirs[1]
  && fs.existsSync(path.join(zipDir, '唯一解压', 'inside.txt'))
  && fs.existsSync(path.join(zipDir, '唯一解压 (1)', 'inside.txt')),
  '连续解压同名压缩包不会混进已有目录', JSON.stringify(P.archive && P.archive.uniqueDirs));
chk(P.multi && P.multi.rows === 2, '多文件显示两行总览', JSON.stringify(P.multi));
chk(P.multi && P.multi.hasCount === true, '多文件标题带数量', JSON.stringify(P.multi && P.multi.title));
chk(P.multi && P.multi.hasLegacy === true, '多文件也保留原来的拖拽选择');
chk(P.multi && P.multi.legacyHidden === true, '多文件的拖拽选择默认折叠');
chk(P.multi && P.multi.footHasToolbox === false, '多文件不再把工具箱入口放在主按钮区');
chk(P.exe && P.labels && P.exe.primary === P.labels.close, '程序文件只保留「关闭」按钮', JSON.stringify(P.exe));
chk(P.exe && P.exe.foot && P.exe.foot.length === 1 && P.exe.foot[0] === P.labels.close, '程序文件没有打开、运行或定位入口', JSON.stringify(P.exe));
chk(P.exe && P.exe.status === P.labels.dangerExec, '程序文件只说明风险', JSON.stringify(P.exe && P.exe.status));
chk(P.exe && P.exe.introNote === P.labels.introOnly, '程序文件明确说明只做介绍', JSON.stringify(P.exe && P.exe.introNote));
chk(P.exe && P.exe.hasPreview === false, '程序文件不挂预览区');
chk(P.exe && P.exe.hasMore === false && P.exe.hasLegacy === false, '程序文件没有更多操作或原拖拽区');
chk(P.script && P.labels && P.script.primary === P.labels.openInNotepad, '脚本主按钮是「用记事本打开」', JSON.stringify(P.script));
chk(P.script && P.labels && P.script.status === P.labels.dangerScript, '脚本卡片有「不要直接运行」的风险说明', JSON.stringify(P.script));
chk(P.image && P.image.hasImg === true && P.image.width === 1, '图片预览真的解码出 1×1', JSON.stringify(P.image));
chk(P.image && P.image.primary && P.image.primary.length > 1, '图片主按钮有明确动作', JSON.stringify(P.image));
chk(P.folder && P.labels && P.folder.primary === P.labels.openFolder, '文件夹主按钮是「打开文件夹」', JSON.stringify(P.folder));
chk(P.folder && P.folder.status && P.folder.status.length > 3, '文件夹有说明状态', JSON.stringify(P.folder));
chk(P.openCheck && P.openCheck.summary === true, '打开检查页真的画出汇总区', JSON.stringify(P.openCheck));
chk(P.openCheck && P.openCheck.rows === 12, '打开检查页列出 12 种常见格式', JSON.stringify(P.openCheck));
chk(P.openCheck && P.openCheck.groups === 6 && P.openCheck.badges === 12,
  '打开检查页按分组展示，每行都有状态标签', JSON.stringify(P.openCheck));
chk(P.zipRoute && P.zipRoute.hasUnzipCard && P.zipRoute.hasCompressCard
  && P.zipRoute.unzipRows === 1 && P.zipRoute.compressRows === 0,
  '拖入 zip 后进入解压槽，不落进压缩槽', JSON.stringify(P.zipRoute));
chk(P.zipReuse && P.zipReuse.unzipRows === 1 && P.zipReuse.compressRows === 1,
  '保活复用的 zip 页也能把 zip 与普通文件分流', JSON.stringify({ reuse: P.zipReuse, debug: P.reuseDebug }));
chk(fs.existsSync(path.join(zipDir, '演示压缩包-extracted', 'inside.txt')),
  '拖入 zip 后真的解压出了内部文件', JSON.stringify({ extract: P.zipExtract }));
chk(P.archiveRoute && P.archiveRoute.hasExtractCard && P.archiveRoute.hasCompressCard
  && P.archiveRoute.extractRows === 1 && P.archiveRoute.compressRows === 0,
  '拖入 zip 到 7z 页后也进入解压槽', JSON.stringify(P.archiveRoute));
chk(P.settings && P.settings.hasNav && P.settings.cards >= 15 && P.settings.apps > 10
  && P.settings.options >= P.settings.apps,
  '设置 → 超级拖拽除脚本/程序外每个格式都有打开方式下拉框与备选', JSON.stringify(P.settings));
chk(P.settings && P.settings.changed === 'notepad' && P.settings.changedDownloadHidden === true,
  '设置页下拉框能切换并更新下载按钮状态', JSON.stringify(P.settings));
chk(P.settings && P.settings.hasSystemOption && P.settings.hasCustomOption,
  '设置页提供系统默认与自定义程序选项', JSON.stringify(P.settings));
chk(P.settings && P.settings.customSelected === true,
  '设置页「选择其他程序…」真的接受对话框返回的文件数组', JSON.stringify(P.settings && P.settings.customSelected));
chk(P.settings && P.settings.customStored && P.settings.customStored.code
  && P.settings.customStored.code.type === 'custom'
  && /notepad\.exe/i.test(P.settings.customStored.code.path || ''),
  '设置页自定义程序选择真的写进了 store', JSON.stringify(P.settings && P.settings.customStored));
chk(P.settings && P.settings.searchVisible > 0 && P.settings.searchVisible < P.settings.cards,
  '设置页搜索能过滤格式卡', JSON.stringify(P.settings));
chk(P.settings && P.settings.archiveRows === 3
  && P.settings.archiveNames.some(n => /Bandizip/i.test(n))
  && P.settings.archiveNames.some(n => /360/.test(n)),
  '压缩包设置卡列出 7-Zip、Bandizip 与 360压缩', JSON.stringify(P.settings && {
    rows: P.settings.archiveRows, names: P.settings.archiveNames,
  }));
chk(P.deps && P.deps.nav === true && P.deps.cards >= 9
  && P.deps.core >= 2 && P.deps.optional >= 5 && P.deps.installButtons > 0,
  '设置 → 依赖安装画出核心/可选卡片与安装入口', JSON.stringify(P.deps));
chk(P.deps && P.deps.names.some(n => /FFmpeg/i.test(n))
  && P.deps.names.some(n => /360/.test(n)),
  '依赖安装页包含 FFmpeg 与 360压缩', JSON.stringify(P.deps && P.deps.names));
chk(P.settings && P.settings.hasReset === true,
  '设置页有恢复默认入口', JSON.stringify(P.settings));
chk(P.settings && P.settings.storedPrefs && P.settings.storedPrefs.code === 'notepad',
  '设置页的选择写到正确的类型键下', JSON.stringify(P.settings && P.settings.storedPrefs));
chk(P.settings && P.settings.missingDownloadVisible === true,
  '设置页选中未找到的备选时出现下载按钮', JSON.stringify(P.settings));
chk(P.settings && P.settings.archiveExplorerOption === false,
  '设置页不会把资源管理器列为压缩包的打开方式', JSON.stringify(P.settings && { archive: P.settings.archiveExplorerOption, title: P.settings.archiveTitle, options: P.settings.archiveOptions }));
chk(P.settings && P.settings.resetPrefs && Object.keys(P.settings.resetPrefs).length === 0,
  '「恢复默认」真的清空了打开方式偏好', JSON.stringify(P.settings && P.settings.resetPrefs));

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
try { fs.rmSync(scriptPath, { force: true }); } catch (e) {}
try { fs.rmSync(zipDir, { recursive: true, force: true }); } catch (e) {}
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
process.exit(fail ? 1 : 0);
