#!/usr/bin/env node
'use strict';
/* 全仓代码健康棘轮：任何文件行数/函数复杂度只能降不能升。
 * 用法：node scripts/check-code-health.js [--write] */
const fs = require('fs');
const path = require('path');
const scan = require('./lib/code-health-scan');

const BASE = path.join(__dirname, 'code-health-baseline.json');
const files = scan.scanAll();
const snap = scan.snapshot(files);

if (process.argv.includes('--write')) {
  fs.writeFileSync(BASE, JSON.stringify(snap, null, 2) + '\n');
  console.log('已写入 scripts/code-health-baseline.json：' + Object.keys(snap).length + ' 个超标文件');
  process.exit(0);
}

if (!fs.existsSync(BASE)) {
  console.error('缺少基线 scripts/code-health-baseline.json，请先运行 --write 并提交');
  process.exit(1);
}
const baseline = require(BASE);
const { failures, slack } = scan.compare(files, baseline);
const totalLines = files.reduce((n, f) => n + f.lines, 0);
const totalOver = files.reduce((n, f) => n + f.over.length, 0);
console.log('代码健康扫描：' + files.length + ' 个 JS/CSS/HTML 文件 / ' + totalLines + ' 行 / '
  + totalOver + ' 个复杂度>' + scan.COMPLEXITY_LIMIT + ' 的函数 / '
  + Object.keys(snap).length + ' 个超标文件（基线 ' + Object.keys(baseline).length + '）');
if (slack.length) {
  console.log('已改善，可收紧基线：');
  for (const s of slack.slice(0, 30)) console.log('  · ' + s);
}
if (failures.length) {
  console.error('代码健康退步：');
  for (const f of failures) console.error('  ✗ ' + f);
  process.exit(1);
}
console.log('PASS  代码健康棘轮通过（没有新增超标文件或退步）');