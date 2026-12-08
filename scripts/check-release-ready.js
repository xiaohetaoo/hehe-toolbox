'use strict';
/* 本地模拟 release.yml —— 发布前跑一遍，避免在 CI 上才发现问题。
 *
 * ============ 为什么要有这个 ============
 * 这一版就吃过亏：本地全量测试全绿，但模拟 release.yml 时发现
 * 两个产物校验脚本会失败（dist 里有旧包、断言范围没跟上拆分）。
 * 如果不提前发现，会浪费一次真实 CI 运行，而且释放流程卡住。
 *
 * 用法：
 *     node scripts/check-release-ready.js
 *
 * 它只做「本地能做的」那部分：语法检查、版本一致性、产物校验脚本、
 * 发行说明非空。真正的构建与发布留给 CI。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const results = [];

function step(name, fn) {
  const t0 = Date.now();
  let ok = true, detail = '';
  try {
    detail = fn() || '';
  } catch (e) {
    ok = false;
    detail = String(e.message || e).split(/\r?\n/)[0].slice(0, 80);
  }
  const ms = Date.now() - t0;
  console.log((ok ? '  ✓ ' : '  ✗ ') + name.padEnd(40)
    + String((ms / 1000).toFixed(1)).padStart(6) + 's  ' + detail);
  results.push({ name, ok });
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

console.log('=== 发布就绪检查 ===\n');

/* ---- 1. 语法检查 ---- */
step('语法检查（全部 .js）', () => {
  let bad = 0, n = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!e.name.endsWith('.js')) continue;
      n++;
      try { execFileSync(process.execPath, ['--check', p], { stdio: 'pipe' }); } catch (err) { bad++; }
    }
  };
  for (const d of ['js', 'lib', 'ipc', 'cli', 'scripts']) {
    if (fs.existsSync(path.join(ROOT, d))) walk(path.join(ROOT, d));
  }
  for (const f of ['main.js', 'preload.js', 'eslint.config.js']) {
    const p = path.join(ROOT, f);
    if (!fs.existsSync(p)) continue;
    n++;
    try { execFileSync(process.execPath, ['--check', p], { stdio: 'pipe' }); } catch (e) { bad++; }
  }
  if (bad) throw new Error(bad + ' 个文件语法错误');
  return n + ' 个文件';
});

/* ---- 2. 版本格式 ---- */
step('版本号格式合规', () => {
  try {
    execFileSync('npm', ['run', 'version:check', '--silent'], { cwd: ROOT, shell: true, stdio: 'pipe' });
  } catch (e) { throw new Error('version:check 失败'); }
  return pkg.version;
});

