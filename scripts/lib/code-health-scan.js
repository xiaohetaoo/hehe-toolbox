'use strict';
/* 全仓代码健康扫描：文件行数与单函数复杂度（与 test-maintainability-ratchets.js 同口径）。
 * 只读源码、不执行；供 check-code-health.js 与单测共用。 */
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');

const ROOT = path.resolve(__dirname, '..', '..');
const MAX_LINES = 800;
const COMPLEXITY_LIMIT = 15;
/* 文件规模按模块类型区分：
 *   · 纯逻辑/库/渲染工具页：800 行；
 *   · IPC 注册入口（ipc/*.js）：多个域共用一个注册器、以分发为主，上限 1600 行；
 *   · 渲染层装配入口（js/app.js）：首屏/启动/事件绑定集中地，上限 1500 行；
 *   · js/i18n-dict.js：纯数据词典（词条不是逻辑），豁免行数上限。
 * 复杂度阈值仍对所有类型统一为 15；类型放宽只针对装配入口，并阻止继续增长。 */
const TYPE_LIMITS = { default: MAX_LINES, ipcEntry: 1600, rendererEntry: 1500, dataDict: Infinity };
function moduleTypeOf(rel) {
  if (rel === 'js/i18n-dict.js') return 'dataDict';
  if (/^ipc\/[^/]+\.js$/.test(rel)) return 'ipcEntry';
  if (rel === 'js/app.js') return 'rendererEntry';
  return 'default';
}
function lineLimitFor(rel) { return TYPE_LIMITS[moduleTypeOf(rel)]; }
/* 接近类型上限的装配入口先纳入基线（只许降不许升），避免「没超标所以能一直长到上限」。 */
const WATCH_LINES = 1200;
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

function walkAst(node, visit) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const c of node) walkAst(c, visit); return; }
  if (typeof node.type === 'string') visit(node);
  for (const k of Object.keys(node)) {
    if (k === 'type' || k === 'start' || k === 'end' || k === 'loc' || k === 'range') continue;
    walkAst(node[k], visit);
  }
}

function functionComplexities(src, rel) {
  let ast;
  try {
    ast = acorn.parse(src, { ecmaVersion: 2022, sourceType: 'script', locations: true, allowHashBang: true });
  } catch (e) {
    throw new Error('解析失败 ' + rel + '：' + e.message);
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

function listCodeFiles(dir = ROOT, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name)) continue;
      listCodeFiles(path.join(dir, ent.name), out);
    } else if (/\.(?:js|css|html)$/.test(ent.name)) {
      out.push(path.join(dir, ent.name));
    }
  }
  return out;
}

function scanAll() {
  const files = [];
  for (const abs of listCodeFiles()) {
    const rel = path.relative(ROOT, abs).split(path.sep).join('/');
    if (SKIP_FILES.has(rel)) continue;
    const src = fs.readFileSync(abs, 'utf8');
    if (!src.trim()) continue;
    const lines = src.split(/\r?\n/).length;
    const fns = abs.endsWith('.js') ? functionComplexities(src, rel) : [];
    const over = fns.filter((f) => f.complexity > COMPLEXITY_LIMIT)
      .sort((a, b) => b.complexity - a.complexity);
    const max = fns.reduce((m, f) => Math.max(m, f.complexity), 0);
    files.push({ file: rel, lines, over, max });
  }
  return files;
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
  ROOT, MAX_LINES, COMPLEXITY_LIMIT, TYPE_LIMITS,
  moduleTypeOf, lineLimitFor, isOverLimit, listCodeFiles, functionComplexities, scanAll, snapshot, compare,
};