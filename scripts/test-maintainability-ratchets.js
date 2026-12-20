'use strict';
/* 维护性棘轮：只允许变好，不允许悄悄变差。
 *
 * 五类指标：
 *   · 测试里的源码正则断言总量 —— 防止继续用「匹配源码文本」代替行为测试；
 *   · 源码断言里锁中文文案的条数 —— 防止新断言把文案原文焊死（M5）；
 *   · 未标 i18n 的工具页数量 —— 只允许减少；
 *   · 巨型文件的行数上限 —— 只允许拆分后下降，不允许继续长胖；
 *   · 巨型文件里「过于复杂的函数」数量与最高复杂度 —— 只允许降。
 *
 * 【为什么第四条要和行数分开】
 * 行数只回答「文件多长」，回答不了「里面的函数有多难读」。实测
 * ipc/media-ffmpeg.js 1884 行里有 10 个函数复杂度超过 15、
 * ipc/fs-ops.js 1737 行里同样是 10 个 —— 行数棘轮对它们是绿的，
 * 但真正让改动变危险的是这些函数，不是总行数。两条一起钉住，
 * 才既不许「横向变长」也不许「纵向变绕」。
 *
 * 跑 `node scripts/test-maintainability-ratchets.js --write` 重拍基线。
 * 重拍必须出现在 diff 里，评审能看见是哪一个指标被放宽。
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');
const { readSrc } = require('./lib/harness');
const assertScan = require('./lib/source-assert-scan');

const ROOT = path.join(__dirname, '..');
const BASE = path.join(__dirname, 'maintainability-baseline.json');
const GIANT = [
  'main.js', 'js/app.js', 'ipc/dir-acl-links.js', 'ipc/media-ffmpeg.js',
  'ipc/fs-ops.js', 'js/tools/sys-tools.js', 'js/tools/file-tools.js', 'js/ui.js',
  /* 【lib/settings-panel.js 是补进来的第九个】它 2182 行，是 lib 里最长的一个，
   * 此前不在名单里 —— 于是「设置页的绘制逻辑」是唯一可以无限增长而无人拦的
   * 大文件。设置页恰恰是最容易被追加开关的地方，漏掉它等于漏掉最常用的一条。 */
  'lib/settings-panel.js',
];

/* 复杂度阈值与计数口径
 *
 * 【为什么是 15】ESLint 的 complexity 默认阈值就是 10（"超过 10 就提示拆"），
 * 但按 10 计，本仓库一次性会有 300 多个函数超标 —— 那不叫棘轮，叫一次性
 * 灾难。15 是「确实绕，但还没到非改不可」的分界；把这个数字钉住、只许降，
 * 就能在不动老代码的前提下拦住新增的复杂函数。
 *
 * 【口径与 ESLint 的 complexity 对齐】1 + 分支点数量，分支点包括
 * if / 三元 / && || ?? / for / for-in / for-of / while / do-while /
 * case（default 不算）/ catch / 默认参数。嵌套函数的复杂度单独计，
 * 不计入外层 —— 否则一个包了十个回调的函数会被误判成极复杂。 */
const COMPLEXITY_LIMIT = 15;

/** 通用 AST 遍历：不依赖 acorn-walk，凡是有 type 字段的对象都当节点访问。 */
function walkAst(node, visit, parent) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) walkAst(child, visit, parent);
    return;
  }
  if (typeof node.type === 'string') visit(node, parent);
  for (const key of Object.keys(node)) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
    walkAst(node[key], visit, node);
  }
}

const FUNCTION_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const BRANCH_TYPES = new Set([
  'IfStatement', 'ConditionalExpression', 'LogicalExpression',
  'ForStatement', 'ForInStatement', 'ForOfStatement',
  'WhileStatement', 'DoWhileStatement', 'CatchClause', 'AssignmentPattern',
]);

/** 算一个源文件的函数复杂度清单：[{ name, line, complexity }]。 */
function functionComplexities(src, filename) {
  const ast = acorn.parse(src, { ecmaVersion: 2022, sourceType: 'module', locations: true, allowHashBang: true });
  const out = [];
  /* 收集所有函数节点，然后对每个函数单独数它「自己的」分支点：
   * 遍历它的子树时，遇到函数节点就剪枝（那个函数的分支算它自己的）。 */
  walkAst(ast, (node) => {
    if (!FUNCTION_TYPES.has(node.type)) return;
    let complexity = 1;
    const visit = (n) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { for (const c of n) visit(c); return; }
      if (typeof n.type === 'string') {
        /* 子函数剪枝；但它的参数默认值仍属于本函数，不能一起剪掉。 */
        if (FUNCTION_TYPES.has(n.type) && n !== node) {
          for (const p of n.params || []) visit(p);
          return;
        }
        if (BRANCH_TYPES.has(n.type)) complexity++;
        /* switch 的每个 case 加一次，default 不加（与 ESLint 一致）。 */
        if (n.type === 'SwitchCase' && n.test) complexity++;
      }
      for (const key of Object.keys(n)) {
        if (key === 'type' || key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
        visit(n[key]);
      }
    };
    /* 参数默认值先算（AssignmentPattern 在 params 里），再算函数体。 */
    for (const p of node.params || []) visit(p);
    visit(node.body);
    const name = node.id && node.id.name
      ? node.id.name
      : (node.parentName || '(匿名)');
    out.push({ name, line: node.loc ? node.loc.start.line : 0, complexity });
  });
  if (!out.length) out.push({ name: '(无函数)', line: 1, complexity: 1 });
  return out;
}

function walk(dir, out) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out);
    else if (ent.name.endsWith('.js')) out.push(p);
  }
  return out;
}

