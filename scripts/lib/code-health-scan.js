'use strict';
/* 全仓代码健康扫描：
 *   主口径：以 TypeScript 源 / 手写源码（src-node、src-renderer、未迁移 JS、CSS、HTML）为准，
 *           行数按「有效代码行」计（剥注释、去空行），避免注释排版撑大门禁数字；
 *   第二道门禁：编译后的运行时 JS 按原始行数 + 复杂度单独校验（防生成产物失控），
 *           运行时默认上限 1200 行，ipc 入口 1600，渲染入口 1900，纯词典豁免。
 * 只读源码、不执行；供 check-code-health.js 与单测共用。 */
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');
const ts = require('typescript');
const { stripComments } = require('../../lib/src-scan');

const ROOT = path.resolve(__dirname, '..', '..');
const MAX_LINES = 800;
const COMPLEXITY_LIMIT = 15;
const TYPE_LIMITS = { default: MAX_LINES, ipcEntry: 1600, rendererEntry: 1500, dataDict: Infinity };
const RUNTIME_LIMITS = { default: 1200, ipcEntry: 1600, rendererEntry: 1900, dataDict: Infinity };

function isDataDict(rel) { return rel === 'js/i18n-dict.js' || rel === 'src-renderer/i18n-dict.ts'; }
function isIpcEntry(rel) { return /^ipc\/[^/]+\.js$/.test(rel) || /^src-node\/ipc\/[^/]+\.ts$/.test(rel); }
function isRendererEntry(rel) { return rel === 'js/app.js' || rel === 'src-renderer/app.ts'; }
function moduleTypeOf(rel) {
  if (isDataDict(rel)) return 'dataDict';
  if (isIpcEntry(rel)) return 'ipcEntry';
  if (isRendererEntry(rel)) return 'rendererEntry';
  return 'default';
}
function lineLimitFor(rel) { return TYPE_LIMITS[moduleTypeOf(rel)]; }
function runtimeLimitFor(rel) { return RUNTIME_LIMITS[moduleTypeOf(rel)]; }
/* 接近类型上限的装配入口先纳入基线（只许降不许升），避免「没超标所以能一直长到上限」。 */
const WATCH_LINES = 700;
function isOverLimit(file) {
  return file.lines > lineLimitFor(file.file) || file.over.length > 0;
}
const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'dist-renderer', 'release', 'build',
  'promo', 'docs', 'scripts', 'reports', 'coverage', 'store-assets', 'assets', 'installer',
]);
const FUNCTION_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const SKIP_FILES = new Set(['preload.bundle.js', 'index.bundled.html']);
const BRANCH_TYPES = new Set([
  'IfStatement', 'ConditionalExpression', 'LogicalExpression',
  'ForStatement', 'ForInStatement', 'ForOfStatement',
  'WhileStatement', 'DoWhileStatement', 'CatchClause', 'AssignmentPattern',
]);

/* 编译产物 JS → 对应的 TypeScript 源（存在即视为生成物，不进入主口径重复计数）。 */
function tsSourceFor(rel) {
  if (!rel.endsWith('.js')) return null;
  let candidate = null;
  if (rel === 'main.js') candidate = 'src-node/main.ts';
  else if (rel === 'preload.js') candidate = 'src-node/preload.ts';
  else if (rel.startsWith('lib/') || rel.startsWith('ipc/') || rel.startsWith('main/') || rel.startsWith('cli/')) {
    candidate = 'src-node/' + rel.replace(/\.js$/, '.ts');
  } else if (rel.startsWith('js/')) {
    candidate = 'src-renderer/' + rel.slice(3).replace(/\.js$/, '.ts');
  }
  if (!candidate) return null;
  return fs.existsSync(path.join(ROOT, candidate)) ? candidate : null;
}

function walkAst(node, visit) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const c of node) walkAst(c, visit); return; }
  if (typeof node.type === 'string') visit(node);
  for (const k of Object.keys(node)) {
    if (k === 'type' || k === 'start' || k === 'end' || k === 'loc' || k === 'range') continue;
    walkAst(node[k], visit);
  }
}

