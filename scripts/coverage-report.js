/* 覆盖率度量（不引入第三方工具）。
 *
 * 【为什么不用 c8 / nyc】它们都要新装依赖，而本项目对运行时依赖是能省就省
 * （12 个运行时依赖每个都进打包体积）。V8 内置的 `NODE_V8_COVERAGE` 环境变量
 * 就能让 Node 在退出时把覆盖率写成 JSON，零依赖。
 *
 * 【口径】只跑 `--unit`（不起 Electron 的那批纯 Node 测试）。
 * 渲染进程（js/app.js、js/tools/*.js）在 Electron 的浏览器进程里执行，
 * NODE_V8_COVERAGE 抓不到；把它们算进来只会得到一串 0%，误导性比没有更糟。
 * 所以本报告覆盖的是：主进程（main.js / ipc/ / lib/ / scripts/lib / cli/）。
 *
 * 【V8 的原始数据是"偏移区间"不是"行"】每个函数给一串 ranges，
 * 外层区间在前、内层在后，count 是该区间被执行到的次数。
 * 这里把 offset 映射回行号：同一行被多个区间覆盖时，取最后（最内层）的 count。
 * 多次运行同一文件时，区间相同，count 取最大值（"至少执行过一次"）。
 *
 * 【怎么读结果】覆盖率低不等于代码有问题 —— 有些分支是平台相关的兜底
 * （比如只在 Windows 上走），有些是防御性 catch。它的用途是回答一个问题：
 * "这堆测试到底摸到了哪些主进程代码"。
 *
 * 用法：
 *   node scripts/coverage-report.js           # 跑 --unit 并出报告
 *   node scripts/coverage-report.js --reuse   # 不重跑，复用上次落盘的原始数据
 *   node scripts/coverage-report.js --top 30  # 只列最低的 30 个文件
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const RAW_DIR = path.join(ROOT, '.tmp-coverage-raw');
let unitRunFailed = false;
const REPORT = path.join(ROOT, 'reports', 'coverage-summary.txt');
const JSON_REPORT = path.join(ROOT, 'reports', 'coverage-summary.json');
const BASELINE = path.join(ROOT, 'scripts', 'coverage-baseline.json');
const branchCov = require('./lib/coverage-branches');

const args = process.argv.slice(2);
const argValue = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? Number(args[i + 1]) : dflt;
};
const argString = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? String(args[i + 1]) : dflt;
};
const TOP = argValue('--top', 25);

/**
 * 纯函数：用基线门禁评估覆盖率摘要。
 * @param {{overallPct:number, byFile:Array<{rel:string,pct:number}>, files?:number, uncoveredFiles?:string[]}} summary
 * @param {{overallMinPct?:number, filesMinPct?:number, protected?:Record<string,number>, maxUncoveredFiles?:number}} baseline
 */
function evaluateGate(summary, baseline) {
  const errors = [];
  if (!baseline || typeof baseline !== 'object' || Array.isArray(baseline)) {
    return { ok: false, errors: ['覆盖率基线文件格式非法'] };
  }
  const overallMin = Number(baseline.overallMinPct);
  if (!Number.isFinite(overallMin)) errors.push('基线缺少数值型 overallMinPct');
  else if (summary.overallPct + 1e-9 < overallMin) {
    errors.push('主进程行覆盖率 ' + summary.overallPct.toFixed(1) + '% 低于基线 ' + overallMin + '%');
  }
  const filesMin = baseline.filesMinPct == null ? null : Number(baseline.filesMinPct);
  if (filesMin != null && Number.isFinite(filesMin)) {
    for (const row of (summary.byFile || [])) {
      if (row.pct + 1e-9 < filesMin) {
        errors.push('文件覆盖率低于单文件下限 ' + filesMin + '%：' + row.rel + '（' + row.pct.toFixed(1) + '%）');
      }
    }
  }
  const protectedMap = baseline.protected && typeof baseline.protected === 'object' ? baseline.protected : {};
  const byRel = new Map((summary.byFile || []).map((r) => [r.rel, r]));
  for (const rel of Object.keys(protectedMap).sort()) {
    const min = Number(protectedMap[rel]);
    if (!Number.isFinite(min)) continue;
    const row = byRel.get(rel);
    if (!row) errors.push('受保护模块未出现在覆盖率报告中：' + rel);
    else if (row.pct + 1e-9 < min) {
      errors.push('受保护模块覆盖率回退：' + rel + ' ' + row.pct.toFixed(1) + '% < ' + min + '%');
    }
  }
  const branchMap = baseline.branchProtected && typeof baseline.branchProtected === 'object' ? baseline.branchProtected : {};
  for (const rel of Object.keys(branchMap).sort()) {
    const min = Number(branchMap[rel]);
    if (!Number.isFinite(min)) continue;
    const row = byRel.get(rel);
    if (!row) errors.push('受保护模块未出现在分支覆盖率报告中：' + rel);
    else if (!row.branchAll) errors.push('受保护模块没有可度量的分支：' + rel);
    else if (Number(row.branchPct) + 1e-9 < min) {
      errors.push('受保护模块分支覆盖率低于阈值：' + rel + ' ' + Number(row.branchPct).toFixed(1) + '% < ' + min + '%');
    }
  }  const maxUncovered = baseline.maxUncoveredFiles == null ? null : Number(baseline.maxUncoveredFiles);
  if (maxUncovered != null && Number.isFinite(maxUncovered)) {
    const n = Array.isArray(summary.uncoveredFiles) ? summary.uncoveredFiles.length : 0;
    if (n > maxUncovered) errors.push('零覆盖文件数 ' + n + ' 超过上限 ' + maxUncovered);
  }
  return { ok: errors.length === 0, errors };
}

