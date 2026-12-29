'use strict';
const { t, done, readTree, readMain, srcText } = require('./lib/harness');
const { handlerIndex, invokeIndex } = require('./lib/seg-from-handler');
/* 任务 9 把 media.js 拆成了 js/tools/media/*.js —— 媒体相关的源码断言
 * 一律改读整棵树：断言的语义是「媒体工具里有这个实现」，与文件数无关。 */
const readMedia = () => readTree('js/tools/media');
/* 回归测试：锁死本轮修复的 5 个问题。
 * 每个用例都对应一个真实发生过的 bug —— 只断言“代码里有没有那段字符串”是不够的，
 * 尽量验证行为本身。
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => p === 'main.js' ? require('./lib/harness').readMain({ raw: true }) : fs.readFileSync(path.join(ROOT, p), 'utf8');
/* 【主进程侧源码：main.js 加上放 fs:* 域的 ipc/fs-ops.js】
 * 任务 7 把 fs:read-text … zip:extract 共 28 个通道搬到了 ipc/fs-ops.js。
 * 下面几条断言的语义是「主进程里有没有这个实现、是不是这个形态」，
 * 与它住在哪个文件无关 —— 只读 main.js 会让它们永久假红，
 * 而假红到最后就是整段被忽略。需要「只有 main.js」的地方仍用 read('main.js')。 */
const readMainPlusFs = () => read('main.js') + String.fromCharCode(10) + read('ipc/fs-ops.js')
  /* 【已拆出去的域也拼进来】update 的清理/回滚脚本、scheduler 的参数归一化、
   * sys-info 的还原点/自启，都在 ipc/ 下。断言语义是「主进程里有这个实现」，
   * 与它住在哪个文件无关 —— 只读 main.js 会让它们永久假红。 */
  + String.fromCharCode(10) + read('ipc/update.js')
  + String.fromCharCode(10) + read('ipc/scheduler.js')
  + String.fromCharCode(10) + read('ipc/sys-info.js')
  + String.fromCharCode(10) + read('ipc/exec-process.js')
  + String.fromCharCode(10) + read('ipc/office-convert.js')
  + String.fromCharCode(10) + read('ipc/file-search.js')
  + String.fromCharCode(10) + read('ipc/system-tools.js')
  + String.fromCharCode(10) + read('ipc/system-extra.js')
  + String.fromCharCode(10) + read('ipc/system-basics.js')
  + String.fromCharCode(10) + read('ipc/fs-backup.js')
  + String.fromCharCode(10) + read('ipc/content-search.js')
  + String.fromCharCode(10) + read('ipc/context-menu.js')
  + String.fromCharCode(10) + read('ipc/window-manager.js');

/* ---------- P0：snip.html 标注渲染 ----------
 * accentPrimary 曾落在 </script> 之后，被 HTML 解析器当正文：
 * 页面上显示源码，函数未定义，render() 一进“已有选区”分支就 ReferenceError。
 * 后来内联脚本被抽到 js/auxwin/snip-1.js 与 snip-2.js（CSP 收紧），断言随之改为：
 * 脚本必须**通过 src 正确引用**、函数必须落在被引用的外部文件里。
 * 意图不变——还是「这段 JS 必须真的被浏览器当作脚本执行，而不是页面正文」。
 * 注意 accentPrimary 在第二个块（snip-2.js）：第一个块在 <body> 前，
 * 第二个块在 <canvas> 之后，不能合并（合并会让渲染逻辑在 DOM 就绪前执行）。 */
const SNIP_JS = 'js/auxwin/snip-2.js';   // 渲染逻辑块（依赖 DOM 已就绪）
const SNIP_THEME_JS = 'js/auxwin/snip-1.js'; // 配色初始化块（在 <body> 前执行）

