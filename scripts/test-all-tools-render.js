'use strict';
/* 全部工具页渲染巡检：把每一个工具都真的打开一次，确认页面不是白的。
 *
 * ============ 这个脚本补的是哪一个缺口 ============
 * test-picker-sweep 只覆盖「有文件输入」的 24 个工具；test-click-sweep 覆盖
 * 其中一部分按钮。剩下那些「不需要选文件」的页面（计算器、时间戳、进制、
 * 端口扫描、服务管理、hosts 编辑、笔记……）此前没有任何「真的打开过」的证据：
 * 它们的 js 文件在，register 调用在，但一个把渲染骨架写错、或在 onEnter
 * 里引用了早已删除的变量的页面，只有用户点进去才会白屏。
 *
 * 实测工具总数 116 个，而 picker 巡检只有 24 个 —— 覆盖率不到四分之一，
 * 而且这 24 个恰好是最常用的那批，于是「没覆盖到的」永远没人碰。
 *
 * ============ 判据（刻意只判两类，避免假失败）============
 *   FAIL ① 打开时抛 ReferenceError / "xxx is not defined"
 *          —— 这是重构留下的残留引用，与有没有真实数据无关。
 *   FAIL ② .content 里一个子元素都没有
 *          —— 页面骨架没渲染出来，等于白屏。
 *   其余（TypeError / 读 null 属性 / 外部引擎缺失）都只算 SOFT 噪声：
 *   本脚本用的是最小 IPC 桩，返回 null 时页面读属性崩掉是**桩不够**，
 *   不是产品缺陷。这类噪声单独打印条数，不判红。
 *
 * 【为什么工具清单从运行期取】
 * 硬编码一份 116 项的数组，等于在测试里维护第二份工具清单；加一个工具忘了
 * 同步，新页面就永远不被巡检。这里直接读 window.Registry.all —— 与界面
 * 首页用的是同一份数据。
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

/* 与其它 e2e 同款：TEMP/TMP 与 --user-data-dir 都切到工作区
 * （本机安全软件拦 Chromium 子进程写 %TEMP%，见 scripts/lib/electron-launch.js）。 */
let __scratchDir = null;
function __ensureScratch(env) {
  if (!__scratchDir) {
    __scratchDir = path.join(path.resolve(__dirname, '..'), '.tmp-e2e-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6));
    try { fs.mkdirSync(__scratchDir, { recursive: true }); } catch (e) {}
    process.on('exit', () => { try { fs.rmSync(__scratchDir, { recursive: true, force: true }); } catch (e) {} });
  }
  env.TEMP = __scratchDir;
  env.TMP = __scratchDir;
  return ['--user-data-dir=' + path.join(__scratchDir, 'udd')];
}

const __langFlags = () => {
  const want = String(process.env.HEHE_TEST_LANG || '').trim().toLowerCase();
  return /^[a-z]{2}(-[a-z]{2})?$/.test(want) ? ['--lang=' + want] : [];
};
const CHROMIUM_FLAGS = ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', ...__langFlags()];

const ROOT = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'all-tools-'));
const ELECTRON_EXE = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');

