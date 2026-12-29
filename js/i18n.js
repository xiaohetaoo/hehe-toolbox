(function () {
    const w = Object(window);
    const gDict = globalThis.I18N_DICT;
    const DICT = gDict || w.I18N_DICT || { zh: {}, en: {} };
    const SUPPORTED = ['zh', 'en'];
    let current = 'zh';
    function detect() {
        try {
            const nav = (navigator.language || 'zh-CN').toLowerCase();
            return nav.startsWith('en') ? 'en' : 'zh';
        }
        catch (e) {
            return 'zh';
        }
    }
    function normalize(l) { return SUPPORTED.includes(l) ? l : null; }
    function t(key, vars) {
        const d = (current === 'en' ? DICT.en : DICT.zh) || DICT.zh;
        let s = d[key];
        if (s == null)
            s = DICT.zh[key];
        if (s == null)
            s = key;
        if (vars) {
            s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? m : String(vars[k])));
        }
        return s;
    }
    function setLang(lang) {
        const n = normalize(lang) || 'zh';
        current = n;
        document.documentElement.lang = n === 'en' ? 'en' : 'zh-CN';
        document.documentElement.dataset.lang = n;
        return n;
    }
    let enLoading = null;
    function hasEn() { return !!(DICT.en && Object.keys(DICT.en).length > 0); }
    function isReady(lang) { const n = normalize(lang) || 'zh'; return n === 'zh' ? hasZhFull() : hasEn(); }
    function ensureLang(lang) {
        const n = normalize(lang) || 'zh';
        if (n === 'zh')
            return ensureZh();
        if (hasEn())
            return Promise.resolve('en');
        if (enLoading)
            return enLoading;
        enLoading = new Promise((resolve, reject) => {
            const doc = typeof document !== 'undefined' ? document : null;
            if (!doc || typeof doc.createElement !== 'function') {
                reject(new Error('英文词典加载失败：缺少 document'));
                return;
            }
            const s = doc.createElement('script');
            s.src = 'dist-renderer/i18n-en.js';
            s.async = false;
            s.onload = () => resolve();
            s.onerror = () => {
                try {
                    if (s.parentNode)
                        s.parentNode.removeChild(s);
                }
                catch (e) { }
                reject(new Error('英文词典加载失败'));
            };
            (doc.head || doc.documentElement).appendChild(s);
        }).then(() => {
            if (!DICT.en && w.I18N_DICT && w.I18N_DICT.en)
                DICT.en = w.I18N_DICT.en;
            if (!hasEn())
                throw new Error('英文词典加载后为空');
            return 'en';
        }).catch((e) => { enLoading = null; throw e; });
        return enLoading;
    }
    let zhLoading = null;
    function hasZhFull() { return !DICT.zhSplit || DICT.zhComplete === true; }
    function ensureZh() {
        if (hasZhFull())
            return Promise.resolve('zh');
        if (zhLoading)
            return zhLoading;
        zhLoading = new Promise((resolve, reject) => {
            const doc = typeof document !== 'undefined' ? document : null;
            if (!doc || typeof doc.createElement !== 'function') {
                reject(new Error('中文词典加载失败：缺少 document'));
                return;
            }
            const s = doc.createElement('script');
            s.src = 'dist-renderer/i18n-zh-extra.js';
            s.async = false;
            s.onload = () => resolve();
            s.onerror = () => {
                try {
                    if (s.parentNode)
                        s.parentNode.removeChild(s);
                }
                catch (e) { }
                reject(new Error('中文词典加载失败'));
            };
            (doc.head || doc.documentElement).appendChild(s);
        }).then(() => {
            if (!hasZhFull())
                throw new Error('中文词典分片加载后仍不完整');
            return 'zh';
        }).catch((e) => { zhLoading = null; throw e; });
        return zhLoading;
    }
    const api = {
        t, setLang, ensureLang, ensureZh, isReady, detect, normalize,
        get lang() { return current; },
        get supported() { return SUPPORTED.slice(); },
        DICT
    };
    w.i18n = api;
    w.t = t;
})();
