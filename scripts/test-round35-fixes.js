'use strict';
/* 第 35 轮回归（五小时深审）：CLI、增量备份、页面内快捷键、任务分级、任务指示器。
 *
 * ============ 这一轮查到的东西（按收益排序的几条）============
 * 1) CSV 解析有两份实现：界面的字符级状态机、CLI 的逐行 split。
 *    后者在「字段里有换行」时切错行 —— 同一份文件两边结果不同。
 * 2) 增量备份靠 mtime 判"没变"，但 fs.copyFile 在 Linux/macOS 上不复制时间戳，
 *    增量会静默退化成全量。
 * 3) 页面内快捷键：切页不清表（旧页的键在新页生效）、判重只比小写原文
 *    （Shift+Ctrl+K 与 Ctrl+Shift+K 都算不同，但只有一个能按到）、
 *    复用回来不重注册（Ctrl+Enter 失效）。
 * 4) 分级表 PREFIX_TIER 只覆盖了一半的任务前缀 —— 哈希/搬家/索引扫描
 *    这些长任务在离页时按 kill 处理。
 * 5) 备份页把「离页判据」用到了「用户点停止」上：点停止不杀任务，
 *    界面却写「已清理」。target-size 反过来把"循环驱动"的任务留着 → 孤儿。
 *
 * 能写成行为测试的都写成行为（parseRows / PageHotkeys），
 * 剩下的只能看源码形态，理由逐条写在断言上方。
 */
const assert = require('assert');
const vm = require('vm');
const { t, readSrc, done } = require('./lib/harness');

/* ---------------- 1. CSV 解析收口到 lib ---------------- */
t('R35-01 parseRows 支持字段内换行（CLI 与界面必须一致）', () => {
  const C = require('../lib/csv-table.js');
  const text = 'a,b\n1,"第一行\n第二行"\n2,z\n';
  const rows = C.parseRows(text, ',');
  assert.strictEqual(rows.length, 3, '带换行的字段被切成了两行：' + JSON.stringify(rows));
  assert.strictEqual(rows[1][1], '第一行\n第二行');
  /* 转义引号、CRLF、整行为空 */
  assert.deepStrictEqual(C.parseRows('a,b\r\n1,"he said ""hi"""\r\n', ','),
    [['a', 'b'], ['1', 'he said "hi"']]);
  assert.deepStrictEqual(C.parseRows('a,b\n\n1,2\n', ','), [['a', 'b'], ['1', '2']]);
  assert.deepStrictEqual(C.parseRows('', ','), []);
  assert.deepStrictEqual(C.parseRows(null, ','), []);
});

t('R35-01b 裸引号不吞行、单字段空引号行不丢', () => {
  const C = require('../lib/csv-table.js');
  /* 锁的是：原状态机在任何位置遇到 `"` 都进引号态 —— 字段里带英寸符号
   * （`12"屏幕`）或在裸引号后直接换行时，后面的逗号与换行被吞进同一个字段，
   * 整行静默消失。行为测试能给（纯函数），所以这里直接跑。 */
  assert.deepStrictEqual(C.parseRows('12"屏幕,ok\n1,2'), [['12"屏幕', 'ok'], ['1', '2']]);
  /* 单字段 `""` 是一行「一个空字符串」，不能被当作空行丢掉 */
  assert.deepStrictEqual(C.parseRows('""'), [['']]);
  assert.deepStrictEqual(C.parseRows('a\n""\nb'), [['a'], [''], ['b']]);
  /* 前导空白的引号字段仍按引号处理（Excel 常见） */
  assert.deepStrictEqual(C.parseRows('a,b\n "x", 2'), [['a', 'b'], ['x', ' 2']]);
  /* 多字符分隔符 */
  assert.deepStrictEqual(C.parseRows('a||b\n1||2', '||'), [['a', 'b'], ['1', '2']]);
});

