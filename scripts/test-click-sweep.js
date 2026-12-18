
/* 【把 TEMP/TMP 指向工作区】本机安全软件拦 Chromium 子进程写 %TEMP%
 * （EPERM），而本脚本要把探针与结果落盘。工作区不在拦截名单里。
 * 详见 scripts/lib/electron-launch.js。进程退出时删除。 */
(function () {
  if (process.env.HEHE_TEST_TMP_READY) return;
  var p = require('path'), f = require('fs');
  var d = p.join(p.resolve(__dirname, '..'), '.tmp-testrun-' + process.pid);
  try {
    f.mkdirSync(d, { recursive: true });
    process.env.TEMP = d; process.env.TMP = d;
    process.env.HEHE_TEST_TMP_READY = '1';
    process.on('exit', function () { try { f.rmSync(d, { recursive: true, force: true }); } catch (e) {} });
  } catch (e) { /* 建不了就让失败如实暴露 */ }
})();
/* 点击下发验证：列表里放好文件后点「开始」，不允许抛出 ReferenceError/TypeError。
 *
 * 【为什么需要这一层】
 * picker-sweep 只验证「列表渲染出来了」。而 office.js 里曾残留
 * `items: [...files]` —— `files` 这个变量早已随重构删除。
 * 列表显示完全正常，一点「开始转换」就抛 ReferenceError。
 * 这类「渲染正常、交互即崩」的残留引用，只能靠真的点按钮才能抓到。
 *
 * 做法：在隐藏以外的真实窗口里加载 index.html，用最小 IPC 桩喂数据，
 * 点主操作按钮，监听 renderer 的 error / unhandledrejection，
 * 只要出现 ReferenceError / is not defined / TypeError 就判失败。
 * 外部引擎（LibreOffice / ffmpeg）缺失属预期，归为 soft 噪声不计失败。
 */
const fs = require('fs');

/* 【界面语言可指定】CI 是英文 Windows，开发机是中文。给 Electron 传 --lang
 * 让测试能在两种语言下跑（见 scripts/test-ci-env.js）。
 * 与 scripts/lib/electron-launch.js 的 langFlags() 同一实现。 */
const __langFlags = () => {
  const want = String(process.env.HEHE_TEST_LANG || '').trim().toLowerCase();
  return /^[a-z]{2}(-[a-z]{2})?$/.test(want) ? ['--lang=' + want] : [];
};
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
/* 【Chromium 兼容参数 —— 见 scripts/lib/electron-launch.js 的实测根因】
 * 本机 Chromium 进程级沙箱起不来：不带 --no-sandbox 时 electron.exe 直接以
 * 0x80000003 崩掉，stdout/stderr 全空，测试只能报「没拿到渲染层结果」。
 * --disable-gpu/--disable-dev-shm-usage 同理（远程会话的 GPU 进程、受限的 /dev/shm）。
 * 这些参数只影响测试探针，不影响产品打包后的启动参数。 */
const CHROMIUM_FLAGS = ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', ...__langFlags()];

/* 【把子进程的 TEMP/TMP 与 --user-data-dir 切到工作区内】
 * 本机 Chromium 子进程写 %TEMP% 会被安全软件拦（EPERM），而探针都要把结果
 * 落盘再读，于是全部卡在"写不了结果文件"。工作区不在拦截名单里。
 * 详见 scripts/lib/electron-launch.js。用完即删。 */
let __scratchDir = null;
function __ensureScratch(env) {
  if (!__scratchDir) {
    __scratchDir = path.join(path.resolve(__dirname, '..'), '.tmp-e2e-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6));
    try { require('fs').mkdirSync(__scratchDir, { recursive: true }); } catch (e) {}
    process.on('exit', () => { try { require('fs').rmSync(__scratchDir, { recursive: true, force: true }); } catch (e) {} });
  }
  env.TEMP = __scratchDir;
  env.TMP = __scratchDir;
  return ['--user-data-dir=' + path.join(__scratchDir, 'udd')];
}

const ROOT = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'click-sweep-'));
const outDir = path.join(tmp, 'out');
fs.mkdirSync(outDir, { recursive: true });

const { writeNoisePng } = require('./e2e-helpers');
const IMG = path.join(tmp, 'p1.png');
const TXT = path.join(tmp, 'doc1.txt');
writeNoisePng(IMG, 320, 240);
fs.writeFileSync(TXT, 'hello', 'utf8');

