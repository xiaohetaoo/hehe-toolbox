'use strict';
/* 微软商店截图生成器（10 张，1920×1200）。
 *
 * ============ 为什么要以 main.js 为入口 ============
 * 第一版是「裸开一个 BrowserWindow 加载 index.html」—— 完全失败：
 * 渲染层的每个 IPC 调用（store:get / app:set-lang / dangerous:list …）
 * 都返回「No handler registered」，应用初始化卡住，页面出不来。
 *
 * 因为那些 handler 是 main.js 注册的。**必须让完整应用跑起来**，
 * 再拿它的主窗口截图。这与 scripts/test-app-smoke.js 的做法一致。
 *
 * ============ 为什么每张图一个全新进程 ============
 * 同一个窗口连续切十几次实测有三类问题：
 *   ① capturePage 偶尔抛 UnknownVizError（合成器没释放）；
 *   ② 切换时 IPC 异步回填会重绘，拍到中间态；
 *   ③ 有些页会停在上一页（showView 生效但重绘没落地）。
 * 10 张图不是高频操作，用「每张约 4 秒 × 10」换确定性是划算的。
 *
 * ============ 用法 ============
 *   node scripts/capture-store-screenshots.js
 * 产物：store-assets/screenshots/*.png
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'store-assets', 'screenshots');
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');

/* ============ 尺寸：必须用 1280×800，不能用 1920×1080 ============
 * 【为什么】用户的实际窗口是 1927×1269 **物理像素**，屏幕 DPI 150%，
 * 换算成逻辑尺寸约 1285×846。
 *
 * 第一版写死 1920×1080（逻辑），等于把界面拉宽到用户从没见过的布局 ——
 * 卡片被摊平、留白过多、比例失衡。用户一眼看出"比例不对"。
 *
 * 商店要求的是**像素尺寸** ≥1366×768。在 150% 缩放下，
 * 1280×800 的逻辑尺寸会因为 DPI 放大而截出 1920×1200 物理像素，
 * 既满足商店要求，又保持用户熟悉的比例。
 *
 * 所以：逻辑尺寸用 1280×800，靠 --force-device-scale-factor 控制输出。
 */
const SHOT_W = 1280;
const SHOT_H = 800;

/* 【输出必须是 1920×1200 物理像素】
 * 商店要求 ≥1366×768。用 1.5 倍缩放让 1280×800 变成 1920×1200，
 * 同时保持界面的真实比例。 */
const SHOT_SCALE = 1.5;

const CHROMIUM_FLAGS = [
  '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
  '--lang=zh-CN',                                  /* 截图统一中文界面 */
  /* 【关键：用 1.5 倍缩放而不是 force 1.0】
   * 用户的屏幕就是 150% 缩放，应用在这个缩放下显示正常。
   * 强制 1.0 会让 1280×800 只截出 1280×800 像素 —— 尺寸不达商店要求。
   * 用 1.5 倍：逻辑 1280×800 → 物理 1920×1200，比例不变、尺寸达标。 */
  '--force-device-scale-factor=' + SHOT_SCALE,
];

/** 从 registry.js 读模块清单（不写死，避免与实际页面脱节） */
function readModules() {
  const src = fs.readFileSync(path.join(ROOT, 'js', 'registry.js'), 'utf8');
  const out = [];
  for (const m of src.matchAll(/\{\s*id:\s*'(\w+)',\s*name:\s*'([^']+)'/g)) {
    out.push({ id: m[1], name: m[2] });
  }
  return out;
}

/** 10 张的清单：首页 + 9 个有代表性的模块页 */
function buildShotList() {
  const mods = readModules();
  /* 【商店只有 10 个截图位】后台上传页提示"最多 30"，实测加到第 10 张那个「+」
   * 位就消失了，多出来的根本传不上去（test-store-config 的 SP7 锁的就是这条）。
   * 所以只出 1 张首页 + 9 个模块页。刻意不出的三张：
   *   · 收藏页 —— 用户没收藏时只有一行空态文字，没有说服力；
   *   · 设置页 —— 表单信息密度低，不如工具网格直观；
   *   · 快捷启动 —— 只有 2 张卡；生活辅助偏个人向，代表性弱于前面九项。 */
  const KEEP = ['system', 'file', 'text', 'net', 'dev', 'media', 'office', 'security', 'life'];
  const shots = [
    { file: '01-home.png', label: '首页', view: { type: 'home' }, crumb: '首页' },
  ];
  /* 序号从 04 起（02/03 空着，留给将来真要补的收藏/设置） */
  KEEP.forEach((id, i) => {
    const m = mods.find((x) => x.id === id);
    if (!m) return;
    shots.push({
      file: String(i + 4).padStart(2, '0') + '-module-' + m.id + '.png',
      label: '模块：' + m.name,
      /* 【字段名是 moduleId】app.js 的 showView 读 v.moduleId（L802）。
       * 写成 module 时它找不到模块、静默停在原页 —— 实测导致 9 张图相同。 */
      view: { type: 'module', moduleId: m.id },
      crumb: m.name,
    });
  });
  return shots;
}

