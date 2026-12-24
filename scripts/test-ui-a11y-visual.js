'use strict';
/* UI 视觉回归 + 无障碍 + 小白验收（真 Electron 探针）。
 *
 * 覆盖：
 *   V1 多视口（1280x800 / 1024x700 / 800x600）下主壳、全部模块页、收藏页、设置页无横向溢出
 *   V2 可见交互控件都有可访问名称（按钮 / role=button / 链接 / 表单控件）
 *   V3 可见图片都有 alt 属性（空 alt 也允许，表示装饰图）
 *   V4 模块页工具卡都有名称与描述；搜索框可访问
 *   V5 9 套配色 × 明暗两档的 14 组文字/底色对比度达到 WCAG AA 4.5:1
 *   V6 布局几何（侧栏/顶栏/内容区/页面内边距）与 scripts/ui-visual-baseline.json 一致（±2px）
 *   V7 页面不出现 undefined / NaN / [object Object] / 调用失败 等小白看不懂的脏文本
 *
 * 基线由 `node scripts/test-ui-a11y-visual.js --update-baseline` 生成；
 * 只记录与语言/字体无关的几何值，避免中英文环境差异造成假红。
 */
const fs = require('fs');
const path = require('path');
const launch = require('./lib/electron-launch');

const ROOT = path.resolve(__dirname, '..');
const BASELINE = path.join(__dirname, 'ui-visual-baseline.json');
const UPDATE = process.argv.includes('--update-baseline');
const WIDTHS = [[1280, 800], [1024, 700], [800, 600], [640, 500]];
const SCALE = String(process.env.UIA_SCALE || '1').replace(/[^0-9.]/g, '') || '1';
const VIEWS = [
  { key: 'home', expr: "App.showView({ type: 'home' })" },
  { key: 'fav', expr: "App.showView({ type: 'fav' })" },
  { key: 'settings', expr: "App.showView({ type: 'settings' })" },
];

function skip(reason) {
  console.log('SKIP  ' + reason);
  process.exit(0);
}

if (!launch.hasElectron()) skip('无 electron.exe（CI 未安装 electron）');
if (!launch.probe().ok) skip('Electron 无法启动：' + launch.probe().reason);

const tmp = launch.makeScratchDir('uia');
const runnerPath = path.join(tmp, 'runner.js');
const resultFile = path.join(tmp, 'result.json');