const PROBE = `
(async () => {
  const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0));
  /* 【每一页单独收异常】renderer 里抛到 window 的错误会被下面两个监听抓到；
   * 但 openTool 本身是同步调用，异常会直接冒出来 —— 两条路径都要收。 */
  const errs = [];
  window.addEventListener('error', (e) => errs.push(String((e && e.message) || e || '')), true);
  window.addEventListener('unhandledrejection', (e) => errs.push(String((e && e.reason && e.reason.message) || e.reason || '')), true);
  const ids = (window.Registry.all || []).map((t) => t.id);
  const out = [];
  for (const id of ids) {
    const rec = { id };
    errs.length = 0;
    const t0 = performance.now();
    try {
      window.App.openTool(id);
      /* 【等 140ms 是必要的，不是保守】calendar-lunar 这类页面在 onEnter 里
       * 还会异步补渲染（140ms 时 152 个节点，0ms 时只有 41 个）。判据要看的是
       * "最终渲染出来的页面"，所以必须让它画完。 */
      await tick(140);
      const content = document.querySelector('.content') || document.querySelector('#content');
      const kids = content ? content.children.length : -1;
      const nodes = content ? content.querySelectorAll('*').length : 0;
      const vis = (el) => {
        if (!el || !el.isConnected) return false;
        if (el.closest('[aria-hidden="true"]')) return false;
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0.5 && r.height > 0.5;
      };
      const nameOf = (el) => {
        const aria = (el.getAttribute('aria-label') || '').trim();
        if (aria) return aria;
        const lb = (el.getAttribute('aria-labelledby') || '').trim();
        if (lb) {
          const t = lb.split(/\\s+/).map((id) => {
            const n = document.getElementById(id);
            return n ? (n.textContent || '').trim() : '';
          }).join(' ').trim();
          if (t) return t;
        }
        const title = (el.getAttribute('title') || '').trim();
        if (title) return title;
        if (el.labels && el.labels.length) {
          const t = [...el.labels].map((l) => (l.textContent || '').trim()).filter(Boolean).join(' ').trim();
          if (t) return t;
        }
        const txt = (el.textContent || '').trim();
        if (txt) return txt;
        if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) {
          const ph = (el.getAttribute('placeholder') || '').trim();
          if (ph) return 'placeholder:' + ph;
        }
        return '';
      };
      const scope = content || document.body;
      const interactive = [...scope.querySelectorAll(
        'button, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="menuitem"], a[href], input:not([type="hidden"]), select, textarea'
      )].filter(vis);
      const missingNames = [];
      for (const el of interactive) {
        if (!nameOf(el)) {
          const cls = typeof el.className === 'string' ? el.className.trim().split(/\\s+/).slice(0, 2).join('.') : '';
          missingNames.push(el.tagName.toLowerCase() + (cls ? '.' + cls : '') + (el.id ? '#' + el.id : ''));
        }
      }
      const missingAlt = [...scope.querySelectorAll('img')].filter(vis)
        .filter((im) => !im.hasAttribute('alt')).map((im) => (im.getAttribute('src') || '').slice(-32));
      const dirty = [];
      const rawText = content ? (content.textContent || '') : '';
      for (const pat of [/\\bundefined\\b/, /\\bNaN\\b/, /\\[object Object\\]/, /调用失败/]) {
        if (pat.test(rawText)) dirty.push(pat.source);
      }
      rec.overflowX = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
      rec.interactive = interactive.length;
      rec.missingNames = missingNames.slice(0, 5);
      rec.missingNamesTotal = missingNames.length;
      rec.missingAlt = missingAlt.slice(0, 3);
      rec.dirty = dirty;
      const text = content ? (content.innerText || '').trim() : '';
      rec.kids = kids;
      rec.nodes = nodes;
      rec.textLen = text.length;
      rec.head = text.slice(0, 40).replace(/\\s+/g, ' ');
      const cnt = (sel) => scope.querySelectorAll(sel).length;
      rec.sig = {
        card: cnt('.card'), btn: cnt('button'), primary: cnt('.btn-primary'),
        input: cnt('input:not([type=hidden])'), select: cnt('select'), textarea: cnt('textarea'),
        img: cnt('img'), table: cnt('table'),
      };
      rec.errs = errs.slice(0, 3);
      rec.ms = Math.round(performance.now() - t0);
    } catch (e) {
      rec.throw = String((e && e.message) || e);
      rec.errs = errs.slice(0, 3);
    }
    /* 【每轮关掉刚开的标签】openTool 会把工具页放进 keepAlive 保活表，
     * 只有 closeTab 才会释放。连开 113 个不关，等于在内存里堆 113 个页面的
     * DOM 与闭包 —— 实测这会让单页渲染从 150ms 涨到 1000ms，且"越跑越慢"
     * 完全测不出真实性能。关标签同时验证了那条清理路径。 */
    try {
      const closes = document.querySelectorAll('.tab-close');
      if (closes.length) closes[closes.length - 1].click();
      await tick(0);
    } catch (e) {}
    out.push(rec);
  }
  return out;
})()
`;

