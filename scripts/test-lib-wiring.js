'use strict';
/* 全项目「lib 模块是否真的接线」的守卫。
 *
 * ============ 锁的是什么 ============
 * v0.10.1 交付后我自己复查时发现：lib/job-queue.js 写好了、主进程 require 了、
 * 渲染层的 job-indicator.js 也在用 window.JobQueue —— 但 index.html **没加载它**。
 * 结果 window.JobQueue 永远是 undefined，指示器的所有判断都走了兜底分支：
 * summary 为空、TIERS[it.tier] 拿不到说明。
 *
 * 这不是孤例：只要有 lib/ 模块被渲染层引用却没在 index.html 里加载，
 * 就会出现「代码看起来写好了、实际没接线」的同一种失败。
 *
 * ============ 判据 ============
 * ① 每个 `window.XXX` 形式的 lib API，其来源模块必须在 index.html 里加载；
 * ② 加载顺序：lib 模块必须早于第一个引用它的脚本；
 * ③ 主进程用的 lib（net-parse / job-owner 等）**不该**出现在 index.html。
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
/* 【index.html 不能用 readSrc】readSrc 剥 // 注释会把 HTML 内容吃掉（实测 8KB→3.4KB）。 */
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

/** index.html 里某个脚本标签的偏移（-1 = 没加载） */
function scriptAt(p) {
  return html.indexOf('<script src="' + p + '">');
}

/** 收集 js/ 下所有脚本源码（渲染层会用到的） */
function rendererSources() {
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (e.name.endsWith('.js')) out.push({ rel: path.relative(ROOT, p).replace(/\\/g, '/'), src: fs.readFileSync(p, 'utf8') });
    }
  })(path.join(ROOT, 'js'));
  return out;
}

/* 工具专属 lib 由 tool-loader 的 EXTRA_DEPS 在打开工具前按需加载，不算「漏接线」。 */
const LAZY = new Map();
for (const m of require('./lib/harness').readText('js/tool-loader.js').matchAll(/'((?:js\/tools\/)[^']+\.js)':\s*\[([^\]]*)\]/g)) {
  LAZY.set(m[1], [...m[2].matchAll(/'(lib\/[^']+)'/g)].map((x) => x[1]));
}
/* R341：dropOps 懒加载组内部按序带 lib；工具页打开前 ToolLoader 也会先 ensure 该组。 */
const DROP_OPS = (require('./lib/tool-manifest-helper').loadLazyLib().GROUPS.dropOps || []);
const lazyAllowed = (rel, libPath) => (LAZY.get(rel) || []).includes(libPath)
  || (DROP_OPS.includes(libPath) && (DROP_OPS.includes(rel) || rel.startsWith('js/tools/')));

/* ---- ① 渲染层引用的 window.<API> 必须真的被加载 ---- */
t('W1 渲染层引用的 UMD 模块都在 index.html 里加载了', () => {
  /* lib 里每个 UMD 模块挂的全局名（从源码里取 `g.XXX = API` 或 `root.XXX = API`） */
  const libDir = path.join(ROOT, 'lib');
  const exportsMap = new Map();   // 全局名 → lib 相对路径
  for (const f of fs.readdirSync(libDir)) {
    if (!f.endsWith('.js')) continue;
    const src = fs.readFileSync(path.join(libDir, f), 'utf8');
    for (const m of src.matchAll(/\b(?:g|root)\.([A-Za-z_$][\w$]*)\s*=\s*API/g)) {
      exportsMap.set(m[1], 'lib/' + f);
    }
  }

  const missing = [];
  for (const { rel, src } of rendererSources()) {
    /* 只看 js/ 下的渲染层脚本 */
    for (const m of src.matchAll(/window\.([A-Za-z_$][\w$]*)/g)) {
      const name = m[1];
      if (!exportsMap.has(name)) continue;         // 不是 lib 模块，跳过
      const libPath = exportsMap.get(name);
      /* js/op-journal.js 不再占首屏，由 js/tool-loader.js 的 EXTRA_DEPS 成对按需加载
       * （lib/op-journal.js 排在它前面）；这里只跳过这一对，其它缺失仍报红。 */
      if (libPath === 'lib/op-journal.js' && rel === 'js/op-journal.js') continue;
      if (scriptAt(libPath) < 0 && !lazyAllowed(rel, libPath)) missing.push(name + '（' + libPath + '）← ' + rel);
    }
  }
  const uniq = [...new Set(missing)];
  assert.deepStrictEqual(uniq, [],
    '这些 lib 模块被渲染层用到但 index.html 没加载：\n  ' + uniq.join('\n  '));
});

/* ---- ② 加载顺序：已加载的 lib 必须早于第一个引用它的渲染层脚本 ---- */
t('W2 已加载的 lib 模块早于引用它的脚本', () => {
  const libDir = path.join(ROOT, 'lib');
  const exportsMap = new Map();
  for (const f of fs.readdirSync(libDir)) {
    if (!f.endsWith('.js')) continue;
    const src = fs.readFileSync(path.join(libDir, f), 'utf8');
    for (const m of src.matchAll(/\b(?:g|root)\.([A-Za-z_$][\w$]*)\s*=\s*API/g)) {
      exportsMap.set(m[1], 'lib/' + f);
    }
  }
  const bad = [];
  for (const { rel, src } of rendererSources()) {
    const iSelf = scriptAt(rel);
    if (iSelf < 0) continue;                      // 没加载的脚本不参与顺序检查
    for (const m of src.matchAll(/window\.([A-Za-z_$][\w$]*)/g)) {
      const libPath = exportsMap.get(m[1]);
      if (!libPath) continue;
      const iLib = scriptAt(libPath);
      if (iLib > 0 && iLib > iSelf) bad.push(m[1] + '（' + libPath + ' 晚于 ' + rel + '）');
    }
  }
  const uniq = [...new Set(bad)];
  assert.deepStrictEqual(uniq, [],
    '这些 lib 模块加载晚于引用它的脚本：\n  ' + uniq.join('\n  '));
});

/* ---- ③ 只给主进程用的 lib 不该出现在 index.html ---- */
t('W3 主进程专用的 lib 不挂在 index.html 里', () => {
  /* 这些模块在渲染层没有意义（要 Node API 或只给主进程判据用） */
  const MAIN_ONLY = [
    'lib/net-parse.js',      // 解析 netstat 输出，只给主进程 PROC.DETAIL 用
    'lib/job-owner.js',      // OwnerJobMap 依赖 webContents id
    'lib/once-schedule.js',  // 主进程的定时判定
    'lib/errors.js',         // 主进程错误分类
  ];
  const wrong = MAIN_ONLY.filter((p) => scriptAt(p) >= 0);
  assert.deepStrictEqual(wrong, [],
    '这些只给主进程用的 lib 被挂到了渲染层：\n  ' + wrong.join('\n  '));
});

/* ---- ④ 反向：index.html 里加载的每个 lib 文件都真实存在 ---- */
t('W4 index.html 里引用的每个 lib 文件都存在', () => {
  const missing = [];
  for (const m of html.matchAll(/<script src="(lib\/[^"]+)">/g)) {
    if (!fs.existsSync(path.join(ROOT, m[1]))) missing.push(m[1]);
  }
  assert.deepStrictEqual(missing, [], '找不到这些文件：\n  ' + missing.join('\n  '));
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
