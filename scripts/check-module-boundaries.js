'use strict';
/* 依赖边界检查（第三批）：主进程拆分后模块之间只能按层依赖。
 * 规则：
 *   B1 main/* 不再直接 require('electron')——Electron 对象由 main.js 注入，便于脱离 Electron 测试；
 *   B2 ipc/* 不得反向依赖 main/ 或 main.js；
 *   B3 lib/* 不得依赖 ipc/、main/、main.js（lib 是纯逻辑底层）；
 *   B4 main/* 只有 ipc-register.js 允许接线 require('../ipc/...')；
 *   B5 main/*、lib/* 内部不存在相对 require 环。
 * 失败时列出具体边与文件，退出码 1。
 */
const fs = require('fs');
const path = require('path');
const { readSrc } = require('./lib/harness');
const ROOT = path.resolve(__dirname, '..');
const errors = [];
function listJs(dir) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs).filter((n) => n.endsWith('.js')).sort().map((n) => dir + '/' + n);
}
function relTarget(from, req) {
  let t = path.posix.normalize(path.posix.join(path.posix.dirname(from), req));
  if (!t.endsWith('.js')) t += '.js';
  return t;
}
function relativeRequires(file) {
  const s = readSrc(file, { raw: true });
  const out = [];
  for (const m of s.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    const r = m[1];
    if (!r.startsWith('.')) continue;
    out.push({ raw: r, target: relTarget(file, r) });
  }
  return out;
}
const files = [...listJs('main'), ...listJs('ipc'), ...listJs('lib')];
for (const f of files) {
  const src = readSrc(f, { raw: true });
  if (f.startsWith('main/') && /require\(\s*['"]electron['"]\s*\)/.test(src)) errors.push('B1 ' + f + ' 直接 require(electron)，应改为由 main.js 注入');
  for (const { raw, target } of relativeRequires(f)) {
    const up = target === 'main.js' || target.startsWith('main/');
    if (f.startsWith('ipc/') && up) errors.push('B2 ' + f + ' 反向依赖 ' + target + ' (' + raw + ')');
    if (f.startsWith('lib/') && (up || target.startsWith('ipc/'))) errors.push('B3 ' + f + ' 依赖上层 ' + target + ' (' + raw + ')');
    if (f.startsWith('main/') && target.startsWith('ipc/') && target !== 'ipc/ctx.js' && f !== 'main/ipc-register.js') errors.push('B4 ' + f + ' 越过接线层依赖 ' + target);
  }
}
for (const dir of ['main', 'lib']) {
  const nodes = listJs(dir);
  const adj = new Map(nodes.map((f) => [f, relativeRequires(f).map((x) => x.target).filter((t) => nodes.includes(t) && t !== f)]));
  for (const start of nodes) {
    const stack = [[start, [start]]];
    const seen = new Set();
    while (stack.length) {
      const [u, trail] = stack.pop();
      for (const v of adj.get(u) || []) {
        if (v === start) { errors.push('B5 循环依赖：' + trail.concat(start).join(' -> ')); continue; }
        if (seen.has(v) || trail.length > 16) continue;
        seen.add(v);
        stack.push([v, trail.concat(v)]);
      }
    }
  }
}
if (errors.length) {
  console.error('模块边界检查失败（' + errors.length + ' 项）：');
  for (const e of [...new Set(errors)]) console.error('  ' + e);
  process.exit(1);
}
console.log('模块边界检查通过：' + files.length + ' 个文件，无越层依赖与循环依赖');
