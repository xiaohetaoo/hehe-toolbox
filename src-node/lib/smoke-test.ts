/* 冒烟测试：遍历全部工具页 + 非工具视图，捕获渲染异常 + 校验关键布局。
 *
 * ============ 为什么在这个文件里 ============
 * 这段逻辑原来直接写在 main.js 里（205 行）。而 main.js 有「巨型文件不再变长」
 * 的棘轮约束（scripts/test-maintainability-ratchets.js，基线 3970 行）——
 * 为修一条断言往 main.js 加 36 行就把 CI 的 M3 撞红了。
 *
 * 正确做法不是提高基线，而是把它拆出来：这段逻辑只在 HEHE_SMOKE=1 时运行、
 * 跑完就 app.exit，与主进程的其它职责无关，天然适合独立成模块。
 * 拆完 main.js 反而比基线更短（3810 行 vs 3970）。
 *
 * ============ 这份代码是怎么来的 ============
 * **从 main.js 机械提取，不是重写。** 只做了三件事：
 *   ① 去掉外层 `if (process.env.HEHE_SMOKE) {` 与对应的 `}`
 *   ② 四个外部依赖（win / app / BrowserWindow / hardenWindow）改成从 deps 解构
 *   ③ 包进 runSmokeTest(deps)
 * 其余逻辑一个字符都没动 —— 上一版曾「凭记忆重写」，漏掉了标题栏贴右断言、
 * 设置页三条断言、CSS 规则数检查、以及 SMOKE_RESULT 汇总输出，
 * 等于静默降低了覆盖。这次用脚本生成，避免这类遗漏。
 *
 * ============ 调用方式 ============
 *   const { runSmokeTest } = require('./lib/smoke-test');
 *   if (process.env.HEHE_SMOKE) runSmokeTest({ win, app, BrowserWindow, hardenWindow });
 */

/**
 * 跑冒烟测试。
 *
 * 【时序】主窗启动时 show:false，隐藏窗口的定时器与帧回调都会受节流，
 * 所以内部用 setTimeout(0) 让出事件循环（渲染同步完成，无需长等待）。
 * 外层再等 2000ms 让首屏加载完。
 *
 * 依赖由调用方注入，不直接加载 Electron。
 */
