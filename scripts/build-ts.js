'use strict';
/* Node 侧 TypeScript 源（src-node/）与渲染层 TypeScript 源（src-renderer/）编译到原来的运行路径。
 *
 * 约定：
 *   src-node/lib/foo.ts  -> lib/foo.js
 *   src-node/ipc/foo.ts  -> ipc/foo.js
 *   src-node/main/foo.ts -> main/foo.js
 *   src-renderer/foo.ts   -> js/foo.js（IIFE 浏览器脚本，不包 UMD）
 * 双用模块（浏览器 <script> 与 Node require 共用）在 scripts/ts-umd.json 登记全局名，
 * 产物外层补 UMD 壳；其余模块直接输出 CommonJS。
 * 类型检查由 tsc -p tsconfig.node.json 负责（本脚本只做转译，不替代类型检查）。
 */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src-node');
const RENDERER_SRC = path.join(ROOT, 'src-renderer');
const RENDERER_OUT = path.join(ROOT, 'js');
const UMD_FILE = path.join(__dirname, 'ts-umd.json');

function readUmdMap() {
  try { return JSON.parse(fs.readFileSync(UMD_FILE, 'utf8')); } catch (e) { return {}; }
}

function listTs(dir, out) {
  out = out || [];
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) listTs(full, out);
    else if (ent.isFile() && ent.name.endsWith('.ts') && !ent.name.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

function toPosix(p) { return p.replace(/\\/g, '/'); }

function normalizeNewlines(s) { return String(s).replace(/\r\n?/g, '\n'); }

function wrapUmd(code, globalName) {
  return '\'use strict\';\n' +
    '/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */\n' +
    '(function (root, factory) {\n' +
    '  const api = factory();\n' +
    '  if (typeof module === \'object\' && module.exports) module.exports = api;\n' +
    '  if (root) root[' + JSON.stringify(globalName) + '] = api;\n' +
    '})(typeof globalThis !== \'undefined\' ? globalThis : this, function () {\n' +
    '  const exports = {};\n' +
    normalizeNewlines(code).split('\n').map((l) => (l ? '  ' + l : l)).join('\n') + '\n' +
    '  return exports;\n' +
    '});\n';
}

/* 工具清单由生成器按“每行一个 JSON 对象”输出，TS 打印器会给对象补空格导致体积膨胀；
 * 这里把纯 JSON 对象行重新压紧，保持运行时清单体积与生成器约定一致。 */
function compactJsonObjectLines(code) {
  return code.split('\n').map((line) => {
    const m = /^\s*(\{.*\})(,?)$/.exec(line);
    if (!m) return line;
    try {
      return '  ' + JSON.stringify(JSON.parse(m[1])) + m[2];
    } catch (e) {
      return line;
    }
  }).join('\n');
}

function buildOne(file, umdMap, write, opts) {
  const renderer = !!(opts && opts.renderer);
  const baseSrc = renderer ? RENDERER_SRC : SRC;
  const relSrc = toPosix(path.relative(baseSrc, file));
  const relOut = renderer ? 'js/' + relSrc.replace(/\.ts$/, '.js') : relSrc.replace(/\.ts$/, '.js');
  const outFile = renderer ? path.join(RENDERER_OUT, relSrc.replace(/\.ts$/, '.js')) : path.join(ROOT, relOut);
  const src = fs.readFileSync(file, 'utf8');
  const out = ts.transpileModule(src, {
    fileName: file,
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
      removeComments: false,
      newLine: ts.NewLineKind.LineFeed,
    },
  });
  if (out.diagnostics && out.diagnostics.length) {
    const msgs = out.diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('\n');
    throw new Error('转译失败 ' + relSrc + ':\n' + msgs);
  }
  let code = normalizeNewlines(out.outputText);
  if (renderer && relSrc === 'tool-manifest.ts') code = compactJsonObjectLines(code);
  const globalName = renderer ? null : umdMap[relSrc];
  if (globalName) code = wrapUmd(code, globalName);
  code = normalizeNewlines(code);
  if (write) {
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, code, 'utf8');
  }
  return { relSrc, relOut, outFile, code };
}

function main() {
  const check = process.argv.includes('--check');
  const umdMap = readUmdMap();
  const files = listTs(SRC).sort();
  const rendererFiles = listTs(RENDERER_SRC).sort();
  if (!files.length) {
    console.error('没有找到 src-node/**/*.ts');
    process.exit(1);
  }
  const stale = [];
  const jobs = files.map((f) => ({ f, renderer: false })).concat(rendererFiles.map((f) => ({ f, renderer: true })));
  for (const job of jobs) {
    const r = buildOne(job.f, umdMap, !check, { renderer: job.renderer });
    if (check) {
      let cur = '';
      try { cur = normalizeNewlines(fs.readFileSync(r.outFile, 'utf8')); } catch (e) {}
      if (cur !== r.code) stale.push(r.relOut);
    }
  }
  if (check) {
    if (stale.length) {
      console.error('TypeScript 编译产物与源码不一致，请运行 npm run build:ts：');
      for (const s of stale) console.error('  · ' + s);
      process.exit(1);
    }
    console.log('PASS  TypeScript 产物与源码一致（' + files.length + ' 个 Node 模块 + ' + rendererFiles.length + ' 个渲染层模块）');
    return;
  }
  console.log('已编译 ' + files.length + ' 个 Node TypeScript 模块与 ' + rendererFiles.length + ' 个渲染层模块到运行路径');
  for (const f of files) {
    const relSrc = toPosix(path.relative(SRC, f));
    const globalName = umdMap[relSrc];
    console.log('  ' + relSrc.replace(/\.ts$/, '.js') + (globalName ? '  (UMD ' + globalName + ')' : '  (CJS)'));
  }
  for (const f of rendererFiles) {
    console.log('  js/' + toPosix(path.relative(RENDERER_SRC, f)).replace(/\.ts$/, '.js') + '  (Renderer)');
  }
}

if (require.main === module) main();

module.exports = { listTs, buildOne, wrapUmd, readUmdMap };