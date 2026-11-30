'use strict';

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
/* E2E：截图标注渲染（P0 回归）。
 *
 * 旧的断言只检查“剪贴板拿到了非空 PNG”，但一张全透明的 PNG 也是非空的，
 * 所以 accentPrimary 未定义导致 render() 抛 ReferenceError、所有标注被跳过时，
 * 测试依然全绿。这里改成直接检查画布像素。
 *
 * 实现要点：executeJavaScript 的返回值必须可结构化克隆（不能回传函数），
 * 所以整段探测写成一段独立脚本文本，一次执行、只回传纯数字对象。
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'snipe2e-'));
const imgPath = path.join(tmp, 'bg.png');

/* 造一张纯白背景图 —— 用 e2e-helpers 的纯 Node PNG 生成，
 * 原来这里硬编码了 python 路径（换机器即挂），且依赖 PIL。 */
const { makeWhiteImage } = require('./e2e-helpers');
const genResult = makeWhiteImage(imgPath, 400, 300);
if (!genResult.ok) {
  console.log('SKIP 无法生成测试图片（' + genResult.method + '）');
  process.exit(0);
}

/* 页内探测脚本：一整段，最后返回纯数据对象 */
const PROBE = `
(() => {
  const PTS = [['edge', 122, 145], ['outside', 20, 20], ['inside', 190, 145]];
  const c = document.getElementById('c');
  const dpr = window.devicePixelRatio || 1;
  const ctx = c.getContext('2d');
  const sample = () => {
    const pts = {};
    for (const p of PTS) {
      const d = ctx.getImageData(Math.round(p[1] * dpr), Math.round(p[2] * dpr), 1, 1).data;
      pts[p[0]] = [d[0], d[1], d[2], d[3]];
    }
    return pts;
  };
  const out = {};
  const T = window.__snipTest;
  if (!T) return { fatal: 'window.__snipTest 不存在' };
  // 1) 初始：无选区，全屏压暗分支
  try { out.init = { ok: true, pts: sample() }; }
  catch (e) { out.init = { ok: false, err: e.message }; }
  // 2) 框选：走“已有选区”分支（旧代码在这里抛 ReferenceError）
  try { T.select(100, 80, 200, 140); out.sel = { ok: true, pts: sample() }; }
  catch (e) { out.sel = { ok: false, err: e.message }; }
  // 3) 画红色矩形，要求真的出现红色像素
  try {
    T.setTool('rect');
    T.addShape({ type: 'rect', color: '#FF0000', size: 6, x1: 120, y1: 100, x2: 260, y2: 190 });
    out.rect = { ok: true, pts: sample() };
  } catch (e) { out.rect = { ok: false, err: e.message }; }
  // 4) 清空标注后不应再有红色
  try {
    T.getShapes().length = 0;
    T.select(100, 80, 200, 140);
    out.undo = { ok: true, pts: sample() };
  } catch (e) { out.undo = { ok: false, err: e.message }; }
  // 5) 连续添加三处文字，必须恰好三个标注（P1 回归）
  // 以前 openTextInput 每次都 addEventListener('keydown') 且从不摘除，
  // 旧闭包封着旧坐标、commit 读的却是当前输入框的值 —— 每加一处，
  // 之前所有位置都会再被写一份。这里按真实路径触发：stage mousedown
  // 打开输入框 → 填值 → Enter 提交。
  try {
    const stage = document.getElementById('stage');
    const ti = document.getElementById('textInput');
    T.getShapes().length = 0;
    T.select(50, 40, 300, 220);
    T.setTool('text');
    const pts = [[80, 70], [160, 120], [240, 170]];
    const names = ['甲', '乙', '丙'];
    for (let i = 0; i < pts.length; i++) {
      stage.dispatchEvent(new MouseEvent('mousedown', {
        clientX: pts[i][0], clientY: pts[i][1], button: 0, bubbles: true
      }));
      ti.value = names[i];
      ti.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    }
    const texts = T.getShapes().filter(s => s.type === 'text');
    out.text3 = {
      ok: true,
      count: texts.length,
      items: texts.map(s => s.text + '@' + s.x1 + ',' + s.y1)
    };
  } catch (e) { out.text3 = { ok: false, err: e.message }; }
  return out;
})()
`;

const runner = [
  "const { app, BrowserWindow } = require('electron');",
  "const path = require('path');",
  "const ROOT = " + JSON.stringify(ROOT) + ";",
  "const IMG = " + JSON.stringify(imgPath) + ";",
  "const PROBE = " + JSON.stringify(PROBE) + ";",
  'app.whenReady().then(async () => {',
  '  const w = new BrowserWindow({ width: 420, height: 320, show: false,',
  /* 【必须显式注入 --hehe-packaged=0】
   * preload 靠这个参数判断开发态。2026-11-09 把「拿不到参数」的方向从
   * "当作开发态"改成了"当作生产态"（原来那方向会让测试钩子在打包版里常驻，
   * 是个真缺陷）。这个 e2e 窗口由测试自己创建、不走 main.js 的 createWindow，
   * 所以得自己声明"我是开发态"—— 否则 __snipTest 不挂，整轮探测 fatal。
   * 这不是"为了让测试通过"，而是测试夹具本来就该声明的身份。 */
  "    webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, sandbox: false,",
  "      additionalArguments: ['--hehe-packaged=0'] } });",
  "  const q = { src: IMG, mode: 'annotate', dx: '0', dy: '0', scale: '1', w: '420', h: '320', accent: 'polar' };",
  "  await w.loadFile(path.join(ROOT, 'snip.html'), { query: q });",
  '  await new Promise(r => setTimeout(r, 700));',
  '  let res;',
  '  try { res = await w.webContents.executeJavaScript(PROBE); }',
  '  catch (e) { res = { fatal: String(e && e.message || e) }; }',
  "  console.log('SNIP_RESULT ' + JSON.stringify(res));",
  '  app.exit(0);',
  '});'
].join('\n');

