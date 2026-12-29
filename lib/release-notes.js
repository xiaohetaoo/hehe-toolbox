'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["ReleaseNotes"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.parseVersion = parseVersion;
  exports.compareVersions = compareVersions;
  exports.titleOf = titleOf;
  exports.summaryOf = summaryOf;
  exports.list = list;
  exports.read = read;
  /* 发行说明读取（TypeScript 源）。 */
  const fs = require("fs");
  const path = require("path");
  const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-(\d+))?$/;
  const FILE_RE = /^v?(\d+\.\d+\.\d+(?:-\d+)?)\.md$/;
  function parseVersion(value) {
      const m = VERSION_RE.exec(String(value || '').replace(/\.md$/i, ''));
      if (!m)
          return null;
      const version = m[1] + '.' + m[2] + '.' + m[3] + (m[4] ? '-' + m[4] : '');
      return { version, major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ? Number(m[4]) : null };
  }
  function compareVersions(a, b) {
      const pa = parseVersion(a);
      const pb = parseVersion(b);
      if (!pa || !pb)
          return String(a).localeCompare(String(b));
      for (const k of ['major', 'minor', 'patch']) {
          if (pa[k] !== pb[k])
              return pa[k] < pb[k] ? -1 : 1;
      }
      if (pa.pre === null && pb.pre !== null)
          return 1;
      if (pa.pre !== null && pb.pre === null)
          return -1;
      if (pa.pre !== pb.pre)
          return (pa.pre || 0) < (pb.pre || 0) ? -1 : 1;
      return 0;
  }
  function cleanInline(text) {
      return String(text || '')
          .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
          .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
          .replace(/<[^>]+>/g, '')
          .replace(/[\x60*_~]/g, '')
          .replace(/^>\s?/gm, '')
          .replace(/\s+/g, ' ')
          .trim();
  }
  function titleOf(markdown, version) {
      const heading = (String(markdown || '').match(/^\s*#\s+(.+?)\s*$/m) || [])[1] || '';
      let title = cleanInline(heading);
      title = title.replace(/^核核工具箱\s*/i, '').trim();
      const escaped = String(version || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      title = title.replace(new RegExp('^v?' + escaped + '\\s*(?:——|—|–|-|:)?\\s*'), '').trim();
      if (!title || /^v?\d+\.\d+\.\d+/.test(title))
          return '';
      return title;
  }
  function summaryStopLine(line) {
      if (!line)
          return true;
      if (/^#{1,6}\s/.test(line))
          return true;
      if (/^```/.test(line))
          return true;
      if (/^\|/.test(line))
          return true;
      return /^(?:---+|___+|\*\*\*+)$/.test(line);
  }
  function summaryOf(markdown, limit) {
      const max = limit === undefined ? 220 : limit;
      const lines = String(markdown || '').split(/\r?\n/);
      const buf = [];
      for (const raw of lines) {
          const line = raw.trim();
          if (!buf.length) {
              if (summaryStopLine(line))
                  continue;
          }
          else if (summaryStopLine(line)) {
              break;
          }
          buf.push(line.replace(/^>\s?/, ''));
          if (buf.join(' ').length >= max)
              break;
      }
      return cleanInline(buf.join(' ')).slice(0, max);
  }
  function entryOf(version, markdown) {
      return { version, title: titleOf(markdown, version), summary: summaryOf(markdown) };
  }
  function list(dir) {
      let names;
      try {
          names = fs.readdirSync(dir);
      }
      catch (e) {
          return [];
      }
      const out = [];
      for (const name of names) {
          const m = FILE_RE.exec(name);
          if (!m)
              continue;
          const parsed = parseVersion(m[1]);
          if (!parsed)
              continue;
          try {
              const markdown = fs.readFileSync(path.join(dir, name), 'utf8');
              out.push(entryOf(parsed.version, markdown));
          }
          catch (e) { /* 单个文件读取失败不影响其它版本 */ }
      }
      out.sort((a, b) => compareVersions(b.version, a.version));
      return out;
  }
  function read(dir, version) {
      const parsed = parseVersion(version);
      if (!parsed)
          throw new Error('版本号格式不正确');
      const file = path.join(dir, 'v' + parsed.version + '.md');
      let markdown;
      try {
          markdown = fs.readFileSync(file, 'utf8');
      }
      catch (e) {
          throw new Error('找不到 v' + parsed.version + ' 的发行说明');
      }
      return Object.assign(entryOf(parsed.version, markdown), { markdown });
  }

  return exports;
});
