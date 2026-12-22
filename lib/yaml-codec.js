'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["YamlCodec"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  /* YAML 文本与 JS 值互转（JSON 格式化页的 YAML 半边）。
   *
   * 目标不是实现完整 YAML 1.2，而是稳定覆盖配置文件里最常见的子集：
   * 映射、序列、嵌套缩进、单双引号字符串、注释、流式数组/对象、块标量（| / >）、
   * null / true / false / 数字。遇到无法解析的缩进或语法会抛出可读错误，不静默吞数据。
   *
   * 加载方式：index.html 引入挂到 window.YamlCodec；node 侧 require 同一份实现。
   */
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.parse = parse;
  exports.stringify = stringify;
  const ESC = { n: '\n', r: '\r', t: '\t', '\\': '\\', '"': '"', '/': '/', b: '\b', f: '\f' };
  function stripComment(line) {
      let quote = '';
      for (let i = 0; i < line.length; i++) {
          const ch = line[i];
          if (quote) {
              if (ch === '\\' && quote === '"') {
                  i++;
                  continue;
              }
              if (ch === quote)
                  quote = '';
              continue;
          }
          if (ch === '"' || ch === "'") {
              quote = ch;
              continue;
          }
          if (ch === '#' && (i === 0 || /\s/.test(line[i - 1])))
              return line.slice(0, i);
      }
      return line;
  }
  function unquote(text) {
      const s = String(text || '').trim();
      if (s.length >= 2 && s[0] === "'" && s[s.length - 1] === "'") {
          return s.slice(1, -1).replace(/''/g, "'");
      }
      if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"') {
          let out = '';
          for (let i = 1; i < s.length - 1; i++) {
              const ch = s[i];
              if (ch !== '\\') {
                  out += ch;
                  continue;
              }
              const n = s[++i];
              if (n === 'u') {
                  const hex = s.slice(i + 1, i + 5);
                  if (!/^[0-9a-fA-F]{4}$/.test(hex))
                      throw new Error('YAML 字符串里的 \\u 转义不完整');
                  out += String.fromCharCode(parseInt(hex, 16));
                  i += 4;
              }
              else if (n === 'x') {
                  const hex = s.slice(i + 1, i + 3);
                  if (!/^[0-9a-fA-F]{2}$/.test(hex))
                      throw new Error('YAML 字符串里的 \\x 转义不完整');
                  out += String.fromCharCode(parseInt(hex, 16));
                  i += 2;
              }
              else if (Object.prototype.hasOwnProperty.call(ESC, n)) {
                  out += ESC[n];
              }
              else {
                  throw new Error('YAML 字符串里有不支持的转义：\\' + n);
              }
          }
          return out;
      }
      return null;
  }
  function splitTopLevel(s, sep) {
      const parts = [];
      let quote = '', depth = 0, start = 0;
      for (let i = 0; i < s.length; i++) {
          const ch = s[i];
          if (quote) {
              if (ch === '\\' && quote === '"') {
                  i++;
                  continue;
              }
              if (ch === quote)
                  quote = '';
              continue;
          }
          if (ch === '"' || ch === "'") {
              quote = ch;
              continue;
          }
          if (ch === '[' || ch === '{')
              depth++;
          else if (ch === ']' || ch === '}')
              depth--;
          else if (ch === sep && depth === 0) {
              parts.push(s.slice(start, i));
              start = i + 1;
          }
      }
      if (quote)
          throw new Error('YAML 引号没有闭合');
      if (depth !== 0)
          throw new Error('YAML 括号没有配对');
      parts.push(s.slice(start));
      return parts;
  }
  function splitKeyValue(text) {
      let quote = '', depth = 0;
      for (let i = 0; i < text.length; i++) {
          const ch = text[i];
          if (quote) {
              if (ch === '\\' && quote === '"') {
                  i++;
                  continue;
              }
              if (ch === quote)
                  quote = '';
              continue;
          }
          if (ch === '"' || ch === "'") {
              quote = ch;
              continue;
          }
          if (ch === '[' || ch === '{')
              depth++;
          else if (ch === ']' || ch === '}')
              depth--;
          else if (ch === ':' && depth === 0) {
              const next = text[i + 1];
              if (next === undefined || /\s/.test(next))
                  return [text.slice(0, i), text.slice(i + 1)];
          }
      }
      return null;
  }
  function defineKey(obj, key, value) {
      Object.defineProperty(obj, key, { value, enumerable: true, configurable: true, writable: true });
  }
  function parseScalar(raw) {
      const s = raw.trim();
      if (!s)
          return null;
      if (s[0] === '[' && s[s.length - 1] === ']') {
          const inner = s.slice(1, -1).trim();
          if (!inner)
              return [];
          return splitTopLevel(inner, ',').map((x) => parseScalar(x));
      }
      if (s[0] === '{' && s[s.length - 1] === '}') {
          const inner = s.slice(1, -1).trim();
          if (!inner)
              return {};
          const obj = {};
          for (const part of splitTopLevel(inner, ',')) {
              const kv = splitKeyValue(part);
              if (!kv)
                  throw new Error('YAML 流式对象缺少冒号：' + part.trim());
              const key = unquote(kv[0]) || kv[0].trim();
              if (!key)
                  throw new Error('YAML 流式对象键名为空');
              defineKey(obj, key, parseScalar(kv[1]));
          }
          return obj;
      }
      const uq = unquote(s);
      if (uq !== null)
          return uq;
      if (/^(null|~)$/i.test(s))
          return null;
      if (/^(true|yes)$/i.test(s))
          return true;
      if (/^(false|no)$/i.test(s))
          return false;
      if (/^[-+]?(?:0|[1-9]\d*)$/.test(s)) {
          const n = Number(s);
          if (Number.isSafeInteger(n))
              return n;
      }
      if (/^[-+]?(?:\d+\.\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(s) || /^[-+]?\d+[eE][-+]?\d+$/.test(s)) {
          const n = Number(s);
          if (Number.isFinite(n))
              return n;
      }
      return s;
  }
  function isBlockIndicator(s) {
      return /^[|>][+-]?$/.test(s.trim());
  }
  function blockHeaderOffset(content) {
      if (isBlockIndicator(content))
          return -1; /* 顶层 | / > 不在本解析器支持范围 */
      if (content.startsWith('- ')) {
          const after = content.slice(2).trimStart();
          if (isBlockIndicator(after))
              return 0;
          const kv = splitKeyValue(after);
          if (kv && isBlockIndicator(kv[1].trim()))
              return content.length - after.length;
          return -1;
      }
      const kv = splitKeyValue(content);
      if (kv && isBlockIndicator(kv[1].trim()))
          return 0;
      return -1;
  }
  function tokenize(text) {
      const raw = String(text == null ? '' : text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
      const lines = [];
      const rawLines = raw.split('\n');
      let blockParent = null;
      for (let i = 0; i < rawLines.length; i++) {
          const rawLine = rawLines[i];
          if (blockParent !== null) {
              if (!rawLine.trim()) {
                  lines.push({ no: i + 1, indent: 0, text: '', literal: true, blank: true });
                  continue;
              }
              const indentMatch = rawLine.match(/^ */);
              const indent = indentMatch[0].length;
              if (indent > blockParent) {
                  lines.push({ no: i + 1, indent, text: rawLine.slice(indent), literal: true });
                  continue;
              }
              blockParent = null;
          }
          const noComment = stripComment(rawLine);
          if (!noComment.trim())
              continue;
          if (/^\s*(---|\.\.\.)\s*$/.test(noComment))
              continue;
          const leading = noComment.match(/^[ \t]*/)[0];
          if (leading.includes('\t'))
              throw new Error('YAML 缩进不能使用 Tab（第 ' + (i + 1) + ' 行）');
          const content = noComment.slice(leading.length).replace(/\s+$/, '');
          lines.push({ no: i + 1, indent: leading.length, text: content });
          const headerOffset = blockHeaderOffset(content);
          if (headerOffset >= 0)
              blockParent = leading.length + headerOffset;
      }
      return { lines, rawLines };
  }
  function parseBlockScalar(lines, i, _parentIndent, indicator, _rawLines, _lineNo) {
      const folded = indicator[0] === '>';
      const keep = indicator.includes('+');
      const strip = indicator.includes('-');
      const items = [];
      let cursor = i;
      /* tokenize 已把块标量内部行（含空行与 # 内容）标成 literal；这里只消费连续 literal 行。 */
      while (cursor < lines.length && lines[cursor].literal) {
          items.push(lines[cursor]);
          cursor++;
      }
      let base = null;
      for (const ln of items) {
          if (!ln.blank) {
              base = ln.indent;
              break;
          }
      }
      if (base === null) {
          return [keep ? '\n'.repeat(items.length) : '', cursor];
      }
      const baseIndent = base;
      const rawChunks = items.map((ln) => (ln.blank ? '' : ' '.repeat(Math.max(0, ln.indent - baseIndent)) + ln.text));
      let end = rawChunks.length;
      while (end > 0 && rawChunks[end - 1] === '')
          end--;
      const trailingBlanks = rawChunks.length - end;
      const body = rawChunks.slice(0, end);
      let value;
      if (folded) {
          let out = '';
          let pendingBlanks = 0;
          let hasText = false;
          for (const c of body) {
              if (c === '') {
                  pendingBlanks++;
                  continue;
              }
              if (hasText)
                  out += pendingBlanks ? '\n'.repeat(pendingBlanks) : ' ';
              else if (pendingBlanks)
                  out += '\n'.repeat(pendingBlanks);
              out += c;
              hasText = true;
              pendingBlanks = 0;
          }
          value = out;
      }
      else {
          value = body.join('\n');
      }
      if (strip)
          return [value, cursor];
      value += '\n';
      if (keep)
          value += '\n'.repeat(trailingBlanks);
      return [value, cursor];
  }
  function parseNode(lines, i, indent, rawLines) {
      if (i >= lines.length)
          return [null, i];
      const line = lines[i];
      if (line.indent !== indent)
          throw new Error('YAML 缩进不一致（第 ' + line.no + ' 行）');
      if (line.text === '-' || line.text.startsWith('- '))
          return parseSequence(lines, i, indent, rawLines);
      if (splitKeyValue(line.text))
          return parseMapping(lines, i, indent, rawLines, null, i);
      return [parseScalar(line.text), i + 1];
  }
  function parseSequence(lines, i, indent, rawLines) {
      const arr = [];
      while (i < lines.length) {
          const line = lines[i];
          if (line.indent !== indent || !(line.text === '-' || line.text.startsWith('- ')))
              break;
          const after = line.text === '-' ? '' : line.text.slice(2).trimStart();
          const effIndent = indent + (line.text.length - after.length);
          if (!after) {
              i++;
              if (i < lines.length && lines[i].indent > indent) {
                  const got = parseNode(lines, i, lines[i].indent, rawLines);
                  arr.push(got[0]);
                  i = got[1];
              }
              else {
                  arr.push(null);
              }
              continue;
          }
          if (isBlockIndicator(after)) {
              const got = parseBlockScalar(lines, i + 1, indent, after, rawLines, line.no);
              arr.push(got[0]);
              i = got[1];
              continue;
          }
          const kv = splitKeyValue(after);
          if (kv) {
              const first = { indent: effIndent, text: after, no: line.no };
              const got = parseMapping(lines, i + 1, effIndent, rawLines, first, i + 1);
              arr.push(got[0]);
              i = got[1];
          }
          else {
              arr.push(parseScalar(after));
              i++;
          }
      }
      return [arr, i];
  }
  function parseMapping(lines, _startIndex, indent, rawLines, firstLine, nextCursor) {
      const obj = {};
      let i = nextCursor;
      let pending = firstLine;
      while (true) {
          let text;
          let lineNo;
          if (pending) {
              text = pending.text;
              lineNo = pending.no;
              pending = null;
          }
          else {
              if (i >= lines.length)
                  break;
              const line = lines[i];
              if (line.indent < indent)
                  break;
              if (line.indent > indent)
                  throw new Error('YAML 缩进过深（第 ' + line.no + ' 行）');
              if (line.text === '-' || line.text.startsWith('- '))
                  break;
              text = line.text;
              lineNo = line.no;
              i++;
          }
          const kv = splitKeyValue(text);
          if (!kv)
              throw new Error('YAML 映射缺少冒号（第 ' + lineNo + ' 行）');
          const key = unquote(kv[0]) || kv[0].trim();
          if (!key)
              throw new Error('YAML 映射键名为空（第 ' + lineNo + ' 行）');
          const rest = kv[1].trim();
          let value;
          if (isBlockIndicator(rest)) {
              const got = parseBlockScalar(lines, i, indent, rest, rawLines, lineNo);
              value = got[0];
              i = got[1];
          }
          else if (rest === '') {
              if (i < lines.length && (lines[i].indent > indent || (lines[i].indent === indent && (lines[i].text === '-' || lines[i].text.startsWith('- '))))) {
                  const got = parseNode(lines, i, lines[i].indent, rawLines);
                  value = got[0];
                  i = got[1];
              }
              else {
                  value = null;
              }
          }
          else {
              value = parseScalar(rest);
          }
          defineKey(obj, key, value);
      }
      return [obj, i];
  }
  function parse(text) {
      const { lines, rawLines } = tokenize(text);
      if (!lines.length)
          return null;
      if (lines[0].indent !== 0)
          throw new Error('YAML 顶层不能以缩进开头（第 ' + lines[0].no + ' 行）');
      const got = parseNode(lines, 0, 0, rawLines);
      if (got[1] < lines.length)
          throw new Error('YAML 有无法归属的内容（第 ' + lines[got[1]].no + ' 行）');
      return got[0];
  }
  function yamlString(s) {
      if (s === '')
          return '""';
      if (s.includes('\n'))
          return JSON.stringify(s);
      if (/^[\s]|[\s]$/.test(s))
          return JSON.stringify(s);
      if (/^[A-Za-z_][A-Za-z0-9_.\-/ ]*$/.test(s) && !/^(null|~|true|false|yes|no|on|off)$/i.test(s) && !/^[-+]?\d/.test(s))
          return s;
      if (/^[A-Za-z0-9_.\-/]+$/.test(s) && !/^(null|~|true|false|yes|no|on|off)$/i.test(s) && !/^[-+]?\d/.test(s))
          return s;
      return JSON.stringify(s);
  }
  function scalarText(v) {
      if (v === null || v === undefined)
          return 'null';
      if (typeof v === 'boolean')
          return v ? 'true' : 'false';
      if (typeof v === 'number')
          return Number.isFinite(v) ? String(v) : 'null';
      if (typeof v === 'string')
          return yamlString(v);
      return JSON.stringify(v);
  }
  function stringify(value, indentSize) {
      const step = Number.isInteger(indentSize) && indentSize > 0 ? indentSize : 2;
      const lines = [];
      function emit(v, depth) {
          const pad = ' '.repeat(depth * step);
          if (Array.isArray(v)) {
              if (!v.length) {
                  lines.push(pad + '[]');
                  return;
              }
              for (const item of v) {
                  if (item && typeof item === 'object') {
                      if ((Array.isArray(item) && !item.length) || (!Array.isArray(item) && !Object.keys(item).length)) {
                          lines.push(pad + '- ' + (Array.isArray(item) ? '[]' : '{}'));
                      }
                      else {
                          lines.push(pad + '-');
                          emit(item, depth + 1);
                      }
                  }
                  else {
                      lines.push(pad + '- ' + scalarText(item));
                  }
              }
              return;
          }
          if (v && typeof v === 'object') {
              const obj = v;
              const keys = Object.keys(obj);
              if (!keys.length) {
                  lines.push(pad + '{}');
                  return;
              }
              for (const k of keys) {
                  const val = obj[k];
                  const key = yamlString(k);
                  if (val && typeof val === 'object') {
                      if ((Array.isArray(val) && !val.length) || (!Array.isArray(val) && !Object.keys(val).length)) {
                          lines.push(pad + key + ': ' + (Array.isArray(val) ? '[]' : '{}'));
                      }
                      else {
                          lines.push(pad + key + ':');
                          emit(val, depth + 1);
                      }
                  }
                  else {
                      lines.push(pad + key + ': ' + scalarText(val));
                  }
              }
              return;
          }
          lines.push(pad + scalarText(v));
      }
      if (Array.isArray(value)) {
          if (!value.length)
              return '[]\n';
          emit(value, 0);
      }
      else if (value && typeof value === 'object') {
          if (!Object.keys(value).length)
              return '{}\n';
          emit(value, 0);
      }
      else {
          return scalarText(value) + '\n';
      }
      return lines.join('\n') + '\n';
  }

  return exports;
});