/** 生成 runner 脚本：以 main.js 为入口，就绪后切页并截图 */
function runnerScript(shot) {
  const L = [];
  const push = (...xs) => L.push(...xs);

  push("'use strict';");
  push('/* 以真实应用为入口，就绪后截图。写法与 scripts/test-app-smoke.js 一致。 */');
  push("const path = require('path');");
  push("const fs = require('fs');");
  push("const { app, BrowserWindow } = require('electron');");
  push('');
  push('const ROOT = ' + JSON.stringify(ROOT) + ';');
  push('const OUT = ' + JSON.stringify(OUT_DIR) + ';');
  push('const SHOT = ' + JSON.stringify(shot) + ';');
  push('const W = ' + SHOT_W + ', H = ' + SHOT_H + ';');
  push('');
  push('const sleep = (ms) => new Promise((r) => setTimeout(r, ms));');
  push('');
  push('const writeResult = (obj) => { try { fs.writeFileSync(path.join(OUT, SHOT.file + ".json"), JSON.stringify(obj)); } catch (e) {} };');
  push('');
  push('/* 先把应用跑起来（注册全部 IPC handler） */');
  push("require(path.join(ROOT, 'main.js'));");
  push('');
  push('app.whenReady().then(async () => {');
  push('  try {');
  push('    /* 等主窗口建好并完成首轮渲染（冒烟测试用 2500ms，这里同理） */');
  push('    await sleep(2600);');
  push('    const wins = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed());');
  push('    /* 主窗口是尺寸最大的那个（闪屏/辅助窗都更小） */');
  push('    const main = wins.sort((a, b) => b.getSize()[0] - a.getSize()[0])[0];');
  push('    if (!main) throw new Error("找不到主窗口（windows=" + wins.length + "）");');
  push('    main.setContentSize(W, H);');
  push('    await sleep(500);');
  push('    /* 轮询 window.App 就绪 */');
  push('    const dl = Date.now() + 15000;');
  push('    let ready = false;');
  push('    while (Date.now() < dl) {');
  push('      ready = await main.webContents.executeJavaScript("!!(window.App && window.App.showView)").catch(() => false);');
  push('      if (ready) break;');
  push('      await sleep(200);');
  push('    }');
  push('    if (!ready) throw new Error("window.App 未就绪");');
  push('    /* 切到目标视图 */');
  push('    const nav = await main.webContents.executeJavaScript(');
  push('      \'(() => { try { window.App.showView(\' + JSON.stringify(SHOT.view) + \'); return "ok"; } catch (e) { return "err:" + e.message; } })()\'');
  push('    );');
  push('    if (nav !== "ok") throw new Error(nav);');
  push('    /* 等页面稳定 */');
  push('    const want = SHOT.crumb || "";');
  push('    const deadline = Date.now() + 6000;');
  push('    let stable = false;');
  push('    while (Date.now() < deadline) {');
  push('      const st = await main.webContents.executeJavaScript(');
  push('        \'(() => {\'');
  push('        + \' const b = document.querySelector(".breadcrumb");\'');
  push('        + \' const nodes = b ? b.querySelectorAll(".bc-node") : [];\'');
  push('        + \' const crumb = nodes.length ? (nodes[nodes.length-1].innerText || "").trim() : "";\'');
  push('        + \' const el = document.querySelector(".content") || document.querySelector("main");\'');
  push('        + \' const txt = el ? (el.innerText || "").trim() : "";\'');
  push('        + \' const op = el ? parseFloat(getComputedStyle(el).opacity || "1") : 0;\'');
  push('        + \' return { crumb: crumb, len: txt.length, op: op };\'');
  push('        + \'})()\'');
  push('      );');
  push('      const crumbOk = !want || String(st.crumb || "").includes(want);');
  push('      if (crumbOk && st.len > 20 && st.op > 0.9) { stable = true; break; }');
  push('      await sleep(120);');
  push('    }');
  push('    await sleep(500);');
  push('    const img = await main.webContents.capturePage();');
  push('    const png = img.toPNG();');
  push('    fs.writeFileSync(path.join(OUT, SHOT.file), png);');
  push('    const sz = img.getSize();');
  push('    writeResult({ file: SHOT.file, ok: true, w: sz.width, h: sz.height, bytes: png.length, stable: stable });');
  push('  } catch (e) {');
  push('    writeResult({ file: SHOT.file, ok: false, err: String((e && e.message) || e) });');
  push('  } finally {');
  push('    setTimeout(() => app.exit(0), 400);');
  push('  }');
  push('});');

  return L.join('\n');
}

