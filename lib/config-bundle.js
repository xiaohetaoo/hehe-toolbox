'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["ConfigBundle"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.KEYS = exports.KDF_ITERATIONS = exports.MAX_BYTES = exports.VERSION = exports.ENCRYPTED_FORMAT = exports.FORMAT = void 0;
  exports.isPlainObject = isPlainObject;
  exports.sanitizeSettings = sanitizeSettings;
  exports.mergeSettings = mergeSettings;
  exports.build = build;
  exports.validate = validate;
  exports.customOpenApps = customOpenApps;
  exports.preview = preview;
  exports.encrypt = encrypt;
  exports.decrypt = decrypt;
  exports.open = open;
  exports.FORMAT = 'hehe-config';
  exports.ENCRYPTED_FORMAT = 'hehe-config-encrypted';
  exports.VERSION = 1;
  exports.MAX_BYTES = 8 * 1024 * 1024;
  exports.KDF_ITERATIONS = 210000;
  const WINDOW_KEY = String('window');
  const HostGlobal = globalThis;
  let SuperDropPrefs = null;
  try {
      const win = HostGlobal[WINDOW_KEY];
      if (win && win.SuperDropPrefs && win.SuperDropPrefs.normalize) {
          SuperDropPrefs = win.SuperDropPrefs;
      }
      else if (typeof require === 'function') {
          SuperDropPrefs = require('./super-drop-prefs');
      }
  }
  catch (e) {
      SuperDropPrefs = null;
  }
  function normalizeSuperDropApps(raw) {
      if (!SuperDropPrefs || typeof SuperDropPrefs.normalize !== 'function')
          return {};
      try {
          const out = SuperDropPrefs.normalize(raw);
          return isPlainObject(out) ? out : {};
      }
      catch (e) {
          return {};
      }
  }
  const DERIVED_TYPE = (function () {
      try {
          if (typeof require === 'function') {
              const mod = require('./store-defaults');
              return typeof mod.typeOfKey === 'function' ? mod.typeOfKey : null;
          }
      }
      catch (e) {
          return null;
      }
      return null;
  })();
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
  const FALLBACK_TYPES = {
      settings: 'object', favorites: 'array', recents: 'array', quicklaunch: 'array',
      commands: 'array', notes: 'array', autostartBackup: 'array', clipHistory: 'array',
  };
  exports.KEYS = KEY_LABELS.map((d) => ({
      key: d.key,
      label: d.label,
      type: DERIVED_TYPE ? DERIVED_TYPE(d.key) : FALLBACK_TYPES[d.key],
      optional: d.optional === true,
  }));
  const ALLOWED = new Set(exports.KEYS.map((k) => k.key));
  const BLOCKED_SETTINGS = new Set(['dangerousCaps', 'ffmpegPath', 'ffprobePath']);
  const NESTED_SETTINGS = new Set(['prefs', 'hotkeys', 'superDropApps']);
  const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  function isPlainObject(v) {
      return !!v && typeof v === 'object' && !Array.isArray(v);
  }
  function copySafe(src) {
      const out = {};
      if (!isPlainObject(src))
          return out;
      for (const k of Object.keys(src)) {
          if (UNSAFE_KEYS.has(k))
              continue;
          out[k] = src[k];
      }
      return out;
  }
  function sanitizeSettings(settings) {
      if (!isPlainObject(settings))
          return null;
      const out = {};
      for (const k of Object.keys(settings)) {
          if (BLOCKED_SETTINGS.has(k) || UNSAFE_KEYS.has(k))
              continue;
          if (k === 'superDropApps') {
              out[k] = normalizeSuperDropApps(settings[k]);
              continue;
          }
          out[k] = settings[k];
      }
      return out;
  }
  function mergeSettings(current, incoming) {
      const base = isPlainObject(current) ? current : {};
      const add = isPlainObject(incoming) ? incoming : {};
      const out = copySafe(base);
      for (const k of Object.keys(add)) {
          if (BLOCKED_SETTINGS.has(k) || UNSAFE_KEYS.has(k))
              continue;
          if (k === 'superDropApps') {
              out[k] = Object.assign({}, normalizeSuperDropApps(base[k]), normalizeSuperDropApps(add[k]));
              continue;
          }
          if (NESTED_SETTINGS.has(k)) {
              if (isPlainObject(add[k]))
                  out[k] = Object.assign(copySafe(base[k]), copySafe(add[k]));
              continue;
          }
          out[k] = add[k];
      }
      return out;
  }
  function typeOk(type, v) {
      if (type === 'array')
          return Array.isArray(v);
      if (type === 'object')
          return isPlainObject(v);
      return false;
  }
  function build(store, opts) {
      const o = opts || {};
      const source = isPlainObject(store) ? store : {};
      const data = {};
      for (const def of exports.KEYS) {
          if (def.optional && !o.includeClipboard)
              continue;
          let v = source[def.key];
          if (def.key === 'settings')
              v = sanitizeSettings(v);
          if (v === undefined || v === null)
              continue;
          if (!typeOk(def.type, v))
              continue;
          data[def.key] = v;
      }
      return {
          format: exports.FORMAT,
          version: exports.VERSION,
          exportedAt: new Date().toISOString(),
          appVersion: o.appVersion || '',
          data,
      };
  }
  function validateField(k, value) {
      const def = exports.KEYS.find((x) => x.key === k);
      if (!def)
          return { skip: true };
      let v = value;
      if (k === 'settings') {
          v = sanitizeSettings(v);
          if (!v)
              return { bad: true };
      }
      if (!typeOk(def.type, v))
          return { bad: true };
      return { value: v };
  }
  function validate(raw) {
      if (!isPlainObject(raw))
          return { ok: false, error: 'NOT_OBJECT' };
      if (raw.format !== exports.FORMAT)
          return { ok: false, error: 'BAD_FORMAT' };
      if (typeof raw.version !== 'number' || !Number.isFinite(raw.version) || raw.version < 1) {
          return { ok: false, error: 'BAD_VERSION' };
      }
      if (raw.version > exports.VERSION)
          return { ok: false, error: 'FUTURE_VERSION' };
      if (!isPlainObject(raw.data))
          return { ok: false, error: 'NO_DATA' };
      const rawData = raw.data;
      const data = {};
      const unknown = [];
      for (const k of Object.keys(rawData)) {
          if (!ALLOWED.has(k)) {
              unknown.push(k);
              continue;
          }
          const res = validateField(k, rawData[k]);
          if (res.skip)
              continue;
          if (res.bad)
              return { ok: false, error: 'BAD_FIELD' };
          data[k] = res.value;
      }
      return {
          ok: true,
          bundle: {
              format: exports.FORMAT,
              version: raw.version,
              exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : '',
              appVersion: typeof raw.appVersion === 'string' ? raw.appVersion : '',
              data,
              unknown,
          },
      };
  }
  function customOpenApps(settings) {
      const source = isPlainObject(settings) ? settings : {};
      const apps = normalizeSuperDropApps(source.superDropApps);
      const customApps = [];
      for (const kindId of Object.keys(apps)) {
          const val = apps[kindId];
          if (!val || typeof val !== 'object' || Array.isArray(val))
              continue;
          const rec = val;
          if (rec.type !== 'custom')
              continue;
          customApps.push({ kindId, name: String(rec.name || ''), path: String(rec.path || '') });
      }
      return customApps;
  }
  function previewItem(def, v) {
      const count = Array.isArray(v) ? v.length : Object.keys(isPlainObject(v) ? v : {}).length;
      const item = { key: def.key, label: def.label, count };
      if (def.key !== 'settings' || !isPlainObject(v))
          return item;
      const customApps = customOpenApps(v);
      if (customApps.length)
          item.customApps = customApps;
      return item;
  }
  function preview(bundle) {
      if (!isPlainObject(bundle) || !isPlainObject(bundle.data))
          return [];
      const data = bundle.data;
      const out = [];
      for (const def of exports.KEYS) {
          if (!Object.prototype.hasOwnProperty.call(data, def.key))
              continue;
          out.push(previewItem(def, data[def.key]));
      }
      return out;
  }
  function bytesOf(obj) {
      try {
          return new TextEncoder().encode(JSON.stringify(obj)).length;
      }
      catch (e) {
          return Infinity;
      }
  }
  function b64encode(bytes) {
      if (typeof Buffer !== 'undefined')
          return Buffer.from(bytes).toString('base64');
      let s = '';
      for (let i = 0; i < bytes.length; i++)
          s += String.fromCharCode(bytes[i]);
      return globalThis.btoa(s);
  }
  function b64decode(s) {
      if (typeof Buffer !== 'undefined') {
          return new Uint8Array(Buffer.from(String(s), 'base64'));
      }
      const bin = globalThis.atob(String(s));
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++)
          out[i] = bin.charCodeAt(i);
      return out;
  }
  function webCrypto() {
      if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle)
          return globalThis.crypto;
      return null;
  }
  async function deriveKey(cryptoObj, passphrase, salt, iterations) {
      const enc = new TextEncoder();
      const base = await cryptoObj.subtle.importKey('raw', enc.encode(String(passphrase)), 'PBKDF2', false, ['deriveKey']);
      return cryptoObj.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function encrypt(bundle, passphrase) {
      if (!isPlainObject(bundle) || bundle.format !== exports.FORMAT)
          throw new Error('BAD_BUNDLE');
      if (!passphrase || String(passphrase).length < 6)
          throw new Error('WEAK_PASSPHRASE');
      const c = webCrypto();
      if (!c)
          throw new Error('NO_WEBCRYPTO');
      const salt = c.getRandomValues(new Uint8Array(16));
      const iv = c.getRandomValues(new Uint8Array(12));
      const key = await deriveKey(c, passphrase, salt, exports.KDF_ITERATIONS);
      const plain = new TextEncoder().encode(JSON.stringify(bundle));
      const cipher = await c.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
      return {
          format: exports.ENCRYPTED_FORMAT,
          version: exports.VERSION,
          kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: exports.KDF_ITERATIONS, salt: b64encode(salt) },
          cipher: { name: 'AES-GCM', iv: b64encode(iv) },
          ciphertext: b64encode(new Uint8Array(cipher)),
      };
  }
  async function decrypt(envelope, passphrase) {
      if (!isPlainObject(envelope) || envelope.format !== exports.ENCRYPTED_FORMAT)
          return { ok: false, error: 'BAD_FORMAT' };
      const kdf = isPlainObject(envelope.kdf) ? envelope.kdf : null;
      const cipher = isPlainObject(envelope.cipher) ? envelope.cipher : null;
      if (!kdf || !cipher || typeof envelope.ciphertext !== 'string')
          return { ok: false, error: 'BAD_FORMAT' };
      const iterations = Number(kdf.iterations);
      if (!Number.isFinite(iterations) || iterations < 10000 || iterations > 2000000)
          return { ok: false, error: 'BAD_KDF' };
      if (!passphrase)
          return { ok: false, error: 'NEED_PASSPHRASE' };
      const c = webCrypto();
      if (!c)
          return { ok: false, error: 'NO_WEBCRYPTO' };
      try {
          const salt = b64decode(kdf.salt);
          const iv = b64decode(cipher.iv);
          const key = await deriveKey(c, passphrase, salt, iterations);
          const plain = await c.subtle.decrypt({ name: 'AES-GCM', iv }, key, b64decode(envelope.ciphertext));
          const parsed = JSON.parse(new TextDecoder().decode(plain));
          return validate(parsed);
      }
      catch (e) {
          return { ok: false, error: 'BAD_PASSPHRASE_OR_DATA' };
      }
  }
  async function open(raw, passphrase) {
      if (!isPlainObject(raw))
          return { ok: false, error: 'NOT_OBJECT' };
      if (bytesOf(raw) > exports.MAX_BYTES)
          return { ok: false, error: 'TOO_LARGE' };
      if (raw.format === exports.ENCRYPTED_FORMAT)
          return decrypt(raw, passphrase);
      if (raw.format === exports.FORMAT)
          return validate(raw);
      return { ok: false, error: 'BAD_FORMAT' };
  }

  return exports;
});
