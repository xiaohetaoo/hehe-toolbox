'use strict';
/* R250 夜间扩大范围审查的修复回归。
 *
 * 覆盖：
 *   - 笔记 PDF 导出的 HTML 净化加固（style/斜杠事件属性/实体编码协议）
 *   - 静态文件服务的根目录校验与只读方法限制
 *   - 剪贴板历史页轮询代数、载入竞态、暂停提示与空剪贴板复位（源码结构锁）
 *   - 每日定时任务的提前触发双发防护（源码结构锁）
 *   - HTML 实体还原的 `</textarea` 中和、spawnChecked 定时器清理
 *   - 本轮视觉对比度统一（文字色档）
 *
 * 源码统一用 readTree 读取，不增加维护性棘轮的 readSrc 计数。
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const { t, done, readTree, readMain } = require('./lib/harness');

const IPC = readTree('ipc');
const LIB = readTree('lib');
const JS = readTree('js');
const TOOLS = readTree('js/tools');
const MEDIA = readTree('js/tools/media');
const MAIN = readMain();

function extractFn(src, name) {
  const m = new RegExp('function ' + name + '[\\s\\S]*?\\n\\}').exec(src);
  assert.ok(m, '找不到函数体：' + name);
  return new Function(m[0] + '; return ' + name + ';')();
}

t('R250-01 笔记导出净化覆盖 style/斜杠事件属性/实体编码协议', () => {
  const fn = extractFn(IPC, 'sanitizeNoteHtml');
  /* 锁的是：注释承诺剥 style 整块但实现漏了，样式块会进入离屏 PDF 文档。 */
  assert.ok(!/<style/i.test(fn('<style>body{background:url(x)}</style><p>ok</p>')), 'style 块没被剥掉');
  /* 锁的是：原事件属性正则只认空白前缀，<svg/onload=...> 可以绕过。 */
  assert.ok(!/onload/i.test(fn('<svg/onload=alert(1)>')), '斜杠前缀事件属性没被剥掉');
  /* 锁的是：属性匹配没有跳过普通引号值，会误改正文或 URL 参数中的文本。 */
  assert.strictEqual(fn('<h1>标题</h1><p>正文</p>'), '<h1>标题</h1><p>正文</p>');
  assert.strictEqual(fn('<a href="https://a.b/online=1" title="a > b">x</a>'),
    '<a href="https://a.b/online=1" title="a > b">x</a>');
  assert.strictEqual(fn('<div title=" onload=x">t</div>'), '<div title=" onload=x">t</div>');
  /* 锁的是：协议检测只看字面值，HTML 实体或空白拆分可以绕过 javascript: 拦截。 */
  assert.ok(!/javascript/i.test(fn('<a href="java&#x73;cript:alert(1)">x</a>')), '数字实体编码的 javascript: 没被拦');
  assert.ok(!/javascript/i.test(fn('<a href="javascript&colon;alert(1)">x</a>')), '&colon; 编码的 javascript: 没被拦');
  assert.ok(!/javascript/i.test(fn('<a href="java&Tab;script:alert(1)">x</a>')), '&Tab; 编码的 javascript: 没被拦');
  /* 锁的是：无引号属性里的实体编码协议也能绕过字面检测。 */
  assert.ok(!/javascript/i.test(fn('<a href=java&#x73;cript:alert(1)>x</a>')), '无引号实体的 javascript: 没被拦');
  /* 锁的是：data:text/html 链接会把离屏文档引向可执行 HTML。 */
  assert.ok(!/data:text\/html/i.test(fn('<a href="data:text/html,<script>1</script>">x</a>')), 'data:text/html 没被拦');
  /* 锁的是：净化不能误伤正常的 mailto/https 链接。 */
  assert.ok(/mailto/.test(fn('<a href="mailto:a@b.c">m</a>')), '正常 mailto 被误删');
  assert.ok(/https:\/\/x\/y\.png/.test(fn('<img src="https://x/y.png">')), '正常图片地址被误删');
});

