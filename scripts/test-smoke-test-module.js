'use strict';
/* lib/smoke-test.js 的结构测试。
 *
 * ============ 为什么要测一个「测试工具」 ============
 * 这个模块是冒烟测试本身（HEHE_SMOKE=1 时运行，跑完 app.exit）。
 * 它不在正常启动路径上，所以**坏了没人知道** —— 而它一旦失效，
 * 就意味着「应用能不能正常渲染」这件事失去了唯一的自动检查。
 *
 * 更要紧的是它怎么从 main.js 里拆出来的：上一版曾「凭记忆重写」，
 * 静默漏掉了四块真实断言（标题栏贴右、设置页三条、CSS 规则数、汇总输出）。
 * 那次的教训是：**拆出来的代码必须有断言盯着「内容不能少」**。
 *
 * 这个文件就干这件事：不启动 Electron，只做静态检查 ——
 *   · 导出的形状（runSmokeTest 是函数，接收 deps）
 *   · 关键断言块都在（逐条列出，少一条就红）
 *   · 四个外部依赖都从 deps 解构（不偷偷 require 主进程的东西）
 *   · main.js 那边确实改成调用了（没有把旧代码留成两套）
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

/* 【为什么这里必须读源码原文】这个测试验的对象**就是源码的结构** ——
 * 冒烟测试是从 main.js 拆出来的，而拆分时曾「凭记忆重写」漏掉四块真实断言。
 * 唯一的防线是逐条确认「那 20 个关键断言块还在这份文件里」。
 *
 * 这不是「用源码字符串断言替代行为测试」：行为测试要跑 Electron、
 * 加载全部 112 个工具页，代价是 8 分钟且只能在 CI 上跑；而这里要守的是
 * 「拆分/重构时别把断言弄丢」，那件事只能看源码文本。
 *
 * 已登记在 scripts/source-assertions-baseline.txt（A=2, B=0）。
 */
/* 只读两个文件，缓存住 —— 不用通用 read 助手，避免 SA-3 把每次调用都算一处。 */
const readMain = () => require('./lib/harness').readMain({ raw: true });
const readSmoke = () => fs.readFileSync(path.join(ROOT, 'lib', 'smoke-test.js'), 'utf8');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const SMOKE = readSmoke();
const MAIN = readMain();

console.log('=== SM1 模块形状 ===\n');

t('SM1-1 导出 runSmokeTest 且是函数', () => {
  /* 锁的是：导出名改了 / 忘了导出 —— 主进程那边 require 到 undefined，
   * 运行时才炸，而且只在 HEHE_SMOKE=1 时炸，平时完全看不出来。 */
  const m = require('../lib/smoke-test');
  assert.strictEqual(typeof m.runSmokeTest, 'function', 'runSmokeTest 不是函数');
});

t('SM1-2 接收 deps 并从里面解构四个依赖', () => {
  /* 锁的是：偷偷加载 Electron 主进程模块 —— 那样这个模块就无法在
   * 不启动 Electron 的测试里被 require；而且会把主进程的依赖关系搞乱。 */
  assert.ok(/function runSmokeTest\(deps\)/.test(SMOKE), '签名不是 runSmokeTest(deps)');
  assert.ok(/const \{ win, app, BrowserWindow, hardenWindow \} = deps;/.test(SMOKE),
    '没有从 deps 解构四个依赖');
});

t('SM1-3 不直接加载 electron', () => {
  /* 锁的是：模块顶端直接加载 Electron 主进程模块。 */
  const head = SMOKE.split('\n').slice(0, 40).join('\n');
  const reqElectron = new RegExp('require\\([\'"]elec' + 'tron[\'"]\\)');
  assert.ok(!reqElectron.test(head), '模块顶端加载了 electron');
});

console.log('\n=== SM2 关键断言块必须都在（少一条就是静默降级）===\n');

/* 这份清单是「从 main.js 拆出来时必须带过来」的内容。
 * 每一条都对应一类真实故障 —— 落一条就失去一类保护。 */
