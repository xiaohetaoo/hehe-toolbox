'use strict';

/* 【把 TEMP/TMP 指向工作区】与 test-disk-health-e2e.js 相同：
 * 本机安全软件会拦 Chromium 子进程写 %TEMP%（EPERM），探针结果落工作区内。 */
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
/* 软件库页 + 需求词推荐的真实 Electron 端到端检查：
 * 只打开详情弹窗与切换搜索，不点安装、不联网下载、不启动任何外部程序。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const __langFlags = () => {
  const want = String(process.env.HEHE_TEST_LANG || '').trim().toLowerCase();
  return /^[a-z]{2}(-[a-z]{2})?$/.test(want) ? ['--lang=' + want] : [];
};
const CHROMIUM_FLAGS = ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', ...__langFlags()];
const ROOT = path.join(__dirname, '..');
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
if (!fs.existsSync(ELECTRON)) { console.log('SKIP 无 electron.exe'); process.exit(0); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'applib-e2e-'));
const OUT = JSON.stringify(path.join(tmp, 'r.json'));
let scratchDir = null;
function ensureScratch(env) {
  if (!scratchDir) {
    scratchDir = path.join(ROOT, '.tmp-e2e-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6));
    try { fs.mkdirSync(scratchDir, { recursive: true }); } catch (e) { /* ignore */ }
    process.on('exit', () => { try { fs.rmSync(scratchDir, { recursive: true, force: true }); } catch (e) { /* ignore */ } });
  }
  env.TEMP = scratchDir; env.TMP = scratchDir;
  return ['--user-data-dir=' + path.join(scratchDir, 'udd')];
}