/* ---- 1. 收集原始 coverage JSON（或复用上一轮的） ---- */
function collectRaw() {
  if (!args.includes('--reuse')) {
    fs.rmSync(RAW_DIR, { recursive: true, force: true });
    fs.mkdirSync(RAW_DIR, { recursive: true });
    console.log('[coverage] 跑 --unit（NODE_V8_COVERAGE 指向 ' + RAW_DIR + '）…');
    /* 覆盖率只统计 Node 可执行源码：固定 CI=1 让 run-tests.js 跳过本地专用的
     * test-ci-env.js（它会再起 14 个 Electron UI 测试）。否则本机跑覆盖率会顺带
     * 跑 UI 测试，既拖慢 2–3 倍，又会在并发门禁/沙箱下产生与被测代码无关的波动；
     * CI 环境本来就带 CI=1，这样本地与 CI 口径一致。 */
    const env = Object.assign({}, process.env, { NODE_V8_COVERAGE: RAW_DIR, CI: process.env.CI || '1' });
    /* 【测试的样式输出不需要看】--unit 会逐个打印 PASS，几百行；
     * 这里只关心退出码，输出落盘备查。 */
    const r = spawnSync(process.execPath, [path.join(__dirname, 'run-tests.js'), '--unit'], {
      env,
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 20 * 60 * 1000,
    });
    fs.mkdirSync(path.join(ROOT, 'reports'), { recursive: true });
    fs.writeFileSync(path.join(ROOT, 'reports', 'coverage-unit-run.log'),
      String(r.stdout || '') + String(r.stderr || ''), 'utf8');
    if (r.status !== 0) {
      unitRunFailed = true;
      console.error('[coverage] --unit 有失败项，覆盖率只统计已执行的部分（见 reports/coverage-unit-run.log）');
    }
  } else {
    console.log('[coverage] 复用 ' + RAW_DIR + ' 里的原始数据');
  }
  if (!fs.existsSync(RAW_DIR)) {
    console.error('[coverage] 没有原始数据，先不带 --reuse 跑一次');
    process.exit(2);
  }
  return fs.readdirSync(RAW_DIR).filter((f) => f.endsWith('.json')).map((f) => path.join(RAW_DIR, f));
}

/* ---- 2. offset → 行号 ---- */
function makeLineIndex(src) {
  /* 每行起始 offset。末尾补一个 len+1，越界时能落到"最后一行之后"。 */
  const starts = [0];
  for (let i = 0; i < src.length; i++) {
    if (src[i] === '\n') starts.push(i + 1);
  }
  return {
    /* 用二分找 offset 所在的行（0 基）。 */
    lineAt(offset) {
      let lo = 0, hi = starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
      }
      return lo;
    },
  };
}

