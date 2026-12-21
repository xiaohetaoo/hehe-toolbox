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
const SRC_PRELOAD = path.join(ROOT, 'preload.js');
const OUT_PRELOAD = path.join(ROOT, 'preload.bundle.js');
const BUDGET_BYTES = 450 * 1024;   // 首屏 JS 预算：450 KiB
const MAX_SCRIPTS = 6;             // 首屏 <script src> 预算

/* R338：可复现构建不依赖 git 的换行属性。没有 .gitattributes 的旧检出或
 * 外部同步工具仍可能把源码写成 CRLF，而 esbuild 会把输入里的 \r 带进输出，
 * 与仓库中的 LF 产物逐字节比对时被误判为过期。读入后统一归一成 LF，
 * 写入也用 LF —— 与仓库内已提交的三份渲染层产物保持完全一致。 */
const lf = (s) => String(s).replace(/\r\n?/g, '\n');
const readLf = (file) => lf(fs.readFileSync(file, 'utf8'));

function readCoreList(html) {
  return [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
}

function build() {
  const html = readLf(SRC_HTML);
  const list = readCoreList(html);
  if (!list.length) throw new Error('index.html 里没有找到核心脚本');
  for (const rel of list) {
    if (!fs.existsSync(path.join(ROOT, rel))) throw new Error('核心脚本不存在：' + rel);
  }
  const parts = list.map((rel) => readLf(path.join(ROOT, rel)));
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
  fs.writeFileSync(OUT_JS, lf(content), 'utf8');

  /* 生成 index.bundled.html：去掉所有首屏 <script src>，在原第一个脚本位置放 bundle。
   * `defer` 让静态壳先参与首帧绘制，解析完 DOM 后再执行核心脚本。 */
  let inserted = false;
  const bundled = html.replace(/[ \t]*<script src="[^"]+"><\/script>\r?\n?/g, (m) => {
    if (inserted) return '';
    inserted = true;
    return '  <script src="dist-renderer/core.min.js" defer></script>\n';
  });
  if (!inserted) throw new Error('生成 index.bundled.html 失败');
  fs.writeFileSync(OUT_HTML, lf(bundled), 'utf8');

  /* 预加载脚本打进单文件：sandbox:true 的 preload 不能 require 本地模块，
   * 只能 require('electron') 与少量内置模块；把 lib/channels、lib/expr-eval
   * 内联后，所有窗口都可以打开渲染进程沙箱，同时源码 preload.js 保持可读与可测。 */
  const preloadOut = esbuild.buildSync({
    entryPoints: [SRC_PRELOAD],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'es2022',
    external: ['electron'],
    minify: false,
    legalComments: 'none',
    write: false,
    charset: 'utf8',
  });
  const preloadCode = preloadOut.outputFiles && preloadOut.outputFiles[0] && preloadOut.outputFiles[0].text;
  if (!preloadCode) throw new Error('预加载脚本打包输出为空');
  const preloadHead = '/* 自动生成：node scripts/build-renderer.js；源文件 preload.js，勿手改 */\n';
  fs.writeFileSync(OUT_PRELOAD, lf(preloadHead + preloadCode + '\n'), 'utf8');

  return {
    list, bytes: Buffer.byteLength(content), rawBytes: Buffer.byteLength(raw), html: bundled,
    preloadBytes: Buffer.byteLength(preloadCode),
  };
}

if (require.main === module) {
  try {
    const r = build();
    console.log('首屏核心脚本 ' + r.list.length + ' 个 → dist-renderer/core.min.js '
      + (r.bytes / 1024).toFixed(1) + ' KB（原始 ' + (r.rawBytes / 1024).toFixed(1) + ' KB）');
    console.log('已生成 index.bundled.html；首屏脚本预算 ' + (BUDGET_BYTES / 1024) + ' KB / '
      + MAX_SCRIPTS + ' 个');
    console.log('已生成 preload.bundle.js（' + (r.preloadBytes / 1024).toFixed(1) + ' KB），供 sandbox:true 窗口加载');
    const sha = crypto.createHash('sha256').update(fs.readFileSync(OUT_JS)).digest('hex').slice(0, 12);
    console.log('bundle sha256:' + sha);
  } catch (e) {
    console.error('构建失败：' + (e && e.message || e));
    process.exit(1);
  }
}

module.exports = { build, readCoreList, OUT_JS, OUT_HTML, OUT_PRELOAD, BUDGET_BYTES, MAX_SCRIPTS };