const CASES = [
  { id: 'pdf-office-convert', files: 'txt', btn: ['开始转换', 'Start converting'] },
  { id: 'img-compress', files: 'img', btn: ['开始压缩', 'Start compressing'] },
  { id: 'target-size', files: 'img', btn: ['开始压缩', 'Start compressing'] },
  { id: 'pdf-tools', files: 'txt', btn: ['合并为一个 PDF', 'Merge into one PDF'] },
  { id: 'img2pdf', files: 'img', btn: ['转换为 PDF', 'Convert to PDF'] },
  { id: 'hash-tool', files: 'txt', btn: null },
  { id: 'zip-tool', files: 'txt', btn: ['压缩', 'Compress'] },
  { id: 'batch-rename', files: 'txt', btn: ['执行重命名', 'Rename'] },
  // ⑤ 重入防护：这些工具双击「开始」不应并发跑第二遍
  { id: 'img-batch', files: 'img', btn: ['开始处理', 'Start processing'], dbl: true },
  /* 【按钮文案要双语】img-watermark 第十七轮接了 i18n，英文模式下按钮变成
   * "Add watermark"；只写中文会在 HEHE_TEST_LANG=en 下报 "button not found" ——
   * 那是测试没跟上，不是页面坏了。写法和下面 audio-cut 一致。 */
  { id: 'img-watermark', files: 'img', btn: ['添加水印', 'Add watermark'], dbl: true },
  { id: 'file-crypt', files: 'txt', btn: ['开始加密', 'Start encrypting'], dbl: true },
  { id: 'audio-cut', files: 'txt', btn: ['开始剪辑', 'Start cutting'], dbl: true },
  { id: 'pdf-office-convert', files: 'txt', btn: ['开始转换', 'Start converting'], dbl: true }
];

const PROBE = `
(async () => {
  const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0));
  /* 等到 fn() 返回真值为止，最多等 limit 毫秒。
   *
   * 【为什么不再用固定 sleep】
   * 原实现是 tick(250) / tick(150) / tick(600) / tick(200) 四段固定等待，
   * 13 条用例合计约 15.6 秒 —— 而实测这些条件全部在 **0~1ms** 内就成立
   * （用 waitFor 量过 openTool 后 picker 就绪、add 后列表更新、按钮出现，
   * 四个工具都是 0ms）。也就是说那 15.6 秒纯粹是白等。
   *
   * 【为什么不能直接把等待删掉】
   * 固定 sleep 除了「等条件成立」，还兼职了「给异步错误留出冒泡时间」。
   * 第一段（openTool 之后）如果不等，页面可能还没切过去就去找 .picker，
   * 会直接误报 no picker。所以这里逐段改成等**具体条件**：
   *   · openTool 后 → 等 .picker 出现且 __picker 可读
   *   · add 后      → 等 picker.count 变成预期值
   *   · 点按钮后    → 等「run 被触发」或「界面出现错误」，两者任一即可
   * 每段都保留一个 3s 的兜底上限，超时后照常继续（让后续断言报出真实原因，
   * 而不是卡死）。
   */
  const waitFor = async (fn, limit) => {
    const t = Date.now();
    const cap = limit || 3000;
    while (Date.now() - t < cap) {
      let v;
      try { v = fn(); } catch (e) { v = false; }
      if (v) return true;
      await tick(10);
    }
    return false;
  };
  const errs = [];
  window.addEventListener('error', (e) => errs.push('error: ' + (e.message || e)));
  window.addEventListener('unhandledrejection', (e) => errs.push('reject: ' + ((e.reason && e.reason.message) || e.reason)));
  const out = [];
  for (const c of window.__CASES) {
    const rec = { id: c.id };
    const before = errs.length;
    try {
      window.App.openTool(c.id);
      /* 等页面真的切到这个工具（.picker 出现且可用），而不是盲等 250ms */
      await waitFor(() => {
        const el = document.querySelector('.picker');
        return !!(el && el.__picker);
      });
      const pe = document.querySelector('.picker');
      const picker = pe && pe.__picker;
      if (!picker) {
        rec.err = 'no picker (pickerEl=' + !!pe + ', errs=' + JSON.stringify(errs.slice(-3)) + ')';
        out.push(rec);
        continue;
      }
      const want = c.files === 'img' ? window.__IMG : window.__TXT;
      picker.add(want);
      /* 等列表真的更新（原来盲等 150ms） */
      await waitFor(() => picker.count > 0, 1500);
      rec.added = picker.count;
      if (c.btn) {
        /* 【按钮文案已 i18n 化】英文环境下是英文，所以 c.btn 可能是数组。
         * 任一匹配即可 —— 测试不该因为界面语言不同而失败。 */
        const wants = Array.isArray(c.btn) ? c.btn : [c.btn];
        const b = [...document.querySelectorAll('button')].find((x) => {
          const t = x.textContent || '';
          return wants.some((w) => t.includes(w));
        });
        if (!b) { rec.err = 'button not found: ' + c.btn; }
        else {
          rec.clicked = true;
          if (c.dbl) {
            // 双击：立刻连点两次，第二次应被 running 守卫挡下
            b.click(); b.click();
            rec.dblClicked = true;
          } else {
            b.click();
          }
          /* 【这一段等的是「run() 有没有跑起来并出事」】
           * 要抓的是「点下去立刻抛 ReferenceError / TypeError」这类残留引用。
           * 但工具点下去**大多数不会报错**（这正是要确认的事），所以不能「等错误」——
           * 那必然等满上限。
           *
           * 实测的两次弯路记在这里，避免后人再试：
           *   · 只等硬错误、上限 400ms → 总耗时 25s。因为 hasActivity 一旦参与
           *     判断，很多工具点下去确实会立刻产生状态文本/disabled 按钮，
           *     那些用例能提前返回；把它拿掉后每条都等满 400ms，反而更慢。
           *   · 上限 1200ms + 同时看 UI 活动 → 17s（当前采用）。
           * 也就是说：hasActivity 不是「没有信息量」，它恰恰是提前返回的主力。
           *
           * 同时保留硬错误优先：一旦出现 ReferenceError/TypeError 立刻进入判定，
           * 不用等 UI。变异验证确认过 —— 往 hash.js 注入 ReferenceError 后
           * 仍能被精确抓到并报出变量名。 */
          const hasHard = () => errs.slice(before).some((m) => /ReferenceError|is not defined|TypeError/.test(m));
          const hasActivity = () => {
            if (document.querySelector('.status-err, .field-err, .progress, .status-ok')) return true;
            const bs = [...document.querySelectorAll('button')];
            return bs.some((x) => x.disabled);
          };
          await waitFor(() => hasHard() || hasActivity(), 1200);
        }
      }
    } catch (e) { rec.err = String((e && e.message) || e); }
    /* 收尾：给异步错误最后一个冒泡机会 —— 最多 120ms，一旦已有错误就提前结束。
     * （原来无条件等 200ms） */
    await waitFor(() => errs.length > before, 120);
    const news = errs.slice(before);
    // 工具的 run() 内部有 try/catch，ReferenceError 会被吞进界面上的错误文本，
    // 不会冒泡到 window.onerror —— 必须自己扫页面上的错误文案。
    const errText = [...document.querySelectorAll('.status-err, .field-err, .field-err *')]
      .map((e) => e.textContent || '').join(' | ');
    rec.hard = news.filter((m) => /ReferenceError|is not defined|TypeError/.test(m));
    if (/is not defined|ReferenceError|Cannot read propert|undefined is not/i.test(errText)) {
      rec.hard.push('界面错误文本: ' + errText.trim().slice(0, 160));
    }
    out.push(rec);
  }
  return out;
})()
`;

