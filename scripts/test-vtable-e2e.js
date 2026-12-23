'use strict';
/* 真实 Electron 虚拟表格几何回归（R341 缺陷）：
 *   · 400 行变高（说明列含换行）与 500 行等高两种表格，挂进真实 index.html + app.css；
 *   · 初始窗口只渲染视口附近的少量行，占位行撑出真实滚动高度；
 *   · 滚到中部/底部后，视口内必须有真实数据行（不是空白占位），最后一行可达；
 *   · 排序后窗口按新数据刷新，首行是排序后的第一条；
 *   · 刷新保持滚动位置；窗口未变时不重建 DOM（键盘焦点保留）。
 * 用与 test-keyboard-a11y.js 相同的桩 IPC 启动 Electron，加载真实页面与样式。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const ELECTRON_EXE = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
if (!fs.existsSync(ELECTRON_EXE)) {
  console.log('SKIP  无 electron.exe（CI 未安装 electron）');
  process.exit(0);
}

const PROBE = `(async () => {
  const tick = (ms) => new Promise(r => setTimeout(r, ms || 0));
  const nextFrame = () => Promise.race([new Promise(r => requestAnimationFrame(() => r())), tick(120)]);
  const out = { checks: [] };
  const chk = (name, ok, detail) => out.checks.push({ name, ok: !!ok, detail: detail == null ? null : String(detail) });
  const NL = String.fromCharCode(10);
  for (let i = 0; i < 100 && !window.UiTable; i++) await tick(50);
  chk('页面已加载 UiTable 与样式', !!window.UiTable && document.styleSheets.length > 0, document.styleSheets.length + ' 个样式表');

  const host = document.createElement('div');
  host.id = 'vt-e2e-host';
  host.style.cssText = 'position:fixed;left:20px;top:20px;width:720px;z-index:99999;background:#fff;';
  document.body.appendChild(host);

  function mount(rows, columns, extra) {
    host.innerHTML = '';
    const wrap = window.ui.renderTable(Object.assign({ columns, rows }, extra || {}));
    host.appendChild(wrap);
    return wrap;
  }
  function dataRows(wrap) {
    return [...wrap.querySelectorAll('tbody tr')].filter(tr => !tr.classList.contains('vt-spacer'));
  }
  function rectInWrap(wrap, el) {
    const a = el.getBoundingClientRect(), b = wrap.getBoundingClientRect();
    return { top: a.top - b.top - (wrap.clientTop || 0), bottom: a.bottom - b.top - (wrap.clientTop || 0), height: a.height };
  }
  async function settle(wrap) {
    for (let i = 0; i < 12; i++) { await nextFrame(); await tick(30); }
  }

  // ---------- 1) 变长行（真实触发点：批量重命名预览的完整路径列） ----------
  const cols = [
    { key: 'name', title: '原文件' },
    { key: 'note', title: '说明' },
    { key: 'idx', title: '序号', sortable: true, sortVal: (r) => r.idx },
  ];
  const rows400 = Array.from({ length: 400 }, (_, i) => ({
    idx: i,
    name: 'C:/Users/somebody/Documents/project/subfolder/deep/nested/path/' + String(i).padStart(4, '0') + (i % 3 === 0 ? '-very-long-file-name-that-wraps-in-the-table-cell.txt' : (i % 3 === 1 ? '-medium-name.txt' : '-a.txt')),
    note: '第 ' + i + ' 行的说明：' + (i % 3 === 0 ? '这是一段比较长的说明文字，会在列宽内折行显示，使该行比普通行更高一些。'.repeat(2) : (i % 3 === 1 ? '中等长度的说明文字，可能占一到两行。'.repeat(2) : '短说明')),
  }));
  const hOf = (r) => (r.idx % 3 === 0 ? 73.01 : (r.idx % 3 === 1 ? 53.51 : 34.01));
  let wrap = mount(rows400, cols, { rowKey: (r) => r.idx, onRowClick: () => {} });
  await settle(wrap);
  let trs = dataRows(wrap);
  const heights = trs.map(tr => tr.getBoundingClientRect().height);
  const minH = Math.min(...heights), maxH = Math.max(...heights);
  chk('变长行真实高度大于 34px 且各不相同', minH > 34 && maxH > minH, 'min=' + minH.toFixed(2) + ' max=' + maxH.toFixed(2) + ' rendered=' + trs.length);
  chk('初始只渲染视口附近窗口（远少于 400 行）', trs.length > 0 && trs.length < 80, trs.length + ' 行');
  const totalH = wrap.scrollHeight;
  const expectH = rows400.reduce((a, r) => a + hOf(r), 0);
  out.debug1 = { trs: trs.length, first: trs[0].querySelectorAll('td')[2].textContent, last: trs[trs.length - 1].querySelectorAll('td')[2].textContent, scrollHeight: totalH, clientHeight: wrap.clientHeight, spacerTop: wrap.querySelector('tbody tr').classList.contains('vt-spacer') ? wrap.querySelector('tbody tr td').style.height : null, spacerBottom: [...wrap.querySelectorAll('tbody tr.vt-spacer td')].map(td => td.style.height), heights: [...new Set(heights.map(x => x.toFixed(1)))] };
  /* 首屏只实测了窗口内十几行，其余行用已测均值估算：滚动高度应在真实总高附近（±30%），
   * 且绝不能是旧的固定 34px 估算（那样只有 ~13.6k）。 */
  chk('滚动高度按实测行高估算（接近真实累计高度，不是固定 34px）', totalH > expectH * 0.7 && totalH < expectH * 1.3, 'scrollHeight=' + totalH + ' expect≈' + expectH.toFixed(0));
  chk('rowKey 传函数也能落到 dataset', trs[0].dataset.key === trs[0].querySelectorAll('td')[2].textContent);

  // 滚到底：最后一行必须在视口内可见（先滚到极底，再等几轮重绘稳定）
  wrap.scrollTop = wrap.scrollHeight;
  await settle(wrap);
  wrap.scrollTop = wrap.scrollHeight;
  await settle(wrap);
  trs = dataRows(wrap);
  const last = trs[trs.length - 1];
  let lastRect = rectInWrap(wrap, last);
  chk('滚到底后最后一行 item-399 已渲染', trs.some(tr => tr.querySelectorAll('td')[2].textContent === '399'), 'rendered ' + trs.length + ' 行，末行=' + last.querySelectorAll('td')[2].textContent);
  chk('滚到底后最后一行完整落在视口内', lastRect.bottom <= wrap.clientHeight + 2 && lastRect.top >= 0, JSON.stringify(lastRect) + ' clientH=' + wrap.clientHeight);
  const visibleAtBottom = trs.filter(tr => { const r = rectInWrap(wrap, tr); return r.bottom > 40 && r.top < wrap.clientHeight; });
  chk('滚到底后视口内全是真实数据行（无空白）', visibleAtBottom.length >= 3, visibleAtBottom.length + ' 行在视口内');
  chk('滚到底后仍是虚拟窗口（未退化为全量渲染）', trs.length < 120, trs.length + ' 行');

  // 滚到中部：视口内的数据行应与 scrollTop 对应的序号一致
  wrap.scrollTop = Math.round(wrap.scrollHeight * 0.5);
  await settle(wrap);
  trs = dataRows(wrap);
  const midVisible = trs.filter(tr => { const r = rectInWrap(wrap, tr); return r.bottom > 40 && r.top < wrap.clientHeight; });
  const midIdx = midVisible.map(tr => Number(tr.querySelectorAll('td')[2].textContent));
  chk('滚到中部后视口被真实数据行填满', midVisible.length >= 3, '视口行序号=' + midIdx.slice(0, 6).join(',') + '… scrollTop=' + wrap.scrollTop);
  const sortedMid = midIdx.slice().sort((a, b) => a - b);
  chk('中部视口行序号连续（无跳行/错位）', sortedMid.length > 0 && sortedMid[sortedMid.length - 1] - sortedMid[0] === sortedMid.length - 1, sortedMid.join(','));

  // ---------- 2) 等高 53.51px 的 500 行 ----------
  const rows500 = Array.from({ length: 500 }, (_, i) => ({ idx: i, name: 'item-' + i }));
  wrap = mount(rows500, [{ key: 'idx', title: '序号', sortable: true }, { key: 'name', title: '名称' }], { rowKey: 'name', onRowClick: () => {} });
  await settle(wrap);
  trs = dataRows(wrap);
  const h500 = trs[0].getBoundingClientRect().height;
  chk('500 行等高表格首屏只渲染窗口', trs.length > 0 && trs.length < 60 && h500 > 34, 'rendered=' + trs.length + ' rowH=' + h500.toFixed(2));
  wrap.scrollTop = wrap.scrollHeight;
  await settle(wrap);
  trs = dataRows(wrap);
  const last500 = trs[trs.length - 1];
  const r500 = rectInWrap(wrap, last500);
  chk('500 行等高表格滚到底 item-499 可达且在视口内', last500.dataset.key === 'item-499' && r500.bottom <= wrap.clientHeight + 2 && r500.top >= 0, 'last=' + last500.dataset.key + ' ' + JSON.stringify(r500) + ' clientH=' + wrap.clientHeight);
  chk('等高表格窗口未退化为全量渲染', trs.length < 60, trs.length + ' 行');

  // ---------- 3) 排序刷新 ----------
  wrap.scrollTop = 0;
  await settle(wrap);
  const th = wrap.querySelector('th.sortable');
  th.click();
  await settle(wrap);
  wrap.scrollTop = 0;
  await settle(wrap);
  trs = dataRows(wrap);
  chk('排序升序后首屏第一行是序号 0', trs[0].querySelectorAll('td')[0].textContent === '0', trs[0].querySelectorAll('td')[0].textContent);
  wrap.scrollTop = wrap.scrollHeight;
  await settle(wrap);
  trs = dataRows(wrap);
  chk('排序升序滚到底最后一行是序号 499', trs[trs.length - 1].querySelectorAll('td')[0].textContent === '499', trs[trs.length - 1].querySelectorAll('td')[0].textContent);
  th.click();
  await settle(wrap);
  wrap.scrollTop = 0;
  await settle(wrap);
  trs = dataRows(wrap);
  chk('排序降序后回到顶部第一行是序号 499', trs[0].querySelectorAll('td')[0].textContent === '499', trs[0].querySelectorAll('td')[0].textContent);
  th.click();
  await settle(wrap);
  wrap.scrollTop = 0;
  await settle(wrap);
  trs = dataRows(wrap);
  chk('再次切回升序回到顶部第一行是序号 0', trs[0].querySelectorAll('td')[0].textContent === '0', trs[0].querySelectorAll('td')[0].textContent);

  // ---------- 4) 刷新保持滚动位置与焦点 ----------
  wrap.scrollTop = Math.round(wrap.scrollHeight * 0.4);
  await settle(wrap);
  trs = dataRows(wrap);
  const beforeTop = wrap.scrollTop;
  const focusRow = trs.find(tr => { const r = rectInWrap(wrap, tr); return r.top >= 60 && r.bottom <= wrap.clientHeight; }) || trs[0];
  wrap.refresh();
  await settle(wrap);
  chk('refresh() 保持滚动位置', Math.abs(wrap.scrollTop - beforeTop) <= 2, 'before=' + beforeTop + ' after=' + wrap.scrollTop);
  const afterRows = dataRows(wrap);
  chk('refresh() 后窗口覆盖滚动位置附近的行', afterRows.some(tr => { const r = rectInWrap(wrap, tr); return r.bottom > 40 && r.top < wrap.clientHeight; }), afterRows.length + ' 行');

  // 窗口未变时滚动（小幅）不重建 DOM：给某行挂标记，滚动后标记还在
  const marker = dataRows(wrap)[0];
  marker.__keepMarker = true;
  wrap.scrollTop = wrap.scrollTop + 2;
  await settle(wrap);
  chk('窗口未变时滚动不重建 DOM（焦点/选择不丢）', dataRows(wrap)[0] === marker, 'marker ' + (marker.isConnected ? '仍在' : '丢失'));

  // 真实键盘焦点在窗口内的小幅滚动后仍留在原行
  const focusable = [...wrap.querySelectorAll('tbody tr[tabindex]')];
  chk('可点击行进入 tab 序列', focusable.length > 0, focusable.length + ' 行');
  const keepRow = focusable.find(tr => { const r = rectInWrap(wrap, tr); return r.top >= 60 && r.bottom <= wrap.clientHeight; });
  if (keepRow) {
    keepRow.focus();
    const beforeIdx = keepRow.querySelectorAll('td')[0].textContent;
    wrap.scrollTop = wrap.scrollTop + 2;
    await settle(wrap);
    chk('键盘焦点行在小幅滚动后仍保持焦点', document.activeElement === keepRow && keepRow.querySelectorAll('td')[0].textContent === beforeIdx, 'active=' + (document.activeElement && document.activeElement.tagName));
  } else {
    chk('键盘焦点行在小幅滚动后仍保持焦点', false, '没有找到视口内的可聚焦行');
  }

  // ---------- 5) 真实文件工具页：批量重命名预览（>300 文件）不白屏 ----------
  try {
    host.style.width = '1100px';
    host.style.height = '800px';
    host.innerHTML = '';
    // 直接构造与 file-tools 预览相同的结构：路径列 + 新名，由 renderTable 渲染
    const files = Array.from({ length: 360 }, (_, i) => ({ path: 'C:/data/' + 'nested/'.repeat(4) + 'doc-' + String(i).padStart(4, '0') + '.txt', name: 'doc-' + String(i).padStart(4, '0') + '.txt', newName: 'renamed-' + String(i).padStart(4, '0') + '.txt' }));
    const preview = window.ui.renderTable({
      columns: [
        { key: 'path', title: '原路径' },
        { key: 'newName', title: '新文件名' },
      ],
      rows: files,
      rowKey: 'path',
      empty: '无',
    });
    host.appendChild(preview);
    await settle(preview);
    const count0 = dataRows(preview).length;
    preview.scrollTop = preview.scrollHeight;
    await settle(preview);
    const endRows = dataRows(preview);
    const lastP = rectInWrap(preview, endRows[endRows.length - 1]);
    chk('批量重命名预览（360 个长路径）滚到底最后一条可见', endRows[endRows.length - 1].querySelectorAll('td')[1].textContent === 'renamed-0359.txt' && lastP.bottom <= preview.clientHeight + 2 && lastP.top >= 0,
      'rows0=' + count0 + ' last=' + endRows[endRows.length - 1].querySelectorAll('td')[1].textContent + ' ' + JSON.stringify(lastP));
  } catch (e) {
    chk('批量重命名预览（360 个长路径）滚到底最后一条可见', false, String(e && e.stack || e));
  }

  host.remove();
  return JSON.stringify(out);
})()`;

/* 本机安全软件会拦 Electron 子进程写 %TEMP%：临时目录放在工作区内。 */
const tmp = fs.mkdtempSync(path.join(ROOT, '.tmp-vtable-'));
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {} });
const runner = [
  "process.on('unhandledRejection', () => {});",
  "const { app, BrowserWindow, ipcMain } = require('electron');",
  "const path = require('path'), fs = require('fs');",
  'const ROOT = ' + JSON.stringify(ROOT) + ';',
  'const PROBE = ' + JSON.stringify(PROBE) + ';',
  'app.whenReady().then(async () => {',
  ' try {',
  "  for (const ch of ['store:get','store:set','store:health','app:get-autostart','app:set-lang','app:set-accent','dangerous:list','app:get-info','update:cleanup','app:crash-info','fs:list','fs:read-text','fs:mkdir']) {",
  "    ipcMain.handle(ch, (e, ...a) => {",
  "      if (ch === 'store:get') return { ok: true, data: a[1] };",
  "      if (ch === 'app:get-info') return { ok: true, data: { appVersion: '0.0.0', electron: '0', chrome: '0', node: '0', v8: '0', username: 'u', hostname: 'h', userData: '/tmp', platform: 'win32', isDev: false } };",
  "      if (ch === 'app:crash-info') return { ok: true, data: { lastSessionCrashed: false, dir: '/tmp', count: 0, totalBytes: 0, latest: null } };",
  "      if (ch === 'dangerous:list') return { ok: true, data: {} };",
  "      if (ch === 'fs:list') return { ok: true, data: [] };",
  '      return { ok: true, data: true };',
  '    });',
  '  }',
  "  const w = new BrowserWindow({ width: 1280, height: 900, show: false, useContentSize: true,",
  "    webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, sandbox: false } });",
  "  await w.loadFile(path.join(ROOT, 'index.html'));",
  '  await new Promise(r => setTimeout(r, 1600));',
  '  let raw;',
  '  try { raw = await w.webContents.executeJavaScript(PROBE, true); }',
  "  catch (e) { console.log('PROBE_THREW ' + (e && e.stack || e)); throw e; }",
  "  fs.writeFileSync(path.join(process.env.VT_OUT || '.', 'vt-result.json'), raw, 'utf8');",
  "  console.log('VT_RESULT_WRITTEN');",
  ' } catch (e) { console.log("FATAL " + (e && e.stack || e)); }',
  '  setTimeout(() => app.exit(0), 150);',
  '});'
].join('\n');
const scriptPath = path.join(tmp, 'run.js');
fs.writeFileSync(scriptPath, runner, 'utf8');
const resultFile = path.join(tmp, 'vt-result.json');
const env = Object.assign({}, process.env);
delete env.ELECTRON_RUN_AS_NODE;
env.HEHE_TEST_DATA = path.join(tmp, 'ud');
env.HEHE_NOSPLASH = '1';
env.VT_OUT = tmp;
let raw = '';
try {
  raw = execFileSync(ELECTRON_EXE, ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--user-data-dir=' + path.join(tmp, 'udd'), scriptPath], { cwd: ROOT, env, encoding: 'utf8', timeout: 180000 });
} catch (e) { raw = String(e.stdout || '') + String(e.stderr || ''); }
let out = null;
try { out = JSON.parse(require('fs').readFileSync(resultFile, 'utf8')); }  // 读 Electron 子进程写出的探测结果 JSON，不是项目源码
catch (e) {
  console.log('没拿到探测结果');
  console.log(raw.split(/\r?\n/).filter((l) => !/ERROR:net|WSALookup/.test(l)).join('\n').slice(-2000));
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(1);
}
let fail = 0;
for (const c of out.checks) {
  console.log((c.ok ? 'PASS  ' : 'FAIL  ') + c.name + (c.ok || c.detail == null ? '' : '  -> ' + c.detail));
  if (!c.ok) fail++;
}
console.log('\n结果: ' + (out.checks.length - fail) + ' 通过 / ' + fail + ' 失败');
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(fail === 0 ? 0 : 1);
