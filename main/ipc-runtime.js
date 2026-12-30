"use strict";
/* 主进程 IPC 运行时：AsyncLocalStorage 上下文、send 路由、偏好广播与 handle 统一包装。 */
const async_hooks_1 = require("async_hooks");
/* 校验/契约/错误目录只在首次处理 IPC 时用到：原先在模块顶层 require 会占掉
 * 建窗前约 8ms 的主线程时间；改为首次使用时加载，并在建窗后的 finishMainSetup
 * 里预热，与渲染进程启动并行。 */
let validateArgsRef = null;
let ipcErrorsRef = null;
let ipcContractRef = null;
function warmIpcValidationDeps() {
    if (!validateArgsRef)
        validateArgsRef = require('../lib/ipc-schemas').validateArgs;
    if (!ipcErrorsRef)
        ipcErrorsRef = require('../lib/ipc-errors');
    if (!ipcContractRef)
        ipcContractRef = require('../lib/ipc-contract');
}
function validationDeps() {
    warmIpcValidationDeps();
    return {
        validateArgs: validateArgsRef,
        errors: ipcErrorsRef,
        contract: ipcContractRef,
    };
}
function messageOf(err) {
    if (err && typeof err === 'object' && 'message' in err) {
        const msg = err.message;
        if (msg)
            return String(msg);
    }
    return String(err);
}
module.exports = function createIpcRuntime({ ipcMain, windowSecurity, pickSendTarget, CH, appDir, getWin, getJobs, nextJobSeq, getIsWin, getIsMac, getUiLang, getAccent, getStorePrefs, getToolWindows, getAuxWindows, getNativeTheme, dangerousEnabled, dangerousDenied, dangerousDeniedAdvice, getCapGatedChannels, }) {
    const als = new async_hooks_1.AsyncLocalStorage();
    /* 当前 handler 调用来自哪个 webContents。没有上下文时返回 null。 */
    function currentSender() {
        const st = als.getStore();
        return (st && st.sender) || null;
    }
    /* ipcCtx 只在 send 或 handler 内需要发送时用到；首次 send 前延迟加载。 */
    let ipcCtxRef = null;
    function ipcCtx() {
        if (!ipcCtxRef) {
            ipcCtxRef = require('../ipc/ctx').createIpcCtx({
                getWin,
                getJobs,
                nextJobSeq,
                getIsWin,
                getIsMac,
            });
        }
        return ipcCtxRef;
    }
    function send(ev, data) {
        const { contract } = validationDeps();
        const payloadCheck = contract.validateEventPayload(ev, data);
        if (!payloadCheck.ok) {
            console.warn('[ipc] 推送载荷不符合契约，已丢弃 ' + String(ev));
            return;
        }
        const target = currentSender();
        switch (pickSendTarget(target)) {
            case 'sender':
                if (!target) {
                    console.warn('[ipc] 推送目标缺失，已丢弃 ' + ev);
                    return;
                }
                try {
                    target.send(ev, data);
                    return;
                }
                catch (e) {
                    console.warn('[ipc] 推送失败，已丢弃 ' + ev + '：' + messageOf(e));
                    return;
                }
            case 'drop':
                console.warn('[ipc] 丢弃推送 ' + ev + '：发起它的窗口已关闭（不回退主窗口，避免串到别人的任务）');
                return;
            default:
                break;
        }
        ipcCtx().send(ev, data);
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
            if (!w || w.isDestroyed())
                continue;
            try {
                w.webContents.send(CH.APP.UI_PREFS_CHANGED, payload);
            }
            catch (e) { /* 窗口刚销毁，忽略 */ }
        }
    }
    function fmtErr(e) { return messageOf(e); }
    /* dangerGates 在 ipcRuntime 之后创建；用 Proxy 延迟到每次查表时取值，既保留测试可替换的字面查表，又不产生初始化顺序耦合。 */
    const CAP_GATED_CHANNELS = new Proxy({}, {
        get(_, ch) { return typeof ch === 'string' ? getCapGatedChannels()[ch] : undefined; },
    });
    const handle = (ch, fn) => {
        ipcMain.handle(ch, async (e, ...args) => {
            const { validateArgs, errors: IpcErrors, contract: IpcContract } = validationDeps();
            const lang = getUiLang() === 'en' ? 'en' : 'zh';
            if (!windowSecurity.isTrustedSender(e, appDir)) {
                return IpcErrors.makeFailure('UNTRUSTED_SENDER', lang);
            }
            // 高危能力门禁：未在设置里开启的能力，其 IPC 一律拒绝。
            // 放在统一包装里而不是逐个 handler 里，避免以后新增 handler 时忘了加。
            // sys:power / svc:action 由各自 handler 按 action 精细判定（锁屏、启动服务无害）。
            const cap = CAP_GATED_CHANNELS[ch];
            if (cap && !dangerousEnabled(cap)) {
                const capPayload = IpcErrors.makeFailure('CAP_DENIED', lang, {
                    message: dangerousDenied(cap),
                    advice: dangerousDeniedAdvice(cap),
                });
                return {
                    ok: false,
                    code: 'CAP_DENIED',
                    error: capPayload.error,
                    advice: dangerousDeniedAdvice(cap),
                    messageKey: capPayload.messageKey,
                };
            }
            const argCheck = validateArgs(ch, args);
            if (!argCheck.ok) {
                return IpcErrors.makeFailure(argCheck.code || 'BAD_ARGS', lang, { message: argCheck.error });
            }
            return als.run({ sender: e && typeof e === 'object' && 'sender' in e ? e.sender || null : null }, async () => {
                try {
                    const data = await fn(e, ...args);
                    const resultCheck = IpcContract.validateResult(ch, data);
                    if (!resultCheck.ok) {
                        console.warn('[ipc] 返回结构不符合契约：' + String(ch));
                        return IpcErrors.makeFailure('IPC_INTERNAL', lang);
                    }
                    return { ok: true, data };
                }
                catch (err) {
                    return IpcErrors.toFailure(err, lang);
                }
            });
        });
    };
    return { als, currentSender, getIpcCtx: ipcCtx, send, broadcastUiPrefs, fmtErr, handle, warm: warmIpcValidationDeps };
};
