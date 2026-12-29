/* 发行说明读取（TypeScript 源）。 */
import fs = require('fs');
import path = require('path');

export interface ParsedVersion { version: string; major: number; minor: number; patch: number; pre: number | null }
export interface ReleaseEntry { version: string; title: string; summary: string }
export interface ReleaseDetail extends ReleaseEntry { markdown: string }

const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-(\d+))?$/;
const FILE_RE = /^v?(\d+\.\d+\.\d+(?:-\d+)?)\.md$/;

export function parseVersion(value: unknown): ParsedVersion | null {
  const m = VERSION_RE.exec(String(value || '').replace(/\.md$/i, ''));
  if (!m) return null;
  const version = m[1] + '.' + m[2] + '.' + m[3] + (m[4] ? '-' + m[4] : '');
  return { version, major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ? Number(m[4]) : null };
}

export function compareVersions(a: unknown, b: unknown): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return String(a).localeCompare(String(b));
  for (const k of ['major', 'minor', 'patch'] as const) {
    if (pa[k] !== pb[k]) return pa[k] < pb[k] ? -1 : 1;
  }
  if (pa.pre === null && pb.pre !== null) return 1;
  if (pa.pre !== null && pb.pre === null) return -1;
  if (pa.pre !== pb.pre) return (pa.pre || 0) < (pb.pre || 0) ? -1 : 1;
  return 0;
}

function cleanInline(text: unknown): string {
  return String(text || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[\x60*_~]/g, '')
    .replace(/^>\s?/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function titleOf(markdown: unknown, version: unknown): string {
  const heading = (String(markdown || '').match(/^\s*#\s+(.+?)\s*$/m) || [])[1] || '';
  let title = cleanInline(heading);
  title = title.replace(/^核核工具箱\s*/i, '').trim();
  const escaped = String(version || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  title = title.replace(new RegExp('^v?' + escaped + '\\s*(?:——|—|–|-|:)?\\s*'), '').trim();
  if (!title || /^v?\d+\.\d+\.\d+/.test(title)) return '';
  return title;
}

function summaryStopLine(line: string): boolean {
  if (!line) return true;
  if (/^#{1,6}\s/.test(line)) return true;
  if (/^```/.test(line)) return true;
  if (/^\|/.test(line)) return true;
  return /^(?:---+|___+|\*\*\*+)$/.test(line);
}

export function summaryOf(markdown: unknown, limit?: number): string {
  const max = limit === undefined ? 220 : limit;
  const lines = String(markdown || '').split(/\r?\n/);
  const buf: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!buf.length) {
      if (summaryStopLine(line)) continue;
    } else if (summaryStopLine(line)) {
      break;
    }
    buf.push(line.replace(/^>\s?/, ''));
    if (buf.join(' ').length >= max) break;
  }
  return cleanInline(buf.join(' ')).slice(0, max);
}

function entryOf(version: string, markdown: string): ReleaseEntry {
  return { version, title: titleOf(markdown, version), summary: summaryOf(markdown) };
}

export function list(dir: string): ReleaseEntry[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch (e) {
    return [];
  }
  const out: ReleaseEntry[] = [];
  for (const name of names) {
    const m = FILE_RE.exec(name);
    if (!m) continue;
    const parsed = parseVersion(m[1]);
    if (!parsed) continue;
    try {
      const markdown = fs.readFileSync(path.join(dir, name), 'utf8');
      out.push(entryOf(parsed.version, markdown));
    } catch (e) { /* 单个文件读取失败不影响其它版本 */ }
  }
  out.sort((a, b) => compareVersions(b.version, a.version));
  return out;
}

export function read(dir: string, version: unknown): ReleaseDetail {
  const parsed = parseVersion(version);
  if (!parsed) throw new Error('版本号格式不正确');
  const file = path.join(dir, 'v' + parsed.version + '.md');
  let markdown: string;
  try {
    markdown = fs.readFileSync(file, 'utf8');
  } catch (e) {
    throw new Error('找不到 v' + parsed.version + ' 的发行说明');
  }
  return Object.assign(entryOf(parsed.version, markdown), { markdown });
}
