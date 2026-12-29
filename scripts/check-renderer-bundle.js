'use strict';
/* 首屏打包守卫：
 *   B1 index.bundled.html 存在且首屏 <script src> ≤ 6 个；
 *   B2 首屏 JS 总字节 ≤ 450 KiB；
 *   B3 bundle 与当前 index.html 源码列表逐字节一致（改了源码却忘了 build:renderer 会红）；
 *   B4 bundle 只有一个脚本、不带工具脚本，且静态壳在 bundle 之前。 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const { build, readCoreList, OUT_JS, OUT_HTML, OUT_PRELOAD, OUT_I18N_EN, OUT_I18N_ZH, OUT_CSS, BUDGET_BYTES, CSS_BUDGET_BYTES, MAX_SCRIPTS } = require('./build-renderer');
const { readText } = require('./lib/harness');
const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); console.log('PASS  ' + name); pass++; } catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; } };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

t('B1 index.bundled.html 存在且首屏脚本数不超预算', () => {
  assert.ok(fs.existsSync(OUT_HTML), '缺少 index.bundled.html，先运行 npm run build:renderer');
  assert.ok(fs.existsSync(OUT_JS), '缺少 dist-renderer/core.min.js');
  const html = fs.readFileSync(OUT_HTML, 'utf8');
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(scripts.length >= 1 && scripts.length <= MAX_SCRIPTS, '首屏脚本数 ' + scripts.length + ' 超出预算 ' + MAX_SCRIPTS);
  assert.deepStrictEqual(scripts, ['dist-renderer/core.min.js'], '首屏只应有核心 bundle');
});

t('B2 首屏 JS 字节不超预算', () => {
  const n = fs.statSync(OUT_JS).size;
  assert.ok(n <= BUDGET_BYTES, 'bundle ' + n + ' 字节超出预算 ' + BUDGET_BYTES);
});

t('B3 bundle 与当前源码一致（不是过期产物）', () => {
  const before = fs.readFileSync(OUT_JS);
  const r = build();
  const after = fs.readFileSync(OUT_JS);
  assert.strictEqual(sha(before), sha(after), 'bundle 已过期：源码改了但没重新 build:renderer');
  assert.ok(r.list.length > 0);
});

t('B4 静态壳先于 bundle，且不把工具脚本打进首屏', () => {
  const html = fs.readFileSync(OUT_HTML, 'utf8');
  const shell = html.indexOf('id="boot-shell"');
  const script = html.indexOf('<script src="dist-renderer/core.min.js"');
  assert.ok(shell > 0 && script > shell, '静态壳应在 bundle 之前');
  const list = readCoreList(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'));
  assert.ok(!list.some((p) => p.startsWith('js/tools/') && p !== 'js/tools/i18n.js'), '工具脚本不应进入首屏清单');
});

t('B5 preload.bundle.js 存在、与源码同步且不超预算', () => {
  assert.ok(fs.existsSync(OUT_PRELOAD), '缺少 preload.bundle.js，先运行 npm run build:renderer');
  const before = readText('preload.bundle.js');
  build();
  const after = readText('preload.bundle.js');
  assert.strictEqual(sha(Buffer.from(before)), sha(Buffer.from(after)), 'preload.bundle.js 已过期：改了 preload.js 或依赖但没重新 build:renderer');
  assert.ok(Buffer.byteLength(after) <= 64 * 1024, 'preload.bundle.js ' + Buffer.byteLength(after) + ' 字节超出 64 KiB 预算');
});

t('B6 英文词典分片存在、与源码同步且不进入首屏 bundle', () => {
  assert.ok(fs.existsSync(OUT_I18N_EN), '缺少 dist-renderer/i18n-en.js，先运行 npm run build:renderer');
  const before = readText('dist-renderer/i18n-en.js');
  build();
  const after = readText('dist-renderer/i18n-en.js');
  assert.strictEqual(sha(Buffer.from(before)), sha(Buffer.from(after)), 'dist-renderer/i18n-en.js 已过期：改了词典却没重新 build:renderer');
  const core = readText('dist-renderer/core.min.js');
  const en = after;
  /* 锁的是：打包时把英文半区又打进首屏核心包，首屏白胖 48 KB。 */
  assert.ok(!core.includes('HeHe Toolbox'), '英文词典不应再打进首屏核心包');
  /* 锁的是：拆分脚本把英文半区切丢了，英文用户看不到任何英文文案。 */
  assert.ok(en.includes('HeHe Toolbox'), '英文分片缺少 app.name 等英文词条');
  assert.ok(Buffer.byteLength(en) <= 64 * 1024, '英文词典分片 ' + Buffer.byteLength(en) + ' 字节超出 64 KiB 预算');
});

t('B8 中文词典按首屏拆分：核心包只留核心词条，补充分片与源码同步', () => {
  assert.ok(fs.existsSync(OUT_I18N_ZH), '缺少 dist-renderer/i18n-zh-extra.js，先运行 npm run build:renderer');
  const before = readText('dist-renderer/i18n-zh-extra.js');
  const r = build();
  const after = readText('dist-renderer/i18n-zh-extra.js');
  assert.strictEqual(sha(Buffer.from(before)), sha(Buffer.from(after)), 'dist-renderer/i18n-zh-extra.js 已过期：改了词典却没重新 build:renderer');
  const core = readText('dist-renderer/core.min.js');
  /* 锁的是：中文词典整份又打回首屏核心包，拆包白做。 */
  assert.ok(core.includes('zhSplit'), '核心包缺少中文词典拆分标记');
  assert.ok(after.includes('zhComplete') && after.includes('I18N_DICT'), '中文补充分片缺少词典合并逻辑');
  assert.ok(r.i18nZhCoreKeys >= 120, '首屏中文核心词条数异常偏少：' + r.i18nZhCoreKeys);
  assert.ok(r.i18nZhExtraKeys >= 400, '中文补充分片词条数异常偏少：' + r.i18nZhExtraKeys);
  assert.ok(Buffer.byteLength(after) <= 48 * 1024, '中文词典分片 ' + Buffer.byteLength(after) + ' 字节超出 48 KiB 预算');
});

t('B7 样式包存在、与源码同步、无残留 @import 且不超预算', () => {
  assert.ok(fs.existsSync(OUT_CSS), '缺少 dist-renderer/app.min.css，先运行 npm run build:renderer');
  const before = readText('dist-renderer/app.min.css');
  build();
  const after = readText('dist-renderer/app.min.css');
  assert.strictEqual(sha(Buffer.from(before)), sha(Buffer.from(after)), 'dist-renderer/app.min.css 已过期：改了 CSS 却没重新 build:renderer');
  /* 锁的是：合并样式包时残留 @import，会把单次样式请求重新变成串行多次。 */
  assert.ok(!/@import\b/.test(after), '样式包不应残留 @import（会把一次加载变成串行多次）');
  assert.ok(Buffer.byteLength(after) <= CSS_BUDGET_BYTES, '样式包 ' + Buffer.byteLength(after) + ' 字节超出预算 ' + CSS_BUDGET_BYTES);
  const html = readText('index.bundled.html');
  /* 锁的是：打包后的页面又引用回带 @import 的 css/app.css，样式合并白做。 */
  assert.ok(html.includes('<link rel="stylesheet" href="dist-renderer/app.min.css">'), 'index.bundled.html 应引用合并后的样式包');
  /* 锁的是：页面同时保留新旧两个样式入口，导致样式重复加载或新包缺失也不报错。 */
  assert.ok(!html.includes('<link rel="stylesheet" href="css/app.css">'), 'index.bundled.html 不应继续引用带 @import 的 css/app.css');
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
