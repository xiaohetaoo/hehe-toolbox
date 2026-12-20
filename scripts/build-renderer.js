'use strict';
/* 把 index.html 里按顺序列出的首屏核心脚本压成一个 classic bundle。
 * 不改变任何源码文件：index.html 仍是可读的「加载顺序清单」，
 * 打包后的 index.bundled.html 用 bundle 替换全部 <script src>。
 * 只做语法/空白/标识符压缩，不用 ESM 包装 —— 这些文件靠全局 window.* 互相通信，
 * 包成模块作用域会切断 UMD 的 window 分支。 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const esbuild = require('esbuild');
const ROOT = path.resolve(__dirname, '..');
const SRC_HTML = path.join(ROOT, 'index.html');
const OUT_HTML = path.join(ROOT, 'index.bundled.html');
const OUT_DIR = path.join(ROOT, 'dist-renderer');
const OUT_JS = path.join(OUT_DIR, 'core.min.js');
const BUDGET_BYTES = 450 * 1024;   // 首屏 JS 预算：450 KiB
const MAX_SCRIPTS = 6;             // 首屏 <script src> 预算

function readCoreList(html) {
  return [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
}

function build() {
  const html = fs.readFileSync(SRC_HTML, 'utf8');
  const list = readCoreList(html);
  if (!list.length) throw new Error('index.html 里没有找到核心脚本');
  for (const rel of list) {
    if (!fs.existsSync(path.join(ROOT, rel))) throw new Error('核心脚本不存在：' + rel);
  }
  const parts = list.map((rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8'));
  const raw = parts.join('\n;\n');
  const out = esbuild.transformSync(raw, {
    minify: true,
    target: 'es2022',
    charset: 'utf8',
    legalComments: 'none',
  }).code;
  if (!out) throw new Error('esbuild 输出为空');
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const head = '/* 自动生成：node scripts/build-renderer.js；源顺序见 index.html，勿手改 */\n';
  const content = head + out + '\n';
  fs.writeFileSync(OUT_JS, content, 'utf8');

  /* 生成 index.bundled.html：去掉所有首屏 <script src>，在原第一个脚本位置放 bundle。
   * `defer` 让静态壳先参与首帧绘制，解析完 DOM 后再执行核心脚本。 */
  let inserted = false;
  const bundled = html.replace(/[ \t]*<script src="[^"]+"><\/script>\r?\n?/g, (m) => {
    if (inserted) return '';
    inserted = true;
    return '  <script src="dist-renderer/core.min.js" defer></script>\n';
  });
  if (!inserted) throw new Error('生成 index.bundled.html 失败');
  fs.writeFileSync(OUT_HTML, bundled, 'utf8');
  return { list, bytes: Buffer.byteLength(content), rawBytes: Buffer.byteLength(raw), html: bundled };
}

if (require.main === module) {
  try {
    const r = build();
    console.log('首屏核心脚本 ' + r.list.length + ' 个 → dist-renderer/core.min.js '
      + (r.bytes / 1024).toFixed(1) + ' KB（原始 ' + (r.rawBytes / 1024).toFixed(1) + ' KB）');
    console.log('已生成 index.bundled.html；首屏脚本预算 ' + (BUDGET_BYTES / 1024) + ' KB / '
      + MAX_SCRIPTS + ' 个');
    const sha = crypto.createHash('sha256').update(fs.readFileSync(OUT_JS)).digest('hex').slice(0, 12);
    console.log('bundle sha256:' + sha);
  } catch (e) {
    console.error('构建失败：' + (e && e.message || e));
    process.exit(1);
  }
}

module.exports = { build, readCoreList, OUT_JS, OUT_HTML, BUDGET_BYTES, MAX_SCRIPTS };
