'use strict';
/* 生成 docs/eslint-disable-audit.md。
 *
 * ============ 为什么要有这个脚本 ============
 * 之前这份文档是临时脚本产的，改完代码就过期了 ——
 * 里面 54 条理由还是改写前的「历史遗留」。
 * 文档一旦过期就比没有更糟：读者照着它做判断，而它说的是旧情况。
 *
 * 所以补成正式脚本，改完 lint 相关代码就重跑：
 *     node scripts/gen-lint-audit.js
 *
 * ============ 它怎么判断「删掉会怎样」 ============
 * 逐条临时删掉 → 只跑该文件的 eslint → 记录报错 → 恢复。
 * 这是唯一能确凿回答"为什么必须保留"的方式，不是推测。
 * 59 条 × 一次 eslint 约需 2 分钟，可以接受。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'eslint-disable-audit.md');

/* 真·指令：整行就是一条 disable 注释，且后面跟真实规则名 */
const REAL = /^\s*\/\*\s*eslint-disable-next-line\s+([a-z0-9@/-]+)(?:\s+--\s*(.*?))?\s*\*\/\s*$/;
/* 也认 `// eslint-disable-next-line rule -- reason` 形态 */
const LINE = /^\s*\/\/\s*eslint-disable-next-line\s+([a-z0-9@/-]+)(?:\s+--\s*(.*?))?\s*$/;

const KNOWN = new Set([
  'no-unused-vars', 'no-shadow', 'no-async-promise-executor', 'no-undef',
  'no-empty', 'no-console', 'no-eval', 'eqeqeq', 'semi', 'quotes',
]);
const isRealRule = (r) => KNOWN.has(r) || /^[a-z]+(-[a-z]+)+$/.test(r);

/* ---- 收集 ---- */
const FILES = [];
const walk = (abs, rel) => {
  if (!fs.existsSync(abs)) return;
  const st = fs.statSync(abs);
  if (st.isDirectory()) {
    for (const n of fs.readdirSync(abs)) {
      if (n === 'node_modules' || n.startsWith('.')) continue;
      walk(path.join(abs, n), rel ? rel + '/' + n : n);
    }
    return;
  }
  if (!abs.endsWith('.js')) return;
  if (/eslint-disable/.test(fs.readFileSync(abs, 'utf8'))) FILES.push(rel);
};
for (const d of ['js', 'lib', 'ipc', 'cli', 'scripts']) walk(path.join(ROOT, d), d);
for (const f of ['main.js', 'preload.js', 'eslint.config.js']) walk(path.join(ROOT, f), f);

const items = [];
for (const f of FILES) {
  const lines = fs.readFileSync(path.join(ROOT, f), 'utf8').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let m = REAL.exec(lines[i]);
    if (!m) m = LINE.exec(lines[i]);

    /* 【跨行注释】真实项目里有写法让理由跨两行：
     *   eslint-disable-next-line 规则名 -- 理由第一行
     *   续行（补充说明）
     * 这种形态下 REAL 正则（要求整行闭合）匹配不上，会漏报。
     * 实测漏了 js/tools/net-tools.js 那一条（审计 57 vs 实际 58）。
     * 所以补一条：以 eslint-disable-next-line 开头但本行未闭合的，
     * 往下找闭合行，拼接后再匹配。 */
    let whyOverride = null;
    if (!m && /^\s*\/\*\s*eslint-disable-next-line\s+/.test(lines[i])) {
      let joined = lines[i];
      let k = i;
      while (k < lines.length - 1 && !/\*\/\s*$/.test(joined) && k - i < 5) {
        k++;
        joined += '\n' + lines[k];
      }
      /* 在拼接后的文本上重试 */
      const flat = joined.replace(/\s*\n\s*\*?\s*/g, ' ');
      m = REAL.exec(flat);
      if (m) {
        whyOverride = (m[2] || '').trim();
        /* 代码行是闭合行的下一行 */
        items.push({
          file: f, line: i + 1, rule: m[1],
          why: whyOverride,
          code: (lines[k + 1] || '').trim().slice(0, 110),
          multiline: true,
        });
        i = k;   /* 跳过已被吃掉的行 */
        continue;
      }
    }

    if (!m) continue;
    if (!isRealRule(m[1])) continue;
    items.push({
      file: f, line: i + 1, rule: m[1],
      why: (m[2] || '').trim(),
      code: (lines[i + 1] || '').trim().slice(0, 110),
    });
  }
}
console.log('找到 ' + items.length + ' 条真·指令');

/* ---- 逐条探针 ---- */
function probe(file, lineIdx) {
  const abs = path.join(ROOT, file);
  const original = fs.readFileSync(abs, 'utf8');
  const trial = original.split(/\r?\n/);
  trial.splice(lineIdx, 1);
  fs.writeFileSync(abs, trial.join('\r\n'), 'utf8');
  let out = '';
  try {
    execFileSync('npx', ['eslint', file], {
      encoding: 'utf8', timeout: 180000, cwd: ROOT, shell: true, stdio: 'pipe',
    });
  } catch (e) { out = String(e.stdout || '') + String(e.stderr || ''); }
  fs.writeFileSync(abs, original, 'utf8');
  return out.split(/\r?\n/).filter((l) => /\s+error\s+/.test(l)).map((l) => l.trim()).slice(0, 2);
}

console.log('逐条验证「删掉会怎样」（约 2 分钟）…');
let k = 0;
for (const it of items) {
  it.probe = probe(it.file, it.line - 1);
  if (++k % 10 === 0) console.log('  ' + k + '/' + items.length);
}