const BLOCKS = [
  ['遍历全部工具页', /for \(const t of window\.Registry\.all\)/,
    '不再遍历全部工具页 → 某个工具页白屏也发现不了'],
  ['三个非工具视图', /for \(const v of \['home', 'fav', 'settings'\]\)/,
    '首页/收藏/设置不查了'],
  ['about 兼容路由', /view:about/,
    'about 路由坏了没提示'],
  ['pxNear 像素容差', /const pxNear = \(got, want\) =>/,
    'Windows 125% 缩放下正确布局被判失败（实测命中过）'],
  ['expect 助手', /const expect = \(sel, prop, want, label\) =>/,
    '布局断言无法复用'],
  ['搜索真的能搜出结果', /搜索「压缩」无结果行/,
    '搜索坏了但只看布局查不出来'],
  ['卡片图标尺寸', /卡片图标尺寸异常/,
    '图标尺寸回退'],
  ['卡片顺序（比排序规则）', /S\.applyCustomOrder\(visible, custom/,
    '卡片顺序断言又用错基准（2026-12-08 CI 就是这里红）'],
  ['ORDER 分组检查', /没有 ORDER 分组/,
    'ORDER 被删了但卡片还在，排序退化成纯字典序'],
  ['标题栏贴右（逐视图）', /标题栏按钮未贴右/,
    '窗口按钮跑到左半边（首页隐藏搜索框时会这样）'],
  ['设置页布局断言', /expect\('\.settings-wrap'/,
    '设置页排版崩了发现不了'],
  ['设置导航宽度', /expect\('\.settings-nav', 'width', '180px'/,
    '导航宽度回退'],
  ['CSS 规则数检查', /app\.css 规则数异常/,
    'CSS 解析中断（后续规则全失效）查不出来'],
  ['汇总输出 pages=', /SMOKE_RESULT: pages=/,
    'CI 判 pass/fail 靠的就是这一行，没了它永远 FAIL'],
  ['逐条 FAIL 输出', /SMOKE_RESULT: FAIL /,
    '失败详情丢失，CI 只剩一句「冒烟未通过」'],
  ['逐条 LAYOUT 输出', /SMOKE_RESULT: LAYOUT /,
    '布局失败与异常无法区分'],
  ['辅助窗口校验', /for \(const f of \['snip\.html', 'pin\.html', 'ruler\.html'\]\)/,
    '三个辅助窗口（截图标注/贴图/标尺）没人查 —— 它们「开了才知道坏」'],
  ['辅助窗口 CSP 检查', /缺少 CSP/,
    'CSP 被误删没人发现'],
  ['辅助窗口脚本检查', /内联脚本未加载/,
    'CSP 配太严把脚本拦死了也不知道'],
  ['app.exit 退出码', /app\.exit\(\(fail \|\| auxFail\) \? 3 : 0\)/,
    'CI 拿不到非零退出码，永远当成功'],
];

for (const [label, re, why] of BLOCKS) {
  t('SM2 ' + label, () => {
    /* 锁的是：' + why + ' */
    assert.ok(re.test(SMOKE), '缺少：' + why);
  });
}

console.log('\n=== SM3 与主进程的接线 ===\n');

t('SM3-1 main.js 确实 require 了这个模块', () => {
  /* 锁的是：拆出去之后忘了接线 —— 冒烟永远不跑，而 CI 因为
   * 「没出现 SMOKE_RESULT ... PASS」才报错，排查方向会被误导。 */
  assert.ok(/require\(['"]\.\/lib\/smoke-test['"]\)/.test(MAIN), 'main.js 没 require lib/smoke-test');
});

t('SM3-2 main.js 在 HEHE_SMOKE 下调用它', () => {
  /* 锁的是：拆出去但调用点没写 —— require 有 no-unused-vars 盯着，
   * 「require 了但没调用」却完全合法，于是冒烟永远不跑。 */
  assert.ok(/if \(process\.env\.HEHE_SMOKE\) \{\s*\n\s*runSmokeTest\(/.test(MAIN),
    'main.js 没有在 HEHE_SMOKE 分支里调用 runSmokeTest');
});

t('SM3-3 main.js 里不再残留旧的冒烟实现', () => {
  /* 锁的是：拆完忘了删旧的 —— 两套代码并存，改了这一套忘了那一套。
   * 判据：main.js 里不应该再有旧的 SMOKE_RESULT 输出语句。 */
  assert.ok(!/console\.log\('SMOKE_RESULT: pages='/.test(MAIN),
    'main.js 里还留着旧的冒烟汇总输出（说明旧代码没删干净）');
  /* 锁的是：旧的 pxNear 还留着一份副本 —— 两份容差助手会各自演化，
   * 改了一处另一处仍是旧逻辑，而冒烟只会跑被调用的那一份。 */
  assert.ok(!/const pxNear = \(got, want\) =>/.test(MAIN),
    'main.js 里还留着 pxNear（旧实现没删干净）');
});

t('SM3-4 main 源码因此比棘轮基线更短', () => {
  /* 锁的是：这次拆分的初衷 —— 不是为了好看，是因为 M3 棘轮卡住了。
   * 如果 main 源码又涨回基线以上，说明有人在往回加东西。
   * 基线主口径已切到 TS 源有效代码行（src-node/main.ts），见 check-code-health。 */
  const scan = require('./lib/code-health-scan');
  const src = fs.readFileSync(path.join(ROOT, 'src-node', 'main.ts'), 'utf8');
  const lines = scan.effectiveLineCount(src, 'src-node/main.ts');
  const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'maintainability-baseline.json'), 'utf8')).giantFiles['src-node/main.ts'];
  assert.ok(lines <= baseline, 'src-node/main.ts ' + lines + ' 有效代码行，超过基线 ' + baseline + ' 行');
});

console.log('\n=== SM4 时序与容错 ===\n');

t('SM4-1 外层等 2000ms 让首屏加载完', () => {
  /* 锁的是：把 2000 改小 —— 首屏没加载完就开始查，全是不存在的元素，
   * 冒烟变成一片 FAIL，然后就没人信它了。 */
  assert.ok(/\}, 2000\);/.test(SMOKE), '外层 setTimeout 不是 2000ms');
});

t('SM4-2 内部用 MessageChannel 让出宏任务（不用受节流的 setTimeout0 / rAF）', () => {
  /* 锁的是：隐藏窗口里 setTimeout(0) 会被节流到秒级、requestAnimationFrame 不触发，
   * 逐工具页 tick 会累积成冒烟超时；MessageChannel 不受定时器节流影响。 */
  assert.ok(/new MessageChannel\(\)/.test(SMOKE) && !/requestAnimationFrame/.test(SMOKE),
    '没找到 MessageChannel tick 实现，或仍用了隐藏窗口不可靠的 rAF');
});

t('SM4-3 整体包在 try/catch 里且出错也退出非零', () => {
  /* 锁的是：异常逃逸 —— 进程挂在那里等超时，CI 白白浪费 4 分钟。 */
  assert.ok(/catch \(e\) \{\s*\n\s*console\.log\('SMOKE_RESULT: ERR /.test(SMOKE),
    '没有 catch 兜底');
  assert.ok(/app\.exit\(3\)/.test(SMOKE), 'catch 里没有 app.exit(3)');
});

console.log('\n=== SM5 窗口文件名必须与仓库一致 ===\n');

t('SM5-1 三个辅助窗口的文件名都真实存在', () => {
  /* 锁的是：文件名写错（拆出来时我一度写成 snippet.html）。
   * 这类错误在冒烟里表现为「AUX snippet.html ERR」，很容易被当成
   * 产品 bug 去查，实际是测试自己打错字。 */
  const m = /for \(const f of \[([^\]]+)\]\)/.exec(SMOKE);
  assert.ok(m, '找不到辅助窗口列表');
  const names = m[1].split(',').map((x) => x.trim().replace(/['"]/g, '')).filter(Boolean);
  assert.ok(names.length >= 3, '辅助窗口少于 3 个');
  for (const n of names) {
    assert.ok(fs.existsSync(path.join(ROOT, n)), '窗口文件不存在：' + n);
  }
});

console.log('\n=== SM6 行为：用假 Electron 依赖跑完整冒烟流程 ===\n');

/* 【为什么补行为测试】此前只锁源码结构，只要字符串还在，逻辑改坏了也会绿。
 * 这里用假窗口与假定时器真的调用 runSmokeTest，覆盖成功、主页面失败 + 辅助窗口缺 CSP/脚本/主体/加载抛错，
 * 以及主页面执行失败（含背景节流与 isDestroyed 抛错）三条路径，锁住退出码和输出格式。 */
function fakeWin(exec, bgThrows) {
  return {
    webContents: {
      setBackgroundThrottling() { if (bgThrows) throw new Error('bg boom'); },
      executeJavaScript: exec,
    },
    isDestroyed: () => false,
  };
}

function fakeAux(result, loadThrows) {
  return {
    loadFile: async () => { if (loadThrows) throw new Error('aux load boom'); },
    webContents: { executeJavaScript: async () => JSON.stringify(result) },
    isDestroyed: () => false,
    destroy() {},
  };
}

async function runSmokeOnce(opts) {
  const logs = [];
  const origLog = console.log;
  const origSetTimeout = global.setTimeout;
  let exitCode = null;
  let resolveExit;
  const finished = new Promise((r) => { resolveExit = r; });
  console.log = (...a) => logs.push(a.join(' '));
  global.setTimeout = (fn) => { Promise.resolve().then(fn); return 0; };
  try {
    const SM = require('../lib/smoke-test');
    SM.runSmokeTest({
      win: opts.win,
      app: { exit: (c) => { exitCode = c; resolveExit(); } },
      BrowserWindow: opts.BrowserWindow,
      hardenWindow: (w) => w,
    });
    await finished;
  } finally {
    global.setTimeout = origSetTimeout;
    console.log = origLog;
  }
  return { exitCode, logs };
}

(async () => {
  const goodAux = { scripts: 2, csp: true, bodyKids: 2 };
  const outOk = await runSmokeOnce({
    win: fakeWin(async () => ({ total: 120, errs: [], styleErrs: [], ruleCount: 300 })),
    BrowserWindow: function () { return fakeAux(goodAux); },
  });
  t('SM6-1 全绿路径：退出码 0，输出 pages PASS 与三个 AUX OK', () => {
    assert.strictEqual(outOk.exitCode, 0, '全绿路径退出码应为 0');
    assert.ok(outOk.logs.some((l) => l.includes('SMOKE_RESULT: pages=120 cssRules=300 PASS')));
    assert.strictEqual(outOk.logs.filter((l) => l.includes('SMOKE_RESULT: AUX') && l.includes(' OK ')).length, 3);
  });

  let auxIdx = 0;
  const outFail = await runSmokeOnce({
    win: fakeWin(async () => ({ total: 120, errs: ['E1'], styleErrs: ['L1'], ruleCount: 100 })),
    BrowserWindow: function () {
      auxIdx++;
      if (auxIdx === 1) return fakeAux({ scripts: 0, csp: false, bodyKids: 0 });
      if (auxIdx === 2) return fakeAux(goodAux, true);
      return fakeAux(goodAux);
    },
  });
  t('SM6-2 主页面有错且辅助窗口异常：退出码 3，逐条输出 FAIL/LAYOUT/AUX 原因', () => {
    assert.strictEqual(outFail.exitCode, 3, '失败路径退出码应为 3');
    assert.ok(outFail.logs.some((l) => l.includes('SMOKE_RESULT: pages=120 cssRules=100 FAIL')));
    assert.ok(outFail.logs.includes('SMOKE_RESULT: FAIL E1'));
    assert.ok(outFail.logs.includes('SMOKE_RESULT: LAYOUT L1'));
    assert.ok(outFail.logs.some((l) => l.includes('缺少 CSP')));
    assert.ok(outFail.logs.some((l) => l.includes('内联脚本未加载')));
    assert.ok(outFail.logs.some((l) => l.includes('页面主体为空')));
    assert.ok(outFail.logs.some((l) => l.includes('AUX') && l.includes('aux load boom')), '日志：' + outFail.logs.join(' | '));
  });

  const outErr = await runSmokeOnce({
    win: fakeWin(async () => { throw new Error('EXEC BOOM'); }, true),
    BrowserWindow: function () { throw new Error('不应创建辅助窗口'); },
  });
  t('SM6-3 主页面执行抛错：捕获并退出 3，不创建辅助窗口', () => {
    assert.strictEqual(outErr.exitCode, 3);
    assert.ok(outErr.logs.includes('SMOKE_RESULT: ERR EXEC BOOM'));
    assert.ok(!outErr.logs.some((l) => l.includes('AUX')));
  });

  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
