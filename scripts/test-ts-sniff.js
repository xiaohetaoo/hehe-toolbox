'use strict';
const { t, done, assert, srcText } = require('./lib/harness');
const TsSniff = require('../lib/ts-sniff');
function tsBytes(n) {
  const b = new Uint8Array(n);
  for (let off = 0; off < n; off += 188) b[off] = 0x47;
  return b;
}
t('TS1 MPEG-TS 同步字节周期命中判为视频', () => {
  assert.strictEqual(TsSniff.isMpegTs(tsBytes(1024)), true);
  assert.strictEqual(TsSniff.kindFromBytes(tsBytes(1024)), 'video');
});
t('TS2 TypeScript 源码判为 code，随机二进制判 unknown', () => {
  const code = Buffer.from('export interface User { name: string; age: number; }\nconst x: number = 1;\n');
  assert.strictEqual(TsSniff.looksLikeText(code), true);
  assert.strictEqual(TsSniff.kindFromBytes(code), 'code');
  const rnd = Uint8Array.from({ length: 600 }, (_, i) => (i * 37 + 11) % 251);
  assert.strictEqual(TsSniff.kindFromBytes(rnd), 'unknown');
  assert.strictEqual(TsSniff.kindFromBytes(new Uint8Array(0)), 'unknown');
});
t('TS3 base64 解码与 sniffPath 参数透传/异常兜底', async () => {
  const sample = tsBytes(600);
  const b64 = Buffer.from(sample).toString('base64');
  assert.deepStrictEqual(Array.from(TsSniff.fromBase64(b64)), Array.from(sample));
  const calls = [];
  const kind = await TsSniff.sniffPath(async (ch, p, s, n) => { calls.push([ch, p, s, n]); return { b64 }; }, 'fs:read-range', 'D:\\v\\clip.ts');
  assert.strictEqual(kind, 'video');
  assert.deepStrictEqual(calls[0], ['fs:read-range', 'D:\\v\\clip.ts', 0, 1024]);
  const kind2 = await TsSniff.sniffPath(async () => ({ b64: Buffer.from('const a: number = 1;').toString('base64') }), 'fs:read-range', 'x.ts');
  assert.strictEqual(kind2, 'code');
  const kind3 = await TsSniff.sniffPath(async () => { throw new Error('denied'); }, 'fs:read-range', 'x.ts');
  assert.strictEqual(kind3, 'unknown');
});
t('TS4 三个视频入口在选到 .ts 时会先嗅探内容', () => {
  for (const rel of ['js/tools/target-size.js', 'js/tools/media/video-trim.js', 'js/tools/media/video-frames.js']) {
    const src = srcText(rel);
    /* 锁的是：.ts 扩展名歧义必须按文件头消歧，不能只凭后缀就送进视频工具。 */
    assert.ok(/TsSniff\.sniffPath\(/.test(src), rel + ' 未接入 .ts 内容嗅探');
  }
  /* 锁的是：入口页面必须按需加载消歧模块，不能又放回首屏。 */
  assert.ok(!srcText('index.html').includes('<script src="lib/ts-sniff.js">'), 'ts-sniff.js 不应留在首屏同步脚本里');
  const tl = require('./lib/tool-manifest-helper').loadToolLoader();
  for (const rel of ['js/tools/target-size.js', 'js/tools/media/video-trim.js', 'js/tools/media/video-frames.js']) {
    assert.ok(tl.depsFor(rel).includes('lib/ts-sniff.js'), rel + ' 缺少 lib/ts-sniff.js 依赖');
  }
});
done();