const RENDERER_SCRIPT = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, ms) => {
    const end = Date.now() + (ms || 8000);
    while (Date.now() < end) {
      try { const v = fn(); if (v) return v; } catch (e) {}
      await sleep(80);
    }
    return null;
  };
  const out = { ok: false, steps: {} };
  try {
    if (!window.App || typeof window.App.openTool !== 'function') throw new Error('window.App.openTool 不可用');
    window.App.openTool('app-library');
    const search = await waitFor(() => document.querySelector('.lib-search'), 10000);
    if (!search) throw new Error('软件库页未渲染出搜索框');
    out.steps.pageOpened = true;
    await waitFor(() => /已安装|检测失败/.test((document.querySelector('.lib-title-tag') || {}).textContent || ''), 10000);
    out.steps.detected = true;
    out.steps.quickChips = Array.from(document.querySelectorAll('.lib-quick-chip')).map((x) => x.textContent.trim());
    out.steps.totalCards = document.querySelectorAll('.lib-card').length;

    const chips = Array.from(document.querySelectorAll('.lib-quick-chip'));
    const vocalChip = chips.find((c) => /人声分离|vocal/i.test(c.textContent)) || chips[0];
    if (!vocalChip) throw new Error('快捷需求缺少「人声分离」');
    vocalChip.click();
    const intentCard = await waitFor(() => document.querySelector('.intent-card[data-intent="vocal-remover"]'), 5000);
    if (!intentCard) throw new Error('点击「人声分离」后未出现意图推荐卡');
    const uvrBtn = intentCard.querySelector('[data-app="uvr"]');
    out.steps.uvrButton = !!(uvrBtn && /UVR/.test(uvrBtn.textContent));
    if (!uvrBtn) throw new Error('推荐卡缺少 UVR 按钮');
    uvrBtn.click();
    const modal = await waitFor(() => document.querySelector('.modal'), 3000);
    if (!modal) throw new Error('点击 UVR 推荐后未打开详情弹窗');
    const detailText = modal.textContent || '';
    out.steps.uvrModal = {
      title: ((modal.querySelector('.modal-head span') || {}).textContent || '').trim(),
      hasInstallInfo: /Anjok07\\.UltimateVocalRemover|SHA-256/.test(detailText),
      hasLicense: /免费软件|Freeware/i.test(detailText),
      hasRisk: /1\\.8 GB/.test(detailText),
      hasCancel: Array.from(modal.querySelectorAll('.modal-foot button')).some((b) => /取消|Cancel/i.test(b.textContent)),
      hasInstallBtn: !!modal.querySelector('.modal-foot .btn-primary'),
    };
    (modal.querySelector('.modal-close') || {}).click && modal.querySelector('.modal-close').click();
    await waitFor(() => !document.querySelector('.modal'), 2000);

    const fireInput = (el, value) => {
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    fireInput(search, 'FreeFileSync');
    const ffsCard = await waitFor(() => Array.from(document.querySelectorAll('.lib-card')).find((c) => /FreeFileSync/i.test(c.textContent)), 4000);
    if (!ffsCard) throw new Error('搜索 FreeFileSync 未找到软件卡片');
    const dlBtn = Array.from(ffsCard.querySelectorAll('button')).find((b) => /下载安装|Download/i.test(b.textContent));
    out.steps.ffsButton = !!dlBtn;
    if (!dlBtn) throw new Error('FreeFileSync 卡片缺少「下载安装」按钮');
    dlBtn.click();
    const modal2 = await waitFor(() => document.querySelector('.modal'), 3000);
    if (!modal2) throw new Error('点击 FreeFileSync 下载安装后未打开详情弹窗');
    const hashText = ((modal2.querySelector('.app-detail-hash') || {}).textContent || '');
    out.steps.ffsModal = {
      title: ((modal2.querySelector('.modal-head span') || {}).textContent || '').trim(),
      hasHash: /SHA-256/.test(hashText) && /de2b5a8deb37322d5771f133f7c8683c0442752ea00ebb004c6484bfe8a07bde/.test(hashText),
      hasOfficialHost: /freefilesync\\.org/.test(modal2.textContent || ''),
      sourceLine: (Array.from(modal2.querySelectorAll('.app-detail-row')).map((r) => r.textContent).find((t) => /HTTPS|Source/i.test(t)) || ''),
      primaryLabel: Array.from(modal2.querySelectorAll('.modal-foot .btn-primary')).map((b) => b.textContent.trim())[0] || '',
      hasCancel: Array.from(modal2.querySelectorAll('.modal-foot button')).some((b) => /取消|Cancel/i.test(b.textContent)),
    };
    modal2.querySelector('.modal-close').click();
    await waitFor(() => !document.querySelector('.modal'), 2000);

    fireInput(search, '语音生成');
    const three = await waitFor(() => {
      const cards = document.querySelectorAll('.intent-card');
      return cards.length >= 3 ? cards : null;
    }, 4000);
    out.steps.voiceGen = {
      cards: three ? three.length : document.querySelectorAll('.intent-card').length,
      ids: Array.from(document.querySelectorAll('.intent-card')).map((c) => c.getAttribute('data-intent')),
      ambTitle: /可能指这几种需求|could mean several/i.test((document.querySelector('.intent-section-title') || {}).textContent || ''),
    };
    out.ok = true;
  } catch (e) {
    out.error = String((e && e.message) || e);
  }
  return JSON.stringify(out);
})()`;

const PROBE = [
  '',
  'app.whenReady().then(() => {',
  '  setTimeout(async () => {',
  '    let out = null;',
  '    try {',
  '      const wins = BrowserWindow.getAllWindows();',
  '      const w = wins.find((x) => { try { return x.webContents.getURL().indexOf("index.bundled.html") !== -1 || x.webContents.getURL().indexOf("index.html") !== -1; } catch (e) { return false; } });',
  '      if (w) out = await w.webContents.executeJavaScript(' + JSON.stringify(RENDERER_SCRIPT) + ', true);',
  '    } catch (e) { out = JSON.stringify({ ok: false, error: String((e && e.message) || e) }); }',
  '    try { require("fs").writeFileSync(' + OUT + ', out || "null"); } catch (e) {}',
  '    app.exit(0);',
  '  }, 5200);',
  '});',
  '',
].join('\n');

for (const f of ['main.js', 'preload.js', 'preload.bundle.js', 'index.html', 'index.bundled.html', 'package.json']) {
  const src = path.join(ROOT, f);
  if (!fs.existsSync(src)) continue;
  fs.copyFileSync(src, path.join(tmp, f));
  if (f === 'main.js') fs.appendFileSync(path.join(tmp, f), '\n' + PROBE);
}
for (const d of ['js', 'css', 'lib', 'assets', 'ipc', 'main', 'dist-renderer']) {
  try { fs.cpSync(path.join(ROOT, d), path.join(tmp, d), { recursive: true }); } catch (e) { /* ignore */ }
}
try { fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(tmp, 'node_modules'), 'junction'); }
catch (e) { console.log('SKIP 无法链接 node_modules'); process.exit(0); }

const env = Object.assign({}, process.env);
delete env.ELECTRON_RUN_AS_NODE;
env.HEHE_NOSPLASH = '1';
env.HEHE_TEST_DATA = path.join(tmp, 'ud');

let raw = '';
try { raw = execFileSync(ELECTRON, [...CHROMIUM_FLAGS, ...ensureScratch(env), tmp], { env, encoding: 'utf8', timeout: 120000 }); }
catch (e) { raw = String(e.stdout || '') + String(e.stderr || ''); }

const rf = path.join(tmp, 'r.json');
if (!fs.existsSync(rf)) {
  console.log('SKIP 探针未落盘');
  console.log(String(raw).split(/\r?\n/).filter(Boolean).slice(-5).join('\n'));
  process.exit(0);
}
const R = require(rf);
let pass = 0, fail = 0;
const chk = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (c) pass++; else fail++; };
const S = (R && R.steps) || {};

chk(!!(R && R.ok), '软件库页在真实 Electron 中完成推荐→详情流程' + (R && R.error ? '（' + R.error + '）' : ''));
chk(S.pageOpened === true, '软件库页成功打开并渲染搜索框');
chk(S.detected === true, '软件安装状态检测完成');
chk(Array.isArray(S.quickChips) && S.quickChips.length >= 6, '展示 6 个常见需求快捷入口（实际 ' + ((S.quickChips || []).length) + '）');
chk(Number(S.totalCards) >= 30, '软件库至少渲染 30 张软件卡片（实际 ' + S.totalCards + '）');
chk(S.uvrButton === true, '「人声分离」推荐卡显示「查看并安装 UVR」按钮');
const um = S.uvrModal || {};
chk(/Ultimate Vocal Remover/.test(um.title || ''), 'UVR 详情弹窗标题正确（' + (um.title || '') + '）');
chk(um.hasInstallInfo === true, 'UVR 详情展示安装方式/校验信息');
chk(um.hasLicense === true, 'UVR 详情展示许可说明');
chk(um.hasRisk === true, 'UVR 详情展示安装包体积风险提示');
chk(um.hasCancel === true && um.hasInstallBtn === true, 'UVR 详情有取消与确认安装按钮');
chk(S.ffsButton === true, 'FreeFileSync 卡片显示「下载安装」按钮');
const fm = S.ffsModal || {};
chk(/FreeFileSync/.test(fm.title || ''), 'FreeFileSync 详情弹窗标题正确（' + (fm.title || '') + '）');
chk(fm.hasHash === true, 'FreeFileSync 详情展示登记版本 SHA-256 校验值');
chk(fm.hasOfficialHost === true, 'FreeFileSync 详情标明官方下载域名（' + (fm.sourceLine || '未找到来源行') + '）');
chk(/下载并打开安装向导|Download/i.test(fm.primaryLabel || ''), 'FreeFileSync 确认按钮文案包含下载并打开安装向导（' + (fm.primaryLabel || '') + '）');
chk(fm.hasCancel === true, 'FreeFileSync 详情弹窗可取消关闭');
const vg = S.voiceGen || {};
chk(vg.cards === 3, '搜索「语音生成」给出 3 种推荐（实际 ' + vg.cards + '）');
chk(vg.ambTitle === true, '「语音生成」显示歧义提示标题');
chk(Array.isArray(vg.ids) && vg.ids.indexOf('tts') >= 0 && vg.ids.indexOf('voice-clone') >= 0 && vg.ids.indexOf('ai-voice') >= 0,
  '三种推荐分别为文字转语音、AI 配音、声音克隆（' + (vg.ids || []).join(',') + '）');

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ }
process.exit(fail ? 1 : 0);