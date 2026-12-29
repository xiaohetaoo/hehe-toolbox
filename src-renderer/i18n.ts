/* 轻量 i18n：界面外壳与工具页正文都支持中英切换（TypeScript 源）。 */
interface DictSide { [key: string]: string | undefined }
interface I18nDict { zh: DictSide; en: DictSide; zhSplit?: boolean; zhComplete?: boolean }
(function () {
  interface I18nWindow {
    I18N_DICT?: I18nDict;
    i18n?: unknown;
    t?: unknown;
  }
  interface I18nApi {
    t: (key: string, vars?: Record<string, unknown>) => string;
    setLang: (lang: string) => string;
    ensureLang: (lang: string) => Promise<string>;
    ensureZh: () => Promise<string>;
    isReady: (lang: string) => boolean;
    detect: () => string;
    normalize: (l: string) => string | null;
    readonly lang: string;
    readonly supported: string[];
    DICT: I18nDict;
  }
  const w = Object(window) as unknown as I18nWindow;
  const gDict = (globalThis as { I18N_DICT?: I18nDict }).I18N_DICT;
  const DICT: I18nDict = gDict || w.I18N_DICT || { zh: {}, en: {} };
  const SUPPORTED = ['zh', 'en'];
  let current = 'zh';

  function detect(): string {
    try {
      const nav = (navigator.language || 'zh-CN').toLowerCase();
      return nav.startsWith('en') ? 'en' : 'zh';
    } catch (e) { return 'zh'; }
  }

  function normalize(l: string): string | null { return SUPPORTED.includes(l) ? l : null; }

  function t(key: string, vars?: Record<string, unknown>): string {
    const d: DictSide = (current === 'en' ? DICT.en : DICT.zh) || DICT.zh;
    let s = d[key];
    if (s == null) s = DICT.zh[key];
    if (s == null) s = key;
    if (vars) {
      s = s.replace(/\{(\w+)\}/g, (m: string, k: string) => (vars[k] == null ? m : String(vars[k])));
    }
    return s;
  }

  function setLang(lang: string): string {
    const n = normalize(lang) || 'zh';
    current = n;
    document.documentElement.lang = n === 'en' ? 'en' : 'zh-CN';
    document.documentElement.dataset.lang = n;
    return n;
  }

  let enLoading: Promise<string> | null = null;
  function hasEn(): boolean { return !!(DICT.en && Object.keys(DICT.en).length > 0); }
  function isReady(lang: string): boolean { const n = normalize(lang) || 'zh'; return n === 'zh' ? hasZhFull() : hasEn(); }
  function ensureLang(lang: string): Promise<string> {
    const n = normalize(lang) || 'zh';
    if (n === 'zh') return ensureZh();
    if (hasEn()) return Promise.resolve('en');
    if (enLoading) return enLoading;
    enLoading = new Promise<void>((resolve, reject) => {
      const doc = typeof document !== 'undefined' ? document : null;
      if (!doc || typeof doc.createElement !== 'function') { reject(new Error('英文词典加载失败：缺少 document')); return; }
      const s = doc.createElement('script');
      s.src = 'dist-renderer/i18n-en.js';
      s.async = false;
      s.onload = () => resolve();
      s.onerror = () => {
        try { if (s.parentNode) s.parentNode.removeChild(s); } catch (e) {}
        reject(new Error('英文词典加载失败'));
      };
      (doc.head || doc.documentElement).appendChild(s);
    }).then(() => {
      if (!DICT.en && w.I18N_DICT && w.I18N_DICT.en) DICT.en = w.I18N_DICT.en;
      if (!hasEn()) throw new Error('英文词典加载后为空');
      return 'en';
    }).catch((e) => { enLoading = null; throw e; });
    return enLoading;
  }

  let zhLoading: Promise<string> | null = null;
  function hasZhFull(): boolean { return !DICT.zhSplit || DICT.zhComplete === true; }
  function ensureZh(): Promise<string> {
    if (hasZhFull()) return Promise.resolve('zh');
    if (zhLoading) return zhLoading;
    zhLoading = new Promise<void>((resolve, reject) => {
      const doc = typeof document !== 'undefined' ? document : null;
      if (!doc || typeof doc.createElement !== 'function') { reject(new Error('中文词典加载失败：缺少 document')); return; }
      const s = doc.createElement('script');
      s.src = 'dist-renderer/i18n-zh-extra.js';
      s.async = false;
      s.onload = () => resolve();
      s.onerror = () => {
        try { if (s.parentNode) s.parentNode.removeChild(s); } catch (e) {}
        reject(new Error('中文词典加载失败'));
      };
      (doc.head || doc.documentElement).appendChild(s);
    }).then(() => {
      if (!hasZhFull()) throw new Error('中文词典分片加载后仍不完整');
      return 'zh';
    }).catch((e) => { zhLoading = null; throw e; });
    return zhLoading;
  }

  const api: I18nApi = {
    t, setLang, ensureLang, ensureZh, isReady, detect, normalize,
    get lang() { return current; },
    get supported() { return SUPPORTED.slice(); },
    DICT
  };
  w.i18n = api;
  w.t = t;
})();
