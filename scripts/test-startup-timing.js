const { invokeIndex } = require('./lib/seg-from-handler');
/* 启动窗时序守卫：主窗必须先 show()，启动窗随后才销毁。
 *
 * 【为什么单独立一个测试】
 * 这个顺序在代码里只有几行的差别，但用户能明确感觉到：
 *   正确：win.show() → splash 淡出 → destroy → 用户看到主界面出现
 *   错误：splash 淡出 → 等 200ms → win.show() → 中间 200ms 是空白桌面
 * 上一版就是后者，用户反馈「启动弹窗消失之后还要一会才会启动」。
 *
 * 这种「两行代码顺序」的回归在界面上一闪而过、极难肉眼发现，
 * 所以直接把顺序写成断言钉死。
 *
 * 同时校验：
 *   - 启动窗在没有显示过时不能被无谓等待（直接销毁，不空等 200ms）
 *   - 兜底超时存在（渲染层崩溃时启动窗不能永远挡着）
 *   - NSIS 静态图文案不再写「几秒」（实测 14 秒，写错会让人以为卡死）
 */
const fs = require('fs');
const path = require('path');
const { srcText } = require('./lib/harness');

const ROOT = path.resolve(__dirname, '..');
const mainSrc = require('./lib/harness').readMain({ raw: true });
const showSrc = fs.readFileSync(path.join(ROOT, 'lib', 'window-show.js'), 'utf8');
const splashSrc = fs.readFileSync(path.join(ROOT, 'splash.html'), 'utf8');
const genSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'gen-splash.py'), 'utf8');

let fail = 0;
const chk = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fail++; };

/* ---- 1. 取出 showWindowAfterSplash 的函数体，按顺序校验 ----
 * 该函数已搬到 lib/window-show.js（主窗显示策略，纯 Node 可测），
 * 这里跟着实现位置扫；只在 main.js 找会变成永久假红。 */
const fnStart = showSrc.indexOf('return function showWindowAfterSplash');
if (fnStart < 0) { chk(false, '找不到 showWindowAfterSplash'); }
else {
  let depth = 0, end = -1;
  for (let i = showSrc.indexOf('{', fnStart); i < showSrc.length; i++) {
    if (showSrc[i] === '{') depth++;
    else if (showSrc[i] === '}') { depth--; if (depth === 0) { end = i; break; } }
  }
  const body = showSrc.slice(fnStart, end + 1);

  const iShow = body.indexOf('win.show()');
  const iDone = body.indexOf("deps.splashSend('splash:done'");
  /* destroySplash 第一次出现是在函数开头的空值兜底分支里
     （`if (!win || win.isDestroyed()) { deps.destroySplash(); return; }`），
     那一步在 win.show() 之前是正确的。要比较的是**主路径**上的销毁，
     也就是 splash:done 之后那次，所以从 iDone 之后开始找。 */
  const iDestroy = iDone >= 0 ? body.indexOf('deps.destroySplash', iDone) : -1;

  chk(iShow >= 0, '函数里有 win.show()');
  chk(iDone >= 0, '函数里有 splash:done 通知');
  chk(iShow >= 0 && iDone >= 0 && iDestroy >= 0, '三个关键动作都存在');

  // 核心断言：显示主窗必须发生在通知淡出之前
  chk(iShow < iDone && iDone >= 0 && iDestroy > iDone,
      '主窗 show() 在启动窗淡出/销毁之前（否则中间会有空白桌面）');

  // 没有「显示过」时不该空等
  /* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
  chk(/if \(!deps\.isSplashVisible\(\)[\s\S]{0,220}\{[\s\S]{0,80}deps\.destroySplash\(\);[\s\S]{0,30}return;/.test(body),
      '启动窗未显示过时直接销毁，不空等动画');

  // 淡出等待要短（用户感觉不到空档），且不能是「先等等再显示」
  const m = body.match(/setTimeout\(deps\.destroySplash, (\d+)\)/);
  chk(m && Number(m[1]) <= 260,
      '淡出等待不超过 260ms（实际 ' + (m && m[1]) + 'ms）');

  // 反向：不允许出现「先 setTimeout 显示主窗」的旧写法
  /* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
  chk(!/setTimeout\([\s\S]{0,40}win\.show\(\)/.test(body),
      '不存在「延迟再显示主窗」的旧写法');
}

/* ---- 2. 兜底超时仍在（渲染层崩溃时启动窗不能永远盖着） ---- */
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/setTimeout\(\(\) => \{[\s\S]{0,200}mainShown = true[\s\S]{0,120\}win\.show\(\)/.test(mainSrc)
    /* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
    || /30000/.test(mainSrc.slice(mainSrc.indexOf('function createSplash'), mainSrc.indexOf('function createWindow'))),
    '启动窗有兜底超时（不会永远盖住主窗）');

/* ---- 3. 启动窗基类：alwaysOnTop 才保证淡出时盖在已显示的主窗上面 ---- */
const cs = mainSrc.slice(mainSrc.indexOf('function createSplash'), mainSrc.indexOf('function createWindow'));
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/alwaysOnTop: true/.test(cs), '启动窗创建时 alwaysOnTop: true');
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/setAlwaysOnTop\(true, 'screen-saver'\)/.test(cs), '启动窗提升到 screen-saver 层级');

/* ---- 4. NSIS 静态图文案：不能再说「几秒」（实测约 10 秒） ---- */
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/约需 10 秒|约需 10–20 秒|10-20 秒/.test(genSrc),
    '解压阶段文案写出了接近实测的耗时');
