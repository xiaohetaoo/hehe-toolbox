'use strict';
/* 颜色换算增强纯逻辑回归：CMYK、WCAG 对比度、色板、色盲模拟。 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const C = require('../lib/color-utils');

t('HEX/RGB/HSL/HSV 基础互转与非法 HEX 报错', () => {
  assert.deepStrictEqual(C.hexToRgb('#165DFF'), [22, 93, 255]);
  assert.deepStrictEqual(C.hexToRgb('#fff'), [255, 255, 255]);
  assert.strictEqual(C.rgbToHex(22, 93, 255), '#165DFF');
  assert.deepStrictEqual(C.rgbToHsl(255, 0, 0), [0, 100, 50]);
  assert.deepStrictEqual(C.hslToRgb(0, 100, 50).map(Math.round), [255, 0, 0]);
  assert.deepStrictEqual(C.rgbToHsv(0, 0, 255), [240, 100, 100]);
  assert.deepStrictEqual(C.hsvToRgb(240, 100, 100).map(Math.round), [0, 0, 255]);
  assert.throws(() => C.hexToRgb('#12'), /HEX/);
});
t('颜色输入解析严格：负数、尾随垃圾与多余分量都报错', () => {
  assert.deepStrictEqual(C.parseRgb('22, 93, 255'), [22, 93, 255]);
  assert.throws(() => C.parseRgb('-1, 0, 0'), /0–255/);
  assert.throws(() => C.parseRgb('12, 34, 56, 78'), /RGB/);
  assert.throws(() => C.parseRgb('12, 34, 56 junk'), /RGB/);
  assert.deepStrictEqual(C.parseHsl('217, 100%, 55%'), [217, 100, 55]);
  assert.throws(() => C.parseHsl('-30, 100%, 50%'), /色相/);
  assert.throws(() => C.parseHsl('30, 100%, 50%, 9'), /HSL/);
  assert.deepStrictEqual(C.parseHsv('218, 91%, 100%'), [218, 91, 100]);
  assert.throws(() => C.parseCmyk('0, 91%, 100%, 0%, 1'), /CMYK/);
});
t('CMYK 换算', () => {
  assert.deepStrictEqual(C.rgbToCmyk(255, 0, 0), [0, 100, 100, 0]);
  assert.deepStrictEqual(C.rgbToCmyk(0, 0, 255), [100, 100, 0, 0]);
  assert.deepStrictEqual(C.rgbToCmyk(0, 0, 0), [0, 0, 0, 100]);
  assert.deepStrictEqual(C.rgbToCmyk(255, 255, 255), [0, 0, 0, 0]);
  assert.deepStrictEqual(C.cmykToRgb(0, 100, 100, 0).map(Math.round), [255, 0, 0]);
});
t('WCAG 相对亮度与对比度等级', () => {
  const ratio = C.contrastRatio([0, 0, 0], [255, 255, 255]);
  assert.ok(Math.abs(ratio - 21) < 1e-6, '黑白对比度应为 21，实际 ' + ratio);
  assert.ok(Math.abs(C.contrastRatio([22, 93, 255], [22, 93, 255]) - 1) < 1e-6);
  const lv = C.wcagLevels(ratio);
  assert.deepStrictEqual(lv, { aaLarge: true, aaNormal: true, aaaLarge: true, aaaNormal: true });
  assert.strictEqual(C.wcagLevels(2).aaNormal, false);
});
t('色板包含原色、互补色与浅深色阶', () => {
  const p = C.palette([22, 93, 255]);
  assert.strictEqual(p[0].hex, '#165DFF');
  assert.strictEqual(p[0].name, '原色');
  assert.ok(p.some((x) => x.name === '互补色'));
  assert.strictEqual(p.length, 10);
  assert.ok(p.every((x) => /^#[0-9A-F]{6}$/.test(x.hex)));
});
t('色盲模拟确定性且全色盲输出灰阶', () => {
  const red = [255, 0, 0];
  const p1 = C.simulateColorBlind(red, 'protanopia');
  assert.deepStrictEqual(p1, C.simulateColorBlind(red, 'protanopia'));
  assert.notDeepStrictEqual(p1, red);
  const gray = C.simulateColorBlind([123, 200, 45], 'achromatopsia');
  assert.ok(gray[0] === gray[1] && gray[1] === gray[2], '全色盲应输出相同三通道：' + gray.join(','));
  assert.throws(() => C.simulateColorBlind(red, 'unknown'), /未知/);
  for (const inherited of ['constructor', 'toString', '__proto__']) {
    assert.throws(() => C.simulateColorBlind(red, inherited), /未知/);
  }
});
done();