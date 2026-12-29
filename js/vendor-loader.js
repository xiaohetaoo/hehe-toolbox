'use strict';
/* 可选第三方库的按需加载器（TypeScript 源）。 */
(function () {
    const SOURCES = {
        opencc: 'node_modules/opencc-js/dist/umd/full.js',
        jsqr: 'node_modules/jsqr/dist/jsQR.js',
        tesseract: 'node_modules/tesseract.js/dist/tesseract.min.js',
        'pdf-lib': 'node_modules/pdf-lib/dist/pdf-lib.min.js',
        pdfjs: 'node_modules/pdfjs-dist/build/pdf.min.js',
    };
    const GLOBALS = {
        opencc: 'OpenCC', jsqr: 'jsQR', tesseract: 'Tesseract', 'pdf-lib': 'PDFLib', pdfjs: 'pdfjsLib',
    };
    const loading = new Map();
    const w = Object(window);
    function globalFor(name) {
        const key = GLOBALS[name];
        return key ? w[key] : null;
    }
    function ensure(name) {
        const key = String(name || '').toLowerCase();
        const src = SOURCES[key];
        if (!src)
            return Promise.reject(new Error('未知的第三方库：' + name));
        const cached = globalFor(key);
        if (cached)
            return Promise.resolve(cached);
        const pending = loading.get(key);
        if (pending)
            return pending;
        const p = new Promise((resolve, reject) => {
            const el = document.createElement('script');
            el.src = src;
            el.async = true;
            el.onload = () => {
                const g = globalFor(key);
                if (g)
                    resolve(g);
                else
                    reject(new Error('脚本已加载但没有挂上全局变量：' + GLOBALS[key]));
            };
            el.onerror = () => reject(new Error('第三方库加载失败：' + src));
            document.head.appendChild(el);
        }).finally(() => {
            if (!globalFor(key))
                loading.delete(key);
        });
        loading.set(key, p);
        return p;
    }
    function prefetch() {
        const run = () => { ensure('opencc').catch(() => { }); ensure('jsqr').catch(() => { }); };
        if (typeof w.requestIdleCallback === 'function')
            w.requestIdleCallback(run, { timeout: 4000 });
        else
            setTimeout(run, 2000);
    }
    if (document.readyState === 'complete')
        prefetch();
    else
        w.addEventListener('load', prefetch, { once: true });
    w.Vendor = { ensure, prefetch, sources: Object.assign({}, SOURCES) };
})();
