'use strict';
/* 可复现构建验证：
 * 1) 对提交中的渲染层构建产物计算哈希；
 * 2) 连续运行两次 build-renderer.js，确认两次输出逐字节一致；
 * 3) 用固定 SOURCE_DATE_EPOCH 连续生成两份 SBOM，确认逐字节一致。
 * 任一步不一致即失败。报告写到 dist/reproducible-build.json（无时间戳，可重复生成）。
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const { buildManifest, diffManifests, manifestEquals, sha256File } = require('./lib/repro-manifest');

const ROOT = path.resolve(__dirname, '..');
const BUNDLE_FILES = ['index.bundled.html', 'dist-renderer/core.min.js', 'dist-renderer/i18n-en.js', 'dist-renderer/i18n-zh-extra.js', 'dist-renderer/app.min.css', 'preload.bundle.js'];
const SBOM_EPOCH = '1700000000';

function runBuild() {
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-renderer.js')], {
    cwd: ROOT, stdio: 'pipe', timeout: 120000,
  });
}

function genSbom(outPath) {
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'generate-sbom.js'), '--out', outPath], {
    cwd: ROOT, env: Object.assign({}, process.env, { SOURCE_DATE_EPOCH: SBOM_EPOCH }),
    stdio: 'pipe', timeout: 120000,
  });
}

function main() {
  const errors = [];
  const before = buildManifest(ROOT, BUNDLE_FILES);
  runBuild();
  const first = buildManifest(ROOT, BUNDLE_FILES);
  runBuild();
  const second = buildManifest(ROOT, BUNDLE_FILES);
  if (!manifestEquals(first, second)) {
    errors.push('渲染层两次构建不一致：' + diffManifests(first, second).join('；'));
  }
  if (!manifestEquals(before, first)) {
    errors.push('已提交的渲染层产物与最新源码不一致，请运行 node scripts/build-renderer.js 并提交：'
      + diffManifests(before, first).join('；'));
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'repro-sbom-'));
  let sbomA = '', sbomB = '';
  try {
    const p1 = path.join(tmp, 'a.json'), p2 = path.join(tmp, 'b.json');
    genSbom(p1);
    genSbom(p2);
    sbomA = sha256File(p1);
    sbomB = sha256File(p2);
    if (sbomA !== sbomB) errors.push('SBOM 两次生成不一致：' + sbomA + ' vs ' + sbomB);
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }
  const report = {
    schemaVersion: 1,
    renderer: { aggregate: first.aggregate, files: first.files },
    sbom: { sourceDateEpoch: SBOM_EPOCH, sha256: sbomA },
    reproducible: errors.length === 0,
  };
  const outPath = path.join(ROOT, 'dist', 'reproducible-build.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  if (errors.length) {
    for (const e of errors) console.error('FAIL  ' + e);
    process.exitCode = 1;
    return;
  }
  console.log('PASS  可复现构建：渲染层 2 次一致（' + first.aggregate.slice(0, 12) + '），SBOM 2 次一致（' + sbomA.slice(0, 12) + '）');
}

if (require.main === module) main();

module.exports = { BUNDLE_FILES, SBOM_EPOCH };