/** 跑一张图 */
function captureOne(shot, scratchRoot) {
  /* 【runner 必须放在项目根目录，不能放临时子目录】
   * main.js 用 `win.loadFile('index.html')` —— 这个相对路径按
   * **Electron 进程的实际启动目录**解析，而 execFileSync 的 cwd 选项
   * 对它无效（实测：cwd 设成 ROOT 了，URL 仍然是
   *   file:///D:/zcode/hehe/.tmp-xxx/index.html → ERR_FILE_NOT_FOUND）。
   *
   * 所以把 runner 直接写到项目根下，用 .tmp- 前缀（已在 .gitignore 里），
   * 跑完立即删。代价是根目录短暂多一个文件，换来的是能正常加载页面。 */
  const runnerPath = path.join(ROOT, '.tmp-shot-runner-' + process.pid + '.js');
  fs.writeFileSync(runnerPath, runnerScript(shot), 'utf8');

  const scratch = path.join(scratchRoot, shot.file.replace(/\.png$/, ''));
  fs.mkdirSync(scratch, { recursive: true });

  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  env.TEMP = scratch;
  env.TMP = scratch;
  env.HEHE_NOSPLASH = '1';
  env.HEHE_TEST_DATA = path.join(scratch, 'ud');

  try {
    execFileSync(ELECTRON, [...CHROMIUM_FLAGS, runnerPath], {
      encoding: 'utf8', timeout: 90000, env, stdio: 'pipe',
      cwd: ROOT,
    });
  } catch (e) {
    /* 超时或非零退出都继续看结果文件 */
  } finally {
    try { fs.unlinkSync(runnerPath); } catch (e) {}
  }

  const metaPath = path.join(OUT_DIR, shot.file + '.json');
  let res = null;
  try { res = JSON.parse(fs.readFileSync(metaPath, 'utf8')); } catch (e) { res = null; }
  try { fs.unlinkSync(metaPath); } catch (e) {}
  fs.rmSync(scratch, { recursive: true, force: true });
  return res || { file: shot.file, ok: false, err: '未产出结果（应用可能未启动）' };
}

function main() {
  if (!fs.existsSync(ELECTRON)) {
    console.log('SKIP 没有 electron.exe（先 npm install）');
    return 0;
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  /* 清掉旧图，避免上轮残留干扰判断 */
  for (const f of fs.readdirSync(OUT_DIR)) {
    if (f.endsWith('.png')) { try { fs.unlinkSync(path.join(OUT_DIR, f)); } catch (e) {} }
  }

  const shots = buildShotList();
  console.log('准备截 ' + shots.length + ' 张（' + SHOT_W + '×' + SHOT_H + '）：');
  shots.forEach((s) => console.log('  ' + s.file + '  ← ' + s.label));
  console.log('');

  const scratchRoot = path.join(ROOT, '.tmp-shots-' + Date.now().toString(36));
  fs.mkdirSync(scratchRoot, { recursive: true });

  const results = [];
  try {
    for (const shot of shots) {
      process.stdout.write('  ' + shot.file + ' … ');
      const r = captureOne(shot, scratchRoot);
      results.push(r);
      if (r.ok && r.w >= 1366 && r.h >= 768) {
        console.log('✓ ' + r.w + '×' + r.h + '  ' + Math.round(r.bytes / 1024) + ' KB' + (r.stable ? '' : '  ⚠ 未确认稳定'));
      } else if (r.ok) {
        console.log('✗ 尺寸不足 ' + r.w + '×' + r.h);
      } else {
        console.log('✗ ' + String(r.err).slice(0, 100));
      }
    }
  } finally {
    fs.rmSync(scratchRoot, { recursive: true, force: true });
  }

  const okCount = results.filter((r) => r.ok && r.w >= 1366 && r.h >= 768).length;
  console.log('');
  console.log('成功 ' + okCount + ' / ' + results.length + '，输出：store-assets/screenshots/');
  return okCount === results.length ? 0 : 1;
}

if (require.main === module) {
  process.exitCode = main();
}

module.exports = { buildShotList, readModules, SHOT_W, SHOT_H, OUT_DIR };
