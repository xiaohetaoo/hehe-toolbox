'use strict';
/* 主进程 IPC 运行时：AsyncLocalStorage 上下文、send 路由、偏好广播与 handle 统一包装。 */
const { AsyncLocalStorage } = require('async_hooks');
const { validateArgs } = require('../lib/ipc-schemas');

module.exports = function createIpcRuntime({
  ipcMain, windowSecurity, errorInfo, pickSendTarget, CH, appDir,
  getWin, getJobs, nextJobSeq, getIsWin, getIsMac,
  getUiLang, getAccent, getStorePrefs, getToolWindows, getAuxWindows, getNativeTheme,
  dangerousEnabled, dangerousDenied, dangerousDeniedAdvice, getCapGatedChannels,
}) {
  const als = new AsyncLocalStorage();
  /* 当前 handler 调用来自哪个 webContents。没有上下文时返回 null。 */
  function currentSender() {
    const st = als.getStore();
    return (st && st.sender) || null;
  }
  const ipcCtx = require('../ipc/ctx').createIpcCtx({
    getWin,
    getJobs,
    nextJobSeq,
    getIsWin,
    getIsMac,
  });
  function send(ev, data) {
    const target = currentSender();
    switch (pickSendTarget(target)) {
      case 'sender':
        try { target.send(ev, data); return; } catch (e) {
          console.warn('[ipc] 推送失败，已丢弃 ' + ev + '：' + ((e && e.message) || e));
          return;
        }
      case 'drop':
        console.warn('[ipc] 丢弃推送 ' + ev + '：发起它的窗口已关闭（不回退主窗口，避免串到别人的任务）');
        return;
      default:
        break;
    }
    ipcCtx.send(ev, data);
  }
  function broadcastUiPrefs() {
    const uiLang = getUiLang();
    const payload = {
      lang: uiLang,
      accent: getAccent(),
      theme: getNativeTheme().shouldUseDarkColors ? 'dark' : 'light',
      prefs: getStorePrefs(),
    };
    const w0 = getWin();
    const targets = [w0, ...getToolWindows(), ...getAuxWindows()];
    for (const w of targets) {
      if (!w || w.isDestroyed()) continue;
      try { w.webContents.send(CH.APP.UI_PREFS_CHANGED, payload); } catch (e) { /* 窗口刚销毁，忽略 */ }
    }
  }
  function fmtErr(e) { return (e && e.message) || String(e); }
  /* dangerGates 在 ipcRuntime 之后创建；用 Proxy 延迟到每次查表时取值，既保留测试可替换的字面查表，又不产生初始化顺序耦合。 */
  const CAP_GATED_CHANNELS = new Proxy({}, { get(_, ch) { return getCapGatedChannels()[ch]; } });
  const handle = (ch, fn) => ipcMain.handle(ch, async (e, ...args) => {
    if (!windowSecurity.isTrustedSender(e, appDir)) {
      return { ok: false, code: 'UNTRUSTED_SENDER', error: '拒绝非应用页面调用桌面功能', advice: '请从应用窗口使用该功能' };
    }
    // 高危能力门禁：未在设置里开启的能力，其 IPC 一律拒绝。
    // 放在统一包装里而不是逐个 handler 里，避免以后新增 handler 时忘了加。
    // sys:power / svc:action 由各自 handler 按 action 精细判定（锁屏、启动服务无害）。
    const cap = CAP_GATED_CHANNELS[ch];
    if (cap && !dangerousEnabled(cap)) {
      return {
        ok: false,
        error: dangerousDenied(cap),
        code: 'CAP_DENIED',
        advice: dangerousDeniedAdvice(cap)
      };
    }
    const argCheck = validateArgs(ch, args);
    if (!argCheck.ok) {
      return {
        ok: false,
        code: argCheck.code,
        error: argCheck.error,
        advice: '参数类型或格式不正确，请刷新页面后重试；若仍失败，请从应用窗口正常操作该功能'
      };
    }
    return als.run({ sender: e && e.sender }, async () => {
      try { return { ok: true, data: await fn(e, ...args) }; }
      catch (err) {
        const payload = errorInfo.toPayload(err);
        return { ok: false, error: payload.message, code: payload.code, advice: payload.advice };
      }
    });
  });
  return { als, currentSender, ipcCtx, send, broadcastUiPrefs, fmtErr, handle };
};
