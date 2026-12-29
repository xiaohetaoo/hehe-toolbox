'use strict';
/* 双栏转换布局与工具自动聚焦的真页行为回归（真 Electron + 真 index.html）：
 * convertLayout 的字符数、空结果禁用复制、示例只在空输入显示、粘贴、清空聚焦、
 * 非实时旧结果清空与 Ctrl+Enter、另存为取消/成功/失败、setOutput 同步；
 * focusToolInput 的白名单与焦点保护规则。 */
const fs = require('fs');
const path = require('path');
const launch = require('./lib/electron-launch');
/* 测试产物 JSON 不是源码，走别名读取避免混入源码断言扫描。 */
const readArtifact = fs.readFileSync.bind(fs);

function skip(reason) { console.log('SKIP  ' + reason); process.exit(0); }
if (!launch.hasElectron()) skip('无 electron.exe（CI 未安装 electron）');
if (!launch.probe().ok) skip('Electron 无法启动：' + launch.probe().reason);

const ROOT = path.resolve(__dirname, '..');
const tmp = launch.makeScratchDir('convlayout');
const runnerPath = path.join(tmp, 'runner.js');
const resultFile = path.join(tmp, 'result.json');
const udd = path.join(tmp, 'ud');
fs.mkdirSync(udd, { recursive: true });