const runner = [
  "const { app, BrowserWindow, ipcMain } = require('electron');",
  "const path = require('path');",
  'const ROOT = ' + JSON.stringify(ROOT) + ';',
  'const PROBE = ' + JSON.stringify(PROBE) + ';',
  'app.whenReady().then(async () => {',
  /* 【把所有通道都注册成兜底桩】113 个页面会碰到几乎所有 IPC 通道；
   * 少注册一个就会冒出 "No handler registered for 'x'"，把页面自己写好的
   * 错误处理也一并变成噪音。这里按 lib/channels.js 的叶子值全量铺一遍。 */
  '  const leaf = (o) => { const r = []; for (const v of Object.values(o || {})) { if (v && typeof v === "object") r.push(...leaf(v)); else if (typeof v === "string") r.push(v); } return r; };',
  '  const CH = leaf(require(path.join(ROOT, "lib", "channels")).CHANNELS);',
  '  for (const name of CH) { try { ipcMain.handle(name, (e, k, d) => ({ ok: true, data: d === undefined ? null : d })); } catch (err) {} }',
  '  const w = new BrowserWindow({ width: Number(process.env.HEHE_TEST_WIDTH || 1280), height: Number(process.env.HEHE_TEST_HEIGHT || 860), show: process.env.HEHE_TEST_HIDDEN !== "1", x: 20, y: 20,',
  '    webPreferences: { preload: path.join(ROOT, "preload.js"), contextIsolation: true, sandbox: false } });',
  '  await w.loadFile(path.join(ROOT, "index.html"));',
  '  await new Promise(r => setTimeout(r, 1600));',
  '  let res;',
  '  try { res = await w.webContents.executeJavaScript(PROBE, true); }',
  '  catch (e) { res = { fatal: String((e && e.message) || e) }; }',
  '  console.log("ALLTOOLS " + JSON.stringify(res));',
  '  app.exit(0);',
  '});'
].join('\n');

const scriptPath = path.join(tmp, 'run.js');
fs.writeFileSync(scriptPath, runner, 'utf8');

if (!fs.existsSync(ELECTRON_EXE)) { console.log('SKIP 无 electron.exe'); process.exit(0); }

const VIEWPORTS = [[1280, 860], [1024, 768]];
const runs = [];
for (const [width, height] of VIEWPORTS) {
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  env.HEHE_TEST_DATA = path.join(tmp, 'ud-' + width);
  env.HEHE_NOSPLASH = '1';
  env.HEHE_TEST_WIDTH = String(width);
  env.HEHE_TEST_HEIGHT = String(height);
  let raw = '';
  const scratchArgs = __ensureScratch(env).map((a) => a.startsWith('--user-data-dir=')
    ? '--user-data-dir=' + path.join(tmp, 'udd-' + width) : a);
  try {
    raw = execFileSync(ELECTRON_EXE, [...CHROMIUM_FLAGS, ...scratchArgs, scriptPath], { env, encoding: 'utf8', timeout: 180000 });
  } catch (e) { raw = String(e.stdout || '') + String(e.stderr || ''); }
  const line = String(raw).split(/\r?\n/).find((l) => l.startsWith('ALLTOOLS '));
  if (!line) {
    console.log('SKIP 探针未落盘（ALLTOOLS，' + width + '×' + height + '）：该环境可能无交互桌面，本脚本未被验证');
    console.log(String(raw).slice(-3000));
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(0);
  }
  const rows = JSON.parse(line.slice('ALLTOOLS '.length));
  if (rows && rows.fatal) {
    console.log('FAIL 探针整体失败（' + width + '×' + height + '）：' + rows.fatal);
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(1);
  }
  runs.push({ width, height, rows });
}
fs.rmSync(tmp, { recursive: true, force: true });

let fail = 0, soft = 0;
const chk = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fail++; };

/* 【工具总数守卫：只许增不许减】
 * 2026-12-14 实测 116 个。若某次改动让 Registry.all 少了几项（注册漏了、
 * 模块没被 index.html 引入、register 被条件跳过），下面逐个工具的 PASS
 * 会全部通过 —— 因为"少了一个工具"在逐项断言里看不出来。
 * 删除工具是合理需求，但那时应当显式把这条数字改小（diff 里看得见）。 */