t('R35-02 界面与 CLI 都调用同一份 parseRows（不再各写一份）', () => {
  const gui = readSrc('js/tools/text-tools.js');
  const cli = readSrc('cli/hehe-cli.js');
  /* 锁的是：text-tools 原来内联一份状态机、CLI 又逐行 split。两份实现的差异
   * 在"字段含换行"时才暴露，行为测试只能测到 lib 那一份，测不到"是否接上了"，
   * 所以这里断言调用点。 */
  assert.ok(/window\.CsvTable\.parseRows\(/.test(gui), '界面的 CSV 解析没有走 lib/csv-table.js');
  /* 锁的是：CLI 那份逐行 split 与界面状态机分叉（同一文件两种结果）；
   * 行为测试只能测 lib，测不到"CLI 是否接上了"，所以看调用点。 */
  assert.ok(/C\.parseRows\(/.test(cli), 'CLI 的 CSV 解析没有走 lib/csv-table.js');
  assert.ok(!/raw\.split\('\\n'\)/.test(cli), 'CLI 还在逐行 split');
});

/* ---------------- 2. 页面内快捷键 ---------------- */
function loadPageHotkeys() {
  const ctx = /** @type {any} */ (vm.createContext({ console }));
  ctx.globalThis = ctx;
  ctx.Hotkey = require('../lib/hotkey.js');
  vm.runInContext(readSrc('js/page-hotkeys.js'), ctx, { filename: 'page-hotkeys.js' });
  return ctx;
}

t('R35-03 同页判重用规范化串：修饰键顺序不同也算撞键', () => {
  const ctx = loadPageHotkeys();
  const { conflicts } = ctx.PageHotkeys.register('demo', [
    { id: 'a', combo: 'Ctrl+Shift+K', label: 'A', run() {} },
    { id: 'b', combo: 'Shift+Ctrl+K', label: 'B', run() {} },
  ]);
  /* 锁的是：matches 会把两种写法认成同一个按键事件，后注册的那条永远按不到。
   * 只比小写原文时这里 conflicts 为空 —— 用户配了键、界面显示着、按下去却是另一个动作。 */
  assert.strictEqual(conflicts.length, 1, '修饰键顺序不同的重复没被识别：' + JSON.stringify(conflicts));
  assert.ok(/b 与 a/.test(conflicts[0]));
});

function keyEv(over) {
  const e = Object.assign({
    key: 'Enter', code: 'Enter', ctrlKey: false, shiftKey: false, altKey: false, metaKey: false,
    target: { tagName: 'DIV' },
    prevented: false,
    preventDefault() { this.prevented = true; },
    stopPropagation() {},
  }, over || {});
  return e;
}

t('R35-04 输入框内 Ctrl+A 要让给文本框，页面动作不抢', () => {
  const ctx = loadPageHotkeys();
  let fired = 0;
  ctx.PageHotkeys.register('demo', [
    { id: 'all', combo: 'Ctrl+A', label: '全选', run() { fired++; } },
  ]);
  const inInput = { tagName: 'INPUT' };
  const e1 = keyEv({ key: 'a', code: 'KeyA', ctrlKey: true, target: inInput });
  /* 锁的是：原来只按"有没有 Ctrl"判断，Ctrl+A 在输入框里被页面动作吃掉，
   * 用户全选不了文件名里的文字。 */
  assert.strictEqual(ctx.PageHotkeys.handleKey(e1), false, '输入框里的 Ctrl+A 被页面动作劫持');
  assert.strictEqual(fired, 0);
  /* 不在输入框里时仍然要吃这个键（否则全选功能就没了） */
  const e2 = keyEv({ key: 'a', code: 'KeyA', ctrlKey: true, target: { tagName: 'DIV' } });
  assert.strictEqual(ctx.PageHotkeys.handleKey(e2), true);
  assert.strictEqual(fired, 1);
  /* 输入框里带 Ctrl 的"命令键"仍然要生效（Ctrl+Enter 是明确的提交意图） */
  let submitted = 0;
  ctx.PageHotkeys.register('demo2', [
    { id: 'go', combo: 'Ctrl+Enter', label: '开始', run() { submitted++; } },
  ]);
  const e3 = keyEv({ key: 'Enter', code: 'Enter', ctrlKey: true, target: inInput });
  assert.strictEqual(ctx.PageHotkeys.handleKey(e3), true, '输入框里的 Ctrl+Enter 应当生效');
  assert.strictEqual(submitted, 1);
});

t('R35-05 切页要清空页面内快捷键（否则旧页的键在新页生效）', () => {
  const app = readSrc('js/app.js');
  /* 锁的是：PageHotkeys 只有一张全局表，注册在各页 render/onEnter 里。
   * 不清的话离开 A 页后它的 Ctrl+Enter 在任意页面都能启动 A 页的按钮。
   * 行为测试要起整个 app 并模拟切页，成本远超收益；这里锁"清空点存在且
   * 在 renderContent 里、且在复用分支之前"。 */
  const i = app.indexOf('function renderContent()');
  assert.ok(i > 0, '找不到 renderContent');
  const body = app.slice(i, i + 4000);
  const clearAt = body.indexOf('PageHotkeys.clear()');
  assert.ok(clearAt > 0, 'renderContent 里没有清空 PageHotkeys');
  const reuseAt = body.indexOf('keepAlive.has(pageKey)');
  assert.ok(reuseAt === -1 || clearAt < reuseAt, '清空必须发生在复用分支之前');
});

t('R35-06 复用回来的页面要重新注册快捷键', () => {
  const img = readSrc('js/tools/media/img-compress.js');
  const bak = readSrc('js/tools/scheduled-backup.js');
  /* 锁的是：keepalive 复用不重跑 render，只在 onEnter 里复位按钮。
   * 快捷键的注册原来只在 render 里 —— 离开再回来 Ctrl+Enter 就死了。
   * 行为测试需要真实的保活+切页流程，只能锁源码形态：onEnter 里必须有 registerHotkeys()。 */
  const imgEnter = img.slice(img.indexOf('onEnter() {'), img.indexOf('onEnter() {') + 700);
  /* 锁的是：图片页复用回来不重注册 → Ctrl+Enter 静默失效。 */
  assert.ok(/registerHotkeys\(\)/.test(imgEnter), 'img-compress 的 onEnter 没有重注册快捷键');
  const bakEnter = bak.slice(bak.indexOf('onEnter() {'), bak.indexOf('onEnter() {') + 900);
  /* 锁的是：备份页与图片页同一处缺陷（复用回来不重注册 → 快捷键静默失效）。 */
  assert.ok(/registerHotkeys\(\)/.test(bakEnter), 'scheduled-backup 的 onEnter 没有重注册快捷键');
});

/* ---------------- 3. 离页判据不能用在"用户主动停止"上 ---------------- */
t('R35-07 备份的「停止」必须无条件杀任务', () => {
  const src = readSrc('js/tools/scheduled-backup.js');
  /* 锁的是：shouldKillJob 回答的是"离页时该不该杀"，bak 是 bg 档 → 不杀。
   * 它被误用到 stopBackup 里时，用户点停止：任务继续复制，界面写
   * "已停止：已复制的文件已清理"。行为测试要真起一次备份再点停止，
   * 而这轮规定不跑实机，所以锁源码：stopBackup 的函数体里不许出现判据。 */
  const i = src.indexOf('function stopBackup()');
  assert.ok(i > 0, '找不到 stopBackup');
  const body = src.slice(i, i + 900);
  /* 锁的是：判据被误用到"用户点停止"路径（bg 档 → 不杀）→ 点停止无效且界面谎报已清理。 */
  assert.ok(!/shouldKillJob/.test(body), 'stopBackup 还在套用离页判据');
  assert.ok(/invoke\(Channels\.CHANNELS\.JOB\.KILL, curJobId\)/.test(body), 'stopBackup 没有真的 kill');
});

t('R35-08 target-size 离页必须无条件杀（循环驱动型任务不能留）', () => {
  const src = readSrc('js/tools/target-size.js');
  /* 锁的是：试压循环由渲染层驱动，by 离页 canceled=true 后循环自己会退出。
   * 若同时按分级"留着"，IPC 任务就没人跟进 —— 主进程继续写临时文件、
   * 没人收结果、也没人 kill。这是本轮发现的孤儿任务路径。 */
  const i = src.indexOf('onLeave() {');
  assert.ok(i > 0);
  const body = src.slice(i, i + 900);
  /* 锁的是：循环驱动型任务离页被"留着"会变孤儿（循环已退出、IPC 还在写盘）。 */
  assert.ok(!/shouldKillJob/.test(body), 'target-size 的 onLeave 还在套用分级判据');
  assert.ok(/invoke\(Channels\.CHANNELS\.JOB\.KILL, runJobId\)/.test(body), 'onLeave 没有真的 kill');
});

/* ---------------- 4. 任务分级覆盖 ---------------- */
t('R35-09 分级表覆盖全部已登记前缀（长任务不再被误杀）', () => {
  const Q = require('../lib/job-queue.js');
  const src = readSrc('lib/job-id.js');
  /* 锁的是：两张表（任务前缀 / 分级）必须键对齐 —— 漏分级的前缀会退化为离页即杀，
   * 这是"跑了十几分钟的任务看一眼别的工具就没了"的根因。 */
  const block = src.match(/JOB_PREFIXES\s*=\s*\{([\s\S]*?)\n\};/);
  assert.ok(block, '找不到 JOB_PREFIXES');
  const prefixes = [...block[1].matchAll(/^\s{2}([a-z0-9]+):/gm)].map((m) => m[1]);
  const missing = prefixes.filter((p) => !Object.prototype.hasOwnProperty.call(Q.PREFIX_TIER, p));
  assert.deepStrictEqual(missing, [], '没有分级的前缀：' + missing.join(', '));
  assert.ok(Q.continuesOnLeave('job1'), '哈希计算（job）应当离页续跑');
  assert.ok(Q.continuesOnLeave('dirmv1'), '目录搬家应当离页续跑');
  assert.ok(!Q.continuesOnLeave('exec1'), '持续进程（exec）应当离页即停');
});

/* ---------------- 5. 任务指示器的文案要走 i18n ---------------- */
t('R35-10 任务指示器不留硬编码中文', () => {
  const src = readSrc('js/job-indicator.js');
  /* 锁的是：英文模式下顶栏指示器与面板整片中文（后台任务/取消/已运行）。
   * 文案值在 js/i18n.js 里，行为测试要切语言并读 DOM 文本，成本高；
   * 这里只锁"这个文件里不该再有中文字面量"这一条形态。 */
  const zh = src.match(/[\u4e00-\u9fa5]/g) || [];
  assert.deepStrictEqual(zh, [], '还有中文字面量：' + zh.join(''));
  /* 锁的是：英文模式下这块界面整片中文；文案已迁到 js/i18n.js 的 jobs.*。 */
  assert.ok(/i18n\.t\(/.test(src), '没有走 i18n');
});

/* ---------------- 6. PDF 页体积格式统一 ---------------- */
t('R35-11 PDF 页不再自带 fmtBytes（统一走 ui.fmtBytes）', () => {
  const src = readSrc('js/tools/pdf-pages.js');
  /* 锁的是：本页原来自己写 fmtBytes —— 固定两位小数、上限只到 MB，
   * 与文件列表的 ui.fmtBytes（100 以上不带小数、有 GB）并存，
   * 同一个文件在两处显示成不同的数字。 */
  assert.ok(!/function fmtBytes\(/.test(src), 'PDF 页还在自己实现 fmtBytes');
  /* 锁的是：同一文件在 PDF 页与文件列表显示成两个数字（小数位与单位上限都不同）。 */
  assert.ok(/ui\.fmtBytes/.test(src), 'PDF 页没有改用 ui.fmtBytes');
});

/* ---------------- 7. API 错误兜底也跟语言走 ---------------- */
t('R35-12 errText 的兜底建议文案要分中英', () => {
  const src = readSrc('js/api.js');
  /* 锁的是：英文界面下，识别不出的错误是"英文原文 + \n建议：中文"这种混排。 */
  assert.ok(/en2 \? '\\nTip: ' : '\\n建议：'/.test(src), 'errText 的兜底建议仍是中文写死');
});

/* ---------------- 8. 第二轮深审新增（R35 续） ---------------- */

t('R35-13 全量备份不能"先删旧目录再改名"（失败会两份都没）', () => {
  const src = readSrc('ipc/fs-ops.js');
  /* 锁的是：`rm(destRoot) → rename(tmpDir, destRoot)` 这个顺序 —— rm 失败被
   * `.catch(() => {})` 吞掉后 rename 必然因目标非空而失败，随后 catch 又把
   * 刚复制好的 tmpDir 删掉：旧备份删残、新备份也没了。 */
  assert.ok(!/fsp\.rm\(destRoot[^)]*\)[\s\S]{0,120}?fsp\.rename\(tmpDir, destRoot\)/.test(src),
    '还在先删旧备份再改名');
  /* 锁的是：三步换位（旧目录让位 → 新目录上位 → 删旧目录）这个可回退的形态。 */
  assert.ok(/\.hehe-old-/.test(src), '没有给旧备份让位（改名）');
  assert.ok(/rename\(oldDir, destRoot\)/.test(src), '新目录上位失败时没有把旧备份改回去');
});

t('R35-14 用户点「取消下载」必须无条件 kill（不能套离页分级）', () => {
  const src = readSrc('js/tools/net-tools.js');
  const i = src.indexOf('function doCancel()');
  assert.ok(i > 0, '找不到下载器的 doCancel');
  const seg = src.slice(i, i + 800);
  /* 锁的是：下载属 bg 档，shouldKillJob 恒 false —— 点了取消任务还在跑，
   * 界面却写「已取消」并把 jobId 置空（从此谁也停不掉）。 */
  assert.ok(!/shouldKillJob/.test(seg), 'doCancel 又套上了离页判据');
  /* 锁的是：取消函数里必须有真的 kill。 */
  assert.ok(/JOB\.KILL/.test(seg), 'doCancel 里没有 kill');
});

t('R35-15 JSON→CSV 的嵌套值要序列化，不能变 [object Object]', () => {
  const src = readSrc('js/tools/text-tools.js');
  /* 锁的是：单元格值直接 String(v) —— 对象/数组落格成 "[object Object]" / "1,2"。 */
  assert.ok(/typeof v === 'object' \? JSON\.stringify\(v\)/.test(src), '嵌套值还是直接被 String()');
});

t('R35-16 笔记自动保存不弹「是否覆盖」确认框', () => {
  const src = readSrc('js/tools/text-tools.js');
  /* 锁的是：30 秒定时器调的 save() 与手动保存走同一条路径 —— 撞名时弹模态框，
   * 用户没在操作却被打断，不点它内容就一直不落盘。 */
  assert.ok(/save\(\{ auto: true \}\)/.test(src), '自动保存没有走 auto 分支');
  assert.ok(/if \(auto\) \{[\s\S]{0,200}?自动保存已跳过/.test(src), 'auto 分支没有跳过确认并说明');
});

t('R35-17 工具参数记忆只写用户改过的键', () => {
  const src = readSrc('js/app.js');
  const i = src.indexOf('toolParams.');
  assert.ok(i > 0, '找不到参数记忆');
  const seg = src.slice(i, i + 3200);
  /* 锁的是：flush 把页内每个控件都收上去 —— 用户只改一项也会把其余默认值
   * 固化成"用户设置"，此后工具升级的新默认值永远不生效。 */
  assert.ok(/dirty\.add\(key\)/.test(seg), '没有记录"用户改过哪个键"');
  assert.ok(/Object\.assign\(\{\}, savedState\)/.test(seg), '写入前没有合并基线（会清掉其它键）');
});

t('R35-18 首页搜索回车要先落最新输入（防打开旧结果）', () => {
  const src = readSrc('js/app.js');
  /* 锁的是：输入走 90ms 防抖、回车立即取 current[0] —— 手快时打开的是上一轮
   * 搜索的第一项（清空重打后回车，打开的还是上次那个工具）。 */
  assert.ok(/if \(inp\.value !== lastQuery\) renderResults\(\)/.test(src), '回车没有先同步重算');
});

t('R35-19 局域网反查要优先本网段（ARP 表是全机的）', () => {
  const src = readSrc('ipc/net-lan.js');
  /* 锁的是：直接取 arp -a 前 30 行 —— 接过投影/热点留下的条目占满名额，
   * 本网段刚扫到的设备一个都查不到名字，看起来像反查没生效。 */
  assert.ok(/const localArp = arpRows\.filter/.test(src), '没有按本网段过滤 ARP');
  assert.ok(/poolByIp/.test(src) && /for \(const ip of pinged\)/.test(src), '没有优先反查本轮 ping 通的设备');
});

t('R35-20 剪贴板历史缩略图缓存 + 删除时失效', () => {
  const src = readSrc('js/tools/security.js');
  /* 锁的是：render() 对每个图片条目无条件 READ_FILE_B64。render 由 1.2 秒轮询、
   * 置顶/删除、改筛选触发，历史里 30 张图时一次渲染就是 30 次整文件读盘 +
   * base64，界面卡顿；而这些图绝大多数根本没变过。 */
  assert.ok(/const thumbCache = new Map\(\)/.test(src), '没有缩略图缓存');
  /* 锁的是：读回缩略图后必须写进缓存，否则下一次 render 又会重读一遍。 */
  assert.ok(/cacheThumb\(item\.file, du\)/.test(src), '读回缩略图后没有写缓存');
  /* 锁的是：渲染时必须先查缓存再决定要不要 IPC 读盘。 */
  assert.ok(/const cachedThumb = item\.file \? thumbCache\.get\(item\.file\) : null/.test(src), '渲染时没有先查缓存');
  /* 锁的是：文件被删后缓存仍留着 —— 「删除 → 复制图片」还能"成功"，
   * 但磁盘上已经没有这张图了。 */
  assert.ok(/for \(const f of files\) thumbCache\.delete\(f\)/.test(src), '删除历史条目时没有同步清缓存');
  /* 锁的是：缓存无上限 —— 历史上限可调到 1000 条，全缓存会吃掉 GB 级内存。 */
  assert.ok(/THUMB_CACHE_MAX/.test(src), '缓存没有上限保护');
});

t('R35-22 录屏强杀 ffmpeg 必须标降级（否则坏文件报成功）', () => {
  const src = readSrc('ipc/media-ffmpeg.js');
  /* 锁的是：recStopSeg 必须把"是否强杀"带回来 —— ffmpeg 不响应 q 时会被
   * taskkill /f 打死，moov 从未写出（体积非 0、播放器打不开），而它属于
   * "我们让它停的"，exit 监听不会记 recDeath。细节见 ipc 里的长注释。 */
  assert.ok(/const forced = await new Promise/.test(src), 'recStopSeg 没有把"是否强杀"带回来');
  /* 锁的是：强杀那一笔必须落进 recDeath（否则 STOP 看不到发生过强杀）。 */
  assert.ok(/signal: 'taskkill'/.test(src), '强杀没有记进 recDeath');
  /* 锁的是：强杀与"进程自己崩了"共用一句提示 —— 两者用户可采取的行动不同
   * （前者建议试播最后一段，后者是驱动/桌面切换把它踢掉）。 */
  assert.ok(/recDeath\.forced/.test(src), 'STOP 没有区分强杀与中途退出');
  assert.ok(/未响应停止请求/.test(src), '强杀没有独立提示文案');
});

t('R35-23 录屏「停止并保存」返回时若已离页，不许重开摄像头', () => {
  const src = readSrc('js/tools/media/screen-rec.js');
  /* 锁的是：REC.STOP 要真的封装（分段拼接 / 转 GIF，几秒到几十秒）。
   * 用户点完「停止并保存」立刻切页时，cleanup 已经 stopPreview() 并递增
   * recordingRunToken；原来 stop() 的 await 返回后仍会 setControlsLocked(false)
   * 并 startPreview() —— 把刚释放的摄像头重新打开，而页面已离开没人能停它：
   * 指示灯常亮，下次进页面再开一路，旧的 stream 永久拿不回来。
   * 为什么不能用行为断言：要真机开摄像头 + 恰在封装期间切页，E2E 会 SKIP。 */
  /* 锁的是：stop() 必须领录制 token，await 回来才能判断"页面是否已离开"。 */
  assert.ok(/const myToken = recordingRunToken;/.test(src), 'stop() 没有领 token');
  /* 锁的是：离页后必须跳过"归还预览"这一段（否则就是上面那条泄漏）。 */
  assert.ok(/if \(!left\) \{/.test(src), 'stop() 离页后仍会重启摄像头预览');
});

t('R36-01 截帧间隔小于 1 秒要真的生效（不能被静默抬到 1 秒）', () => {
  const src = readSrc('ipc/media-ffmpeg.js');
  /* 锁的是：旧写法 `1 / Math.max(1, everyRaw)` 把 every 夹到 ≥1，
   * 「每 0.5 秒一帧」被当成「每 1 秒一帧」—— 帧数少一半且不报错。 */
  assert.ok(!/Math\.max\(1,\s*everyRaw\)/.test(src), '截帧间隔仍被 Math.max(1, ·) 抬高');
  const at = src.indexOf('const fps = ');
  assert.ok(at > 0, '找不到 fps 计算');
  const line = src.slice(at, src.indexOf('\n', at));
  /* 锁的是：fps 必须由真实间隔反算，并只做上下限夹取（下限防 ffmpeg 报错）。 */
  assert.ok(/1 \/ everyRaw/.test(line) && /Math\.min\(50/.test(line), 'fps 没有按真实间隔反算并夹上限');
});

t('R36-02 重复截帧：本次帧数按 mtime 判，上次的旧帧要清掉', () => {
  const src = readSrc('ipc/media-ffmpeg.js');
  /* 锁的是：只数「集合差」会得到 count=0 而目录里仍有 20 张旧图，
   * 界面数字与真实产物对不上（详见 handler 里的长注释）。 */
  assert.ok(/const startedAt = Date\.now\(\) - 2000/.test(src), '没有记录截帧开始时间');
  assert.ok(/mtimeMs >= startedAt/.test(src), '没有用 mtime 区分本次产物与上次残留');
  /* 锁的是：上次留下、本次没写到的旧帧不能留在产物目录里冒充结果。 */
  assert.ok(/await fsp\.rm\(p, \{ force: true \}\)/.test(src), '旧帧没有被清理');
});

t('R36-03 音频剪辑失败必须清掉半成品（与 TRIM / CONVERT 同口径）', () => {
  const src = readSrc('ipc/media-ffmpeg.js');
  const at = src.indexOf('AUDIO_CUT');
  assert.ok(at > 0, '找不到 AUDIO_CUT');
  const seg = src.slice(at);
  /* 锁的是：失败时 ffmpeg 已按 -y 写了半截输出，留着会被当成「剪好了只是短了」，
   * 播放器里听不出来，转手给别人就暴露。 */
  const failIdx = seg.indexOf('剪辑失败：');
  const rmIdx = seg.indexOf('await fsp.rm(out, { force: true })');
  assert.ok(failIdx > 0, '找不到「剪辑失败」文案');
  assert.ok(rmIdx > 0 && rmIdx < failIdx, 'AUDIO_CUT 失败时没有在抛错前删掉半成品');
});

t('R36-04 水印透明度必须夹在 0.05–1（越界会让 ctx 抛错并整张失败）', () => {
  const src = readSrc('js/tools/media/img-watermark.js');
  /* 锁的是：globalAlpha 超界抛 IndexSizeError，用户只看到"失败 N 张"；
   * 0 也要抬起来，否则水印等于没加却算成功。 */
  assert.ok(/Math\.min\(1, Math\.max\(0\.05/.test(src), 'globalAlpha 没有夹取');
});

t('R36-05 媒体三页：旧一轮的完成/失败文案不许写回复用页面', () => {
  /* 锁的是：取消/切页后 ffmpeg 任务以「已取消」reject，旧实现直接进 catch，
   * 把红字与 toast 印到用户已经切到的页面上。三页都要在 await 之后、
   * 以及 catch 首行判 token。 */
  for (const [file, seq] of [
    ['js/tools/media/av-convert.js', 'convRunSeq'],
    ['js/tools/media/video-trim.js', 'trimRunSeq'],
    ['js/tools/media/video-press.js', 'pressRunSeq'],
  ]) {
    const src = readSrc(file);
    const guard = `runToken !== ${seq}) return;`;
    const hits = src.split(guard).length - 1;
    assert.ok(hits >= 3, file + ' 的 token 守卫不足（改前只有 2 处，缺 await 之后与 catch 首行）');
  }
});

t('R36-06 渲染层持续崩溃必须停止自动重载，并把死窗口销毁', () => {
  const src = readSrc('main.js');
  /* 锁的是：一加载就崩的包会让 reload 无限循环（1.2 秒一轮），
   * 窗口一直闪、CPU 打满、崩溃日志被刷屏。 */
  assert.ok(/CRASH_LOOP_MAX/.test(src), '没有崩溃循环上限');
  assert.ok(/autoReloadTimes\.filter\(\(t\) => now - t < CRASH_LOOP_WINDOW_MS\)/.test(src),
    '没有按时间窗统计自动重载次数');
  /* 锁的是：超限后只留一片白屏 —— 托盘再点「显示主界面」只会 show() 死窗口。 */
  assert.ok(/win\.destroy\(\)/.test(src), '超限后没有销毁死窗口');
  /* 锁的是：新窗口必须重新获得一次自愈机会（否则重建后第一次崩溃就放弃）。 */
  assert.ok(/crashLoopReported = false;/.test(src), '新建窗口没有重置崩溃循环计数');
});

t('R36-07 「保持原格式」对 AAC 源要落到 m4a，不能静默转 mp3', () => {
  const src = readSrc('js/tools/media/audio-cut.js');
  /* 锁的是：AAC → MP3 是两次有损编码，而界面写的是「保持原格式」。 */
  assert.ok(/e === 'aac' \? 'm4a' : 'mp3'/.test(src), 'AAC 源仍被静默转成 mp3');
});

t('R36-08 加密 PDF 必须明确拒绝，不能静默产出空白页', () => {
  const src = readSrc('js/tools/office.js');
  /* 锁的是：ignoreEncryption 只让 pdf-lib 不抛错、并不解密，
   * copyPages/save 得到的是空页或乱码，界面却报「合并完成」。 */
  assert.ok(/function rejectEncrypted\(doc\)/.test(src), '没有加密 PDF 的拦截函数');
  /* 锁的是：四处操作（合并/提取/拆分/旋转）都必须调用它 —— 漏一处就有一条静默路径。 */
  const hits = src.split('rejectEncrypted(').length - 1;
  assert.ok(hits >= 5, '调用点不足 5 处（1 处定义 + 合并/提取/拆分/旋转 4 处）');
});

t('R36-09 剪贴板图片落盘失败不能把 dataURL 塞进 store', () => {
  const src = readSrc('js/tools/security.js');
  /* 锁的是：SAVE_IMAGE 失败时 entry 退回 content=<dataURL>，1~3MB 的截图
   * 进 hehe-data.json；而 load() 只收带 file 的图片条目，下次启动被丢掉。 */
  assert.ok(!/content: img, time: Date\.now\(\)/.test(src), '落盘失败时仍在用 dataURL 兜底入库');
  /* 锁的是：失败必须说一次原因，不能静默丢弃。 */
  assert.ok(/imgSaveWarned/.test(src), '没有图片落盘失败的提示标志');
});

t('R36-10 PDF 页面管理页也要拦加密文档（不只 office.js 那四个操作）', () => {
  const src = readSrc('js/tools/pdf-pages.js');
  /* 锁的是：加密文档能列出页面、能重排，直到「另存为」才产出一份空白 PDF
   * 并 toast 成功 —— 用户拿去打印才发现是空的。 */
  assert.ok(/loaded\.isEncrypted/.test(src), 'loadDoc 没有拦加密文档');
  /* 锁的是：build() 会重新 load 一次，只赌 loadDoc 那道闸不够（状态可被外部改）。 */
  assert.ok(/src\.isEncrypted\) throw new Error/.test(src), 'build() 没有二次拦截');
});

t('R36-11 pdf-plus 的水印与瘦身也要拦加密文档', () => {
  const src = readSrc('js/tools/pdf-plus.js');
  /* 锁的是：加密 PDF 加完水印/瘦身，成品可能整页空白或解不开，界面却全程不报错。 */
  assert.ok(/function assertNotEncrypted\(doc\)/.test(src), '没有加密拦截函数');
  /* 锁的是：水印与瘦身两处 load 后都必须调用（漏一处留一条静默路径）。 */
  const hits = src.split('assertNotEncrypted(doc)').length - 1;
  assert.ok(hits >= 2, '拦截调用点不足 2 处（水印 + 瘦身）');
});

t('R36-12 PDF 提取文字：加密文档要给中文提示', () => {
  const src = readSrc('js/tools/pdf-plus.js');
  /* 锁的是：pdf.js 抛的是 "No password given"，用户不知道要先去取消密码保护。 */
  assert.ok(/PasswordException/.test(src), '没有识别 pdf.js 的密码异常');
});

t('R36-13 空目录清理：扫描中与删除中都不许再删', () => {
  const src = readSrc('js/tools/sys-tools.js');
  /* 锁的是：删除后会立刻重扫，这期间旧 dirs 仍在，连点会让两趟 DELETE_EMPTY
   * 并发，第二趟目标大多已不存在 —— 用户看到一堆看不懂的失败。 */
  assert.ok(/let deleting = false;/.test(src), '没有删除进行中标志');
  assert.ok(/if \(scanningDirs \|\| deleting\) return toast/.test(src), '删除按钮没有防重入');
});

t('R36-14 定时关机：必须先判退出码，再判页面是否还在', () => {
  const src = readSrc('js/tools/sys-tools.js');
  const at = src.indexOf('const code = runRes && typeof runRes.code');
  assert.ok(at > 0, '找不到退出码判断');
  /* 锁的是：先判 pageShown 会把「切走 + 排期失败」记成一条并不存在的计划，
   * 回来看到倒计时在走、点取消还去 /a 一个不存在的计划。 */
  const after = src.slice(at, at + 900);
  const codeIdx = after.indexOf('if (code !== 0)');
  const shownIdx = after.indexOf('if (!pageShown) { mode = confirmMsg');
  assert.ok(codeIdx >= 0 && shownIdx > codeIdx, 'pageShown 判断仍在退出码之前');
});

t('R36-15 工具链：逐文件操作在文件之间要能停', () => {
  const src = readSrc('js/tools/chain.js');
  /* 锁的是：拖 50 张图点开始再切走，后台仍把 50 张全压完（每张读盘+编码+写盘）。 */
  assert.ok(/class ChainStopped/.test(src), '没有专用的停止信号');
  assert.ok(/function checkStop\(ctx\)/.test(src), '没有 checkStop 辅助');
  /* 锁的是：「用户要求停止」不能走进失败分支 —— 否则报告里变成「压缩图片：已停止」。 */
  assert.ok(/e\.isChainStop\) \{[\s\S]{0,120}canceled: true/.test(src), '停止信号没有被单独处理');
  /* 锁的是：压缩/解压/哈希/重命名四个逐文件循环都要检查（漏一个就少一处可停点）。 */
  const hits = src.split('checkStop(ctx)').length - 1;
  assert.ok(hits >= 4, 'checkStop 调用点不足 4 处');
});

t('R36-16 目标体积压缩：音视频的 okCount 不能双计', () => {
  const src = readSrc('js/tools/target-size.js');
  /* 锁的是：主进程既发 done 事件、又在 results 里给结论，两处都 ++
   * 会把压 1 个文件报成「成功 2」「共 2 个」。计数只认 results。 */
  const at = src.indexOf('if (j.done)');
  assert.ok(at > 0, '找不到 done 事件处理');
  const seg = src.slice(at, at + 400);
  /* 锁的是：done 事件处理里 count++ 会让一个文件算两次。 */
  assert.ok(!/okCount\+\+|failCount\+\+/.test(seg), 'done 事件处理里仍在计数（会双计）');
  /* 锁的是：results 分支必须承担计数（它是权威结论）。 */
  const at2 = src.indexOf('for (const item of r.results');
  const seg2 = src.slice(at2, at2 + 1200);
  assert.ok(seg2.includes('okCount++') && seg2.includes('failCount++'), 'results 分支没有计数');
});

t('R36-17 目录搬家失败后不能留一张「进行中」的步骤卡', () => {
  const src = readSrc('js/tools/dir-move.js');
  /* 锁的是：主进程抛错时失败那一步的 stage 事件可能没发出，
   * 卡片永远停在「进行中」，用户以为还在跑。 */
  assert.ok(/for \(const s of state\.steps\) if \(s\.status === 'running'\) s\.status = 'fail'/.test(src),
    '失败后没有把 running 收敛成 fail');
});

t('R36-18 文本批量处理：空分隔符不能退化成「按字符拆」', () => {
  const src = readSrc('js/tools/text-tools.js');
  /* 锁的是：`''.split('')` 把每行拆成单字符，行数暴涨、文本被打碎，
   * 而用户的本意只是把分隔符清空（不想拆分）。 */
  assert.ok(/if \(!realSep\) return toast/.test(src), '空分隔符没有拦下');
  assert.ok(!/l\.split\(sep\.replace/.test(src), '拆分仍在用未校验的分隔符');
});

t('R36-19 便签写盘失败必须说，不能装作成功', () => {
  const src = readSrc('js/tools/life.js');
  /* 锁的是：STORE.SET 失败（磁盘满/文件被占/配额）时界面照常打勾，
   * 重启全部回滚，用户以为是「便签老丢东西」。 */
  assert.ok(/便签保存失败：/.test(src), '写盘失败没有提示');
  /* 锁的是：失败后 add() 必须保留输入框内容，否则用户以为已经加上。 */
  assert.ok(/if \(ok\) input\.value = '';/.test(src), '写盘失败仍清空了输入框');
});

t('R36-20 PDF 页面管理列表的五个类必须两边都对得上', () => {
  const css = readSrc('css/app.css');
  const js = readSrc('js/tools/pdf-pages.js');
  const classes = ['pdfp-list', 'pdfp-row', 'pdfp-idx', 'pdfp-origin', 'pdfp-ops'];
  /* 锁的是：renderList() 用这五个类搭列表，样式表里却一条规则都没有 ——
   * 序号/来源/四个按钮退化成无分隔的块级堆叠，30 页的 PDF 会变成
   * 一百多行、看不出"哪几个元素属于同一页"的文字墙。 */
  for (const cls of classes) assert.ok(js.includes("'" + cls + "'"), 'JS 不再使用 ' + cls);
  /* 锁的是：JS 侧还在用这些类名，CSS 就必须有对应规则，任一侧改名都要红。 */
  for (const cls of classes) assert.ok(new RegExp('\\.' + cls + '\\s*\\{').test(css), 'CSS 缺 .' + cls);
});

t('R36-21 PDF 页面管理：加密已拦截，说明文字不能再写「忽略加密」', () => {
  const js = readSrc('js/tools/pdf-pages.js');
  /* 锁的是：代码已改成拒绝加密 PDF，页面底的「注意」却还写着
   * 「会被忽略加密状态后另存、结果可能打不开」—— 与真实行为相反。 */
  assert.ok(!/忽略加密状态后另存/.test(js), '说明文字仍称会忽略加密');
  /* 锁的是：拒绝加密这件事必须在界面上说清楚，否则用户不知道为什么存不了。 */
  assert.ok(/受密码保护的 PDF 会被直接拒绝/.test(js), '缺少加密拦截的说明');
});

t('R36-22 僵尸链接批量清理：单项失败不能中断整批', () => {
  const src = readSrc('ipc/dir-acl-links.js');
  const ui = readSrc('js/tools/link-doctor.js');
  /* 锁的是：removeLinkOnly 抛 EPERM（被占用/权限不足）时原来直接冒出去，
   * 已删除的那些一个都不回报，界面只显示「删除失败」。 */
  assert.ok(src.includes('failed.push({ path: p, target: cls.target, error: shortErr(err) })'),
    '单项失败没有收敛进结果');
  /* 锁的是：失败数必须如实进 advice，否则用户以为全清干净了。 */
  assert.ok(/const failNote = failed\.length/.test(src), 'advice 没统计失败数');
  /* 锁的是：前端对"部分失败"必须给 warn 而不是 success。 */
  assert.ok(/anyFail \? 'warn' : 'success'/.test(ui), '部分失败仍报成功');
});

t('R36-23 模态框关闭按钮的读屏名两边都要有（dialog.close）', () => {
  const dict = readSrc('js/i18n.js');
  const ui = readSrc('js/ui.js');
  /* 锁的是：ui.js 用 TT('dialog.close','关闭') 取词，字典缺键时
   * 英文界面下所有模态框的关闭按钮读屏名永远是中文。 */
  assert.ok(/'dialog\.close': '关闭'/.test(dict), '中文表缺 dialog.close');
  /* 锁的是：英文表也必须有一条，否则等于只补了一半。 */
  assert.ok(/'dialog\.close': 'Close'/.test(dict), '英文表缺 dialog.close');
  /* 锁的是：ui.js 必须继续用这个键，键名改了要同步。 */
  assert.ok(/TT\('dialog\.close', '关闭'\)/.test(ui), 'ui.js 不再使用 dialog.close');
});

t('R37-01 输入法选词的 Enter 不能当作「确认」提交', () => {
  const ui = readSrc('js/ui.js');
  /* 锁的是：判据必须同时看 isComposing 与 keyCode 229，只判前者漏老输入法、
   * 只判后者漏合成事件，两者缺一都会让拼音还没选完就提交。 */
  assert.ok(/function isEnterCommit\(e\)/.test(ui), '缺少 isEnterCommit');
  /* 锁的是：组合态识别本身 —— 两个判据都要在，且是「非」条件。 */
  assert.ok(/return !e\.isComposing && e\.keyCode !== 229;/.test(ui), '判据不完整');
  /* 锁的是：函数必须同时进 window 与 window.ui，否则 app.js 等全局调用拿不到。 */
  assert.ok(/Object\.assign\(window, \{[^}]*isEnterCommit/.test(ui), '未挂到 window');
  /* 锁的是：window.ui 侧也要有，UC 的对账断言才不会被打破。 */
  assert.ok(/window\.ui = \{[^}]*isEnterCommit/.test(ui), '未挂到 window.ui');
});

t('R37-02 所有「输入框回车提交」都要走 isEnterCommit', () => {
  /* 锁的是：这几处是真正的文本输入框，旧写法 e.key === 'Enter' 不判组合态；
   * 逐文件确认已替换，且没有一处漏回旧写法。 */
  const cases = [
    ['js/ui.js', /if \(isEnterCommit\(e\)\) ok\.click\(\)/],
    ['js/tools/life.js', /if \(isEnterCommit\(e\)\) add\(\)/],
    ['js/tools/convert.js', /if \(isEnterCommit\(e\)\) fire\(\)/],
    ['js/tools/file-tools.js', /if \(isEnterCommit\(e\)\) start\(\)/],
    ['js/cmdk.js', /if \(isEnterCommit\(e\)\) \{/],
    ['js/app.js', /else if \(isEnterCommit\(e\)\) \{/],
  ];
  for (const [file, re] of cases) {
    /* 锁的是：每个真实文本输入框都必须换成 isEnterCommit，任一处漏改就退回组合态误提交。 */
    assert.ok(re.test(readSrc(file)), file + ' 仍在用旧式 Enter 判断');
  }
  /* 锁的是：命令面板与首页搜索是「误提交即误执行」，单独确认没有残留旧判断。 */
  const cmdk = readSrc('js/cmdk.js');
  assert.ok(!/e\.key === 'Enter'/.test(cmdk), 'cmdk 仍有旧判断');
});

t('R37-03 失败清单必须绑定目录，换目录后不能再贴上去', () => {
  const ui = readSrc('js/tools/link-doctor.js');
  /* 锁的是：lastRemove 只存 failed 数组时，A 目录的失败项会被渲染到 B 目录
   * 的体检结果上，且文案仍是「扫描结果里它们还在」——指向完全不相干的路径。 */
  assert.ok(/state\.lastRemove = anyFail \? \{ root: state\.root, failed: res\.failed \}/.test(ui),
    'lastRemove 未记录所属目录');
  /* 锁的是：渲染侧必须比对目录，否则记录目录也只是摆设。 */
  assert.ok(/lr\.root === state\.root/.test(ui), '渲染时未校验目录');
});

t('R38-01 拖拽路由不能把文件送给不认这个格式的工具', () => {
  const R = require('../lib/drop-route.js');
  /* 锁的是：exif-view 的 filters 只有 jpg/jpeg（PNG 不带 EXIF），
   * 却挂在 png 候选里 —— 拖 png 进面板选它，进去必然被拒。 */
  assert.ok(!R.MAP.png.includes('exif-view'), 'png 候选里还有只认 jpg/jpeg 的 exif-view');
  /* 锁的是：img2pdf 用 pdf-lib 的 embedJpg/embedPng，只认 jpg/jpeg/png；
   * 原来 webp/bmp/gif/tif/tiff/ico/svg 六行全挂了它，拖 .svg 更会被
   * 「唯一候选」直接打开，然后列表全被拒。 */
  for (const ext of ['webp', 'bmp', 'gif', 'tif', 'tiff', 'ico', 'svg']) {
    /* 锁的是：这七个扩展名下任一候选里出现 img2pdf 即回归。 */
    assert.ok(!(R.MAP[ext] || []).includes('img2pdf'), ext + ' 候选里还有 img2pdf');
  }
  /* 锁的是：没有任何工具能解 tif/tiff/ico/svg（IMAGE 扩展名表里没有它们，
   * 浏览器也不解 TIFF），登记候选等于承诺一个做得到的动作。 */
  for (const ext of ['tif', 'tiff', 'ico', 'svg']) {
    /* 锁的是：这四种必须完全不登记，走「没有工具能处理这个类型」。 */
    assert.ok(!R.MAP[ext], ext + ' 不该有候选');
  }
  /* 锁的是：img-dedup 的接收正则含 bmp，bmp 行漏登记它属于「少给候选」。 */
  assert.ok(R.MAP.bmp.includes('img-dedup'), 'bmp 行漏了 img-dedup');
  /* 锁的是：上面这些判断的依据是 shared.js 的 IMG_EXT，它若扩了（例如加了 tif），
   * 这条测试就要跟着改 —— 把当前口径钉死。 */
  assert.ok(/'jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'/.test(readSrc('js/tools/media/shared.js')),
    'IMG_EXT 变了，drop-route 的候选需要重新核对');
});

t('R38-02 目标工具不收拖入文件时必须说出来，不能让文件静默蒸发', () => {
  const s = readSrc('js/drop-open.js');
  /* 锁的是：交接靠 filePicker 在 setTimeout(0) 里自取，纯粘贴型工具
   * （text-stats / json-format / diff3 …）没有 picker，文件会在队列里躺 30 秒
   * 后消失，界面没有任何解释 —— 真机现象是「页开了、列表 0 行」。 */
  assert.ok(/const stamp = window\.__pendingDrop\.at;/.test(s), '缺少交接指纹');
  /* 锁的是：兜底必须有超时判定，否则提示不出来；1.5 秒是给一次切页渲染的余量。 */
  assert.ok(/\}, 1500\);/.test(s), '缺少兜底定时');
  /* 锁的是：提示要说明「这个工具不支持拖入」并给出下一步（手动选择/粘贴），
   * 只说「文件未接收」用户还是不知道怎么办。 */
  assert.ok(/这个工具不支持拖入文件，打开后请手动选择或粘贴/.test(s), '缺少明确的兜底文案');
  /* 锁的是：兜底必须按 at 指纹判「是不是我那次」，否则用户连拖两次会重复弹提示。 */
  assert.ok(/p\.at !== stamp/.test(s), '兜底未按指纹去重');
});

t('R39-01 按钮不换行要挂在 .btn 上，且不能顺手让子元素也继承 nowrap', () => {
  const css = readSrc('css/app.css');
  /* 锁的是：手写按钮（h('button',{class:'btn'},文案)）的文案是裸文本节点，
   * 没有 .btn-label 包着，nowrap 只写在 .btn .btn-label 上时它照样折行被裁。 */
  assert.ok(
    /\.btn \{[^}]*white-space:\s*nowrap;/s.test(css),
    '.btn 自身缺少 white-space: nowrap'
  );
  /* 锁的是：white-space 会继承，按钮里若塞长说明文字会横向溢出，
   * 子元素必须显式收回 normal，只有 .btn-label 这一层保留 nowrap。 */
  assert.ok(/\.btn > \* \{ white-space: normal; \}/.test(css), '子元素未收回 white-space');
  assert.ok(/\.btn \.btn-label \{ white-space: nowrap; \}/.test(css), '.btn-label 的 nowrap 丢了');
});

t('R39-02 只有 title 一个文字来源的控件必须走 TT，且中英表都有这些键', () => {
  const office = readSrc('js/tools/office.js');
  const textTools = readSrc('js/tools/text-tools.js');
  const i18n = readSrc('js/i18n.js');
  /* 锁的是：这 6 个控件（排序 4 个、滑杆 2 个）没有可见文字，
   * title 既是悬停提示也是读屏名，写死中文等于英文界面下完全没翻译。 */
  assert.ok(!/title: '上移'/.test(office), 'office.js 仍有写死中文的 title');
  assert.ok(!/title: '下移'/.test(office), 'office.js 仍有写死中文的 title');
  /* 锁的是：排序按钮的 title 曾经写死中文，英文界面下这 4 个按钮完全没有文字来源。 */
  assert.ok(/TT\('common\.moveUp', '上移'\)/.test(office), '排序按钮未走 TT');
  /* 锁的是：语速滑杆只有 title 一处文字，写死中文等于英文界面没翻译。 */
  assert.ok(/TT\('tts\.rate', '语速'\)/.test(textTools), '语速滑杆未走 TT');
  /* 锁的是：音量滑杆同上，两处必须一起改，不然只翻了一半。 */
  assert.ok(/TT\('tts\.volume', '音量'\)/.test(textTools), '音量滑杆未走 TT');
  /* 锁的是：TT(key, fallback) 在缺键时静默回退中文，缺键不会报错，
   * 所以要直接对两份词表断言，不能只验证调用点。 */
  for (const k of ['common.moveUp', 'common.moveDown', 'tts.rate', 'tts.volume']) {
    const hits = i18n.split("'" + k + "'").length - 1;
    assert.ok(hits >= 2, 'i18n.js 里 ' + k + ' 没有中英两份');
  }
  /* 锁的是：中文键存在但英文条目缺失时 TT 仍然正常回退，UI 上完全看不出来，
   * 只能直接对词表断言两份都在。 */
  assert.ok(/moveUp/.test(i18n) && /Move up/.test(i18n), 'common.moveUp 缺英文条目');
  /* 锁的是：tts.rate 的英文是 "Speaking rate" 不是 "Rate"，键在但值缺失同样静默回退。 */
  assert.ok(/Speaking rate/.test(i18n) && /'Volume'/.test(i18n), 'tts.rate / tts.volume 缺英文条目');
});

t('R39-03 时间格式化遇到空值与非法输入不能拼出 NaN-NaN-NaN', () => {
  const s = readSrc('js/ui.js');
  const at = s.indexOf('function fmtDate');
  const body = s.slice(at, at + 900);
  /* 锁的是：undefined / '' / Invalid Date 直接进模板会变成 NaN-NaN-NaN NaN:NaN:NaN，
   * 表格里一整列都是这种垃圾串；入口必须统一返回占位符 '-'。 */
  assert.ok(/ts == null \|\| ts === ''/.test(body), 'fmtDate 未拦空值');
  assert.ok(/Number\.isNaN\(d\.getTime\(\)\)/.test(body), 'fmtDate 未拦 Invalid Date');
  /* 锁的是：拦下来之后必须真的返回 '-'，只写 if 不返回等于没修。 */
  assert.ok(/return '-';/.test(body), 'fmtDate 缺少占位返回');
});

/* 锁的是：MERGE_PARTS 是最容易遇到「清单被手改/断电截断」的入口，
 * 而它下面每一处校验（tool / parts / size）都给中文原因，唯独最外层
 * 的 JSON.parse 原来会把英文 SyntaxError 原样抛给用户。 */
t('R40-01 分片合并遇到损坏清单要报中文，不能漏出 JSON 的英文 SyntaxError', () => {
  const s = readSrc('ipc/fs-ops.js');
  /* 锁的是：JSON.parse 必须包在 try 里，且捕获后抛出中文归因。 */
  assert.ok(
    /try \{\s*man = JSON\.parse\(await fsp\.readFile\(manifestPath, 'utf8'\)\);/.test(s),
    'MERGE_PARTS 的 JSON.parse 没有单独包 try'
  );
  /* 锁的是：只包 try 不给中文，用户还是看不懂；文案必须说明是清单的问题。 */
  assert.ok(/清单文件损坏（不是合法 JSON）/.test(s), '缺少中文归因文案');
  /* 锁的是：文件不存在和内容损坏是两种处理，混成一句会让用户去检查内容而不是路径。 */
  assert.ok(/找不到清单文件/.test(s), '缺少 ENOENT 的独立提示');
});

/* 锁的是：这条通道的全部调用方都是 `toDataURL(...).split(',')[1]` 或
 * arrayB64(bytes)，画布超限时 toDataURL 返回 "data:,"、split 后是空串，
 * Buffer.from('', 'base64') 会写出 0 字节文件并返回 true，界面还报「已保存」。 */
t('R41-01 写文件的 IPC 必须拒绝空 base64，不能静默产出 0 字节文件', () => {
  const s = readSrc('ipc/fs-ops.js');
  /* 锁的是：非字符串要先于空串判断，否则 undefined 仍会落到 Buffer.from 抛英文 TypeError。 */
  assert.ok(/if \(typeof b64 !== 'string'\)/.test(s), 'WRITE_FILE_B64 未校验类型');
  /* 锁的是：空串是最常见的失败形态（"data:,".split(',')[1] === ''）。 */
  assert.ok(/if \(!b64\) throw new Error\('写入内容为空/.test(s), 'WRITE_FILE_B64 未拒绝空内容');
  /* 锁的是：校验不能把正常路径改坏，落盘仍必须走原子写。 */
  assert.ok(/Buffer\.from\(b64, 'base64'\)/.test(s) && /writeFileAtomic/.test(s), '正常写入路径被破坏');
});

t('R41-02 拼接页的进度文案要走 T，且不留空 if 死代码', () => {
  const s = readSrc('js/tools/media/img-stitch.js');
  const i18n = readSrc('js/tools/i18n.js');
  /* 锁的是：`if (!picker.move(i, -1)) {}` 是空 if —— 判断了返回值却什么都不做，
   * 读代码的人会以为"移动失败要提示"而实现漏了。 */
  assert.ok(!/if \(!picker\.move\(i, -1\)\) \{\}/.test(s), '空 if 死代码又回来了');
  /* 锁的是：同一段代码里「正在解码图片…」走了 T、带数字的两条没走，
   * 英文界面下进度会从 Decoding images… 跳回中文。 */
  assert.ok(/T\('正在解码图片 '\)/.test(s), '解码进度未走 T');
  assert.ok(/T\('正在绘制 '\)/.test(s), '绘制进度未走 T');
  /* 锁的是：拆出来的前缀必须在词表里有英文，否则 T 静默回退中文。 */
  assert.ok(/'正在解码图片 ': 'Decoding image '/.test(i18n), '词表缺「正在解码图片 」');
  assert.ok(/'正在绘制 ': 'Drawing '/.test(i18n), '词表缺「正在绘制 」');
});

/* 相似图查找的进度条原来用 i/n，最后一张只到 (n-1)/n（30 张停在 96%），
 * 然后进度条直接消失 —— 看起来像卡住后被打断。同目录其余三个批量页都是 (i+1)/n。
 * 锁的是：这一页必须和另外三页保持同一口径，且不能残留旧写法。 */
t('R42-01 相似图查找的进度要用 (i+1)/n，不能停在 96%', () => {
  const s = readSrc('js/tools/media/img-dedup.js');
  /* 锁的是：正向口径 —— 进度必须带 +1，否则最后一张到不了 100%。 */
  assert.ok(/prog\.set\(\(i \+ 1\) \/ imgs\.length \* 100\)/.test(s), '进度仍用 i/n，最后一张到不了 100%');
  /* 锁的是：顺手确认没有残留旧写法（i / imgs.length 不带 +1）。 */
  assert.ok(!/prog\.set\(i \/ imgs\.length \* 100\)/.test(s), '仍有旧的 i/n 写法');
});

/* 锁的是：img-stitch 与 img-watermark 是同一批从 media.js 拆出来的，
 * stitch 早全量接了 T、watermark 一直没接 —— 英文界面下整页中文，
 * 而 app.js 靠 tool.i18n 标记决定是否显示「正文未翻译」提示，
 * 不标记就等于把这条提示也藏了（比不翻译更糟）。 */
t('R42-02 图片水印页必须真正接进双语，不能只打标记', () => {
  const s = readSrc('js/tools/media/img-watermark.js');
  const i18n = readSrc('js/tools/i18n.js');
  const test = readSrc('scripts/test-tool-i18n.js');
  /* 锁的是：标记与取词必须同时存在，只加 i18n:true 会隐藏提示却不换文案。 */
  assert.ok(/i18n: true/.test(s), '缺少 i18n: true 标记');
  assert.ok(/const T = \(zh\) => TT\('imgwatermark', zh\)/.test(s), '缺少本页的 T 别名');
  /* 锁的是：词表里必须真有这个域，否则 T 全部回退中文。 */
  assert.ok(/imgwatermark: \{/.test(i18n), '词表缺 imgwatermark 域');
  /* 锁的是：MIGRATED 是 test-tool-i18n 的唯一数据源，漏登记等于不被校验。 */
  assert.ok(/'js\/tools\/media\/img-watermark\.js'/.test(test), 'MIGRATED 未登记 img-watermark');
  /* 锁的是：带变量的三句必须走占位符，拼接式英文会语序错乱。 */
  assert.ok(/\{ok\} 张\{v\}[\s\S]{0,40}\{left\} 张未处理/.test(i18n), '停止文案未用占位符');
});

  /* 锁的是：标了 i18n:true 就是承诺「正文已翻完」，app.js 会据此隐藏
   * 「正文未翻译」提示 —— 编辑态还留裸中文，等于把提示藏了又没翻。 */
  t('R43-01 text-codec 的编辑态（按钮/标签/归因）必须走 T', () => {
    const s = readSrc('js/tools/text-codec.js');
    /* 锁的是：切换按钮文案不能是裸中文字面量。 */
    assert.ok(!/ui\.btn\('解码'/.test(s), '切换按钮仍写死 btn(解码)');
    assert.ok(!/textContent = decode \? '编码' : '解码'/.test(s), '按钮标签仍在裸中文间切换');
    /* 锁的是：结果区前缀不能拼裸中文。 */
    assert.ok(!/out\.value = '注意：' \+ hint/.test(s), '结果区前缀仍是裸「注意：」');
    assert.ok(!/out\.value = '解码失败：' \+/.test(s), '解码失败前缀仍是裸中文');
    /* 锁的是：内部标识串必须留着中文，否则 catch 里的归因判定失效。 */
    assert.ok(/throw new Error\('无效的十六进制输入'\)/.test(s), '内部判定标识被翻译了');
  });

  /* 锁的是：拼接式的英文分支容易少拼一段 —— 少的那段在英文界面直接消失。 */
  t('R43-02 定时备份的英文分支必须与中文同构', () => {
    const s = readSrc('js/tools/scheduled-backup.js');
    /* 锁的是：incNote 必须同时出现在英文那条串里。 */
    assert.ok(/'Done: '[\s\S]{0,120}?\+ incNote/.test(s), '英文分支漏了 incNote（增量说明在英文界面消失）');
  });

  /* 锁的是：模板字符串进不了 T() 查表，含中文的模板必须改成占位符写法。 */
  t('R43-03 音视频信息页的单位与卡标题不能是裸中文', () => {
    const s = readSrc('js/tools/media/av-info.js');
    /* 锁的是：卡标题不能是含中文的模板串。 */
    assert.ok(!/card-title', `流信息/.test(s), '卡标题仍是含中文的模板串');
    assert.ok(/\+\s*T\(' 秒'\)/.test(s), '时长单位仍是裸「 秒」');
    assert.ok(/\+\s*T\(' 声道'\)/.test(s), '声道单位仍是裸「 声道」');
  });

  /* 锁的是：hash 的 toast 用全角冒号拼接，与词表 '计算失败: {e}' 不是同一个键，
   * 查询落空后英文模式回退中文。 */
  t('R43-04 哈希失败提示必须和词表同键', () => {
    const s = readSrc('js/tools/hash.js');
    /* 锁的是：不能再用全角冒号拼接。 */
    assert.ok(!/toast\('计算失败：' \+/.test(s), '仍在用全角冒号拼接（与词表键不一致）');
    /* 锁的是：走带占位符的那条，且插入值已过人话层（R44 起的口径）。 */
    assert.ok(/T\('计算失败: \{e\}', \{ e: window\.api\.errText\(e\) \}\)/.test(s), '未走带占位符的那条');
  });

  /* 锁的是：侧栏固定 224px、nav-scroll 又是 overflow-x:hidden，英文模块名
   * 没有省略号就会被硬切，末尾半个字母像渲染坏。 */
  t('R43-05 侧栏模块名要有省略号', () => {
    const css = readSrc('css/app.css');
    /* 锁的是：侧栏文字要有省略号，否则英文模块名被硬切。 */
    assert.ok(/\.nav-item > span \{[\s\S]{0,220}?text-overflow: ellipsis/.test(css), '侧栏文字缺省略号');
    /* 锁的是：flex 子元素不加 min-width:0，overflow:hidden 不生效。 */
    assert.ok(/\.nav-item > span \{[\s\S]{0,140}?min-width: 0/.test(css), '缺少 min-width: 0（省略号失效）');
  });

  /* 锁的是：fmtTime(undefined/NaN) 会走到最外层分支拼出 "NaN 时 NaN 分" ——
   * 与第十三轮 fmtDate 的 "NaN-NaN-NaN" 是同一个坑，当时只补了 fmtDate。 */
  t('R43-06 fmtTime 遇到无效毫秒要给占位符', () => {
    const s = readSrc('js/ui.js');
    /* 锁的是：入口必须有 null/NaN 守卫。 */
    assert.ok(/function fmtTime\(ms\) \{[\s\S]{0,500}?if \(ms == null \|\| !isFinite\(ms\)\) return '-';/.test(s),
      'fmtTime 缺无效值守卫（会拼出 NaN 时 NaN 分）');
  });

  /* 锁的是：`.textarea` 在 app.css 里不存在（只有 `textarea.input`），
   * 挂这个类等于没有样式 —— 深色主题下是一块白底框。 */
  t('R43-07 乱码修复的输入框要挂存在的类', () => {
    const s = readSrc('js/tools/mojibake-fix.js');
    /* 锁的是：不能再挂不存在的 .textarea。 */
    assert.ok(!/class: 'textarea mono'/.test(s), '仍在用不存在的 .textarea 类');
    assert.ok(/class: 'input mono'/.test(s), '没有改挂 .input');
  });

  /* 锁的是：errText 是「系统英文 → 中文人话」的唯一入口，它自己不能走这层
   * —— 一次批量把 e.message 收敛到 errText 时，函数内部那条兜底也被改了，
   * 结果 errText 调用自己，栈溢出（实测过，lint 帮不上忙）。 */
  t('R44-01 errText 内部不能回调自己', () => {
    const s = readSrc('js/api.js');
    const body = /function errText\(e\)[\s\S]{0,1600}?\n  \}/.exec(s);
    assert.ok(body, '抓不到 errText 函数体');
    /* 锁的是：函数体内不得出现 window.api.errText。 */
    assert.ok(!/window\.api\.errText/.test(body[0]), 'errText 内部回调了自己（递归）');
    /* 锁的是：兜底那一行必须保留原始取值方式。 */
    assert.ok(/const msg = e\.message \|\| String\(e\);/.test(body[0]), '兜底行被改掉了');
  });

  /* 锁的是：用户可见的错误出口直接吐 e.message，看到的是
   * "EPERM: operation not permitted, rename 'C:\a' -> 'C:\b'" 这种系统英文。 */
  t('R44-02 错误提示要走人话层，不能直出 e.message', () => {
    const files = [
      'js/tools/sys-tools.js', 'js/tools/file-tools.js', 'js/tools/env-manager.js',
      'js/tools/media/video-trim.js', 'js/tools/media/img-dedup.js', 'js/ui.js',
    ];
    for (const rel of files) {
      const s = readSrc(rel);
      /* 锁的是：状态行/吐司都不能再出现「✗ + 裸 e.message」。 */
      assert.ok(!/'✗ '\s*\+\s*e\.message/.test(s), rel + ' 仍有 ✗ + e.message 直出');
      assert.ok(!/toast\(e\.message,/.test(s), rel + ' 仍有 toast(e.message) 直出');
    }
  });

  /* 锁的是：批量替换时「外层函数」被吞掉，生出 Stringwindow / escapeHtmlwindow
   * 这类粘连标识符 —— 语义从「转义后显示」变成别的，lint 只在未定义时报错，
   * 语法仍合法。这条盯住所有 js 源码。 */
  t('R44-03 没有标识符与 window.api 粘连', () => {
    const files = [
      'js/app.js', 'js/ui.js', 'js/tools/qr.js', 'js/tools/text-codec.js',
      'js/tools/sys-tools.js', 'js/tools/file-tools.js',
    ];
    for (const rel of files) {
      const s = readSrc(rel);
      /* 锁的是：合法写法只有 `.window.api` 或 `(window.api` 或空格，不能是 \wwindow。 */
      assert.ok(!/[A-Za-z0-9_$]window\.api/.test(s), rel + ' 出现标识符与 window.api 粘连');
    }
  });

done();