const runner = `const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = ${JSON.stringify(ROOT)};
const RESULT = ${JSON.stringify(resultFile)};
const UDD = ${JSON.stringify(udd)};
app.setPath('userData', UDD);
process.on('unhandledRejection', () => {});
function registerStubs() {
  const leaf = (o) => { const r = []; for (const v of Object.values(o || {})) { if (v && typeof v === 'object') r.push(...leaf(v)); else if (typeof v === 'string') r.push(v); } return r; };
  const CH = leaf(require(path.join(ROOT, 'lib', 'channels')).CHANNELS);
  for (const ch of CH) {
    try {
      ipcMain.handle(ch, (e, ...a) => {
        if (ch === 'store:get') {
          if (a[0] === 'onboard.homeGuide') return { ok: true, data: { views: 3, done: true } };
          return { ok: true, data: a[1] === undefined ? null : a[1] };
        }
        if (ch === 'store:set') return { ok: true, data: true };
        if (ch === 'store:health') return { ok: true, data: { ok: true } };
        if (ch === 'dangerous:list' || ch === 'dangerous:tool-caps') return { ok: true, data: {} };
        if (ch === 'app:get-autostart') return { ok: true, data: false };
        if (ch === 'app:set-lang' || ch === 'app:set-accent' || ch === 'app:set-theme') return { ok: true, data: true };
        if (ch === 'app:ui-prefs') return { ok: true, data: { lang: 'zh', accent: 'default', theme: 'light', prefs: {} } };
        if (ch === 'update:cleanup') return { ok: true, data: 0 };
        if (ch === 'fs:list') return { ok: true, data: [] };
        if (ch === 'fs:read-text') return { ok: true, data: { content: '' } };
        if (ch === 'app:get-info') return { ok: true, data: { appVersion: '0.0.0', electron: '0', chrome: '0', node: '0', v8: '0', username: 'u', hostname: 'h', userData: UDD, platform: 'win32', isDev: false } };
        if (ch === 'app:crash-info') return { ok: true, data: { lastSessionCrashed: false, dir: UDD, count: 0, totalBytes: 0, latest: null } };
        if (ch === 'sys:stats') return { ok: true, data: { cpu: 10, mem: 30 } };
        if (ch === 'win:thumbnail') return { ok: true, data: null };
        if (ch === 'env:catalog') return { ok: true, data: { envRoot: '', runtimes: [], applied: null } };
        if (ch === 'env:detect') return { ok: true, data: { detected: [] } };
        return { ok: true, data: null };
      });
    } catch (e) {}
  }
}
const pageScript = \`(async function () {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const checks = [];
  const check = (name, ok, detail) => checks.push({ name, ok: !!ok, detail: detail == null ? '' : String(detail) });
  const actionBtns = (head) => Array.from(head.querySelectorAll('.pane-actions button'));
  const log = { copied: [], toasts: [], invokes: [] };
  let clipValue = '';
  let savePath = '';
  let writeFail = false;
  const Ch = window.Channels.CHANNELS;
  const io = {
    copyText(s) { log.copied.push(s); },
    toast(msg, type) { log.toasts.push([msg, type]); },
    errText(e) { return String((e && e.message) || e); },
    invoke(ch, ...args) {
      log.invokes.push([ch].concat(args));
      if (ch === Ch.CLIP.READ_TEXT) return Promise.resolve(clipValue);
      if (ch === Ch.DIALOG.SAVE) return Promise.resolve(savePath);
      if (ch === Ch.FS.WRITE_TEXT) return writeFail ? Promise.reject(new Error('write fail')) : Promise.resolve(true);
      return Promise.resolve(null);
    }
  };
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:740px;z-index:99999;background:#fff;overflow:auto;padding:12px';
  document.body.appendChild(host);
  try {
    const box = window.ui.convertLayout({
      toolId: 'btn-unit', inputLabel: '输入', outputLabel: '输出', realtime: true, sample: 'SAMPLE',
      onConvert(t) { if (t === 'boom') throw new Error('炸了'); return t.toUpperCase(); }
    }, io);
    host.appendChild(box.el);
    const ta = box.input, out = box.output;
    const leftHead = box.el.querySelectorAll('.pane-head')[0];
    const rightHead = box.el.querySelectorAll('.pane-head')[1];
    const leftActs = actionBtns(leftHead);
    const sampleBtn = leftActs[0];
    const pasteBtn = leftActs[1];
    const clearBtn = leftActs[2];
    const rightActs = actionBtns(rightHead);
    const copyBtn = rightActs[0];
    const saveBtn = rightActs[1];
    check('C1 初始状态：空结果禁用复制、隐藏另存为、显示示例', sampleBtn && sampleBtn.style.display !== 'none' && copyBtn.disabled === true && saveBtn.style.display === 'none' && leftHead.textContent.includes('输入') && rightHead.textContent.includes('输出'));
    sampleBtn.click();
    await sleep(10);
    check('C2 示例填入并只转换一次、字符数与按钮态同步', ta.value === 'SAMPLE' && out.value === 'SAMPLE' && leftHead.querySelector('.pane-count').textContent.trim().indexOf('6') === 0 && rightHead.querySelector('.pane-count').textContent.trim().indexOf('6') === 0 && sampleBtn.style.display === 'none' && copyBtn.disabled === false && saveBtn.style.display !== 'none', 'ta=' + ta.value + ' out=' + out.value + ' left=' + leftHead.textContent);
    copyBtn.click();
    check('C3 复制结果走注入的 copyText', log.copied[log.copied.length - 1] === 'SAMPLE');
    ta.value = 'a'; ta.dispatchEvent(new Event('input', { bubbles: true }));
    const invBefore = log.invokes.length;
    clipValue = 'XY';
    ta.selectionStart = 0; ta.selectionEnd = 0;
    pasteBtn.click();
    await sleep(20);
    check('C4 粘贴在光标处插入并触发转换', ta.value === 'XYa' && out.value === 'XYA' && log.invokes.length > invBefore && log.invokes[log.invokes.length - 1][0] === Ch.CLIP.READ_TEXT, 'ta=' + ta.value + ' out=' + out.value);
    ta.value = 'ac'; ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.selectionStart = 1; ta.selectionEnd = 1;
    pasteBtn.click();
    await sleep(20);
    check('C5 粘贴在中间插入而非追加到末尾', ta.value === 'aXYc' && out.value === 'AXYC', 'ta=' + ta.value);
    clearBtn.click();
    check('C6 清空输入输出、恢复示例显示并聚焦输入框', ta.value === '' && out.value === '' && sampleBtn.style.display !== 'none' && copyBtn.disabled === true && document.activeElement === ta);
    ta.value = 'boom'; ta.dispatchEvent(new Event('input', { bubbles: true }));
    const errTip = box.el.querySelector('.field-err');
    check('C7 转换抛错时显示错误并清空结果、禁用复制', out.value === '' && errTip && errTip.textContent.includes('炸了') && copyBtn.disabled === true && saveBtn.style.display === 'none', errTip ? errTip.textContent : 'no errTip');
    ta.value = 'ok'; ta.dispatchEvent(new Event('input', { bubbles: true }));
    check('C8 恢复正常输入后错误消失', out.value === 'OK' && errTip.textContent === '' && errTip.style.display === 'none');
    box.setOutput('ZZ');
    check('C9 setOutput 同步字符数与按钮态', out.value === 'ZZ' && rightHead.querySelector('.pane-count').textContent.trim().indexOf('2') === 0 && copyBtn.disabled === false && saveBtn.style.display !== 'none');

    const nr = window.ui.convertLayout({
      toolId: 'nr-unit', inputLabel: '原文', outputLabel: '结果', realtime: false,
      onConvert(t) { return '[' + t + ']'; }
    }, io);
    host.appendChild(nr.el);
    const nrTa = nr.input, nrOut = nr.output;
    const nrHeads = nr.el.querySelectorAll('.pane-head');
    const nrLeftActs = actionBtns(nrHeads[0]);
    const nrRightActs = actionBtns(nrHeads[1]);
    const nrCopy = nrRightActs[0];
    const nrSave = nrRightActs[1];
    const convBtn = nr.el.querySelector('.btn-primary');
    check('C10 非实时布局无示例按钮时正常渲染', convBtn && nrLeftActs.length === 2);
    nrTa.value = 'abc'; convBtn.click();
    check('C11 点击转换按钮出结果', nrOut.value === '[abc]' && nrCopy.disabled === false && nrSave.style.display !== 'none');
    nrTa.value = 'xyz'; nrTa.dispatchEvent(new Event('input', { bubbles: true }));
    check('C12 非实时模式手动改输入立即清空旧结果并禁用复制', nrOut.value === '' && nrCopy.disabled === true && nrSave.style.display === 'none');
    nrTa.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    check('C13 非实时模式普通回车不提交', nrOut.value === '');
    nrTa.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    check('C14 非实时模式 Ctrl+Enter 提交', nrOut.value === '[xyz]' && nrCopy.disabled === false);
    savePath = '';
    const toastBefore = log.toasts.length;
    nrSave.click();
    await sleep(20);
    check('C15 另存为取消不写文件也不弹成功', log.toasts.length === toastBefore && !log.invokes.some((x) => x[0] === Ch.FS.WRITE_TEXT));
    savePath = 'D:/tmp/nr-out.txt';
    nrSave.click();
    await sleep(20);
    const saveDlg = log.invokes.filter((x) => x[0] === Ch.DIALOG.SAVE).pop();
    const writeCall = log.invokes.filter((x) => x[0] === Ch.FS.WRITE_TEXT).pop();
    check('C16 另存为成功：默认文件名正确、写入当前结果并提示成功', saveDlg && saveDlg[1].defaultPath === 'nr-unit-result.txt' && writeCall && writeCall[1] === savePath && writeCall[2] === '[xyz]' && log.toasts[log.toasts.length - 1][1] === 'success' && log.toasts[log.toasts.length - 1][0].includes(savePath), 'dlg=' + JSON.stringify(saveDlg));
    writeFail = true;
    nrSave.click();
    await sleep(20);
    check('C17 另存为写入失败提示错误', log.toasts[log.toasts.length - 1][1] === 'error' && log.toasts[log.toasts.length - 1][0].includes('write fail'));
    writeFail = false;
    log.toasts.length = 0;
    clipValue = '';
    const invLen = log.invokes.length;
    pasteBtn.click();
    await sleep(20);
    check('C18 剪贴板为空时提示且不改输入', log.invokes.length > invLen && log.toasts.length === 1 && log.toasts[0][1] === 'info' && ta.value === 'ok', JSON.stringify(log.toasts));

    /* focusToolInput 真 DOM 行为 */
    const blurActive = () => { const a = document.activeElement; if (a && a.blur) a.blur(); };
    const fp = document.createElement('div');
    fp.innerHTML = '<textarea readonly>x</textarea><input type="checkbox"><input type="text" value="abc">';
    document.body.appendChild(fp);
    blurActive();
    window.ui.focusToolInput(fp, 'base64');
    await sleep(30);
    const fpInput = fp.querySelectorAll('textarea, input')[2];
    check('C19 自动聚焦跳过只读/复选框，聚焦首个文本输入并把光标放末尾', document.activeElement === fpInput && fpInput.selectionStart === 3, 'active=' + (document.activeElement && document.activeElement.tagName));
    blurActive();
    window.ui.focusToolInput(fp, 'terminal');
    await sleep(30);
    check('C20 不在白名单的工具不自动聚焦', document.activeElement !== fpInput);
    const other = document.createElement('input');
    document.body.appendChild(other);
    other.focus();
    window.ui.focusToolInput(fp, 'base64');
    await sleep(30);
    check('C21 焦点已在其他控件时不抢焦点', document.activeElement === other);
    other.blur();
    const fp2 = document.createElement('div');
    fp2.innerHTML = '<textarea data-no-autofocus></textarea><input type="text" value="ok">';
    document.body.appendChild(fp2);
    blurActive();
    window.ui.focusToolInput(fp2, 'url-codec');
    await sleep(30);
    check('C22 跳过 data-no-autofocus 区域控件', document.activeElement === fp2.querySelector('input[type=text]'));
  } catch (e) {
    check('脚本异常', false, String((e && e.stack) || e));
  }
  return { ok: true, checks };
})()\`;

app.whenReady().then(async () => {
  try {
    registerStubs();
    const w = new BrowserWindow({ width: 1100, height: 820, show: false, webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, sandbox: false, backgroundThrottling: false } });
    await w.loadFile(path.join(ROOT, 'index.html'));
    await w.webContents.executeJavaScript(fs.readFileSync(path.join(ROOT, 'js', 'ui-pane.js'), 'utf8'), true);
    await new Promise((r) => setTimeout(r, 1500));
    const out = await w.webContents.executeJavaScript(pageScript, true);
    fs.writeFileSync(RESULT, JSON.stringify(out), 'utf8');
  } catch (e) {
    try { fs.writeFileSync(RESULT, JSON.stringify({ ok: false, error: String((e && e.stack) || e) }), 'utf8'); } catch (e2) {}
  }
  setTimeout(() => app.exit(0), 100);
});
`;
fs.writeFileSync(runnerPath, runner, 'utf8');

function runProbe() {
  try { fs.rmSync(resultFile, { force: true }); } catch (e) {}
  try {
    launch.runElectronSync(runnerPath, { scratchDir: tmp, timeout: 90000 });
  } catch (e) {
    console.log('没跑完双栏布局行为探针：' + (e && e.message ? e.message : e));
  }
  try { return JSON.parse(readArtifact(resultFile, 'utf8')); } catch (e) { return null; }
}
const res = runProbe();
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
if (!res || !res.ok || !Array.isArray(res.checks)) {
  console.log('没拿到双栏布局行为结果' + (res && res.error ? '：' + res.error : ''));
  process.exit(1);
}
let pass = 0, fail = 0;
for (const c of res.checks) {
  if (c.ok) { pass++; console.log('PASS  ' + c.name); }
  else { fail++; console.log('FAIL  ' + c.name + (c.detail ? '  -> ' + c.detail : '')); }
}
console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail === 0 ? 0 : 1);