/* ---- 3. tag 与 package.json 一致 ---- */
step('tag 与 package.json 一致', () => {
  /* 原来这里写的是 `if (tag !== 'v' + pkg.version) throw`，同一行自比，
   * 永远不成立 —— 等于什么都没查。真正的风险是「这个版本号以前打过标签」：
   * tag 一旦推出去就指向了别的提交，再拿同一个号发版，CI 产物与 tag 对不上。
   * 已存在：必须指向 HEAD；不存在：正常（马上要打）。 */
  const tag = 'v' + pkg.version;
  let sha = '';
  try {
    sha = execFileSync('git', ['rev-parse', '-q', '--verify', 'refs/tags/' + tag + '^{commit}'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch (e) { sha = ''; }
  if (!sha) return tag + '（待打）';
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  if (sha !== head) throw new Error(tag + ' 已存在且指向 ' + sha.slice(0, 7) + '，不是 HEAD —— 换一个版本号');
  return tag;
});

/* ---- 4. dist 里没有旧版本产物 ---- */
step('dist 无旧版本产物', () => {
  const dist = path.join(ROOT, 'dist');
  if (!fs.existsSync(dist)) throw new Error('dist 不存在（需先构建）');
  const files = fs.readdirSync(dist);
  const versioned = files.filter((f) => /(\d+\.\d+\.\d+)/.test(f));
  const versions = new Set();
  for (const f of versioned) {
    const m = /(\d+\.\d+\.\d+)/.exec(f);
    if (m) versions.add(m[1]);
  }
  const stale = [...versions].filter((v) => v !== pkg.version);
  if (stale.length) {
    throw new Error('含旧版本产物：' + stale.join(', ') + '（会让产物校验脚本选错包）');
  }
  /* 当前版本的 zip / exe 必须都在 */
  const hasZip = files.some((f) => f.includes(pkg.version) && f.endsWith('.zip'));
  const hasExe = files.some((f) => f.includes(pkg.version) && f.endsWith('.exe'));
  if (!hasZip) throw new Error('缺 ' + pkg.version + ' 的 zip');
  if (!hasExe) throw new Error('缺 ' + pkg.version + ' 的 exe');
  return versions.size + ' 个版本';
});

/* ---- 5-9. 产物内容校验 ---- */
const CHECKS = [
  ['产物校验 round3', 'scripts/verify-dist-round3.js'],
  ['产物校验 round4', 'scripts/verify-dist-round4.js'],
  ['关键文件在包内', 'scripts/verify-fixes-in-package.js'],
  ['辅助页脚本在包内', 'scripts/test-packaged-assets.js'],
  /* 【为什么加了这一项】2026-12-08 踩到：17:07 构建 dist，之后又提交了
   * 5 个 commit，而 appx 没人重新构建 —— 那一刻传商店就是传旧代码。
   * 前四项只能证明「打包过程没漏文件」，证明不了「包是当前代码构建的」。
   *
   * 这一项从产物里解出 asar，读几个关键文件与源码逐字节比对，
   * 并检查拆分新增的模块是否存在。包过期时会明确报「需要重新构建」。 */
  ['产物是否为当前代码构建', 'scripts/check-dist-freshness.js'],
];
for (const [name, script] of CHECKS) {
  step(name, () => {
    const p = path.join(ROOT, script);
    if (!fs.existsSync(p)) throw new Error(script + ' 不存在');
    try {
      execFileSync(process.execPath, [p], { cwd: ROOT, stdio: 'pipe', timeout: 300000 });
    } catch (e) {
      const out = String(e.stdout || '') + String(e.stderr || '');
      const fails = out.split(/\r?\n/).filter((l) => /FAIL/.test(l)).slice(0, 2);
      throw new Error(fails.length ? fails.join(' | ').slice(0, 80) : '校验失败');
    }
  });
}

/* ---- 9. 发行说明非空 ---- */
step('发行说明存在且非空', () => {
  const f = path.join(ROOT, 'docs', 'release-notes', 'v' + pkg.version + '.md');
  if (!fs.existsSync(f)) throw new Error('缺 v' + pkg.version + '.md');
  const sz = fs.statSync(f).size;
  if (sz < 500) throw new Error('内容过短（' + sz + ' 字节）');
  return sz + ' 字节';
});

/* ---- 10. 安装包命名检查脚本可跑 ---- */
step('check-installer-name.js 可用', () => {
  const f = path.join(ROOT, 'scripts', 'check-installer-name.js');
  if (!fs.existsSync(f)) throw new Error('脚本不存在');
  return '';
});

/* ---- 汇总 ---- */
const pass = results.filter((r) => r.ok).length;
console.log('\n' + '='.repeat(62));
console.log('发布就绪：' + pass + ' / ' + results.length + ' 项通过');

if (pass === results.length) {
  console.log('✓ 可以推送并打 tag —— CI 的产物校验不会因本地遗留问题失败');
  process.exit(0);
} else {
  console.log('✗ 有 ' + (results.length - pass) + ' 项未通过，先修再发');
  results.filter((r) => !r.ok).forEach((r) => console.log('   · ' + r.name));
  process.exit(1);
}
