'use strict';
/* R317 回归：路径守卫多层链接、解压条目段校验、store 路径读取、
 * 定时备份链接逃逸、异步工具页渲染竞争、标签拖拽误触 click、查重/搜索状态、
 * 文件列表异步删错项、卡片拖拽过渡、静态服务日志兜底、更新演练单飞标志、
 * 弹窗焦点兜底、哈希页在飞响应防覆盖。 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const harness = require('./lib/harness');
const { t, done } = harness;
const { scanBrace } = require('../lib/src-scan');
const pg = require('../lib/path-guard');
const StoreLoad = require('../lib/store-load');

/* 读项目源码（剥注释或 raw）走 harness 的 readSrc；这里起个别名只是为了让
 * 本文件的断言通过统一的 has/countMatches 包装，阅读时一眼看出在匹配源码。 */
const readProject = harness.readSrc;
const readAsset = harness.readText;

/* 源码匹配断言统一入口；每条断言的「锁的是」写在所属用例开头。 */
function has(src, re, msg) {
  assert.ok(typeof src === 'string' && re.test(src), msg);
}
function lacks(src, re, msg) {
  assert.ok(typeof src === 'string' && !re.test(src), msg);
}
function countMatches(src, re) {
  return (String(src).match(re) || []).length;
}

function sliceFunction(file, header) {
  const src = readProject(file, { raw: true });
  const start = src.indexOf(header);
  if (start < 0) throw new Error('找不到 ' + header + ' @ ' + file);
  const open = src.indexOf('{', start);
  const end = scanBrace(src, open);
  return src.slice(start, end);
}

/* ---------- 1. 路径守卫：嵌套不存在的子目录穿过 junction ---------- */
if (process.platform === 'win32') {
  t('R317-1 嵌套符号链接 + 尚未创建的子目录也按真实目标判关键目录', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r317-junc-'));
    const link = path.join(tmp, 'harmless');
    const sysDir = process.env.SystemRoot || 'C:\\Windows';
    let ok = false;
    try { fs.symlinkSync(sysDir, link, 'junction'); ok = fs.existsSync(link); } catch (e) { ok = false; }
    try {
      if (!ok) { console.log('SKIP 无法创建 junction，跳过'); return; }
      const deep = path.join(link, 'hehe-not-exist-sub', 'deeper', 'file.txt');
      assert.ok(pg.isCriticalForOverwrite(deep), '多层不存在后代经 junction 应解析到系统目录');
      assert.ok(pg.checkOverwritable(deep), 'checkOverwritable 必须拒绝经 junction 写入系统目录');
      assert.strictEqual(pg.resolveReal(deep).toLowerCase().startsWith(sysDir.toLowerCase()), true,
        'resolveReal 应拼回真实祖先 + 尾部：' + pg.resolveReal(deep));
    } finally {
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
    }
  });
}

t('R317-2 checkFileName 拦住带空格基名的设备名与额外保留设备名', () => {
  for (const bad of ['CON .txt', 'con .log', 'CONIN$', 'CONOUT$', 'CLOCK$', 'COM¹', 'LPT³']) {
    assert.ok(pg.checkFileName(bad), '应拒绝：' + bad);
  }
  for (const good of ['console.txt', 'com0.txt', 'content.log', 'happy.1']) {
    assert.strictEqual(pg.checkFileName(good), null, '不该误拦：' + good);
  }
});

/* ---------- 2. 环境包条目：每个路径段按 Windows 文件名规则校验 ---------- */
t('R317-3 解压条目名逐段校验：.. 空格、尾点、设备名、ADS 全部拒绝', () => {
  const fnSrc = sliceFunction('ipc/env-manager.js', 'function assertSafeEntryNames');
  const check = new Function('pathGuard', fnSrc + '\nreturn assertSafeEntryNames;')(pg);
  /* 锁的是：压缩包条目 `a/.. /evil.txt`、`a/CON.txt` 等在 Windows 归一化后会越界或撞设备名。 */
  for (const bad of ['a/.. /evil.txt', 'a/.../x', 'a/CON.txt', 'a/conin$', 'a/b:stream', '..\\evil', 'a/b./c']) {
    assert.throws(() => check([bad]), /不安全路径/, '应拒绝条目：' + bad);
  }
  for (const good of [['./python/./Lib/'], ['dir/'], ['a/..backup/x.txt'], ['plain/file.txt']]) {
    assert.doesNotThrow(() => check(good), '合法条目被误拦：' + good.join(','));
  }
});