const PRELUDE = `(function () {
  const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0));
  const VIEW_KEYS = ${JSON.stringify(VIEWS.map((v) => v.key))};

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  }

  function accName(el) {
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
    if (el.tagName === 'IMG') return (el.getAttribute('alt') || '').trim();
    const txt = (el.textContent || '').trim();
    if (txt) return txt;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) {
      const ph = (el.getAttribute('placeholder') || '').trim();
      if (ph) return 'placeholder:' + ph;
    }
    return '';
  }

  function rectOf(sel) {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width < 1 && r.height < 1) return null;
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
  }

  function gridCols(sel) {
    const el = document.querySelector(sel);
    if (!el || !isVisible(el)) return null;
    const st = getComputedStyle(el);
    if (!st.gridTemplateColumns || st.gridTemplateColumns === 'none') return null;
    return st.gridTemplateColumns.split(/\\s+/).filter(Boolean).length;
  }

  window.__auditView = function (key) {
    const de = document.documentElement;
    const page = document.querySelector('.page');
    const viewText = page ? (page.textContent || '') : '';
    const interactive = [...document.querySelectorAll(
      'button, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="menuitem"], a[href], input:not([type="hidden"]), select, textarea'
    )].filter(isVisible);
    const missingNames = [];
    for (const el of interactive) {
      if (!accName(el)) {
        const cls = typeof el.className === 'string' ? el.className.trim().split(/\\s+/).slice(0, 2).join('.') : '';
        missingNames.push(el.tagName.toLowerCase() + (cls ? '.' + cls : '') + '@' + key + ':' + (el.id || ''));
      }
    }
    const imgs = [...document.querySelectorAll('img')].filter(isVisible);
    const missingAlt = imgs.filter((im) => !im.hasAttribute('alt')).map((im) => (im.getAttribute('src') || '').slice(-40));
    const cards = page ? [...page.querySelectorAll('.tool-card')].filter(isVisible) : [];
    const badCards = cards.filter((c) => {
      const n = c.querySelector('.tc-name');
      const d = c.querySelector('.tc-desc');
      return !n || !(n.textContent || '').trim() || !d || !(d.textContent || '').trim();
    }).length;
    const search = document.querySelector('.search-input');
    const searchName = search ? accName(search) : '';
    const dirty = [];
    for (const pat of [/\\bundefined\\b/, /\\bNaN\\b/, /\\[object Object\\]/, /调用失败/]) {
      if (pat.test(viewText)) dirty.push(pat.source);
    }
    return {
      view: key,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      scrollWidth: de.scrollWidth,
      overflowX: Math.max(0, de.scrollWidth - window.innerWidth),
      textLen: viewText.trim().length,
      interactiveCount: interactive.length,
      missingNames: missingNames.slice(0, 12),
      missingNamesTotal: missingNames.length,
      missingAlt: missingAlt.slice(0, 8),
      cardCount: cards.length,
      badCards: badCards,
      searchPresent: !!search,
      searchName: searchName,
      searchNameOk: !search || /^(aria:|placeholder:)/.test(searchName) ? true : !!searchName,
      dirty: dirty,
      snap: {
        sidebar: rectOf('.sidebar'),
        titlebar: rectOf('.titlebar'),
        content: rectOf('.content'),
        page: rectOf('.page'),
        pagePadL: page ? getComputedStyle(page).paddingLeft : null,
        pagePadR: page ? getComputedStyle(page).paddingRight : null,
        homeCols: gridCols('.home-cats'),
        toolCols: gridCols('.tool-grid'),
      },
    };
  };

  window.__auditViews = async function (keys) {
    const out = [];
    for (const key of keys) {
      const mod = key.indexOf('module:') === 0 ? key.slice(7) : null;
      if (mod) window.App.showView({ type: 'module', moduleId: mod });
      else if (key === 'home') window.App.showView({ type: 'home' });
      else if (key === 'fav') window.App.showView({ type: 'fav' });
      else if (key === 'settings') window.App.showView({ type: 'settings' });
      await tick(320);
      out.push(window.__auditView(key));
    }
    if (window.Registry && window.Registry.MODULES) {
      window.__MODULE_KEYS = window.Registry.MODULES.map((m) => 'module:' + m.id);
    }
    return out;
  };

  window.__contrastAudit = function () {
    function safeColor(expr) {
      const d = document.createElement('div');
      d.style.color = expr;
      d.style.display = 'none';
      document.body.appendChild(d);
      const c = getComputedStyle(d).color;
      d.remove();
      return c;
    }
    function parse(c) {
      let m = /^rgba?\\(([^)]+)\\)$/.exec(c);
      if (m) {
        const p = m[1].split(/[,\\s/]+/).filter(Boolean).map(Number);
        return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
      }
      m = /^color\\(srgb\\s+([^)]+)\\)$/.exec(c);
      if (m) {
        const p = m[1].split(/[\\s/]+/).filter(Boolean).map((x) => x.endsWith('%') ? parseFloat(x) / 100 : parseFloat(x));
        return [p[0] * 255, p[1] * 255, p[2] * 255, p.length > 3 ? p[3] : 1];
      }
      m = /^oklch\\(([^)]+)\\)$/.exec(c);
      if (m) return null;
      return null;
    }
    function lum(rgb) {
      const a = rgb.slice(0, 3).map((v) => {
        const s = v / 255;
        return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
    }
    function ratio(fg, bg) {
      const a = lum(parse(fg));
      const b = lum(parse(bg));
      const hi = Math.max(a, b), lo = Math.min(a, b);
      return (hi + 0.05) / (lo + 0.05);
    }
    const accents = new Set();
    /* R400 样式拆成 @import 分片后顶层表的 cssRules 只有 CSSImportRule，
     * 主题选择器在 rule.styleSheet 里，必须递归展开才能测到全部强调色。 */
    const visitRules = (rules) => {
      if (!rules) return;
      for (const rule of rules) {
        if (rule.styleSheet) {
          try { visitRules(rule.styleSheet.cssRules); } catch (e) {}
        }
        if (!rule.selectorText) continue;
        const mm = /html\\[data-accent=['"]([a-z0-9-]+)['"]\\]/.exec(rule.selectorText);
        if (mm) accents.add(mm[1]);
      }
    };
    for (const sheet of document.styleSheets) {
      try { visitRules(sheet.cssRules); } catch (e) {}
    }
    const list = [''].concat([...accents].sort());
    const pairs = [
      ['--text-1', '--page-bg', 4.5, '正文1/页面底'],
      ['--text-2', '--page-bg', 4.5, '正文2/页面底'],
      ['--text-3', '--page-bg', 4.5, '提示文字/页面底'],
      ['--text-1', '--card-bg', 4.5, '正文1/卡片底'],
      ['--text-2', '--card-bg', 4.5, '正文2/卡片底'],
      ['--text-3', '--card-bg', 4.5, '提示文字/卡片底'],
      ['--primary-text', '--card-bg', 4.5, '主色文字/卡片底'],
      ['--nav-active-text', '--nav-active', 4.5, '激活导航文字/激活底'],
      ['--on-primary', '--primary', 4.5, '主按钮文字/主色底'],
      ['--success-text', '--card-bg', 4.5, '成功文字/卡片底'],
      ['--warning-text', '--card-bg', 4.5, '警告文字/卡片底'],
      ['--danger-text', '--card-bg', 4.5, '危险文字/卡片底'],
      ['--on-solid', '--danger-solid', 4.5, '危险按钮文字/危险底'],
    ];
    const failures = [];
    let checked = 0;
    for (const accent of list) {
      if (accent) document.documentElement.setAttribute('data-accent', accent);
      else document.documentElement.removeAttribute('data-accent');
      for (const theme of ['light', 'dark']) {
        if (theme === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
        else document.documentElement.removeAttribute('data-theme');
        for (const [fgVar, bgVar, need, label] of pairs) {
          const fg = safeColor('var(' + fgVar + ')');
          const bg = safeColor('var(' + bgVar + ')');
          if (!parse(fg) || !parse(bg)) {
            failures.push({ accent: accent || 'default', theme, pair: label, ratio: null, need, raw: fg + ' / ' + bg });
            continue;
          }
          const r = ratio(fg, bg);
          checked++;
          if (r + 1e-6 < need) {
            failures.push({ accent: accent || 'default', theme, pair: label, ratio: Math.round(r * 100) / 100, need });
          }
        }
      }
    }
    document.documentElement.removeAttribute('data-accent');
    document.documentElement.removeAttribute('data-theme');
    return { checked, accents: list.length, failures };
  };

  /* 工具卡搜索：打开模块页后检查搜索框可访问名 */
  window.__moduleKeys = VIEW_KEYS;
})();`;

