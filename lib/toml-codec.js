'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["TomlCodec"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  /* TOML 文本与 JS 值互转（JSON 格式化页的 TOML 半边）。
   *
   * 覆盖常用配置写法：键值、点号键、[table] / [[array-of-tables]]、基本/字面字符串
   * （含三引号多行）、整数/浮点/布尔、数组、内联表、注释。日期时间按 ISO 字符串保留，
   * 避免 JS Date 时区转换导致回写文本变化。语法错误抛出可读消息。
   *
   * 加载方式：index.html 引入挂到 window.TomlCodec；node 侧 require 同一份实现。
   */
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.parse = parse;
  exports.stringify = stringify;
  function defineKey(obj, key, value) {
      Object.defineProperty(obj, key, { value, enumerable: true, configurable: true, writable: true });
  }
  function flushStatement(st) {
      if (st.buf.trim())
          st.statements.push({ text: st.buf.trim(), line: st.stmtLine });
      st.buf = '';
  }
  function consumeNewline(st) {
      st.line++;
      if (st.bracket === 0 && st.brace === 0) {
          flushStatement(st);
          st.stmtLine = st.line;
      }
      else {
          st.buf += '\n';
      }
  }
  function appendQuotedChar(st, i, ch, next3) {
      const q = st.quote;
      if (q.length === 3) {
          if (next3 === q) {
              st.buf += next3;
              st.quote = '';
              return i + 2;
          }
          if (q === '"""' && ch === '\\' && i + 1 < st.src.length) {
              st.buf += ch + st.src[i + 1];
              return i + 1;
          }
          st.buf += ch;
          if (ch === '\n')
              st.line++;
          return i;
      }
      if (q === '"' && ch === '\\' && i + 1 < st.src.length) {
          st.buf += ch + st.src[i + 1];
          return i + 1;
      }
      if (ch === q || ch === '\n')
          st.quote = '';
      st.buf += ch;
      if (ch === '\n')
          st.line++;
      return i;
  }
  function consumeComment(st, i) {
      let j = i;
      while (j < st.src.length && st.src[j] !== '\n')
          j++;
      if (j < st.src.length && st.src[j] === '\n')
          consumeNewline(st);
      return j;
  }
  function openSplitQuote(st, i, ch) {
      const triple = ch.repeat(3);
      if (st.src.slice(i, i + 3) === triple) {
          st.quote = triple;
          st.buf += triple;
          return i + 2;
      }
      st.quote = ch;
      st.buf += ch;
      return i;
  }
  function updateBracketDepth(st, ch) {
      if (ch === '[')
          st.bracket++;
      else if (ch === ']')
          st.bracket--;
      else if (ch === '{')
          st.brace++;
      else if (ch === '}')
          st.brace--;
      if (st.bracket < 0 || st.brace < 0)
          throw new Error('TOML 括号不配对（第 ' + st.line + ' 行）');
  }
  function stripCommentsAndSplit(text) {
      const st = {
          src: String(text == null ? '' : text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'),
          statements: [], buf: '', quote: '', bracket: 0, brace: 0, line: 1, stmtLine: 1,
      };
      for (let i = 0; i < st.src.length; i++) {
          const ch = st.src[i];
          if (st.quote) {
              i = appendQuotedChar(st, i, ch, st.src.slice(i, i + 3));
              continue;
          }
          if (ch === '#') {
              i = consumeComment(st, i);
              continue;
          }
          if (ch === '"' || ch === "'") {
              i = openSplitQuote(st, i, ch);
              continue;
          }
          updateBracketDepth(st, ch);
          if (ch === '\n') {
              consumeNewline(st);
              continue;
          }
          if (!st.buf && /\s/.test(ch))
              continue;
          st.buf += ch;
      }
      if (st.quote)
          throw new Error('TOML 字符串引号没有闭合');
      if (st.bracket || st.brace)
          throw new Error('TOML 括号没有闭合');
      flushStatement(st);
      return st.statements;
  }
  function skipQuotedChar(s, i, scan) {
      const ch = s[i];
      if (scan.quote.length === 3) {
          if (s.slice(i, i + 3) === scan.quote) {
              scan.quote = '';
              return i + 2;
          }
          return i;
      }
      if (scan.quote === '"' && ch === '\\')
          return i + 1;
      if (ch === scan.quote)
          scan.quote = '';
      return i;
  }
  function openScanQuote(s, i, ch, scan) {
      if (ch !== '"' && ch !== "'")
          return null;
      const triple = ch.repeat(3);
      if (s.slice(i, i + 3) === triple) {
          scan.quote = triple;
          return i + 2;
      }
      scan.quote = ch;
      return i;
  }
  function splitTop(s, sep) {
      const parts = [];
      const scan = { quote: '' };
      let depth = 0, start = 0;
      for (let i = 0; i < s.length; i++) {
          const ch = s[i];
          if (scan.quote) {
              i = skipQuotedChar(s, i, scan);
              continue;
          }
          const opened = openScanQuote(s, i, ch, scan);
          if (opened !== null) {
              i = opened;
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
      if (scan.quote || depth !== 0)
          throw new Error('TOML 值里的引号或括号没有闭合');
      parts.push(s.slice(start));
      return parts;
  }
  function findEquals(s) {
      const scan = { quote: '' };
      let depth = 0;
      for (let i = 0; i < s.length; i++) {
          const ch = s[i];
          if (scan.quote) {
              i = skipQuotedChar(s, i, scan);
              continue;
          }
          const opened = openScanQuote(s, i, ch, scan);
          if (opened !== null) {
              i = opened;
              continue;
          }
          if (ch === '[' || ch === '{')
              depth++;
          else if (ch === ']' || ch === '}')
              depth--;
          else if (ch === '=' && depth === 0)
              return i;
      }
      return -1;
  }
  function skipKeySpaces(s, i) {
      let j = i;
      while (j < s.length && /\s/.test(s[j]))
          j++;
      return j;
  }
  function readQuotedKey(s, i, lineNo) {
      if (s[i] === "'") {
          const close = s.indexOf("'", i + 1);
          if (close < 0)
              throw new Error('TOML 键名引号没有闭合（第 ' + lineNo + ' 行）');
          return { part: s.slice(i + 1, close), next: close + 1 };
      }
      const esc = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', b: '\b', f: '\f' };
      let j = i + 1, out = '';
      while (j < s.length && s[j] !== '"') {
          if (s[j] === '\\' && j + 1 < s.length) {
              out += Object.prototype.hasOwnProperty.call(esc, s[j + 1]) ? esc[s[j + 1]] : s[j + 1];
              j += 2;
          }
          else {
              out += s[j++];
          }
      }
      if (s[j] !== '"')
          throw new Error('TOML 键名引号没有闭合（第 ' + lineNo + ' 行）');
      return { part: out, next: j + 1 };
  }
  function readKeySegment(s, i, lineNo) {
      if (s[i] === '"' || s[i] === "'")
          return readQuotedKey(s, i, lineNo);
      let j = i;
      while (j < s.length && !/[\s.]/.test(s[j]))
          j++;
      return { part: s.slice(i, j), next: j };
  }
  function parseKeyPath(raw, lineNo) {
      const s = String(raw || '').trim();
      if (!s)
          throw new Error('TOML 键名为空（第 ' + lineNo + ' 行）');
      const parts = [];
      let i = 0;
      while (i < s.length) {
          i = skipKeySpaces(s, i);
          const seg = readKeySegment(s, i, lineNo);
          parts.push(seg.part);
          i = skipKeySpaces(s, seg.next);
          if (i >= s.length)
              break;
          if (s[i] !== '.')
              throw new Error('TOML 键名里有多余字符（第 ' + lineNo + ' 行）');
          i = skipKeySpaces(s, i + 1);
          if (i >= s.length)
              throw new Error('TOML 键名以点号结尾（第 ' + lineNo + ' 行）');
      }
      return parts;
  }
  function unescapeBasic(raw) {
      const esc = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '"': '"', '\\': '\\', '/': '/' };
      let out = '';
      for (let i = 0; i < raw.length; i++) {
          const ch = raw[i];
          if (ch !== '\\') {
              out += ch;
              continue;
          }
          const n = raw[++i];
          if (n === 'u' || n === 'U') {
              const len = n === 'u' ? 4 : 8;
              const hex = raw.slice(i + 1, i + 1 + len);
              if (!new RegExp('^[0-9a-fA-F]{' + len + '}$').test(hex))
                  throw new Error('TOML 的 \\' + n + ' 转义不完整');
              out += String.fromCodePoint(parseInt(hex, 16));
              i += len;
          }
          else if (Object.prototype.hasOwnProperty.call(esc, n)) {
              out += esc[n];
          }
          else {
              throw new Error('TOML 字符串里有不支持的转义：\\' + n);
          }
      }
      return out;
  }
  function parseMultilineBasic(s) {
      if (!s.endsWith('"""') || s.length < 6)
          throw new Error('TOML 多行字符串没有闭合');
      for (let i = 3; i + 3 <= s.length - 3; i++) {
          if (s[i] === '\\') {
              i++;
              continue;
          }
          if (s.slice(i, i + 3) === '"""')
              throw new Error('TOML 多行字符串后有多余内容');
      }
      let body = s.slice(3, -3);
      if (body.startsWith('\n'))
          body = body.slice(1);
      /* 多行基本字符串里，行尾反斜杠会吞掉换行与后续空白。 */
      body = body.replace(/\\\r?\n[ \t]*/g, '');
      return unescapeBasic(body);
  }
  function parseMultilineLiteral(s) {
      if (!s.endsWith("'''") || s.length < 6)
          throw new Error('TOML 多行字符串没有闭合');
      if (s.slice(3, -3).includes("'''"))
          throw new Error('TOML 多行字符串后有多余内容');
      let body = s.slice(3, -3);
      if (body.startsWith('\n'))
          body = body.slice(1);
      return body;
  }
  function parseBasicString(s) {
      if (s.length < 2 || !s.endsWith('"'))
          throw new Error('TOML 字符串没有闭合');
      let close = -1;
      for (let i = 1; i < s.length; i++) {
          if (s[i] === '\\') {
              i++;
              continue;
          }
          if (s[i] === '"') {
              close = i;
              break;
          }
      }
      if (close < 0)
          throw new Error('TOML 字符串没有闭合');
      if (close !== s.length - 1)
          throw new Error('TOML 字符串后有多余内容');
      return unescapeBasic(s.slice(1, -1));
  }
  function parseLiteralString(s) {
      if (s.length < 2 || !s.endsWith("'"))
          throw new Error('TOML 字符串没有闭合');
      const close = s.indexOf("'", 1);
      if (close < 0)
          throw new Error('TOML 字符串没有闭合');
      if (close !== s.length - 1)
          throw new Error('TOML 字符串后有多余内容');
      return s.slice(1, -1);
  }
  function parseString(s) {
      if (s.startsWith('"""'))
          return parseMultilineBasic(s);
      if (s.startsWith("'''"))
          return parseMultilineLiteral(s);
      if (s.startsWith('"'))
          return parseBasicString(s);
      if (s.startsWith("'"))
          return parseLiteralString(s);
      throw new Error('TOML 字符串格式错误');
  }
  function parseArrayValue(s, lineNo) {
      if (!s.endsWith(']'))
          throw new Error('TOML 数组没有闭合（第 ' + lineNo + ' 行）');
      const inner = s.slice(1, -1).trim();
      if (!inner)
          return [];
      return splitTop(inner, ',').map((p) => p.trim()).filter((p) => p !== '').map((p) => parseValue(p, lineNo));
  }
  function parseInlineTablePart(obj, part, lineNo) {
      const p = part.trim();
      if (!p)
          return;
      const eq = findEquals(p);
      if (eq < 0)
          throw new Error('TOML 内联表缺少等号（第 ' + lineNo + ' 行）');
      const path = parseKeyPath(p.slice(0, eq), lineNo);
      setPath(obj, path, parseValue(p.slice(eq + 1), lineNo), lineNo);
  }
  function parseInlineTable(s, lineNo) {
      if (!s.endsWith('}'))
          throw new Error('TOML 内联表没有闭合（第 ' + lineNo + ' 行）');
      const inner = s.slice(1, -1).trim();
      const obj = {};
      if (!inner)
          return obj;
      for (const part of splitTop(inner, ','))
          parseInlineTablePart(obj, part, lineNo);
      return obj;
  }
  function parseScalarValue(s, lineNo) {
      if (s === 'true')
          return true;
      if (s === 'false')
          return false;
      if (/^[-+]?(inf|nan)$/i.test(s)) {
          const sign = s[0] === '-' ? -1 : 1;
          return /nan/i.test(s) ? NaN : sign * Infinity;
      }
      if (/^0x[0-9a-fA-F](?:_?[0-9a-fA-F])*$/.test(s) || /^0o[0-7](?:_?[0-7])*$/.test(s) || /^0b[01](?:_?[01])*$/.test(s)) {
          return Number(s.replace(/_/g, ''));
      }
      const plain = s.replace(/_/g, '');
      if (/^[-+]?\d+$/.test(plain))
          return Number(plain);
      if (/^[-+]?(?:\d+\.\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(plain) || /^[-+]?\d+[eE][-+]?\d+$/.test(plain)) {
          const n = Number(plain);
          if (!Number.isFinite(n))
              throw new Error('TOML 数字溢出（第 ' + lineNo + ' 行）');
          return n;
      }
      /* 日期时间按原字符串保留：TOML 的本地日期没有时区，转 Date 会引入偏移。 */
      if (/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[-+]\d{2}:\d{2})?)?$/.test(s)
          || /^\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(s))
          return s;
      throw new Error('TOML 值无法识别（第 ' + lineNo + ' 行）：' + s);
  }
  function parseValue(raw, lineNo) {
      const s = String(raw || '').trim();
      if (!s)
          throw new Error('TOML 值缺失（第 ' + lineNo + ' 行）');
      if (s[0] === '"' || s[0] === "'")
          return parseString(s);
      if (s.startsWith('['))
          return parseArrayValue(s, lineNo);
      if (s.startsWith('{'))
          return parseInlineTable(s, lineNo);
      return parseScalarValue(s, lineNo);
  }
  function setPath(obj, path, value, lineNo) {
      let cur = obj;
      for (let i = 0; i < path.length - 1; i++) {
          const k = path[i];
          if (!Object.prototype.hasOwnProperty.call(cur, k))
              defineKey(cur, k, {});
          const next = cur[k];
          if (!next || typeof next !== 'object' || Array.isArray(next)) {
              throw new Error('TOML 路径与已有值冲突（第 ' + lineNo + ' 行）：' + path.slice(0, i + 1).join('.'));
          }
          cur = next;
      }
      const last = path[path.length - 1];
      if (Object.prototype.hasOwnProperty.call(cur, last)) {
          throw new Error('TOML 键重复（第 ' + lineNo + ' 行）：' + path.join('.'));
      }
      defineKey(cur, last, value);
  }
  function resolveTable(root, path, lineNo, isArray) {
      let cur = root;
      for (let i = 0; i < path.length - 1; i++) {
          const k = path[i];
          if (!Object.prototype.hasOwnProperty.call(cur, k))
              defineKey(cur, k, {});
          let next = cur[k];
          if (Array.isArray(next)) {
              if (!next.length)
                  throw new Error('TOML 数组表路径为空（第 ' + lineNo + ' 行）');
              next = next[next.length - 1];
          }
          if (!next || typeof next !== 'object')
              throw new Error('TOML 表路径冲突（第 ' + lineNo + ' 行）');
          cur = next;
      }
      const last = path[path.length - 1];
      if (isArray) {
          if (!Object.prototype.hasOwnProperty.call(cur, last))
              defineKey(cur, last, []);
          const arr = cur[last];
          if (!Array.isArray(arr))
              throw new Error('TOML 数组表与已有值冲突（第 ' + lineNo + ' 行）：' + path.join('.'));
          const item = {};
          arr.push(item);
          return item;
      }
      if (!Object.prototype.hasOwnProperty.call(cur, last))
          defineKey(cur, last, {});
      const tbl = cur[last];
      if (!tbl || typeof tbl !== 'object' || Array.isArray(tbl)) {
          throw new Error('TOML 表与已有值冲突（第 ' + lineNo + ' 行）：' + path.join('.'));
      }
      return tbl;
  }
  function parse(text) {
      const statements = stripCommentsAndSplit(text);
      const root = {};
      let current = root;
      for (const st of statements) {
          const s = st.text;
          if (s.startsWith('[[') && s.endsWith(']]')) {
              const path = parseKeyPath(s.slice(2, -2), st.line);
              current = resolveTable(root, path, st.line, true);
              continue;
          }
          if (s.startsWith('[') && s.endsWith(']')) {
              const path = parseKeyPath(s.slice(1, -1), st.line);
              current = resolveTable(root, path, st.line, false);
              continue;
          }
          const eq = findEquals(s);
          if (eq < 0)
              throw new Error('TOML 语句缺少等号（第 ' + st.line + ' 行）');
          const path = parseKeyPath(s.slice(0, eq), st.line);
          setPath(current, path, parseValue(s.slice(eq + 1), st.line), st.line);
      }
      return root;
  }
  function keyText(k) {
      return /^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k);
  }
  function isTable(v) {
      return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  }
  function isArrayOfTables(v) {
      return Array.isArray(v) && v.length > 0 && v.every((x) => isTable(x));
  }
  function valueText(v) {
      if (typeof v === 'string')
          return JSON.stringify(v);
      if (typeof v === 'boolean')
          return v ? 'true' : 'false';
      if (typeof v === 'number') {
          if (Number.isNaN(v))
              return 'nan';
          if (!Number.isFinite(v))
              return v > 0 ? 'inf' : '-inf';
          return String(v);
      }
      if (v === null || v === undefined)
          return '""';
      if (Array.isArray(v))
          return '[' + v.map(valueText).join(', ') + ']';
      if (isTable(v)) {
          return '{ ' + Object.keys(v).map((k) => keyText(k) + ' = ' + valueText(v[k])).join(', ') + ' }';
      }
      return JSON.stringify(String(v));
  }
  function stringify(value) {
      if (!isTable(value))
          throw new Error('TOML 顶层必须是对象');
      const lines = [];
      const pendingTables = [];
      function emitTable(obj, path, header) {
          if (header) {
              if (lines.length && lines[lines.length - 1] !== '')
                  lines.push('');
              lines.push('[' + path.map(keyText).join('.') + ']');
          }
          for (const k of Object.keys(obj)) {
              const v = obj[k];
              if (isTable(v)) {
                  pendingTables.push({ obj: v, path: path.concat(k), array: false });
                  continue;
              }
              if (isArrayOfTables(v)) {
                  pendingTables.push({ obj: v, path: path.concat(k), array: true });
                  continue;
              }
              lines.push(keyText(k) + ' = ' + valueText(v));
          }
          while (pendingTables.length) {
              const item = pendingTables.shift();
              if (item.array) {
                  for (const sub of item.obj) {
                      if (lines.length && lines[lines.length - 1] !== '')
                          lines.push('');
                      lines.push('[[' + item.path.map(keyText).join('.') + ']]');
                      emitTable(sub, item.path, false);
                  }
              }
              else {
                  emitTable(item.obj, item.path, true);
              }
          }
      }
      /* 顶层先输出标量，再输出表，避免顶层标量落到第一个 [table] 之下被解析成表内键。 */
      const topTables = [];
      for (const k of Object.keys(value)) {
          const v = value[k];
          if (isTable(v)) {
              topTables.push({ obj: v, path: [k], array: false });
              continue;
          }
          if (isArrayOfTables(v)) {
              topTables.push({ obj: v, path: [k], array: true });
              continue;
          }
          lines.push(keyText(k) + ' = ' + valueText(v));
      }
      for (const item of topTables) {
          if (item.array) {
              for (const sub of item.obj) {
                  if (lines.length)
                      lines.push('');
                  lines.push('[[' + item.path.map(keyText).join('.') + ']]');
                  emitTable(sub, item.path, false);
              }
          }
          else {
              emitTable(item.obj, item.path, true);
          }
      }
      return lines.join('\n') + (lines.length ? '\n' : '');
  }

  return exports;
});
