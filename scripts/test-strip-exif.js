'use strict';
/* EXIF 清除（js/tools/media/exif-view.js 的 stripExif）行为测试。
 *
 * 【为什么要单独测这个】
 * 它是「清除照片 GPS/设备信息」的唯一实现 —— 失败必须是"看得见的失败"，
 * 不能出现"提示已保存、文件里 GPS 还在"。而它是 IIFE 内私有函数，只能从
 * 源码里抽出来跑：函数头 + 第一个 6 空格缩进的收尾大括号（内部缩进更深）。
 * 抽取后若行数明显不对直接判红，不会静默测了个空函数。
 *
 * 覆盖：
 *  1) 正常 JPEG（SOI + APP0 + APP1 + SOS + EOI）→ APP1 整段被删、其余字节不变；
 *  2) marker 前有填充 0xFF（FF D8 FF FF E1 ...）→ 同样能删
 *     （R35 修的点：旧实现把填充当 marker，size 读成垃圾值，整段扫不到 APP1，
 *      于是"清除 EXIF"静默保存了一张仍带 GPS 的副本）；
 *  3) 段长为 0 的损坏文件 → 不进入死循环、原样返回；
 *  4) 没有 APP1 的 JPEG → 原样返回（字节完全相同）。
 */
const assert = require('assert');
const path = require('path');
const { t, done, ROOT, srcText } = require('./lib/harness');

/* 抽取 stripExif 的源码文本。
 * 这里必须用 raw（不剥注释）：函数体里有若干注释，剥掉注释后行号与
 * 缩进都会变，`      }` 这个收尾判据就不可靠了。 */
const SRC_LINES = srcText(path.join(ROOT, 'js', 'tools', 'media', 'exif-view.js'), { raw: true }).split(/\r?\n/);

const EXTRACT_NAMES = ['isStandaloneJpegMarker', 'findJpegExifDrops', 'dropExifSegments', 'bytesToBase64Chunked', 'stripExif'];
function extractFn(name) {
  /* 锁的是：各私有函数的定位方式（函数头 + 第一个 6 空格缩进的 `}`）。
   * 为什么不能改写成行为断言：它们是 IIFE 私有函数、没有导出，
   * 行为测试只能把函数体整段取出来跑；判据一旦失配必须判红。 */
  const start = SRC_LINES.findIndex((l) => l.includes('function ' + name + '('));
  assert.ok(start >= 0, '找不到 ' + name + ' 定义（函数被改名或移走了？）');
  /* 锁的是：函数体行数下限 —— 抽取规则一旦只截到函数头（或提前截断），
   * 下面的用例会在空实现上"通过"。 */
  const indent = SRC_LINES[start].match(/^(\s*)/)[1];
  const end = SRC_LINES.findIndex((l, i) => i > start && l === indent + '}');
  assert.ok(end > start, '找不到 ' + name + ' 的收尾大括号');
  assert.ok((end - start) > 2, name + ' 抽出来的函数体只有 ' + (end - start) + ' 行，抽取规则失效');
  return SRC_LINES.slice(start, end + 1).join('\n');
}
const strip = (() => {
  const src = EXTRACT_NAMES.map(extractFn).join('\n');
  const factory = new Function(src + '\nreturn stripExif;');
  return factory();
})();

const bytes = (arr) => Uint8Array.from(arr);
const toB64 = (b) => Buffer.from(b).toString('base64');
const fromB64 = (s) => bytes(Array.from(Buffer.from(s, 'base64')));

/* JPEG 段：FF marker + 2 字节长度（含自身）+ 载荷 */
function seg(marker, payload) {
  const size = payload.length + 2;
  return [0xFF, marker, (size >> 8) & 0xFF, size & 0xFF, ...payload];
}
function findMarker(buf, marker) {
  for (let i = 0; i + 1 < buf.length; i++) {
    if (buf[i] === 0xFF && buf[i + 1] === marker) return i;
  }
  return -1;
}