const runner = `
process.on('unhandledRejection', () => {});
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = ${JSON.stringify(ROOT)};
const OUT = process.env.UIA_OUT;
const WIDTHS = ${JSON.stringify(WIDTHS)};
const PRELUDE = ${JSON.stringify(PRELUDE)};

app.whenReady().then(async () => {
  try {
    const stubs = ['store:get','store:set','store:health','dangerous:list','dangerous:tool-caps',
      'app:get-autostart','app:set-lang','app:set-accent','app:set-theme','update:cleanup',
      'app:get-info','app:crash-info','win:thumbnail','sys:stats','fs:list','fs:read-text','fs:mkdir',
      'app:ui-prefs'];
    for (const ch of stubs) {
      ipcMain.handle(ch, (e, ...a) => {
        if (ch === 'store:get') return { ok: true, data: a[1] };
        if (ch === 'store:set') return { ok: true, data: true };
        if (ch === 'store:health') return { ok: true, data: { ok: true } };
        if (ch === 'dangerous:list' || ch === 'dangerous:tool-caps') return { ok: true, data: {} };
        if (ch === 'app:get-autostart') return { ok: true, data: false };
        if (ch === 'app:set-lang' || ch === 'app:set-accent' || ch === 'app:set-theme') return { ok: true, data: true };
        if (ch === 'app:ui-prefs') return { ok: true, data: { lang: 'zh', accent: 'default', theme: 'light', prefs: {} } };
        if (ch === 'update:cleanup') return { ok: true, data: 0 };
        if (ch === 'fs:mkdir') return { ok: true, data: true };
        if (ch === 'fs:list') return { ok: true, data: [] };
        if (ch === 'fs:read-text') return { ok: true, data: { content: '' } };
        if (ch === 'app:get-info') return { ok: true, data: { appVersion: '0.0.0', electron: '0', chrome: '0', node: '0', v8: '0', username: 'u', hostname: 'h', userData: '/tmp', platform: 'win32', isDev: false } };
        if (ch === 'app:crash-info') return { ok: true, data: { lastSessionCrashed: false, dir: '/tmp', count: 0, totalBytes: 0, latest: null } };
        if (ch === 'sys:stats') return { ok: true, data: { cpu: 10, mem: 30 } };
        if (ch === 'win:thumbnail') return { ok: true, data: null };
        return { ok: true, data: true };
      });
    }
    const w = new BrowserWindow({ width: 1280, height: 800, show: false, useContentSize: true,
      webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, sandbox: false } });
    await w.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1500));
    await w.webContents.executeJavaScript(PRELUDE, true);
    const keys = await w.webContents.executeJavaScript("['home','fav','settings'].concat((window.Registry && window.Registry.MODULES || []).map(function(m){return 'module:'+m.id;}))", true);
    const result = { widths: {}, views: keys, contrast: null };
    for (const [W, H] of WIDTHS) {
      w.setContentSize(W, H);
      await new Promise((r) => setTimeout(r, 180));
      const rows = await w.webContents.executeJavaScript('window.__auditViews(' + JSON.stringify(keys) + ')', true);
      result.widths[W + 'x' + H] = rows;
    }
    result.contrast = await w.webContents.executeJavaScript('window.__contrastAudit()', true);
    result.zoom = {};
    const firstModule = keys.find((k) => k.startsWith('module:')) || 'home';
    for (const z of [1.25, 1.5, 2]) {
      w.webContents.setZoomFactor(z);
      await new Promise((r) => setTimeout(r, 280));
      const zKeys = ['home', 'settings', firstModule];
      const zRows = await w.webContents.executeJavaScript('window.__auditViews(' + JSON.stringify(zKeys) + ')', true);
      result.zoom[String(z)] = { factor: w.webContents.getZoomFactor(), rows: zRows };
    }
    w.webContents.setZoomFactor(1);
    result.motion = null;
    try {
      w.webContents.debugger.attach('1.3');
      await w.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
      });
      const prefers = await w.webContents.executeJavaScript("matchMedia('(prefers-reduced-motion: reduce)').matches", true);
      if (prefers) {
        await w.webContents.executeJavaScript("window.App.showView({ type: 'home' })", true);
        await new Promise((r) => setTimeout(r, 260));
        const probe = await w.webContents.executeJavaScript(
          "(function(){var p=document.querySelector('.page');var g=document.createElement('div');g.className='tab-drag-ghost';document.body.appendChild(g);var o={pageAnimation:p?getComputedStyle(p).animationName:null,ghostTransition:getComputedStyle(g).transitionDuration};g.remove();return o;})()",
          true);
        result.motion = Object.assign({ prefers: true }, probe);
      } else {
        result.motion = { prefers: false };
      }
      w.webContents.debugger.detach();
    } catch (e) {
      try { w.webContents.debugger.detach(); } catch (e2) {}
      result.motion = { error: String(e && e.message || e) };
    }
    result.dark = null;
    try {
      await w.webContents.executeJavaScript("document.documentElement.setAttribute('data-theme', 'dark')", true);
      const darkKeys = ['home', 'settings', firstModule];
      result.dark = await w.webContents.executeJavaScript('window.__auditViews(' + JSON.stringify(darkKeys) + ')', true);
      await w.webContents.executeJavaScript("document.documentElement.removeAttribute('data-theme')", true);
    } catch (e) { result.dark = null; }
    fs.writeFileSync(OUT, JSON.stringify(result), 'utf8');
    console.log('UIA_RESULT_WRITTEN');
  } catch (e) {
    console.log('FATAL ' + (e && e.stack || e));
    try { fs.writeFileSync(OUT, JSON.stringify({ fatal: String(e && e.stack || e) }), 'utf8'); } catch (e2) {}
  }
  setTimeout(() => app.exit(0), 150);
});
`;

