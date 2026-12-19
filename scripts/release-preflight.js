#!/usr/bin/env node
'use strict';
/* 发版收尾一条命令：把「发版后要同步的东西」和现有校验串起来。
 *
 * ============ 为什么需要它 ============
 * 每次发版后要手工同步：更新历史.md、hehe-toolbox.md、verify-fixes-in-package.js
 * 的版本检查项、docs/decisions/store-submit-<版本>-prompt.md 里的包大小与
 * SHA-256，然后再跑 dist 新鲜度/商店预检。靠记忆总有漏的时候（0.12.7 的提交
 * 提示里哈希就过期过），所以合并成一条命令：
 *
 *   npm run release:preflight          # 全部检查（同步项 + 静态检查 + 产物/商店预检）
 *   npm run release:preflight -- --docs-only   # 只查文档/清单/哈希同步（秒级）
 *
 * 每一步失败都会列出原因并继续跑完其余步骤，最后统一汇总退出码。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

function escRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function hasVersionToken(text, version) {
  return new RegExp('(?:^|[^\\d.])' + escRe(version) + '(?:[^\\d.]|$)').test(String(text || ''));
}
function readOrNull(p) {
  try { return fs.readFileSync(p, 'utf8'); } catch (e) { return null; }
}
function sha256File(p) {
  const h = crypto.createHash('sha256');
  h.update(fs.readFileSync(p));
  return h.digest('hex').toUpperCase();
}

/** 更新历史.md 首条标题 + hehe-toolbox.md 末条标题都要是当前版本。 */
function checkHistorySync(root, version) {
  const problems = [];
  const hist = path.join(root, '更新历史.md');
  const histText = readOrNull(hist);
  if (histText === null) {
    problems.push('缺 更新历史.md');
  } else {
    const m = /^##\s+(.+)$/m.exec(histText);
    if (!m) problems.push('更新历史.md 顶部没有「## 」记录');
    else if (!hasVersionToken(m[1], version)) problems.push('更新历史.md 顶部记录不是当前版本 ' + version + '：' + m[1].trim().slice(0, 80));
  }
  const log = path.join(root, 'hehe-toolbox.md');
  const logText = readOrNull(log);
  if (logText === null) {
    problems.push('缺 hehe-toolbox.md');
  } else {
    const heads = [...logText.matchAll(/^##\s+(.+)$/gm)].map((x) => x[1]);
    if (!heads.length) problems.push('hehe-toolbox.md 没有「## 」记录');
    else {
      const last = heads[heads.length - 1];
      if (!hasVersionToken(last, version)) problems.push('hehe-toolbox.md 最新记录不是当前版本 ' + version + '：' + last.trim().slice(0, 80));
    }
  }
  return { ok: problems.length === 0, problems };
}

/** package.json / package-lock.json 版本一致，且发行说明存在非空。 */
function checkVersionAndNotes(root, version) {
  const problems = [];
  const pkgText = readOrNull(path.join(root, 'package.json'));
  if (pkgText === null) problems.push('缺 package.json');
  else {
    try {
      const pkg = JSON.parse(pkgText);
      if (pkg.version !== version) problems.push('package.json 版本是 ' + pkg.version + '，不是 ' + version);
    } catch (e) { problems.push('package.json 不是合法 JSON'); }
  }
  const lockText = readOrNull(path.join(root, 'package-lock.json'));
  if (lockText !== null) {
    try {
      const lock = JSON.parse(lockText);
      if (lock.version && lock.version !== version) problems.push('package-lock.json 顶层版本是 ' + lock.version + '，不是 ' + version);
      const rootVer = lock.packages && lock.packages[''] && lock.packages[''].version;
      if (rootVer && rootVer !== version) problems.push('package-lock.json packages[""].version 是 ' + rootVer + '，不是 ' + version);
    } catch (e) { problems.push('package-lock.json 不是合法 JSON'); }
  } else {
    problems.push('缺 package-lock.json');
  }
  const note = path.join(root, 'docs', 'release-notes', 'v' + version + '.md');
  if (!fs.existsSync(note)) problems.push('缺发行说明 docs/release-notes/v' + version + '.md');
  else if (fs.statSync(note).size < 500) problems.push('发行说明过短（' + fs.statSync(note).size + ' 字节）');
  return { ok: problems.length === 0, problems };
}

/** verify-fixes-in-package.js 里必须有当前版本的一组成员（且至少 3 条）。 */
function checkVerifyChecklist(root, version) {
  const problems = [];
  const p = path.join(root, 'scripts', 'verify-fixes-in-package.js');
  const text = readOrNull(p);
  if (text === null) return { ok: false, problems: ['缺 scripts/verify-fixes-in-package.js'], count: 0 };
  const lines = text.split(/\r?\n/);
  const startRe = new RegExp('^\\s*([\'"])' + escRe(version) + '\\1\\s*:\\s*\\[');
  let start = -1;
  for (let i = 0; i < lines.length; i++) if (startRe.test(lines[i])) { start = i; break; }
  if (start === -1) {
    problems.push('scripts/verify-fixes-in-package.js 没有 ' + version + ' 的检查项');
    return { ok: false, problems, count: 0 };
  }
  let count = 0;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\s*([\'"])\d+\.\d+\.\d+\1\s*:/.test(lines[i])) break;
    if (/^\s*\]\s*,?\s*$/.test(lines[i])) break;
    if (/^\s{4}\[/.test(lines[i])) count++;
  }
  if (count < 3) problems.push('scripts/verify-fixes-in-package.js 的 ' + version + ' 检查项只有 ' + count + ' 条（至少 3 条）');
  return { ok: problems.length === 0, problems, count };
}

function findStorePrompt(root, version) {
  const dir = path.join(root, 'docs', 'decisions');
  const exact = path.join(dir, 'store-submit-' + version + '-prompt.md');
  if (fs.existsSync(exact)) return { file: exact, exact: true };
  let others = [];
  try {
    others = fs.readdirSync(dir)
      .filter((f) => /^store-submit-.*-prompt\.md$/.test(f))
      .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
  } catch (e) { others = []; }
  return { file: null, exact: false, latest: others.length ? others[0].f : '' };
}

function findAppx(root, version) {
  const dist = path.join(root, 'dist');
  if (!fs.existsSync(dist)) return null;
  const files = fs.readdirSync(dist).filter((f) => /\.(appx|msix)$/i.test(f) && f.includes(version));
  if (!files.length) return null;
  return path.join(dist, files[0]);
}

/** 商店提交提示里的 appx 字节数与 SHA-256 必须与 dist 现包一致。 */
function checkStorePrompt(root, version) {
  const hit = findStorePrompt(root, version);
  if (!hit.exact) {
    return {
      ok: false,
      problems: ['缺 docs/decisions/store-submit-' + version + '-prompt.md'
        + (hit.latest ? '（最新现有 ' + hit.latest + ' 已过期，需按 ' + version + ' 现包重新生成）' : '')],
    };
  }
  const text = readOrNull(hit.file) || '';
  const problems = [];
  const appx = findAppx(root, version);
  if (!appx) {
    problems.push('dist 里没有 ' + version + ' 的 .appx/.msix 现包，无法核对商店文案哈希');
    return { ok: false, problems };
  }
  const actualSize = fs.statSync(appx).size;
  const actualSha = sha256File(appx);
  const sizeM = /字节数\s*\|\s*\*\*([\d,]+)\s*字节/.exec(text) || /([\d,]+)\s*字节/.exec(text);
  if (!sizeM) problems.push('商店提交提示里找不到「字节数」');
  else {
    const docSize = Number(sizeM[1].replace(/,/g, ''));
    if (docSize !== actualSize) problems.push('商店文案字节数过期：文档 ' + docSize + ' / 现包 ' + actualSize);
  }
  const shaM = /SHA-256\s*\|\s*`?([0-9A-Fa-f]{64})`?/.exec(text) || /\b([0-9A-Fa-f]{64})\b/.exec(text);
  if (!shaM) problems.push('商店提交提示里找不到 64 位 SHA-256');
  else {
    const docSha = shaM[1].toUpperCase();
    if (docSha !== actualSha) problems.push('商店文案 SHA-256 过期：文档 ' + docSha.slice(0, 8) + '… / 现包 ' + actualSha.slice(0, 8) + '…');
  }
  return { ok: problems.length === 0, problems, appx: path.basename(appx), size: actualSize, sha256: actualSha };
}

function runNpm(args, timeout) {
  return spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, {
    cwd: ROOT, encoding: 'utf8', timeout: timeout || 600000, shell: process.platform === 'win32',
  });
}
function runNode(script, timeout) {
  return spawnSync(process.execPath, [path.join(ROOT, script)], {
    cwd: ROOT, encoding: 'utf8', timeout: timeout || 600000,
  });
}
function tailLines(s, n) {
  const lines = String(s || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  return lines.slice(-n).join(' | ').slice(0, 500);
}

function runPreflight(opts) {
  const root = opts && opts.root ? opts.root : ROOT;
  const docsOnly = !!(opts && opts.docsOnly);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const version = pkg.version;
  const results = [];
  const add = (name, ok, detail, problems) => {
    results.push({ name, ok, detail: detail || '', problems: problems || [] });
    console.log((ok ? '  ✓ ' : '  ✗ ') + name + (detail ? '  ' + detail : ''));
    if (!ok) for (const p of (problems || [])) console.log('      · ' + p);
  };

  console.log('=== 发版预检 ' + version + (docsOnly ? '（仅同步项）' : '') + ' ===\n');
  const hs = checkHistorySync(root, version);
  add('更新历史与项目记录已同步', hs.ok, hs.ok ? '' : hs.problems.length + ' 项', hs.problems);
  const vn = checkVersionAndNotes(root, version);
  add('版本一致且发行说明非空', vn.ok, vn.ok ? '' : vn.problems.length + ' 项', vn.problems);
  const vc = checkVerifyChecklist(root, version);
  add('包校验脚本含本版检查项', vc.ok, vc.count ? vc.count + ' 条' : '', vc.problems);
  const sp = checkStorePrompt(root, version);
  add('商店提交文案哈希与现包一致', sp.ok, sp.ok ? sp.appx + ' / ' + sp.sha256.slice(0, 8) + '…' : sp.problems.length + ' 项', sp.problems);

  if (!docsOnly) {
    const steps = [
      ['静态检查（lint/typecheck/断言/棘轮）', () => runNpm(['run', 'release:verify', '--silent'])],
      ['发布就绪与产物新鲜度（release:check）', () => runNode('scripts/check-release-ready.js')],
      ['商店认证预检（check:store）', () => runNode('scripts/check-store-ready.js')],
    ];
    for (const [name, fn] of steps) {
      const r = fn();
      const ok = r.status === 0;
      const out = (r.stdout || '') + (r.stderr || '');
      add(name, ok, ok ? '' : '退出码 ' + r.status, ok ? [] : [tailLines(out, 8)]);
    }
  }

  const pass = results.filter((r) => r.ok).length;
  console.log('\n' + '='.repeat(56));
  console.log('通过 ' + pass + ' / ' + results.length + ' 项');
  if (pass !== results.length) {
    console.log('未通过：' + results.filter((r) => !r.ok).map((r) => r.name).join('；'));
    return 1;
  }
  return 0;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log('用法：node scripts/release-preflight.js [--docs-only]');
    process.exit(0);
  }
  process.exit(runPreflight({ docsOnly: args.includes('--docs-only') }));
}

module.exports = {
  hasVersionToken,
  checkHistorySync,
  checkVersionAndNotes,
  checkVerifyChecklist,
  findStorePrompt,
  findAppx,
  checkStorePrompt,
  runPreflight,
};