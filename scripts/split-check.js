'use strict';
/* 拆分安全检查器。
 *
 * ============ 解决什么 ============
 * 拆了两次之后，崩溃的原因固定是那几类，但每次都是"跑起来才知道"：
 *   ① 跨域共享的 let/const 被一起搬走 → 其他域引用未定义
 *   ② 定义在注册调用之后（TDZ）→ 启动弹 ReferenceError
 *   ③ 被其他域共用的函数搬走后没人 require → 调用时 undefined
 *   ④ 测试在 main.js 里搜片段 → 搬走后找不到（假红）
 *
 * 这个脚本把四类风险都做成静态检查，在**改文件之前**就能知道。
 *
 * ============ 用法 ============
 *   node scripts/split-check.js "exec / process"
 *   node scripts/split-check.js "全局文件搜索"
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MAIN = path.join(ROOT, 'main.js');
const { locateDomain, topLevelDefs, localDefs, usedExternals } = require('./split-ipc-domain');

/**
 * 找出「本域定义、但域外也在用」的名字 —— 它们搬走后必须反向导出，
 * 或者根本不该搬（是跨域共享状态的声明）。
 */
function sharedStateCheck(bodySrc, locals, wholeSrc, domainRange) {
  const lines = wholeSrc.split(/\r?\n/);
  const outside = lines.slice(0, domainRange.start - 1).join('\n')
    + '\n' + lines.slice(domainRange.end).join('\n');

  const shared = [];
  for (const name of locals) {
    /* 只关心「函数/常量声明」，不关心普通局部变量 */
    const declRe = new RegExp('^(?:async\\s+)?function\\s+' + name + '\\b|^(?:const|let)\\s+' + name + '\\s*=', 'm');
    if (!declRe.test(bodySrc)) continue;
    /* 排除纯局部（如函数内的临时变量）：它们不会以顶层形式出现 */
    const topLevelDecl = lines.some((l) => new RegExp('^(?:async\\s+)?function\\s+' + name + '\\b|^(?:const|let)\\s+' + name + '\\s*=').test(l)
      && lines.indexOf(l) >= domainRange.start - 1 && lines.indexOf(l) <= domainRange.end);
    if (!topLevelDecl) continue;

    const usedOutside = new RegExp('(?:^|[^.\\w$\'"`])' + name.replace(/\$/g, '\\$') + '(?![\\w$])').test(outside);
    if (usedOutside) shared.push(name);
  }
  return shared;
}

/**
 * 判断哪些名字是「跨域共享的 let/const 声明」——
 * 这类**不能被搬走**（搬走后 main.js 里的引用会未定义），
 * 或者必须以 getter/setter 形式传递。
 */
function movableStateCheck(bodySrc, locals, wholeSrc, domainRange) {
  const lines = wholeSrc.split(/\r?\n/);
  const outside = lines.slice(0, domainRange.start - 1).join('\n')
    + '\n' + lines.slice(domainRange.end).join('\n');
  const result = [];
  for (const name of locals) {
    /* 只找顶层 let/const（排除 function） */
    const declLine = lines.findIndex((l, i) =>
      i >= domainRange.start - 1 && i <= domainRange.end &&
      new RegExp('^(?:const|let)\\s+' + name + '\\s*=').test(l));
    if (declLine < 0) continue;
    const isLet = /^let\s/.test(lines[declLine].trim());
    const usedOutside = new RegExp('(?:^|[^.\\w$\'"`])' + name.replace(/\$/g, '\\$') + '(?![\\w$])').test(outside);
    if (usedOutside) {
      result.push({ name, kind: isLet ? 'let' : 'const', line: declLine + 1, mutable: isLet });
    }
  }
  return result;
}

/** 哪些测试文件在 main.js 里搜本域的特征串 */
function affectedTests(bodySrc) {
  const dir = path.join(ROOT, 'scripts');
  const probes = [];
  /* 从本域里抓 CH.XXX.YYY 作为特征串 */
  for (const m of bodySrc.matchAll(/CH\.([A-Z0-9_]+)\.([A-Z0-9_]+)/g)) {
    probes.push(m[0]);
  }
  const uniq = [...new Set(probes)];
  const hits = [];
  for (const f of fs.readdirSync(dir)) {
    if (!/^test-.*\.js$/.test(f)) continue;
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    /* 只看是否读了 main.js */
    if (!/readSrc\('main\.js'\)|readMain\(\)/.test(src)) continue;
    const matched = uniq.filter((p) => src.includes(p));
    if (matched.length) hits.push({ file: f, probes: matched.slice(0, 4) });
  }
  return hits;
}

