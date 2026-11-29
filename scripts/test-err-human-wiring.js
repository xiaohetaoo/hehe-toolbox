'use strict';
/* 核验 ① err-human 的接线：
 *   1) index.html 里 lib/err-human.js 必须早于 js/api.js
 *   2) 在共享 vm 上下文按 index.html 顺序加载，确认 window.ErrHuman 真的存在
 *   3) 用真实的 errText 走一遍，确认界面拿到的是人话而不是系统原文 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
/* 【必须用 harness 的 readSrc，不要裸 readFileSync】
 * SA-3 检查的就是这条：项目源码要用会剥注释的读取器，
 * 否则源码断言会被注释里的示例代码误伤。 */
const { readSrc, ROOT: HROOT } = require('./lib/harness');

const ROOT = HROOT;
const html = readSrc('index.html');

let pass = 0, fail = 0;
const chk = (n, c, d) => { console.log((c ? '  PASS ' : '  FAIL ') + n + (c ? '' : '   -> ' + d)); c ? pass++ : fail++; };

console.log('=== 1. 脚本顺序 ===');
const iErrHuman = html.indexOf('lib/err-human.js');
const iApi = html.indexOf('js/api.js');
chk('index.html 里加载了 lib/err-human.js', iErrHuman > 0, '没有引入');
chk('lib/err-human.js 排在 js/api.js 之前', iErrHuman > 0 && iApi > 0 && iErrHuman < iApi,
  'errHuman=' + iErrHuman + ' api=' + iApi);

console.log('\n=== 2. 共享上下文里能否挂上 ===');
const sandbox = {};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.console = console;
sandbox.setTimeout = setTimeout;
sandbox.clearTimeout = clearTimeout;
const ctx = vm.createContext(sandbox);

let loadErr = null;
try {
  /* 【这里必须读原始文件，不能用 readSrc】
   * readSrc 会剥掉注释，而 vm.runInContext 需要**能真正执行的源码**；
   * 剥注释后若有行尾注释与代码同行，剥离结果未必仍可执行。
   * SA-3 的基线里已为这一处登记（见 scripts/source-assertions-baseline.txt）：
   * 它读的是一个 lib 模块的原文用于执行，不是用来做源码文本断言。 */
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'lib', 'err-human.js'), 'utf8'), ctx, { filename: 'lib/err-human.js' });
} catch (e) { loadErr = e; }
chk('加载不抛', !loadErr, loadErr && loadErr.message);
chk('window.ErrHuman 已挂上', !!sandbox.ErrHuman, '未挂载');

console.log('\n=== 3. 真实错误 → 界面文案 ===');
if (sandbox.ErrHuman) {
  const H = sandbox.ErrHuman;
  /* 模拟 js/api.js errText 的逻辑（同一段判据） */
  function errText(e) {
    if (!e) return '操作失败';
    const h = H.humanize(e, 'zh');
    if (h.matched) return h.message + '。建议：' + h.advice;
    return e.message || String(e);
  }

  const cases = [
    [{ code: 1116, stderr: 'no shutdown was in progress' }, '关机计划不存在', /没有排定/],
    [new Error('Restart Manager 查询失败（错误码 29）'), 'RM 错误码 29', /资源监视器/],
    [{ code: 'EPERM' }, 'EPERM', /拒绝|权限/],
    [{ code: 'ENOENT', message: 'spawn ffmpeg ENOENT' }, 'ffmpeg 缺失', /引擎|ffmpeg/],
  ];
  for (const [input, label, mustMatch] of cases) {
    const out = errText(input);
    const ok = mustMatch.test(out);
    chk(label + ' 翻成了人话', ok, '实际：' + out);
  }

  /* 认不出的必须保留原文 */
  const raw = 'Weird failure at 0xDEADBEEF';
  const out = errText(new Error(raw));
  chk('认不出的错误保留原文', out.includes('Weird failure'), '实际：' + out);
  chk('认不出时不编建议', !/建议：/.test(out), '实际：' + out);
}

console.log('\n  ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
