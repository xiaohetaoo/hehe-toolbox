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
 *   npm run release:preflight -- --write-store-prompt --docs-only
 *       # 先按当前 dist/*.appx 自动生成/刷新商店提交文案里的字节数与 SHA-256，再检查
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

function commaNum(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
function pad2(n) { return String(n).padStart(2, '0'); }
function formatLocalTime(d) {
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
    + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
}

/** 按当前 appx 自动生成（或刷新）store-submit-<版本>-prompt.md 的包信息。 */
function writeStorePrompt(root, version) {
  const appx = findAppx(root, version);
  if (!appx) return { ok: false, problems: ['dist 里没有 ' + version + ' 的 .appx/.msix，无法生成商店提交文案'] };
  const size = fs.statSync(appx).size;
  const sha = sha256File(appx);
  const st = fs.statSync(appx);
  const mtime = formatLocalTime(st.mtime);
  const dir = path.join(root, 'docs', 'decisions');
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, 'store-submit-' + version + '-prompt.md');
  let created = false;
  let text = readOrNull(target);
  if (text !== null) {
    const before = text;
    text = text.replace(/(\| 上传文件 \| `)[^`]*(` \|)/, '$1' + appx + '$2');
    /* 【字节数与 MiB 必须一起换】只换数字会留下上一次的「（约 149.13 MiB…）」，
     * 两个值对不上，而 checkStorePrompt 只校验字节数，这种过期会静默通过。 */
    text = text.replace(/(\| 字节数 \| \*\*)[\d,]+ 字节\*\*(?:（约 [^）]*）)?( \|)/,
      '$1' + commaNum(size) + ' 字节**（约 ' + (size / 1048576).toFixed(2) + ' MiB，资源管理器/网页可能显示不同单位）$2');
    text = text.replace(/(\| 本地修改时间 \| )[^|\n]+( \|)/, '$1' + mtime + '（本地时间）$2');
    text = text.replace(/(\| SHA-256 \| `)[0-9A-Fa-f]{64}(` \|)/, '$1' + sha + '$2');
    /* 【发行说明定稿晚于提示词生成时必须同步替换内嵌正文】
     * 旧实现只刷新四个包信息字段：提示词在发行说明定稿前生成时，第二节会永远
     * 留着草稿占位句（0.12.9 就踩过）。这里从 docs/release-notes/v<版本>.md
     * 重新抽取正文，替换「## 二、本次版本变更」到下一个 `---` 之间的内容；
     * 其余章节（提交步骤、授权边界等）原样保留。 */
    const notesPath = path.join(root, 'docs', 'release-notes', 'v' + version + '.md');
    const notes = readOrNull(notesPath);
    if (notes !== null) {
      const marker = '## 二、本次版本变更（来自发行说明）';
      const at = text.indexOf(marker);
      if (at !== -1) {
        const after = at + marker.length;
        const endM = /\r?\n---\r?\n/.exec(text.slice(after));
        if (endM) {
          const notesBody = notes.replace(/^\uFEFF?#.*\r?\n+/, '').trim();
          text = text.slice(0, after) + '\n\n' + notesBody + '\n' + text.slice(after + endM.index);
        }
      }
    }
    if (text === before && !(text.includes(sha) && text.includes(commaNum(size) + ' 字节'))) {
      return { ok: false, problems: ['现有 ' + path.basename(target) + ' 找不到可刷新的包信息字段（上传文件/字节数/本地修改时间/SHA-256）'] };
    }
  } else {
    created = true;
    const pkgText = readOrNull(path.join(root, 'package.json'));
    let pkg = {};
    try { pkg = pkgText ? JSON.parse(pkgText) : {}; } catch (e) { pkg = {}; }
    const b = (pkg.build && pkg.build.appx) || {};
    const hit = findStorePrompt(root, version);
    let pfn = '';
    if (hit.latest) {
      const prev = readOrNull(path.join(dir, hit.latest)) || '';
      const m = /预期包族名称（PFN）\s*\|\s*`?([^`|\s]+)`?/.exec(prev);
      if (m) pfn = m[1];
    }
    const notes = readOrNull(path.join(root, 'docs', 'release-notes', 'v' + version + '.md')) || '';
    const notesBody = notes.replace(/^#.*\r?\n+/, '').trim();
    const now = formatLocalTime(new Date());
    const lines = [
      '# 给 AI 的任务：把 ' + version + ' 提交到微软商店',
      '',
      '> 生成于 ' + now.slice(0, 10) + ' · 由 `npm run release:preflight -- --write-store-prompt` 自动生成。',
      '> 本轮发版版本 **' + version + '**；商店当前线上版本与文案以 Partner Center 页面为准，不要照抄旧版本数值。',
      '',
      '---',
      '',
      '## 一、包信息（本地构建产物实际值，上传后逐项核对）',
      '',
      '| 项 | 值 |',
      '|---|---|',
      '| 上传文件 | `' + appx + '` |',
      '| 注意 | 只上传这一个 `.appx`，**不要**选 `dist` 里的 `.zip`、`.exe` 或 `archive\\` 里的旧包 |',
      '| 字节数 | **' + commaNum(size) + ' 字节**（约 ' + (size / 1048576).toFixed(2) + ' MiB，资源管理器/网页可能显示不同单位） |',
      '| 本地修改时间 | ' + mtime + '（本地时间） |',
      '| SHA-256 | `' + sha + '` |',
      '| 应用名 / DisplayName | 核核工具箱 |',
      '| Identity Name | `' + (b.identityName || '0E3B96CF.609877AA4824A') + '` |',
      '| Identity Version | `' + version + '.0` |',
      '| Publisher | `' + (b.publisher || 'CN=0E67E93B-4CC4-43FA-B144-173855F4BBFC') + '` |',
      '| PublisherDisplayName | ' + (b.publisherDisplayName || '小核桃') + ' |',
      '| 预期包族名称（PFN） | ' + (pfn ? '`' + pfn + '`（以解包 Manifest / Partner Center 为准）' : '以解包 Manifest / Partner Center 为准') + ' |',
      '| 架构 | x64 |',
      '| 设备族 / 最低系统版本 | Windows.Desktop，MinVersion `10.0.17763.0`（Windows 10 1809） |',
      '| 语言声明 | zh-Hans（中文简体）+ en-US（英语美国） |',
      '| 受限能力 | `runFullTrust`（Electron 桌面应用必需，预期有黄色审批警告） |',
      '| 签名 | 未签名（Windows Store 提交包，由商店重新签名，正常） |',
      '',
      '**上传并解析后，只要版本号、Identity、包族名称、架构、MinVersion 任何一项与此处不符，立刻停止并报告开发者**，不要继续保存或提交。',
      '',
      '---',
      '',
      '## 二、本次版本变更（来自发行说明）',
      '',
      notesBody || '（发行说明为空，请以仓库更新历史为准）',
      '',
      '---',
      '',
      '## 三、提交前核对',
      '',
      '1. 在 Partner Center 核对应用、线上版本与商店说明文案（工具数量等若本版有变化，一并更新）。',
      '2. 上传上面的 `.appx`，解析完成后逐项核对第一节表格。',
      '3. 把本版新增功能填入「此版本的新增功能」。',
      '4. 若开发者当轮明确说「只准备、先别提交」，做到提交按钮就绪后停下报告；否则仅在开发者明确允许后点提交认证。登录、验证码、2FA 必须由开发者本人处理。',
      '',
    ];
    text = lines.join('\n');
  }
  fs.writeFileSync(target, text);
  return { ok: true, file: target, created, size, sha256: sha, problems: [] };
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
  if (opts && opts.writeStorePrompt) {
    const wr = writeStorePrompt(root, version);
    add('生成/刷新商店提交文案', wr.ok, wr.ok ? (wr.created ? '新建 ' : '已更新 ') + path.relative(root, wr.file) + ' / ' + wr.sha256.slice(0, 8) + '…' : '', wr.problems);
  }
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
    console.log('用法：node scripts/release-preflight.js [--docs-only] [--write-store-prompt]');
    console.log('  --docs-only           只查文档/清单/哈希同步，不跑静态检查与产物预检');
    console.log('  --write-store-prompt  按 dist 现包自动生成/刷新商店提交文案的包信息');
    process.exit(0);
  }
  process.exit(runPreflight({
    docsOnly: args.includes('--docs-only'),
    writeStorePrompt: args.includes('--write-store-prompt'),
  }));
}

module.exports = {
  hasVersionToken,
  readText: readOrNull,
  checkHistorySync,
  checkVersionAndNotes,
  checkVerifyChecklist,
  findStorePrompt,
  findAppx,
  checkStorePrompt,
  writeStorePrompt,
  runPreflight,
};