function check(keyword) {
  const wholeSrc = fs.readFileSync(MAIN, 'utf8');
  const lines = wholeSrc.split(/\r?\n/);
  const loc = locateDomain(lines, keyword);
  if (!loc) { console.log('✗ 找不到域：' + keyword); return false; }

  const body = lines.slice(loc.start - 1, loc.end);
  const bodySrc = body.join('\n');
  const locals = localDefs(bodySrc);
  const defs = topLevelDefs(wholeSrc);
  const externals = usedExternals(bodySrc, defs, locals);

  console.log('=== 拆分安全检查：' + loc.title + ' ===');
  console.log('范围 L' + loc.start + ' ~ L' + loc.end + '（' + body.length + ' 行）');
  console.log('');

  /* ---- ① 跨域共享的 let/const（最危险） ---- */
  const sharedMut = movableStateCheck(bodySrc, locals, wholeSrc, loc);
  console.log('① 跨域共享的可变状态（搬走会断，必须先提出来）：');
  if (!sharedMut.length) console.log('   无');
  for (const s of sharedMut) {
    console.log('   ⚠ ' + s.name + '（' + s.kind + '，L' + s.line + '）'
      + (s.mutable ? ' → 必须提到 main.js 顶层' : ' → 可由模块导出'));
  }

  /* ---- ② 被域外使用的函数 ----
   * 【必须区分三种情况，否则会给出错误建议】踩过一次：
   *   a) 纯函数、只有本域封装用 → 反向导出即可
   *   b) **基础工具**（如 psSingleQuote）：域内定义、域外多处使用，
   *      搬走后 main.js 的使用点全部未定义 → 启动直接崩。
   *      这类必须**提到 main.js 顶层**，不能反向导出。
   *   c) main.js 自己的顶层函数被本域使用 → 那是依赖，不是导出项。
   *
   * 判据：看它在域外「被使用」的次数与形态 ——
   *   如果域外既有定义又有使用，说明 main.js 有自己的实现（情况 c，跳过）；
   *   如果域外只有使用、没有定义，且使用点多于 1，倾向于基础工具（情况 b）。 */
  const outsideLines = lines.slice(0, loc.start - 1).concat(lines.slice(loc.end));
  const outsideSrc = outsideLines.join('\n');
  const allShared = sharedStateCheck(bodySrc, locals, wholeSrc, loc);
  const tools = [];
  const exportable = [];
  for (const n of allShared) {
    if (sharedMut.some((s) => s.name === n)) continue;
    const esc = n.replace(/\$/g, '\\$');
    /* 域外是否已有同名定义？有 → 情况 c，是依赖不是导出项 */
    const definedOutside = new RegExp(
      '^(?:async\\s+)?function\\s+' + esc + '\\b|^(?:const|let|var)\\s+' + esc + '\\s*=', 'm').test(outsideSrc);
    if (definedOutside) continue;
    /* 域外使用点计数 */
    const uses = (outsideSrc.match(new RegExp('(?:^|[^.\\w$\'"`])' + esc + '(?![\\w$])', 'g')) || []).length;
    if (uses >= 2) tools.push({ name: n, uses });
    else exportable.push({ name: n, uses });
  }

  console.log('\n② 基础工具函数（域内定义、域外多处使用）→ 必须提到 main.js 顶层：');
  if (!tools.length) console.log('   无');
  tools.forEach((t) => console.log('   ⚠ ' + t.name + '（域外 ' + t.uses + ' 处使用）'));

  console.log('\n②b 可反向导出的（域外只用一次，通常是启动钩子）：');
  if (!exportable.length) console.log('   无');
  exportable.forEach((t) => console.log('   · ' + t.name));

  /* ---- ③ TDZ 风险 ---- */
  const tdz = externals.filter((e) => e.kind !== 'function' && e.line > loc.start);
  console.log('\n③ TDZ 风险（定义在域之后，注册调用不能就地）：');
  if (!tdz.length) console.log('   无（可就地注册）');
  tdz.forEach((e) => console.log('   ⚠ ' + e.name + '（L' + e.line + '）'));

  /* ---- ④ 受影响的测试 ---- */
  const tests = affectedTests(bodySrc);
  console.log('\n④ 需要在 main.js 之外加读本域的测试：');
  if (!tests.length) console.log('   无');
  tests.forEach((t) => console.log('   · ' + t.file + '  （搜 ' + t.probes.join(' / ') + '）'));

  /* ---- ⑤ 结论 ---- */
  const blockers = sharedMut.filter((s) => s.mutable).length + (tdz.length ? 1 : 0);
  console.log('\n=== 结论 ===');
  if (blockers === 0 && !sharedMut.length) {
    console.log('✓ 可以安全搬迁（就地在原位置注册）');
  } else {
    console.log('⚠ 搬迁前必须处理上面标 ⚠ 的项');
  }
  console.log('预计影响 ' + tests.length + ' 个测试文件');

  return true;
}

if (require.main === module) {
  const kw = process.argv[2];
  if (!kw) { console.log('用法：node scripts/split-check.js "<域关键词>"'); process.exit(1); }
  process.exit(check(kw) ? 0 : 1);
}

module.exports = { check, sharedStateCheck, movableStateCheck, affectedTests };
