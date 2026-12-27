'use strict';
/* axe-core 无障碍审计：14 个一级视图（首页/收藏/设置 + 全部模块页 + 带最近记录的首页）+ 全部工具页。
 * 严重（critical）与致命（serious）问题必须为 0。
 * 用法：node scripts/test-axe-a11y.js [--json out.json] */
const fs = require('fs');
const path = require('path');
const launch = require('./lib/electron-launch');

const readArtifact = fs.readFileSync.bind(fs);
const ROOT = path.resolve(__dirname, '..');
const AXE = path.join(ROOT, 'node_modules', 'axe-core', 'axe.min.js');
if (!fs.existsSync(AXE)) {
  console.log('SKIP  未安装 axe-core（npm install）');
  process.exit(0);
}
if (!launch.hasElectron()) { console.log('SKIP  无 electron.exe'); process.exit(0); }
if (!launch.probe().ok) { console.log('SKIP  Electron 无法启动：' + launch.probe().reason); process.exit(0); }

const tmp = launch.makeScratchDir('axe');
const runnerPath = path.join(tmp, 'runner.js');
const resultFile = path.join(tmp, 'result.json');

const runner = `
process.on('unhandledRejection', () => {});
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const readArtifact = fs.readFileSync.bind(fs);
const ROOT = ${JSON.stringify(ROOT)};
const OUT = process.env.AXE_OUT;
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.whenReady().then(async () => {
  try {
    const stubs = ['store:get','store:set','store:health','dangerous:list','dangerous:tool-caps',
      'app:get-autostart','app:set-lang','app:set-accent','app:set-theme','update:cleanup',
      'app:get-info','app:crash-info','win:thumbnail','sys:stats','fs:list','fs:read-text','fs:mkdir',
      'app:ui-prefs','fs:tx-rename'];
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
        if (ch === 'fs:tx-rename') return { ok: true, data: { ok: true, restored: 0, failed: [] } };
        if (ch === 'app:get-info') return { ok: true, data: { appVersion: '0.0.0', electron: '0', chrome: '0', node: '0', v8: '0', username: 'u', hostname: 'h', userData: '/tmp', platform: 'win32', isDev: false } };
        if (ch === 'app:crash-info') return { ok: true, data: { lastSessionCrashed: false, dir: '/tmp', count: 0, totalBytes: 0, latest: null } };
        if (ch === 'sys:stats') return { ok: true, data: { cpu: 10, mem: 30 } };
        if (ch === 'win:thumbnail') return { ok: true, data: null };
        return { ok: true, data: true };
      });
    }
    const w = new BrowserWindow({ width: 1280, height: 800, show: false, useContentSize: true,
      webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, sandbox: false, backgroundThrottling: false } });
    await w.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1500));
    const axeSrc = readArtifact(path.join(ROOT, 'node_modules', 'axe-core', 'axe.min.js'), 'utf8');
    await w.webContents.executeJavaScript(axeSrc + ';window.__axe=axe;true', true);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const scan = async () => {
      return await w.webContents.executeJavaScript("(async()=>{const r=await window.__axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']},resultTypes:['violations']});return r.violations.map(v=>({id:v.id,impact:v.impact,help:v.help,nodes:v.nodes.length,targets:v.nodes.slice(0,2).map(n=>String(n.target&&n.target[0]||''))}));})()", true);
    };
    const views = await w.webContents.executeJavaScript("['home','fav','settings'].concat((window.Registry && window.Registry.MODULES || []).map(function(m){return 'module:'+m.id;}))", true);
    const tools = await w.webContents.executeJavaScript("(window.Registry && window.Registry.all || []).map(function(t){return t.id;})", true);
    const rows = [];
    const runView = async (key) => {
      let expr = "window.App.showView({type:'home'})";
      if (key === 'fav') expr = "window.App.showView({type:'fav'})";
      else if (key === 'settings') expr = "window.App.showView({type:'settings'})";
      else if (key.indexOf('module:') === 0) expr = 'window.App.showView({type:"module",moduleId:' + JSON.stringify(key.slice(7)) + '})';
      await w.webContents.executeJavaScript(expr, true);
      await wait(key.indexOf('module:') === 0 ? 120 : 60);
      const v = await scan();
      rows.push({ page: key, violations: v });
    };
    for (const k of views) await runView(k);
    /* 首页的「最近使用」胶囊只在有历史记录时渲染；默认桩数据里 recents 为空，
     * 上面那次 home 扫描永远看不到它（R459 新增的 ⋯ 菜单按钮嵌在 role=button
     * 的胶囊里，nested-interactive 就这样漏过了门禁）。这里带上记录再扫一次。 */
    await w.webContents.executeJavaScript("(function(){var a=window.App; if(!a||!a.state) return false; a.state.recents=['hash-tool','pdf-pages','cron-parser']; a.state.recentsPinned=['hash-tool']; a.showView({type:'home'}); return true;})()", true);
    await wait(200);
    rows.push({ page: 'home:recents', violations: await scan() });
    for (const id of tools) {
      await w.webContents.executeJavaScript('window.App.openTool(' + JSON.stringify(id) + ')', true);
      await wait(160);
      const v = await scan();
      rows.push({ page: 'tool:' + id, violations: v });
    }
    fs.writeFileSync(OUT, JSON.stringify({ views: views.length, tools: tools.length, rows }), 'utf8');
    console.log('AXE_RESULT_WRITTEN');
  } catch (e) {
    console.log('FATAL ' + (e && e.stack || e));
    try { fs.writeFileSync(OUT, JSON.stringify({ fatal: String(e && e.stack || e) }), 'utf8'); } catch (e2) {}
  }
  setTimeout(() => app.exit(0), 100);
});
`;
fs.writeFileSync(runnerPath, runner, 'utf8');
try {
  launch.runElectronSync(runnerPath, { env: { AXE_OUT: resultFile }, scratchDir: tmp, timeout: 300000, extraFlags: ['--force-device-scale-factor=1'] });
} catch (e) {
  console.log('没跑完 Electron 探针：' + (e && e.message ? e.message : e));
}
let result = null;
try { result = JSON.parse(readArtifact(resultFile, 'utf8')); } catch (e) { result = null; }
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}

