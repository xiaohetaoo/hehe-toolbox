/* 颜色换算纯逻辑：HEX/RGB/HSL/HSV/CMYK、WCAG 对比度、色板、色盲视觉模拟。 */

export type Rgb = [number, number, number];
export type Hsl = [number, number, number];
export type Hsv = [number, number, number];
export type Cmyk = [number, number, number, number];
export type ColorBlindType = 'protanopia' | 'deuteranopia' | 'tritanopia' | 'achromatopsia';
export interface WcagLevels { aaLarge: boolean; aaNormal: boolean; aaaLarge: boolean; aaaNormal: boolean }
export interface PaletteEntry { name: string; hex: string; rgb: number[] }

function clamp(n: number, lo: number, hi: number): number { return Math.min(hi, Math.max(lo, n)); }
export function clampByte(n: unknown): number { return clamp(Math.round(Number(n) || 0), 0, 255); }

export function hexToRgb(hex: unknown): Rgb {
  let s = String(hex == null ? '' : hex).trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(s)) s = [...s].map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(s)) throw new Error('HEX 必须是 #RGB 或 #RRGGBB');
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

export function rgbToHex(r: unknown, g: unknown, b: unknown): string {
  return '#' + [clampByte(r), clampByte(g), clampByte(b)]
    .map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function rgbToHsl(rIn: number, gIn: number, bIn: number): Hsl {
  const r = rIn / 255, g = gIn / 255, b = bIn / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0; const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return [Math.round(h), Math.round(s * 100), Math.round(l * 100)];
}

export function hslToRgb(hIn: unknown, sIn: unknown, lIn: unknown): Rgb {
  const h = ((Number(hIn) % 360) + 360) % 360;
  const s = clamp(Number(sIn), 0, 100) / 100;
  const l = clamp(Number(lIn), 0, 100) / 100;
  const k = (n: number): number => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number): number => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

export function rgbToHsv(rIn: number, gIn: number, bIn: number): Hsv {
  const r = rIn / 255, g = gIn / 255, b = bIn / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d) { h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) : max === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; }
  return [Math.round(h), Math.round(max ? d / max * 100 : 0), Math.round(max * 100)];
}

export function hsvToRgb(hIn: unknown, sIn: unknown, vIn: unknown): Rgb {
  const h = ((Number(hIn) % 360) + 360) % 360;
  const s = clamp(Number(sIn), 0, 100) / 100;
  const v = clamp(Number(vIn), 0, 100) / 100;
  const k = (n: number): number => (n + h / 60) % 6;
  const f = (n: number): number => v - v * s * Math.max(0, Math.min(k(n), 4 - k(n), 1));
  return [f(5) * 255, f(3) * 255, f(1) * 255];
}

export function rgbToCmyk(r: unknown, g: unknown, b: unknown): Cmyk {
  const rr = clampByte(r) / 255, gg = clampByte(g) / 255, bb = clampByte(b) / 255;
  const k = 1 - Math.max(rr, gg, bb);
  if (k >= 1) return [0, 0, 0, 100];
  const c = (1 - rr - k) / (1 - k);
  const m = (1 - gg - k) / (1 - k);
  const y = (1 - bb - k) / (1 - k);
  return [Math.round(c * 100), Math.round(m * 100), Math.round(y * 100), Math.round(k * 100)];
}

export function cmykToRgb(cIn: unknown, mIn: unknown, yIn: unknown, kIn: unknown): Rgb {
  const c = clamp(Number(cIn), 0, 100) / 100;
  const m = clamp(Number(mIn), 0, 100) / 100;
  const y = clamp(Number(yIn), 0, 100) / 100;
  const k = clamp(Number(kIn), 0, 100) / 100;
  return [(1 - c) * (1 - k) * 255, (1 - m) * (1 - k) * 255, (1 - y) * (1 - k) * 255];
}

