/* 分支覆盖率近似度量（基于 TypeScript AST + 已落盘的 V8 coverage 原始数据，不新增依赖）。
 * 口径：统计显式 if/else 两臂、三元表达式两臂、switch 每个非空 case/default（不含 catch，与 Istanbul 分支口径一致）；
 * 每个臂取代表偏移，查 V8 最内层 range 的命中次数（任一次测试命中即算覆盖）。
 * 没有 else 的 if、&&/||/?? 短路、可选链因 V8 不提供可靠臂计数而暂不计入，避免伪精确。 */
'use strict';
const fs = require('fs');
const ts = require('typescript');

function armOffset(sf, node) {
  if (ts.isBlock(node)) {
    const first = node.statements[0];
    return first ? first.getStart(sf) : Math.max(node.getStart(sf), node.end - 1);
  }
  return node.getStart(sf);
}

function collectArms(src) {
  const sf = ts.createSourceFile('x.js', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const arms = [];
  const add = (node) => { arms.push(armOffset(sf, node)); };
  const walk = (node) => {
    if (ts.isIfStatement(node)) {
      if (node.elseStatement) { add(node.thenStatement); add(node.elseStatement); }
    } else if (ts.isConditionalExpression(node)) {
      add(node.whenTrue); add(node.whenFalse);
    } else if (ts.isSwitchStatement(node)) {
      for (const cl of node.caseBlock.clauses) {
        if (cl.statements && cl.statements.length) add(cl.statements[0]);
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(sf);
  return arms;
}

function countAt(entry, offset) {
  let best = null;
  for (const fn of (entry.functions || [])) {
    for (const rg of (fn.ranges || [])) {
      if (rg.startOffset <= offset && offset < rg.endOffset) {
        const len = rg.endOffset - rg.startOffset;
        if (!best || len < best.len || (len === best.len && rg.startOffset > best.start)) {
          best = { len, start: rg.startOffset, count: rg.count };
        }
      }
    }
  }
  return best ? best.count > 0 : false;
}

function analyze(rawFiles, urlToPath, wantRel) {
  const byRel = new Map();
  for (const f of rawFiles) {
    let j;
    try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { continue; }
    for (const entry of (j.result || [])) {
      const abs = urlToPath(entry.url);
      if (!abs) continue;
      const rel = wantRel(abs);
      if (!rel) continue;
      if (!byRel.has(rel)) byRel.set(rel, []);
      byRel.get(rel).push(entry);
    }
  }
  const out = new Map();
  for (const [rel, entries] of byRel) {
    let armOffsets = [];
    try {
      const src = fs.readFileSync(entries[0].url ? require('url').fileURLToPath(entries[0].url) : '', 'utf8');
      armOffsets = collectArms(src);
    } catch (e) { continue; }
    if (!armOffsets.length) { out.set(rel, { all: 0, hit: 0, pct: 100 }); continue; }
    let hit = 0;
    for (const off of armOffsets) {
      if (entries.some((en) => countAt(en, off))) hit++;
    }
    out.set(rel, { all: armOffsets.length, hit, pct: hit / armOffsets.length });
  }
  return out;
}

module.exports = { collectArms, countAt, analyze };
