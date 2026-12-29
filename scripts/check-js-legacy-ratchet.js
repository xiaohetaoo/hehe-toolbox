'use strict';
/* 防回流门禁：遗留手写运行时 JS 只许减少、不许新增或变长。
 * 已被 TypeScript 编译产物覆盖的输出、生成清单/词典、脚本与构建目录不计入。
 * 更新基线：node scripts/check-js-legacy-ratchet.js --update
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BASE = path.join(__dirname, 'js-legacy-baseline.json');

function builtOutputs() {
  const out = new Set();
  const nodeRoot = path.join(ROOT, 'src-node');
  (function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile() && ent.name.endsWith('.ts') && !ent.name.endsWith('.d.ts')) {
        out.add(path.relative(nodeRoot, full).replace(/\\/g, '/').replace(/\.ts$/, '.js'));
      }
    }
  })(nodeRoot);
  const rendererRoot = path.join(ROOT, 'src-renderer');
  (function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile() && ent.name.endsWith('.ts') && !ent.name.endsWith('.d.ts')) {
        out.add('js/' + path.relative(rendererRoot, full).replace(/\\/g, '/').replace(/\.ts$/, '.js'));
      }
    }
  })(rendererRoot);
  return out;
}

function scan() {
  const built = builtOutputs();
  const files = {};
  const scanDir = (relDir) => {
    const abs = path.join(ROOT, relDir);
    if (!fs.existsSync(abs)) return;
    for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
      const rel = relDir + '/' + ent.name;
      if (ent.isDirectory()) scanDir(rel);
      else if (ent.isFile() && /\.(js|mjs|cjs)$/.test(ent.name) && !built.has(rel)) {
        const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
        files[rel] = text.split(/\r?\n/).length;
      }
    }
  };
  for (const d of ['js', 'lib', 'ipc', 'main', 'cli']) scanDir(d);
  for (const f of ['main.js', 'preload.js']) {
    if (built.has(f)) continue;
    if (fs.existsSync(path.join(ROOT, f))) {
      files[f] = fs.readFileSync(path.join(ROOT, f), 'utf8').split(/\r?\n/).length;
    }
  }
  const sorted = {};
  for (const k of Object.keys(files).sort()) sorted[k] = files[k];
  return sorted;
}

function totals(files) {
  const keys = Object.keys(files);
  return { files: keys.length, lines: keys.reduce((n, k) => n + files[k], 0) };
}

function main() {
  const cur = scan();
  if (process.argv.includes('--update')) {
    const t = totals(cur);
    fs.writeFileSync(BASE, JSON.stringify({
      _comment: '遗留手写运行时 JS 基线，只允许减少。由 scripts/check-js-legacy-ratchet.js --update 生成。',
      totalFiles: t.files,
      totalLines: t.lines,
      files: cur,
    }, null, 2) + '\n');
    console.log('已更新遗留 JS 基线：' + t.files + ' 个文件 / ' + t.lines + ' 行');
    return;
  }
  if (!fs.existsSync(BASE)) {
    console.error('缺少基线 ' + path.basename(BASE) + '，先运行 node scripts/check-js-legacy-ratchet.js --update');
    process.exit(1);
  }
  const base = JSON.parse(fs.readFileSync(BASE, 'utf8'));
  const added = Object.keys(cur).filter((k) => !(k in base.files));
  const grew = Object.keys(cur).filter((k) => k in base.files && cur[k] > base.files[k]);
  if (added.length || grew.length) {
    console.error('遗留手写运行时 JS 出现新增或变长（新运行时模块请直接用 TypeScript）：');
    for (const k of added) console.error('  + ' + k + '（' + cur[k] + ' 行）');
    for (const k of grew) console.error('  ↑ ' + k + '：' + base.files[k] + ' → ' + cur[k] + ' 行');
    process.exit(1);
  }
  const t = totals(cur);
  console.log('PASS  遗留手写运行时 JS 棘轮通过：' + t.files + ' 个文件 / ' + t.lines + ' 行（基线 '
    + base.totalFiles + ' 个文件 / ' + base.totalLines + ' 行，只降不升）');
}

main();