'use strict';
/* 「推送前跑一遍 CI 环境」的验证脚本。
 *
 * ============ 它解决什么 ============
 * CI runner 是**英文 Windows**，开发机是**中文 Windows**。这个差异导致过
 * 三次连续失败：
 *
 *   e76c91d (i18n 迁移)  → CI 红：click-sweep 按中文找按钮
 *   c79153c (CLI)        → CI 红：同一个原因
 *   8da1e7d (发版)       → CI 红：同一个原因
 *
 * 本机全绿、CI 全红 —— 因为我在中文环境下跑测试，看不到问题。
 *
 * 这个脚本做两件事：
 *   ① 强制 `HEHE_TEST_LANG=en`（Electron 带 --lang=en 启动 → 界面英文）
 *   ② 找出**依赖界面文案**的测试，只跑那些（全套太慢，而这些才是危险区）
 *
 * ============ 怎么找出危险区 ============
 * 扫 scripts/test-*.js，看它有没有：
 *   · 在 executeJavaScript 里按中文文本查 DOM（`textContent`、`includes('中文')`）
 *   · 或直接断言中文字面量作为 UI 文案
 * 这些在英文环境下会找不到元素。纯逻辑测试（读源码/算数学）不受影响。
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SCRIPTS = path.join(ROOT, 'scripts');

/**
 * 判断一个测试是否依赖界面文案。
 *
 * 【判据不能太宽】把"任何含中文的测试"都算进来会误伤大量纯逻辑测试
 * （它们的断言消息本来就是中文）。真正的危险信号是：
 *   · 在浏览器上下文里按文本查找元素
 *   · 或者用 `textContent` / `innerText` 跟某个中文字面量比较
 */
