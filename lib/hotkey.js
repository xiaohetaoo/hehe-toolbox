'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["Hotkey"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  /* 快捷键的解析、格式化与匹配（纯逻辑，不碰 DOM、不读 store）。 */
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.RESERVED = exports.MOD_ORDER = void 0;
  exports.normalizeString = normalizeString;
  exports.normalize = normalize;
  exports.matches = matches;
  exports.display = display;
  exports.isReserved = isReserved;
  exports.validate = validate;
  /* 修饰键固定顺序：Ctrl → Alt → Shift → Meta */
  exports.MOD_ORDER = ['Ctrl', 'Alt', 'Shift', 'Meta'];
  const NAMED_KEYS = [
      'Space', 'Enter', 'Escape', 'Tab', 'Backspace', 'Delete',
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
      'Home', 'End', 'PageUp', 'PageDown',
      'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
      'Comma', 'Period', 'Slash', 'Semicolon', 'Quote',
      'BracketLeft', 'BracketRight', 'Backslash', 'Minus', 'Equal', 'Backquote',
  ];
  exports.RESERVED = [
      'Ctrl+Alt+Delete',
      'Alt+Tab', 'Alt+F4',
      'Ctrl+Escape', 'Alt+Escape',
      'Ctrl+Shift+Escape',
      'Meta+L', 'Meta+D', 'Meta+E', 'Meta+R',
  ];
  function order(mods) {
      return exports.MOD_ORDER.filter((m) => mods.indexOf(m) >= 0);
  }
  function keyFromEvent(ev) {
      const code = String(ev.code || '');
      if (/^Key[A-Z]$/.test(code))
          return code.slice(3);
      if (/^Digit[0-9]$/.test(code))
          return code.slice(5);
      if (code && NAMED_KEYS.indexOf(code) >= 0)
          return code;
      const k = String(ev.key || '');
      if (!k)
          return '';
      if (k.length === 1) {
          if (/[a-zA-Z]/.test(k))
              return k.toUpperCase();
          if (/[0-9]/.test(k))
              return k;
      }
      if (k === ' ')
          return 'Space';
      if (NAMED_KEYS.indexOf(k) >= 0)
          return k;
      const alias = { Esc: 'Escape', Del: 'Delete', Spacebar: 'Space' };
      if (alias[k])
          return alias[k];
      return '';
  }
  function modifierOfToken(p) {
      const low = p.toLowerCase();
      if (low === 'ctrl' || low === 'control')
          return 'Ctrl';
      if (low === 'alt')
          return 'Alt';
      if (low === 'shift')
          return 'Shift';
      if (low === 'meta' || low === 'win' || low === 'cmd')
          return 'Meta';
      return '';
  }
  function keyNameOfToken(p) {
      const k = keyFromEvent({ key: p, code: p.length === 1 && /[a-zA-Z]/.test(p) ? 'Key' + p.toUpperCase() : p });
      if (k)
          return k;
      if (/^F(?:[1-9]|1[0-2])$/i.test(p))
          return p.toUpperCase();
      if (NAMED_KEYS.indexOf(p) >= 0)
          return p;
      return '';
  }
  function normalizeString(str) {
      const parts = String(str || '').split('+').map((x) => x.trim()).filter(Boolean);
      if (!parts.length)
          return '';
      const mods = [];
      let key = '';
      for (const p of parts) {
          const mod = modifierOfToken(p);
          if (mod)
              mods.push(mod);
          else if (!key)
              key = keyNameOfToken(p);
      }
      if (!key)
          return '';
      return order(mods).concat([key]).join('+');
  }
  function normalize(input) {
      if (input == null)
          return '';
      if (typeof input === 'string')
          return normalizeString(input);
      const mods = [];
      if (input.ctrlKey)
          mods.push('Ctrl');
      if (input.altKey)
          mods.push('Alt');
      if (input.shiftKey)
          mods.push('Shift');
      if (input.metaKey)
          mods.push('Meta');
      const key = keyFromEvent(input);
      if (!key)
          return '';
      if (/^(Control|Alt|Shift|Meta)$/.test(key))
          return '';
      return order(mods).concat([key]).join('+');
  }
  function matches(ev, combo) {
      if (!combo)
          return false;
      return normalize(ev) === combo;
  }
  function display(combo) {
      return String(combo || '').replace(/\bMeta\b/, 'Win');
  }
  function isReserved(combo) {
      if (!combo)
          return false;
      return exports.RESERVED.indexOf(String(combo)) >= 0;
  }
  function validate(map) {
      const errors = [];
      const seen = new Map();
      for (const [action, raw] of Object.entries(map || {})) {
          if (!raw)
              continue;
          const combo = normalize(String(raw));
          if (!combo) {
              errors.push({ action, combo: String(raw), reason: 'unrecognized' });
              continue;
          }
          if (isReserved(combo)) {
              errors.push({ action, combo, reason: 'reserved' });
              continue;
          }
          if (combo.split('+').length < 2) {
              errors.push({ action, combo, reason: 'needs-modifier' });
              continue;
          }
          if (seen.has(combo)) {
              errors.push({ action, combo, reason: 'duplicate-with:' + seen.get(combo) });
              continue;
          }
          seen.set(combo, action);
      }
      return { ok: errors.length === 0, errors };
  }

  return exports;
});