/* 只看 d.text(...) 里真正渲染出来的字符串 —— 注释与文档字符串里会提到旧文案，
   抓全文会造成误报（上一版就是这么误报的）。 */
const drawn = [...genSrc.matchAll(/d\.text\(\s*\([^)]*\)\s*,\s*(?:"([^"]+)"|'([^']+)')/g)]
  .map((m) => m[1] || m[2]);
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(!drawn.some((s) => /约需\s*几秒/.test(s)),
    '渲染文案里没有残留「解压约需几秒」');
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(drawn.some((s) => /约需/.test(s)),
    '绘制文案写出了解压耗时' + (drawn.length ? '（实际：' + drawn.filter((s) => /解压/.test(s)).join(' | ') + '）' : ''));

/* ---- 5. 应用内启动窗：进度缓动存在（否则数字会长时间不动） ---- */
const splashJs = fs.readFileSync(path.join(ROOT, 'js', 'splash.js'), 'utf8');
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/setInterval/.test(splashJs) && /cur\s*<\s*target/.test(splashJs),
    '应用内启动窗有进度缓动，数字不会长时间卡住');
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/splash:done/.test(splashJs), '应用内启动窗响应 done 事件');
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/classList\.add\('out'\)/.test(splashJs) && /transition/.test(splashSrc),
    '应用内启动窗有淡出过渡（不是硬消失）');

/* ---- 6. 启动窗动画：扫光 + 图标呼吸（方案 A）----
 * 这段窗口只存在约 0.7 秒，用户能感知「它在动」全靠这两条循环动画。
 * 注意扫光必须挂在整条轨道上：曾经把它放进已完成段（8% 宽）里，
 * 滑块太窄根本看不见高光经过，等于没做。 */
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/\bsweep\b/.test(splashSrc), '启动窗有扫光动画');
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/<span class="sweep">/.test(splashSrc) || /class="bar"[^>]*>[\s\S]*sweep/.test(splashSrc)
    /* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
    || /\.bar \.sweep/.test(splashSrc),
    '扫光层是独立元素（不被 .bar 的 overflow 裁掉）');
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/\.bar \.sweep\s*\{[^}]*inset: 0/s.test(splashSrc),
    '扫光铺满整条轨道（而不是只覆盖已完成段）');
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/@keyframes sweep/.test(splashSrc), 'sweep 关键帧存在');
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/@keyframes breathe/.test(splashSrc), '图标呼吸关键帧存在');
/* 轨道必须有显式高度：i 改成 absolute 后，没有 min-height 的话
   .bar 会被撑成 0 高，扫光层跟着变成 1px 不可见。 */
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/\.bar\s*\{[^}]*height: 6px/s.test(splashSrc) && /\.bar\s*\{[^}]*min-height: 6px/s.test(splashSrc),
    '进度条轨道有显式高度（否则 absolute 子元素会把它塌成 0）');
/* 尊重系统的「减少动效」设置 */
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/prefers-reduced-motion/.test(splashSrc), '启动窗动画尊重 prefers-reduced-motion');

