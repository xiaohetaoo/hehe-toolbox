'use strict';
/* 门禁：src-node/ 与 src-renderer/ 严格 TypeScript 卫生检查。
 *   · 不允许 any / @ts-ignore / @ts-nocheck / @ts-expect-error / eslint-disable
 *   · 不允许 .js 文件混入 src-node/
 *   · 每个 .ts 源文件必须有对应运行路径产物，且每条 UMD 映射指向真实源文件 */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src-node');
const RENDERER_SRC = path.join(ROOT, 'src-renderer');
const UMD = path.join(__dirname, 'ts-umd.json');
const errors = [];

/* 用 TypeScript AST 判定 any 关键字：字符串字面量里的英文 any 不是类型，
 * 不能按行文本误报；注释由解析器自然忽略。 */
function findAnyTypeLines(text) {
  const sf = ts.createSourceFile('check.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const lines = new Set();
  const visit = (node) => {
    if (node.kind === ts.SyntaxKind.AnyKeyword) {
      const p = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      lines.add(p.line + 1);
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(sf, visit);
  return lines;
}

function walk(dir, out) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function scanDir(dir, isRenderer) {
  const files = fs.existsSync(dir) ? walk(dir, []) : [];
  let count = 0;
  for (const file of files) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    const label = isRenderer ? 'src-renderer' : 'src-node';
    if (file.endsWith('.js')) { errors.push(rel + '：' + label + ' 下只允许 .ts，不允许 .js'); continue; }
    if (!file.endsWith('.ts')) continue;
    count++;
    const text = fs.readFileSync(file, 'utf8');
    const lines = text.split(/\r?\n/);
    const anyLines = findAnyTypeLines(text);
    lines.forEach((line, i) => {
      const no = ':' + (i + 1) + ' ';
      if (anyLines.has(i + 1)) errors.push(rel + no + '出现 any 类型');
      if (/@ts-(ignore|nocheck|expect-error)/.test(line)) errors.push(rel + no + '出现 @ts- 豁免注释');
      if (/eslint-disable/.test(line)) errors.push(rel + no + '出现 eslint-disable');
    });
    if (!file.endsWith('.d.ts')) {
      const out = isRenderer
        ? path.join(ROOT, 'js', path.relative(dir, file).replace(/\.ts$/, '.js'))
        : path.join(ROOT, rel.replace(/^src-node\//, '').replace(/\.ts$/, '.js'));
      if (!fs.existsSync(out)) errors.push(rel + '：缺少编译产物 ' + path.relative(ROOT, out));
    }
  }
  return count;
}
const tsCount = scanDir(SRC, false) + scanDir(RENDERER_SRC, true);

let umd = {};
try { umd = JSON.parse(fs.readFileSync(UMD, 'utf8')); } catch (e) { errors.push('scripts/ts-umd.json 无法解析'); }
for (const key of Object.keys(umd)) {
  if (!fs.existsSync(path.join(SRC, key))) errors.push('ts-umd.json 指向不存在的源文件：' + key);
}

if (errors.length) {
  console.error('TypeScript 卫生检查失败：');
  for (const e of errors) console.error('  · ' + e);
  process.exit(1);
}
console.log('PASS  TypeScript 卫生检查通过（' + tsCount + ' 个源文件，0 个 any/豁免，UMD 映射 ' + Object.keys(umd).length + ' 条）');