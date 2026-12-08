'use strict';
/* 维护性棘轮：只允许变好，不允许悄悄变差。
 *
 * 三类指标：
 *   · 测试里的源码正则断言总量 —— 防止继续用「匹配源码文本」代替行为测试；
 *   · 未标 i18n 的工具页数量 —— 只允许减少；
 *   · 八个巨型文件的行数上限 —— 只允许拆分后下降，不允许继续长胖。
 *
 * 跑 `node scripts/test-maintainability-ratchets.js --write` 重拍基线。
 * 重拍必须出现在 diff 里，评审能看见是哪一个指标被放宽。
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { readSrc } = require('./lib/harness');

const ROOT = path.join(__dirname, '..');
const BASE = path.join(__dirname, 'maintainability-baseline.json');
const GIANT = [
  'main.js', 'js/app.js', 'ipc/dir-acl-links.js', 'ipc/media-ffmpeg.js',
  'ipc/fs-ops.js', 'js/tools/sys-tools.js', 'js/tools/file-tools.js', 'js/ui.js',
];

function walk(dir, out) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out);
    else if (ent.name.endsWith('.js')) out.push(p);
  }
  return out;
}

function measure() {
  const tests = fs.readdirSync(path.join(ROOT, 'scripts'))
    .filter((f) => /^test-.*\.js$/.test(f));
  let sourceAssertions = 0;
  for (const f of tests) {
    const src = readSrc('scripts/' + f, { raw: true });
    sourceAssertions += (src.match(/readSrc\(/g) || []).length;
  }

  const toolFiles = walk(path.join(ROOT, 'js', 'tools'), []);
  let unI18n = 0;
  for (const f of toolFiles) {
    const src = readSrc(path.relative(ROOT, f), { raw: true });
    if (!/register\(\{/.test(src)) continue;
    if (!/i18n:\s*true/.test(src)) unI18n++;
  }

  const files = {};
  for (const rel of GIANT) files[rel] = readSrc(rel, { raw: true }).split(/\r?\n/).length;
  return { sourceAssertions, unI18nTools: unI18n, giantFiles: files };
}

function main() {
  const now = measure();
  if (process.argv.includes('--write')) {
    fs.writeFileSync(BASE, JSON.stringify(now, null, 2) + '\n');
    console.log('已写入 ' + path.relative(ROOT, BASE) + '：' + JSON.stringify(now));
    return;
  }
  const base = require(BASE);
  let failed = 0;
  const t = (name, fn) => {
    try { fn(); console.log('PASS  ' + name); }
    catch (e) { failed++; console.log('FAIL  ' + name + '：' + e.message); }
  };

  t('M1 源码正则断言不再增加', () => {
    assert.ok(now.sourceAssertions <= base.sourceAssertions,
      `readSrc() 从 ${base.sourceAssertions} 增到 ${now.sourceAssertions}；新测试请优先测行为/纯函数`);
  });
  t('M2 未迁移 i18n 的工具页只减不增', () => {
    assert.ok(now.unI18nTools <= base.unI18nTools,
      `未标 i18n 的工具页从 ${base.unI18nTools} 增到 ${now.unI18nTools}`);
  });
  t('M3 巨型文件不再变长', () => {
    for (const rel of GIANT) {
      const max = base.giantFiles[rel];
      assert.ok(now.giantFiles[rel] <= max,
        `${rel} 从 ${max} 行增到 ${now.giantFiles[rel]} 行；请先拆分再继续加功能`);
    }
  });

  if (failed) {
    console.log(`结果: ${failed} 失败`);
    process.exit(1);
  }
  console.log('结果: 3 通过 / 0 失败');
}

main();