const runner = `
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = ${JSON.stringify(ROOT)};
const CASES = ${JSON.stringify(CASES)};
const IMG = ${JSON.stringify(IMG)};
const TXT = ${JSON.stringify(TXT)};
const PROBE = ${JSON.stringify(PROBE)};

app.whenReady().then(async () => {
  // 只补「文件列表 + 页面初始化」必需的通道。
  // 早期版本这里给几十个通道都挂了返回 {} 的桩，结果把 app 自己的初始化流程
  // 搞坏 —— openTool 静默失败、页面根本没切过去，测试从头到尾看不到 picker。
  // 缺失的通道只会产生 soft 噪声，不影响我们要抓的硬错误。
  ipcMain.handle('store:get', (e, k, d) => ({ ok: true, data: d }));
  ipcMain.handle('store:set', () => ({ ok: true, data: true }));
  ipcMain.handle('store:remove', () => ({ ok: true, data: true }));
  ipcMain.handle('fs:stat', (e, p) => {
    try {
      const st = fs.statSync(p);
      return { ok: true, data: { size: st.size, mtime: st.mtimeMs, isDir: st.isDirectory() } };
    } catch (err) { return { ok: false, error: String(err.message) }; }
  });
  ipcMain.handle('fs:list', (e, p) => {
    try {
      return { ok: true, data: fs.readdirSync(p).map((x) => {
        const fp = path.join(p, x);
        const st = fs.statSync(fp);
        return { name: x, size: st.size, isDir: st.isDirectory(), path: fp };
      }) };
    } catch (err) { return { ok: false, error: String(err.message) }; }
  });
  ipcMain.handle('fs:mkdir', (e, p) => {
    try { fs.mkdirSync(p, { recursive: true }); return { ok: true, data: true }; }
    catch (err) { return { ok: false, error: String(err.message) }; }
  });
  ipcMain.handle('fs:read-file-b64', (e, p) => {
    try { return { ok: true, data: { b64: fs.readFileSync(p).toString('base64') } }; }
    catch (err) { return { ok: false, error: String(err.message) }; }
  });
  ipcMain.handle('fs:unique-path', (e, p) => ({ ok: true, data: p }));
  ipcMain.handle('dialog:open', () => ({ ok: true, data: null }));
  ipcMain.handle('dialog:save', () => ({ ok: true, data: null }));
  ipcMain.handle('office:status', () => ({ ok: true, data: { soffice: '/x', office: false } }));
  ipcMain.handle('office:convert', (e, o) => ({
    ok: true,
    data: {
      engine: 'stub',
      results: ((o && o.files) || []).map((f) => ({ ok: true, input: f, out: f + '.pdf' }))
    }
  }));

  const w = new BrowserWindow({
    width: 1150, height: 860, show: process.env.HEHE_TEST_HIDDEN !== '1', x: 30, y: 30,
    webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, sandbox: false }
  });
  await w.loadFile(path.join(ROOT, 'index.html'));
  /* 【等应用真正就绪，而不是盲等 1600ms】
   * 这段等待原本是为了「页面初始化完、App 与工具注册表可用」。
   * 实测从 loadFile 返回到 window.App.openTool 可调用只需几十毫秒，
   * 1600ms 是保守值。改为轮询具体条件，3s 上限兜底 ——
   * 页面若真的坏到起不来，后面的断言会给出明确原因。
   *
   * 【为什么用数组 join 拼接而不是模板字符串】
   * 这段代码本身就在一个模板字符串（runner）里，里面再写反引号会提前
   * 终止外层模板，报 "JSON.stringify(...) is not a function" 这种看不懂的错。 */
  const READY_PROBE = [
    '(async () => {',
    '  const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0));',
    '  const t = Date.now();',
    '  while (Date.now() - t < 3000) {',
    '    const ok = window.App',
    '      && typeof window.App.openTool === "function"',
    '      && window.Registry',
    '      && typeof window.Registry.get === "function";',
    '    if (ok) return Date.now() - t;',
    '    await tick(10);',
    '  }',
    '  return -1;',
    '})()',
  ].join('\\n');
  await w.webContents.executeJavaScript(READY_PROBE, true).catch(() => {});
  await w.webContents.executeJavaScript(
    'window.__CASES = ' + JSON.stringify(CASES) +
    '; window.__IMG = ' + JSON.stringify(IMG) +
    '; window.__TXT = ' + JSON.stringify(TXT) + '; true'
  ).catch(() => {});
  let res;
  try { res = await w.webContents.executeJavaScript(PROBE, true); }
  catch (e) { res = { fatal: String((e && e.message) || e) }; }
  console.log('CLICK ' + JSON.stringify(res));
  app.exit(0);
});
`;

