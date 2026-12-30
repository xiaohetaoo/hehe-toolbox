'use strict';
/* 生成 docs/README.md 索引。
 *
 * ============ 为什么需要 ============
 * docs/ 有 100+ 个文件、三类子目录，但没有任何索引。
 * 找东西只能靠文件名猜：
 *   · "为什么当初这么设计" → 在 decisions/ 还是 review-round2x.md 里？
 *   · "这个版本改了什么" → release-notes/ 里每个版本一个文件
 *   · "某个库的许可证在哪" → copyright/
 *
 * 这个索引按**问题**组织，而不是按文件名首字母 ——
 * 读者是带着问题来的，不是来浏览目录的。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DOCS = path.join(ROOT, 'docs');
const OUT = path.join(DOCS, 'README.md');

/* ---- 收集 ---- */
function list(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((n) => !n.startsWith('.')).sort();
}

/* 递归列出目录内全部文件（相对 dir 的 posix 路径），
 * 兼容 copyright/ 这类带截图子目录的结构，避免把目录本身当文件列入索引。 */
function listFilesRecursive(dir, base) {
  const b = base || '';
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b2) => a.name.localeCompare(b2.name))) {
    if (e.name.startsWith('.')) continue;
    const rel = b ? b + '/' + e.name : e.name;
    if (e.isDirectory()) out.push(...listFilesRecursive(path.join(dir, e.name), rel));
    else out.push(rel);
  }
  return out;
}

const rootFiles = list(DOCS).filter((n) => n.endsWith('.md') && n !== 'README.md' && n !== '说明.md');
/* 索引头部写的是「本目录共 N 个文件」，要按递归计数：
 * docs 下的 certification / copyright 等目录还有一层子目录，
 * 只数顶层目录会漏掉它们。 */
function countFiles(dir) {
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    n += e.isDirectory() ? countFiles(path.join(dir, e.name)) : 1;
  }
  return n;
}
const subdirs = {};
for (const d of list(DOCS)) {
  const abs = path.join(DOCS, d);
  if (fs.statSync(abs).isDirectory()) subdirs[d] = listFilesRecursive(abs);
}

/* ---- 分类 ---- */
const cat = {
  review: [],      // review-round*.md
  decisions: [],   // decisions/
  releases: [],    // release-notes/
  guides: [],      // 主题文档（非 review）
  copyright: [],   // copyright/
  other: [],
};

for (const f of rootFiles) {
  if (/^review-round/.test(f)) cat.review.push(f);
  else if (/\.md$/.test(f)) cat.guides.push(f);
  else cat.other.push(f);
}
cat.decisions = subdirs['decisions'] || [];
cat.releases = subdirs['release-notes'] || [];
cat.copyright = subdirs['copyright'] || [];
const archivedReviews = (subdirs['archive'] || [])
  .filter((f) => /^reviews\/review-round.*\.md$/.test(f))
  .map((f) => 'archive/' + f);
for (const f of archivedReviews) cat.review.push(f);
for (const [d, files] of Object.entries(subdirs)) {
  if (['decisions', 'release-notes', 'copyright', 'archive'].includes(d)) continue;
  for (const f of files) cat.other.push(d + '/' + f);
}

/* ---- 从文件名/首行推断一句说明 ---- */
function summarize(dir, name) {
  const abs = path.join(dir, name);
  try {
    const src = fs.readFileSync(abs, 'utf8');
    /* 取第一个非标题、非空的正文行 */
    for (const line of src.split(/\r?\n/).slice(0, 25)) {
      const t = line.trim();
      if (!t) continue;
      if (/^#/.test(t)) continue;
      if (/^>/.test(t)) continue;
      if (/^```/.test(t)) continue;
      const clean = t.replace(/^[-*]\s*/, '').replace(/[`*]/g, '').slice(0, 70);
      if (clean.length > 8) return clean;
    }
  } catch (e) { /* ignore */ }
  return '';
}

/* ---- review 轮次的元信息 ---- */
function reviewMeta(name) {
  const abs = path.join(DOCS, name);
  try {
    const src = fs.readFileSync(abs, 'utf8');
    const m = /第\s*(\d+)\s*轮/.exec(src.slice(0, 400));
    return m ? '第 ' + m[1] + ' 轮' : '';
  } catch (e) { return ''; }
}

/* ---- 生成 ---- */
const L = [];
const p = (s) => L.push(s);

p('# docs 索引');
p('');
p('> 本目录共 **' + countFiles(DOCS) + ' 个文件**（含本索引）。');
p('> 按**问题**组织，不按文件名 —— 读者是带着问题来的。');
p('>');
p('> 目录规矩（哪些能放、怎么命名）见 [`说明.md`](%E8%AF%B4%E6%98%8E.md)。');
p('');
p('## 我想知道…');
p('');
p('| 问题 | 去哪看 |');
p('|---|---|');
p('| 这个版本改了什么？ | [`release-notes/`](#发行说明-release-notes)（' + cat.releases.length + ' 个文件） |');
p('| 为什么当初这么设计？ | [`decisions/`](#设计决策-decisions)（' + cat.decisions.length + ' 个文件） |');
p('| 某次深查发现了什么 bug？ | [`archive/reviews/`](#历次深查-review-round)（' + cat.review.length + ' 个文件） |');
p('| 某个第三方库的许可证？ | [`copyright/`](#第三方许可证-copyright)（' + cat.copyright.length + ' 个文件） |');
p('| 加密格式是什么？ | [`encryption-format.md`](encryption-format.md) |');
p('| 还有多少 eslint-disable、为什么留着？ | [`eslint-disable-audit.md`](eslint-disable-audit.md) |');
p('| 怎么提交到微软商店？ | [`store-submission.md`](store-submission.md) 等 |');
p('');

