'use strict';
/* 修正后的域可拆性评估：把「依赖复杂度」计入评分。
 *
 * ============ 上一版漏了什么 ============
 * 只数了「可变状态」和「是否交错」，没数**依赖总数**。
 * 结果 app/window/store 被排到第二高（分数 235），真拆时冒出 19 个未定义
 * 依赖（14 个是跨模块状态）—— 它是应用骨架，与所有域都耦合。
 *
 * ============ 本版评分要点 ============
 *   · 行数：越大越值得拆（正分）
 *   · 依赖数：每多一个扣分（负分，权重较高）
 *   · 可变状态：每多一个重扣（要 ref 包装）
 *   · 是否含其他域注册调用：边界风险，重扣
 *   · 未知依赖（既不是 electron 也不是本项目跨域状态的）：直接判定不可拆
 *
 * 结论用三档：
 *   ✅ 值得拆   分数 > 60 且 未知依赖 = 0
 *   ⚠️ 谨慎     分数 0~60 或 依赖 15~20
 *   ❌ 不建议   分数 < 0 或 未知依赖 > 0 或 依赖 > 20
 */
const fs = require('fs');
const espree = require('espree');

const ROOT = 'D:/zcode/hehe';
const src = fs.readFileSync(ROOT + '/main.js', 'utf8');
const ast = espree.parse(src, { ecmaVersion: 'latest', sourceType: 'script', range: true, loc: true, comment: true });

/* Electron 与 node 内建（可直接 require） */
const KNOWN_LIBS = new Set([
  'app', 'BrowserWindow', 'dialog', 'shell', 'screen', 'ipcMain', 'clipboard',
  'nativeImage', 'Menu', 'session', 'Notification', 'globalShortcut', 'Tray',
  'powerMonitor', 'desktopCapturer', 'nativeTheme',
  'path', 'fs', 'fsp', 'os', 'crypto', 'net', 'http', 'https', 'child_process',
  'URL', 'Buffer', 'process',
]);

const marks = [];
for (const c of ast.comments || []) {
  const t = src.slice(c.start, c.end);
  const m = /={3,}\s*IPC:\s*(.+?)\s*={3,}/.exec(t);
  if (m) marks.push({ name: m[1].replace(/\s+/g, ' ').trim(), start: c.start, end: c.end });
}
function domainOf(pos) {
  let cur = null;
  for (const d of marks) { if (d.end <= pos) cur = d; else break; }
  return cur;
}

/* 已拆的域（只剩注册调用）*/
const SPLIT = /require\('\.\/ipc\/[\w-]+'\)/;

const rows = [];
const byDomain = new Map();
for (const node of ast.body) {
  const d = domainOf(node.start);
  if (!d) continue;
  if (!byDomain.has(d.name)) byDomain.set(d.name, []);
  byDomain.get(d.name).push(node);
}

for (const [name, nodes] of byDomain) {
  const seg = src.slice(nodes[0].start, nodes[nodes.length - 1].end);
  if (nodes.length <= 3 && SPLIT.test(seg)) continue;   // 已拆

  const lo = nodes[0].start, hi = nodes[nodes.length - 1].end;
  const bodySrc = src.slice(lo, hi);
  const lines = bodySrc.split('\n').length;

  /* 域内定义 */
  const local = new Set();
  for (const n of nodes) {
    if (n.type === 'FunctionDeclaration' && n.id) local.add(n.id.name);
    if (n.type === 'VariableDeclaration') for (const d of n.declarations) if (d.id && d.id.name) local.add(d.id.name);
  }
  /* 域内局部变量（粗略但够用） */
  for (const m of bodySrc.matchAll(/(?:const|let|var|function)\s+([A-Za-z_$][\w$]*)/g)) local.add(m[1]);
  for (const m of bodySrc.matchAll(/\(([^)]*)\)\s*(?:=>|\{)/g)) {
    for (const p of m[1].split(',')) {
      const k = p.trim().split('=')[0].trim().replace(/^\.\.\./, '');
      if (/^[A-Za-z_$][\w$]*$/.test(k)) local.add(k);
    }
  }

  /* main.js 顶层定义 */
  const topNames = new Set();
  const mutableNames = new Set();
  for (const n of ast.body) {
    let nm = null;
    if (n.type === 'FunctionDeclaration' && n.id) nm = n.id.name;
    else if (n.type === 'VariableDeclaration' && n.declarations[0] && n.declarations[0].id) nm = n.declarations[0].id.name;
    if (!nm) continue;
    topNames.add(nm);
    if (n.kind === 'let' || n.kind === 'var') mutableNames.add(nm);
  }

  const deps = [], mutable = [], unknown = [];
  for (const nm of topNames) {
    if (local.has(nm)) continue;
    if (!new RegExp('(?:^|[^.\\w$\'"`])' + nm.replace(/\$/g, '\\$') + '(?![\\w$])').test(bodySrc)) continue;
    deps.push(nm);
    if (mutableNames.has(nm)) mutable.push(nm);
  }
  /* 域内用到但 main.js 顶层也没定义的（可能是 require 进来的，或全局）*/
  for (const m of bodySrc.matchAll(/(?:^|[^.\w$'"`])([A-Za-z_$][\w$]*)\(/g)) {
    const nm = m[1];
    if (local.has(nm) || topNames.has(nm) || KNOWN_LIBS.has(nm)) continue;
    if (['if', 'for', 'while', 'switch', 'catch', 'return', 'typeof', 'new', 'function', 'await'].includes(nm)) continue;
    if (!unknown.includes(nm)) unknown.push(nm);
  }

  const handleCount = nodes.filter((n) =>
    n.type === 'ExpressionStatement' && n.expression.type === 'CallExpression' &&
    n.expression.callee.type === 'Identifier' && n.expression.callee.name === 'handle').length;

  /* 评分 */
  let score = lines - deps.length * 4 - mutable.length * 30 - unknown.length * 25;
  if (SPLIT.test(bodySrc)) score -= 150;

  let verdict;
  if (unknown.length > 0 || deps.length > 20 || score < 0) verdict = '❌ 不建议';
  else if (deps.length > 15 || score < 60) verdict = '⚠️ 谨慎';
  else verdict = '✅ 值得拆';

  rows.push({ name, lines, handles: handleCount, deps: deps.length, mutable: mutable.length,
    unknown: unknown.length, score, verdict, unknownNames: unknown.slice(0, 5), mutableNames: mutable });
}

rows.sort((a, b) => b.score - a.score);

console.log('结论   分数  行数  handle  依赖  可变  未知  域名');
console.log('-'.repeat(86));
for (const r of rows) {
  console.log(
    r.verdict.padEnd(8) +
    String(r.score).padStart(4) + '  ' +
    String(r.lines).padStart(4) + '  ' +
    String(r.handles).padStart(6) + '  ' +
    String(r.deps).padStart(4) + '  ' +
    String(r.mutable).padStart(4) + '  ' +
    String(r.unknown).padStart(4) + '  ' + r.name
  );
}

console.log('\n=== ✅ 值得拆的 ===');
const ok = rows.filter((r) => r.verdict.startsWith('✅'));
if (!ok.length) console.log('  无');
ok.forEach((r) => {
  console.log('\n' + r.name + '（' + r.lines + ' 行，' + r.handles + ' 通道）');
  if (r.mutableNames.length) console.log('  可变状态：' + r.mutableNames.join(', '));
  console.log('  评分 ' + r.score);
});