function transpileTs(src, rel) {
  const out = ts.transpileModule(src, {
    fileName: rel,
    reportDiagnostics: false,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      removeComments: true,
      newLine: ts.NewLineKind.LineFeed,
    },
  });
  return out.outputText;
}

function functionComplexities(src, rel) {
  const code = rel.endsWith('.ts') ? transpileTs(src, rel) : src;
  let ast;
  try {
    ast = acorn.parse(code, { ecmaVersion: 2022, sourceType: 'script', locations: true, allowHashBang: true });
  } catch (e) {
    try {
      ast = acorn.parse(code, { ecmaVersion: 2022, sourceType: 'module', locations: true, allowHashBang: true });
    } catch (e2) {
      throw new Error('解析失败 ' + rel + '：' + e.message);
    }
  }
  const out = [];
  walkAst(ast, (node) => {
    if (!FUNCTION_TYPES.has(node.type)) return;
    let complexity = 1;
    const visit = (n) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { for (const c of n) visit(c); return; }
      if (typeof n.type === 'string') {
        if (FUNCTION_TYPES.has(n.type) && n !== node) {
          for (const p of n.params || []) visit(p);
          return;
        }
        if (BRANCH_TYPES.has(n.type)) complexity++;
        if (n.type === 'SwitchCase' && n.test) complexity++;
      }
      for (const k of Object.keys(n)) {
        if (k === 'type' || k === 'start' || k === 'end' || k === 'loc' || k === 'range') continue;
        visit(n[k]);
      }
    };
    for (const p of node.params || []) visit(p);
    visit(node.body);
    const name = node.id && node.id.name
      ? node.id.name
      : '(匿名@' + (node.loc ? node.loc.start.line : 0) + ')';
    out.push({ name, line: node.loc ? node.loc.start.line : 0, complexity });
  });
  return out;
}

function effectiveLineCount(src, rel) {
  const body = /\.[cm]?[jt]s$/.test(rel) ? stripComments(src) : src;
  return body.split(/\r?\n/).filter((l) => l.trim()).length;
}

function listCodeFiles(dir = ROOT, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.isDirectory()) {
      /* 测试运行时会创建 .tmp-testrun-* 仓库副本；临时目录不是项目源码，
       * 并发跑发版门禁时若扫描进来会把工具页副本误判为新增超标文件。 */
      if (SKIP_DIRS.has(ent.name) || /^\.tmp-/.test(ent.name)) continue;
      listCodeFiles(path.join(dir, ent.name), out);
    } else if (/\.(?:js|css|html)$/.test(ent.name)) {
      out.push(path.join(dir, ent.name));
    }
  }
  return out;
}

function listTsFiles(dir = ROOT, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name) || /^\.tmp-/.test(ent.name)) continue;
      listTsFiles(path.join(dir, ent.name), out);
    } else if (ent.name.endsWith('.ts') && !ent.name.endsWith('.d.ts')) {
      out.push(path.join(dir, ent.name));
    }
  }
  return out;
}

/* 主口径文件：全部 TS 源 + 没有 TS 源的手写 JS/CSS/HTML。 */
function listSourceFiles() {
  const out = [];
  for (const abs of listTsFiles()) out.push(path.relative(ROOT, abs).split(path.sep).join('/'));
  for (const abs of listCodeFiles()) {
    const rel = path.relative(ROOT, abs).split(path.sep).join('/');
    if (SKIP_FILES.has(rel)) continue;
    if (rel.endsWith('.js') && tsSourceFor(rel)) continue;
    out.push(rel);
  }
  return out.sort();
}

/* 编译产物文件：只含由 TS 编译生成的运行时 JS。 */
function listRuntimeFiles() {
  const out = [];
  for (const abs of listCodeFiles()) {
    const rel = path.relative(ROOT, abs).split(path.sep).join('/');
    if (SKIP_FILES.has(rel)) continue;
    if (rel.endsWith('.js') && tsSourceFor(rel)) out.push(rel);
  }
  return out.sort();
}

