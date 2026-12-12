'use strict';
/* 可选第三方库的按需加载器。
 *
 * ============ 为什么需要 ============
 * index.html 之前一次性加载 opencc（约 1.2 MB）、jsQR（约 0.25 MB）、
 * tesseract、pdf-lib（约 0.5 MB）和 pdf.js（约 0.3 MB）。首页和大多数
 * 工具根本用不到它们，却要在冷启动时解析/编译；这不是“功能坏了”，
 * 而是启动路径被可选能力拖住。
 *
 * 现在：
 *   · 这些库从 index.html 的同步脚本列表移除；
 *   · 需要它们的工具在真正执行前 `await Vendor.ensure(name)`；
 *   · 浏览器空闲时只预取 opencc / jsQR（体积最大、纯脚本），tesseract
 *     与 PDF 库不预取——它们只在打开对应工具/拖入 PDF 时才值得付代价。
 *
 * 加载失败会 reject，调用点必须给用户一条可读提示，不能静默当成“没识别到”。
 * 本文件必须在所有工具脚本之前加载（挂 window.Vendor）。
 */
(function () {
  const SOURCES = {
    opencc: 'node_modules/opencc-js/dist/umd/full.js',
    jsqr: 'node_modules/jsqr/dist/jsQR.js',
    tesseract: 'node_modules/tesseract.js/dist/tesseract.min.js',
    'pdf-lib': 'node_modules/pdf-lib/dist/pdf-lib.min.js',
    pdfjs: 'node_modules/pdfjs-dist/build/pdf.min.js',
  };
  const GLOBALS = {
    opencc: 'OpenCC',
    jsqr: 'jsQR',
    tesseract: 'Tesseract',
    'pdf-lib': 'PDFLib',
    pdfjs: 'pdfjsLib',
  };
  const loading = new Map();

  function globalFor(name) {
    const key = GLOBALS[name];
    return key ? window[key] : null;
  }

  function ensure(name) {
    const key = String(name || '').toLowerCase();
    if (!SOURCES[key]) return Promise.reject(new Error('未知的第三方库：' + name));
    if (globalFor(key)) return Promise.resolve(globalFor(key));
    if (loading.has(key)) return loading.get(key);

    const p = new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = SOURCES[key];
      el.async = true;
      el.onload = () => {
        const g = globalFor(key);
        if (g) resolve(g);
        else reject(new Error('脚本已加载但没有挂上全局变量：' + GLOBALS[key]));
      };
      el.onerror = () => reject(new Error('第三方库加载失败：' + SOURCES[key]));
      document.head.appendChild(el);
    }).finally(() => {
      /* 失败不缓存：下次点重试时还应重新发请求；成功时全局已存在，
       * 下一轮 ensure 会走最上面的快路径。 */
      if (!globalFor(key)) loading.delete(key);
    });
    loading.set(key, p);
    return p;
  }

  /* 空闲预取：只做“打开工具时不用等”的优化，不阻塞首屏。
   * 用 requestIdleCallback 而不是 DOMContentLoaded 立即执行，否则和同步加载
   * 没有区别，仍会抢首屏的解析时间。 */
  function prefetch() {
    const run = () => { ensure('opencc').catch(() => {}); ensure('jsqr').catch(() => {}); };
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(run, { timeout: 4000 });
    } else {
      setTimeout(run, 2000);
    }
  }
  if (document.readyState === 'complete') prefetch();
  else window.addEventListener('load', prefetch, { once: true });

  /** @type {any} */
  const g = window;
  g.Vendor = { ensure, prefetch, sources: Object.assign({}, SOURCES) };
})();
