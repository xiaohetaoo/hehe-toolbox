'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["JsonPath"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  /* JSONPath 查询（JSON 格式化页的「JSONPath 测试」）。
   *
   * 支持常用语法：$、.key、['key']、[n]、[*]、.*、..key / ..*、切片 [start:end:step]、
   * 多项联合 ['a','b'] / [0,2]，以及基础过滤 [?(@.key == 1)]（== != < <= > >=、&&、||、!、=~）。
   * 不支持脚本表达式与自定义函数；不支持的语法会抛错，不返回猜测结果。
   *
   * 加载方式：index.html 引入挂到 window.JsonPath；node 侧 require 同一份实现。
   */
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.compile = compile;
  exports.query = query;
  function parseStringLiteral(text, pos) {
      const q = text[pos];
      let out = '';
      let i = pos + 1;
      while (i < text.length) {
          const ch = text[i];
          if (ch === '\\') {
              const n = text[++i];
              if (n === 'n')
                  out += '\n';
              else if (n === 't')
                  out += '\t';
              else if (n === 'r')
                  out += '\r';
              else if (n === 'u') {
                  const hex = text.slice(i + 1, i + 5);
                  if (!/^[0-9a-fA-F]{4}$/.test(hex))
                      throw new Error('JSONPath 字符串转义不完整');
                  out += String.fromCharCode(parseInt(hex, 16));
                  i += 4;
              }
              else
                  out += n;
              i++;
              continue;
          }
          if (ch === q)
              return [out, i + 1];
          out += ch;
          i++;
      }
      throw new Error('JSONPath 字符串引号没有闭合');
  }
  function readBracket(src, start) {
      let quote = '', depth = 0, paren = 0;
      for (let i = start; i < src.length; i++) {
          const ch = src[i];
          if (quote) {
              if (ch === '\\') {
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
          if (ch === '(')
              paren++;
          else if (ch === ')')
              paren--;
          if (paren > 0)
              continue;
          if (ch === '[')
              depth++;
          else if (ch === ']') {
              if (depth === 0)
                  return [src.slice(start, i), i + 1];
              depth--;
          }
      }
      throw new Error('JSONPath 方括号没有闭合');
  }
  function splitUnion(inner) {
      const parts = [];
      let quote = '', depth = 0, start = 0;
      for (let i = 0; i < inner.length; i++) {
          const ch = inner[i];
          if (quote) {
              if (ch === '\\') {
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
          if (ch === '[' || ch === '(')
              depth++;
          else if (ch === ']' || ch === ')')
              depth--;
          else if (ch === ',' && depth === 0) {
              parts.push(inner.slice(start, i));
              start = i + 1;
          }
      }
      parts.push(inner.slice(start));
      return parts;
  }
  function parseFilterBracket(s) {
      let expr = s.slice(1).trim();
      if (expr.startsWith('(') && expr.endsWith(')'))
          expr = expr.slice(1, -1).trim();
      if (!expr)
          throw new Error('JSONPath 过滤表达式为空');
      return { type: 'filter', expr: parseFilter(expr) };
  }
  function parseSliceNumber(x) {
      const t = x.trim();
      if (t === '')
          return null;
      if (!/^-?\d+$/.test(t))
          throw new Error('JSONPath 切片必须是整数：' + t);
      return Number(t);
  }
  function parseSliceBracket(part) {
      const seg = part.split(':');
      if (seg.length > 3)
          throw new Error('JSONPath 切片格式错误：' + part);
      const sliceStep = seg.length === 3 ? parseSliceNumber(seg[2]) : 1;
      if (sliceStep === 0)
          throw new Error('JSONPath 切片步长不能为 0');
      return { type: 'slice', start: parseSliceNumber(seg[0]), end: parseSliceNumber(seg[1]), step: sliceStep };
  }
  function parseSingleBracketPart(part) {
      if (part[0] === '"' || part[0] === "'") {
          const got = parseStringLiteral(part, 0);
          if (got[1] !== part.length)
              throw new Error('JSONPath 方括号里有多余字符');
          return { type: 'key', name: got[0] };
      }
      if (part.includes(':'))
          return parseSliceBracket(part);
      if (/^-?\d+$/.test(part))
          return { type: 'index', index: Number(part) };
      return { type: 'key', name: part };
  }
  function parseBracketToken(inner) {
      const s = inner.trim();
      if (!s)
          throw new Error('JSONPath 的空方括号');
      if (s === '*')
          return { type: 'wildcard' };
      if (s.startsWith('?'))
          return parseFilterBracket(s);
      const parts = splitUnion(s);
      if (parts.length > 1)
          return { type: 'union', selectors: parts.map((p) => parseBracketToken(p)) };
      return parseSingleBracketPart(parts[0].trim());
  }
  function compile(path) {
      const src = String(path == null ? '' : path).trim();
      if (!src)
          throw new Error('JSONPath 不能为空');
      if (src[0] !== '$')
          throw new Error('JSONPath 必须以 $ 开头');
      const tokens = [];
      let i = 1;
      while (i < src.length) {
          const ch = src[i];
          if (/\s/.test(ch)) {
              i++;
              continue;
          }
          if (ch === '.') {
              if (src[i + 1] === '.') {
                  i += 2;
                  if (src[i] === '*') {
                      tokens.push({ type: 'recursive', selector: { type: 'wildcard' } });
                      i++;
                      continue;
                  }
                  if (src[i] === '[') {
                      const got = readBracket(src, i + 1);
                      tokens.push({ type: 'recursive', selector: parseBracketToken(got[0]) });
                      i = got[1];
                      continue;
                  }
                  const m = /^[^.[\]\s]+/.exec(src.slice(i));
                  if (!m)
                      throw new Error('JSONPath 的 .. 后面缺少键名');
                  tokens.push({ type: 'recursive', selector: { type: 'key', name: m[0] } });
                  i += m[0].length;
                  continue;
              }
              i++;
              if (src[i] === '*') {
                  tokens.push({ type: 'wildcard' });
                  i++;
                  continue;
              }
              if (src[i] === '[')
                  continue;
              const m = /^[^.[\]\s]+/.exec(src.slice(i));
              if (!m)
                  throw new Error('JSONPath 的点号后面缺少键名');
              tokens.push({ type: 'key', name: m[0] });
              i += m[0].length;
              continue;
          }
          if (ch === '[') {
              const got = readBracket(src, i + 1);
              tokens.push(parseBracketToken(got[0]));
              i = got[1];
              continue;
          }
          throw new Error('JSONPath 在位置 ' + i + ' 无法识别：' + src.slice(i));
      }
      return tokens;
  }
  /* ---------- 过滤表达式 ---------- */
  function splitLogical(text, op) {
      const parts = [];
      let quote = '', paren = 0, start = 0;
      for (let i = 0; i < text.length - 1; i++) {
          const ch = text[i];
          if (quote) {
              if (ch === '\\') {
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
          if (ch === '(')
              paren++;
          else if (ch === ')')
              paren--;
          else if (paren === 0 && text.slice(i, i + 2) === op) {
              parts.push(text.slice(start, i));
              start = i + 2;
              i++;
          }
      }
      parts.push(text.slice(start));
      return parts;
  }
  function stripOuterParens(text) {
      let s = text.trim();
      while (s.startsWith('(') && s.endsWith(')')) {
          let depth = 0, quote = '', valid = true;
          for (let i = 0; i < s.length; i++) {
              const ch = s[i];
              if (quote) {
                  if (ch === '\\') {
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
              if (ch === '(')
                  depth++;
              else if (ch === ')') {
                  depth--;
                  if (depth === 0 && i < s.length - 1) {
                      valid = false;
                      break;
                  }
              }
          }
          if (!valid)
              break;
          s = s.slice(1, -1).trim();
      }
      return s;
  }
  function findComparison(text) {
      let quote = '', paren = 0, bracket = 0;
      const ops = ['==', '!=', '<=', '>=', '=~', '!~', '<', '>'];
      for (let i = 0; i < text.length; i++) {
          const ch = text[i];
          if (quote) {
              if (ch === '\\') {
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
          if (ch === '(')
              paren++;
          else if (ch === ')')
              paren--;
          else if (ch === '[')
              bracket++;
          else if (ch === ']')
              bracket--;
          if (paren || bracket)
              continue;
          for (const op of ops) {
              if (text.startsWith(op, i))
                  return { op, left: text.slice(0, i).trim(), right: text.slice(i + op.length).trim() };
          }
      }
      return null;
  }
  function parseFilter(text) {
      const s = stripOuterParens(text);
      const ors = splitLogical(s, '||');
      if (ors.length > 1)
          return { type: 'or', items: ors.map((x) => parseFilter(x)) };
      const ands = splitLogical(s, '&&');
      if (ands.length > 1)
          return { type: 'and', items: ands.map((x) => parseFilter(x)) };
      if (s.startsWith('!'))
          return { type: 'not', item: parseFilter(s.slice(1)) };
      const cmp = findComparison(s);
      if (cmp) {
          if (!cmp.left || !cmp.right)
              throw new Error('JSONPath 过滤比较缺少操作数：' + s);
          return { type: 'cmp', op: cmp.op, left: parseOperand(cmp.left), right: parseOperand(cmp.right) };
      }
      return { type: 'truthy', operand: parseOperand(s) };
  }
  function isFilterPath(s) {
      return s === '@' || s === '$' || s.startsWith('@.') || s.startsWith('@[') || s.startsWith('$.') || s.startsWith('$[');
  }
  function parsePathOperand(s) {
      const rootSig = s[0];
      const rest = s.slice(1);
      if (rest && rest[0] !== '.' && rest[0] !== '[')
          throw new Error('JSONPath 过滤路径格式错误：' + s);
      return { type: 'path', root: rootSig, tokens: compile('$' + rest) };
  }
  function parseRegexOperand(s) {
      const last = s.lastIndexOf('/');
      if (last <= 0)
          throw new Error('JSONPath 正则缺少结束斜杠：' + s);
      return { type: 'regex', value: new RegExp(s.slice(1, last), s.slice(last + 1)) };
  }
  function parseLiteralOperand(s) {
      const quoted = (s[0] === '"' && s[s.length - 1] === '"') || (s[0] === "'" && s[s.length - 1] === "'");
      if (quoted)
          return { type: 'literal', value: parseStringLiteral(s, 0)[0] };
      if (s === 'true')
          return { type: 'literal', value: true };
      if (s === 'false')
          return { type: 'literal', value: false };
      if (s === 'null')
          return { type: 'literal', value: null };
      if (/^-?\d+(?:\.\d+)?$/.test(s))
          return { type: 'literal', value: Number(s) };
      throw new Error('JSONPath 过滤里无法识别的值：' + s);
  }
  function parseOperand(text) {
      const s = text.trim();
      if (isFilterPath(s))
          return parsePathOperand(s);
      if (s.startsWith('/') && s.length >= 2)
          return parseRegexOperand(s);
      return parseLiteralOperand(s);
  }
  function resolvePath(rootValue, curValue, tokens) {
      let arr = [curValue];
      for (const token of tokens)
          arr = step(arr, token, rootValue);
      return arr.length ? arr[0] : undefined;
  }
  function operandValue(op, item, rootValue) {
      if (op.type !== 'path')
          return op.value;
      return resolvePath(rootValue, op.root === '@' ? item : rootValue, op.tokens);
  }
  function compareRegex(op, left, right) {
      if (right.type !== 'regex')
          return false;
      const re = right.value;
      re.lastIndex = 0;
      const hit = re.test(String(left == null ? '' : left));
      return op === '!~' ? !hit : hit;
  }
  function compareFilterValues(op, a, b, right) {
      if (op === '=~' || op === '!~')
          return compareRegex(op, a, right);
      if (op === '==')
          return a === b;
      if (op === '!=')
          return a !== b;
      if (op === '<')
          return a < b;
      if (op === '<=')
          return a <= b;
      if (op === '>')
          return a > b;
      if (op === '>=')
          return a >= b;
      return false;
  }
  function evaluateFilter(filter, item, rootValue) {
      if (filter.type === 'or')
          return filter.items.some((x) => evaluateFilter(x, item, rootValue));
      if (filter.type === 'and')
          return filter.items.every((x) => evaluateFilter(x, item, rootValue));
      if (filter.type === 'not')
          return !evaluateFilter(filter.item, item, rootValue);
      if (filter.type === 'truthy') {
          const v = operandValue(filter.operand, item, rootValue);
          return Array.isArray(v) ? v.length > 0 : Boolean(v);
      }
      const right = filter.right;
      const a = operandValue(filter.left, item, rootValue);
      const b = operandValue(right, item, rootValue);
      return compareFilterValues(filter.op, a, b, right);
  }
  function applyWildcard(node) {
      if (Array.isArray(node))
          return node.slice();
      if (typeof node === 'object')
          return Object.keys(node).map((k) => node[k]);
      return [];
  }
  function applyKey(node, key) {
      if (typeof node === 'object' && !Array.isArray(node) && Object.prototype.hasOwnProperty.call(node, key)) {
          return [node[key]];
      }
      if (Array.isArray(node) && key === 'length')
          return [node.length];
      return [];
  }
  function applyIndex(node, raw) {
      if (!Array.isArray(node))
          return [];
      const idx = raw < 0 ? node.length + raw : raw;
      return idx >= 0 && idx < node.length ? [node[idx]] : [];
  }
  function applySlice(node, sel) {
      if (!Array.isArray(node))
          return [];
      const len = node.length;
      const stepSize = sel.step;
      let start = sel.start === null ? (stepSize > 0 ? 0 : len - 1) : sel.start;
      let end = sel.end === null ? (stepSize > 0 ? len : -len - 1) : sel.end;
      if (start < 0)
          start += len;
      if (end < 0 && sel.end !== null)
          end += len;
      if (stepSize > 0) {
          start = Math.max(0, start);
          end = Math.min(len, end);
          const out = [];
          for (let i = start; i < end; i += stepSize)
              out.push(node[i]);
          return out;
      }
      start = Math.min(len - 1, start);
      end = Math.max(-1, end);
      const out = [];
      for (let i = start; i > end; i += stepSize)
          out.push(node[i]);
      return out;
  }
  function applyUnion(node, selectors, rootValue) {
      const out = [];
      for (const sub of selectors)
          out.push(...applySelector(node, sub, rootValue));
      return out;
  }
  function applyFilter(node, expr, rootValue) {
      const items = Array.isArray(node) ? node : (node && typeof node === 'object' ? Object.values(node) : []);
      return items.filter((item) => evaluateFilter(expr, item, rootValue));
  }
  function applySelector(node, sel, rootValue) {
      if (node === null || node === undefined)
          return [];
      if (sel.type === 'wildcard')
          return applyWildcard(node);
      if (sel.type === 'key')
          return applyKey(node, sel.name);
      if (sel.type === 'index')
          return applyIndex(node, sel.index);
      if (sel.type === 'slice')
          return applySlice(node, sel);
      if (sel.type === 'union')
          return applyUnion(node, sel.selectors, rootValue);
      if (sel.type === 'filter')
          return applyFilter(node, sel.expr, rootValue);
      return [];
  }
  function descendants(node, out) {
      out.push(node);
      if (Array.isArray(node)) {
          for (const v of node)
              descendants(v, out);
      }
      else if (node && typeof node === 'object') {
          const obj = node;
          for (const k of Object.keys(obj))
              descendants(obj[k], out);
      }
      return out;
  }
  function step(nodes, token, rootValue) {
      const out = [];
      for (const node of nodes) {
          if (token.type === 'recursive') {
              for (const d of descendants(node, []))
                  out.push(...applySelector(d, token.selector, rootValue));
          }
          else {
              out.push(...applySelector(node, token, rootValue));
          }
      }
      return out;
  }
  function query(data, path) {
      const tokens = Array.isArray(path) ? path : compile(path);
      let nodes = [data];
      for (const token of tokens)
          nodes = step(nodes, token, data);
      return nodes;
  }

  return exports;
});