t('R250-02 静态服务拒绝空/相对/不存在根目录，并限制只读方法', async () => {
  const handlers = {};
  require('../ipc/static-server')({
    handle: (ch, fn) => { handlers[ch] = fn; },
    send: () => {},
  });
  const CH = require('../lib/channels').CHANNELS;
  const start = (root, port) => Promise.resolve(handlers[CH.SERVER.START]({}, root, port));
  /* 锁的是：空串会把 path.resolve('') 解析成当前工作目录，把应用目录当站点根公开。 */
  await assert.rejects(() => start('', 18991), /请先选择网站根目录/);
  await assert.rejects(() => start('   ', 18991), /请先选择网站根目录/);
  /* 锁的是：相对路径会随启动目录漂移，必须要求绝对目录。 */
  await assert.rejects(() => start('relative\\site', 18991), /绝对路径/);
  /* 锁的是：不存在的根目录不应起一个全 404 的服务。 */
  const missing = path.join(os.tmpdir(), 'hehe-no-such-root-' + process.pid + '-' + Date.now());
  await assert.rejects(() => start(missing, 18991), /不存在或不是文件夹/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-static-r250-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<h1>hi</h1>');
  const port = await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const p = probe.address().port;
      probe.close(() => resolve(p));
    });
  });
  const req = (method, urlPath) => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: urlPath, method, headers: { Connection: 'close' } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    r.on('error', reject);
    r.end();
  });
  try {
    const started = await start(dir, port);
    assert.strictEqual(started.port, port);
    const g = await req('GET', '/');
    assert.strictEqual(g.status, 200);
    assert.strictEqual(g.body, '<h1>hi</h1>');
    /* 锁的是：HEAD 应只返回头，且不能因为未处理 HEAD 而一直挂起连接。 */
    const h = await req('HEAD', '/');
    assert.strictEqual(h.status, 200);
    assert.strictEqual(h.body, '');
    assert.strictEqual(String(h.headers['content-length']), String(Buffer.byteLength('<h1>hi</h1>')));
    /* 锁的是：静态站点只读，POST 等方法不能仍然返回文件内容。 */
    const p = await req('POST', '/');
    assert.strictEqual(p.status, 405);
    assert.strictEqual(p.headers.allow, 'GET, HEAD');
    /* 锁的是：路径逃逸防护仍在。 */
    const esc = await req('GET', '/..%2f..%2fwindows%2fwin.ini');
    assert.ok(esc.status === 403 || esc.status === 404, '越界请求没有被拒绝：' + esc.status);
  } finally {
    try { handlers[CH.SERVER.STOP]({}); } catch (e) {}
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
  }
});

