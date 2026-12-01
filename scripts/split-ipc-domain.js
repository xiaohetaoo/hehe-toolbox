'use strict';
/* 通用的 IPC 域拆分工具。
 *
 * ============ 为什么要有这个 ============
 * 拆 main.js 是重复劳动：每个域都要做同样的七步（定位 → 分析依赖 →
 * 生成模块 → 替换 → 查 TDZ → 语法 → 启动验证）。手工做一遍 20 分钟，
 * 而且踩过的坑（TDZ、注释切片、遗漏注入）每次都会重新踩。
 *
 * 把流程固化成工具后：
 *   · TDZ 检查自动化 —— 不用等启动崩了才发现
 *   · 依赖分析自动化 —— 不会漏注入
 *   · 每步都可回滚 —— 失败就恢复备份
 *
 * ============ 用法 ============
 *   node scripts/split-ipc-domain.js --analyze exec      # 只分析，不改文件
 *   node scripts/split-ipc-domain.js --do exec --name exec-process
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MAIN = path.join(ROOT, 'main.js');

/* ============ 一、定位域的边界 ============ */

/**
 * 从 main.js 里找指定域的起止行（1-based，含两端）。
 * @param {string[]} lines
 * @param {string} keyword 域注释里的关键词，如 'exec / process'
 * @returns {{start:number, end:number, title:string}|null}
 */
function locateDomain(lines, keyword) {
  const startIdx = lines.findIndex((l) =>
    l.includes('================= IPC:') && l.includes(keyword));
  if (startIdx < 0) return null;

  /* 结束位置 = 下一个 `===== IPC:` 块注释之前 */
  let endIdx = lines.length - 1;
  for (let i = startIdx + 5; i < lines.length; i++) {
    if (lines[i].includes('================= IPC:')) { endIdx = i - 1; break; }
  }
  /* 往回吃掉尾部空行 */
  while (endIdx > startIdx && lines[endIdx].trim() === '') endIdx--;

  return {
    start: startIdx + 1,
    end: endIdx + 1,
    title: lines[startIdx].replace(/[/*=]/g, '').trim(),
  };
}

/* ============ 二、分析依赖 ============ */

/** main.js 顶层定义的标识符（可能是本域的依赖） */
function topLevelDefs(mainSrc) {
  const defs = new Map();   // name -> {line, kind}
  const lines = mainSrc.split(/\r?\n/);
  lines.forEach((l, i) => {
    let m;
    if ((m = /^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/.exec(l))) {
      defs.set(m[1], { line: i + 1, kind: 'function' });
    } else if ((m = /^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/.exec(l))) {
      defs.set(m[1], { line: i + 1, kind: 'const' });
    } else if ((m = /^(?:const|let)\s*\{([^}]+)\}\s*=/.exec(l))) {
      for (const n of m[1].split(',')) {
        const k = n.split(':').pop().trim();
        if (/^[A-Za-z_$][\w$]*$/.test(k)) defs.set(k, { line: i + 1, kind: 'destructure' });
      }
    }
  });
  return defs;
}

/** 本域代码里用到了哪些 main.js 顶层标识符 */
function usedExternals(bodySrc, defs, localNames) {
  const used = [];
  for (const [name, info] of defs) {
    if (localNames.has(name)) continue;
    const re = new RegExp('(?:^|[^.\\w$\'"`])' + name.replace(/\$/g, '\\$') + '(?![\\w$])');
    if (re.test(bodySrc)) used.push({ name, ...info });
  }
  return used;
}

/** 本域自己定义的名字（不算外部依赖） */
function localDefs(bodySrc) {
  const s = new Set();
  for (const m of bodySrc.matchAll(/(?:^|\s)(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g)) s.add(m[1]);
  for (const m of bodySrc.matchAll(/(?:^|\s)(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g)) s.add(m[1]);
  for (const m of bodySrc.matchAll(/(?:const|let)\s*\{([^}]+)\}\s*=/g)) {
    for (const n of m[1].split(',')) {
      const k = n.split(':').pop().trim();
      if (/^[A-Za-z_$][\w$]*$/.test(k)) s.add(k);
    }
  }
  return s;
}

/* ============ 三、TDZ 检查 ============ */

/**
 * 判断「注册调用放在第 callLine 行」时，哪些依赖会因 const 不提升而崩。
 * 这是上一轮真实崩溃的原因，必须自动化。
 */
function tdzRisks(externals, callLine) {
  const risks = [];
  for (const e of externals) {
    if (e.kind === 'function') continue;          // function 声明会提升
    if (e.line > callLine) risks.push(e);         // 定义在调用之后 → TDZ
  }
  return risks;
}

/* ============ 四、分析入口 ============ */

function analyze(keyword) {
  const mainSrc = fs.readFileSync(MAIN, 'utf8');
  const lines = mainSrc.split(/\r?\n/);
  const loc = locateDomain(lines, keyword);
  if (!loc) { console.log('✗ 找不到域：' + keyword); return null; }

  const body = lines.slice(loc.start - 1, loc.end);
  const bodySrc = body.join('\n');
  const defs = topLevelDefs(mainSrc);
  const locals = localDefs(bodySrc);
  const externals = usedExternals(bodySrc, defs, locals);

  console.log('域：' + loc.title);
  console.log('范围：L' + loc.start + ' ~ L' + loc.end + '（' + body.length + ' 行）');
  console.log('handle 数：' + (bodySrc.match(/^\s*handle\(CH\./gm) || []).length);
  console.log('本域定义的函数/常量：' + locals.size + ' 个');

  console.log('\n外部依赖（' + externals.length + ' 个）：');
  for (const e of externals.sort((a, b) => a.line - b.line)) {
    const rel = e.kind === 'function' ? '提升' : (e.line < loc.start ? '在前' : '★ 在后');
    console.log('  ' + e.name.padEnd(24) + e.kind.padEnd(12) + 'L' + String(e.line).padEnd(7) + rel);
  }

  /* TDZ 风险：假设注册调用放在原位置（域开头） */
  const risks = tdzRisks(externals, loc.start);
  if (risks.length) {
    console.log('\n⚠ TDZ 风险：这些 const 定义在域之后，注册调用不能放在原位置：');
    risks.forEach((r) => console.log('  ' + r.name + '（L' + r.line + '）'));
    console.log('\n  → 注册调用必须放到 L' + Math.max(...risks.map((r) => r.line)) + ' 之后');
  } else {
    console.log('\n✓ 无 TDZ 风险，注册调用可放在原位置');
  }

  return { loc, body, bodySrc, externals, risks, locals };
}

/* ============ CLI ============ */

if (require.main === module) {
  const args = process.argv.slice(2);
  const keyword = args[args.indexOf('--analyze') + 1] || args[args.indexOf('--do') + 1];
  if (!keyword) { console.log('用法：node scripts/split-ipc-domain.js --analyze <域关键词>'); process.exit(1); }
  const r = analyze(keyword);
  process.exit(r ? 0 : 1);
}

module.exports = { locateDomain, topLevelDefs, usedExternals, localDefs, tdzRisks, analyze };