/* ---- 7. 主界面首帧入场（方案 C）----
 * 必须「整个进程只播一次」：每次切页面都重放会显得多余。
 * 用 page-enter 标记 + 独立 keyframes，避免和已有的 fadeIn 相互覆盖。 */
const appSrc = srcText('js/app.js');
const cssSrc = fs.readFileSync(path.join(ROOT, 'css', 'app.css'), 'utf8');
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/page-enter/.test(appSrc) && /firstPaintDone/.test(appSrc),
    '主界面首帧入场有「只播一次」的标记');
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/\.page\.page-enter\s*\{[\s\S]*pageEnter/.test(cssSrc), 'page-enter 使用独立的 pageEnter 动画');
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/@keyframes pageEnter/.test(cssSrc), 'pageEnter 关键帧存在');
/* 首帧动画不能和常驻的 fadeIn 同时挂在 .page 上，否则后者覆盖前者 */
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(!/\.page\s*\{[\s\S]{0,80}pageEnter/.test(cssSrc.replace(/\.page\.page-enter/g, '')),
    '首帧动画没有和切页用的 fadeIn 混在一起');

/* ============ 首帧语言（原 test-round8-fixes.js ④c） ============ */
/* ^ 首帧语言、applyLang、readLangSync 都在渲染层外壳里，不在主进程 */
/*
 * 锁的是：启动时先 await store:get('settings.lang') 再 buildShell()，
 * 于是壳用默认中文建好了、语言才回来 —— 用户看到的第一帧是中文，
 * 然后闪一下变成英文。改成同步读 localStorage 再建壳，首帧就是对的。
 * 另一条锁的是"同步读"这件事必须被写进缓存：只读不写的话，
 * 用户第一次切语言之后仍然要等一次 store 往返。 */
const domHead = (() => {
  const p = appSrc.indexOf("document.addEventListener('DOMContentLoaded'");
  return p > 0 ? appSrc.slice(p, p + 700) : '';
})();
/* R341：中文仍走同步 readLangSync 建壳；英文词典改为首屏外分片，
 * 启动时先 await ensureLangReady('en') 再 applyLang/buildShell，首帧仍不闪中文。 */
if (!(/readLangSync\(\)/.test(domHead) && /applyLang\(bootLang\)/.test(domHead)
  && /ensureLangReady\('en'\)/.test(domHead) && domHead.indexOf('ensureLang') < domHead.indexOf('buildShell()'))) {
  chk(false, '首帧语言没有走同步读取/英文分片预载（应 readLangSync → ensureLangReady → applyLang）');
} else {
  chk(true, '首帧语言先同步读取缓存、英文按需预载分片后再建壳');
}

/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/function readLangSync/.test(appSrc), '渲染层有 readLangSync 定义（同步读缓存的入口）');

/* buildShell 必须排在 store:get 之前 —— 否则首帧仍会闪中文 */
const domStart = appSrc.indexOf("document.addEventListener('DOMContentLoaded'");
chk(domStart > 0, '能找到 DOMContentLoaded 处理器');
if (domStart > 0) {
  const dom = appSrc.slice(domStart);
  const buildIdx = dom.indexOf('buildShell()');
  const storeIdx = invokeIndex(dom, 'store:get', 'settings.lang');
  chk(buildIdx > 0 && storeIdx > 0, '能找到 buildShell() 与 store:get 调用');
  chk(!(buildIdx > 0 && storeIdx > 0) || buildIdx < storeIdx,
    'buildShell 在 store:get 之后 —— 首帧仍会闪中文');
}

/* applyLang 要把语言同步写进 localStorage（readLangSync 才能读到） */
const langBody = (() => {
  const s = appSrc.indexOf('function applyLang(v)');
  if (s < 0) return '';
  const e = appSrc.indexOf('\n  }', s);
  return appSrc.slice(s, e);
})();
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/localStorage\.setItem\('hehe-lang'/.test(langBody), 'applyLang 把语言写进了本地缓存');
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/localStorage\.getItem\('hehe-lang'/.test(appSrc), 'readLangSync 从本地缓存读语言');

console.log('\n结果: ' + (fail === 0 ? '全部通过' : fail + ' 项失败'));
process.exit(fail === 0 ? 0 : 1);
