'use strict';
/* 应用层类型检查棘轮：js/ 与 main.js 目前有大量存量类型噪音，
 * 直接纳入 `npm run typecheck` 会让 CI 永远红。这里用「错误总数 + 分文件」
 * 双基线渐进推进：新增错误立即红，修掉错误只降不升。
 *
 * 分文件计数的原因：只看总数会出现「A 文件修了 10 条、B 文件新增 10 条」
 * 仍然绿灯的假象。每个文件都必须不超过自己的水位；新文件出现类型错误
 * 视为 0 基线，不能靠别的文件变好来抵消。
 *
 * 第三方包（node_modules）的 UMD/JS 噪音不算应用层债务，解析时排除；
 * 这不是放水，而是把「我们自己的代码」和「依赖自带的 checkJs 噪音」分开。
 *
 * 重拍基线：node scripts/test-app-type-ratchet.js --write
 * 重拍必须出现在 diff 里，评审能看见放行了多少条。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const BASE = path.join(__dirname, 'app-type-baseline.json');
const TSC = require.resolve('typescript/bin/tsc');

function collectErrors() {
  let out;
  try {
    out = execFileSync(process.execPath, [TSC, '-p', path.join(ROOT, 'jsconfig.app.json'), '--pretty', 'false'], {
      encoding: 'utf8', cwd: ROOT, maxBuffer: 64 * 1024 * 1024,
    });
  } catch (e) {
    out = String(e.stdout || '') + String(e.stderr || '');
  }
  const files = {};
  let total = 0;
  const sample = [];
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^(.+?)\(\d+,\d+\): error TS\d+:/);
    if (!m) continue;
    const file = m[1].replace(/\\/g, '/');
    if (file.startsWith('node_modules/')) continue;
    files[file] = (files[file] || 0) + 1;
    total++;
    if (sample.length < 5) sample.push(line);
  }
  return { total, files, sample };
}

function main() {
  const now = collectErrors();
  if (process.argv.includes('--write')) {
    fs.writeFileSync(BASE, JSON.stringify({ errors: now.total, files: now.files }, null, 2) + '\n');
    console.log('已写入 ' + path.relative(ROOT, BASE) + '：' + now.total + ' 条 / ' + Object.keys(now.files).length + ' 个文件');
    return;
  }
  const base = require(BASE);
  const failures = [];
  if (now.total > base.errors) {
    failures.push(`总数从 ${base.errors} 增到 ${now.total}`);
  }
  for (const [file, count] of Object.entries(now.files)) {
    const allowed = Number(base.files && base.files[file]) || 0;
    if (count > allowed) failures.push(`${file} 从 ${allowed} 增到 ${count}`);
  }
  if (failures.length) {
    console.log('FAIL  M4 应用层类型错误增加：\n' + failures.slice(0, 12).join('\n'));
    if (now.sample.length) console.log('样本：\n' + now.sample.join('\n'));
    process.exit(1);
  }
  console.log(`PASS  M4 应用层类型错误没有增加（${now.total} / 基线 ${base.errors}，${Object.keys(now.files).length} 个文件）`);
  if (now.total < base.errors) {
    console.log('提示：比基线少 ' + (base.errors - now.total) + ' 条，可以重拍基线把水位降下来');
  }
}

main();
