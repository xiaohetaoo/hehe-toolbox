/* 快捷键的解析、格式化与匹配（纯逻辑，不碰 DOM、不读 store）。 */

export interface KeyEventLike {
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  metaKey?: boolean;
  key?: string;
  code?: string;
}

export interface HotkeyError { action: string; combo: string; reason: string }
export interface HotkeyValidation { ok: boolean; errors: HotkeyError[] }

/* 修饰键固定顺序：Ctrl → Alt → Shift → Meta */
export const MOD_ORDER = ['Ctrl', 'Alt', 'Shift', 'Meta'];

const NAMED_KEYS = [
  'Space', 'Enter', 'Escape', 'Tab', 'Backspace', 'Delete',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Home', 'End', 'PageUp', 'PageDown',
  'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
  'Comma', 'Period', 'Slash', 'Semicolon', 'Quote',
  'BracketLeft', 'BracketRight', 'Backslash', 'Minus', 'Equal', 'Backquote',
];

export const RESERVED = [
  'Ctrl+Alt+Delete',
  'Alt+Tab', 'Alt+F4',
  'Ctrl+Escape', 'Alt+Escape',
  'Ctrl+Shift+Escape',
  'Meta+L', 'Meta+D', 'Meta+E', 'Meta+R',
];

function order(mods: string[]): string[] {
  return MOD_ORDER.filter((m) => mods.indexOf(m) >= 0);
}

function keyFromEvent(ev: KeyEventLike): string {
  const code = String(ev.code || '');
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (code && NAMED_KEYS.indexOf(code) >= 0) return code;
  const k = String(ev.key || '');
  if (!k) return '';
  if (k.length === 1) {
    if (/[a-zA-Z]/.test(k)) return k.toUpperCase();
    if (/[0-9]/.test(k)) return k;
  }
  if (k === ' ') return 'Space';
  if (NAMED_KEYS.indexOf(k) >= 0) return k;
  const alias: Record<string, string> = { Esc: 'Escape', Del: 'Delete', Spacebar: 'Space' };
  if (alias[k]) return alias[k]!;
  return '';
}

function modifierOfToken(p: string): string {
  const low = p.toLowerCase();
  if (low === 'ctrl' || low === 'control') return 'Ctrl';
  if (low === 'alt') return 'Alt';
  if (low === 'shift') return 'Shift';
  if (low === 'meta' || low === 'win' || low === 'cmd') return 'Meta';
  return '';
}
function keyNameOfToken(p: string): string {
  const k = keyFromEvent({ key: p, code: p.length === 1 && /[a-zA-Z]/.test(p) ? 'Key' + p.toUpperCase() : p });
  if (k) return k;
  if (/^F(?:[1-9]|1[0-2])$/i.test(p)) return p.toUpperCase();
  if (NAMED_KEYS.indexOf(p) >= 0) return p;
  return '';
}
export function normalizeString(str: unknown): string {
  const parts = String(str || '').split('+').map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return '';
  const mods: string[] = [];
  let key = '';
  for (const p of parts) {
    const mod = modifierOfToken(p);
    if (mod) mods.push(mod);
    else if (!key) key = keyNameOfToken(p);
  }
  if (!key) return '';
  return order(mods).concat([key]).join('+');
}

export function normalize(input: KeyEventLike | string | null | undefined): string {
  if (input == null) return '';
  if (typeof input === 'string') return normalizeString(input);
  const mods: string[] = [];
  if (input.ctrlKey) mods.push('Ctrl');
  if (input.altKey) mods.push('Alt');
  if (input.shiftKey) mods.push('Shift');
  if (input.metaKey) mods.push('Meta');
  const key = keyFromEvent(input);
  if (!key) return '';
  if (/^(Control|Alt|Shift|Meta)$/.test(key)) return '';
  return order(mods).concat([key]).join('+');
}

export function matches(ev: KeyEventLike, combo: string): boolean {
  if (!combo) return false;
  return normalize(ev) === combo;
}

export function display(combo: unknown): string {
  return String(combo || '').replace(/\bMeta\b/, 'Win');
}

export function isReserved(combo: unknown): boolean {
  if (!combo) return false;
  return RESERVED.indexOf(String(combo)) >= 0;
}

export function validate(map: Record<string, string> | null | undefined): HotkeyValidation {
  const errors: HotkeyError[] = [];
  const seen = new Map<string, string>();
  for (const [action, raw] of Object.entries(map || {})) {
    if (!raw) continue;
    const combo = normalize(String(raw));
    if (!combo) { errors.push({ action, combo: String(raw), reason: 'unrecognized' }); continue; }
    if (isReserved(combo)) { errors.push({ action, combo, reason: 'reserved' }); continue; }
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