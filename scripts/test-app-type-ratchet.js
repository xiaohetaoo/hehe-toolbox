'use strict';
/* 应用层类型检查棘轮：js/ 与 main.js 目前有大量存量类型噪音，
 * 直接纳入 `npm run typecheck` 会让 CI 永远红。这里用「错误总数基线」
 * 渐进推进：新增错误立即红，修掉错误只降不升。
 *
 * 重拍基线：node scripts/test-app-type-ratchet.js --write
 * 重拍必须出现在 diff 里，评审能看见放行了多少条。
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const BASE = path.join(__dirname, 'app-type-baseline.json');
const TSC = require.resolve('typescript/bin/tsc');

function countErrors() {
  let out;
  try {
    out = execFileSync(process.execPath, [TSC, '-p', path.join(ROOT, 'jsconfig.app.json'), '--pretty', 'false'], {
      encoding: 'utf8', cwd: ROOT, maxBuffer: 64 * 1024 * 1024,
    });
  } catch (e) {
    out = String(e.stdout || '') + String(e.stderr || '');
  }
  const m = out.match(/\berror TS\d+/g) || [];
  return { errors: m.length, sample: out.split(/\r?\n/).filter((l) => /error TS\d+/.test(l)).slice(0, 5) };
}

function main() {
  const now = countErrors();
  if (process.argv.includes('--write')) {
    fs.writeFileSync(BASE, JSON.stringify({ errors: now.errors }, null, 2) + '\n');
    console.log('已写入 ' + path.relative(ROOT, BASE) + '：' + now.errors + ' 条');
    return;
  }
  const base = require(BASE);
  try {
    assert.ok(now.errors <= base.errors,
      `js/main 类型错误从 ${base.errors} 增到 ${now.errors}；先修掉新增的：\n` + now.sample.join('\n'));
    console.log('PASS  M4 应用层类型错误没有增加（' + now.errors + ' / 基线 ' + base.errors + '）');
    if (now.errors < base.errors) {
      console.log('提示：比基线少 ' + (base.errors - now.errors) + ' 条，可以重拍基线把水位降下来');
    }
  } catch (e) {
    console.log('FAIL  M4 应用层类型错误增加：' + e.message);
    process.exit(1);
  }
}

main();