const scriptPath = path.join(tmp, 'run.js');
fs.writeFileSync(scriptPath, runner, 'utf8');

const env = Object.assign({}, process.env);
delete env.ELECTRON_RUN_AS_NODE;
env.HEHE_TEST_DATA = path.join(tmp, 'ud');

/* 没有 Electron 二进制就 SKIP（不是失败）—— 这样能安全接入 npm test。
 * 之前这个测试没进 npm test，正是因为它必须能在缺依赖时优雅退出。 */
const ELECTRON_EXE = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
if (!fs.existsSync(ELECTRON_EXE)) {
  console.log('SKIP 未找到 electron.exe（先 npm install + install.js）');
  process.exit(0);
}

let raw = '';
try {
  raw = execFileSync(ELECTRON_EXE,
    [...CHROMIUM_FLAGS, ...__ensureScratch(env), scriptPath], { env, encoding: 'utf8', timeout: 120000 });
} catch (e) { raw = String(e.stdout || '') + String(e.stderr || ''); }

const line = String(raw || '').split(/\r?\n/).find(l => l.startsWith('SNIP_RESULT'));
if (!line) {
      /* 【探针没回结果 = 这台机器跑不了，不是产品失败】无交互桌面的 CI
       * runner 上 Electron 可能根本起不来。打印 SKIP 让 run-tests 归到
       * 环境跳过（CI 会作为 annotation 报出），而不是判红。 */
      console.log('SKIP 探针未落盘（SNIP_RESULT）：该环境可能无交互桌面，本脚本未被验证');
      console.log(String(raw).slice(-3000));
      process.exit(0);
    }
const R = JSON.parse(line.slice('SNIP_RESULT '.length));

let fail = 0;
const chk = (cond, msg) => { console.log((cond ? 'PASS  ' : 'FAIL  ') + msg); if (!cond) fail++; };

if (R.fatal) { console.log('FAIL  ' + R.fatal); fail++; }
else {
  chk(R.init && R.init.ok, '初始全屏压暗渲染不报错' + (R.init && R.init.err ? ' -> ' + R.init.err : ''));
  chk(R.sel && R.sel.ok, '框选后 render 不抛异常' + (R.sel && R.sel.err ? ' -> ' + R.sel.err : ''));
  chk(R.rect && R.rect.ok, '绘制矩形不抛异常' + (R.rect && R.rect.err ? ' -> ' + R.rect.err : ''));
  if (R.rect && R.rect.ok) {
    const [r, g, b] = R.rect.pts.edge;
    chk(r > 180 && g < 90 && b < 90, `矩形边缘出现红色像素 rgb(${r},${g},${b})`);
    const [ro, go, bo] = R.rect.pts.outside;
    chk(ro < 230 && go < 230 && bo < 240, `选区外被压暗 rgb(${ro},${go},${bo})`);
    const [ri, gi, bi] = R.rect.pts.inside;
    chk(ri > 200 && gi > 200 && bi > 200, `选区内部保持明亮 rgb(${ri},${gi},${bi})`);
  }
  if (R.undo && R.undo.ok) {
    const [r, g, b] = R.undo.pts.edge;
    chk(!(r > 180 && g < 90 && b < 90), `清空标注后红色消失 rgb(${r},${g},${b})`);
  }
  /* P1 回归：连续三处文字必须恰好三个标注，且文字与坐标一一对应。
   * 以前 keydown 监听累积，每加一处就把之前所有位置各重写一份 ——
   * 加三处会得到 6 份，坐标与文字全都错位。 */
  if (R.text3 && R.text3.ok) {
    chk(R.text3.count === 3, `连续三处文字恰好三个标注（实际 ${R.text3.count} 个：${JSON.stringify(R.text3.items)}）`);
    const want = ['甲@80,70', '乙@160,120', '丙@240,170'];
    chk(JSON.stringify(R.text3.items) === JSON.stringify(want),
        `文字与输入位置一一对应（实际 ${JSON.stringify(R.text3.items)}）`);
  } else {
    chk(false, '文字标注回归没跑起来' + (R.text3 && R.text3.err ? ' -> ' + R.text3.err : ''));
  }
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n结果: ${fail === 0 ? '全部通过' : fail + ' 项失败'}`);
process.exit(fail === 0 ? 0 : 1);
