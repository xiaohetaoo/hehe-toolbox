'use strict';
/* 快捷键的解析、格式化与匹配。
 *
 * ============ 为什么单独抽出来 ============
 * 「用户设了 Ctrl+J，但应用认不出来」是快捷键功能最常见的失败方式，
 * 而它表现为"按了没反应"——比报错更难排查。这些判据（修饰键顺序、
 * 大小写、特殊键名、与系统键冲突）都能用纯函数表达，抽出来就能
 * 脱离 Electron 穷举测试。
 *
 * ============ 只做纯逻辑 ============
 * 不碰 DOM、不读 store。渲染层拿到字符串，调 match() 就知道该不该触发。
 */

(function (root, factory) {
  const API = factory();
  if (typeof module === 'object' && module.exports) module.exports = API;
  else {
    /** @type {any} */
    const g = root;
    g.Hotkey = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  /* 【修饰键固定顺序：Ctrl → Alt → Shift → Meta】
   * 顺序固定才能比较与去重：Ctrl+Shift+V 与 Shift+Ctrl+V 必须算同一个键。
   * 展示时也统一按这个顺序，用户看到的一致。 */
  const MOD_ORDER = ['Ctrl', 'Alt', 'Shift', 'Meta'];

  /* 支持的主键名。字母/数字直接用大写，其余用固定的规范名。
   * 【为什么白名单】自由接受任意键会让用户设出 Ctrl+F1 这种应用根本
   * 收不到的组合（被系统占用），而界面显示"已设置"——按了没反应。 */
  const NAMED_KEYS = [
    'Space', 'Enter', 'Escape', 'Tab', 'Backspace', 'Delete',
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    'Home', 'End', 'PageUp', 'PageDown',
    'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
    'Comma', 'Period', 'Slash', 'Semicolon', 'Quote',
    'BracketLeft', 'BracketRight', 'Backslash', 'Minus', 'Equal', 'Backquote',
  ];

  /**
   * 把用户输入（KeyboardEvent 或字符串）规范成 "Ctrl+Shift+K" 这种形式。
   * @param {{ctrlKey?,altKey?,shiftKey?,metaKey?,key?,code?}|string} input
   * @returns {string} 规范化后的组合键；无法识别时返回 ''
   */
  function normalize(input) {
    if (input == null) return '';
    if (typeof input === 'string') return normalizeString(input);

    const mods = [];
    if (input.ctrlKey) mods.push('Ctrl');
    if (input.altKey) mods.push('Alt');
    if (input.shiftKey) mods.push('Shift');
    if (input.metaKey) mods.push('Meta');

    const key = keyFromEvent(input);
    if (!key) return '';
    /* 只按修饰键本身不算组合键 */
    if (/^(Control|Alt|Shift|Meta)$/.test(key)) return '';
    return order(mods).concat([key]).join('+');
  }

  /** 从事件里取出主键的规范名 */
  function keyFromEvent(ev) {
    /* 优先用 code：它不受输入法/键盘布局影响。
     * 【为什么】某些输入法下按 K 会给出 key='k'、另一些给 'KeyK' 之外的值；
     * code 永远是物理键位，跨布局稳定。 */
    const code = String(ev.code || '');
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (code && NAMED_KEYS.indexOf(code) >= 0) return code;
    /* 退回 key。字母统一大写，保证 Ctrl+k 与 Ctrl+K 等价 */
    const k = String(ev.key || '');
    if (!k) return '';
    if (k.length === 1) {
      if (/[a-zA-Z]/.test(k)) return k.toUpperCase();
      if (/[0-9]/.test(k)) return k;
    }
    if (k === ' ') return 'Space';
    if (NAMED_KEYS.indexOf(k) >= 0) return k;
    /* Esc / Del 这类简写 */
    const alias = { Esc: 'Escape', Del: 'Delete', Spacebar: 'Space' };
    if (alias[k]) return alias[k];
    return '';
  }

  /** 规范化字符串形式："ctrl + shift + k" → "Ctrl+Shift+K" */
  function normalizeString(str) {
    const parts = String(str || '').split('+').map((x) => x.trim()).filter(Boolean);
    if (!parts.length) return '';
    const mods = [];
    let key = '';
    for (const p of parts) {
      const low = p.toLowerCase();
      if (low === 'ctrl' || low === 'control') mods.push('Ctrl');
      else if (low === 'alt') mods.push('Alt');
      else if (low === 'shift') mods.push('Shift');
      else if (low === 'meta' || low === 'win' || low === 'cmd') mods.push('Meta');
      else if (!key) {
        const k = keyFromEvent({ key: p, code: p.length === 1 && /[a-zA-Z]/.test(p) ? 'Key' + p.toUpperCase() : p });
        if (k) key = k;
        else if (/^F(?:[1-9]|1[0-2])$/i.test(p)) key = p.toUpperCase();
        else if (NAMED_KEYS.indexOf(p) >= 0) key = p;
        else key = '';
      }
    }
    if (!key) return '';
    return order(mods).concat([key]).join('+');
  }

  /** 按固定顺序排列修饰键并去重 */
  function order(mods) {
    return MOD_ORDER.filter((m) => mods.indexOf(m) >= 0);
  }

  /**
   * 判断一次按键事件是否命中了某个组合键。
   * @param {{ctrlKey?,altKey?,shiftKey?,metaKey?,key?,code?}} ev
   * @param {string} combo 规范化后的组合键
   */
  function matches(ev, combo) {
    if (!combo) return false;
    return normalize(ev) === combo;
  }

  /** 展示用：把 Meta 在 Windows 上显示成 Win */
  function display(combo) {
    return String(combo || '').replace(/\bMeta\b/, 'Win');
  }

  /* 【保留组合：不能给用户用】
   * 这些被系统或应用自身占用，让用户改到它们会导致别的功能失灵，
   * 而且大多数根本到不了应用（被系统先截走）。 */
  const RESERVED = [
    'Ctrl+Alt+Delete',        // 系统登录/锁定
    'Alt+Tab', 'Alt+F4',      // 窗口切换 / 关闭
    'Ctrl+Escape', 'Alt+Escape',
    'Ctrl+Shift+Escape',      // 任务管理器
    'Meta+L', 'Meta+D', 'Meta+E', 'Meta+R',
  ];

  /** 该组合键是否被系统占用、不该让用户设 */
  function isReserved(combo) {
    if (!combo) return false;
    return RESERVED.indexOf(combo) >= 0;
  }

  /**
   * 检查一组用户配置是否合法。
   * @param {Object<string,string>} map 动作名 → 组合键
   * @returns {{ok:boolean, errors:Array<{action:string, combo:string, reason:string}>}}
   */
  function validate(map) {
    const errors = [];
    const seen = new Map();
    for (const [action, raw] of Object.entries(map || {})) {
      if (!raw) continue;
      const combo = normalize(String(raw));
      if (!combo) { errors.push({ action, combo: String(raw), reason: 'unrecognized' }); continue; }
      if (isReserved(combo)) { errors.push({ action, combo, reason: 'reserved' }); continue; }
      /* 必须有至少一个修饰键：单键做全局快捷键会干扰正常输入 */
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

  return { normalize, normalizeString, matches, display, isReserved, validate, MOD_ORDER, RESERVED };
});