/* ---- 3. 汇总 ---- */
function main() {
  const files = collectRaw();
  /* 值 = { all: Set<行>, hit: Set<行> }，行号是 0 基。 */
  const byFile = new Map();
  const urlToPath = (u) => {
    if (!u || !u.startsWith('file://')) return null;
    let p;
    try { p = decodeURIComponent(u.slice('file://'.length)); } catch (e) { return null; }
    /* Windows 上 file:///D:/x → /D:/x，去掉开头多余的斜杠。 */
    if (p.startsWith('/') && /^\/[A-Za-z]:/.test(p)) p = p.slice(1);
    return path.normalize(p);
  };

  const relOf = (abs) => {
    if (!abs.startsWith(ROOT)) return null;
    const rel = path.relative(ROOT, abs).replace(/\\/g, '/');
    if (rel.startsWith('node_modules/') || rel.startsWith('dist/') || rel.startsWith('dist-renderer/') ||
        rel === 'preload.bundle.js' || rel.startsWith('.tmp-') || rel.startsWith('reports/')) return null;
    if (!/\.js$/.test(rel)) return null;
    if (/^scripts\//.test(rel) && !/^scripts\/lib\//.test(rel)) return null;
    return rel;
  };
  const branchByFile = branchCov.analyze(files, urlToPath, relOf);
  for (const f of files) {
    let j;
    try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { continue; }
    for (const entry of (j.result || [])) {
      const abs = urlToPath(entry.url);
      if (!abs) continue;
      /* 【只统计本仓库的主进程源码】node_modules 是别人的代码，
       * scripts/test-* 是测试自身（覆盖率永远是 100%），dist 是产物。 */
      if (!abs.startsWith(ROOT)) continue;
      const rel = path.relative(ROOT, abs).replace(/\\/g, '/');
      if (rel.startsWith('node_modules/') || rel.startsWith('dist/') || rel.startsWith('dist-renderer/') ||
          rel === 'preload.bundle.js' || rel.startsWith('.tmp-') || rel.startsWith('reports/')) continue;
      if (!/\.js$/.test(rel)) continue;
      if (/^scripts\//.test(rel) && !/^scripts\/lib\//.test(rel)) continue;

      let src;
      try { src = fs.readFileSync(abs, 'utf8'); } catch (e) { continue; }
      const idx = makeLineIndex(src);
      const srcLines = src.split(/\r?\n/);
      let rec = byFile.get(rel);
      if (!rec) { rec = { all: new Set(), hit: new Set(), srcLines }; byFile.set(rel, rec); }

      /* 【本次 entry 内用"最后写入决定"】同一行往往被父子多个区间覆盖：
       * 外层 count=1、内层 count=0（比如 if 分支没走到）时，这行的真实状态是
       * "没执行"。父区间在先、子区间在后，所以同一个 Map 上反复 set ，
       * 最后留下的就是最内层的判断。直接往累加集合里加会把父区间的 1 留下、
       * 得到"全绿 100%"的假象（第一版就是这么错的）。 */
      const runLines = new Map();
      for (const fn of (entry.functions || [])) {
        for (const rg of (fn.ranges || [])) {
          const a = idx.lineAt(rg.startOffset);
          const b = idx.lineAt(Math.max(rg.startOffset, rg.endOffset - 1));
          for (let ln = a; ln <= b && ln < srcLines.length; ln++) {
            runLines.set(ln, rg.count > 0);
          }
        }
      }
      /* 【跨 entry 合并取"任一次命中"】同一文件会被多个测试分别加载，
       * 只要有一次执行到就算覆盖到 —— 这是行覆盖的常规口径。 */
      for (const [ln, hit] of runLines) {
        rec.all.add(ln);
        if (hit) rec.hit.add(ln);
      }
    }
  }

  /* ---- 4. 出报告 ---- */
  const rows = [];
  let totalAll = 0, totalHit = 0, totalBranchAll = 0, totalBranchHit = 0;
  for (const [rel, rec] of byFile) {
    /* 【把空行与纯注释行剔出分母】V8 的区间是字节范围，中间夹着的空行、
     * 块注释行也会落进来。它们不可能被执行，留着只会把覆盖率稀释得像
     * "测试很差"。判据只看行首，宁可漏判（把注释算进分母）也不误删代码行。 */
    let all = 0, hit = 0;
    for (const ln of rec.all) {
      const text = (rec.srcLines || [])[ln] || '';
      if (!text.trim()) continue;
      if (/^\s*(?:\/\/|#!|LOGGER|@ts-|eslint-)/.test(text)) continue;
      if (/^\s*\*(?!\/)/.test(text) || /^\s*\/\*/.test(text)) continue;
      all += 1;
      if (rec.hit.has(ln)) hit += 1;
    }
    if (all === 0) continue;
    totalAll += all; totalHit += hit;
    const br = branchByFile.get(rel) || { all: 0, hit: 0, pct: 0 };
    totalBranchAll += br.all; totalBranchHit += br.hit;
    rows.push({ rel, all, hit, pct: hit / all, branchAll: br.all, branchHit: br.hit, branchPct: br.pct });
  }
  rows.sort((x, y) => x.pct - y.pct || y.all - x.all);

  const pct = (v) => (v * 100).toFixed(1) + '%';
  const lines = [];
  lines.push('主进程行覆盖率汇总（口径：scripts/run-tests.js --unit，V8 内置 coverage）');
  lines.push('原始数据：' + files.length + ' 个 coverage JSON（' + RAW_DIR + '）');
  lines.push('');
  lines.push('整体行覆盖：' + totalHit + ' / ' + totalAll + ' 行 = ' + pct(totalAll ? totalHit / totalAll : 0));
  lines.push('整体分支覆盖（近似口径）：' + totalBranchHit + ' / ' + totalBranchAll + ' 分支 = ' + pct(totalBranchAll ? totalBranchHit / totalBranchAll : 0));
  lines.push('文件数：' + rows.length + '（其中 0% 的 ' + rows.filter((r) => r.pct === 0).length + ' 个）');
  lines.push('');
  lines.push('覆盖率最低的 ' + Math.min(TOP, rows.length) + ' 个文件：');
  for (const r of rows.slice(0, TOP)) {
    lines.push('  ' + pct(r.pct).padStart(6) + ' 行  ' + pct(r.branchPct).padStart(6) + ' 分支  ' + String(r.hit).padStart(5) + '/' + String(r.all).padEnd(5) + '  ' + r.rel);
  }
  lines.push('');
  const uncoveredFiles = rows.filter((r) => r.pct === 0).map((r) => r.rel);
  if (uncoveredFiles.length) {
    lines.push('完全没有被 --unit 摸到的文件（' + uncoveredFiles.length + ' 个）：');
    for (const f of uncoveredFiles) lines.push('  ' + f);
  }
  const text = lines.join('\n') + '\n';
  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  fs.writeFileSync(REPORT, text, 'utf8');
  console.log(text);
  console.log('报告已写入 ' + REPORT);

  const summary = {
    schemaVersion: 1,
    scope: 'Node 可执行源码（scripts/run-tests.js --unit，V8 内置 coverage）',
    unitRunFailed,
    overallPct: totalAll ? (totalHit / totalAll) * 100 : 0,
    totalHit,
    totalAll,
    files: rows.length,
    uncoveredFiles,
    branchOverallPct: totalBranchAll ? (totalBranchHit / totalBranchAll) * 100 : 0,
    branchTotalHit: totalBranchHit,
    branchTotalAll: totalBranchAll,
    byFile: rows.map((r) => ({ rel: r.rel, all: r.all, hit: r.hit, pct: Math.round(r.pct * 10000) / 100, branchAll: r.branchAll, branchHit: r.branchHit, branchPct: Math.round(r.branchPct * 10000) / 100 })),
  };
  const jsonPath = path.resolve(ROOT, argString('--json', JSON_REPORT));
  fs.writeFileSync(jsonPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log('JSON 摘要已写入 ' + jsonPath);
  if (args.includes('--gate')) {
    const baselinePath = path.resolve(ROOT, argString('--baseline', BASELINE));
    let baseline = null;
    try { baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8')); }
    catch (e) {
      console.error('FAIL  读取覆盖率基线失败：' + baselinePath + '（' + (e && e.message || e) + '）');
      process.exit(1);
    }
    const verdict = evaluateGate(summary, baseline);
    if (unitRunFailed) {
      verdict.ok = false;
      verdict.errors.unshift('--unit 测试存在失败项，覆盖率门禁不允许通过');
    }
    if (verdict.ok) {
      console.log('PASS  覆盖率门禁通过（基线 ' + baseline.overallMinPct + '%）');
    } else {
      console.error('FAIL  覆盖率门禁未通过：');
      for (const e of verdict.errors) console.error('  · ' + e);
      process.exit(1);
    }
  }
}

if (require.main === module) main();

module.exports = { evaluateGate };