t('R250-03 剪贴板历史页防止载入/轮询竞态与重复轮询', () => {
  /* 锁的是：首次 load 还没回来就打开开关并捕获条目，load 返回后旧数组把新条目覆盖；
   * 以及快速关开开关时旧 poll 返回后再挂第二个定时器，形成双轮询。 */
  assert.ok(/const my = \+\+watchGen;/.test(TOOLS), '缺少轮询代数');
  /* 锁的是：watchSw 没有等 load 完成再启动 poll。 */
  assert.ok(/if \(loadDone\)\s+start\(\);\s*else\s+loadPromise\.then\(start\);/.test(TOOLS), '轮询未等待首次载入完成');
  /* 锁的是：旧代 poll 恢复后未在读写前后复查代数。 */
  assert.ok(/if \(!watching \|\| my !== watchGen\)\s+return;/.test(TOOLS), 'poll 缺少代数复查');
  assert.ok(/if \(my !== watchGen\)\s+return;\s+if \(!watching\) \{\s+timer = null;\s+return;\s+\}/.test(TOOLS), 'poll 收尾未按代数退出');
  /* 锁的是：load 的读取结果会覆盖加载期间用户「清空历史」的结果。 */
  assert.ok(/if \(historyVersion !== startVersion\)\s+return;/.test(TOOLS), 'load 未防护清空竞态');
  assert.ok(/if \(myVersion !== historyVersion\)\s+return 0;/.test(TOOLS), '敏感清理未防护清空竞态');
  /* 锁的是：poll 在 trimHistory / 图片落盘的 await 期间用户清空历史，
   * 旧数组被写回磁盘 —— 清空的记录整批复活（且图片已被删成坏图）。 */
  assert.ok(/const pollVersion = historyVersion;/.test(TOOLS), 'poll 未记录历史代');
  assert.ok(/if \(pollVersion === historyVersion\) \{/.test(TOOLS), '文本捕获未防护清空竞态');
  /* 锁的是：图片落盘的 await 期间用户清空历史，旧条目仍被写回。 */
  assert.ok(/pollVersion !== historyVersion/.test(TOOLS), '图片落盘未防护清空竞态');
  /* 锁的是：敏感开关异步读回不检查用户已拨动，旧值会覆盖刚做的选择。 */
  assert.ok(/if \(sensitiveTouched\)\s+return;/.test(TOOLS) && /sensitiveTouched = true;/.test(TOOLS), '敏感开关缺少用户操作守卫');
  /* 锁的是：剪贴板被清空后 lastClip 不复位，重新复制同一内容不会被记录。 */
  assert.ok(/else if \(!img\)/.test(TOOLS) && /lastClip = '';/.test(TOOLS), '清空后未复位 lastClip');
  /* 锁的是：首次打开页面时暂停提示在异步读取前被跳过，界面不给任何提示。 */
  assert.ok(/pausedHint\.hidden = !window\.__clipPaused/.test(TOOLS), '暂停提示未随状态刷新');
  assert.ok(/pausedHint\.hidden = !window\.__clipPaused/.test(JS + TOOLS), '暂停提示缺少初始化');
});

t('R250-04 每日定时任务提前触发不会同日双发', () => {
  /* 锁的是：Node 定时器可能早 1ms 触发，schedFire 后重挂看到 next > now 又排 1ms，
   * 同一天连弹两次提醒。 */
  assert.ok(/isRefire && next\.getTime\(\) - now\.getTime\(\) < 2000/.test(IPC),
    'daily 重挂缺少提前触发保护');
});

t('R250-05 HTML 实体还原中和 </textarea、spawnChecked 清理超时定时器', () => {
  /* 锁的是：HTML 实体还原没有中和 </textarea。 */
  assert.ok(/t\.replace\(\/<\\\/\(textarea\)\/gi/.test(TOOLS),
    'HTML 实体还原没有中和 </textarea');
  /* 锁的是：Base64 解码用了非严格 TextDecoder，GBK/二进制被静默替换成乱码。 */
  assert.ok(/bytesToUtf8Strict\(decodeBase64ToBytes\(text\)\)/.test(LIB),
    'Base64 解码没有使用严格 UTF-8 解码');
  /* 锁的是：Chromium 严格解码报错不含 utf-8 字样，归因分支必须认 not valid。 */
  assert.ok(/不是合法的 UTF-8\|UTF-8\|not valid\|EncodingError/.test(LIB),
    'Base64 UTF-8 归因分支未匹配 Chromium 报错');
  /* 锁的是：spawnChecked 的 1.2s 超时兜底在 settle 后不清理，留下一枚悬挂定时器。 */
  assert.ok(/function spawnChecked[\s\S]*?clearTimeout\(timer\)[\s\S]*?\n\}/.test(LIB),
    'spawnChecked 未清理定时器');
});

t('R250-06 本轮视觉文字色统一使用 *-text 档位', () => {
  /* 锁的是：热键录制框用了未定义的 --accent（绿色 fallback），与蓝色主题不统一。 */
  assert.ok(!/--accent,\s*#0a7/.test(LIB), '设置页仍在使用未定义的 --accent');
  assert.ok(/hkBox\.style\.color = 'var\(--primary-text\)'/.test(LIB), '设置页热键提示色未改到 primary-text');
  /* 锁的是：目录搬家状态图标把原色 --success/--danger 当文字色，对比度不足。 */
  assert.ok(!/ok: 'var\(--success, #00b42a\)', fail: 'var\(--danger, #f53f3f\)'/.test(TOOLS), '目录搬家仍把原色当文字色');
  assert.ok(/ok: 'var\(--success-text\)', fail: 'var\(--danger-text\)'/.test(TOOLS), '目录搬家状态色未统一');
  /* 锁的是：JSON 树折叠箭头用 --primary 当文字色。 */
  assert.ok(!/color: 'var\(--primary\)', display: 'inline-flex'/.test(TOOLS), 'JSON 树箭头仍用原色');
});

t('R250-07 清理旧备份不把 trash 计入保留名额；浏览器 Worker 异常释放定时器', async () => {
  const FR = require('../lib/factory-reset');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-fr-prune-'));
  try {
    const mk = (name, tSec) => {
      const d = path.join(root, name);
      fs.mkdirSync(d);
      const when = new Date(1700000000000 + tSec * 1000);
      fs.utimesSync(d, when, when);
      return d;
    };
    const oldB = mk(FR.BACKUP_PREFIX + '20260101-000001', 1);
    const newB = mk(FR.BACKUP_PREFIX + '20260102-000002', 2);
    const trashB = mk(FR.BACKUP_PREFIX + '20260103-000003' + FR.TRASH_MARK + '1-abcd', 3);
    /* 锁的是：pruneBackups 曾把 trash 残留当成正常备份占名额，导致实际备份少留一份。 */
    const r1 = FR.pruneBackups(root, 2);
    assert.deepStrictEqual(r1.removed, [], 'trash 目录占用了正常备份的保留名额');
    assert.ok(fs.existsSync(oldB) && fs.existsSync(newB), '两份正常备份应都保留');
    assert.ok(fs.existsSync(trashB), 'pruneBackups 不应处理 trash（由 cleanupTrash 负责）');
    const r2 = FR.pruneBackups(root, 1);
    assert.ok(!fs.existsSync(oldB), '超过名额的旧备份没删掉：' + JSON.stringify(r2));
    assert.ok(fs.existsSync(newB), '最新备份被误删');
    const userLike = path.join(root, 'notes' + FR.TRASH_MARK + 'notes.txt');
    const ownTrash = path.join(root, 'notes' + FR.TRASH_MARK + '1-abcd');
    fs.mkdirSync(userLike); fs.mkdirSync(ownTrash);
    const ct = FR.cleanupTrash(root);
    /* 锁的是：cleanupTrash 只要名字含 mark 就删，用户自建 notes.factory-reset-trash-notes.txt 会被误删。 */
    assert.ok(fs.existsSync(userLike), '用户自建的同前缀文件被 cleanupTrash 误删');
    assert.ok(!fs.existsSync(ownTrash), '本应用产生的 trash 残留未清掉：' + JSON.stringify(ct));
  } finally {
    try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) {}
  }

  const RW = require('../lib/regex-worker');
  const G = global;
  const saved = {
    Worker: G.Worker, Blob: G.Blob, URL: G.URL,
    setTimeout: G.setTimeout, clearTimeout: G.clearTimeout,
  };
  try {
    const timerId = { fake: true };
    let timerCleared = false, revoked = 0;
    G.Worker = class { postMessage() { throw new Error('post boom'); } terminate() {} };
    G.Blob = class { constructor(parts) { this.parts = parts; } };
    G.URL = { createObjectURL: () => 'blob:fake', revokeObjectURL: () => { revoked++; } };
    G.setTimeout = () => timerId;
    G.clearTimeout = (id) => { if (id === timerId) timerCleared = true; };
    const out = await RW.run('a', '', 'x', { timeoutMs: 100 });
    assert.strictEqual(out.ok, false, 'postMessage 抛错应返回失败结果');
    assert.ok(/post boom/.test(out.err || ''), '未保留原始错误：' + out.err);
    /* 锁的是：浏览器路径 postMessage 抛错后 finish 没清 setTimeout，留下悬挂定时器与未释放 Blob URL。 */
    assert.strictEqual(timerCleared, true, 'postMessage 抛错后超时定时器未清理');
    assert.strictEqual(revoked, 1, 'Blob URL 未释放');
  } finally {
    for (const k of Object.keys(saved)) G[k] = saved[k];
  }
});

t('R250-08 交接队列竞态、多格式剪贴板图与路由顺序一致', () => {
  /* 锁的是：输入中转站自动读剪贴板的迟到响应会覆盖关闭/重开后的面板状态（R260 起手动按钮同样走代数守卫）。 */
  assert.ok(JS.includes('const myGen = (opts && opts.gen !== undefined) ? opts.gen : hubGen;') && /if \(myGen !== hubGen\)\s+return;/.test(JS), '输入中转站缺少代数校验');
  /* 锁的是：面板 Esc 关闭不走 close()，必须同样让在飞结果失效。 */
  assert.ok(JS.includes('onClose: () => { hubGen++; modal = null; }'), '输入中转站 Esc 关闭未递增代数');
  /* 锁的是：剪贴板动作面板数字键按下标取 action，与跳过未知 id 后的按钮顺序不一致。 */
  assert.ok(JS.includes('const id = n >= 1 && n <= 9 ? shownIds[n - 1] : null;'), '数字键未按实际渲染顺序执行');
  /* 锁的是：实际渲染的动作顺序必须记录下来供数字键使用。 */
  assert.ok(JS.includes('shownIds.push(id);'), '未记录实际渲染的动作顺序');
  /* 锁的是：拖入多扩展名文件时选择面板按 toasts/候选顺序走键盘，和分组显示顺序不一致。 */
  assert.ok(JS.includes('const shownIds = [...listWrap.querySelectorAll(\'.drop-pick-row\')]'), '拖入面板键盘未按显示顺序');
  assert.ok(/if \(shownIds\.length && !shownIds\.includes\(selected\)\)\s+selected = shownIds\[0\];/.test(JS), '拖入面板初始高亮可能不在列表里');
  /* 锁的是：打开工具失败后挂起队列未清，1.5 秒后兜底提示会矛盾。 */
  assert.ok(/try \{\s*window\.__pendingDrop = null;\s*\}\s*catch \(e2\)\s*\{\s*\}/.test(JS), '打开工具失败后未清掉待处理拖入队列');
  /* 锁的是：CLIP.SAVE_IMAGE 允许 jpeg/webp/gif 却统一写 .png。 */
  assert.ok(IPC.includes("const ext = mime === 'jpeg' ? 'jpg' : mime"), 'SAVE_IMAGE 未按 MIME 选扩展名');
  assert.ok(IPC.includes('png|jpe?g|webp|gif'), '删除守卫未覆盖 jpeg/webp/gif');
  /* 锁的是：退出清理与启动孤图清扫必须与删除守卫同样覆盖多格式。 */
  assert.ok(LIB.includes('png|jpe?g|webp|gif'), '退出清理守卫未覆盖 jpeg/webp/gif');
  assert.ok(MAIN.includes('png|jpe?g|webp|gif'), '启动孤图清扫未覆盖 jpeg/webp/gif');
  /* 锁的是：剪贴板历史渲染把 MIME 写死 image/png，多格式文件会按错误 MIME 解码。 */
  assert.ok(TOOLS.includes('function fileDataUrl'), '剪贴板历史未按后缀回填 data URL MIME');
  assert.ok(TOOLS.includes("return 'data:' + mime + ';base64,' + b64;"), '剪贴板历史 data URL 仍写死 MIME');
  /* 锁的是：媒体工具读图把 data URL 写死 data:image;base64（缺合法 subtype），后两位是新的统一入口。 */
  assert.ok(MEDIA.includes('function imgDataUrl'), '媒体读图缺少统一 MIME 映射');
  assert.ok(TOOLS.includes('window.MediaShared.imgDataUrl(path, r.b64)'), '目标体积工具仍使用无 subtype 的 data URL');
  /* 锁的是：反馈诊断系统行没传 arch，平台信息不完整。 */
  assert.ok(IPC.includes('arch: process.arch'), 'APP.GET_INFO 未返回 process.arch');
  assert.ok(TOOLS.includes('arch: info && info.arch'), '反馈页未把 arch 传入诊断报告');
  /* 锁的是：软件库检测失败后把结果当空对象，整页伪装成「全部未安装」。 */
  assert.ok(TOOLS.includes('let failed = false;') && /failed\s*\?\s*(?:'检测失败'|T\('检测失败'\))/.test(TOOLS), '软件库检测失败未与未安装区分');
  /* 锁的是：录屏页恢复旧偏好时不检查用户是否改动，迟到响应会覆盖选择并触发 camOn。 */
  assert.ok(/if \(prefsTouched\)\s+return;/.test(MEDIA) && /if \(!disposed\)\s+camOn\(\);/.test(MEDIA), '录屏偏好恢复缺少用户改动/离页守卫');
  /* 锁的是：节日纪念日写盘未串行、初始化读回覆盖用户刚做的改动、并发重绘重复塞行。 */
  assert.ok(TOOLS.includes('const run = listChain.then(async () => {') && TOOLS.includes('if (!enabledTouched) {')
    && /if \(my !== upcomingSeq\)\s+return;/.test(TOOLS), '节日纪念日缺少写盘串行或初始化/重绘竞态守卫');
  /* 锁的是：窗口布局刷新不裁剪已关闭窗口的 hwnd，apply 边 await 边读实时选中项/布局。 */
  assert.ok(TOOLS.includes('chosen = chosen.filter((hw) => live.has(hw));') && TOOLS.includes('const targets = chosen.slice();'),
    '窗口布局缺少失效句柄裁剪或 apply 快照');
  /* 锁的是：工具链并发保存乱序覆盖、首次读盘回来把「新建」的链条盖掉。 */
  assert.ok(TOOLS.includes('let saveQueue = Promise.resolve(true);') && /if \(initDone\)\s*await initDone;/.test(TOOLS),
    '工具链保存未串行或新建未等待首次读盘');
  /* 锁的是：权限修复在换目标/离页后仍用旧响应写 DOM，修复中也不锁目标选择。 */
  assert.ok(/if \(my !== opSeq \|\| state\.target !== target \|\| !pageAlive\)\s+return;/.test(TOOLS)
    && TOOLS.includes("window.registerPageLifecycle('acl-repair'"), '权限修复缺少操作代数/页面存活守卫');
  /* 锁的是：批量图片处理/水印/OCR 在循环里实时读参数控件，同批前后文件参数漂移。 */
  assert.ok(MEDIA.includes('scaleOpt: Math.min(500') && MEDIA.includes('rotOpt: parseInt(rotateSel.value)')
    && MEDIA.includes('const runLang = langSel.value;') && MEDIA.includes('text: textIn.value,'),
    '批量媒体工具缺少开跑参数快照');
  /* 锁的是：PDF 水印与文字提取在 await 之后实时读输入框，加载期间编辑会让前后页参数不一致。 */
  assert.ok(TOOLS.includes('const wmModeVal = wmMode.value;') && TOOLS.includes('const rangeVal = pageRange.value;'),
    'PDF 水印/文字提取缺少开跑参数快照');
  /* 锁的是：占用解锁/扫描的旧响应在换选择或重扫后写回新页面。 */
  assert.ok(TOOLS.includes('const my = state.seq;') && TOOLS.includes('function unlockStillActive(my, warnOnSeqChange)')
    && TOOLS.includes('return resultBox.isConnected;') && TOOLS.includes('let unlocking = false;'), '文件占用解锁缺少代数/快照/并发守卫');
  /* 锁的是：解锁页离开后 confirm 返回或主进程完成时仍弹全局 toast、把已离开页面的提示打到新页面。 */
  assert.ok(/if \(warnOnSeqChange\)\s+toast\('页面状态已变化，已取消本次解锁', 'warn'\);/.test(TOOLS)
    && /if \(!unlockStillActive\(my, false\)\)\s+return;\s+toastUnlockSummary\(r\);/.test(TOOLS),
    '解锁页离页后仍会弹过期 toast');
  /* 锁的是：内容搜索与快扫必须带请求 token 过滤旧任务收尾事件。 */
  assert.ok(TOOLS.includes('d.csToken === String(runToken)') && TOOLS.includes('d.qsToken === String(runToken)')
    && IPC.includes('csToken ? { id, csToken, ...payload }'), '内容搜索/快扫缺少旧任务事件过滤 token');
  /* 锁的是：office PDF 合并/提取/拆分/旋转与图片转 PDF 在长加载期间实时读选择列表与参数，且未锁选择器。 */
  assert.ok(TOOLS.includes('const files = picker.paths.slice();') && TOOLS.includes('const rangeVal = pageIn.value;')
    && TOOLS.includes('const file = picker.paths[0];') && TOOLS.includes('finally {')
    && TOOLS.includes('picker.setLocked(false);'),
    'office PDF 长任务缺少文件/参数快照或选择器锁');
  /* 锁的是：软件库重检与反馈诊断重新采集的并发响应会互相覆盖并让按钮复位错位。 */
  assert.ok(TOOLS.includes('let detectSeq = 0;') && /if \(my !== detectSeq\)\s*return;/.test(TOOLS)
    && TOOLS.includes('let gatherSeq = 0;') && /if \(my !== gatherSeq\)\s*return;/.test(TOOLS),
    '软件库/反馈页缺少异步代数守卫');
  /* 锁的是：阻塞式长任务（FFmpeg 转码/压制/裁剪/目标体积、环境安装）在登记句柄后先广播 accepted 事件，否则探测/校验期间取不到 jobId，取消只能改界面杀不掉进程。 */
  assert.strictEqual((IPC.match(/stage: 'accepted'/g) || []).length, 5,
    '阻塞式长任务未在登记句柄后立即广播 accepted 事件');
  /* 锁的是：取消/离页时 jobId 尚未随 accepted 到达，订阅被提前退订导致主进程任务无人可杀。 */
  assert.ok(/if \(token !== convRunSeq\) \{\s*handleStaleConvEvent\(jid, unsubFn\);\s*return;\s*\}/.test(MEDIA)
    && MEDIA.includes('function handleStaleConvEvent') && MEDIA.includes('if (runToken !== pressRunSeq) {')
    && MEDIA.includes('if (token !== trimRunSeq) {') && TOOLS.includes('if (runToken !== targetRunSeq) {')
    && TOOLS.includes('invoke(Channels.CHANNELS.JOB.KILL, jid)')
    && /if \(canceled\) \{\s+invoke\(Channels\.CHANNELS\.JOB\.KILL, runJobId\)/.test(TOOLS)
    && TOOLS.includes('pendingKillEnv = false;'), '取消/离页缺少等待 accepted 后补杀的任务守卫');
  /* 锁的是：设置页软件库/FFmpeg 安装失败分支离页后不得写 detached 节点或弹全局 toast。 */
  assert.ok((LIB.match(/if \(!alive\(\)\)\s*return;/g) || []).length >= 5, '设置页依赖安装失败分支缺少离页存活守卫');
  /* 锁的是：consumePendingClip 把 exts 写死为 png，且未走 routePending 分流。 */
  assert.ok(JS.includes("exts: [m ? m[1].toLowerCase() : 'png']"), 'consumePendingClip 仍把 exts 写死为 png');
  assert.ok(/if \(picker\.routePending\)\s+picker\.routePending\(\);\s+else\s+picker\.consumePendingDrop\(toolId\);/.test(JS),
    'consumePendingClip 未走 routePending 分流');
});

done();