/* ---- 发行说明 ---- */
if (cat.releases.length) {
  p('## 发行说明（release-notes/）');
  p('');
  p('每个版本一个文件，记录该版做了什么、修了什么。');
  p('');
  /* 按版本号倒序 */
  const sorted = cat.releases.slice().sort((a, b) => {
    const va = (a.match(/v?(\d+)\.(\d+)\.(\d+)/) || [0, 0, 0, 0]).slice(1).map(Number);
    const vb = (b.match(/v?(\d+)\.(\d+)\.(\d+)/) || [0, 0, 0, 0]).slice(1).map(Number);
    return (vb[0] - va[0]) || (vb[1] - va[1]) || (vb[2] - va[2]);
  });
  const recent = sorted.slice(0, 15);
  p('| 版本 | 文件 |');
  p('|---|---|');
  for (const f of recent) {
    const v = (f.match(/v?(\d+\.\d+\.\d+)/) || [, f])[1];
    p('| ' + v + ' | [`' + f + '`](release-notes/' + f + ') |');
  }
  if (sorted.length > 15) {
    p('');
    p('（更早的 ' + (sorted.length - 15) + ' 个文件见目录）');
  }
  p('');
}

/* ---- 设计决策 ---- */
if (cat.decisions.length) {
  p('## 设计决策（decisions/）');
  p('');
  p('记录「为什么这样做而不是那样做」。改动这些决定前先读一遍。');
  p('');
  p('| 文件 | 一句话 |');
  p('|---|---|');
  for (const f of cat.decisions) {
    const s = summarize(path.join(DOCS, 'decisions'), f);
    p('| [`' + f + '`](decisions/' + f + ') | ' + (s || '—') + ' |');
  }
  p('');
}

/* ---- 历次深查 ---- */
if (cat.review.length) {
  p('## 历次深查（archive/reviews/）');
  p('');
  p('每一轮针对一个主题做深度审查，记录发现的问题与修法。');
  p('**这些文件是"为什么代码长这样"的证据链** —— 改动相关逻辑前值得一读。');
  p('归档目录另有逐篇摘要索引：[`archive/reviews/README.md`](archive/reviews/README.md)。');
  p('');
  const revs = cat.review.map((f) => ({
    f,
    n: Number((f.match(/\d+/) || [0])[0]),
    meta: reviewMeta(f),
    first: summarize(path.dirname(path.join(DOCS, f)), path.basename(f)),
  })).sort((a, b) => b.n - a.n);

  p('| 轮次 | 文件 | 主题 |');
  p('|---|---|---|');
  for (const r of revs) {
    /* 【这里原来多写了一个反斜杠】生成的是 (\review-round35.md) ——
     * Markdown 会把反斜杠当成转义字符，链接直接失效（27 个全坏）。
     * 正确的相对路径就是文件名本身。 */
    p('| ' + r.n + ' | [`' + path.basename(r.f) + '`](' + encodeURI(r.f) + ') | ' + (r.first || '—') + ' |');
  }
  p('');
}

/* ---- 主题文档 ---- */
if (cat.guides.length) {
  p('## 主题文档');
  p('');
  p('| 文件 | 一句话 |');
  p('|---|---|');
  for (const f of cat.guides) {
    const s = summarize(DOCS, f);
    p('| [`' + f + '`](' + encodeURI(f) + ') | ' + (s || '—') + ' |');
  }
  p('');
}

/* ---- 许可证 ---- */
if (cat.copyright.length) {
  p('## 第三方许可证（copyright/）');
  p('');
  p('本应用打包了以下第三方组件，各自的许可证原文在此。');
  p('商店提交与开源合规都要求保留这些文件。');
  p('');
  for (const f of cat.copyright) {
    p('- [`' + f + '`](copyright/' + encodeURI(f) + ')');
  }
  p('');
}

/* ---- 其他 ---- */
if (cat.other.length) {
  p('## 其他');
  p('');
  for (const f of cat.other.slice(0, 30)) {
    p('- [`' + f + '`](' + encodeURI(f) + ')');
  }
  if (cat.other.length > 30) p('- …共 ' + cat.other.length + ' 个');
  p('');
}

/* ---- 维护说明 ---- */
p('## 怎么维护这个索引');
p('');
p('本文件由 `scripts/gen-docs-index.js` 生成。**不要手改** —— 新增文件后重跑：');
p('');
p('```bash');
p('node scripts/gen-docs-index.js');
p('```');
p('');
p('每个子目录还有自己的 `说明.md`，讲该目录的规矩（哪些能放、怎么命名）。');
p('');

fs.writeFileSync(OUT, L.join('\n'), 'utf8');
console.log('已生成 ' + OUT);
console.log('  ' + L.length + ' 行');
console.log('  发行说明 ' + cat.releases.length + ' / 决策 ' + cat.decisions.length
  + ' / 深查 ' + cat.review.length + ' / 主题 ' + cat.guides.length
  + ' / 许可证 ' + cat.copyright.length);
