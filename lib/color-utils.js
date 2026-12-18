'use strict';
/* 颜色换算纯逻辑：HEX/RGB/HSL/HSV/CMYK、WCAG 对比度、色板、色盲视觉模拟。
 *
 * 颜色值统一用 0–255 的 [r, g, b] 数组；CMYK/HSL/HSV 用 0–100 百分比整数。
 * 色盲模拟采用 Machado 等人在线性 RGB 空间的矩阵（1.0 严重度），做完矩阵后
 * 再转回 sRGB，避免直接在 gamma 空间相乘导致的偏差。
 *
 * 加载方式：index.html 引入挂到 window.ColorUtils；node 侧 require 同一份实现。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) {
    /** @type {Record<string, unknown>} */ (root).ColorUtils = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function clampByte(n) { return clamp(Math.round(Number(n) || 0), 0, 255); }

  function hexToRgb(hex) {
    let s = String(hex == null ? '' : hex).trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{3}$/.test(s)) s = [...s].map((c) => c + c).join('');
    if (!/^[0-9a-fA-F]{6}$/.test(s)) throw new Error('HEX 必须是 #RGB 或 #RRGGBB');
    return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
  }

  function rgbToHex(r, g, b) {
    return '#' + [clampByte(r), clampByte(g), clampByte(b)]
      .map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
  }

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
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

  function hslToRgb(h, s, l) {
    h = ((Number(h) % 360) + 360) % 360;
    s = clamp(Number(s), 0, 100) / 100;
    l = clamp(Number(l), 0, 100) / 100;
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return [f(0) * 255, f(8) * 255, f(4) * 255];
  }

  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const d = max - min;
    let h = 0;
    if (d) { h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) : max === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; }
    return [Math.round(h), Math.round(max ? d / max * 100 : 0), Math.round(max * 100)];
  }

  function hsvToRgb(h, s, v) {
    h = ((Number(h) % 360) + 360) % 360;
    s = clamp(Number(s), 0, 100) / 100;
    v = clamp(Number(v), 0, 100) / 100;
    const k = (n) => (n + h / 60) % 6;
    const f = (n) => v - v * s * Math.max(0, Math.min(k(n), 4 - k(n), 1));
    return [f(5) * 255, f(3) * 255, f(1) * 255];
  }

  function rgbToCmyk(r, g, b) {
    const rr = clampByte(r) / 255, gg = clampByte(g) / 255, bb = clampByte(b) / 255;
    const k = 1 - Math.max(rr, gg, bb);
    if (k >= 1) return [0, 0, 0, 100];
    const c = (1 - rr - k) / (1 - k);
    const m = (1 - gg - k) / (1 - k);
    const y = (1 - bb - k) / (1 - k);
    return [Math.round(c * 100), Math.round(m * 100), Math.round(y * 100), Math.round(k * 100)];
  }

  function cmykToRgb(c, m, y, k) {
    c = clamp(Number(c), 0, 100) / 100;
    m = clamp(Number(m), 0, 100) / 100;
    y = clamp(Number(y), 0, 100) / 100;
    k = clamp(Number(k), 0, 100) / 100;
    return [(1 - c) * (1 - k) * 255, (1 - m) * (1 - k) * 255, (1 - y) * (1 - k) * 255];
  }

  function srgbToLinear(c) {
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  function linearToSrgb(c) {
    c = clamp(c, 0, 1);
    return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  }

  function relativeLuminance(rgb) {
    const [r, g, b] = rgb.map((x) => srgbToLinear(clampByte(x) / 255));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function contrastRatio(rgb1, rgb2) {
    const l1 = relativeLuminance(rgb1), l2 = relativeLuminance(rgb2);
    const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
  }

  function wcagLevels(ratio) {
    return {
      aaLarge: ratio >= 3,
      aaNormal: ratio >= 4.5,
      aaaLarge: ratio >= 4.5,
      aaaNormal: ratio >= 7,
    };
  }

  function mix(a, b, t) {
    return a.map((v, i) => Math.round(v + (b[i] - v) * t));
  }

  function palette(rgb) {
    const base = rgb.map(clampByte);
    const [h, s, l] = rgbToHsl(base[0], base[1], base[2]);
    const comp = hslToRgb((h + 180) % 360, s, l);
    const out = [{ name: '原色', hex: rgbToHex(...base), rgb: base }];
    for (const pct of [20, 40, 60, 80]) {
      const rgbTint = mix(base, [255, 255, 255], pct / 100);
      out.push({ name: '浅色 ' + pct + '%', hex: rgbToHex(...rgbTint), rgb: rgbTint });
    }
    out.push({ name: '互补色', hex: rgbToHex(...comp), rgb: comp.map(Math.round) });
    for (const pct of [20, 40, 60, 80]) {
      const rgbShade = mix(base, [0, 0, 0], pct / 100);
      out.push({ name: '深色 ' + pct + '%', hex: rgbToHex(...rgbShade), rgb: rgbShade });
    }
    return out;
  }

  const COLOR_BLIND_MATRICES = {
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

  const COLOR_BLIND_TYPES = Object.keys(COLOR_BLIND_MATRICES);

  function simulateColorBlind(rgb, type) {
    const m = COLOR_BLIND_TYPES.includes(type) ? COLOR_BLIND_MATRICES[type] : null;
    if (!m) throw new Error('未知的色盲模拟类型：' + type);
    const lin = rgb.map((x) => srgbToLinear(clampByte(x) / 255));
    return m.map((row) => clampByte(linearToSrgb(row[0] * lin[0] + row[1] * lin[1] + row[2] * lin[2]) * 255));
  }

  function parseRgb(raw) {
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

  function parsePercentTuple(raw, n, label) {
    const parts = String(raw == null ? '' : raw).trim().split(',');
    if (parts.length !== n) throw new Error(label + ' 需要 ' + n + ' 个逗号分隔的数字');
    const vals = parts.map((p) => {
      const t = p.trim();
      if (!/^-?\d+(?:\.\d+)?%?$/.test(t)) throw new Error(label + ' 需要 ' + n + ' 个逗号分隔的数字');
      return Number(t.replace(/%$/, ''));
    });
    return vals;
  }

  function parseHsl(raw) {
    const v = parsePercentTuple(raw, 3, 'HSL');
    if (!(v[0] >= 0 && v[0] <= 360)) throw new Error('色相必须在 0–360 之间');
    if (v[1] < 0 || v[1] > 100 || v[2] < 0 || v[2] > 100) throw new Error('百分比分量必须在 0–100 之间');
    return v;
  }

  function parseHsv(raw) {
    const v = parsePercentTuple(raw, 3, 'HSV');
    if (!(v[0] >= 0 && v[0] <= 360)) throw new Error('色相必须在 0–360 之间');
    if (v[1] < 0 || v[1] > 100 || v[2] < 0 || v[2] > 100) throw new Error('百分比分量必须在 0–100 之间');
    return v;
  }

  function parseCmyk(raw) {
    const v = parsePercentTuple(raw, 4, 'CMYK');
    if (v.some((x) => x < 0 || x > 100)) throw new Error('CMYK 分量必须在 0–100 之间');
    return v;
  }

  return {
    hexToRgb, rgbToHex, rgbToHsl, hslToRgb, rgbToHsv, hsvToRgb, rgbToCmyk, cmykToRgb,
    parseRgb, parseHsl, parseHsv, parseCmyk,
    relativeLuminance, contrastRatio, wcagLevels, palette,
    simulateColorBlind, COLOR_BLIND_TYPES, clampByte,
  };
});