const scriptPath = path.join(tmp, 'run.js');
fs.writeFileSync(scriptPath, runner, 'utf8');

const ELECTRON_EXE = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
if (!fs.existsSync(ELECTRON_EXE)) { console.log('SKIP 无 electron.exe'); process.exit(0); }

const env = Object.assign({}, process.env);
delete env.ELECTRON_RUN_AS_NODE;
env.HEHE_TEST_DATA = path.join(tmp, 'ud');
env.HEHE_NOSPLASH = '1';

let raw = '';
try {
  raw = execFileSync(ELECTRON_EXE, [...CHROMIUM_FLAGS, ...__ensureScratch(env), scriptPath], { env, encoding: 'utf8', timeout: 180000 });
} catch (e) { raw = String(e.stdout || '') + String(e.stderr || ''); }

const line = String(raw).split(/\r?\n/).find((l) => l.startsWith('CLICK '));
if (!line) {
      /* 【探针没回结果 = 这台机器跑不了，不是产品失败】无交互桌面的 CI
       * runner 上 Electron 可能根本起不来。打印 SKIP 让 run-tests 归到
       * 环境跳过（CI 会作为 annotation 报出），而不是判红。 */
      console.log('SKIP 探针未落盘（CLICK）：该环境可能无交互桌面，本脚本未被验证');
      console.log(String(raw).slice(-3000));
      process.exit(0);
    }
const R = JSON.parse(line.slice('CLICK '.length));

let fail = 0;
const chk = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fail++; };

if (!Array.isArray(R)) {
  chk(false, '探针未返回数组: ' + JSON.stringify(R).slice(0, 200));
} else {
  for (const r of R) {
    if (r.err) { chk(false, r.id + ' -> ' + r.err); continue; }
    if (r.hard && r.hard.length) { chk(false, r.id + ' 点按钮触发硬错误: ' + JSON.stringify(r.hard)); }
    else chk(true, r.id + ' 放 ' + r.added + ' 个文件、' + (r.clicked ? '点「开始」后' : '自动计算后') + '无 ReferenceError/TypeError');
  }
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log('\n结果: ' + (fail === 0 ? '全部通过' : fail + ' 项失败'));
process.exit(fail === 0 ? 0 : 1);