function scanOne(rel, mode) {
  const abs = path.join(ROOT, rel);
  const src = fs.readFileSync(abs, 'utf8');
  if (!src.trim()) return null;
  const lines = mode === 'runtime' ? src.split(/\r?\n/).length : effectiveLineCount(src, rel);
  const isJs = /\.[cm]?[jt]s$/.test(rel);
  const fns = isJs ? functionComplexities(src, rel) : [];
  const over = fns.filter((f) => f.complexity > COMPLEXITY_LIMIT)
    .sort((a, b) => b.complexity - a.complexity);
  const max = fns.reduce((m, f) => Math.max(m, f.complexity), 0);
  return { file: rel, lines, over, max };
}

function scanAll() {
  const files = [];
  for (const rel of listSourceFiles()) {
    const rec = scanOne(rel, 'source');
    if (rec) files.push(rec);
  }
  return files;
}

function scanRuntime() {
  const files = [];
  for (const rel of listRuntimeFiles()) {
    const rec = scanOne(rel, 'runtime');
    if (!rec) continue;
    rec.limit = runtimeLimitFor(rel);
    files.push(rec);
  }
  return files;
}

function runtimeFailures(files = scanRuntime()) {
  const failures = [];
  for (const f of files) {
    if (f.lines > f.limit) {
      failures.push(f.file + ' 编译产物 ' + f.lines + ' 行超出运行时上限 ' + f.limit);
    }
    if (f.over.length > 0) {
      failures.push(f.file + ' 编译产物有 ' + f.over.length + ' 个复杂度>' + COMPLEXITY_LIMIT + ' 的函数（最高 ' + f.max + '）');
    }
  }
  return failures;
}

function snapshot(files = scanAll()) {
  const out = {};
  for (const f of files) {
    const watched = moduleTypeOf(f.file) !== 'dataDict' && f.lines > WATCH_LINES;
    if (isOverLimit(f) || watched) {
      out[f.file] = { lines: f.lines, over: f.over.length, max: f.max };
    }
  }
  return out;
}

function compare(files, baseline) {
  const failures = [];
  const slack = [];
  const seen = new Set();
  for (const f of files) {
    seen.add(f.file);
    const b = baseline[f.file];
    const limit = lineLimitFor(f.file);
    const over = isOverLimit(f);
    if (!b) {
      if (over) {
        failures.push(f.file + ' 不在基线中，但已超标：' + f.lines + ' 行（' + moduleTypeOf(f.file)
          + ' 上限 ' + (Number.isFinite(limit) ? limit : '豁免') + '）/ '
          + f.over.length + ' 个复杂度>' + COMPLEXITY_LIMIT + ' 的函数');
      }
      continue;
    }
    if (f.lines > b.lines) failures.push(f.file + ' 行数从 ' + b.lines + ' 增到 ' + f.lines + '（' + moduleTypeOf(f.file) + ' 上限 ' + limit + '）');
    if (f.over.length > b.over) {
      failures.push(f.file + ' 复杂度>' + COMPLEXITY_LIMIT + ' 的函数从 ' + b.over
        + ' 个增到 ' + f.over.length + ' 个');
    }
    if (f.max > b.max) failures.push(f.file + ' 最高复杂度从 ' + b.max + ' 升到 ' + f.max);
    if (f.lines < b.lines || f.over.length < b.over || f.max < b.max) {
      slack.push(f.file + ' 已改善：' + b.lines + '→' + f.lines + ' 行，'
        + b.over + '→' + f.over.length + ' 个超标函数，最高 ' + b.max + '→' + f.max);
    }
  }
  for (const file of Object.keys(baseline)) {
    if (!seen.has(file)) slack.push(file + ' 已不存在或不再超标，可从基线移除');
  }
  return { failures, slack };
}

module.exports = {
  ROOT, MAX_LINES, COMPLEXITY_LIMIT, TYPE_LIMITS, RUNTIME_LIMITS,
  moduleTypeOf, lineLimitFor, runtimeLimitFor, isOverLimit, tsSourceFor,
  listCodeFiles, listSourceFiles, listRuntimeFiles,
  effectiveLineCount, functionComplexities, scanAll, scanRuntime, runtimeFailures, snapshot, compare,
};