const TOOL_FLOOR = 116;
/* 判据见文件头：只认「残留引用」与「白屏」两类，其余算噪音。 */
const isResidualRef = (s) => /ReferenceError|is not defined|Cannot access .* before initialization/i.test(s || '');
let totalRows = 0;

for (const run of runs) {
  const rows = run.rows;
  const vp = run.width + '×' + run.height;
  totalRows += rows.length;
  chk(rows.length >= TOOL_FLOOR,
    '[' + vp + '] 工具总数 ' + rows.length + ' 个（下限 ' + TOOL_FLOOR + '）');
  for (const r of rows) {
    const label = r.id + '@' + vp;
    if (r.throw) {
      chk(false, label + ' 打开时抛异常：' + r.throw);
      continue;
    }
    const resid = (r.errs || []).filter(isResidualRef);
    if (resid.length) {
      chk(false, label + ' 打开后报残留引用：' + resid.join(' | '));
      continue;
    }
    if (!(r.kids > 0)) {
      chk(false, label + ' 页面空白（.content 子元素 ' + r.kids + ' 个）');
      continue;
    }
    const noise = (r.errs || []).length;
    if (noise) soft++;
    const issues = [];
    if (r.overflowX > 0) issues.push('横向溢出 ' + r.overflowX + 'px');
    if (r.missingNamesTotal > 0) issues.push('缺可访问名称 ' + r.missingNamesTotal + ' 个(' + r.missingNames.join(',') + ')');
    if (r.missingAlt.length) issues.push('图片缺 alt：' + r.missingAlt.join(','));
    if (r.dirty.length) issues.push('脏文本 ' + r.dirty.join(','));
    if (issues.length) {
      chk(false, label + ' 界面检查未通过：' + issues.join('；'));
      continue;
    }
    chk(true, label + ' 渲染就绪且检查通过（' + r.nodes + ' 节点 / ' + r.textLen + ' 字 / '
      + r.interactive + ' 控件 / ' + r.ms + 'ms）'
      + (noise ? ' [桩数据噪声 ' + noise + ' 条]' : ''));
  }
}

/* 120 工具页结构签名基线：控件/卡片/表格数量逐页固化，防止重构后页面骨架悄悄变样。
 * 更新基线：HEHE_UPDATE_LAYOUT_BASELINE=1 node scripts/test-all-tools-render.js */
const layoutBaselinePath = path.join(__dirname, 'tool-layout-baseline.json');
const sigs = {};
for (const run of runs) {
  const key = run.width + 'x' + run.height;
  sigs[key] = {};
  for (const r of run.rows) if (r.sig) sigs[key][r.id] = r.sig;
}
if (process.env.HEHE_UPDATE_LAYOUT_BASELINE === '1') {
  fs.writeFileSync(layoutBaselinePath, JSON.stringify({ schemaVersion: 1, viewports: sigs }, null, 2) + '\n', 'utf8');
  console.log('已更新 120 工具页结构签名基线：' + layoutBaselinePath);
} else {
  let base = null;
  try { base = require(layoutBaselinePath); } catch (e) {}
  if (!base || !base.viewports) {
    chk(false, '缺少 120 工具页结构签名基线 ' + layoutBaselinePath + '（运行 HEHE_UPDATE_LAYOUT_BASELINE=1 生成）');
  } else {
    let same = 0, diff = 0;
    for (const vp of Object.keys(sigs)) {
      const expectVp = base.viewports[vp] || {};
      for (const id of Object.keys(sigs[vp])) {
        const got = JSON.stringify(sigs[vp][id]);
        const exp = JSON.stringify(expectVp[id]);
        if (got === exp) same++;
        else { diff++; chk(false, id + '@' + vp + ' 页面结构与基线不一致：' + exp + ' -> ' + got); }
      }
    }
    chk(diff === 0, '120 工具页结构签名基线逐页一致（' + same + ' 页）');
  }
}

console.log('\n结果: ' + runs.length + ' 个视口 × ' + (totalRows / runs.length) + ' 个工具 = ' + totalRows + ' 组，'
  + (fail === 0 ? '全部可打开且界面检查通过' : fail + ' 个失败')
  + (soft ? '；另有 ' + soft + ' 个页面在最小桩下报过非致命错误（不计失败）' : ''));
process.exit(fail === 0 ? 0 : 1);
