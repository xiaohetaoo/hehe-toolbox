'use strict';
/* 发行说明读取：设置 → 关于 → 更新历史的数据源。
 *
 * 【为什么不在渲染层内置一份更新历史】
 * 版本号、标题和正文本来就在 docs/release-notes/vX.Y.Z.md 里。再维护一份
 * 手写 JSON，发版时一定会出现「代码里 0.10.10、历史里还停在 0.10.9」。
 * 这里只做只读解析：列表只回版本号/标题/摘要，点开某一版才读正文，
 * 避免设置页一打开就把 50 多份 Markdown 全塞进 IPC。
 *
 * 【路径安全】renderer 只能传版本号，不能传路径。read() 先用严格正则
 * 校验版本号，再拼成 v<version>.md；任何 ../、斜杠、空字节都会在拼路径
 * 之前被拒绝。
 */

const fs = require('fs');
const path = require('path');

const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-(\d+))?$/;
const FILE_RE = /^v?(\d+\.\d+\.\d+(?:-\d+)?)\.md$/;

function parseVersion(value) {
  const m = VERSION_RE.exec(String(value || '').replace(/\.md$/i, ''));
  if (!m) return null;
  const version = m[1] + '.' + m[2] + '.' + m[3] + (m[4] ? '-' + m[4] : '');
  return {
    version,
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] ? Number(m[4]) : null,
  };
}

/* 语义化比较：0.8.0 比 0.8.0-1 新；0.10.9 比 0.9.10 新。
 * 返回 -1 / 0 / 1，供 sort 使用。 */
function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return String(a).localeCompare(String(b));
  for (const k of ['major', 'minor', 'patch']) {
    if (pa[k] !== pb[k]) return pa[k] < pb[k] ? -1 : 1;
  }
  if (pa.pre === null && pb.pre !== null) return 1;
  if (pa.pre !== null && pb.pre === null) return -1;
  if (pa.pre !== pb.pre) return (pa.pre || 0) < (pb.pre || 0) ? -1 : 1;
  return 0;
}

function cleanInline(text) {
  return String(text || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[`*_~]/g, '')
    .replace(/^>\s?/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/* 一级标题里通常写成「# v0.5.0 —— 新增视频裁剪」；0.10.4 之后只写
 * 「# v0.10.9」。标题为空时让界面退回摘要，不显示「未命名版本」。 */
function titleOf(markdown, version) {
  const heading = (String(markdown || '').match(/^\s*#\s+(.+?)\s*$/m) || [])[1] || '';
  let title = cleanInline(heading);
  title = title.replace(/^核核工具箱\s*/i, '').trim();
  const escaped = String(version || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  title = title.replace(new RegExp('^v?' + escaped + '\\s*(?:——|—|–|-|:)?\\s*'), '').trim();
  if (!title || /^v?\d+\.\d+\.\d+/.test(title)) return '';
  return title;
}

/* 摘要取标题后的第一段（优先引用块）。发行说明的正文很长，
 * 列表里只放一句，完整内容仍由 Markdown 渲染。 */
function summaryOf(markdown, limit) {
  const max = limit === undefined ? 220 : limit;
  const lines = String(markdown || '').split(/\r?\n/);
  const buf = [];
  let started = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!started) {
      if (!line || /^#{1,6}\s/.test(line) || /^(?:---+|___+|\*\*\*+)$/.test(line)) continue;
      started = true;
    }
    if (!line) {
      if (buf.length) break;
      continue;
    }
    if (/^#{1,6}\s/.test(line) || /^```/.test(line) || /^\|/.test(line)) {
      if (buf.length) break;
      continue;
    }
    if (/^(?:---+|___+|\*\*\*+)$/.test(line)) {
      if (buf.length) break;
      continue;
    }
    buf.push(line.replace(/^>\s?/, ''));
    if (buf.join(' ').length >= max) break;
  }
  return cleanInline(buf.join(' ')).slice(0, max);
}

function entryOf(version, markdown) {
  return {
    version,
    title: titleOf(markdown, version),
    summary: summaryOf(markdown),
  };
}

function list(dir) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (e) {
    return [];
  }
  const out = [];
  for (const name of names) {
    const m = FILE_RE.exec(name);
    if (!m) continue;
    const parsed = parseVersion(m[1]);
    if (!parsed) continue;
    try {
      const markdown = fs.readFileSync(path.join(dir, name), 'utf8');
      out.push(entryOf(parsed.version, markdown));
    } catch (e) {
      /* 单个文件读坏了不应该让整块「更新历史」空白；
       * 能读出版本的其余文件照常展示。 */
    }
  }
  out.sort((a, b) => compareVersions(b.version, a.version));
  return out;
}

function read(dir, version) {
  const parsed = parseVersion(version);
  /* parseVersion 已经能安全地归一化 v 前缀和 .md 后缀；这里不再要求
   * 调用方传「裸版本号」。旧逻辑把 v0.11.5 判成非法，导致同一份发行说明
   * 在列表里能读、点开详情却报「版本号格式不正确」。 */
  if (!parsed) {
    throw new Error('版本号格式不正确');
  }
  const file = path.join(dir, 'v' + parsed.version + '.md');
  let markdown;
  try {
    markdown = fs.readFileSync(file, 'utf8');
  } catch (e) {
    throw new Error('找不到 v' + parsed.version + ' 的发行说明');
  }
  return Object.assign(entryOf(parsed.version, markdown), { markdown });
}

module.exports = { parseVersion, compareVersions, titleOf, summaryOf, list, read };
