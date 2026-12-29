'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["TextToolsPure"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.applyLineOp = applyLineOp;
  exports.addAffix = addAffix;
  exports.decodeJoinText = decodeJoinText;
  exports.joinLines = joinLines;
  exports.decodeSplitSep = decodeSplitSep;
  exports.splitLinesBySep = splitLinesBySep;
  exports.countTextStats = countTextStats;
  exports.applyCaseOp = applyCaseOp;
  function applyLineOp(op, lines) {
      switch (op) {
          case 'trim':
              return lines.map((l) => l.trim());
          case 'noblank':
              return lines.filter((l) => l.trim() !== '');
          case 'dedup':
              return [...new Set(lines)];
          case 'sort':
              return [...lines].sort((a, b) => a.localeCompare(b, 'zh'));
          case 'sortd':
              return [...lines].sort((a, b) => b.localeCompare(a, 'zh'));
          case 'reverse':
              return [...lines].reverse();
          case 'num':
              return lines.map((l, i) => `${i + 1}. ${l}`);
          case 'length':
              return [...lines].sort((a, b) => a.length - b.length);
          default:
              return lines.slice();
      }
  }
  function addAffix(lines, prefix, suffix) {
      return lines.map((l) => prefix + l + suffix);
  }
  function decodeJoinText(raw) {
      return raw.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
  }
  function joinLines(lines, joinText) {
      return [lines.join(joinText)];
  }
  function decodeSplitSep(raw) {
      return raw.replace(/\\t/g, '\t');
  }
  function splitLinesBySep(lines, sep) {
      return lines.flatMap((l) => l.split(sep));
  }
  function countTextStats(text) {
      const chars = [...text].length;
      const noSpace = [...text.replace(/\s/g, '')].length;
      const lines = text.split(/\r?\n/).length;
      const cn = (text.match(/[\u4e00-\u9fff]/g) || []).length;
      const en = (text.match(/[a-zA-Z]+/g) || []).length;
      const nums = (text.match(/\d+/g) || []).length;
      const words = en + cn + nums;
      const paras = text.split(/\n\s*\n/).filter((p) => p.trim()).length;
      const freq = new Map();
      for (const w of text.toLowerCase().match(/[a-zA-Z][a-zA-Z'-]*|[\u4e00-\u9fff]{2,}|\d+/g) || []) {
          freq.set(w, (freq.get(w) || 0) + 1);
      }
      const top = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
      return { chars, noSpace, lines, paras, cn, en, nums, words, top };
  }
  function applyCaseOp(op, s) {
      switch (op) {
          case 'upper':
              return s.toUpperCase();
          case 'lower':
              return s.toLowerCase();
          case 'sentence':
              return s.toLowerCase().replace(/(^|[.!?]\s+)([a-z])/g, (_m, p, c) => p + c.toUpperCase());
          case 'title':
              return s.toLowerCase().replace(/(^|[\s\-_([{/])([a-z])/g, (_m, p, c) => p + c.toUpperCase());
          case 'camel':
              return s.toLowerCase().replace(/[^a-z0-9]+(.)/g, (_m, c) => c.toUpperCase());
          case 'pascal': {
              const c = s.toLowerCase().replace(/[^a-z0-9]+(.)/g, (_m, x) => x.toUpperCase());
              return c.charAt(0).toUpperCase() + c.slice(1);
          }
          case 'snake':
              return s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase();
          case 'kebab':
              return s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase();
          case 'invert':
              return [...s].map((c) => c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()).join('');
          default:
              return s;
      }
  }

  return exports;
});