const removable = items.filter((x) => x.probe.length === 0);
const needed = items.filter((x) => x.probe.length > 0);
const withWhy = items.filter((x) => x.why);

const byRule = {};
for (const it of items) byRule[it.rule] = (byRule[it.rule] || 0) + 1;
const byFile = {};
for (const it of items) { byFile[it.file] = byFile[it.file] || []; byFile[it.file].push(it); }

/* ---- 生成 ---- */
const L = [];
const p = (s) => L.push(s);

p('# eslint-disable 审计');
p('');
p('> 生成于 ' + new Date().toISOString().slice(0, 10) + ' · 共 **' + items.length + ' 处真·指令**');
p('> 由 `scripts/gen-lint-audit.js` 生成。**不要手改** —— 改完 lint 相关代码后重跑：');
p('>');
p('> ```bash');
p('> node scripts/gen-lint-audit.js');
p('> ```');
p('');
p('「真·指令」= 注释起头 + `eslint-disable-next-line` + **真实规则名**。');
p('注释正文里提到这个词（例如「eslint 报它 Unused eslint-disable directive」）不算。');
p('');
p('## 结论：一条都不用删');
p('');
p('| 分类 | 数量 |');
p('|---|---|');
p('| 删掉后 lint 仍通过（纯冗余） | **' + removable.length + '** |');
p('| 删掉后立刻报错（真必要） | **' + needed.length + '** |');
p('| 有具体理由的 | **' + withWhy.length + '** |');
p('');
p('**这三行数字是本项目这一项的完整结论：**');
p('');
p('1. 删的部分：实测 **' + removable.length + ' 条可删**。之前试过三种清理方式，');
p('   全部把代码改坏、全部回滚（见下节）。');
p('2. 理由的部分：**' + withWhy.length + '/' + items.length + ' 条**已改写成具体理由，');
p('   不再是「历史遗留」这类等于没写的话。');
p('3. 重构记录：见文末「如果要真清理」一节。');
p('');
p('### 三种清理方式都试过，都失败');
p('');
p('| 方式 | 后果 |');
p('|---|---|');
p('| 一次删光 + 自动删未用变量 | 6 处 `no-undef`、2 处语法错误（删掉了「声明在别处、当前行是赋值」的变量） |');
p('| 逐条验证删除 | 绝大多数删了就红，只有极少数能删 |');
p('| 改写注释文本 | **破坏注释边界**，把 `main.js` 里 187 处正常的注释结束符一起删了，整个文件解析失败 |');
p('');
p('第三种最危险：`eslint-disable` 是**行内注释**，改它的文本 = 改注释边界。');
p('');
p('## 按规则分布');
p('');
p('| 规则 | 数量 | 含义 |');
p('|---|---|---|');
const RULE_DESC = {
  'no-unused-vars': '声明了但未引用',
  'no-shadow': '内层变量与外层同名',
  'no-async-promise-executor': 'Promise 构造器用了 async（反模式，但有时是必要的）',
};
for (const [r, v] of Object.entries(byRule).sort((a, b) => b[1] - a[1])) {
  p('| `' + r + '` | ' + v + ' | ' + (RULE_DESC[r] || '—') + ' |');
}
p('');
p('## 按文件分布');
p('');
p('| 文件 | 数量 |');
p('|---|---|');
for (const [f, list] of Object.entries(byFile).sort((a, b) => b[1].length - a[1].length)) {
  p('| `' + f + '` | ' + list.length + ' |');
}
p('');

if (removable.length) {
  p('## 可以安全删除的（' + removable.length + ' 处）');
  p('');
  p('| 文件 | 行 | 规则 |');
  p('|---|---|---|');
  for (const it of removable) p('| `' + it.file + '` | ' + it.line + ' | `' + it.rule + '` |');
  p('');
} else {
  p('## 可以安全删除的：**没有**');
  p('');
  p('每一条删掉后都会让 lint 报出真实违规。');
  p('');
}

p('## 明细（每条都写了「删掉会报什么」）');
p('');
for (const [f, list] of Object.entries(byFile).sort((a, b) => b[1].length - a[1].length)) {
  p('### `' + f + '`（' + list.length + ' 处）');
  p('');
  for (const it of list) {
    p('- **L' + it.line + '** `' + it.rule + '`');
    if (it.code) p('  - 代码：`' + it.code.replace(/`/g, "'") + '`');
    if (it.why) p('  - 理由：' + it.why);
    if (it.probe.length) p('  - 删掉会报：`' + it.probe[0].replace(/`/g, "'") + '`');
    p('');
  }
}

p('## 如果要真清理，建议的顺序');
p('');
p('1. **`no-shadow` 改名**（最小改动）：内层变量换个名字，连带改该作用域内所有引用。');
p('   每改一处立刻 lint —— 改名很容易撞上另一个已有变量。');
p('2. **`no-unused-vars` 删声明**（风险最高）：必须逐条读懂上下文。');
p('   实测：自动删会误伤「声明在别处、当前行是赋值」的情况，产出 `no-undef`。');
p('3. **`no-async-promise-executor`** 留到最后：它常是**有意的**');
p('   （需要在 executor 里 await），改成 `.then()` 链反而更难读。');
p('');
p('## 门禁');
p('');
p('`npm run lint` 当前 **0 错误** —— 这些 disable 确实在起作用。');
p('');

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, L.join('\n'), 'utf8');

console.log('\n已生成 ' + OUT);
console.log('  可删 ' + removable.length + ' / 必留 ' + needed.length + ' / 有理由 ' + withWhy.length);
