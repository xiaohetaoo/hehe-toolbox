#!/usr/bin/env node
'use strict';
/* 全仓代码健康棘轮：源代码有效行数/函数复杂度只降不升，编译产物作为第二道门禁单独校验。
 * 用法：node scripts/check-code-health.js [--write] */
const fs = require('fs');
const path = require('path');
const scan = require('./lib/code-health-scan');

const BASE = path.join(__dirname, 'code-health-baseline.json');
const files = scan.scanAll();
const snap = scan.snapshot(files);
const runtime = scan.scanRuntime();
const runtimeFail = scan.runtimeFailures(runtime);

if (process.argv.includes('--write')) {
  fs.writeFileSync(BASE, JSON.stringify(snap, null, 2) + '\n');
  console.log('已写入 scripts/code-health-baseline.json：' + Object.keys(snap).length + ' 个超标/观察文件');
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
console.log('代码健康扫描（TS/手写源码主口径）：' + files.length + ' 个文件 / ' + totalLines
  + ' 个有效代码行 / ' + totalOver + ' 个复杂度>' + scan.COMPLEXITY_LIMIT
  + ' 的函数 / ' + Object.keys(snap).length + ' 个超标或观察文件（基线 ' + Object.keys(baseline).length + '）');
const worstRuntime = runtime.slice().sort((a, b) => b.lines - a.lines).slice(0, 5);
console.log('运行时产物第二道门禁：' + runtime.length + ' 个编译 JS / 最大文件 '
  + (worstRuntime[0] ? worstRuntime[0].file + ' ' + worstRuntime[0].lines + ' 行' : '无'));
for (const r of worstRuntime) {
  console.log('  · ' + r.file + '：' + r.lines + ' 行 / 复杂度最高 ' + r.max + ' / 上限 ' + r.limit);
}
if (slack.length) {
  console.log('已改善，可收紧基线：');
  for (const s of slack.slice(0, 30)) console.log('  · ' + s);
}
const allFailures = failures.concat(runtimeFail);
if (allFailures.length) {
  console.error('代码健康退步：');
  for (const f of allFailures) console.error('  ✗ ' + f);
  process.exit(1);
}
console.log('PASS  代码健康棘轮通过（源码主口径无退步，运行时产物第二道门禁通过）');