t('EXIF-1 正常 JPEG：APP1 整段删除、SOI 与扫描数据不变', () => {
  const app0 = seg(0xE0, [0x4A, 0x46, 0x49, 0x46, 0x00]);                        // JFIF
  const app1 = seg(0xE1, [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...Array(28).fill(0x11)]); // "Exif\0\0"
  const sos = seg(0xDA, [0x01, 0x01, 0x00]);
  const scan = [0x12, 0x34, 0x56, 0x78, 0x9A];
  const src = bytes([0xFF, 0xD8, ...app0, ...app1, ...sos, ...scan, 0xFF, 0xD9]);

  const out = fromB64(strip(src));
  assert.strictEqual(out.length, src.length - app1.length, 'APP1 段没有被整段删除');
  assert.deepStrictEqual(Array.from(out.subarray(0, 2)), [0xFF, 0xD8], 'SOI 被破坏了');
  assert.strictEqual(findMarker(out, 0xE1), -1, '输出中仍存在 APP1 段');
  // 只删 EXIF，不重编码图像数据：尾部 SOS 之后的字节必须逐字一致
  assert.deepStrictEqual(Array.from(out.subarray(out.length - 7)), [...scan, 0xFF, 0xD9], '扫描数据被改动');
});

t('EXIF-2 marker 前有填充 0xFF 时仍能删掉 APP1（旧的静默失败点）', () => {
  const app1 = seg(0xE1, [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...Array(10).fill(0x22)]);
  const sos = seg(0xDA, [0x01]);
  // SOI 之后先放两个填充 0xFF，再跟 APP1
  const src = bytes([0xFF, 0xD8, 0xFF, 0xFF, ...app1, ...sos, 0xAB, 0xFF, 0xD9]);

  const out = fromB64(strip(src));
  assert.ok(out.length < src.length, '带填充的 APP1 没有被删除（旧实现会静默失败）');
  assert.strictEqual(findMarker(out, 0xE1), -1, '带填充时输出仍存在 APP1');
  assert.deepStrictEqual(Array.from(out.subarray(0, 2)), [0xFF, 0xD8], 'SOI 被破坏');
});

t('EXIF-3 段长为 0 的损坏文件：不死循环、原样返回', () => {
  const src = bytes([0xFF, 0xD8, 0xFF, 0xE1, 0x00, 0x00, 0x01, 0x02]);
  const out = fromB64(strip(src));
  assert.deepStrictEqual(Array.from(out), Array.from(src), '损坏文件不应被改写');
});

t('EXIF-4 没有 APP1：输出与输入逐字节相同', () => {
  const src = bytes([0xFF, 0xD8, ...seg(0xE0, [0x4A]), ...seg(0xDA, [0x01]), 0x00, 0xFF, 0xD9]);
  const out = fromB64(strip(src));
  assert.strictEqual(toB64(out), toB64(src), '无 APP1 时输出应与输入一致');
});

t('EXIF-5 同时有 EXIF 与 XMP 两段 APP1：两段都要删掉', () => {
  /* 锁的是：旧实现删完第一段 APP1 就 return。Adobe / Google 导出的照片
   * 常把 XMP 放在第二段 APP1 里，XMP 也能带 GPS —— 副本里留着它，
   * 界面却写着「已保存无 EXIF 副本」。 */
  const exif = seg(0xE1, [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...Array(6).fill(0x33)]);
  const xmp = seg(0xE1, [0x68, 0x74, 0x74, 0x70, 0x3A, ...Array(9).fill(0x44)]); // "http:"
  const sos = seg(0xDA, [0x01]);
  const src = bytes([0xFF, 0xD8, ...exif, ...xmp, ...sos, 0x7E, 0xFF, 0xD9]);

  const out = fromB64(strip(src));
  assert.strictEqual(out.length, src.length - exif.length - xmp.length, '两段 APP1 没有全部删除');
  assert.strictEqual(findMarker(out, 0xE1), -1, '输出中仍存在 APP1 段');
  // 扫描数据与 EOI 必须原样保留
  assert.deepStrictEqual(Array.from(out.subarray(out.length - 4)), [0x01, 0x7E, 0xFF, 0xD9], '扫描数据被改动');
});

done();
