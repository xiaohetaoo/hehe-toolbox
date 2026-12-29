const BAD_NAME_BASE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_LEN = 180;
const ILLEGAL_CHARS = /[\x00-\x1f\x7f<>:"|?*\\/]/g;
const INVISIBLE_CHARS = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u2028\u2029]/g;

export function fromUrl(url: unknown): string {
  let raw = '';
  try {
    raw = decodeURIComponent(String(url).split('?')[0].split('#')[0].split('/').pop() || '');
  } catch (e) {
    raw = String(url).split('?')[0].split('#')[0].split('/').pop() || '';
  }
  raw = raw.split(/[\\/]/).pop() || '';
  raw = raw.replace(ILLEGAL_CHARS, '_').replace(INVISIBLE_CHARS, '_').replace(/[. ]+$/, '');
  if (!raw || /^\.+$/.test(raw)) return 'download.bin';
  if (BAD_NAME_BASE.test(raw.split('.')[0])) raw = '_' + raw;
  if (raw.length > MAX_LEN) {
    const dot = raw.lastIndexOf('.');
    const ext = dot > 0 ? raw.slice(dot) : '';
    const keep = MAX_LEN - ext.length;
    raw = keep > 0 ? raw.slice(0, keep) + ext : raw.slice(0, MAX_LEN);
    raw = raw.replace(/[. ]+$/, '');
    if (!raw) return 'download.bin';
  }
  return raw;
}

export function fromTitle(raw: unknown, ext?: unknown): string {
  const suffix = ext == null ? '.md' : String(ext);
  let s = String(raw == null ? '' : raw).trim() || '未命名';
  s = s.replace(ILLEGAL_CHARS, '_').replace(INVISIBLE_CHARS, '_');
  s = s.replace(/^\.+/, '').replace(/[. ]+$/, '');
  if (!s) s = '未命名';
  if (BAD_NAME_BASE.test(s.split('.')[0])) s = '_' + s;
  const max = Math.max(0, 120 - suffix.length);
  if (s.length > max) s = s.slice(0, max);
  return (s + suffix).slice(0, 120);
}

export { BAD_NAME_BASE, MAX_LEN };