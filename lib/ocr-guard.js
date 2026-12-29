'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["OcrGuard"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.DEFAULT_TIMEOUT_MS = void 0;
  exports.createPending = createPending;
  exports.withTimeout = withTimeout;
  exports.failReason = failReason;
  /* OCR 的「别让用户永远等」守卫：超时 + 失败原因归因（TypeScript 源）。 */
  exports.DEFAULT_TIMEOUT_MS = 60000;
  function createPending(d) {
      const root = globalThis;
      let timer = null;
      const release = (p) => {
          if (!p)
              return;
          try {
              Promise.resolve(d.invoke(d.deleteChannel, p)).catch(() => { });
          }
          catch (e) { /* ignore */ }
      };
      const requeue = (p, token) => {
          if (!p)
              return;
          if (token && root.__ocrPendingOwner && root.__ocrPendingOwner !== token) {
              release(p);
              return;
          }
          if (!root.__ocrPendingPath) {
              root.__ocrPendingPath = p;
              return;
          }
          release(p);
      };
      const drop = (needRequeue) => {
          const it = timer;
          if (!it)
              return;
          timer = null;
          if (it.t)
              clearTimeout(it.t);
          if (needRequeue)
              requeue(it.p, it.token);
          else
              release(it.p);
      };
      const afterLoad = (p, token) => {
          if (d.isPageGone() || !d.isConnected()) {
              requeue(p, token);
              return;
          }
          release(p);
      };
      const consume = (delay) => {
          if (d.isPageGone())
              return;
          const p = root.__ocrPendingPath;
          if (!p)
              return;
          drop(false);
          root.__ocrPendingPath = null;
          const token = {};
          root.__ocrPendingOwner = token;
          const my = d.nextSeq();
          const it = {
              t: null,
              p,
              token,
              my,
              // 定时器在下面赋值
          };
          it.t = setTimeout(() => {
              if (timer === it)
                  timer = null;
              if (d.isPageGone() || !d.isConnected()) {
                  requeue(p, token);
                  return;
              }
              if (my !== d.currentSeq()) {
                  release(p);
                  return;
              }
              Promise.resolve(d.open(p)).then(() => afterLoad(p, token)).catch((e) => {
                  if (!d.isPageGone() && d.isConnected())
                      d.onError(e);
                  release(p);
              });
          }, typeof delay === 'number' ? delay : 200);
          timer = it;
      };
      return { consume, drop, release };
  }
  function withTimeout(p, ms, timeoutMsg) {
      const n = Number(ms);
      const limit = (Number.isFinite(n) && n > 0 && n <= 0x7fffffff) ? n : exports.DEFAULT_TIMEOUT_MS;
      return new Promise((resolve, reject) => {
          let settled = false;
          const timer = setTimeout(() => {
              if (settled)
                  return;
              settled = true;
              const err = Object.assign(new Error(timeoutMsg || '识别超时'), { code: 'OCR_TIMEOUT' });
              reject(err);
          }, limit);
          Promise.resolve(p).then((v) => { if (settled)
              return; settled = true; clearTimeout(timer); resolve(v); }, (e) => { if (settled)
              return; settled = true; clearTimeout(timer); reject(e); });
      });
  }
  function failReason(e) {
      if (!e)
          return '识别失败（原因未知）';
      const rec = typeof e === 'object' ? e : null;
      if (rec && rec.code === 'OCR_TIMEOUT') {
          return '识别超时，引擎没有响应。可能是语言包下载被拦截，或程序文件缺失；'
              + '请检查网络（首次识别需联网下载约 10MB 语言包），或重启应用后再试';
      }
      const msg = String((rec && rec.message) || e);
      if (/WebAssembly|wasm|Compiling or instantiating/i.test(msg)) {
          return 'OCR 引擎初始化失败：WebAssembly 被安全策略阻止。'
              + '这是程序配置问题，请更新到最新版本';
      }
      if (/lang|traineddata|download|fetch|network|Failed to fetch/i.test(msg)) {
          return '语言包下载失败。首次识别需联网下载约 10MB 语言包，'
              + '请检查网络或安全软件是否拦截；下载成功后之后可离线使用';
      }
      if (/worker/i.test(msg)) {
          return 'OCR 后台线程启动失败（' + msg + '）。可能被安全软件拦截，请重启应用';
      }
      return msg;
  }

  return exports;
});