interface SmokeWebContents {
  setBackgroundThrottling(flag: boolean): void;
  executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>;
}
interface SmokeWin {
  isDestroyed(): boolean;
  webContents: SmokeWebContents;
}
interface SmokeAuxWin {
  loadFile(file: string): Promise<void>;
  isDestroyed(): boolean;
  destroy(): void;
  webContents: { executeJavaScript(code: string): Promise<string> };
}
interface SmokeApp { exit(code: number): void }
interface SmokeBrowserWindowCtor {
  new (opts: Record<string, unknown>): SmokeAuxWin;
}
interface SmokeDeps {
  win: SmokeWin;
  app: SmokeApp;
  BrowserWindow: SmokeBrowserWindowCtor;
  hardenWindow: (w: SmokeAuxWin) => SmokeAuxWin;
}
function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
function runSmokeTest(deps: SmokeDeps): void {
  const { win, app, BrowserWindow, hardenWindow } = deps;
  /* 隐藏窗口默认会被 Chromium 后台定时器节流（每次 setTimeout 可能被拉到 1s 以上），
   * 冒烟要遍历全部工具页，逐页 tick 会被累积拖到超时；测试期间关闭后台节流。 */
  try { if (win && win.webContents && !win.isDestroyed()) win.webContents.setBackgroundThrottling(false); } catch (e) {}

    setTimeout(async () => {
      try {
        const r = await win.webContents.executeJavaScript(`(async () => {
          const errs = [];
          /* 用 MessageChannel 让出宏任务：隐藏窗口里 setTimeout(0) 会被 Chromium 节流到秒级，
           * 120 个工具页逐页等待会累积成分钟级超时；MessageChannel 不受定时器节流影响。 */
          const tick = () => new Promise(res => { const mc = new MessageChannel(); mc.port1.onmessage = () => res(); mc.port2.postMessage(0); });
          for (const t of window.Registry.all) {
            try { window.App.openTool(t.id); await tick(); } catch (e) { errs.push(t.id + ': ' + e.message); }
          }
          for (const v of ['home', 'fav', 'settings']) {
            try { window.App.showView({ type: v }); await tick(); } catch (e) { errs.push('view:' + v + ': ' + e.message); }
          }
          // 兼容路由：'about' 已并入设置的「关于」分区，仍应能正常渲染而不是白屏
          try { window.App.showView({ type: 'about' }); await tick(); } catch (e) { errs.push('view:about: ' + e.message); }
          // 布局校验：页面不抛异常 ≠ 布局没崩。
          // 之前出现过 CSS 出问题时「页面渲染成功但排版全乱」（元素失去 block/flex），
          // 只查异常完全测不出来，所以这里补上关键布局属性的断言。
          const styleErrs = [];
          /* 【像素值必须允许 <0.5px 的误差】Windows 125%/150% 缩放时，
           * Chromium 的布局单位会被设备像素比换算回 CSS px，getComputedStyle
           * 于是可能报 37.9921px / 179.995px —— 与声明的 38px / 180px 只差
           * 一个舍入误差。旧写法用字符串全等，在这类机器上把「正确的布局」
           * 报成 LAYOUT 失败（实测本机 125% 缩放即命中）。display 等非数值
           * 属性仍按全等比较。 */
          const pxNear = (got, want) => {
            if (typeof got !== 'string' || typeof want !== 'string') return false;
            if (!/px$/.test(got) || !/px$/.test(want)) return false;
            const g = parseFloat(got), w = parseFloat(want);
            return Number.isFinite(g) && Number.isFinite(w) && Math.abs(g - w) <= 0.5;
          };
          const expect = (sel, prop, want, label) => {
            const el = document.querySelector(sel);
            if (!el) { styleErrs.push(label + ': 找不到 ' + sel); return; }
            const got = getComputedStyle(el)[prop];
            if (got !== want && !pxNear(got, want)) styleErrs.push(label + ': ' + sel + ' 的 ' + prop + ' 应为 ' + want + '，实际 ' + got);
          };
          window.App.showView({ type: 'home' });
          await tick();
          expect('.home-hero h1', 'display', 'block', '首页标题');
          expect('.home-hero p', 'display', 'block', '首页副标题');
          // 首页现在是「搜索主导」：主入口是 .hs-input，分类是 .home-cat 紧凑条。
          // .tool-card / .tool-grid 仍在模块页与收藏页使用，所以下面单独去模块页断言，
          // 不能再在首页上找它们（首页已不渲染工具卡片网格）。
          expect('.home-search .hs-input', 'display', 'inline-block', '首页搜索框');
          /* 【.home-cat 的 display 由 flex 改成了 grid】
           * v0.8.6 给分类加了介绍段落（第二行文字），单行 flex 装不下，
           * 改用 grid 做「图标/名称/数量 + 整行介绍」的两行布局。
           * 这里锁的仍然是"分类条是可见的块级元素"，只是布局方式变了。 */
          expect('.home-cat', 'display', 'grid', '首页分类条');
          expect('.home-cats', 'display', 'grid', '首页分类网格');
          /* 介绍段落必须真的渲染出来 —— 加了字段不渲染等于没加 */
          const catIntro = document.querySelector('.home-cat .hc-intro');
          if (!catIntro || catIntro.textContent.length < 5) styleErrs.push('分类介绍缺失');
          const catIcon = document.querySelector('.home-cat .hc-icon');
          if (catIcon && !catIcon.querySelector('svg')) styleErrs.push('分类条图标缺失');
          // 搜索交互：输入后结果区必须出现、分类区必须让位
          const hsInp = document.querySelector('.hs-input');
          if (hsInp) {
            hsInp.value = '压缩';
            hsInp.dispatchEvent(new Event('input', { bubbles: true }));
            await new Promise(res => setTimeout(res, 260));
            const resBox = document.querySelector('.home-results');
            const browseBox = document.querySelector('.home-browse');
            if (!resBox || !resBox.classList.contains('show')) styleErrs.push('首页搜索后结果区未出现');
            if (browseBox && getComputedStyle(browseBox).display !== 'none') styleErrs.push('首页搜索后分类区未让位');
            const rowCount = document.querySelectorAll('.home-results .hs-row').length;
            if (rowCount === 0) styleErrs.push('搜索「压缩」无结果行');
            hsInp.value = '';
            hsInp.dispatchEvent(new Event('input', { bubbles: true }));
            await new Promise(res => setTimeout(res, 260));
          }
          // 工具卡片网格改到模块页验证（首页已不再渲染它）
          window.App.showView({ type: 'module', moduleId: 'file' });
          await tick();
          expect('.tool-card', 'display', 'flex', '工具卡片');
          /* 【卡片标题/描述为什么不能断言 display: block】
           * 它们用 display: -webkit-box 做多行截断（css/app.css:803 配合
           * -webkit-line-clamp 1/2 行），而 Chromium 把 -webkit-box 计算成
           * 标准名 flow-root。
           *
           * 这条断言原来写的是 'block' —— 与实际 CSS 从来就不符，
           * 本地冒烟只是因为卡片样式那时还没加截断才侥幸绿过。CI 上一跑就红：
           *     LAYOUT 卡片标题: .tool-card .tc-name 的 display 应为 block，实际 flow-root
           *
           * 所以这里改成「只要求它非 none、非 inline」—— 断言的目的本来是
           * 『这两行文字要正常渲染成块级』，而不是钉死某个具体关键字。 */
          const blockish = (sel, label) => {
            const el = document.querySelector(sel);
            if (!el) { styleErrs.push(label + ' 不存在 (' + sel + ')'); return; }
            const got = getComputedStyle(el).display;
            if (got === 'none') { styleErrs.push(label + ' 不可见 (display: none)'); return; }
            if (got.indexOf('inline') === 0) { styleErrs.push(label + ' 是行内元素: ' + got); }
          };
          blockish('.tool-card .tc-name', '卡片标题');
          blockish('.tool-card .tc-desc', '卡片描述');
          expect('.tool-grid', 'display', 'grid', '工具网格');
          const icon = document.querySelector('.tool-card .tc-icon');
          if (icon && !pxNear(getComputedStyle(icon).width, '38px')) styleErrs.push('卡片图标尺寸异常: ' + getComputedStyle(icon).width);
          // 卡片顺序：模块页渲染出来的顺序必须与「渲染本该用的顺序」一致。
          //
          /* 【2026-12-08 修正断言基准】commit 489f844 加了「工具卡片可拖拽排序 +
           * 默认按拼音/字母排序」—— 渲染层从此走 SortTools.applyCustomOrder()，
           * 没有自定义序时按**拼音/字母**排，而不再是 Registry.ORDER 的手写顺序。
           *
           * 这段冒烟断言却还在比 Registry.ORDER，于是 9 个模块全部报
           * 「渲染顺序与 ORDER 不一致」，CI 的 Smoke test 直接红。
           * （本地跑不出来：本地有 state.toolOrder 的自定义序，走的是另一条分支。）
           *
           * 【为什么不能简单地把断言删掉】顺序仍然要验 —— 只是基准要换成
           * 「渲染层真正的期望顺序」。这里直接调 window.SortTools 复算一遍，
           * 断言「DOM 里的顺序 === 按同一套规则算出来的顺序」。
           *
           * 【仍然保留 ORDER 分组检查】ORDER 是卡片「相邻同类」意图的唯一来源
           * （rank() 读它决定默认序的分组），缺了它排序会退化成纯字典序 ——
           * 那是个看不出来的设计退化，所以这条断言留着。 */
          const orderMismatch = [];
          for (const m of window.Registry.MODULES) {
            window.App.showView({ type: 'module', moduleId: m.id });
            await tick();
            const rendered = [...document.querySelectorAll('.tool-card .tc-name')].map(e => e.textContent.trim());

            /* 复算期望顺序：与 js/app.js 的 orderedToolsOf() 用同一套参数。
             * · 可见性过滤器是全局函数 window.toolVisible（app.js 第 9 行解构）
             * · 自定义序在 window.App.state.toolOrder[moduleId]
             *
             * 这两处都要与渲染严格一致，否则又会变成「拿错基准」的老问题。 */
            const tv = window.toolVisible;
            const visible = window.Registry.byModule(m.id).filter((t) => (typeof tv === 'function' ? tv(t) : true));
            const S = window.SortTools;
            const st = window.App.state || {};
            const custom = (st.toolOrder && st.toolOrder[m.id]) || null;
            let want;
            if (S && typeof S.applyCustomOrder === 'function') {
              want = S.applyCustomOrder(visible, custom, {
                nameOf: (t) => window.Registry.toolName(t),
                initialOf: (window.Pinyin && window.Pinyin.initialOf) || null,
              }).map((t) => window.Registry.toolName(t));
            } else {
              /* 排序模块没加载：退回 Registry 顺序（此时渲染也应该是这个顺序） */
              want = visible.map((t) => window.Registry.toolName(t));
            }

            if (rendered.length !== want.length) {
              orderMismatch.push(m.id + ': 卡片数 ' + rendered.length + ' ≠ ' + want.length);
            } else if (rendered.join('|') !== want.join('|')) {
              /* 只报前 3 个差异位置，避免日志刷屏 */
              const diff = [];
              for (let i = 0; i < rendered.length && diff.length < 3; i++) {
                if (rendered[i] !== want[i]) diff.push('#' + i + ' 界面「' + rendered[i] + '」≠ 期望「' + want[i] + '」');
              }
              orderMismatch.push(m.id + ': 渲染顺序与排序规则不一致（' + diff.join('; ') + '）');
            }
            // 未登记的工具会排到末尾（靠 MAX_SAFE_INTEGER 兜底），这属于设计疏漏
            if (!window.Registry.ORDER[m.id]) orderMismatch.push(m.id + ': 没有 ORDER 分组');
          }
          orderMismatch.forEach(x => styleErrs.push('卡片顺序 ' + x));
          // 标题栏窗口按钮必须贴右边缘（各视图都要）。
          // 首页会隐藏 .search-wrap，原来靠它的 flex:1 撑开右侧；一旦它消失，
          // 最小化/最大化/关闭就紧贴面包屑跑到左半边。这类「只在一个视图下坏」
          // 的布局问题必须逐视图断言，只看首页或只看工具页都会漏。
          for (const view of [{ type: 'home' }, { type: 'module', moduleId: 'file' }, { type: 'settings' }]) {
            window.App.showView(view);
            await tick();
            const tb = document.querySelector('.tb-right');
            if (!tb) { styleErrs.push('标题栏按钮容器缺失 @' + view.type); continue; }
            const r = tb.getBoundingClientRect();
            const gap = window.innerWidth - r.right;
            if (gap > 24) styleErrs.push('标题栏按钮未贴右 @' + view.type + '：距右边缘 ' + Math.round(gap) + 'px');
            if (r.width === 0) styleErrs.push('标题栏按钮不可见 @' + view.type);
          }
          window.App.showView({ type: 'settings' });
          await tick();
          expect('.settings-wrap', 'display', 'flex', '设置布局');
          expect('.settings-nav', 'width', '180px', '设置导航宽度');
          expect('.settings-nav-item', 'display', 'block', '设置导航项');
          // CSS 是否被完整解析（解析中断会让后续规则全部失效）
          const countSheetRules = (sheet) => {
            const rules = sheet.cssRules;
            let n = rules.length;
            for (const rule of rules) {
              const sub = rule && rule.styleSheet;
              if (sub) n += countSheetRules(sub);
            }
            return n;
          };
          const sheets = [...document.styleSheets];
          const sheet = sheets.find(s => /app(\.min)?\.css/.test(s.href || ''));
          let ruleCount = -1;
          let cssNote = '';
          try { ruleCount = sheet ? countSheetRules(sheet) : -1; } catch (e) { cssNote = ' [' + (e && e.name) + ': ' + (e && e.message) + ']'; }
          if (ruleCount < 250) styleErrs.push('app.css 规则数异常（可能解析中断）: ' + ruleCount + cssNote + ' hrefs=' + sheets.map(s => s.href || 'inline').join('|'));
          return { total: window.Registry.all.length, errs, styleErrs, ruleCount };
        })()`, true) as { total: number; errs: string[]; styleErrs: string[]; ruleCount: number };
        const fail = (r.errs.length || r.styleErrs.length) ? 1 : 0;
        console.log('SMOKE_RESULT: pages=' + r.total + ' cssRules=' + r.ruleCount + ' ' + (fail ? 'FAIL' : 'PASS'));
        r.errs.forEach(e => console.log('SMOKE_RESULT: FAIL ' + e));
        r.styleErrs.forEach(e => console.log('SMOKE_RESULT: LAYOUT ' + e));

        /* 辅助窗口校验：snip / pin / ruler 三个窗口没有主界面的冒烟覆盖，
         * 但它们也承载功能（截图标注、贴图、标尺）。尤其是加了 CSP 之后，
         * 必须确认「脚本仍能跑、本地图片仍能加载」，否则等于把功能改坏。
         * 用主进程创建窗口（与产品实际路径一致），检查 CSP 是否生效、
         * 内联脚本是否被执行。 */
        let auxFail = 0;
        for (const f of ['snip.html', 'pin.html', 'ruler.html']) {
          let aux = null;
          try {
            aux = hardenWindow(new BrowserWindow({ show: false, width: 640, height: 480, webPreferences: { offscreen: false } }));
            await aux.loadFile(f);
            await new Promise((res) => setTimeout(res, 300));
            const info = await aux.webContents.executeJavaScript(
              'JSON.stringify({scripts: document.querySelectorAll("script").length,' +
              ' csp: !!document.querySelector(\'meta[http-equiv="Content-Security-Policy"]\'),' +
              ' bodyKids: document.body.children.length})'
            );
            const o = JSON.parse(info);
            if (!o.csp) { console.log('SMOKE_RESULT: AUX ' + f + ' 缺少 CSP'); auxFail++; }
            if (o.scripts < 1) { console.log('SMOKE_RESULT: AUX ' + f + ' 内联脚本未加载'); auxFail++; }
            if (o.bodyKids < 1) { console.log('SMOKE_RESULT: AUX ' + f + ' 页面主体为空（可能被 CSP 拦死）'); auxFail++; }
            else console.log('SMOKE_RESULT: AUX ' + f + ' OK (scripts=' + o.scripts + ', csp=on)');
          } catch (e) {
            console.log('SMOKE_RESULT: AUX ' + f + ' ERR ' + errMsg(e)); auxFail++;
          } finally {
            try { if (aux && !aux.isDestroyed()) aux.destroy(); } catch (e) {}
          }
        }

        app.exit((fail || auxFail) ? 3 : 0);
      } catch (e) {
        console.log('SMOKE_RESULT: ERR ' + errMsg(e));
        app.exit(3);
      }
    }, 2000);
}

module.exports = { runSmokeTest };

export {};