function srgbToLinear(c: number): number {
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function linearToSrgb(cIn: number): number {
  const c = clamp(cIn, 0, 1);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

export function relativeLuminance(rgb: number[]): number {
  const [r, g, b] = rgb.map((x) => srgbToLinear(clampByte(x) / 255)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(rgb1: number[], rgb2: number[]): number {
  const l1 = relativeLuminance(rgb1), l2 = relativeLuminance(rgb2);
  const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

export function wcagLevels(ratio: number): WcagLevels {
  return {
    aaLarge: ratio >= 3,
    aaNormal: ratio >= 4.5,
    aaaLarge: ratio >= 4.5,
    aaaNormal: ratio >= 7,
  };
}

function mix(a: number[], b: number[], t: number): number[] {
  return a.map((v, i) => Math.round(v + (b[i]! - v) * t));
}

export function palette(rgb: number[]): PaletteEntry[] {
  const base = rgb.map(clampByte);
  const [h, s, l] = rgbToHsl(base[0]!, base[1]!, base[2]!);
  const comp = hslToRgb((h + 180) % 360, s, l);
  const out: PaletteEntry[] = [{ name: '原色', hex: rgbToHex(...(base as [number, number, number])), rgb: base }];
  for (const pct of [20, 40, 60, 80]) {
    const rgbTint = mix(base, [255, 255, 255], pct / 100);
    out.push({ name: '浅色 ' + pct + '%', hex: rgbToHex(...(rgbTint as [number, number, number])), rgb: rgbTint });
  }
  out.push({ name: '互补色', hex: rgbToHex(...comp), rgb: comp.map(Math.round) });
  for (const pct of [20, 40, 60, 80]) {
    const rgbShade = mix(base, [0, 0, 0], pct / 100);
    out.push({ name: '深色 ' + pct + '%', hex: rgbToHex(...(rgbShade as [number, number, number])), rgb: rgbShade });
  }
  return out;
}

const COLOR_BLIND_MATRICES: Record<ColorBlindType, number[][]> = {
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.011820, 0.042940, 0.968881],
  ],
  tritanopia: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.303900],
  ],
  achromatopsia: [
    [0.2126, 0.7152, 0.0722],
    [0.2126, 0.7152, 0.0722],
    [0.2126, 0.7152, 0.0722],
  ],
};

export const COLOR_BLIND_TYPES: ColorBlindType[] = Object.keys(COLOR_BLIND_MATRICES) as ColorBlindType[];

export function simulateColorBlind(rgb: number[], type: string): number[] {
  const m = (COLOR_BLIND_TYPES as string[]).includes(type) ? COLOR_BLIND_MATRICES[type as ColorBlindType] : null;
  if (!m) throw new Error('未知的色盲模拟类型：' + type);
  const lin = rgb.map((x) => srgbToLinear(clampByte(x) / 255));
  return m.map((row) => clampByte(linearToSrgb(row[0]! * lin[0]! + row[1]! * lin[1]! + row[2]! * lin[2]!) * 255));
}

export function parseRgb(raw: unknown): number[] {
  const parts = String(raw == null ? '' : raw).trim().split(',');
  if (parts.length !== 3) throw new Error('RGB 需要「r, g, b」三个数字');
  const vals = parts.map((p) => {
    const t = p.trim();
    if (!/^-?\d+(?:\.\d+)?$/.test(t)) throw new Error('RGB 需要「r, g, b」三个数字');
    return Number(t);
  });
  if (vals.some((x) => !Number.isFinite(x) || x < 0 || x > 255)) throw new Error('RGB 每个分量必须在 0–255 之间');
  return vals.map(Math.round);
}

function parsePercentTuple(raw: unknown, n: number, label: string): number[] {
  const parts = String(raw == null ? '' : raw).trim().split(',');
  if (parts.length !== n) throw new Error(label + ' 需要 ' + n + ' 个逗号分隔的数字');
  return parts.map((p) => {
    const t = p.trim();
    if (!/^-?\d+(?:\.\d+)?%?$/.test(t)) throw new Error(label + ' 需要 ' + n + ' 个逗号分隔的数字');
    return Number(t.replace(/%$/, ''));
  });
}

export function parseHsl(raw: unknown): number[] {
  const v = parsePercentTuple(raw, 3, 'HSL');
  if (!(v[0]! >= 0 && v[0]! <= 360)) throw new Error('色相必须在 0–360 之间');
  if (v[1]! < 0 || v[1]! > 100 || v[2]! < 0 || v[2]! > 100) throw new Error('百分比分量必须在 0–100 之间');
  return v;
}

export function parseHsv(raw: unknown): number[] {
  const v = parsePercentTuple(raw, 3, 'HSV');
  if (!(v[0]! >= 0 && v[0]! <= 360)) throw new Error('色相必须在 0–360 之间');
  if (v[1]! < 0 || v[1]! > 100 || v[2]! < 0 || v[2]! > 100) throw new Error('百分比分量必须在 0–100 之间');
  return v;
}

export function parseCmyk(raw: unknown): number[] {
  const v = parsePercentTuple(raw, 4, 'CMYK');
  if (v.some((x) => x < 0 || x > 100)) throw new Error('CMYK 分量必须在 0–100 之间');
  return v;
}