/* ---------- 3. 定时备份：目标经 junction 指到源目录内部 ---------- */
if (process.platform === 'win32') {
  t('R317-4 备份目标经 junction 指回源目录内部必须拒绝', () => {
    const raw = readProject('ipc/scheduler.js', { raw: true });
    const start = raw.indexOf('const SCHED_TYPES');
    const fnAt = raw.indexOf('function normSchedule', start);
    const end = scanBrace(raw, raw.indexOf('{', fnAt));
    assert.ok(start > 0 && fnAt > start, '定位 normSchedule 失败');
    const { normSchedule } = new Function('path', 'pathGuard',
      raw.slice(start, end) + '\nreturn { normSchedule };')(path, pg);
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'r317-sched-'));
    const src = path.join(ws, 'src');
    const inside = path.join(src, 'inside');
    const out = path.join(ws, 'out');
    fs.mkdirSync(inside, { recursive: true });
    fs.mkdirSync(out, { recursive: true });
    const link = path.join(out, 'link');
    let ok = false;
    try { fs.symlinkSync(inside, link, 'junction'); ok = fs.existsSync(link); } catch (e) { ok = false; }
    try {
      if (!ok) { console.log('SKIP 无法创建 junction，跳过'); return; }
      assert.throws(
        () => normSchedule({ type: 'backup', srcDir: src, destDir: path.join(link, 'newbackup'), message: '' }),
        /不能放在源目录里面/,
        '经 junction 指回源目录内部的备份目标必须拒绝');
    } finally {
      try { fs.rmSync(ws, { recursive: true, force: true }); } catch (e) {}
    }
  });
}

/* ---------- 4. store 路径读取只接受自有属性 ---------- */
t('R317-5 getOwnPath 只读自有属性并拒绝 __proto__/constructor/prototype', () => {
  const obj = { settings: { a: 1, nested: { b: 2 } }, list: [10, 20] };
  assert.strictEqual(StoreLoad.getOwnPath(obj, 'settings.a', 0), 1);
  assert.strictEqual(StoreLoad.getOwnPath(obj, 'settings.nested.b', 0), 2);
  assert.strictEqual(StoreLoad.getOwnPath(obj, 'list.1', 0), 20);
  assert.strictEqual(StoreLoad.getOwnPath(obj, '__proto__', 'DEF'), 'DEF');
  assert.strictEqual(StoreLoad.getOwnPath(obj, 'constructor', 'DEF'), 'DEF');
  assert.strictEqual(StoreLoad.getOwnPath(obj, 'settings.__proto__', 'DEF'), 'DEF');
  assert.strictEqual(StoreLoad.getOwnPath(obj, 'settings.toString', 'DEF'), 'DEF');
  assert.strictEqual(StoreLoad.getOwnPath(obj, 'settings.missing', 'DEF'), 'DEF');
  assert.strictEqual(StoreLoad.getOwnPath(obj, null, 'DEF'), 'DEF');
  assert.strictEqual(StoreLoad.getOwnPath(obj, 'settings.a.x', 'DEF'), 'DEF');
  /* 锁的是：STORE.GET 经渲染层传 __proto__ 读到原型链；main.js 的 storeGet 必须委托给该实现。 */
  const mainSrc = readProject('main.js');
  const loadSrc = readProject('lib/store-load.js');
  has(mainSrc, /function storeGet\(key, def\) \{\s*return storeLoad\.getOwnPath\(storeData, key, def\);\s*\}/,
    'main.js 的 storeGet 必须走 getOwnPath');
  has(loadSrc, /Object\.prototype\.hasOwnProperty\.call\(cur, p\)/, 'getOwnPath 必须只读自有属性');
});

