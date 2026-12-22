'use strict';
/* 主进程桌面集成：托盘与语言、全局快捷键、CPU/内存状态采样。 */
module.exports = function createDesktop({
  app, Tray, Menu, globalShortcut, clipboard, os, path, appDir,
  CH, TrayActions, TrayMenu, handle, fsp, storeGet, storeSet, send, broadcastUiPrefs,
  showMainWindow, snipStart, pinClipboardImage, snipTmp, getWin,
}) {
  let tray = null;
  let isQuitting = false;
  /* ---------------- tray ---------------- */
  const TRAY_I18N = {
    zh: { tooltip: '核核工具箱', show: '显示主界面',
          quit: '退出', noClipImg: '剪贴板中没有图片' },
    en: { tooltip: 'HeHe Toolbox', show: 'Show main window',
          quit: 'Quit', noClipImg: 'No image in clipboard' },
  };
  let uiLang = 'zh';
  function trayText(key) {
    const pack = TRAY_I18N[uiLang] || TRAY_I18N.zh;
    return pack[key] != null ? pack[key] : TRAY_I18N.zh[key];
  }

  const showThen = (cb) => {
    let r;
    try { r = showMainWindow(); } catch (e) { return; }
    if (r && typeof r.then === 'function') {
      r.then((ok) => { if (ok !== false) cb(); }).catch(() => {});
    } else {
      cb();
    }
  };
  const trayError = TrayMenu.errorHandler(showMainWindow, send);
  function traySnip() { snipStart('annotate').catch((e) => { showThen(() => send('tray:err', e.message)); }); }

  function createTray() {
    tray = TrayMenu.create({
      Tray, Menu,
      iconPath: path.join(appDir, 'assets', 'icon32.png'),
      tooltip: trayText('tooltip'),
      TrayActions, stored: storeGet('settings.trayActions', null), lang: uiLang,
      snipStart: traySnip, pinClipboardImage, showMainWindow, send,
      clipboard, fsp, snipTmp, noClipImg: trayText('noClipImg'), onError: trayError,
      showLabel: trayText('show'), quitLabel: trayText('quit'),
      quit: () => { isQuitting = true; app.quit(); },
    });
  }

  handle(CH.APP.SET_LANG, (e, lang) => {
    const next = lang === 'en' ? 'en' : 'zh';
    if (next === uiLang && tray) return true; // 没变就不用重建
    uiLang = next;
    if (tray) {
      try { tray.destroy(); } catch (err) {}
      tray = null;
      createTray();
    }
    broadcastUiPrefs();
    return true;
  });

  handle(CH.APP.SET_TRAY_ACTIONS, (e, ids) => {
    const clean = TrayActions.normalize(ids);
    storeSet('settings.trayActions', clean);
    if (tray) {
      try { tray.destroy(); } catch (err) {}
      tray = null;
      createTray();
    }
    return clean;
  });

  /* ---------------- global hotkey ---------------- */
  let currentHotkey = null;
  function applyHotkey(acc) {
    if (!acc) {
      try { if (currentHotkey) globalShortcut.unregister(currentHotkey); } catch (e) {}
      currentHotkey = null;
      return true;
    }
    if (acc === currentHotkey) return true;
    let ok = false;
    try { ok = globalShortcut.register(acc, () => { showThen(() => send('hotkey:pressed', acc)); }); } catch (e) { ok = false; }
    if (!ok) return false; // 新键注册失败时保留旧热键
    try { if (currentHotkey) globalShortcut.unregister(currentHotkey); } catch (e) {}
    currentHotkey = acc;
    return true;
  }

  /* 逻辑核心数（缓存 60 秒：核数不会变，但 os.cpus() 每次都要构造整张表） */
  let _coreCountCache = null, _coreCountAt = 0;
  function cpuCoreCount() {
    if (_coreCountCache && Date.now() - _coreCountAt < 60000) return _coreCountCache;
    try { _coreCountCache = os.cpus().length || 1; } catch (e) { _coreCountCache = _coreCountCache || 1; }
    _coreCountAt = Date.now();
    return _coreCountCache;
  }

  function readCpuTimes() {
    const cpus = os.cpus();
    let idle = 0, total = 0, cores = cpus.length;
    for (const c of cpus) {
      idle += c.times.idle;
      total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
    }
    return { idle, total, cores };
  }
  let lastCpuSample = null;
  setInterval(() => {
    const win = getWin();
    // 窗口不可见（最小化到托盘/隐藏）时不必推送状态，避免无谓唤醒渲染进程
    if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) { lastCpuSample = null; return; }
    const cur = readCpuTimes();
    let cpu = 0;
    if (lastCpuSample) {
      const idleD = cur.idle - lastCpuSample.idle, totalD = cur.total - lastCpuSample.total;
      cpu = totalD > 0 ? Math.min(100, Math.max(0, (1 - idleD / totalD) * 100)) : 0;
    }
    lastCpuSample = { idle: cur.idle, total: cur.total };
    const totalMem = os.totalmem(), freeMem = os.freemem();
    const memPct = totalMem > 0 ? Math.round((1 - freeMem / totalMem) * 1000) / 10 : 0;
    send('sys:stats', { cpu: Math.round(cpu * 10) / 10, memUsed: totalMem - freeMem, memTotal: totalMem, memPct });
  }, 1500);

  return {
    createTray, trayText, applyHotkey, cpuCoreCount,
    getTray: () => tray,
    getUiLang: () => uiLang,
    getQuitting: () => isQuitting,
    setQuitting: (v) => { isQuitting = !!v; },
  };
};
