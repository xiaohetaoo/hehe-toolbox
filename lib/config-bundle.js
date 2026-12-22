'use strict';
/* 配置迁移包：结构校验、字段挑选、加密/解密。
 *
 * ============ 为什么是纯逻辑 ============
 * 迁移的每个判断（哪些键可以带走、什么算合法包、口令错了怎么报）
 * 都必须能脱离 Electron 单测。渲染层只负责选文件、输口令、逐键写回；
 * 这里不碰 fs、不碰 dialog、不碰 store。
 *
 * ============ 安全边界 ============
 * · 默认不带剪贴板历史（可能含密码、令牌）；只有调用方显式 includeClipboard。
 * · 永远不带高危能力开关、FFmpeg 自定义路径、环境变量备份：
 *   这些是本机信任状态，换一台机器不能自动继承。
 * · 加密用 PBKDF2-SHA256 + AES-GCM；口令不落盘、不进日志。
 * · 解密失败不区分"口令错"与"文件损坏"的细节（避免 oracle），
 *   统一报 BAD_PASSPHRASE_OR_DATA。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ConfigBundle = api;
})(/** @type {any} */ (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  const FORMAT = 'hehe-config';
  const ENCRYPTED_FORMAT = 'hehe-config-encrypted';
  const VERSION = 1;
  const MAX_BYTES = 8 * 1024 * 1024;
  const KDF_ITERATIONS = 210000;
  /* superDropApps 的导入必须走同一份白名单归一化：只保留合法 kindId +
   * 合法 appId/自定义绝对 exe 路径，丢弃手改包里的非法键与路径。
   * 浏览器里 index.html 先加载 super-drop-prefs.js；Node 测试走 require。 */
  const HostGlobal = /** @type {any} */ (typeof globalThis !== 'undefined' ? globalThis : {});
  const SuperDropPrefs = (HostGlobal.window && HostGlobal.window.SuperDropPrefs && HostGlobal.window.SuperDropPrefs.normalize)
    ? HostGlobal.window.SuperDropPrefs
    : (typeof require === 'function' ? require('./super-drop-prefs') : null);
  function normalizeSuperDropApps(raw) {
    if (!SuperDropPrefs) return {};
    try { return SuperDropPrefs.normalize(raw); } catch (e) { return {}; }
  }

  /* 可迁移的顶层 store 键。顺序就是界面上的展示顺序。
   *
   * 【type 从 lib/store-defaults 推导，不再手写】R246 曾把 autostartBackup
   * 写成 type:'object'，而真实 store 里它是 []（见 store-defaults.js）——
   * build() 遇类型不符直接跳过 → 导出永远没有它；validate() 判 BAD_FIELD →
   * 手工包整包被拒。现在 type 由 typeOfKey 从唯一一份默认形状推导：
   * 默认形状是数组就是 'array'，是对象就是 'object'，两者永不漂移。
   * （本模块是 UMD：浏览器里 require 不可用，此时退回下方字面量表 ——
   * 渲染层只做读文件/调 build，validate 的 type 判断仍在 lib 里，
   * 浏览器侧与 Node 侧必须一致，所以字面量表与推导结果有测试对齐。） */
  const DERIVED_TYPE = (function () {
    try {
      if (typeof require === 'function') return require('./store-defaults').typeOfKey;
    } catch (e) { /* 浏览器环境 */ }
    return null;
  })();
  /** @type {Array<{key:string,label:string,optional?:boolean}>} */
  const KEY_LABELS = [
    { key: 'settings', label: '设置' },
    { key: 'favorites', label: '收藏' },
    { key: 'recents', label: '最近使用' },
    { key: 'quicklaunch', label: '快捷启动' },
    { key: 'commands', label: '自定义命令' },
    { key: 'notes', label: '便签' },
    { key: 'autostartBackup', label: '开机自启备份' },
    { key: 'clipHistory', label: '剪贴板历史', optional: true },
  ];
  /** @type {Record<string,string>} */
  const FALLBACK_TYPES = {
    settings: 'object', favorites: 'array', recents: 'array', quicklaunch: 'array',
    commands: 'array', notes: 'array', autostartBackup: 'array', clipHistory: 'array',
  };
  const KEYS = KEY_LABELS.map((d) => ({
    key: d.key,
    label: d.label,
    type: DERIVED_TYPE ? DERIVED_TYPE(d.key) : FALLBACK_TYPES[d.key],
    optional: d.optional === true,
  }));
  const ALLOWED = new Set(KEYS.map((k) => k.key));

  /* settings 里不能跟着走的键：本机信任状态/机器相关路径。 */
  const BLOCKED_SETTINGS = new Set(['dangerousCaps', 'ffmpegPath', 'ffprobePath']);
  /* 按子键逐项合并的嵌套映射：prefs 是偏好键值袋、hotkeys 是自定义快捷键、
   * superDropApps 是「扩展名 → 打开方式」映射。整块替换会把本机独有的条目
   * 一起抹掉（例如没导出过的偏好 / 只在另一台机器设过的快捷键）。 */
  const NESTED_SETTINGS = new Set(['prefs', 'hotkeys', 'superDropApps']);
  /* 手改 JSON 里可能出现这些键：赋到普通对象上会改原型而不是建属性。 */
  const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

  function isPlainObject(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  }

  function copySafe(src) {
    const out = {};
    if (!isPlainObject(src)) return out;
    for (const k of Object.keys(src)) {
      if (UNSAFE_KEYS.has(k)) continue;
      out[k] = src[k];
    }
    return out;
  }

  function sanitizeSettings(settings) {
    if (!isPlainObject(settings)) return null;
    const out = {};
    for (const k of Object.keys(settings)) {
      if (BLOCKED_SETTINGS.has(k) || UNSAFE_KEYS.has(k)) continue;
      if (k === 'superDropApps') {
        /* 导入/导出两侧都归一化，非法条目直接丢弃，不进入 store。 */
        out[k] = normalizeSuperDropApps(settings[k]);
        continue;
      }
      out[k] = settings[k];
    }
    return out;
  }

  /* 导入 settings 时不能整块替换：包里的 settings 是导出那一刻的全集，
   * 但本机可能有包里没有的新键，以及 dangerousCaps / ffmpegPath 这类
   * 明确不允许迁移的本机信任状态。整块替换会把它们一起抹掉。
   * 这里只覆盖包里带了的键，且仍然拒绝被手改包塞进来的禁止字段。 */
  function mergeSettings(current, incoming) {
    const base = isPlainObject(current) ? current : {};
    const add = isPlainObject(incoming) ? incoming : {};
    const out = copySafe(base);
    for (const k of Object.keys(add)) {
      if (BLOCKED_SETTINGS.has(k) || UNSAFE_KEYS.has(k)) continue;
      if (k === 'superDropApps') {
        /* 本机合法条目 + 导入包里经白名单归一化的条目；手改包塞进来的
         * 非法键（如 '.zip'）或非绝对路径会被 normalize 直接丢掉。 */
        out[k] = Object.assign({}, normalizeSuperDropApps(base && base[k]), normalizeSuperDropApps(add[k]));
        continue;
      }
      if (NESTED_SETTINGS.has(k)) {
        /* 包里带的嵌套映射按键合并：包里的键覆盖本机同名键，本机独有的键保留。
         * 包里该键不是对象时忽略它，保留本机原值。 */
        if (isPlainObject(add[k])) out[k] = Object.assign(copySafe(base[k]), copySafe(add[k]));
        continue;
      }
      out[k] = add[k];
    }
    return out;
  }

  function typeOk(type, v) {
    if (type === 'array') return Array.isArray(v);
    if (type === 'object') return isPlainObject(v);
    return false;
  }

  /**
   * 从当前 store 快照构造可导出的 bundle。
   * @param {object} store 形如 {settings, favorites, ...}
   * @param {{includeClipboard?: boolean, appVersion?: string}} [opts]
   */
  function build(store, opts) {
    const o = opts || {};
    const data = {};
    for (const def of KEYS) {
      if (def.optional && !o.includeClipboard) continue;
      let v = store ? store[def.key] : undefined;
      if (def.key === 'settings') v = sanitizeSettings(v);
      if (v === undefined || v === null) continue;
      if (!typeOk(def.type, v)) continue;
      data[def.key] = v;
    }
    return {
      format: FORMAT,
      version: VERSION,
      exportedAt: new Date().toISOString(),
      appVersion: o.appVersion || '',
      data,
    };
  }

  /** 校验一个明文 bundle，返回 {ok, error?, bundle?}。 */
  function validate(raw) {
    if (!isPlainObject(raw)) return { ok: false, error: 'NOT_OBJECT' };
    if (raw.format !== FORMAT) return { ok: false, error: 'BAD_FORMAT' };
    if (!Number.isFinite(raw.version) || raw.version < 1) return { ok: false, error: 'BAD_VERSION' };
    if (raw.version > VERSION) return { ok: false, error: 'FUTURE_VERSION' };
    if (!isPlainObject(raw.data)) return { ok: false, error: 'NO_DATA' };
    const data = {};
    const unknown = [];
    for (const k of Object.keys(raw.data)) {
      if (!ALLOWED.has(k)) { unknown.push(k); continue; }
      const def = KEYS.find((x) => x.key === k);
      let v = raw.data[k];
      if (k === 'settings') {
        v = sanitizeSettings(v);
        if (!v) return { ok: false, error: 'BAD_FIELD' };
      }
      if (!typeOk(def.type, v)) return { ok: false, error: 'BAD_FIELD' };
      data[k] = v;
    }
    return {
      ok: true,
      bundle: {
        format: FORMAT,
        version: raw.version,
        exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : '',
        appVersion: typeof raw.appVersion === 'string' ? raw.appVersion : '',
        data,
        unknown,
      },
    };
  }

  /** 导入预览：按界面顺序列出会写入的键与条目数。 */
  function customOpenApps(settings) {
    const apps = normalizeSuperDropApps(settings.superDropApps);
    const customApps = [];
    for (const kindId of Object.keys(apps)) {
      const val = apps[kindId];
      if (!val || typeof val !== 'object' || val.type !== 'custom') continue;
      customApps.push({ kindId, name: String(val.name || ''), path: String(val.path || '') });
    }
    return customApps;
  }

  function previewItem(def, v) {
    const count = Array.isArray(v) ? v.length : Object.keys(v || {}).length;
    const item = { key: def.key, label: def.label, count };
    if (def.key !== 'settings' || !isPlainObject(v)) return item;
    /* 导入预览必须逐条展示自定义打开程序路径：superDropApps 可以指定任意
     * 已存在 exe，用户确认前需要看见具体会启动哪个程序，而不是只看到
     * 「设置 8 项」。 */
    const customApps = customOpenApps(v);
    if (customApps.length) item.customApps = customApps;
    return item;
  }

  /** 导入预览：按界面顺序列出会写入的键与条目数。 */
  function preview(bundle) {
    if (!bundle || !isPlainObject(bundle.data)) return [];
    const out = [];
    for (const def of KEYS) {
      if (!Object.prototype.hasOwnProperty.call(bundle.data, def.key)) continue;
      out.push(previewItem(def, bundle.data[def.key]));
    }
    return out;
  }

  function bytesOf(obj) {
    try { return new TextEncoder().encode(JSON.stringify(obj)).length; } catch (e) { return Infinity; }
  }

  function b64encode(bytes) {
    if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return globalThis.btoa(s);
  }
  function b64decode(s) {
    if (typeof Buffer !== 'undefined') {
      const B = /** @type {any} */ (Buffer);
      return new Uint8Array(B.from(String(s), 'base64'));
    }
    const bin = globalThis.atob(String(s));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function webCrypto() {
    if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) return globalThis.crypto;
    if (typeof require === 'function') {
      try { return require('crypto').webcrypto; } catch (e) { return null; }
    }
    return null;
  }

  async function deriveKey(cryptoObj, passphrase, salt, iterations) {
    const enc = new TextEncoder();
    const base = await cryptoObj.subtle.importKey('raw', enc.encode(String(passphrase)), 'PBKDF2', false, ['deriveKey']);
    return cryptoObj.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  /** 加密一个已构造的 bundle。返回可直接 JSON.stringify 的信封。 */
  async function encrypt(bundle, passphrase) {
    if (!isPlainObject(bundle) || bundle.format !== FORMAT) throw new Error('BAD_BUNDLE');
    if (!passphrase || String(passphrase).length < 6) throw new Error('WEAK_PASSPHRASE');
    const c = /** @type {any} */ (webCrypto());
    if (!c) throw new Error('NO_WEBCRYPTO');
    const salt = c.getRandomValues(new Uint8Array(16));
    const iv = c.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(c, passphrase, salt, KDF_ITERATIONS);
    const plain = new TextEncoder().encode(JSON.stringify(bundle));
    const cipher = await c.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
    return {
      format: ENCRYPTED_FORMAT,
      version: VERSION,
      kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: KDF_ITERATIONS, salt: b64encode(salt) },
      cipher: { name: 'AES-GCM', iv: b64encode(iv) },
      ciphertext: b64encode(new Uint8Array(cipher)),
    };
  }

  /** 解密信封；失败统一返回 {ok:false,error}，不抛口令相关细节。 */
  async function decrypt(envelope, passphrase) {
    if (!isPlainObject(envelope) || envelope.format !== ENCRYPTED_FORMAT) return { ok: false, error: 'BAD_FORMAT' };
    if (!envelope.kdf || !envelope.cipher || typeof envelope.ciphertext !== 'string') return { ok: false, error: 'BAD_FORMAT' };
    const iterations = Number(envelope.kdf.iterations);
    if (!Number.isFinite(iterations) || iterations < 10000 || iterations > 2000000) return { ok: false, error: 'BAD_KDF' };
    if (!passphrase) return { ok: false, error: 'NEED_PASSPHRASE' };
    const c = webCrypto();
    if (!c) return { ok: false, error: 'NO_WEBCRYPTO' };
    try {
      const salt = b64decode(envelope.kdf.salt);
      const iv = b64decode(envelope.cipher.iv);
      const key = await deriveKey(c, passphrase, salt, iterations);
      const plain = await c.subtle.decrypt({ name: 'AES-GCM', iv }, key, b64decode(envelope.ciphertext));
      const parsed = JSON.parse(new TextDecoder().decode(plain));
      return validate(parsed);
    } catch (e) {
      return { ok: false, error: 'BAD_PASSPHRASE_OR_DATA' };
    }
  }

  /** 读入一个 JSON 对象：明文包直接校验，加密信封交给 decrypt。 */
  async function open(raw, passphrase) {
    if (!isPlainObject(raw)) return { ok: false, error: 'NOT_OBJECT' };
    if (bytesOf(raw) > MAX_BYTES) return { ok: false, error: 'TOO_LARGE' };
    if (raw.format === ENCRYPTED_FORMAT) return decrypt(raw, passphrase);
    if (raw.format === FORMAT) return validate(raw);
    return { ok: false, error: 'BAD_FORMAT' };
  }

  return {
    FORMAT, ENCRYPTED_FORMAT, VERSION, KEYS, MAX_BYTES, KDF_ITERATIONS,
    build, validate, preview, encrypt, decrypt, open, sanitizeSettings, mergeSettings,
  };
});