/* ---------- 5. 静态服务日志兜底 ---------- */
t('R317-6 静态服务日志发送统一兜底且 500 不重复写响应头', () => {
  /* 锁的是：窗口销毁时 server:log 的 send 抛错落进外层 catch 再对已发送响应 writeHead(500)。 */
  const src = readProject('ipc/static-server.js');
  has(src, /const logReq =/, '缺少统一 logReq');
  assert.strictEqual(countMatches(src, /send\('server:log'/g), 1, 'server:log 只应出现在 logReq 内部一次');
  has(src, /if \(!res\.headersSent\)/, '异常分支必须先判断 headersSent');
  has(src, /allowedOrigins\.add\('http:\/\/127\.0\.0\.1'\)/, '80 端口同源 Origin 必须放行不带端口形式');
  has(src, /allowedOrigins\.add\('http:\/\/localhost'\)/, '80 端口 localhost 同源 Origin 必须放行');
});

/* ---------- 6. 查重模式快照与全局搜索第二次流式 tbody ---------- */
t('R317-7 查重按扫描时模式判定且切换模式清旧结果', () => {
  /* 锁的是：先弱匹配扫描、再切下拉到按内容，弱匹配结果会被当成内容一致而默认勾选删除。 */
  const src = readProject('js/tools/file-tools.js');
  has(src, /scannedMode = modeSel\.value;/, '扫描时必须快照模式');
  has(src, /const isWeakMode = \(\) => scannedMode === 'size' \|\| scannedMode === 'name';/,
    'isWeakMode 必须读 scannedMode 而不是 modeSel.value');
  has(src, /modeSel\.addEventListener\('change'/, '切换匹配模式必须有监听');
  has(src, /groups = \[\];\s*scannedMode = '';\s*resultBox\.innerHTML = '';/, '切换匹配模式必须清空旧结果');
  has(src, /modeSel\.disabled = true;/, '扫描期间应锁住模式选择');
  has(src, /modeSel\.disabled = false;/, '扫描结束应解锁模式选择');
});

t('R317-8 全局搜索清空结果区同步丢弃旧 tbody，流式追加可自愈', () => {
  /* 锁的是：第二次快速扫描的流式行写进已脱离 DOM 的旧 tbody，界面看不到结果。 */
  const src = readProject('js/tools/file-search.js');
  has(src, /if \(resTbody && typeof resTbody\.isConnected === 'boolean' && !resTbody\.isConnected\)\s+resTbody = null;/,
    'renderRows 遇到脱离 DOM 的 resTbody 要重建');
  const qStart = src.indexOf('function startQuick');
  assert.ok(qStart > 0, '找不到 startQuick');
  const qEnd = src.indexOf('quickStopBtn.disabled = false;', qStart);
  const rIdx = src.indexOf('resTbody = null;', qEnd);
  const lbIdx = src.indexOf("listBox.innerHTML = '';", qEnd);
  assert.ok(qEnd > qStart && rIdx > qEnd && lbIdx > rIdx,
    'startQuick 清空 listBox 之前必须同步 resTbody = null');
  const dStart = src.indexOf('async function doSearch');
  const mSeq = src.slice(dStart).match(/quickRunSeq\+\+;\s+stopQuick\(\);/);
  const dSeq = mSeq ? dStart + mSeq.index : -1;
  const dIdx = src.indexOf('resTbody = null;', dSeq);
  assert.ok(dStart > 0 && dSeq > dStart && dIdx > dSeq && dIdx - dSeq < 200, 'doSearch 也应显式清 resTbody');
});

/* ---------- 7. 文件列表异步删除不按旧下标删错 ---------- */
t('R317-9 fileList 异步移除按对象重新定位，清空按快照确认', () => {
  /* 锁的是：异步确认期间列表增删/重排后仍按旧下标 splice，删错另一项。 */
  const src = readProject('js/ui.js');
  has(src, /const idx = items\.indexOf\(item\);/, 'removeAt 必须按对象重新查下标');
  lacks(sliceFunction('js/ui.js', 'async function removeAt'), /items\.splice\(i, 1\)/, 'removeAt 不能再按旧下标 splice');
  has(src, /const snapshot = items\.slice\(\);/, 'clearAll 必须按快照遍历');
  has(src, /TT\('list\.removePrefix'/, '移除按钮 aria 应走翻译');
  has(src, /TT\('list\.remove'/, '移除按钮 title 应走翻译');
  const i18n = readProject('js/i18n.js') + '\n' + readProject('js/i18n-dict.js');
  for (const k of ["'list.remove':", "'list.removePrefix':"]) {
    assert.strictEqual(countMatches(i18n, new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')), 2,
      '中英文词典都要有 ' + k);
  }
});

/* ---------- 8. 异步工具页渲染竞争 + 标签拖拽误触 click ---------- */
t('R317-10 异步工具页在视图切走后不得继续渲染/登记保活', () => {
  /* 锁的是：懒加载/危险能力查询期间用户切走，旧工具仍在游离页上 render 并注册全局副作用。 */
  const src = readProject('js/app.js');
  const fnSrc = sliceFunction('js/app.js', 'async function renderToolPage');
  assert.ok((fnSrc.match(/if \(!page\.isConnected\)\s*return;/g) || []).length >= 2,
    'ensureToolScript 与 dangerLockedCard 两个 await 之后都要检查 page.isConnected');
  has(src, /if \(page\.isConnected && canKeepAlive\(state\.view\)/, '保活登记前必须检查 page.isConnected');
});

t('R317-11 标签拖拽结束后吞掉紧随的误触 click，其它指针 cancel 不打断当前拖拽', () => {
  /* 锁的是：拖出/重排标签松手后浏览器照常派发 click，顺带触发原标签切页。 */
  const src = readProject('js/app.js');
  const fnSrc = sliceFunction('js/tab-drag.js', 'function attachTabDragDelegation');
  has(fnSrc, /bar\.addEventListener\('click', onClickCapture, true\);/, '需要捕获 click 吞误触');
  has(fnSrc, /bar\.removeEventListener\('click', onClickCapture, true\);/, '退订时必须移除 click 监听');
  has(fnSrc, /if \(st\.out \|\| st\.reorder\)\s*swallowClickUntil = Date\.now\(\) \+ 400;/, '拖出/重排后设置吞 click 窗口');
  has(fnSrc, /if \(!dragState \|\| \(e && e\.pointerId !== dragState\.pointerId\)\)\s*return;/,
    'onCancel 需要校验 pointerId');
  assert.strictEqual(src.indexOf('const swallowClickUntil'), -1, 'swallowClickUntil 不能泄漏到模块级');
});

/* ---------- 9. 卡片拖拽 CSS 不能给跟随中的 transform 加过渡 ---------- */
t('R317-12 .tool-card-dragging 不再带 transform 过渡（避免悬浮卡滞后/飞入）', () => {
  /* 锁的是：悬浮卡每次 pointermove 直接改内联 transform，CSS 过渡会让它滞后并从左上角飞入。 */
  const css = readAsset('css/app.css');
  const m = /\.tool-card-dragging\s*\{([\s\S]*?)\}/.exec(css);
  assert.ok(m, '找不到 .tool-card-dragging 规则');
  lacks(m[1], /transition\s*:[^;]*transform/, '.tool-card-dragging 不能有 transform 过渡');
  has(m[1], /transition\s*:\s*box-shadow/, '应只保留 box-shadow 过渡');
});

/* ---------- 10. 更新演练复位单飞标志、入口 opts 容错 ---------- */
t('R317-13 update:apply 演练路径复位 updateApplying，opts=null 不抛 TypeError', () => {
  /* 锁的是：dryRun 成功返回前忘了复位单飞标志，之后真正的更新永远被“正在进行”。 */
  const src = readProject('ipc/update.js');
  has(src, /if \(opts && opts\.dryRun\) \{\s*updateApplying = false;[\s\S]{0,120}return \{ ok: true, dryRun: true/,
    'dryRun 成功返回前必须复位 updateApplying');
  has(src, /handle\(CH\.UPDATE\.APPLY,[\s\S]{0,80}if \(!opts \|\| typeof opts !== 'object'\)\s*opts = \{\};/,
    'UPDATE.APPLY 入口要兜住 opts=null');
});

/* ---------- 11. 弹窗：无控件时焦点落到对话框本体、遮罩只响应主键 ---------- */
t('R317-14 modal 无控件时聚焦对话框本体，右键点遮罩不关闭', () => {
  /* 锁的是：无按钮弹窗焦点留在遮罩后的控件上；右键点遮罩也会误关对话框。 */
  const src = readProject('js/ui.js');
  has(src, /if \(firstBtn\)\s*firstBtn\.focus\(\);\s*else\s*m\.focus\(\);/, '无控件时焦点必须进入对话框');
  has(src, /\(e\.button === undefined \|\| e\.button === 0\) && e\.target === mask/, '遮罩只应响应主键 mousedown');
});

/* ---------- 12. 哈希页：文件与文本在飞计算防旧结果覆盖 ---------- */
t('R317-15 哈希页同路径重算/移除与文本连续输入都带序号防旧响应覆盖', () => {
  /* 锁的是：两次流式哈希并发时旧响应后到覆盖新摘要；清空文本后旧文本结果被追加上屏。 */
  const src = readProject('js/tools/hash.js');
  has(src, /const hashSeq = new Map\(\);/, '需要按路径记录序号');
  has(src, /hashSeq\.set\(k, \(hashSeq\.get\(k\) \|\| 0\) \+ 1\);/, '移出列表要让在飞结果作废');
  assert.ok(countMatches(src, /if \(hashSeq\.get\(p\) !== seq\) \{\s*unsub\(\);\s*return;\s*\}/g) >= 2,
    '文件哈希成功/失败返回都要校验序号并退订进度监听');
  has(src, /const seq = \+\+textSeq;/, '文本哈希需要递增序号');
  assert.ok(countMatches(src, /if \(seq !== textSeq\)\s*return;/g) >= 2, '文本哈希返回前要校验序号');
});

done();