function measure() {
  const tests = fs.readdirSync(path.join(ROOT, 'scripts'))
    .filter((f) => /^test-.*\.js$/.test(f));
  let sourceAssertions = 0;
  for (const f of tests) {
    const src = readSrc('scripts/' + f, { raw: true });
    sourceAssertions += (src.match(/readSrc\(/g) || []).length;
  }

  const toolFiles = walk(path.join(ROOT, 'js', 'tools'), []);
  let unI18n = 0;
  for (const f of toolFiles) {
    const src = readSrc(path.relative(ROOT, f), { raw: true });
    if (!/register\(\{/.test(src)) continue;
    if (!/i18n:\s*true/.test(src)) unI18n++;
  }

  /* 源码断言里「匹配串本身含中文文案」的条数（M5）。
   * 只看断言行去掉尾部错误说明之后的代码部分 —— 失败提示是中文不算。
   * 错误说明是 assert.ok(…, '说明') 的最后一个实参，取行内最后一处 `, '`
   * 之前的部分（不能用第一个：正则里常有 `, 'left',` 这样的状态实参）。
   * 这类断言锁的是文案原文，改一个字就系列变红，也是 i18n 推进时
   * 「每翻一条红一片」的来源；④ 起状态行改挂语义状态，这类断言应改锁状态。 */
  let cjkSourceAssertions = 0;
  for (const r of assertScan.scanAll()) {
    for (const a of r.asserts) {
      const cut = Math.max(a.text.lastIndexOf(", '"), a.text.lastIndexOf(', "'), a.text.lastIndexOf(', `'));
      const code = cut > 0 ? a.text.slice(0, cut) : a.text;
      if (/[\u4e00-\u9fff]/.test(code)) cjkSourceAssertions++;
    }
  }

  const files = {};
  const complexity = {};
  for (const rel of GIANT) {
    const src = readSrc(rel, { raw: true, fileOnly: rel === 'main.js' });
    files[rel] = src.split(/\r?\n/).length;
    const list = functionComplexities(src, rel);
    complexity[rel] = {
      over: list.filter((f) => f.complexity > COMPLEXITY_LIMIT).length,
      max: list.reduce((m, f) => Math.max(m, f.complexity), 0),
    };
  }
  return { sourceAssertions, unI18nTools: unI18n, cjkSourceAssertions, giantFiles: files, complexity };
}

function main() {
  const now = measure();
  if (process.argv.includes('--write')) {
    fs.writeFileSync(BASE, JSON.stringify(now, null, 2) + '\n');
    console.log('已写入 ' + path.relative(ROOT, BASE) + '：' + JSON.stringify(now));
    return;
  }
  const base = require(BASE);
  let failed = 0, passed = 0;
  const t = (name, fn) => {
    try { fn(); passed++; console.log('PASS  ' + name); }
    catch (e) { failed++; console.log('FAIL  ' + name + '：' + e.message); }
  };

  t('M1 源码正则断言不再增加', () => {
    assert.ok(now.sourceAssertions <= base.sourceAssertions,
      `readSrc() 从 ${base.sourceAssertions} 增到 ${now.sourceAssertions}；新测试请优先测行为/纯函数`);
  });
  t('M2 未迁移 i18n 的工具页只减不增', () => {
    assert.ok(now.unI18nTools <= base.unI18nTools,
      `未标 i18n 的工具页从 ${base.unI18nTools} 增到 ${now.unI18nTools}`);
  });
  t('M5 源码断言里锁中文文案的条数只减不增', () => {
    /* 锁的是：新写的源码断言拿中文文案原文当匹配串 —— 文案一改就红一片，
     * 也是 i18n 推进时每翻一条红一片的来源。状态类断言改锁语义状态
     * （'left' / 'running' 等），需要锁文案的应改写成行为断言。 */
    if (typeof base.cjkSourceAssertions !== 'number') return;
    assert.ok(now.cjkSourceAssertions <= base.cjkSourceAssertions,
      `源码断言里匹配串含中文文案的从 ${base.cjkSourceAssertions} 增到 ${now.cjkSourceAssertions}；`
      + '请改锁语义状态或写成行为断言');
  });
  t('M3 巨型文件不再变长', () => {
    for (const rel of GIANT) {
      const max = base.giantFiles[rel];
      assert.ok(now.giantFiles[rel] <= max,
        `${rel} 从 ${max} 行增到 ${now.giantFiles[rel]} 行；请先拆分再继续加功能`);
    }
  });
  t('M4 巨型文件里过于复杂的函数只减不增', () => {
    /* 锁的是：在巨型文件里新写一个复杂度 20 的函数。行数棘轮拦不住
     * （少写几行注释就抵掉了），而真正让下次改动出事故的就是这种函数。
     * 两条子指标：超阈值函数个数、该文件最高复杂度 —— 后者防「数量没变
     * 但单个变得更绕」。 */
    const cmp = base.complexity || {};
    for (const rel of GIANT) {
      const b = cmp[rel];
      if (!b) continue;                 // 老基线没有这一项时跳过，便于分批引入
      const n = now.complexity[rel];
      assert.ok(n.over <= b.over,
        `${rel} 复杂度 >${COMPLEXITY_LIMIT} 的函数从 ${b.over} 个增到 ${n.over} 个；请拆函数而不是继续加分支`);
      assert.ok(n.max <= b.max,
        `${rel} 最高复杂度从 ${b.max} 升到 ${n.max}；请拆函数而不是继续加分支`);
    }
  });

  if (failed) {
    console.log(`结果: ${failed} 失败`);
    process.exit(1);
  }
  console.log(`结果: ${passed} 通过 / 0 失败`);
}

main();