function dependsOnUiText(src) {
  /* 只在 executeJavaScript / BrowserWindow 相关的测试里看 —— 纯 node 测试
   * 哪怕含中文也不会因为界面语言而失败。 */
  /* 锁的是：这是"这个测试会不会受界面语言影响"的**前置筛选**，不是断言。
   * 判据：只有真的驱动 Electron/浏览器的测试才可能因语言而挂；
   * 纯 node 测试哪怕断言消息是中文也不会受影响。 */
  const usesBrowser = /executeJavaScript|BrowserWindow|autoUpdater|electron-launch/.test(src);
  if (!usesBrowser) return false;

  /* 危险信号：按文本找元素，或拿 textContent 跟中文字面量比 */
  const patterns = [
    /textContent[^\n]{0,80}['"][^'"]*[\u4e00-\u9fa5]/,
    /querySelectorAll\([^)]*\)[^\n]{0,120}includes\(['"][^'"]*[\u4e00-\u9fa5]/,
    /\.includes\(['"][^'"]*[\u4e00-\u9fa5][^'"]*['"]\)[^\n]{0,40}(btn|button|text)/,
    /btn:\s*['"][^'"]*[\u4e00-\u9fa5]/,
    /find\([^)]*\)[^\n]{0,100}['"][^'"]*[\u4e00-\u9fa5]/,
  ];
  /* 锁的是：危险信号的模式清单 —— 按文本找元素、或拿 textContent
   * 跟中文字面量比。清单漏一条就会放过一个隐患，所以它是本脚本的核心。 */
  return patterns.some((re) => re.test(src));
}

function scan() {
  const risky = [];
  for (const f of fs.readdirSync(SCRIPTS)) {
    if (!f.startsWith('test-') || !f.endsWith('.js')) continue;
    /* 【排除自己】本文件的源码里就写着那些"危险信号"的正则和示例，
     * 不排除的话它会把自己当成危险测试，跑自己造成无限递归。 */
    if (f === 'test-ci-env.js') continue;
    const p = path.join(SCRIPTS, f);
    const src = fs.readFileSync(p, 'utf8');
    if (dependsOnUiText(src)) risky.push(f);
  }
  return risky.sort();
}

/** 跑一个测试，返回 Promise<{ name, ok, tail, skipped }>。
 *
 * 【为什么改成异步 + 可并发】本脚本的 14 个测试各自起自己的 Electron、
 * 各有独立的 user-data-dir / TEMP（见 scripts/lib/electron-launch.js 的
 * __ensureScratch），彼此不共享窗口或状态。串行跑实测 174 秒；并发 2 路
 * 实测两轮均全绿、约 83 秒。默认 2 路，低配机器可用
 * `HEHE_CI_ENV_JOBS=1` 退回串行。
 *
 * 注意：这是**元测试**，它自己不会再被 test-ci-env 扫描（见 scan 排除自己），
 * 所以并发只影响本地英文预检，不影响产品测试。
 */
function runOne(name) {
  const p = path.join(SCRIPTS, name);
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [p], {
      cwd: ROOT,
      env: Object.assign({}, process.env, {
        /* 【关键】让 Electron 以英文启动，和 CI 一致 */
        HEHE_TEST_LANG: 'en',
      }),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let settled = false;
    const finish = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(r);
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch (e) { /* 已退出 */ }
      finish({ name, ok: false, tail: '超时（180 秒）' });
    }, 180000);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('error', (e) => finish({ name, ok: false, tail: String(e && e.message || e) }));
    child.on('close', (code) => {
      const text = out.trim();
      const tail = text.split(/\r?\n/).filter(Boolean).pop() || '';
      /* 有 SKIP 也算通过（环境受限），但要把原因说出来 */
      const skipped = /^SKIP/.test(text) || /环境跳过/.test(out);
      const fails = out.split(/\r?\n/).filter((l) => /^FAIL/.test(l));
      finish({
        name,
        ok: code === 0,
        tail: code === 0 ? tail : (fails[0] || tail || '（无输出）'),
        skipped: code === 0 && skipped,
      });
    });
  });
}

/** 并发跑英文危险区；默认 2 路，`HEHE_CI_ENV_JOBS=1` 可退回串行。 */
async function runAll(risky) {
  const jobs = Math.max(1, Math.min(4, Number(process.env.HEHE_CI_ENV_JOBS) || 2));
  let cursor = 0;
  const results = [];
  const worker = async () => {
    while (cursor < risky.length) {
      const n = risky[cursor++];
      process.stdout.write('  ' + n + ' … ');
      const r = await runOne(n);
      results.push(r);
      if (r.ok) {
        if (r.skipped) console.log('SKIP（环境受限）');
        else console.log('PASS');
      } else {
        console.log('FAIL');
        console.log('      ' + String(r.tail).slice(0, 200));
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, risky.length) }, worker));
  return results;
}

async function main() {
  const wantsList = process.argv.includes('--list');
  const risky = scan();

  console.log('=== CI 环境模拟（界面语言 = 英文）===');
  console.log('');
  console.log('为什么跑这个：CI runner 是英文 Windows，开发机是中文 Windows。');
  console.log('历史上因此连续红过三次（i18n 迁移后按钮文案变英文，测试还在找中文）。');
  console.log('');

  if (!risky.length) {
    console.log('没有发现依赖界面文案的测试。');
    console.log('（判据：既用到 Electron/浏览器上下文、又按文本查找元素）');
    return 0;
  }

  console.log('依赖界面文案的测试（英文环境下的危险区）：' + risky.length + ' 个');
  risky.forEach((n) => console.log('  · ' + n));
  console.log('');

  if (wantsList) return 0;

  const results = await runAll(risky);
  const skipped = results.filter((r) => r.ok && r.skipped).map((r) => r.name);
  const bad = results.filter((r) => !r.ok).length;

  console.log('');
  if (skipped.length) {
    console.log('环境受限跳过 ' + skipped.length + ' 个 —— 这些**没有**在英文环境下验证过：');
    skipped.forEach((n) => console.log('  · ' + n));
    console.log('');
  }
  if (bad) {
    console.log('✗ 英文环境下有 ' + bad + ' 个测试失败。');
    console.log('  这极可能也是 CI 会红的原因 —— 修完再推送。');
    return 1;
  }
  console.log('✓ 英文环境下全部通过');
  return 0;
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }).catch((e) => {
    console.error(e && e.stack || e);
    process.exitCode = 1;
  });
}

module.exports = { scan, dependsOnUiText, runOne };