if (!result || result.fatal) {
  console.log('FAIL 没拿到 axe 审计结果' + (result && result.fatal ? '：' + result.fatal : ''));
  process.exit(1);
}
let critical = 0, serious = 0, moderate = 0, minor = 0;
const bad = [];
for (const row of result.rows) {
  for (const v of row.violations || []) {
    if (v.impact === 'critical') critical += v.nodes;
    else if (v.impact === 'serious') serious += v.nodes;
    else if (v.impact === 'moderate') moderate += v.nodes;
    else minor += v.nodes;
    if (v.impact === 'critical' || v.impact === 'serious') {
      bad.push(row.page + ' | ' + v.id + ' (' + v.impact + ', ' + v.nodes + ') ' + (v.targets || []).join(' , '));
    }
  }
}
const jsonIdx = process.argv.indexOf('--json');
if (jsonIdx >= 0 && process.argv[jsonIdx + 1]) fs.writeFileSync(path.resolve(process.argv[jsonIdx + 1]), JSON.stringify(result, null, 2) + '\n');
console.log('axe 审计：' + result.views + ' 个一级视图（另含带最近记录的首页）+ ' + result.tools + ' 个工具页');
console.log('critical=' + critical + ' serious=' + serious + ' moderate=' + moderate + ' minor=' + minor);
if (bad.length) {
  for (const b of bad.slice(0, 40)) console.log('  ' + b);
  console.log('结果: 0 通过 / 1 失败');
  process.exit(1);
}
console.log('PASS  axe-core 严重/致命无障碍问题为 0');