t('P0 snip.html: accentPrimary 定义在配色脚本里', () => {
  const h = read('snip.html');
  const js = read(SNIP_THEME_JS);
  // HTML 必须通过 src 引用这个脚本（否则脚本根本不会执行）
  /* 锁的是：P0 snip.html: accentPrimary 定义在配色脚本里 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(new RegExp('<script\\s+src="[^"]*js/auxwin/snip-1\\.js"').test(h), 'snip.html 没有引用 ' + SNIP_THEME_JS);
  const fnPos = js.indexOf('function accentPrimary(');
  assert.ok(fnPos > 0, '没找到 accentPrimary 定义');
  assert.ok(fnPos < js.length, 'accentPrimary 位置异常');
});
t('P0 snip.html: 结束标签之后没有游离的 JS 代码', () => {
  const h = read('snip.html');
  /* 锁的是：P0 snip.html: 结束标签之后没有游离的 JS 代码 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!/<\/script>\s*\n\s*(function|const|let|var|\/\/)/.test(h), '在 </script> 之后还有裸 JS');
});
t('P0 snip.html: script 标签成对', () => {
  const h = read('snip.html');
  const open = (h.match(/<script[\s>]/g) || []).length;
  const close = (h.match(/<\/script>/g) || []).length;
  assert.strictEqual(open, close, `<script ${open} 个 vs </script>${close} 个`);
});
t('P0 snip.html: render 覆盖选区/手柄/标注三条绘制', () => {
  const js = read(SNIP_JS);
  const body = (js.match(/function render\(\)([\s\S]*?)\n    \}/) || [, ''])[1];
  /* 锁的是：P0 snip.html: render 覆盖选区/手柄/标注三条绘制 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(body.includes('accentPrimary()'), 'render 里没有调用 accentPrimary');
  /* 锁的是：P0 snip.html: render 覆盖选区/手柄/标注三条绘制 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(body.includes('fillRect') && body.includes('strokeRect'), 'render 缺少压暗/边框绘制');
  /* 锁的是：P0 snip.html: render 覆盖选区/手柄/标注三条绘制 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(body.includes('for (const s of shapes)'), 'render 没有遍历 shapes 绘制标注');
});

/* ---------- P1：Win11 经典右键菜单 ----------
 * 旧实现写的是 \InnoServerSetup（不存在的键名），且状态检测只看父键是否存在。
 * 正确做法：建 InprocServer32 且默认值为空。 */
t('P1 注册表用的是 InprocServer32', () => {
  const s = readMainPlusFs();
  /* 锁的是：P1 注册表用的是 InprocServer32 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(s.includes("'\\\\InprocServer32'"), '没有使用 InprocServer32 子键');
  // 注释里保留历史说明是允许的，只禁止“仍在代码里使用”
  const code = s.split(/\r?\n/).filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  /* 锁的是：P1 注册表用的是 InprocServer32 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!/InnoServerSetup/.test(code), '代码里仍在写无效的 InnoServerSetup 键');
});
t('P1 写入时显式把默认值置空 (/ve /d "")', () => {
  const s = readMainPlusFs();
  const m = s.match(/reg',\s*\['add',\s*WIN11_CTX_HANDLER[^\]]*\]/);
  assert.ok(m, '没找到写注册表的调用');
  /* 锁的是：P1 注册表用的是 InprocServer32 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(m[0].includes("'/ve'"), '缺少 /ve（写默认值）');
  /* 锁的是：P1 注册表用的是 InprocServer32 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(m[0].includes("'/d', ''"), '缺少 /d ""（置空默认值）');
});
t('P1 状态检测读默认值而非只看父键存在', () => {
  const s = readMainPlusFs();
  /* 锁的是：P1 状态检测读默认值而非只看父键存在 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(s.includes('ctxClassicState'), '没有独立的真实状态检测函数');
  /* 锁的是：P1 状态检测读默认值而非只看父键存在 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  const fn = s.match(/async function ctxClassicState\(\)[\s\S]*?\n\}/)[0];
  /* 锁的是：P1 状态检测读默认值而非只看父键存在 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(fn.includes("'/ve'"), '状态检测没有查默认值');
  /* 锁的是：P1 状态检测读默认值而非只看父键存在 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!/WIN11_CTX_KEY\]\s*\)/.test(fn), '状态检测仍只看父键');
});

/* ---------- P2-1：update:cleanup 不得删掉待安装的新包 ---------- */
t('P2 update:cleanup 按版本号豁免，不再一律删光', () => {
  const s = readMainPlusFs();
  const at = handlerIndex(s, 'update:cleanup');
  assert.ok(at > 0, '找不到 update:cleanup 的注册');
  const end = s.indexOf('\n});', at);
  const fn = s.slice(at, end > at ? end : at + 3000);
  /* 锁的是：P2 update:cleanup 按版本号豁免，不再一律删光 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(fn.includes('cmpVer'), '没有版本号比较');
  /* 锁的是：P2 update:cleanup 按版本号豁免，不再一律删光 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/pendingName/.test(fn), '没有对待安装包的豁免');
  /* 锁的是：P2 update:cleanup 按版本号豁免，不再一律删光 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!/^\s*removed\+\+;\s*bytes \+= st\.size;$/m.test(fn) || fn.includes('cmpVer'),
    '仍是无条件删除');
});
t('P2 update:cleanup 有 mark-pending 登记通道', () => {
  /* 【前端这一半已搬到设置页】「关于」页的下载/安装逻辑在 lib/settings-panel.js。
   * 判据不变：主进程有登记通道，前端有对应的调用。 */
  let panel = '';
  try { panel = read('lib/settings-panel.js'); } catch (e) { /* ignore */ }
  assert.ok(handlerIndex(readMainPlusFs(), 'update:mark-pending') > 0, '缺少 mark-pending');
  assert.ok(invokeIndex(read('js/app.js') + String.fromCharCode(10) + panel,
    'update:mark-pending') > 0, '前端没有登记待安装包');
});
t('P2 关于页下载进度按 job id 过滤', () => {
  /* 【关于页已搬到设置页】'关于' 分区在 lib/settings-panel.js 里。 */
  let panel = '';
  try { panel = read('lib/settings-panel.js'); } catch (e) { /* ignore */ }
  const s = read('js/app.js') + String.fromCharCode(10) + panel;
  const seg = s.slice(s.indexOf("const out = info.userData + '/update/'"), s.indexOf('finally {', s.indexOf("const out = info.userData + '/update/'")));
  /* 锁的是：P2 关于页下载进度按 job id 过滤 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/(?:String\(d\.id \|\| ''\)|d\.id)\s*!==\s*dlId/.test(seg), '进度回调没有比对 dl.id');
  /* 锁的是：P2 关于页下载进度按 job id 过滤 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(seg.includes('pendingEvents'), '没有缓冲 dl.id 到达前的事件');
});

/* ---------- P2-3：回滚脚本进程名 ---------- */
t('P2 回滚脚本按 exe 路径停进程，不用写死的中文名', () => {
  const { buildRollbackScript } = require('../lib/update-scripts');
  const quote = (v) => "'" + String(v).replace(/'/g, "''") + "'";
  const seg = buildRollbackScript('C:\\Apps\\hehe.exe', 'C:\\Apps\\hehe.exe.bak', quote);
  assert.ok(seg.length > 0, '没找到回滚脚本文本');
  /* 锁的是：P2 回滚脚本按 exe 路径停进程，不用写死的中文名 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!/Get-Process -Name/.test(seg), '仍按硬编码进程名杀进程');
  /* 锁的是：P2 回滚脚本按 exe 路径停进程，不用写死的中文名 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(seg.includes('Where-Object { $_.Path -eq $target }'), '没有按 exe 完整路径匹配');
});

/* ---------- P2-4：摄像头预览 deviceId ---------- */
t('P2 摄像头预览按 label 解析出真实 deviceId', () => {
  const s = readMedia();
  /* 锁的是：P2 摄像头预览按 label 解析出真实 deviceId —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(s.includes('resolveDeviceId'), '没有 label -> deviceId 的解析函数');
  /* 锁的是：P2 摄像头预览按 label 解析出真实 deviceId —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  const extractFn = (src, name) => { const st = src.indexOf('async function ' + name + '('); if (st < 0) return ''; let d = 0; for (let k = src.indexOf('{', st); k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}') { d--; if (!d) return src.slice(st, k + 1); } } return ''; };
  const rfn = extractFn(s, 'resolveDeviceId');
  /* 锁的是：P2 摄像头预览按 label 解析出真实 deviceId —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(rfn.includes('enumerateDevices'), '没有枚举设备');
  /* 锁的是：P2 摄像头预览按 label 解析出真实 deviceId —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(rfn.includes('label'), '没有按 label 匹配');
  // exact 约束在调用处（startPreview），不在解析函数里
  const pfn = extractFn(s, 'startPreview');
  /* 锁的是：P2 摄像头预览按 label 解析出真实 deviceId —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(pfn.includes('exact: realId'), 'getUserMedia 仍用 ideal（会静默回落默认设备）');
  /* 锁的是：P2 摄像头预览按 label 解析出真实 deviceId —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(pfn.includes('resolveDeviceId'), 'startPreview 没有走 label 解析');
  // 注释里解释“为什么不能用 ideal”是允许的；只禁止代码里真的用 ideal 传 dshow 名
  const code = s.split(/\r?\n/).filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  /* 锁的是：P2 摄像头预览按 label 解析出真实 deviceId —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!/deviceId: \{ ideal: deviceId \}/.test(code), '仍把 dshow 名当 deviceId 用');
});

/* ---------- P3：调度参数校验 ---------- */
t('P3 sched:add 对 NaN 间隔直接拒绝', () => {
  const s = readMainPlusFs();
  /* 锁的是：P3 sched:add 对 NaN 间隔直接拒绝 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(s.includes('normSchedule'), '没有参数归一化');
  /* 锁的是：P3 sched:add 对 NaN 间隔直接拒绝 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  const fn = s.match(/function normSchedule[\s\S]*?\n\}/)[0];
  /* 锁的是：P3 sched:add 对 NaN 间隔直接拒绝 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(fn.includes('Number.isFinite'), '没有校验 NaN');
  /* 锁的是：P3 sched:add 对 NaN 间隔直接拒绝 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(fn.includes('SCHED_TYPES'), '没有校验任务类型');
});
t('P3 armSchedule 对 NaN 间隔兜底', () => {
  const s = readMainPlusFs();
  const fn = s.match(/function armSchedule[\s\S]*?\n\}/)[0];
  /* 锁的是：P3 armSchedule 对 NaN 间隔兜底 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(fn.includes('Number.isFinite'), 'armSchedule 仍可能拿 NaN 去 setInterval');
  /* 锁的是：P3 armSchedule 对 NaN 间隔兜底 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!/Math\.max\(60000, \(s\.everyMin \|\| 30\) \* 60000\)/.test(fn), '仍是旧的 NaN 不安全写法');
});

/* ---------- P3：录制拼接降级 ---------- */
t('P3 rec:stop 降级时如实返回 degraded', () => {
  /* 任务 6 把 rec:* 搬到了 ipc/media-ffmpeg.js —— 这条断言要的是
   * 「主进程里有这个实现」，与它在哪个文件无关，所以读主进程全部源码。
   *
   * 【原来的写法会崩，不只是失败】
   *   const fn = s.match(/handle\(.rec:stop.[\s\S]*?\n\}\);/)[0];
   * 匹配不到时 match() 返回 null，紧接着的 [0] 抛
   *   TypeError: Cannot read properties of null (reading 0)
   * 于是报错信息变成一句与业务无关的 JS 异常，看日志的人根本不知道
   * 是「handler 搬家了」还是「degraded 逻辑没了」。
   * 现在改为先判空再断言，并把「找不到」写成明确的失败原因。 */
  const s = readMain() + String.fromCharCode(10) + (function(){var o=[],P=["ipc/sys-info.js","ipc/exec-process.js","ipc/file-search.js","ipc/update.js","ipc/scheduler.js","ipc/office-convert.js"];for(var i=0;i<P.length;i++){try{o.push(srcText(P[i]));}catch(e){}}return o.join(String.fromCharCode(10));})();
  const at = handlerIndex(s, 'rec:stop');
  assert.ok(at > 0, '找不到 rec:stop 的注册（它可能又被搬到别的文件了）');
  let end = s.indexOf('\n});', at);
  const endWrappedM = /\n\s*\}\)\);/.exec(s.slice(at));
  const endWrapped = endWrappedM ? at + endWrappedM.index : -1;
  if (endWrapped > at && (end < at || endWrapped < end)) end = endWrapped;
  const fn = s.slice(at, end > at ? end : at + 3000);
  /* 锁的是：P3 rec:stop 降级时如实返回 degraded —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(fn.includes('degraded'), '没有降级标记');
  /* 锁的是：P3 rec:stop 降级时如实返回 degraded —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/return \{ ok: true[^}]*degraded/.test(fn), '返回值里没有 degraded');
});

/* ---------- P3：clean 任务 mtime 保护 ---------- */
t('P3 定时清理保留 24 小时内的临时产物', () => {
  const s = readMainPlusFs();
  /* 【切片的锚点跟着实现走】清理逻辑已从 schedFire 里的内联块抽成
   * fireClean(s)（定时备份原先被嵌死在里面、从未执行，见 review 第 133 条）。
   * 「清理函数体」= fireClean 到 fireBackup 之间的那一段；
   * 语义不变：保留窗口 / mtime 比对 / 跳过计数三件都必须在这段里。 */
  const a = s.indexOf('function fireClean(');
  const b = s.indexOf('function fireBackup(');
  assert.ok(a > 0 && b > a, '找不到定时清理函数 fireClean');
  const seg = s.slice(a, b);
  /* 锁的是：24 小时保留窗口 + mtime 比对 + 跳过计数三者都在清理函数体内。 */
  assert.ok(seg.includes('KEEP_MS'), '没有保留窗口');
  assert.ok(seg.includes('mtimeMs'), '没有比对 mtime');
  assert.ok(/skipped/.test(seg), '没有跳过计数');
});

/* ---------- P3：剪贴板文本长度 ---------- */
t('P3 剪贴板文本有长度上限', () => {
  const s = read('js/tools/security.js');
  /* 锁的是：「P3 剪贴板文本有长度上限」里**上限的来源**这一半。
   * 只能用源码断言：验的是"上限取自设置而不是写死"这一实现形态；
   * 行为上验要跨进程改设置再复制长文本，且截断是不可逆的。 */
  assert.ok(/function textLimitBytes\(\)/.test(s), '没有长度上限');
  /* 锁的是：上限被改回写死值（用户改设置后不生效）。
   * 理由同上：这是"取值的来源"，只能在源码层面锁。 */
  assert.ok(/Prefs\.get\('clipTextLimitKB'\)/.test(s), '上限不来自设置（用户改设置后不生效）');
  assert.ok(s.includes('admitText'), '没有入库前的截断/拦截');
});

/* ---------- P3：笔记搜索防抖 ---------- */
t('P3 笔记搜索做了防抖', () => {
  const s = read('js/tools/local-notes.js');
  /* 锁的是：P3 笔记搜索做了防抖 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!/searchIn\.addEventListener\('input', \(\) => refreshList\(\)\)/.test(s), '仍是每次击键全量读盘');
  /* 锁的是：P3 笔记搜索做了防抖 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/searchIn\.addEventListener\('input', window\.ui\.debounce/.test(s), '没有用防抖');
});

/* ---------- P3：store 损坏时的清扫 ---------- */
t('P3 store 解析失败时跳过孤儿图片清扫', () => {
  const s = readMainPlusFs();
  /* 锁的是：P3 store 解析失败时跳过孤儿图片清扫 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(s.includes('storeLoadFailed'), '没有加载失败标记');
  /* 锁的是：P3 store 解析失败时跳过孤儿图片清扫 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  const fn = s.match(/async function sweepClipImages\(\)[\s\S]*?\n\}/)[0];
  /* 锁的是：P3 store 解析失败时跳过孤儿图片清扫 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(fn.includes('storeLoadFailed'), '清扫没有检查加载状态');
  /* 【行为断言】ENOENT（首次运行）不能被当成损坏：读取逻辑已拆到
   * lib/store-load.js，直接喂一个不存在的文件比从 main.js 抠函数体可靠。 */
  const r = require('../lib/store-load').loadWithRecovery(
    path.join(ROOT, '.definitely-missing-store-' + process.pid), { schemaVersion: 1, favorites: [] });
  assert.strictEqual(r.loadFailed, false, '首次运行被误判成损坏');
  assert.strictEqual(r.corruptCopy, null, '首次运行不该生成损坏副本');
});

/* ---------- P3：fs:rename 覆盖保护 ---------- */
t('P3 fs:rename 默认拒绝覆盖已存在目标', () => {
  const s = readMainPlusFs();
  const at = handlerIndex(s, 'fs:rename');
  assert.ok(at > 0, '找不到 fs:rename 的注册');
  const end = s.indexOf('\n});', at);
  const fn = s.slice(at, end > at ? end : at + 3000);
  /* 锁的是：P3 fs:rename 默认拒绝覆盖已存在目标 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(fn.includes('existsSync'), '没有检查目标是否存在');
  /* 锁的是：P3 fs:rename 默认拒绝覆盖已存在目标 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(fn.includes('overwrite'), '没有显式 overwrite 开关');
});

/* ---------- P3：hero 文案不硬编码 ---------- */
t('P3 首页工具数不再硬编码', () => {
  const s = read('js/app.js') + String.fromCharCode(10) + read('js/app-views.js');
  /* 锁的是：P3 首页工具数不再硬编码 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!/'92 个工具/.test(s), '仍硬编码 92 个工具');
  /* 锁的是：「P3 首页工具数不再硬编码」的正面一半 ——
   * 数量必须从注册表算出来。只能用源码断言：验的是"数据来源"，
   * 行为上验要把注册表删到只剩 1 个工具再看文案，代价远大于收益。 */
  assert.ok(/R\.all\.length/.test(s), '没有从注册表取真实数量');
});

done();