fs.writeFileSync(runnerPath, runner, 'utf8');
const env = { UIA_OUT: resultFile };
try {
  launch.runElectronSync(runnerPath, { env, scratchDir: tmp, timeout: 240000, extraFlags: ['--force-device-scale-factor=' + SCALE] });
} catch (e) {
  console.log('没跑完 Electron 探针：' + (e && e.message ? e.message : e));
}

let result;
try { result = require(resultFile); } catch (e) { result = null; }
if (!result || result.fatal) {
  console.log('没拿到 UI 审计结果' + (result && result.fatal ? '：' + result.fatal : ''));
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  process.exit(1);
}
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}

let pass = 0, fail = 0;
function chk(name, ok, detail) {
  if (ok) { pass++; console.log('PASS  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (detail ? '  -> ' + detail : '')); }
}

const allRows = [];
for (const key of Object.keys(result.widths)) {
  for (const row of result.widths[key]) allRows.push(Object.assign({ size: key }, row));
}

/* V1 横向溢出 */
const overflows = allRows.filter((r) => r.overflowX > 1);
chk('V1 多视口 × 全部视图无横向溢出（' + allRows.length + ' 组）', overflows.length === 0,
  overflows.slice(0, 5).map((r) => r.view + '@' + r.size + ' +' + r.overflowX + 'px').join('；'));

/* V2 交互控件可访问名称 */
const missing = allRows.filter((r) => r.missingNamesTotal > 0);
const sampleMissing = [];
for (const r of missing) for (const x of r.missingNames) if (sampleMissing.length < 10) sampleMissing.push(x + '@' + r.size);
chk('V2 可见交互控件都有可访问名称', missing.length === 0,
  missing.reduce((n, r) => n + r.missingNamesTotal, 0) + ' 个缺失：' + sampleMissing.join('，'));

/* V3 图片 alt */
const noAlt = allRows.filter((r) => r.missingAlt.length > 0);
chk('V3 可见图片都有 alt 属性', noAlt.length === 0,
  noAlt.slice(0, 3).map((r) => r.view + ':' + r.missingAlt.join(',')).join('；'));

/* V4 模块页工具卡与搜索 */
const moduleRows = allRows.filter((r) => r.view.startsWith('module:'));
const badModule = moduleRows.filter((r) => r.cardCount === 0 || r.badCards > 0 || !r.searchPresent || !r.searchNameOk);
chk('V4 模块页工具卡有名称+描述且搜索框可访问', badModule.length === 0,
  badModule.slice(0, 5).map((r) => r.view + ' cards=' + r.cardCount + ' bad=' + r.badCards + ' search=' + r.searchName).join('；'));

/* V5 对比度 */
const c = result.contrast || { checked: 0, failures: [{ pair: '无结果' }] };
chk('V5 9 套配色 × 明暗两档文字对比度达到 AA 4.5:1（' + c.checked + ' 组）', c.failures.length === 0,
  c.failures.slice(0, 8).map((f) => f.accent + '/' + f.theme + ' ' + f.pair + (f.ratio == null ? ' 无法解析' : ' ' + f.ratio)).join('；'));

/* V6 布局几何基线 */
const snap = {};
for (const row of allRows) snap[row.view + '@' + row.size] = row.snap;
for (const row of allRows) delete row.snap;
let baseline = null;
try { if (fs.existsSync(BASELINE)) baseline = require(BASELINE); } catch (e) { baseline = null; }
if (UPDATE) {
  fs.writeFileSync(BASELINE, JSON.stringify({ schemaVersion: 1, widths: WIDTHS, views: result.views, snap }, null, 2) + '\n', 'utf8');
  console.log('已写入视觉几何基线 scripts/ui-visual-baseline.json（' + Object.keys(snap).length + ' 组）');
  chk('V6 视觉几何基线已更新', true);
} else if (!baseline || !baseline.snap) {
  chk('V6 视觉几何与基线一致', false, '缺少 scripts/ui-visual-baseline.json（先运行 --update-baseline）');
} else {
  const diffs = [];
  for (const key of Object.keys(baseline.snap)) {
    const a = baseline.snap[key], b = snap[key];
    if (!b) { diffs.push(key + ' 缺失'); continue; }
    for (const field of ['sidebar', 'titlebar', 'content', 'page']) {
      const ra = a[field], rb = b[field];
      if (!ra && !rb) continue;
      if (!ra || !rb) { diffs.push(key + '.' + field + ' 从 ' + (ra ? '存在' : '空') + ' 变 ' + (rb ? '存在' : '空')); continue; }
      const heightChanged = field === 'page' ? false : Math.abs(ra.h - rb.h) > 2;
      if (Math.abs(ra.w - rb.w) > 2 || Math.abs(ra.x - rb.x) > 2 || heightChanged) {
        diffs.push(key + '.' + field + ' ' + ra.w + 'x' + ra.h + '@' + ra.x + ' -> ' + rb.w + 'x' + rb.h + '@' + rb.x);
      }
    }
    for (const field of ['pagePadL', 'pagePadR']) {
      if (a[field] !== b[field]) diffs.push(key + '.' + field + ' ' + a[field] + ' -> ' + b[field]);
    }
    for (const field of ['homeCols', 'toolCols']) {
      if (a[field] !== b[field]) diffs.push(key + '.' + field + ' ' + a[field] + ' -> ' + b[field]);
    }
  }
  chk('V6 视觉几何与基线一致（' + Object.keys(baseline.snap).length + ' 组，±2px）', diffs.length === 0, diffs.slice(0, 8).join('；'));
}

/* V8 首页分类网格响应式断点（行为化：窄屏降两列） */
const homeCols = {};
for (const row of allRows) if (row.view === 'home') homeCols[row.size] = snap[row.view + '@' + row.size].homeCols;
const narrowOk = homeCols['640x500'] >= 1 && homeCols['640x500'] <= 2 && homeCols['800x600'] === 2;
const wideOk = homeCols['1024x700'] === 3 && homeCols['1280x800'] === 3;
chk('V8 首页分类网格窄屏降列（800=2、640≤2、1024/1280=3）且不溢出', narrowOk && wideOk,
  JSON.stringify(homeCols));

/* V7 小白脏文本 */
const dirtyRows = allRows.filter((r) => r.dirty.length > 0 || r.textLen === 0);
chk('V7 所有视图有内容且无 undefined/NaN/[object Object]/调用失败 脏文本', dirtyRows.length === 0,
  dirtyRows.slice(0, 5).map((r) => r.view + '(' + (r.textLen ? r.dirty.join(',') : '空白') + ')').join('；'));

/* V9 缩放 125%/150%/200%（100% 已由 V1-V8 覆盖） */
const zoomRows = [];
for (const z of Object.keys(result.zoom || {})) {
  for (const row of (result.zoom[z].rows || [])) zoomRows.push(Object.assign({ zoom: z }, row));
}
const badZoom = zoomRows.filter((r) => r.overflowX > 2 || r.missingNamesTotal > 0 || r.textLen === 0);
chk('V9 125%/150%/200% 缩放：首页/设置/首个模块页无横向溢出且控件名称完整（' + zoomRows.length + ' 组）',
  zoomRows.length === 9 && badZoom.length === 0,
  badZoom.slice(0, 6).map((r) => r.view + '@' + r.zoom + 'x over=' + r.overflowX + ' names=' + r.missingNamesTotal).join('；'));

/* V10 减少动画模式 */
const mo = result.motion || {};
const moOk = mo.prefers === true && mo.pageAnimation === 'none' && String(mo.ghostTransition).split(',').every((x) => parseFloat(x) <= 0.02);
chk('V10 prefers-reduced-motion：页面入场动画与拖拽预览过渡都被关闭',
  moOk, JSON.stringify(mo));
const darkRows = Array.isArray(result.dark) ? result.dark : [];
const badDark = darkRows.filter((r) => r.overflowX > 2 || r.textLen === 0 || r.missingNamesTotal > 0);
chk('V11 深色主题：首页/设置/首个模块页无横向溢出且内容与可访问名完整（' + darkRows.length + ' 组）',
  darkRows.length === 3 && badDark.length === 0,
  badDark.slice(0, 6).map((r) => r.view + ' over=' + r.overflowX + ' names=' + r.missingNamesTotal + ' text=' + r.textLen).join('；'));

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail === 0 ? 0 : 1);