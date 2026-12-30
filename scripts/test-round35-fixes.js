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
const { t, srcText, readTree, readMain, done } = require('./lib/harness');
const readI18n = () => srcText('js/i18n.js') + String.fromCharCode(10) + srcText('js/i18n-dict.js');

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
  const gui = srcText('js/tools/text-tools.js');
  const cli = srcText('cli/hehe-cli.js');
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
  vm.runInContext(srcText('js/page-hotkeys.js'), ctx, { filename: 'page-hotkeys.js' });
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
  const app = srcText('js/app.js');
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
  const img = srcText('js/tools/media/img-compress.js');
  const bak = srcText('js/tools/scheduled-backup.js');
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
  const src = srcText('js/tools/scheduled-backup.js');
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
  const src = srcText('js/tools/target-size.js');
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
  const src = srcText('lib/job-id.js');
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
  const src = srcText('js/job-indicator.js');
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
  const src = srcText('js/tools/pdf-pages.js');
  /* 锁的是：本页原来自己写 fmtBytes —— 固定两位小数、上限只到 MB，
   * 与文件列表的 ui.fmtBytes（100 以上不带小数、有 GB）并存，
   * 同一个文件在两处显示成不同的数字。 */
  assert.ok(!/function fmtBytes\(/.test(src), 'PDF 页还在自己实现 fmtBytes');
  /* 锁的是：同一文件在 PDF 页与文件列表显示成两个数字（小数位与单位上限都不同）。 */
  assert.ok(/ui\.fmtBytes/.test(src), 'PDF 页没有改用 ui.fmtBytes');
});

/* ---------------- 7. API 错误兜底也跟语言走 ---------------- */
t('R35-12 errText 的兜底建议文案要分中英', () => {
  const src = srcText('js/api.js');
  /* 锁的是：英文界面下，识别不出的错误是"英文原文 + \n建议：中文"这种混排。 */
  assert.ok(/en2 \? '\\nTip: ' : '\\n建议：'/.test(src), 'errText 的兜底建议仍是中文写死');
});

/* ---------------- 8. 第二轮深审新增（R35 续） ---------------- */

t('R35-13 全量备份不能"先删旧目录再改名"（失败会两份都没）', () => {
  const src = srcText('ipc/fs-backup.js');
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
  const src = (srcText('js/tools/net-tools.js') + '\n' + srcText('js/tools/net-extra.js'));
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
  const src = srcText('js/tools/text-tools.js');
  /* 锁的是：单元格值直接 String(v) —— 对象/数组落格成 "[object Object]" / "1,2"。 */
  assert.ok(/typeof v === 'object' \? JSON\.stringify\(v\)/.test(src), '嵌套值还是直接被 String()');
});

t('R35-16 笔记自动保存不弹「是否覆盖」确认框', () => {
  const src = srcText('js/tools/local-notes.js');
  /* 锁的是：30 秒定时器调的 save() 与手动保存走同一条路径 —— 撞名时弹模态框，
   * 用户没在操作却被打断，不点它内容就一直不落盘。 */
  assert.ok(/save\(\{ auto: true \}\)/.test(src), '自动保存没有走 auto 分支');
  assert.ok(/if \(auto\) \{[\s\S]{0,200}?自动保存已跳过/.test(src), 'auto 分支没有跳过确认并说明');
});

t('R35-17 工具参数记忆只写用户改过的键', () => {
  const src = srcText('js/tool-params.js');
  const i = src.indexOf('toolParams.');
  assert.ok(i > 0, '找不到参数记忆');
  const seg = src.slice(i, i + 3200);
  /* 锁的是：flush 把页内每个控件都收上去 —— 用户只改一项也会把其余默认值
   * 固化成"用户设置"，此后工具升级的新默认值永远不生效。 */
  assert.ok(/dirty\.add\(key\)/.test(seg), '没有记录"用户改过哪个键"');
  assert.ok(/Object\.assign\(\{\}, savedState\)/.test(seg), '写入前没有合并基线（会清掉其它键）');
});

t('R35-18 首页搜索回车要先落最新输入（防打开旧结果）', () => {
  const src = srcText('js/app-views.js');
  /* 锁的是：输入走 90ms 防抖、回车立即取 current[0] —— 手快时打开的是上一轮
   * 搜索的第一项（清空重打后回车，打开的还是上次那个工具）。 */
  assert.ok(/if \(inp\.value !== lastQuery\)\s*renderResults\(\)/.test(src), '回车没有先同步重算');
});

t('R35-19 局域网反查要优先本网段（ARP 表是全机的）', () => {
  const src = srcText('ipc/net-lan.js');
  /* 锁的是：直接取 arp -a 前 30 行 —— 接过投影/热点留下的条目占满名额，
   * 本网段刚扫到的设备一个都查不到名字，看起来像反查没生效。 */
  assert.ok(/const localArp = arpRows\.filter/.test(src), '没有按本网段过滤 ARP');
  assert.ok(/poolByIp/.test(src) && /for \(const ip of pinged\)/.test(src), '没有优先反查本轮 ping 通的设备');
});

t('R35-20 剪贴板历史缩略图缓存 + 删除时失效', () => {
  const src = srcText('js/tools/security.js');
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
  assert.ok(/for \(const f of files\)\s+thumbCache\.delete\(f\)/.test(src), '删除历史条目时没有同步清缓存');
  /* 锁的是：缓存无上限 —— 历史上限可调到 1000 条，全缓存会吃掉 GB 级内存。 */
  assert.ok(/THUMB_CACHE_MAX/.test(src), '缓存没有上限保护');
});

t('R35-22 录屏强杀 ffmpeg 必须标降级（否则坏文件报成功）', () => {
  const src = (srcText('ipc/media-ffmpeg.js') + '\n' + srcText('ipc/media-convert-args.js') + '\n' + srcText('ipc/media-encode-tools.js') + '\n' + srcText('ipc/media-rec.js'));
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
  const src = srcText('js/tools/media/screen-rec.js');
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
  const src = (srcText('ipc/media-ffmpeg.js') + '\n' + srcText('ipc/media-convert-args.js') + '\n' + srcText('ipc/media-encode-tools.js') + '\n' + srcText('ipc/media-rec.js'));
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
  const src = (srcText('ipc/media-ffmpeg.js') + '\n' + srcText('ipc/media-convert-args.js') + '\n' + srcText('ipc/media-encode-tools.js') + '\n' + srcText('ipc/media-rec.js'));
  /* 锁的是：只数「集合差」会得到 count=0 而目录里仍有 20 张旧图，
   * 界面数字与真实产物对不上（详见 handler 里的长注释）。 */
  assert.ok(/const startedAt = Date\.now\(\) - 2000/.test(src), '没有记录截帧开始时间');
  assert.ok(/mtimeMs >= startedAt/.test(src), '没有用 mtime 区分本次产物与上次残留');
  /* 锁的是：上次留下、本次没写到的旧帧不能留在产物目录里冒充结果。 */
  assert.ok(/await fsp\.rm\(p, \{ force: true \}\)/.test(src), '旧帧没有被清理');
});

t('R36-03 音频剪辑失败必须清掉半成品（与 TRIM / CONVERT 同口径）', () => {
  const src = (srcText('ipc/media-ffmpeg.js') + '\n' + srcText('ipc/media-convert-args.js') + '\n' + srcText('ipc/media-encode-tools.js') + '\n' + srcText('ipc/media-rec.js'));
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
  const src = srcText('js/tools/media/img-watermark.js');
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
    const src = srcText(file);
    const guard = new RegExp(`runToken !== ${seq}\\)\\s*return;`, 'g');
    const hits = (src.match(guard) || []).length;
    assert.ok(hits >= 3, file + ' 的 token 守卫不足（改前只有 2 处，缺 await 之后与 catch 首行）');
  }
});

t('R36-06 渲染层持续崩溃必须停止自动重载，并把死窗口销毁', () => {
  const src = srcText('main.js');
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
  const src = srcText('js/tools/media/audio-cut.js');
  /* 锁的是：AAC → MP3 是两次有损编码，而界面写的是「保持原格式」。 */
  assert.ok(/e === 'aac' \? 'm4a' : 'mp3'/.test(src), 'AAC 源仍被静默转成 mp3');
});

t('R36-08 加密 PDF 必须明确拒绝，不能静默产出空白页', () => {
  const src = srcText('js/tools/office.js');
  /* 锁的是：ignoreEncryption 只让 pdf-lib 不抛错、并不解密，
   * copyPages/save 得到的是空页或乱码，界面却报「合并完成」。 */
  assert.ok(/function rejectEncrypted\(doc\)/.test(src), '没有加密 PDF 的拦截函数');
  /* 锁的是：四处操作（合并/提取/拆分/旋转）都必须调用它 —— 漏一处就有一条静默路径。 */
  const hits = src.split('rejectEncrypted(').length - 1;
  assert.ok(hits >= 5, '调用点不足 5 处（1 处定义 + 合并/提取/拆分/旋转 4 处）');
});

t('R36-09 剪贴板图片落盘失败不能把 dataURL 塞进 store', () => {
  const src = srcText('js/tools/security.js');
  /* 锁的是：SAVE_IMAGE 失败时 entry 退回 content=<dataURL>，1~3MB 的截图
   * 进 hehe-data.json；而 load() 只收带 file 的图片条目，下次启动被丢掉。 */
  assert.ok(!/content: img, time: Date\.now\(\)/.test(src), '落盘失败时仍在用 dataURL 兜底入库');
  /* 锁的是：失败必须说一次原因，不能静默丢弃。 */
  assert.ok(/imgSaveWarned/.test(src), '没有图片落盘失败的提示标志');
});

t('R36-10 PDF 页面管理页也要拦加密文档（不只 office.js 那四个操作）', () => {
  const src = srcText('js/tools/pdf-pages.js');
  /* 锁的是：加密文档能列出页面、能重排，直到「另存为」才产出一份空白 PDF
   * 并 toast 成功 —— 用户拿去打印才发现是空的。 */
  assert.ok(/loaded\.isEncrypted/.test(src), 'loadDoc 没有拦加密文档');
  /* 锁的是：build() 会重新 load 一次，只赌 loadDoc 那道闸不够（状态可被外部改）。 */
  assert.ok(/src\.isEncrypted\)\s+throw new Error/.test(src), 'build() 没有二次拦截');
});

t('R36-11 pdf-plus 的水印与瘦身也要拦加密文档', () => {
  const src = srcText('js/tools/pdf-plus.js');
  /* 锁的是：加密 PDF 加完水印/瘦身，成品可能整页空白或解不开，界面却全程不报错。 */
  assert.ok(/function assertNotEncrypted\(doc\)/.test(src), '没有加密拦截函数');
  /* 锁的是：水印与瘦身两处 load 后都必须调用（漏一处留一条静默路径）。 */
  const hits = src.split('assertNotEncrypted(doc)').length - 1;
  assert.ok(hits >= 2, '拦截调用点不足 2 处（水印 + 瘦身）');
});

t('R36-12 PDF 提取文字：加密文档要给中文提示', () => {
  const src = srcText('js/tools/pdf-plus.js');
  /* 锁的是：pdf.js 抛的是 "No password given"，用户不知道要先去取消密码保护。 */
  assert.ok(/PasswordException/.test(src), '没有识别 pdf.js 的密码异常');
});

t('R36-13 空目录清理：扫描中与删除中都不许再删', () => {
  const src = (srcText('js/tools/sys-tools.js') + '\n' + srcText('js/tools/sys-extra.js'));
  /* 锁的是：删除后会立刻重扫，这期间旧 dirs 仍在，连点会让两趟 DELETE_EMPTY
   * 并发，第二趟目标大多已不存在 —— 用户看到一堆看不懂的失败。 */
  assert.ok(/let deleting = false;/.test(src), '没有删除进行中标志');
  assert.ok(/if \(scanningDirs \|\| deleting\)\s*return toast/.test(src), '删除按钮没有防重入');
});

t('R36-14 定时关机：必须先判退出码，再判页面是否还在', () => {
  const src = (srcText('js/tools/sys-tools.js') + '\n' + srcText('js/tools/sys-extra.js'));
  const at = src.indexOf('const code = runRes && typeof runRes.code');
  assert.ok(at > 0, '找不到退出码判断');
  /* 锁的是：先判 pageShown 会把「切走 + 排期失败」记成一条并不存在的计划，
   * 回来看到倒计时在走、点取消还去 /a 一个不存在的计划。 */
  const after = src.slice(at, at + 600).replace(/\s+/g, ' ');
  const codeIdx = after.indexOf('if (code === 0) return false;');
  const shownIdx = after.indexOf('if (!pageShown) return true;');
  assert.ok(codeIdx >= 0 && shownIdx > codeIdx, 'pageShown 判断仍在退出码之前');
  /* 锁的是：调用侧也必须先走非零退出码处理，别让 pageShown 分支抢先写状态。 */
  assert.ok(/if \(handlePowerArmNonZero\(runRes, confirmMsg\)\)\s*return;[\s\S]{0,80}?if \(!pageShown\) \{\s*mode = m;/.test(src),
    '调用侧仍在处理非零退出码前就落入 pageShown 分支');
});

t('R36-15 工具链：逐文件操作在文件之间要能停', () => {
  const src = srcText('js/tools/chain.js');
  /* 锁的是：拖 50 张图点开始再切走，后台仍把 50 张全压完（每张读盘+编码+写盘）。 */
  assert.ok(/class ChainStopped/.test(src), '没有专用的停止信号');
  assert.ok(/function checkStop\(ctx\)/.test(src), '没有 checkStop 辅助');
  /* 锁的是：「用户要求停止」不能走进失败分支 —— 否则报告里变成「压缩图片：已停止」。 */
  assert.ok(/if \(e && e\.isChainStop\)\s*(?:return \{ cancelled: true|return \{ canceled: true|\{[\s\S]{0,120}canceled: true)/.test(src), '停止信号没有被单独处理');
  /* 锁的是：压缩/解压/哈希/重命名四个逐文件循环都要检查（漏一个就少一处可停点）。 */
  const hits = src.split('checkStop(ctx)').length - 1;
  assert.ok(hits >= 4, 'checkStop 调用点不足 4 处');
});

t('R36-16 目标体积压缩：音视频的 okCount 不能双计', () => {
  const src = srcText('js/tools/target-size.js');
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
  const src = srcText('js/tools/dir-move.js');
  /* 锁的是：主进程抛错时失败那一步的 stage 事件可能没发出，
   * 卡片永远停在「进行中」，用户以为还在跑。 */
  assert.ok(/for \(const s of state\.steps\)\s+if \(s\.status === 'running'\)\s+s\.status = 'fail'/.test(src),
    '失败后没有把 running 收敛成 fail');
});

t('R36-18 文本批量处理：空分隔符不能退化成「按字符拆」', () => {
  const src = srcText('js/tools/text-tools.js');
  /* 锁的是：`''.split('')` 把每行拆成单字符，行数暴涨、文本被打碎，
   * 而用户的本意只是把分隔符清空（不想拆分）。 */
  assert.ok(/if \(!realSep\)\s*return toast/.test(src), '空分隔符没有拦下');
  assert.ok(!/l\.split\(sep\.replace/.test(src), '拆分仍在用未校验的分隔符');
});

t('R36-19 便签写盘失败必须说，不能装作成功', () => {
  const src = srcText('js/tools/life.js');
  /* 锁的是：STORE.SET 失败（磁盘满/文件被占/配额）时界面照常打勾，
   * 重启全部回滚，用户以为是「便签老丢东西」。 */
  assert.ok(/便签保存失败：/.test(src), '写盘失败没有提示');
  /* 锁的是：失败后 add() 必须保留输入框内容，否则用户以为已经加上。 */
  assert.ok(/if \(ok\)\s+input\.value = '';/.test(src), '写盘失败仍清空了输入框');
});

t('R36-20 PDF 页面管理列表的五个类必须两边都对得上', () => {
  const css = srcText('css/app.css');
  const js = srcText('js/tools/pdf-pages.js');
  const classes = ['pdfp-list', 'pdfp-row', 'pdfp-idx', 'pdfp-origin', 'pdfp-ops'];
  /* 锁的是：renderList() 用这五个类搭列表，样式表里却一条规则都没有 ——
   * 序号/来源/四个按钮退化成无分隔的块级堆叠，30 页的 PDF 会变成
   * 一百多行、看不出"哪几个元素属于同一页"的文字墙。 */
  for (const cls of classes) assert.ok(js.includes("'" + cls + "'"), 'JS 不再使用 ' + cls);
  /* 锁的是：JS 侧还在用这些类名，CSS 就必须有对应规则，任一侧改名都要红。 */
  for (const cls of classes) assert.ok(new RegExp('\\.' + cls + '\\s*\\{').test(css), 'CSS 缺 .' + cls);
});

t('R36-21 PDF 页面管理：加密已拦截，说明文字不能再写「忽略加密」', () => {
  const js = srcText('js/tools/pdf-pages.js');
  /* 锁的是：代码已改成拒绝加密 PDF，页面底的「注意」却还写着
   * 「会被忽略加密状态后另存、结果可能打不开」—— 与真实行为相反。 */
  assert.ok(!/忽略加密状态后另存/.test(js), '说明文字仍称会忽略加密');
  /* 锁的是：拒绝加密这件事必须在界面上说清楚，否则用户不知道为什么存不了。 */
  assert.ok(/受密码保护的 PDF 会被直接拒绝/.test(js), '缺少加密拦截的说明');
});

t('R36-22 僵尸链接批量清理：单项失败不能中断整批', () => {
  const src = srcText('ipc/dir-acl-links.js');
  const ui = srcText('js/tools/link-doctor.js');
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
  const dict = readI18n();
  const ui = srcText('js/ui.js');
  /* 锁的是：ui.js 用 TT('dialog.close','关闭') 取词，字典缺键时
   * 英文界面下所有模态框的关闭按钮读屏名永远是中文。 */
  assert.ok(/'dialog\.close': '关闭'/.test(dict), '中文表缺 dialog.close');
  /* 锁的是：英文表也必须有一条，否则等于只补了一半。 */
  assert.ok(/'dialog\.close': 'Close'/.test(dict), '英文表缺 dialog.close');
  /* 锁的是：ui.js 必须继续用这个键，键名改了要同步。 */
  assert.ok(/TT\('dialog\.close', '关闭'\)/.test(ui), 'ui.js 不再使用 dialog.close');
});

t('R37-01 输入法选词的 Enter 不能当作「确认」提交', () => {
  const ui = srcText('js/ui.js');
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
    ['js/ui.js', /if \(isEnterCommit\(e\)\)\s+ok\.click\(\)/],
    ['js/tools/life.js', /if \(isEnterCommit\(e\)\)\s+add\(\)/],
    ['js/tools/convert.js', /if \(isEnterCommit\(e\)\)\s+fire\(\)/],
    ['js/tools/file-search.js', /if \(isEnterCommit\(e\)\)\s+start\(\)/],
    ['js/cmdk.js', /if \(isEnterCommit\(e\)\) \{/],
    ['js/app.js', /else if \(isEnterCommit\(e\)\) \{/],
  ];
  for (const [file, re] of cases) {
    /* 锁的是：每个真实文本输入框都必须换成 isEnterCommit，任一处漏改就退回组合态误提交。 */
    assert.ok(re.test(srcText(file)), file + ' 仍在用旧式 Enter 判断');
  }
  /* 锁的是：命令面板与首页搜索是「误提交即误执行」，单独确认没有残留旧判断。 */
  const cmdk = srcText('js/cmdk.js');
  assert.ok(!/e\.key === 'Enter'/.test(cmdk), 'cmdk 仍有旧判断');
});

t('R37-03 失败清单必须绑定目录，换目录后不能再贴上去', () => {
  const ui = srcText('js/tools/link-doctor.js');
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
  assert.ok(/'jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'/.test(srcText('js/tools/media/shared.js')),
    'IMG_EXT 变了，drop-route 的候选需要重新核对');
});

t('R38-02 目标工具不收拖入文件时必须说出来，不能让文件静默蒸发', () => {
  const s = srcText('js/drop-open.js');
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
  const css = srcText('css/app.css');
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
  const office = srcText('js/tools/office.js');
  const textTools = srcText('js/tools/text-tools.js');
  const i18n = readI18n();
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
  const UF = require('../lib/ui-format');
  /* 锁的是：undefined / '' / Invalid Date 直接进模板会变成 NaN-NaN-NaN NaN:NaN:NaN。 */
  for (const bad of [null, undefined, '', 'not-a-date', NaN]) {
    assert.strictEqual(UF.fmtDate(bad), '-', 'fmtDate(' + String(bad) + ') 应返回占位符');
  }
  assert.strictEqual(UF.fmtDate(new Date(2020, 0, 2, 3, 4, 5).getTime()), '2020-01-02 03:04:05');
});

/* 锁的是：MERGE_PARTS 是最容易遇到「清单被手改/断电截断」的入口，
 * 而它下面每一处校验（tool / parts / size）都给中文原因，唯独最外层
 * 的 JSON.parse 原来会把英文 SyntaxError 原样抛给用户。 */
t('R40-01 分片合并遇到损坏清单要报中文，不能漏出 JSON 的英文 SyntaxError', () => {
  const s = srcText('ipc/fs-ops.js');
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
  const s = srcText('ipc/fs-ops.js');
  /* 锁的是：非字符串要先于空串判断，否则 undefined 仍会落到 Buffer.from 抛英文 TypeError。 */
  assert.ok(/if \(typeof b64 !== 'string'\)/.test(s), 'WRITE_FILE_B64 未校验类型');
  /* 锁的是：空串是最常见的失败形态（"data:,".split(',')[1] === ''）。 */
  assert.ok(/if \(!b64\)\s*throw new Error\('写入内容为空/.test(s), 'WRITE_FILE_B64 未拒绝空内容');
  /* 锁的是：校验不能把正常路径改坏，落盘仍必须走原子写。 */
  assert.ok(/Buffer\.from\(b64, 'base64'\)/.test(s) && /writeFileAtomic/.test(s), '正常写入路径被破坏');
});

t('R41-02 拼接页的进度文案要走 T，且不留空 if 死代码', () => {
  const s = srcText('js/tools/media/img-stitch.js', { keepT: true });
  /* 工具词典已按域拆进 js/tools/i18n/<域>.js（英文模式按需加载），合并读取。 */
  const i18n = readTree('js/tools/i18n', { raw: true });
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
  const s = srcText('js/tools/media/img-dedup.js');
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
  const s = srcText('js/tools/media/img-watermark.js');
  const i18n = readTree('js/tools/i18n', { raw: true });
  const test = srcText('scripts/test-tool-i18n.js');
  /* 锁的是：标记与取词必须同时存在，只加 i18n:true 会隐藏提示却不换文案。 */
  assert.ok(/i18n: true/.test(s), '缺少 i18n: true 标记');
  assert.ok(/const T = \(zh\) => TT\('imgwatermark', zh\)/.test(s), '缺少本页的 T 别名');
  /* 锁的是：词表里必须真有这个域，否则 T 全部回退中文。 */
  assert.ok(/define\('imgwatermark'/.test(i18n), '词表缺 imgwatermark 域');
  /* 锁的是：MIGRATED 是 test-tool-i18n 的唯一数据源，漏登记等于不被校验。 */
  assert.ok(/'js\/tools\/media\/img-watermark\.js'/.test(test), 'MIGRATED 未登记 img-watermark');
  /* 锁的是：带变量的三句必须走占位符，拼接式英文会语序错乱。 */
  assert.ok(/\{ok\} 张\{v\}[\s\S]{0,40}\{left\} 张未处理/.test(i18n), '停止文案未用占位符');
});

  /* 锁的是：标了 i18n:true 就是承诺「正文已翻完」，app.js 会据此隐藏
   * 「正文未翻译」提示 —— 编辑态还留裸中文，等于把提示藏了又没翻。 */
  t('R43-01 text-codec 的编辑态（按钮/标签/归因）必须走 T', () => {
    const s = srcText('js/tools/text-codec.js', { keepT: true });
    /* 锁的是：切换按钮文案不能是裸中文字面量。 */
    assert.ok(!/ui\.btn\('解码'/.test(s), '切换按钮仍写死 btn(解码)');
    assert.ok(!/textContent = decode \? '编码' : '解码'/.test(s), '按钮标签仍在裸中文间切换');
    /* 锁的是：结果区前缀不能拼裸中文。 */
    assert.ok(!/out\.value = '注意：' \+ hint/.test(s), '结果区前缀仍是裸「注意：」');
    assert.ok(!/out\.value = '解码失败：' \+/.test(s), '解码失败前缀仍是裸中文');
    /* 锁的是：内部标识串必须留着中文，否则 catch 里的归因判定失效。 */
    assert.ok(/throw new Error\('无效的十六进制输入'\)/.test(srcText('lib/text-codec-pure.js')), '内部判定标识被翻译了');
  });

  /* 锁的是：拼接式的英文分支容易少拼一段 —— 少的那段在英文界面直接消失。 */
  t('R43-02 定时备份的英文分支必须与中文同构', () => {
    const s = srcText('js/tools/scheduled-backup.js');
    /* 锁的是：incNote 必须同时出现在英文那条串里。 */
    assert.ok(/'Done: '[\s\S]{0,120}?\+ incNote/.test(s), '英文分支漏了 incNote（增量说明在英文界面消失）');
  });

  /* 锁的是：模板字符串进不了 T() 查表，含中文的模板必须改成占位符写法。 */
  t('R43-03 音视频信息页的单位与卡标题不能是裸中文', () => {
    const s = srcText('js/tools/media/av-info.js', { keepT: true });
    /* 锁的是：卡标题不能是含中文的模板串。 */
    assert.ok(!/card-title', `流信息/.test(s), '卡标题仍是含中文的模板串');
    assert.ok(/\+\s*T\(' 秒'\)/.test(s), '时长单位仍是裸「 秒」');
    assert.ok(/\+\s*T\(' 声道'\)/.test(s), '声道单位仍是裸「 声道」');
  });

  /* 锁的是：hash 的 toast 用全角冒号拼接，与词表 '计算失败: {e}' 不是同一个键，
   * 查询落空后英文模式回退中文。 */
  t('R43-04 哈希失败提示必须和词表同键', () => {
    const s = srcText('js/tools/hash.js', { keepT: true });
    /* 锁的是：不能再用全角冒号拼接。 */
    assert.ok(!/toast\('计算失败：' \+/.test(s), '仍在用全角冒号拼接（与词表键不一致）');
    /* 锁的是：走带占位符的那条，且插入值已过人话层（R44 起的口径）。 */
    assert.ok(/T\('计算失败: \{e\}', \{ e: window\.api\.errText\(e\) \}\)/.test(s), '未走带占位符的那条');
  });

  /* 锁的是：侧栏固定 224px、nav-scroll 又是 overflow-x:hidden，英文模块名
   * 没有省略号就会被硬切，末尾半个字母像渲染坏。 */
  t('R43-05 侧栏模块名要有省略号', () => {
    const css = srcText('css/app.css');
    /* 锁的是：侧栏文字要有省略号，否则英文模块名被硬切。 */
    assert.ok(/\.nav-item > span \{[\s\S]{0,220}?text-overflow: ellipsis/.test(css), '侧栏文字缺省略号');
    /* 锁的是：flex 子元素不加 min-width:0，overflow:hidden 不生效。 */
    assert.ok(/\.nav-item > span \{[\s\S]{0,140}?min-width: 0/.test(css), '缺少 min-width: 0（省略号失效）');
  });

  /* 锁的是：fmtTime(undefined/NaN) 会走到最外层分支拼出 "NaN 时 NaN 分" ——
   * 与第十三轮 fmtDate 的 "NaN-NaN-NaN" 是同一个坑，当时只补了 fmtDate。 */
  t('R43-06 fmtTime 遇到无效毫秒要给占位符', () => {
    const UF = require('../lib/ui-format');
    /* 锁的是：fmtTime(undefined/NaN) 会拼出 "NaN 时 NaN 分"。 */
    for (const bad of [null, undefined, NaN, Infinity, -Infinity]) {
      assert.strictEqual(UF.fmtTime(bad), '-', 'fmtTime(' + String(bad) + ') 应返回占位符');
    }
    assert.ok(typeof UF.fmtTime(5000) === 'string' && UF.fmtTime(5000) !== '-', 'fmtTime(5000) 应返回可读时长');
  });

  /* 锁的是：`.textarea` 在 app.css 里不存在（只有 `textarea.input`），
   * 挂这个类等于没有样式 —— 深色主题下是一块白底框。 */
  t('R43-07 乱码修复的输入框要挂存在的类', () => {
    const s = srcText('js/tools/mojibake-fix.js');
    /* 锁的是：不能再挂不存在的 .textarea。 */
    assert.ok(!/class: 'textarea mono'/.test(s), '仍在用不存在的 .textarea 类');
    assert.ok(/class: 'input mono'/.test(s), '没有改挂 .input');
  });

  /* 锁的是：errText 是「系统英文 → 中文人话」的唯一入口，它自己不能走这层
   * —— 一次批量把 e.message 收敛到 errText 时，函数内部那条兜底也被改了，
   * 结果 errText 调用自己，栈溢出（实测过，lint 帮不上忙）。 */
  t('R44-01 errText 内部不能回调自己', () => {
    const s = srcText('js/api.js');
    const body = /function errText\(e\)[\s\S]{0,1600}?\n\s{2,6}\}/.exec(s);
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
      const s = srcText(rel);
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
      const s = srcText(rel);
      /* 锁的是：合法写法只有 `.window.api` 或 `(window.api` 或空格，不能是 \wwindow。 */
      assert.ok(!/[A-Za-z0-9_$]window\.api/.test(s), rel + ' 出现标识符与 window.api 粘连');
    }
  });

  /* 锁的是：内容搜索的正则又回到主进程逐行 test()。
   * 用户正则 + 用户文件 = ReDoS 只差一个表达式：(a+)+$ 对 30 个字符要几十秒，
   * 而同步正则**无法中断**，跑在主进程就是所有窗口一起冻结、停止按钮也点不动。
   * 20MB 的长度闸门对此毫无作用。现在的实现把正则送进 lib/regex-worker
   * （worker_threads + 超时 terminate）。这条盯住「别改回去」。 */
  t('R50-01 内容搜索的正则必须跑在 worker 里，不能回到主线程 test()', () => {
    const s = readMain();
    const seg = s.slice(s.indexOf('CH.CONTENT.SEARCH'), s.indexOf('IPC: 贴图置顶窗口'));
    assert.ok(seg.length > 500, '没定位到 content:search 段，段边界标记可能改了');
    /* 锁的是：content:search 的正则回到主线程（实测 (a+)+ 卡 73 秒）。
     * 正则模式走 runMany（复用 worker、独立线程可终止），只要别在主线程跑。
     * 复现要构造灾难性回溯并等超时，只能源码断言。 */
    assert.ok(/RegexWorker\.run(Many)?\(/.test(seg), 'content:search 没有调用 RegexWorker.run/runMany');
    /* 锁的是：逐行模式里可以 test（转义后的字面量不会回溯），
     * 但正则模式必须走 worker —— 判据是「useRegex 分支里不许出现 .test(」。 */
    const useRegexBranch = seg.slice(seg.indexOf('if (useRegex) {'));
    assert.ok(!/\.test\(/.test(useRegexBranch.split('} else {')[0]),
      'useRegex 分支里仍有 .test()，正则在主线程跑');
    /* 锁的是：content:search 传非 g 标志时 exec() 忽略 lastIndex，永远返回
     * 同一处匹配，hitsByLine 去重后一个文件只剩第一行命中（20 行 error 只报 1 行）。
     * 只能源码断言：要复现得准备多行命中的文件走完整 IPC。 */
    assert.ok(/'gi'\s*:\s*'g'/.test(seg), 'content:search 的 worker 调用没带 g，同一文件只会有第一行命中');
  });

  /* 锁的是：卡片拖拽的"落位动画"又变回看起来有、实际不播的空操作。
   * 原写法在同一帧里连设两次 transform（先位移再清空），浏览器合并成最后一次，
   * 于是松手瞬间跳位；偏移量里还留着 `- w/2 + w/2` 的自抵消。
   * 正确做法必须夹一次强制布局读取（void offsetWidth），否则起始位移不落地。 */
  t('R51-01 拖拽落位动画必须有强制回流，且偏移量不再自抵消', () => {
    /* 用 raw 读，并以**代码锚点**定位（文件头注释里也有"落位动画"四个字，
     * 用它会锚到第 5 行，段落范围就落空了） */
    const s = srcText('js/card-drag.js', { raw: true });
    const i = s.indexOf('const nowRect = rectOf(el)');
    assert.ok(i > 0, '没找到落位动画的代码段（锚点可能改了）');
    const seg = s.slice(i, i + 1600);
    /* 锁的是：这条修复的实现形态必须保持（缺了回归会重现）。
     * 只能源码断言：复现条件需要真实设备 / 长流程操作，CI 上无法构造。 */
    assert.ok(/void\s+el\.offsetWidth/.test(seg), '落位动画没有强制回流，transform 会被同帧合并');
    /* 锁的是：这条修复的实现形态必须保持（缺了回归会重现）。
     * 只能源码断言：复现条件需要真实设备 / 长流程操作，CI 上无法构造。 */
    assert.ok(!/- s\.originRect\.width \/ 2 \+ nowRect\.width \/ 2/.test(seg), '偏移量里的 w/2 又自抵消了');
    /* 锁的是：这条修复的实现形态必须保持（缺了回归会重现）。
     * 只能源码断言：复现条件需要真实设备 / 长流程操作，CI 上无法构造。 */
    assert.ok(/Number\.isFinite\(s\.dropX\)/.test(seg), '没有守卫 pointercancel 没有坐标的情况');
  });

  /* 屏录页的摄像头预览由两条 IPC 的 then 链异步启动（REC.AUDIO_DEVICES →
   * STORE.GET）。设备枚举慢时整条链可能在用户切页之后才跑到，而 generation
   * 序号是「startPreview 自己领的」，永远比不过期 —— 摄像头会被重新打开，
   * 页面已销毁却没人能关。必须有显式的 disposed 标记，且三处齐备。 */
  t('R54-01 屏录页离页后不得由迟到的 camOn 重新打开摄像头', () => {
    const s = srcText('js/tools/media/screen-rec.js', { raw: true });
    /* 锁的是：这条修复的实现形态必须保持（缺了回归会重现）。
     * 只能源码断言：复现条件是真实摄像头 + IPC 时序，CI 上无法构造。 */
    assert.ok(/let disposed = false;/.test(s), '没有 disposed 标记');
    /* 锁的是：startPreview 必须在领号前后都挡住已销毁的页面 */
    const i = s.indexOf('async function startPreview(');
    assert.ok(i > 0, '没找到 startPreview');
    const seg = s.slice(i, i + 700);
    /* 锁的是：这条修复的实现形态必须保持（缺了回归会重现）；只能源码断言，复现条件依赖真实设备或 IPC 时序。 */
    assert.ok(/^\s*async function startPreview\(dshowName\) \{\s*if \(disposed\)\s+return;/.test(seg),
      'startPreview 开头没有 disposed 守卫');
    assert.ok(/if \(disposed \|\| gen !== previewGeneration\)\s+return;/.test(seg),
      'resolveDeviceId 之后没有同时检查 disposed');
    /* 锁的是：这条修复的实现形态必须保持（缺了回归会重现）；只能源码断言，复现条件依赖真实设备或 IPC 时序。 */
    assert.ok(/if \(disposed\)\s+return;/.test(seg.slice(seg.indexOf('await stopPreview();'))),
      'await stopPreview() 之后没有再检查 disposed');
    /* 锁的是：camOn 自己也要挡（它是这条迟到链的入口） */
    const c = s.indexOf('const camOn = () => {');
    assert.ok(c > 0, '没找到 camOn');
    assert.ok(/if \(disposed\)\s+return;/.test(s.slice(c, c + 300)), 'camOn 入口没有 disposed 守卫');
    /* 锁的是：cleanup 置 true、onEnter 复位 —— 少任何一处，要么泄漏要么复用后预览永久失效 */
    const cl = s.lastIndexOf('window.App.onCleanup(() => {');
    assert.ok(cl > 0, '没找到屏录页 cleanup');
    assert.ok(/disposed = true;/.test(s.slice(cl, cl + 700)), 'cleanup 没有把 disposed 置 true');
    const en = s.indexOf('window.App.onEnter(() => {');
    assert.ok(en > 0, '没找到屏录页 onEnter');
    /* 锁的是：这条修复的实现形态必须保持（缺了回归会重现）；只能源码断言，复现条件依赖真实设备或 IPC 时序。 */
    assert.ok(/disposed = false;/.test(s.slice(en, en + 400)), 'onEnter 没有把 disposed 复位');
  });

  /* 目标体积压缩（TARGET.COMPRESS_AV）逐条循环，但"提交"这一步原本裸着：
   * uniqueTarget / moveFile / copyFile 任一抛错就冒到外层 finally，整批中断，
   * 已经压好的 results 随异常一起消失。两处提交都必须降级成单条失败。 */
  t('R55-01 目标体积压缩的单条提交失败不得毁掉整批', () => {
    const s = srcText('ipc/media-ffmpeg.js', { raw: true });
    const a = s.indexOf('if (srcSize <= want) {');
    assert.ok(a > 0, '没找到"源文件已达标"分支');
    const segA = s.slice(a, a + 1400);
    /* 锁的是：这条修复的实现形态必须保持（缺了回归会重现）。
     * 只能源码断言：复现要构造"目标被占用/磁盘满"，CI 上无法构造。 */
    assert.ok(/catch \(err\) \{[\s\S]{0,200}保存失败：/.test(segA),
      '已达标分支的 copyFile 失败仍会中断整批');
    const f = s.indexOf('if (finalOut) {');
    assert.ok(f > 0, '没找到提交分支');
    const segF = s.slice(f, f + 1600);
    /* 锁的是：这条修复的实现形态必须保持（缺了回归会重现）；只能源码断言，复现条件依赖真实设备或 IPC 时序。 */
    assert.ok(/catch \(commitErr\) \{[\s\S]{0,240}保存失败：/.test(segF),
      '提交（moveFile）失败仍会中断整批');
    /* results.push + job:stream 两条都要在失败分支里，否则界面显示"还在跑"、清单缺条 */
    /* 锁的是：这条修复的实现形态必须保持（缺了回归会重现）；只能源码断言，复现条件依赖真实设备或 IPC 时序。 */
    assert.ok(/results\.push\(\{ input, out: null, ok: false[\s\S]{0,300}done: true, ok: false/.test(segF),
      '提交失败没有回报这一条（界面会一直转）');
  });

  /* 7z 加密压缩走的是裸 runCmd（不像解压那样经过 runSeven）。execFile 超时 /
   * 进程被杀时 err.message 是**完整命令行**，里面 -p<密码> 是明文；它会被
   * handle 包成信封、渲染层 toast 出去。runSeven 有脱敏，压缩这条路原先没有。 */
  t('R56-01 加密压缩的超时错误不得回显明文密码', () => {
    const s = srcText('ipc/seven-zip.js', { raw: true });
    /* 锁的是：这条修复的实现形态必须保持（缺了回归会重现）。
     * 只能源码断言：要复现得让 7z 真的超时，CI 上不可控。 */
    assert.ok(/function scrubPwd\(err, password\)/.test(s), '没有可复用的脱敏函数');
    const c = s.indexOf('CH.SEVEN.COMPRESS');
    assert.ok(c > 0, '没找到压缩 handler');
    const seg = s.slice(c, c + 4000);
    /* 锁的是：这条修复的实现形态必须保持（缺了回归会重现）；只能源码断言，复现条件依赖真实设备或 IPC 时序。 */
    assert.ok(/r = await runCmd\(bin, args, \{ timeout: 600000, allowNonZero: true \}\);/.test(seg),
      '压缩的 runCmd 调用形态变了，需重新确认是否有 try');
    assert.ok(/catch \(err\) \{[\s\S]{0,400}scrubPwd\(err, password\)/.test(seg),
      '压缩失败的 catch 没有走 scrubPwd，密码会回显');
    /* 锁的是：runSeven 也别退回内联脱敏（两份实现会分叉） */
    assert.ok(/new Error\(scrubPwd\(err, password\) \|\| '7z 操作失败'\)/.test(s),
      'runSeven 没有复用 scrubPwd');
  });

  /* 剪贴板历史的置顶/删除原先不接 catch：写盘失败时界面已改、磁盘没改，
   * 下次进页面又变回去（删除更糟，用户以为删干净了）。顺序也反了 ——
   * 先删图片再写盘，写盘失败会留下一条打不开的空图条目。 */
  t('R57-01 剪贴板置顶/删除要在写盘失败时回滚，密码框不得进自动填充', () => {
    const s = srcText('js/tools/security.js', { raw: true });
    const p = s.indexOf("btn(item.pinned ? T('取消置顶') : T('置顶')");
    assert.ok(p > 0, '没找到置顶按钮');
    const segP = s.slice(p, p + 1200);
    /* 锁的是：这条修复的实现形态必须保持（缺了回归会重现）。
     * 只能源码断言：要复现得让 store 写盘失败，CI 上不可控。 */
    assert.ok(/catch \(e\) \{[\s\S]{0,220}item\.pinned = !item\.pinned;/.test(segP), '置顶失败没有回滚');
    const d = s.indexOf("btn(T('删除'), 'btn-sm btn-text'");
    assert.ok(d > 0, '没找到删除按钮');
    const segD = s.slice(d, d + 1200);
    /* 锁的是：这条修复的实现形态必须保持（缺了回归会重现）；只能源码断言，复现条件依赖真实设备或 IPC 时序。 */
    assert.ok(/catch \(e\) \{[\s\S]{0,220}history = backup;/.test(segD), '删除失败没有恢复整条历史');
    assert.ok(segD.indexOf('STORE.SET') < segD.indexOf('dropImages([item])'),
      '先删图片再写盘：写盘失败会留下一条打不开的空图条目');
    /* 密码框：autocomplete/spellcheck 关掉，避免密码进自动填充与输入法词库 */
    /* 锁的是：这条修复的实现形态必须保持（缺了回归会重现）；只能源码断言，复现条件依赖真实设备或 IPC 时序。 */
    assert.ok(/autocomplete: 'off', spellcheck: 'false'/.test(s), '密码强度页的输入框缺 autocomplete/spellcheck');
    /* 清空历史同样是"先落盘、成功才清内存与删文件" */
    const c = s.indexOf('清空剪贴板历史');
    assert.ok(c > 0, '没找到清空按钮');
    const segC = s.slice(c, c + 1400);
    /* 锁的是：这条修复的实现形态必须保持（缺了回归会重现）；只能源码断言，复现条件依赖真实设备或 IPC 时序。 */
    assert.ok(/try \{\s+await invoke\(Channels\.CHANNELS\.STORE\.SET, 'clipHistory', \[\]\);\s+\}/.test(segC),
      '清空历史没有保护写盘失败');
    assert.ok(segC.indexOf("'clipHistory', []") < segC.indexOf('history = [];'),
      '清空历史先清内存再写盘：写盘失败时磁盘记录重启后会复活');
  });

  /* 外壳的收藏/最近使用写入原先裸 await：写盘失败时星标已亮、success 却不会弹，
   * 重启后收藏又消失。收藏必须回滚，最近使用至少不能让异常冒泡。 */
  t('R58-01 收藏写盘失败要回滚，最近使用写盘失败不得冒泡', () => {
    const s = srcText('js/app.js', { raw: true });
    const f = s.indexOf('async function toggleFavorite(');
    assert.ok(f > 0, '没找到 toggleFavorite');
    const segF = s.slice(f, f + 1400);
    /* 锁的是：这条修复的实现形态必须保持（缺了回归会重现）。
     * 只能源码断言：要复现得让 store 写盘失败，CI 上不可控。 */
    assert.ok(/catch \(e\) \{[\s\S]{0,220}state\.favorites\.splice\(i, 0, toolId\)/.test(segF),
      '收藏写盘失败没有把移除的那一项插回原位');
    /* 锁的是：这条修复的实现形态必须保持（缺了回归会重现）；只能源码断言，复现条件依赖真实设备或 IPC 时序。 */
    assert.ok(/catch \(e\) \{[\s\S]{0,260}state\.favorites = state\.favorites\.filter/.test(segF),
      '收藏写盘失败没有把新增的那一项撤掉');
    const r = s.indexOf('async function pushRecent(');
    assert.ok(r > 0, '没找到 pushRecent');
    const segR = s.slice(r, r + 900);
    /* 锁的是：这条修复的实现形态必须保持（缺了回归会重现）；只能源码断言，复现条件依赖真实设备或 IPC 时序。 */
    assert.ok(/try \{\s*await invoke\(Channels\.CHANNELS\.STORE\.SET, 'recents', state\.recents\);\s*\}\s*catch \(e\) \{\s*\}/.test(segR),
      '最近使用写盘失败仍会冒泡成未捕获异常');
    /* 两段独立读取不能再互相嵌套 */
    const l = s.indexOf('async function loadUserData(');
    const segL = s.slice(l, l + 1600);
    /* 锁的是：两段互不相关的读取不能再套进同一个 try —— 套在一起时 hk 的
     * 使用被挤在内层 try 之后，谁把那一行挪进内层，hk 就静默变成 undefined。
     * 只能源码断言：这种"结构退化"不会让任何行为测试变红。 */
    assert.ok(segL.indexOf("'settings.hotkeys'") < segL.indexOf("'toolOrder'"), '读取顺序被调换');
    /* 锁的是：同上，内层 try 一旦重新套住 toolOrder 那一段，hk 就可能被内层 catch 吞掉。 */
    assert.ok(!/try \{\s*const to = await invoke[\s\S]{0,80}state\.hotkeys =/.test(segL),
      'hotkeys 与 toolOrder 的读取又被套进同一个 try 里');
  });

  /* 定时备份的分支原先被嵌进「清扫循环」的 else-if 里：外层已经确定
   * type 是 clean，那个条件永远为假 —— 定时备份一次都没执行过，
   * 到点只发一条用户填的描述，看起来像备份完成。这是数据安全级缺陷。 */
  t('R65-01 定时备份必须与清理平级分派，不得再嵌进清扫循环', () => {
    const s = srcText('ipc/scheduler.js');
    /* 锁的是：schedFire 必须按类型平级分派（clean / backup / 提醒）。
     * 只要备份又变回 clean 分支内部的 else-if，这条就会红。 */
    assert.ok(/if \(s\.type === 'clean'\)\s*fireClean\(s\);[\s\S]{0,80}?else if \(s\.type === 'backup'\)\s*fireBackup\(s\);/.test(s),
      'schedFire 没有平级分派 backup');
    const iClean = s.indexOf('function fireClean(');
    const iBackup = s.indexOf('function fireBackup(');
    assert.ok(iClean > 0 && iBackup > iClean, '没找到 fireClean / fireBackup');
    /* 锁的是：备份实现不能出现在 fireClean 的函数体里 —— 那正是原来
     * 「清扫循环里写备份」的形态，条件永远为假。 */
    assert.ok(!/copyTreeImpl/.test(s.slice(iClean, iBackup)), '备份逻辑又嵌进了清扫函数');
    const segBackup = s.slice(iBackup, iBackup + 900);
    /* 锁的是：备份失败必须发一条带原因的失败通知，不能静默。 */
    assert.ok(/catch \(err\) \{[\s\S]{0,200}定时备份失败/.test(segBackup), '备份失败没有发通知');
  });

  /* 状态栏的内存百分比来自 os.totalmem()，虚拟化/受限容器里它可能返回 0，
   * 于是 1-0/0 得 NaN，界面显示「内存 NaN%」。硬件页早就防了，状态栏没防。 */
  t('R66-01 sys:stats 的内存百分比要在数据出口防 NaN', () => {
    const s = srcText('main.js');
    /* 锁的是：memPct 必须先判 totalMem > 0 再算 —— 防线要收在数据出口，
     * 否则每个订阅点（状态栏、进程页）都得各防一遍。 */
    assert.ok(/const memPct = totalMem > 0 \? /.test(s), 'memPct 没有防 totalMem 为 0');
    /* 锁的是：send 里不能再出现会产出 NaN 的裸算式。 */
    assert.ok(!/memPct: Math\.round\(\(1 - freeMem \/ totalMem\)/.test(s), 'send 里仍是会产 NaN 的写法');
  });

  /* 定时备份页原来订阅的是 JobPrefix.subscribe（只监听 job:stream），
   * 而主进程这条链路发的是 job:progress —— 一条都收不到；同时 curJobId 从未赋值，
   * 「停止」只改文案、杀不掉任务，离页也留不下 keptJobId。 */
  t('R67-01 定时备份：进度订阅走 job:progress 且能认领 jobId', () => {
    const s = srcText('js/tools/scheduled-backup.js');
    /* 锁的是：必须监听 job:progress —— JobPrefix.subscribe 只认 job:stream，
     * 用它订阅等于永远收不到进度，界面卡在「正在统计并复制…」。 */
    assert.ok(/api\.on\('job:progress'/.test(s), '没有订阅 job:progress');
    /* 锁的是：同通道还有 hash/split/scan，必须按 kind 过滤，否则别的任务会改本页文案。 */
    assert.ok(/d\.kind !== 'backup'/.test(s), '没有按 kind 过滤');
    /* 锁的是：首个事件必须认领 id 存进 curJobId —— 否则停止/离页都杀不掉主进程的复制。 */
    assert.ok(/if \(!curJobId\)\s+curJobId = d\.id;/.test(s), 'curJobId 没有被赋值');
    const m = srcText('ipc/fs-backup.js');
    /* 锁的是：开跑前补发一条 0 进度，扫描期（首个真实进度到来前）也能被认领与取消。 */
    assert.ok(/kind: 'backup', files: 0, size: 0/.test(m), '主进程没有补发初始进度');
  });

  t('R67-02 目录列举要带 mtime，备份历史才能按时间排序', () => {
    const m = srcText('ipc/fs-ops.js');
    /* 锁的是：children 项必须带 mtime ——「最近备份」按它倒序并显示时间，
     * 缺了就是恒 undefined：排序失真、时间列永远「—」。 */
    assert.ok(/isDir, size, files: n, mtime \}/.test(m), 'children 项没有 mtime');
    assert.ok(/mtime = st\.mtimeMs \|\| 0/.test(m), '没有取 mtimeMs');
  });

  t('R67-03 增量备份的停止文案不能说「已清理」', () => {
    const s = srcText('js/tools/scheduled-backup.js');
    /* 锁的是：增量模式是直接写进上次的备份目录、写完的文件不会回滚，
     * 沿用全量的「已复制的文件已清理」会让用户以为目标还是干净的上一次备份。 */
    assert.ok(/增量模式下已复制完的文件会保留/.test(s), '增量停止文案仍是全量的「已清理」');
  });

  t('R67-04 备份历史的表格必须走 renderTable 的对象签名', () => {
    const s = srcText('js/tools/scheduled-backup.js');
    /* 锁的是：必须用对象签名调用 renderTable（唯一支持的形态）。 */
    assert.ok(/renderTable\(\{/.test(s), 'renderTable 没有用对象签名');
    /* 锁的是：列定义要走 columns 数组，而不是把标题当第一个位置参数。 */
    assert.ok(/columns: \[/.test(s), '没有 columns 定义');
    /* 锁的是：不能残留 renderTable([ 这种位置参数写法。 */
    assert.ok(!/renderTable\(\s*\[/.test(s), '仍在用位置参数传列标题');
  });

  t('R71-01 PDF 页码范围必须先把两端夹进 [1,max] 再循环', () => {
    const s = srcText('js/tools/pdf-pages.js');
    /* 锁的是：`1-1000000000` 这种手滑输入，原来要跑十亿次循环靠 if 过滤，
     * 渲染进程会卡死几十秒（「删除这些页」看起来没反应）。 */
    assert.ok(/a = Math\.max\(1, a\)/.test(s), '区间左端没有夹取');
    assert.ok(/b = Math\.min\(max, b\)/.test(s), '区间右端没有夹取');
    /* 锁的是：夹取必须在 for 之前，循环体里不能再留着逐条 if 过滤的写法。 */
    assert.ok(!/for \(let i = a; i <= b; i\+\+\) if \(i >= 1 && i <= max\)/.test(s), '仍在循环体里逐条过滤');
  });

  t('R72-01 音频剪辑的「起点」单位必须和主进程一致（秒）', () => {
    const s = srcText('js/tools/media/audio-cut.js');
    /* 锁的是：placeholder 不能是 "00:00" —— 主进程只做 Number(ss)，
     * 时间码会变 NaN 被拦成「必须是秒数」，提示语与填写格式自相矛盾。 */
    assert.ok(!/placeholder: '00:00'/.test(s), '起点的 placeholder 仍是时间码');
    /* 锁的是：含冒号的输入要在渲染层折算成秒，老用户的 mm:ss 习惯不能直接报错。 */
    assert.ok(/ssText\.includes\(':'\)/.test(s), '没有把 mm:ss 折算成秒');
    /* 锁的是：真正发给主进程的是折算后的 ssVal，而不是原始输入框文本。 */
    assert.ok(/ss: ssVal/.test(s), '传给主进程的仍是原始文本');
  });

  t('R74-01 相似图比对的汉明距离要提前剪枝', () => {
    const s = srcText('js/tools/media/img-dedup.js');
    /* 锁的是：距离一旦超过阈值就停 —— 大目录里 O(n²)×64 的比较会把界面卡住几十秒。 */
    assert.ok(/k < 64 && dist <= thresh/.test(s), '汉明距离循环没有提前退出');
  });

  t('R75-01 ffprobe 输出解析失败要给中文原因', () => {
    const s = (srcText('ipc/media-ffmpeg.js') + '\n' + srcText('ipc/media-convert-args.js') + '\n' + srcText('ipc/media-encode-tools.js') + '\n' + srcText('ipc/media-rec.js'));
    /* 锁的是：JSON.parse(ffprobe.stdout) 必须包 try —— 损坏文件会抛
     * 「Unexpected end of JSON input」，用户看不出是文件问题。 */
    assert.ok(/无法解析该文件的音视频信息/.test(s), 'ffprobe 解析失败没有中文提示');
  });

  t('R76-01 重复文件查找要能中止大目录扫描', () => {
    const s = (srcText('js/tools/file-tools.js') + '\n' + srcText('js/tools/file-search.js'));
    /* 锁的是：DEDUPE 是逐文件算 MD5，几十万文件要几分钟，必须有可点的停止按钮。 */
    assert.ok(/const stopDedupeBtn = btn\('停止'/.test(s), '查重页没有停止按钮');
    /* 锁的是：job id 由主进程生成，只能从 job:progress 认领，否则停止时无 id 可杀。 */
    assert.ok(/if \(d\.id\)\s*dedupeJobId = d\.id/.test(s), '没有从进度事件认领 dedupe 的 job id');
    /* 锁的是：停止必须真的发 job:kill —— 只把界面状态改掉、任务继续跑是最坏的结果。 */
    assert.ok(/JOB\.KILL, jid/.test(s), '停止没有调用 job:kill');
  });

  t('R77-01 局域网扫描要能中止（主进程早就支持，界面没接）', () => {
    const s = srcText('js/tools/lan-scan.js');
    const m = srcText('ipc/net-lan.js');
    /* 锁的是：界面必须有「停止」按钮，并且真的发 job:kill 去中止这一轮扫描。 */
    assert.ok(/const stopBtn = btn\('停止'/.test(s), '局域网扫描页没有停止按钮');
    /* 锁的是：job id 由主进程生成，只能从 job:progress 认领，否则停止时没 id 可杀。 */
    assert.ok(/if \(d\.id\)\s+curJobId = d\.id/.test(s), '没有从进度事件认领 job id');
    /* 锁的是：主进程的 LAN.SCAN 确实注册了 kill 句柄 —— 界面的停止才有意义。 */
    assert.ok(/jobs\.set\(id, \{ cancel: \(\) => \{ cancelRef\.canceled = true; \} \}\)/.test(m),
      'net-lan 的 LAN.SCAN 没有注册可取消的 job');
    /* 锁的是：用户主动停止时主进程抛的「已取消」不能显示成红色报错。 */
    assert.ok(/if \(stopRequested\)/.test(s), '停止后的取消异常没有特判');
  });

  t('R78-01 破坏性确认必须走 danger（覆盖 hosts / 删快捷项）', () => {
    const net = (srcText('js/tools/net-tools.js') + '\n' + srcText('js/tools/net-extra.js'));
    const launch = srcText('js/tools/launch.js');
    /* 锁的是：还原 hosts 是拿备份整体覆盖系统文件，确认框必须 danger: true。 */
    const iHosts = net.indexOf("'还原 Hosts'");
    assert.ok(iHosts > 0, '找不到「还原 Hosts」确认框');
    assert.ok(/danger:\s*true/.test(net.slice(iHosts, iHosts + 420)), '还原 hosts 的确认框没有 danger: true');
    /* 锁的是：删除快捷项属于删除类确认，同页其它删除入口都是红色。 */
    const iQuick = launch.indexOf("'删除快捷项'");
    assert.ok(iQuick > 0, '找不到「删除快捷项」确认框');
    assert.ok(/danger:\s*true/.test(launch.slice(iQuick, iQuick + 240)), '删除快捷项的确认框没有 danger: true');
  });

  t('R79-01 本机端口扫描要有进度、能停止、防重入', () => {
    const s = (srcText('js/tools/net-tools.js') + '\n' + srcText('js/tools/net-extra.js'));
    /* 锁的是：主进程每 100 个端口发一次 kind:'ports' 的进度，界面必须订上并显示 done/total。 */
    assert.ok(/d\.kind !== 'ports'/.test(s), '端口扫描没有订阅 kind:ports 进度');
    /* 锁的是：扫 1-65535 要等一两分钟，必须有能真的杀主进程任务的停止按钮。 */
    assert.ok(/JOB\.KILL, jid/.test(s) && /curJobId = d\.id/.test(s), '端口扫描的停止没有认领 job id 或没有调用 job:kill');
    /* 锁的是：双击「开始扫描」不能并发跑两份（两份都会写 result/status）。 */
    assert.ok(/guard\(scanOnce/.test(s), '端口扫描没有用 guard 防重入');
  });

  t('R80-01 PDF 页码页的「另存为」必须防重入', () => {
    const s = srcText('js/tools/pdf-pages.js');
    /* 锁的是：saveAs 里的 ++pagesRunSeq 又是"离页不写盘"的判据，双击两次会让
     * 第一个保存框选完路径后静默 return（用户以为存了，其实没存）。 */
    assert.ok(/guard\(saveAs,/.test(s), '「另存为」没有用 guard 防重入');
    /* 锁的是：生成/等待保存框期间按钮要置灰，用户才知道正在处理。 */
    assert.ok(/saveBtn\.disabled = true/.test(s) && /saveBtn\.disabled = false/.test(s),
      '「另存为」按钮没有在生成期间禁用/恢复');
  });

  t('R81-01 图片打乱的像素上限要按十进制写、提示说人话', () => {
    const s = srcText('js/tools/media/img-scramble.js');
    /* 锁的是：像素计数不能用 1024 进位（16*1024*1024 = 1677 万，和注释/提示都对不上）。 */
    assert.ok(/MAX_PIXELS = 16 \* 1000 \* 1000/.test(s), '像素上限还在用 1024 进位');
    /* 锁的是：超限提示要直接说「1600 万像素」，不能出现 MAX_PIXELS/1048576 这种「16 百万像素」。 */
    assert.ok(/超过 1600 万像素/.test(s), '超限提示没有说清是 1600 万像素');
    assert.ok(!/MAX_PIXELS \/ 1048576/.test(s), '超限提示仍在按 1048576 换算成「百万像素」');
  });

  t('R83-01 周期任务行的「删除」必须先确认（同页其余删除都确认）', () => {
    const s = (srcText('js/tools/sys-tools.js') + '\n' + srcText('js/tools/sys-extra.js'));
    /* 锁的是：删除一条「每天 03:00 自动备份」的配置原来是点一下就没，
     * 而同一页的结束进程 / 永久删除自启项 / 清空回收站都有 confirmBox ——
     * 列表行窄、删除按钮紧贴文字，误触成本不对等。 */
    assert.ok(/title: '删除周期任务'[\s\S]{0,200}danger: true/.test(s),
      '周期任务的删除没有走 confirmBox(danger)');
    /* 锁的是：确认框要带上被删的那条任务的描述，否则用户不知道删的是哪条。 */
    assert.ok(/message: '删除「\{v0\}」？删除后需要重新添加。'/.test(s), '确认框没有写明要删除哪条任务');
    /* 锁的是：取消之后不能再调 SCHED.REMOVE —— 早退必须 return。 */
    assert.ok(/okText: '删除' \}\)\)\) return;/.test(s) || /okText: '删除'[^;]{0,40}return;/.test(s),
      '确认框取消后没有 return，仍会删除任务');
  });

  t('R83-02 定时备份在列表里不能被写成「自动清理临时文件」', () => {
    const s = (srcText('js/tools/sys-tools.js') + '\n' + srcText('js/tools/sys-extra.js'));
    /* 锁的是：SCHED 的类型里有 backup，但列表文案原来只有一个 else 兜「清理」，
     * 于是「每天 03:00 自动备份 D:\a → E:\b」被显示成「每天 03:00 自动清理
     * 本应用临时文件」、标签还是「提醒」—— 到点其实在复制整个目录。 */
    assert.ok(/s\.type === 'backup' \? '每天 \{v0\} 自动备份/.test(s),
      '周期任务列表没有为 backup 单独生成描述');
    /* 锁的是：备份任务的标签必须是「备份」，不能和提醒共用「提醒」。 */
    assert.ok(/s\.type === 'backup' \? '备份' :/.test(s), '备份任务的标签没有区分开');
    /* 锁的是：清理仍然是绿色标签、备份用蓝色（沿用原有配色，不引入新变量）。 */
    assert.ok(/s\.type === 'clean' \? 'tag-green' : 'tag-blue'/.test(s), '标签配色被改动');
  });

t('R85-01 pdf-plus 两处页码范围都容错反向区间与波浪号', () => {
  const s = srcText('js/tools/pdf-plus.js');
  /* 锁的是：pdf-plus 里「生成 PDF」与「提取文字」各有一份内联的页码范围解析，
   * 原来只认 `-`、且不交换两端。同一串 `5-3` / `1~3` 在「PDF 页面管理」
   * （parseRange 会交换并认 `~`）能生效，在这两个功能里却静默无效。 */
  const tilde = (s.match(/\/\^\(\\d\+\)\\s\*\[-~\]\\s\*\(\\d\+\)\$\/\.exec\(t\)/g) || []).length;
  assert.strictEqual(tilde, 2, '两处区间正则都要接受 ~，实际匹配 ' + tilde + ' 处');
  /* 锁的是：反向区间必须交换两端 —— 否则 `5-3` 一页都不处理且不给提示。 */
  const swap = (s.match(/if \(a > b\)\s*\[a, b\] = \[b, a\];/g) || []).length;
  assert.strictEqual(swap, 2, '两处都要交换反向区间，实际 ' + swap + ' 处');
  /* 锁的是：交换必须发生在夹取之后之前都无所谓的范围内 —— 夹取仍要在循环前，
   * 否则 `1-1000000000` 又回到逐次空转（R71 修的就是这个）。 */
  assert.ok(/a = Math\.max\(1, a\);\s*b = Math\.min\(total, b\);\s*for \(let i = a; i <= b; i\+\+\)\s*set\.add\(i - 1\);/.test(s),
    '生成 PDF 那处没有在循环前夹取两端');
});

t('R86-01 sys-tools 三处慢查询在刷新/操作后必须绕过缓存', () => {
  const s = (srcText('js/tools/sys-tools.js') + '\n' + srcText('js/tools/sys-extra.js'));
  /* 锁的是：主进程给 RESTORE_LIST(60s) / RESTORE_STORAGE(120s) /
   * WINMGR.LIST(30s) 加了缓存，而这三个页面在「刷新」和每次写操作之后
   * 都重读一次 —— 不传 force 的话列表最多两分钟不变，用户会以为
   * 创建还原点、置顶窗口这些操作没生效，反复点。 */
  /* 锁的是：还原点列表没传 force —— 创建/删除后列表最多 60 秒不变。 */
  assert.ok(/RESTORE_LIST, \{ force: !!force \}/.test(s), '还原点列表没有传 force');
  /* 锁的是：卷影存储没传 force —— 删除还原点后占用数字不动。 */
  assert.ok(/RESTORE_STORAGE, \{ force: !!force \}/.test(s), '卷影存储没有传 force');
  /* 锁的是：窗口列表没传 force —— 置顶后标签与按钮停在旧状态。 */
  assert.ok(/WINMGR\.LIST, \{ force: !!force \}/.test(s), '窗口列表没有传 force');
  /* 锁的是：写操作成功后只调 load()（走缓存）—— 列表看不到刚做的改动。 */
  assert.ok(/toast\('已创建还原点', 'success'\);\s*load\(true\);/.test(s), '创建还原点后没有强制刷新');
  assert.ok(/toast\('已删除全部还原点', 'success'\);\s*load\(true\);/.test(s), '删除全部还原点后没有强制刷新');
  assert.ok(/toast\('已' \+ \(w\.topmost \? '取消置顶' : '置顶'\), 'success'\);\s*load\(true\);/.test(s),
    '置顶之后没有强制刷新窗口列表');
});

t('R86-02 win-layout 与磁盘用量也走强制刷新', () => {
  const wl = srcText('js/tools/win-layout.js');
  /* 锁的是：窗口布局页的「刷新」点下去仍是 30 秒前的窗口列表 ——
   * 刚关掉的窗口还在、刚打开的看不见。 */
  assert.ok(/WINMGR\.LIST, \{ force: true \}/.test(wl), '窗口布局页枚举窗口没有绕缓存');
  const st = (srcText('js/tools/sys-tools.js') + '\n' + srcText('js/tools/sys-extra.js'));
  /* 锁的是：离开再回来时磁盘容量仍读 60 秒缓存，插拔 U 盘看不出来。 */
  assert.ok(/function loadDisks\(force\)/.test(st), 'loadDisks 没有 force 参数');
  assert.ok(/SYS\.HW_INFO, !!force\)/.test(st), '磁盘用量没有把 force 传下去');
  assert.ok(/window\.App\.onEnter\(\(\) => \{ bindStats\(\); loadDisks\(true\); \}\);/.test(st),
    '复用回页时没有强制刷新磁盘用量');
});

t('R87-01 内容搜索遇到灾难性回溯：首个超时就整趟停，并说清原因', () => {
  const s = srcText('ipc/content-search.js');
  /* 锁的是：正则超时只跳过当个文件、继续扫下一个 —— 灾难性回溯是表达式本身
   * 的性质，200 个文本文件的目录要空转 10 分钟（每个 3 秒），进度条一直在动、
   * 命中一直是 0，用户会以为只是"搜得慢"。 */
  assert.ok(/if \(typeof r\.timedOutAt === 'number'\) \{\s*slowTimedOut = true;\s*cancelRef\.canceled = true;\s*return;\s*\}/.test(s),
    '正则超时后没有中止整趟搜索');
  /* 锁的是：中止了却只报「完成：命中 0 行」，用户不知道是正则的问题。 */
  assert.ok(/slowTimedOut\s*\?\s*\('正则在 '/.test(s), '中止后没有给出可操作的说明');
  assert.ok(/灾难性回溯/.test(s), '说明里没点出灾难性回溯');
  /* 锁的是：又回到"按文件计数、跑完再说"的旧实现。 */
  assert.ok(!/slowFiles/.test(s), '旧的 slowFiles 计数逻辑还在');
});

t('R88-01 内容搜索的正则改为按批复用同一个 worker（不再每文件起一个）', () => {
  const m = srcText('ipc/content-search.js');
  const w = srcText('lib/regex-worker.js');
  /* 锁的是：每文件调一次 run()，实测单次 24ms 里 23ms 是 worker 启动——
   * 50 个文件 1100ms，批量后 29ms，差 38 倍。 */
  assert.ok(/RegexWorker\.runMany\(q, ci \? 'gi' : 'g', items/.test(m), '主进程没走批量接口');
  assert.ok(!/RegexWorker\.run\(q, ci/.test(m), '仍在每文件起一个 worker');
  /* 锁的是：攒批之后最后不足一批的没人跑，尾部文件永远搜不到。 */
  assert.ok(/await flushRegex\(\);\s*\n\s*sendBatch\(\);/.test(m), 'walkDir 结束后没有 flush 尾批');
  /* 锁的是：批量实现里漏了空匹配防死循环 / 非 g 只取一次，会卡到超时。 */
  assert.ok(/if \(m\[0\] === ''\) \{ if \(!step\) break; re\.lastIndex\+\+; continue; \}/.test(w),
    'runMany 的 worker 源码丢了空匹配保护');
  assert.ok(/timedOutAt: i/.test(w), 'runMany 超时没指明是第几条');
});

t('R90-01 正则测试页的「替换」真的算出替换结果', () => {
  const s = srcText('js/tools/json-regex.js');
  /* 锁的是：页面有替换输入框、替换结果框、复制按钮，desc 还写着「批量替换」，
   * 但 fire() 从没读过 replaceIn、也没往 replOut 写过 —— 用户填好替换串
   * 只看到一个空盒子，复制按钮永远复制空字符串。 */
  assert.ok(/if \(!replaceIn\.value \|\| !matches\.length\)\s*return;/.test(s), '替换输入框没有被读取');
  /* 锁的是：只做了「非空就显示点什么」的假动作，仍然没算替换结果；
   * 现在替换也走 Worker（RW.replace），结果写进 replOut。 */
  assert.ok(/RW\.replace\(patternIn\.value, flags, text, replaceIn\.value/.test(s)
    && /replOut\.value = rr\.text \|\| '';/.test(s),
    '没有真正执行替换，只是留了个空框');
  /* 锁的是：替换又跑一遍用户正则却没兜错 —— 非法替换串（$ 后面跟错东西）
   * 会抛异常，界面需要给出提示而不是静默空框。 */
  assert.ok(/替换失败：' \+ window\.api\.errText\(e\)/.test(s), '替换抛错时没有提示');
});

t('R90-02 PDF 转图片的清晰度夹取、翻译截断要说出来', () => {
  const s = srcText('js/tools/office.js') + '\n' + srcText('js/tools/office-text.js');
  /* 锁的是：input 的 max=4 只挡步进按钮，用户直接敲 40 就按 40 倍渲染 ——
   * A4 单页 23800px 宽、约 3GB 的 canvas，渲染线程崩溃白屏。 */
  assert.ok(/const scale = Number\.isFinite\(rawScale\) \? Math\.min\(4, Math\.max\(1, rawScale\)\) : 2;/.test(s),
    '清晰度没有夹到 1-4');
  /* 锁的是：夹取了却不告诉用户，最后状态栏写着「完成」，其实不是他要的倍率。 */
  assert.ok(/已按 \{v1\} 倍渲染/.test(s), '夹取后没有在结果里说明');
  /* 锁的是：粘 8000 字只翻前 4500 字，界面一声不吭，用户以为全文都译完了。 */
  assert.ok(/const cutOff = srcText\.length > 4500;/.test(s), '没有判断翻译是否被截断');
  /* 锁的是：判断了截断却只在内部用一下，界面上仍然看不到任何提示。 */
  assert.ok(/只翻译了前 4500 字/.test(s), '截断没有提示');
});

t('R92-01 PDF 操作的状态行要真的写、分片大小不能被 `|| 10` 悄悄换成 10MB', () => {
  const s = srcText('js/tools/office.js');
  /* 锁的是：pdf-tools 的 status span 创建了、塞进卡片了，四个操作却只弹 toast ——
   * 卡片底部永远空一行，toast 消失后用户再看不出结果存在哪。 */
  assert.ok(/status\.innerHTML = '<span class="status-ok">✓ 已合并 \{v0\} 份<\/span>/.test(s),
    '合并没有写状态行');
  /* 锁的是：仅合并写了、提取/拆分/旋转仍是空行。 */
  assert.ok(/✓ 已提取 \{v0\} 页/.test(s), '提取没有写状态行');
  assert.ok(/✓ 已拆分为 \{v0\} 个文件/.test(s), '拆分没有写状态行');
  assert.ok(/✓ 已旋转 \{v0\}°/.test(s), '旋转没有写状态行');
  const ft = (srcText('js/tools/file-tools.js') + '\n' + srcText('js/tools/file-search.js'));
  /* 锁的是：`parseInt(0.5) || 10` —— 想要 0.5MB 分片，得到 10MB，粗了 20 倍。 */
  assert.ok(!/parseInt\(sizeIn\.value\) \|\| 10/.test(ft), '分片大小还在用 `|| 10` 兜底');
  /* 锁的是：非法输入仍然被静默替换成默认值，用户以为按自己的值分了。 */
  assert.ok(/请输入大于 0 的分片大小/.test(ft), '非法分片大小没有提示');
});

t('R93-01 端口扫描收尾后的「停止」不能把状态卡在正在停止；PNG+指定质量要说明滑杆无效', () => {
  const net = (srcText('js/tools/net-tools.js') + '\n' + srcText('js/tools/net-extra.js'));
  /* 锁的是：没有 scanning 标记 —— 对话框在扫描刚结束那一瞬仍是「正在停止…」，
   * JOB.KILL 抛错被吞掉，状态永远停在那一句，结果表却已画出来。 */
  assert.ok(/let scanning = false;/.test(net), '没有扫描中标记');
  /* 锁的是：停止按钮只看 curJobId，不区分"还在扫"与"已经扫完"。 */
  assert.ok(/if \(!scanning \|\| !curJobId\) \{/.test(net), '停止按钮没有判断扫描是否已结束');
  /* 锁的是：KILL 之后不校正状态 —— 又回到卡在「正在停止…」。 */
  assert.ok(/if \(!scanning\)\s*status\.textContent = '已停止扫描';/.test(net), 'KILL 后没有校正状态行');

  const ic = srcText('js/tools/media/img-compress.js');
  /* 锁的是：选 PNG + 指定质量时滑杆仍可调 —— toDataURL 忽略 quality，
   * 用户调到 10 发现体积一点没变（甚至更大）。 */
  assert.ok(/const pngAtQuality = fmtSel\.value === 'image\/png' && modeSel\.value === 'quality';/.test(ic),
    '没有识别 PNG+指定质量这个空转组合');
  /* 锁的是：只是灰掉滑杆、不说原因，用户照样不知道该怎么办。 */
  assert.ok(/PNG 是无损格式，质量数值对体积无效/.test(ic), '没有给出原因与替代做法');
});

t('R94-01 宽度框写错不能被悄悄当成 1 像素（抽帧与批量处理）', () => {
  const vf = srcText('js/tools/media/video-frames.js');
  /* 锁的是：宽度仍走 `+value || 0` 再 Math.max(1) —— 敲 `abc` 得到 1px。 */
  assert.ok(/if \(!Number\.isFinite\(wv\) \|\| wv <= 0\) \{/.test(vf), '抽帧宽度没有校验');
  assert.ok(/return \{ error: '宽度必须是正整数（留空 = 原尺寸）' \};/.test(vf), '抽帧宽度没有给出非法提示');
  assert.ok(/wv < 16 \|\| wv > 8192/.test(vf), '抽帧宽度范围必须与主进程一致（16–8192）');
  /* 锁的是：校验了却没有中止（照样弹目录框、照样导出 1px 图）。 */
  assert.ok(/return toast\(width\.error, 'warn'\);/.test(vf), '抽帧宽度非法时没有中止');
  /* 锁的是：只改校验、请求参数仍用旧表达式 —— 等于没改。 */
  assert.ok(/width: width\.value/.test(vf), '抽帧请求没有用校验后的宽度');

  const ib = srcText('js/tools/media/img-batch.js');
  /* 锁的是：宽/高仍用 `Math.max(1, Math.round(+el.value) || 0)` —— 整批压成 1px。 */
  assert.ok(/const dimOf = \(el, label\) => \{/.test(ib), '批量处理的宽高没有校验');
  /* 锁的是：在建输出目录之后才报错，留一个空目录。 */
  assert.ok(ib.indexOf('const wReq = dimOf(widthIn') < ib.indexOf('await ensureBatchOutDir'),
    '宽高校验晚于建目录');
  /* 锁的是：循环里又回退到旧表达式。 */
  assert.ok(/if \(wReq \|\| hReq\) \{/.test(ib), '循环里没有使用预校验后的宽高');
});

t('R95-01 随机字符串的「长度上限」只提示一次；链条「包名」不能当路径用', () => {
  const dev = srcText('js/tools/dev.js');
  /* 锁的是：toast 仍在 1000 次的循环体里 —— 长度填 10 万会被同一条提示糊满屏幕。 */
  assert.ok(/if \(wantLen > len\)\s*toast\('长度上限 65536', 'warn'\);/.test(dev),
    '长度上限提示没有收成一次');
  assert.ok(/function prepareStringGen\(n\)[\s\S]{0,800}?if \(wantLen > len\)\s*toast\('长度上限 65536', 'warn'\);/.test(dev),
    '长度上限提示不在循环外的预处理里');
  const ch = srcText('js/tools/chain.js');
  /* 锁的是：包名原样拼进 `dir + '/' + name + '.zip'` —— 填 ..\..\x 就写出源目录外。 */
  const safeLine = ch.split('\n').find((l) => l.includes('const safeName =')) || '';
  assert.ok(safeLine.includes('name.replace(/[\\\\/:*?"<>|]/g, \'_\')'),
    '包名没有过滤路径分隔符与非法字符');
  /* 锁的是：过滤了却仍用原始 name 拼路径 —— 等于没过滤。 */
  assert.ok(/dir \+ '\/' \+ safeName \+ '\.zip'/.test(ch), '输出路径没有使用过滤后的包名');
});

t('R96-01 文本统计两把尺要一致；Title Case 不能把 don\'t 拆成 Don\'T', () => {
  const tt = srcText('js/tools/text-tools.js');
  /* 锁的是：「不含空白」用 UTF-16 码元、总字符用码点 —— 含 emoji 时
   * 不含空白会比总字符还大，两个数字并排自相矛盾。 */
  assert.ok(/const noSpace = \[\.\.\.text\.replace\(\/\\s\/g, ''\)\]\.length;/.test(srcText('lib/text-tools-pure.js')),
    '不含空白仍按码元计数');
  /* 锁的是：Title Case 仍用 \\b[a-z] —— 撇号被当成词边界，don\'t → Don\'T。 */
  assert.ok(!/replace\(\/\\b\[a-z\]\/g/.test(tt), 'Title Case 仍按 \\b 切词');
  const title = (s) => s.toLowerCase().replace(/(^|[\s\-_([{/])([a-z])/g, (m, p, c) => p + c.toUpperCase());
  /* 锁的是：缩写词被拆成两个大写。 */
  assert.strictEqual(title("don't stop now"), "Don't Stop Now");
  /* 锁的是：修了撇号却不再处理连字符/下划线后的词首。 */
  assert.strictEqual(title('foo-bar baz_qux'), 'Foo-Bar Baz_Qux');
});

t('R97-01 浏览器演示模式写满 localStorage 时不能静默成功', () => {
  const api = srcText('js/api.js');
  /* 锁的是：lsSet 仍空 catch 吞掉 QuotaExceededError，STORE.SET 照旧回 true。 */
  assert.ok(/catch \(e\) \{\s*return false;\s*\}/.test(api), 'lsSet 没有把写入失败返回给调用方');
  /* 锁的是：模拟分支直接 return true，界面会弹「已保存」而内容已经丢了。 */
  assert.ok(/if \(!lsSet\(args\[0\], args\[1\]\)\)/.test(api), 'STORE.SET 模拟分支没有检查写入结果');
  /* 锁的是：抛的必须是带「没有保存成功」的可见错误，而不是继续往下走。 */
  assert.ok(/这次没有保存成功/.test(api), '失败提示里没有说清这次没保存');
});

t('R97-02 剪贴板预览截断要留痕', () => {
  const src = srcText('js/clip-actions.js');
  /* 锁的是：预览仍是裸 slice(0,600)，用户看不出后面还有内容。 */
  assert.ok(!/textContent = \(clip && clip\.text \? clip\.text : ''\)\.slice\(0, 600\)/.test(src), '剪贴板预览仍是硬切 600 字');
  /* 锁的是：超长时要有省略号与「全文 N 字」说明。 */
  assert.ok(/clipText\.length > 600 \? '…' : ''/.test(src), '截断后没有补省略号');
  assert.ok(/预览只显示前 600 字/.test(src), '没有说明预览只是前 600 字');
});

t('R98-01 三栏对比必须按内容对齐（否则合并会多行/丢尾行）', () => {
  const d3 = srcText('js/tools/diff3.js');
  /* 锁的是：页面又退回按行号逐行比较 —— 中间插/删一行后面全错位。 */
  assert.ok(/window\.Diff3Align/.test(d3), '三栏对比没有使用 LCS 对齐');
  /* 锁的是：对齐失败时也要有兜底，不能整页空白。 */
  assert.ok(/const cmp = compare\(base, a, b\);/.test(d3), '没有接上 compare() 的返回值');
  /* 锁的是：行号列回到「槽序号」，插入行会显示一个对不上原文的行号。 */
  assert.ok(!/String\(r\.i \+ 1\)\)\)/.test(d3), '行号列仍在用槽序号');
  /* 锁的是：lib 必须排在页面脚本之前，否则 window.Diff3Align 恒为 undefined。 */
  const html = srcText('index.html', { raw: true });
  const libAt = html.indexOf('lib/diff3-align.js');
  const toolAt = html.indexOf('js/tools/diff3.js');
  /* 锁的是：脚本顺序反了（工具先加载，对齐算法还没挂到 window）。 */
  assert.ok(libAt > 0 && toolAt > libAt, 'index.html 里 diff3-align 必须排在 diff3.js 之前');
});

t('R99-01 批量处理：无扩展名的源图不能产出「没有扩展名」的文件', () => {
  const src = srcText('js/tools/media/img-batch.js');
  /* 锁的是：输出名仍用 `replace(/\.\w+$/)`，源文件没有扩展名时正则不命中，
   * 写出一个 JPEG 字节但没有 .jpg 的文件。 */
  assert.ok(/return baseName\.replace\(\/\\\.\[\^\.\]\+\$\/, ''\) \+ wantExt;/.test(src), '输出名没有强制补扩展名');
  /* 锁的是：wantExt 必须覆盖 keep→实际编码结果，而不是回落到原扩展名。 */
  assert.ok(/const wantExt = mime === 'image\/png' \? '\.png' : mime === 'image\/webp' \? '\.webp' : '\.jpg';/.test(src), '没有按实际编码格式选扩展名');
});

t('R100-01 进制转换要接受 0x / 0b / 0o 前缀', () => {
  const src = srcText('lib/convert-pure.js');
  /* 锁的是：带前缀的输入被当成「包含非法字符」—— 用户以为不支持十六进制。 */
  assert.ok(/const prefix = from === 16 \? \/\^0x\/i/.test(src), '没有识别 0x 前缀');
  /* 锁的是：剥完前缀变成空串（如只输入 0x）时仍要报错，不能抛 BigInt 的英文异常。 */
  assert.ok(/if \(!raw \|\| !\/\^\[0-9a-fA-F\]\+\$\/\.test\(raw\)\)/.test(src), '剥前缀后没有重新校验');
});

t('R101-01 哈希页点已选中的标签不应切回另一个标签', () => {
  const src = srcText('js/tools/hash.js', { keepT: true });
  /* 锁的是：原来「文本校验」按钮写成 tab==='file'? 'text':'file'，
   * 在文本页再点一次会跳回文件页，用户以为点错了。 */
  assert.ok(!/switchTab\('file' === tab \? 'text' : 'file'\)/.test(src), '文本校验按钮仍在做反向切换');
  assert.ok(/tabText = btn\(T\('文本校验'\), 'btn-sm btn-secondary', \(\) => switchTab\('text'\)\)/.test(src), '文本校验按钮没有稳定切到 text');
});

t('R102-01 便签勾选写盘失败后界面要退回真实状态', () => {
  const src = srcText('js/tools/life.js');
  /* 锁的是：mutate 失败后只弹 toast、不重画列表，勾选框一直显示「已勾上」，
   * 用户以为存下了，实际磁盘里没变。 */
  assert.ok(/mutate\(\(cur\) => \{\s*const t = cur\.find\(x => x\.id === it\.id\);\s*if \(t\)\s+t\.done = cb\.checked;\s*\}\)\.catch\(\(\) => \{ load\(\)\.catch\(\(\) => \{\s*\}\); \}\)/.test(src), '勾选失败后没有重画列表');
});

t('R103-01 工具参数自动保存失败要说一次原因', () => {
  const src = srcText('js/tool-params.js');
  const dict = readI18n();
  /* 锁的是：STORE.SET 的 rejection 被 `.catch(() => {})` 吞掉，
   * 参数只在内存里生效，重启后静默回默认值。 */
  assert.ok(/paramSaveWarned/.test(src) && /app\.paramSaveFail/.test(src), '参数保存失败没有提示');
  /* 锁的是：提示文案只加了中文，英文界面会漏出 key 本身。 */
  assert.ok(/app\.paramSaveFail/.test(dict), 'i18n 表缺 app.paramSaveFail');
});

t('R106-01 主进程保存数据文件失败要通知界面一次', () => {
  const main = srcText('main.js');
  const app = srcText('js/app.js');
  const dict = readI18n();
  /* 锁的是：flushStore 的 catch 只写 console，store:set 早已返回成功 ——
   * 磁盘满时设置/笔记看着保存了，重启后全部回旧值。 */
  assert.ok(/storeFailNotified/.test(main), '没有「只提示一次」的闸');
  /* 锁的是：推送必须真的发出去（只在常量表里登记等于没实现）。 */
  assert.ok(/send\(CH\.APP\.STORE_FAIL/.test(main), 'flushStore 失败后没有推送');
  /* 锁的是：渲染层要用常量订阅，写死字面量会在改通道名时静默失效。 */
  assert.ok(/sub\(Channels\.CHANNELS\.APP\.STORE_FAIL/.test(app), '界面没有订阅 store-fail');
  assert.ok(/app\.storeFail/.test(dict), 'i18n 表缺 app.storeFail');
});

t('R107-01 多屏截图不能默认取第一个捕获源', () => {
  const src = srcText('ipc/snip.js');
  /* 锁的是：`find(...display_id...) || sources[0]` —— 驱动拿不到 display_id 时，
   * 副屏截图会拿到主屏画面，遮罩铺在副屏、底图却是主屏，框选内容全错。 */
  assert.ok(!/find\(s => s\.display_id === String\(display\.id\)\)\s*\|\|\s*sources\[0\]/.test(src), '仍然无条件回退到 sources[0]');
  assert.ok(/String\(primary\.id\) === String\(display\.id\)/.test(src), '缺少「只有主屏才兜底」的判据');
  /* 锁的是：主进程 SCREEN.CAPTURE（标签拖出的跟手预览）同一处兜底。 */
  const main = srcText('main.js');
  assert.ok(!/find\(s => s\.display_id === String\(display\.id\)\)\s*\|\|\s*sources\[0\]/.test(main), 'SCREEN.CAPTURE 仍无条件回退到 sources[0]');
});

t('R108-01 批量处理选 PNG 时质量滑杆要禁用并说明', () => {
  const src = srcText('js/tools/media/img-batch.js');
  /* 锁的是：canvas.toDataURL('image/png', q) 忽略 q，滑杆照样能拖 ——
   * 用户调到 60 以为文件会变小，输出一点没变。 */
  assert.ok(/function syncQuality\(\)/.test(src), '没有同步质量的函数');
  /* 锁的是：选 PNG 后滑杆仍可编辑（应当禁用）。 */
  assert.ok(/qualityIn\.disabled = png/.test(src), 'PNG 下没有禁用质量输入');
  /* 锁的是：禁用却没有说明原因，用户会以为控件坏了。 */
  assert.ok(/PNG 为无损格式，质量设置不生效/.test(src), '没有说明为什么滑杆无效');
  /* 锁的是：切换格式时不重新同步，切回 JPG 后滑杆仍是禁用的。 */
  assert.ok(/fmtSel\.addEventListener\('change', syncQuality\)/.test(src), '切换格式时没有重新同步');
});

t('R109-01 正则替换结果被截断时要有可见说明', () => {
  const src = srcText('js/tools/json-regex.js');
  /* 锁的是：文本超 20 万字符时只替换了前一段，替换结果卡片却没有任何提示，
   * 用户复制去覆盖原文件会丢后半段内容。 */
  assert.ok(/const truncHint = div\('field-hint', ''\)/.test(src), '没有截断提示元素');
  /* 锁的是：提示文案必须落在替换结果卡片里（不是只写在匹配结果的状态行）。 */
  assert.ok(/替换结果不包含后面的内容/.test(src), '没有说明替换结果不完整');
  /* 锁的是：提示要在每次 fire 时按实际长度刷新，不能只在建页时算一次。 */
  assert.ok(/truncHint\.textContent = fullText\.length > MAX_TEXT/.test(src), '提示没有随输入更新');
});

t('R110-01 保活复用页接住拖拽时的提示要走 i18n', () => {
  const src = srcText('js/ui.js');
  /* 锁的是：consumePendingDrop 里的「已忽略 N 个不支持的文件」是写死的中文，
   * 而同一件事在 dropzone.onFiles 里走的是 TV('list.ignored' / 'list.dup')。 */
  /* 锁的是：忽略提示的硬编码中文（英文界面下复用页弹中文，与主路径不一致）。 */
  assert.ok(!/toast\('已忽略 ' \+ rejected/.test(src), '忽略提示仍是硬编码中文');
  /* 锁的是：重复提示的硬编码中文（同一事件两条路径两种语言）。 */
  assert.ok(!/toast\('已跳过 ' \+ r\.dup/.test(src), '重复提示仍是硬编码中文');
  /* 锁的是：这条路径必须和主路径共用同一组 key（含 fallback 文案）。 */
  assert.ok(/toast\(TV\('list\.ignored'/.test(src), '忽略提示没有走 TV 词典');
  assert.ok(/toast\(TV\('list\.dup'/.test(src), '重复提示没有走 TV 词典');
});

t('R110-02 批量查完体积回填目录时也要走 i18n', () => {
  const src = srcText('js/ui.js');
  /* 锁的是：flushSizes 回填时写死 `'文件夹'`，而 fillSize 的即时路径走的是
   * TT('list.folder') —— 英文界面下同一列表里先出现的行显示 Folder，
   * 后补上的行变成「文件夹」。 */
  assert.ok(!/q\.sizeEl\.textContent = st\.isDir \? '文件夹'/.test(src), '回填路径仍是硬编码中文');
  /* 锁的是：回填必须与即时路径共用同一个 key。 */
  assert.ok(/st\.isDir \? TT\('list\.folder'/.test(src), '回填路径没有走 TT 词典');
});

t('R111-01 拖拽文件夹提示用标志位而不是比对中文文案', () => {
  const src = srcText('js/ui.js');
  const dict = readI18n();
  /* 锁的是：dragleave 里用 `textContent === '松开即可导入整个文件夹'` 判断
   * 「提示是否显示」。这句一旦走 i18n，英文界面下比较恒假，提示语再也
   * 还原不回来（拖拽区永久停在「松开即可导入…」）。 */
  /* 锁的是：用中文文案当状态判据（翻译后失效）。 */
  assert.ok(!/textContent === '松开即可导入整个文件夹'/.test(src), '仍在用中文文案当状态判据');
  /* 锁的是：状态必须落在显式标志上，且进/出/落三处都要维护。 */
  assert.ok(/let dirHintShown = false/.test(src), '缺少 dirHintShown 标志');
  assert.ok((src.match(/dirHintShown = (true|false)/g) || []).length >= 3, 'dirHintShown 没有在三条路径上维护');
  /* 锁的是：这几句用户可见文案仍写死中文（英文界面漏中文）。 */
  assert.ok(/TT\('dropzone\.dirHint'/.test(src), '提示语没走 TT');
  assert.ok(/TV\('dropzone\.expanded'/.test(src), '展开完成提示没走 TV');
  assert.ok(/TT\('dropzone\.emptyFolder'/.test(src), '空文件夹提示没走 TT');
  /* 锁的是：列表锁定提示（三个入口共用一句）仍写死中文。 */
  assert.ok(/TT\('list\.locked'/.test(src), '列表锁定提示没走 TT');
  /* 锁的是：词典只加了一侧语言（另一侧会漏 key 本身）。 */
  assert.ok((dict.match(/'dropzone\.dirHint'/g) || []).length === 2, 'dropzone.dirHint 缺少双语');
  assert.ok((dict.match(/'list\.locked'/g) || []).length === 2, 'list.locked 缺少双语');
});

t('R112-01 音频剪辑的状态机不能靠中文文案判断', () => {
  const src = srcText('js/tools/media/audio-cut.js');
  /* 锁的是：离页/回页用 `/处理中/`、`/^已离开页面/` 去测 status.textContent。
   * 这两句都走 T()，英文界面下是 "Working…" / "Left the page…"，
   * 中文正则永远不匹配 —— 离页不写「结果不再写回」，回来也不清，
   * 状态行永久停在 Working…。 */
  /* 锁的是：仍在用中文正则当状态判据。 */
  assert.ok(!/\/处理中\/\.test\(status\.textContent/.test(src), '仍用 /处理中/ 判断状态');
  assert.ok(!/\/\^已离开页面\/\.test\(status\.textContent/.test(src), '仍用 /^已离开页面/ 判断状态');
  /* 锁的是：状态必须落在显式变量上，且开跑/离页/回页/收尾四处都要维护。 */
  assert.ok(/let statusPhase = ''/.test(src), '缺少 statusPhase 状态位');
  assert.ok((src.match(/statusPhase = '(working|left|done|)'/g) || []).length >= 4, 'statusPhase 没有在四条路径上维护');
});

t('R113-01 自启项「禁用」失败要回滚备份记录', () => {
  const src = srcText('ipc/sys-info.js');
  /* 锁的是：先写 autostartBackup 再 reg delete，删除失败（HKLM 非管理员）时
   * 备份里留下一条「已禁用」，界面把它列进已禁用列表，而它其实仍在自启。 */
  /* 锁的是：删除动作必须包在 try 里，失败要能用操作前的快照回滚。 */
  assert.ok(/const before = bak\.slice\(\)/.test(src), '没有保存操作前的备份快照');
  assert.ok(/storeSet\('autostartBackup', before\)/.test(src), '失败时没有回滚备份列表');
  /* 锁的是：回滚必须发生在 reg delete 的 catch 里，而不是别处。 */
  assert.ok(/catch \(err\) \{\s*\n\s*storeSet\('autostartBackup', before\);\s*\n\s*throw err;/.test(src), '回滚不在删除失败的 catch 里');
});

t('R114-01 手动检查更新不能走 electron-updater 的默认「自动下载 + 退出静默安装」', () => {
  const src = srcText('ipc/update.js');
  /* 锁的是：electron-updater 的 autoDownload / autoInstallOnAppQuit 默认都是 true。
   * 「手动检查更新」这条路径原来只关掉了便携版与 app-update.yml 两个条件，
   * 于是关掉自动更新开关的用户点一下「检查更新」，新版就被静默下载，
   * 下次退出应用还会被静默安装 —— 绕开了 canInstall 的「安装必须确认」。 */
  /* 锁的是：两条路径（自动下载 / 手动检查）都必须显式关掉这两个默认值。 */
  assert.strictEqual((src.match(/\bautoDownload = false/g) || []).length, 2, 'autoDownload 没有在两条路径上都关掉');
  assert.strictEqual((src.match(/\bautoInstallOnAppQuit = false/g) || []).length, 2, 'autoInstallOnAppQuit 没有在两条路径上都关掉');
  /* 锁的是：手动检查也必须先排除商店版（商店禁止任何应用内自更新动作）。 */
  assert.ok(/process\.windowsStore !== true &&\s*\n?\s*process\.env\.HEHE_PORTABLE/.test(src), '手动检查缺少商店版护栏');
});

t('R115-01 三栏对比合并模式：「采用基准」必须算已决定', () => {
  const src = srcText('js/tools/diff3.js');
  /* 锁的是：待定徽标原来用 `choice.get(i) === 'base'` 判断「还没决定」。
   * 冲突行的默认选择正好是基准，于是用户明确点了「基准」（合法决定：保留原稿）
   * 之后，徽标仍显示「还有 N 行冲突未决定」，用户以为点击没生效。 */
  /* 锁的是：必须有一个独立于「选择值」的决定记录。 */
  assert.ok(/const decided = new Set\(\)/.test(src), '缺少「已决定」集合');
  /* 锁的是：单选变更与「全部采用 A/B」两条路径都要记进决定集合。 */
  assert.ok((src.match(/decided\.add\(r\.i\)/g) || []).length >= 3, '决定集合没有覆盖单选与两个批量按钮');
  /* 锁的是：待定判据必须看决定集合，而不是看选择值。 */
  assert.ok(/r\.kind === 'both' && !decided\.has\(r\.i\)/.test(src), '待定数仍按选择值推断');
});

t('R116-01 正则测试页的 Worker 结果回写要先比序号', () => {
  const src = srcText('js/tools/json-regex.js');
  /* 锁的是：匹配跑在 Worker 里（最长 3 秒）、输入是 debounce 触发的。
   * 没有轮次序号时，改完表达式后上一轮的 promise 仍会 resolve，把旧正则的
   * 匹配写进结果框和状态行 —— 界面显示"新正则匹配到了这些"，结论是错的。 */
  /* 锁的是：必须有一个自增序号，并且回写入口先比它。 */
  assert.ok(/let runSeq = 0/.test(src), '缺少 runSeq 轮次序号');
  assert.ok(/const token = \+\+runSeq/.test(src), 'fire 没有取本轮序号');
  assert.ok(/if \(token !== runSeq\)\s*return;/.test(src), 'finishWith 没有丢弃过期结果');
});

t('R117-01 工具卡片的收藏星标要能用键盘操作', () => {
  const src = srcText('js/app.js');
  /* 锁的是：卡片本身是 makeButtonLike（Tab 能到、回车打开），而星标是嵌在
   * 卡片里的纯 div —— 键盘用户只能打开工具、永远收藏不了。工具卡是首页主入口，
   * 收藏又是高频操作，这条缺口在「能用键盘走完整个应用」的口径下是硬伤。 */
  /* 锁的是：星标必须补语义与焦点环，读屏名称要带当前状态。 */
  assert.ok(/makeButtonLike\(star, T\((?:on|favOn) \? 'tool\.favorited' : 'tool\.favorite'\)\)/.test(src), '星标没有补 role/读屏名称');
  assert.ok(/focusable\(star\)/.test(src), '星标没有可见焦点环');
  /* 锁的是：名称不能再退回写死中文（英文界面上读屏会念中文）。 */
  assert.ok(!/makeButtonLike\(star, '收藏'\)/.test(src), '星标读屏名称写死中文');
});

t('R118-01 端口扫描的 scanning 标记不能在校验之前置位', () => {
  const src = (srcText('js/tools/net-tools.js') + '\n' + srcText('js/tools/net-extra.js'));
  /* 锁的是：`scanning = true` 原来写在「端口为空 / 端口过多」两处 return 之前。
   * 用户输错范围点开始 → 立即 return，但 scanning 永远停在 true，
   * 之后点「停止」会一直提示「还没拿到任务号，请稍候」，而实际什么都没在跑。 */
  const iScan = src.indexOf('scanning = true');
  const mEmpty = /if \(!ports\.length\)\s*return toast\(/.exec(src);
  const mMany = /if \(ports\.length > 65535\)\s*return toast\(/.exec(src);
  const iEmpty = mEmpty ? mEmpty.index : -1;
  const iMany = mMany ? mMany.index : -1;
  /* 锁的是：两处校验都必须排在置位之前。 */
  assert.ok(iEmpty > 0 && iMany > 0 && iScan > 0, '找不到扫描标记或校验语句');
  assert.ok(iScan > iEmpty && iScan > iMany, 'scanning 仍在参数校验之前置位');
});

t('R119-01 CLI 不能把 hash 的读取失败退出码改回 0', () => {
  const src = srcText('cli/hehe-cli.js');
  /* 锁的是：cmdHash 是流式读文件，读取出错只能先 process.exitCode = 1；
   * 原结尾 `process.exitCode = main(process.argv)` 会把它无条件覆盖回 0，
   * 脚本里 `hehe-cli hash 坏文件 || …` 永远不触发，用户以为校验成功。 */
  /* 锁的是：只有 main 返回非 0 时才写退出码。 */
  assert.ok(!/process\.exitCode = main\(/.test(src), '仍在无条件覆盖退出码');
  assert.ok(/const code = main\(process\.argv\);\s+if \(code\)\s+process\.exitCode = code;/.test(src), '没有改成条件写入');
});

t('R120-01 时间戳工具：切秒/毫秒要同步刷新「日期→时间戳」回显', () => {
  const src = srcText('js/tools/convert.js');
  /* 锁的是：unitSel 的 change 只调了 fireTs()，于是「日期 → 时间戳」卡片里
   * 的回显与「复制上方时间戳」停在旧单位 —— 界面标着毫秒、复制出来是秒，
   * 相差 1000 倍且没有任何提示。 */
  /* 锁的是：切换单位必须两个方向都重算。 */
  assert.ok(/unit = unitSel\.value; fireTs\(\); fireDate\(\);/.test(src), '切换单位没有重算日期→时间戳');
  /* 锁的是：清空日期输入要把结果一起清掉，不能留着上一次的值让人复制。 */
  const pure = srcText('lib/convert-pure.js');
  assert.ok(/tsEcho\.textContent = CP\.dateInputToTimestamp\(dateIn\.value, useUTC, unit\);/.test(src) && /if \(!dateInput\)\s+return '';/.test(pure), '清空日期后仍留下旧时间戳');
});

t('R123-01 乱码修复：「用这个结果重新分析」不能被防重入挡掉', () => {
  const src = srcText('js/tools/mojibake-fix.js');
  /* 锁的是：analyzeBtn 的处理器被 guard() 包住，而这段按钮处在 render() 里，
   * render() 又是在 analyzeOnce() 内部调用的 —— 此刻 busy 仍为 true。
   * 直接 click() 会被当成连点静默丢弃，按钮永远没反应。 */
  /* 锁的是：必须推迟到当前这一轮结束之后再触发。 */
  assert.ok(/setTimeout\(\(\) => analyzeBtn\.click\(\), 0\)/.test(src), '重新分析没有推迟到 guard 复位之后');
  /* 锁的是：不能再留一条同步 click 的路径，将来改回去测试要立刻红。 */
  assert.ok(!/^\s*analyzeBtn\.click\(\);\s*$/m.test(src), '仍存在同步 click 调用');
});

t('R124-01 定时备份：id 还没到就点停止，必须补杀而不是只改文案', () => {
  const src = srcText('js/tools/scheduled-backup.js');
  /* 锁的是：job id 只能从首个 job:progress 里认领。用户点停止早于这个事件时
   * curJobId 仍是 null，旧实现直接退订 + 写「已停止：已复制的文件已清理」——
   * 主进程的复制其实还在写盘，界面给的是假结论。 */
  /* 锁的是：停止时没有 id 要置补杀标记，并在事件到达时先杀再谈界面。 */
  assert.ok(/stopPending = true;/.test(src), '没有记录「等 id 补杀」状态');
  assert.ok(/if \(stopPending\) \{\s*if \(!curJobId\)\s+curJobId = d\.id;/.test(src), '收到首个事件时没有补杀');
  /* 锁的是：等待补杀期间不能退订（退订=放弃唯一一次拿到 id 的机会）。 */
  assert.ok(/if \(!stopPending && unsub\)/.test(src), '等待补杀时仍会退订');
  /* 锁的是：不能再无条件宣称「已清理」（补杀未完成时那句是假的）。 */
  assert.ok(/已请求停止：任务刚启动/.test(src), '缺少「已请求停止」的中间态文案');
});

t('R125-01 日历过夜后「今天」不能停在昨天', () => {
  const src = srcText('js/tools/life.js');
  /* 锁的是：工具箱常驻后台，用户开着过夜很常见。today 若是 render 时的
   * 固定值，第二天整月高亮仍停在昨天，「今天」按钮也跳回昨天 ——
   * 而它是用户唯一的纠正入口。 */
  /* 锁的是：today 必须是可变值，并在每次重绘时重新取。 */
  assert.ok(/let today = new Date\(\);/.test(src), 'today 仍是 render 时的固定值');
  assert.ok(/async function draw\(\) \{\s*\n\s*const t = \+\+drawSeq;\s*\n\s*today = new Date\(\);/.test(src), '重绘时没有刷新 today');
  /* 锁的是：点「今天」要现取日期，不能复用上一次重绘留下的值。 */
  assert.ok(/btn\('今天', 'btn-sm btn-text', \(\) => \{ const now = new Date\(\);/.test(src), '「今天」按钮仍用旧日期');
});

t('R126-01 自启项的「刷新」必须绕过 120 秒缓存', () => {
  const src = (srcText('js/tools/sys-tools.js') + '\n' + srcText('js/tools/sys-extra.js'));
  /* 【force 必须能传进来】autostart:inventory 在主进程有 120 秒 TTL 缓存（单次约 4.5 秒）。
   * R303 把 loadExtra 的具体实现拆到了 lib/autostart-extra.js，sys-tools 只做委托；
   * 因此 force 透传在 lib 里验，刷新按钮接线仍在 sys-tools 里验。 */
  const extra = String(require('../lib/autostart-extra').loadExtra);
  /* 锁的是：R126-01 自启项刷新绕过 120 秒缓存；实现拆到 autostart-extra 后仍须接收并透传 force。 */
  assert.ok(/async function loadExtra\([^)]*\bforce\b/.test(extra), 'loadExtra 没有 force 参数');
  /* 锁的是：R126-01 自启项刷新必须把 force 传给 autostart:inventory，否则读到的仍是缓存。 */
  assert.ok(/AUTOSTART\.INVENTORY, \{ force: !!force \}/.test(extra), '刷新没有把 force 传给主进程');
  /* 锁的是：刷新按钮必须走强制读，不能复用首次加载那条路径。 */
  assert.ok(/load\(\); loadExtra\(true\);/.test(src), '刷新按钮仍在读缓存');
});

t('R127-01 安装版检查更新必须给出真实 Release 链接', () => {
  const src = srcText('ipc/update.js');
  const panel = srcText('lib/settings-panel.js', { keepT: true });
  /* 锁的是：electron-updater 分支原来只回 current/latest/hasUpdate/engine/notes，
   * 设置页按 r.assetUrl 判空后回退到 r.htmlUrl —— 安装版点「检查更新」会显示
   * 「请到 GitHub Releases 下载：undefined」，用户拿不到可点的地址。 */
  /* 锁的是：这条 return 必须补齐与 GitHub 分支同形的地址字段。 */
  assert.ok(/engine: 'electron-updater'[\s\S]{0,400}htmlUrl: RELEASES_URL/.test(src), 'electron-updater 分支仍缺 htmlUrl');
  assert.ok(/assetUrl: null, assetName: null/.test(src), 'electron-updater 分支没有显式清空资产字段');
  /* 锁的是：渲染层也不能直接把 undefined 拼进文案。 */
  assert.ok(/r\.htmlUrl \|\| 'https:\/\/github\.com\/xiaohetaoo\/hehe-toolbox\/releases\/latest'/.test(panel), '设置页仍可能拼出 undefined');
  /* 锁的是：检查更新的失败文案不能复用「替换失败」。 */
  assert.ok(/T\('update\.checkFail'/.test(panel), '检查失败仍显示「替换失败」');
});

t('R127-02 自启项写入/删除必须限定在 Run 白名单内', () => {
  const src = srcText('ipc/sys-info.js');
  /* 锁的是：AUTOSTART.DELETE/ENABLE 的 key 来自渲染层。原实现直接交给
   * reg add/delete，等于把「改写 HKCU/HKLM 任意注册表值」的能力暴露给渲染层；
   * 而且 item 缺失时 `item.key` 会抛 TypeError。 */
  /* 锁的是：两个通道都要先经过同一个白名单归一化。 */
  assert.ok(/function normAutostartItem\(item\)/.test(src), '缺少自启项白名单校验函数');
  assert.ok(/RUN_KEYS\.find\(k => k\.key\.toLowerCase\(\) === key\.toLowerCase\(\)\)/.test(src), '没有按 Run 键白名单匹配');
  assert.ok((src.match(/const it = normAutostartItem\(item\);/g) || []).length >= 2, 'DELETE/ENABLE 没有都走白名单');
  /* 锁的是：删除分支不许再出现「渲染层给的 key 直接进 reg delete」。 */
  assert.ok(!/runCmd\('reg', \['delete', item\.key/.test(src), '删除仍直接使用渲染层给的 key');
  /* 锁的是：启用分支同样不许直接用渲染层给的 key。 */
  assert.ok(!/runCmd\('reg', \['add', item\.key/.test(src), '启用仍直接使用渲染层给的 key');
});

t('R127-03 空回收站不能报「清空失败」', () => {
  const src = srcText('ipc/sys-info.js');
  /* 锁的是：Clear-RecycleBin 在空回收站上会非零退出。原实现用 ps() 直抛，
   * 用户点「清空回收站」看到红字错误，以为功能坏了。 */
  /* 锁的是：失败要先识别「空」这种目标已达成的状态。 */
  assert.ok(/const r = await psSoft\('Clear-RecycleBin -Force -ErrorAction Stop'/.test(src), '仍在用会直抛的 ps()');
  assert.ok(/recycle\\s\*bin\\s\+is\\s\+empty|回收站\.\*为空/.test(src), '没有识别「回收站为空」');
  assert.ok(/throw new Error\('清空回收站失败：'/.test(src), '真正失败时没有上报原因');
});

t('R127-04 笔记自动保存要覆盖新笔记并在离页落下最后一笔', () => {
  const src = srcText('js/tools/local-notes.js');
  /* 锁的是：自动保存原来要求 curName 非空。新建笔记后没手动保存过，
   * 写再久也不会落盘，界面却写着「自动保存 30 秒」。 */
  /* 锁的是：定时器只按正文且内容有变化才保存（空的/没改的不白写一次 IPC）；离页要静默保存一次。 */
  assert.ok(/if \(ta\.value && isDirty\(\)\)\s*save\(\{ auto: true \}\)/.test(src), '自动保存脏检查缺失');
  assert.ok(/if \(ta\.value && isDirty\(\)\)\s*save\(\{ auto: true, quiet: true \}\)/.test(src), '离页没有兜底保存');
  /* 锁的是：目录未就绪时不能拼出盘符根下的路径。 */
  assert.ok(/if \(!notesDir\) \{/.test(src), 'notesDir 为空时仍会继续拼路径');
  /* 锁的是：离页兜底保存不能再弹「已保存」打扰下一个页面。 */
  assert.ok(/if \(!quiet && (?:page\.isConnected !== false|noteUiAlive\(\))\) \{\s*\n\s*toast\('已保存'/.test(src), '静默保存仍会弹提示');
});

t('R128-01 端口扫描的进度必须按本轮 token 隔离，离页要停', () => {
  const ipc = srcText('ipc/net-lan.js');
  const ui = (srcText('js/tools/net-tools.js') + '\n' + srcText('js/tools/net-extra.js'));
  /* 锁的是：job:progress 是全局广播。多个窗口同时扫描时，只按 kind:'ports'
   * 过滤会把别的窗口的进度画进本页，并把 curJobId 换成别人的任务号 ——
   * 「停止」随后对非属主任务发 KILL（被拒），本页自己的扫描反而停不掉。
   * 主进程必须把渲染层给的 token 原样带回。 */
  /* 锁的是：主进程要读 token、首条进度就要带 id 与 token。 */
  assert.ok(/const token = typeof opts\.token === 'string' \? opts\.token\.slice\(0, 80\) : '';/.test(ipc), 'NET.SCAN 没有接收 token');
  assert.ok(/send\('job:progress', \{ id, kind: 'ports', done: 0, total: list\.length, open: 0, token \}\)/.test(ipc), '没有在开始时立即发带 id/token 的进度');
  assert.ok(/done, total: list\.length, open: open\.length, token \}/.test(ipc), '周期进度没有回传 token');
  /* 锁的是：渲染层必须按 token 过滤，并把过期轮的结果挡在 DOM 外。 */
  assert.ok(/d\.kind !== 'ports' \|\| d\.token !== myToken/.test(ui), '进度没有按 token 过滤');
  assert.ok(/concurrency: 400, timeout: 600, token: myToken/.test(ui), '调用时没有传 token');
  assert.ok(/if \(myToken !== scanToken\)\s*return;/.test(ui), '旧轮结果仍会写进当前界面');
  /* 锁的是：scanp 是 kill 档，离页必须退订并杀任务（原来没有任何钩子）。 */
  assert.ok(/registerPageLifecycle\('net-ports', \{ onLeave: leavePorts \}\)/.test(ui), '端口扫描没有离页钩子');
  assert.ok(/if \(jid && \(!window\.shouldKillJob \|\| window\.shouldKillJob\(jid\)\)\)/.test(ui), '离页没有按分级杀任务');
  /* 锁的是：局域网扫描同属 kill 档，离页只作废界面不杀任务会白跑 10–30 秒。
   * 以及首条进度必须让渲染层立刻拿到 job id。 */
  const lan = srcText('js/tools/lan-scan.js');
  assert.ok(/send\('job:progress', \{ id, kind: 'lan', token, phase: 'scan', done: 0, total: hosts\.length, found: 0 \}\)/.test(ipc), '局域网扫描没有立即发 id');
  /* 锁的是：lan-scan 离页既要注册钩子，也要真的对 job 发 KILL，而不是只复位界面。 */
  assert.ok(/window\.registerPageLifecycle\('lan-scan'/.test(lan) && /invoke\(Channels\.CHANNELS\.JOB\.KILL, jid\)/.test(lan), '局域网扫描离页没有杀任务');
});

t('R131-01 pdf.js 文档用完必须 destroy，避免 worker/内存累积', () => {
  const office = srcText('js/tools/office.js');
  /* 锁的是：PDF 转图片与文档预览各建一份 pdf 文档，两处都必须 destroy。 */
  assert.strictEqual((office.match(/pdf\.destroy\(\)/g) || []).length, 2, 'office.js 有 pdf 文档没有 destroy');
  /* 锁的是：销毁必须放在 finally，提前 return/抛错也要释放 worker。 */
  assert.strictEqual((office.match(/let pdf = null;/g) || []).length, 2, 'office.js 的 pdf 变量没有提到 try 外');
  const plus = srcText('js/tools/pdf-plus.js');
  /* 锁的是：PDF 提取文字同样要 destroy，否则每次提取都留一份页面缓存。 */
  const iLet = plus.indexOf('let pdf = null;');
  const iFin = plus.indexOf('finally {', iLet);
  const iDes = plus.indexOf('pdf.destroy()', iFin);
  assert.ok(iLet > 0 && iFin > iLet && iDes > iFin, 'pdf-plus.js 没有在 finally 销毁 pdf');
});

t('R132-01 快速扫描启动失败必须退订，避免下次任务被重复接收', () => {
  const src = (srcText('js/tools/file-tools.js') + '\n' + srcText('js/tools/file-search.js'));
  /* 锁的是：SEARCH.QUICK 失败时只改标签、不退订，残余监听器会在下一次
   * qs 任务里与新监听器同时 append，同一批结果出现两遍。 */
  assert.ok(/if \(runToken !== quickRunSeq\)\s+return;[\s\S]{0,700}quickUnsub\(\);[\s\S]{0,80}quickUnsub = null;/.test(src), '快扫失败路径没有退订');
  /* 锁的是：失败后停止按钮必须复位，否则界面停在「扫描中」却无任务可停。 */
  assert.ok(/quickStopBtn\.disabled = true;\s*statsLine\.textContent = '✗ '/.test(src), '快扫失败后按钮/状态没有复位');
});

t('R133-01 音频剪辑/视频截帧的过期 finally 不能复位新一轮状态', () => {
  const a = srcText('js/tools/media/audio-cut.js');
  /* 锁的是：旧 IPC 返回时无条件把 running/按钮复位，会让新一轮并发起第二个 ffmpeg。 */
  assert.ok(/if \(runToken === cutRunSeq\) \{\s+goBtn\.disabled = false;\s+running = false;\s+\}/.test(a), 'audio-cut 的 finally 没有按轮次收口');
  const v = srcText('js/tools/media/video-frames.js');
  /* 锁的是：同一条竞态在视频截帧页 —— 两轮 ffmpeg 会抢同一输出目录。 */
  assert.ok(/if \(runToken === frameRunSeq\) \{\s+goBtn\.disabled = false;\s+running = false;\s+\}/.test(v), 'video-frames 的 finally 没有按轮次收口');
});

t('R133-02 批量处理缩小比例不能算出 0 像素，画布面积要有上限', () => {
  const src = srcText('js/tools/media/img-batch.js');
  /* 锁的是：1–4px 小图按 10% 缩放后 Math.round 成 0，canvas.width=0 会抛异常。 */
  assert.ok(/return \{ w: Math\.max\(1, w\), h: Math\.max\(1, h2\) \};/.test(src), '批量处理没有把输出尺寸夹到至少 1px');
  /* 锁的是：宽高各 16384 时画布约 1GB，渲染进程 OOM；必须按面积拒绝。 */
  assert.ok(/outW \* outH > 268435456/.test(src), '批量处理没有画布面积上限');
});

t('R134-01 文档预览离页要作废在飞渲染并释放 pdf worker', () => {
  const src = srcText('js/tools/office.js');
  /* 锁的是：PDF 逐页渲染每页一次 await，离页不递增序号会继续画完整本。 */
  assert.ok(/registerPageLifecycle\('office-doc-preview', \{ onLeave\(\) \{ previewSeq\+\+; closePdfSession\(\); \} \}\)/.test(src),
    'doc-preview 没有离页作废渲染并释放 pdf 会话');
  /* 锁的是：没有统一生命周期模块时的旧清理路径也要作废，不能只照顾新路径。 */
  assert.ok(/if \(!lcDoc\)\s*window\.App\.onCleanup\(\(\) => \{ previewSeq\+\+; closePdfSession\(\); \}\)/.test(src),
    'doc-preview 的兜底清理没有作废渲染并释放 pdf 会话');
});

t('R135-01 相似图片阈值 0 不能被默认值 6 吃掉', () => {
  const src = srcText('js/tools/media/img-dedup.js');
  /* 锁的是：min=0 的输入框输入 0 会走 `|| 6`，最严阈值变成默认 6。 */
  assert.ok(/Number\.isFinite\(rawThresh\)/.test(src), '阈值没有先做有限数判断');
  /* 锁的是：仍然残留 `+threshIn.value || 6` 就会在 0 时回落到 6。 */
  assert.ok(!/\+\s*threshIn\.value\s*\|\|\s*6/.test(src), '阈值 0 仍会被 || 6 吃掉');
});

t('R136-01 音视频信息页的启动探测不能覆盖用户已选文件/离页', () => {
  const src = srcText('js/tools/media/av-info.js');
  /* 锁的是：STATUS 返回慢时，用户已选文件或离页，回调仍 probe('') 覆盖界面。 */
  assert.ok(/const bootSeq = probeSeq;/.test(src), '没有记录启动时的探测轮次');
  /* 锁的是：回调里必须比对轮次，否则旧探测会把「读取中」重新画出来。 */
  assert.ok(/if \(probeSeq !== bootSeq\)\s+return;[\s\S]{0,160}?if \(!r\.ffmpeg\)\s+probe\(''\);/.test(src), '启动探测没有判轮次');
});

t('R137-01 批量重命名的起始序号 0 不能被 || 1 吃掉', () => {
  const src = srcText('js/tools/chain.js');
  /* 锁的是：参数 min=0，旧写法 Number(start)||1 会把 0 改成 1。 */
  assert.ok(/Number\.isFinite\(startRaw\)/.test(src), '起始序号没有先做有限数判断');
  /* 锁的是：残留 `Number(ctx.params.start) || 1` 就仍会吞掉 0。 */
  assert.ok(!/Number\(ctx\.params\.start\)\s*\|\|\s*1/.test(src), '起始序号 0 仍会被 || 1 吃掉');
});

t('R138-01 图片压缩的最大宽不能把负数当有效值，输出画布要限面积', () => {
  const src = srcText('js/tools/media/img-compress.js');
  /* 锁的是：输入 -100 时旧写法会算出负宽再夹成 1px，整批图静默变小。 */
  assert.ok(!/parseInt\(maxWIn\.value\)\s*\|\|\s*0/.test(src), '最大宽仍会把负数/非数字当有效宽度');
  /* 锁的是：只有宽高各 16384 时不报错，但 268M 像素的 canvas 会直接 OOM。 */
  assert.ok(/w \* h2 > MAX_CANVAS_AREA/.test(src), '图片压缩没有画布面积上限');
  /* 锁的是：原尺寸已达标还循环 6 次重编码，大 PNG 会白烧好几秒 CPU。 */
  assert.ok(/if \(scale >= 1\)\s*break;/.test(src), '原尺寸已达标仍在重复编码');
});

t('R139-01 图片水印建 canvas 前要拒绝超大原图', () => {
  const src = srcText('js/tools/media/img-watermark.js');
  /* 锁的是：直接把 naturalWidth 赋给 canvas.width，超大图会吃光渲染内存。 */
  assert.ok(/iw \* ih > MAX_CANVAS_AREA/.test(src), '水印没有画布面积上限');
  /* 锁的是：单边超限同样会让 canvas 分配失败，必须一起挡。 */
  assert.ok(/iw > MAX_CANVAS_SIDE \|\| ih > MAX_CANVAS_SIDE/.test(src), '水印没有单边上限');
});

t('R140-01 随机数字的上限 0 不能被 || 100 吃掉', () => {
  const src = srcText('js/tools/dev.js');
  /* 锁的是：输入 0~0 时仍会生成 0~100，因为 parseInt(max)||100 把 0 当空。 */
  assert.ok(/Number\.isFinite\(bRaw\)/.test(src), '随机数字上限没有先做有限数判断');
  /* 锁的是：残留旧写法就仍会把上限 0 改成 100。 */
  assert.ok(!/parseInt\(rangeB\.value\)\s*\|\|\s*100/.test(src), '上限 0 仍会被 || 100 吃掉');
});

t('R141-01 音视频转换的时间输入要接受界面占位符的 mm:ss', () => {
  const src = (srcText('ipc/media-ffmpeg.js') + '\n' + srcText('ipc/media-convert-args.js') + '\n' + srcText('ipc/media-encode-tools.js') + '\n' + srcText('ipc/media-rec.js'));
  /* 锁的是：输入框占位符是 00:00，旧实现 Number('00:30') 会直接报「必须是非负数字」。 */
  assert.ok(/function parseTimeSpec/.test(src), '没有统一的时间格式解析');
  /* 锁的是：CONVERT 分支仍用 Number(opts.ss) 就会把 00:30 判成非法。 */
  assert.ok(!/Number\(opts\.(?:ss|to)\)/.test(src), '时间参数仍在直接 Number()');
  /* 锁的是：超长数字串 Number() 会变成 Infinity，必须在解析器里先判有限。 */
  assert.ok(/const n = Number\(s\);\s*if \(Number\.isFinite\(n\)\)\s*return n;/.test(src), '纯数字时间没有做有限数判断');
  /* 锁的是：两个时间参数都必须走解析器，不能只改一个。 */
  assert.ok(/parseTimeSpec\(opts\.ss[\s\S]{0,80}parseTimeSpec\(opts\.to/.test(src), '时间参数没有全部走解析器');
  /* 锁的是：视频截帧的时间框占位符是 00:01:30，仍用 Number(ss) 会直接报错。 */
  assert.ok(/const ssNum = parseTimeSpec\(ss, '开始时间'\)/.test(src), '视频截帧没有走时间解析器');
  /* 锁的是：视频裁剪的时长参数同样允许 mm:ss，不能只修转换页。 */
  assert.ok(/parseTimeSpec\(dur, '截取时长'\)/.test(src), '视频裁剪的时长没有走时间解析器');
  /* 锁的是：TRIM 的起点/时长也接受 CLI 传来的 mm:ss，而不是只认纯数字。 */
  assert.ok(/parseTimeSpec\(start, '起点'\)/.test(src) && /parseTimeSpec\(duration, '时长'\)/.test(src),
    '视频裁剪接口没有统一时间解析');
});

t('R142-01 视频预览的 file:// URL 必须转义 # / ? / %', () => {
  const src = srcText('js/tools/media/video-trim.js');
  /* 锁的是：文件名含 # 时浏览器把后半段当 fragment，预览黑屏且 seek 失效。 */
  assert.ok(/encodeURI\(String\(p\)/.test(src), '预览 URL 没有 encodeURI');
  /* 锁的是：encodeURI 不会转义 #/?，仍需要显式替换成百分号编码。 */
  assert.ok(src.includes('%23') && src.includes('%3F'), '预览 URL 没有转义 #/?');
});

t('R143-01 时间码里的空段不能被当成 0 秒', () => {
  const v = srcText('js/tools/media/video-trim.js');
  /* 锁的是：`00:` / `1::2` 旧写法会静默得到 0 / 62 秒，切点与用户输入不符。 */
  assert.ok(/parts\.some\(\(p\) => String\(p\)\.trim\(\) === ''\)/.test(v), '视频裁剪没有拒绝空时间段');
  const a = srcText('js/tools/media/audio-cut.js');
  /* 锁的是：音频剪辑的同一解析器也要拒绝空段，不能只修一个页面。 */
  assert.ok(/rawParts\.every\(\(x\) => x\.trim\(\) !== ''\)/.test(a), '音频剪辑没有拒绝空时间段');
});

t('R144-01 图片水印开始后主按钮要变灰，结束/离页要恢复', () => {
  const src = srcText('js/tools/media/img-watermark.js');
  /* 锁的是：running 只能挡第二次点击，按钮仍亮着会让用户以为没反应。 */
  assert.ok(/wmStopBtn\.disabled = false;[\s\S]{0,160}wmRunBtn\.disabled = true;/.test(src), '开始水印后主按钮没有禁用');
  /* 锁的是：正常结束/异常都必须恢复主按钮，否则一次失败整页卡死。 */
  assert.ok(/wmToken === wmRunSeq[\s\S]{0,160}wmRunBtn\.disabled = false;/.test(src), '水印结束没有恢复主按钮');
  /* 锁的是：创建目录失败时停止按钮也要回到 disabled，不能留着可点的“停止”。 */
  assert.ok(/if \(wmToken !== wmRunSeq\)\s*return false;[\s\S]{0,260}wmRunBtn\.disabled = false;[\s\S]{0,80}wmStopBtn\.disabled = true;[\s\S]{0,260}创建输出目录失败/.test(src), '水印 MKDIR 失败没有复位停止按钮');
  /* 锁的是：离页也要恢复主按钮，保活复用回来不能还是灰的。 */
  assert.ok(/wmStopBtn\.disabled = true;\s*prog\.hide\(\);\s*wmRunBtn\.disabled = false;/.test(src), '水印离页没有恢复主按钮');
});

t('R145-01 笔记编辑/预览在窄窗口下要能换行', () => {
  const t = srcText('js/tools/local-notes.js');
  /* 锁的是：编辑区和预览区仍是不可换行的 flex，窄窗口会压到 150px 以下。 */
  assert.ok(/div\('notes-panes'\)/.test(t), '笔记编辑/预览容器没有换成 notes-panes');
  const c = srcText('css/app.css');
  /* 锁的是：CSS 必须给 notes-panes 允许换行。 */
  assert.ok(/\.notes-panes\s*\{[^}]*flex-wrap:\s*wrap/.test(c), 'notes-panes 没有 flex-wrap');
});

t('R146-01 批量图片缩放的输出单边不能超过画布上限', () => {
  const src = srcText('js/tools/media/img-batch.js');
  /* 锁的是：50000×1 这种窄长输出面积很小，但单边超 32767 会让 canvas 编码失败。 */
  assert.ok(/outW > 32767 \|\| outH > 32767/.test(src), '批量图片缩放没有单边上限');
  assert.ok(/单边过大（超过 32767 像素）/.test(src), '单边超限文案缺失');
});

t('R147-01 工具链里的图片压缩/合 PDF 也要挡超大图', () => {
  const src = srcText('js/tools/chain.js');
  /* 锁的是：两个 canvas 入口都必须过同一道尺寸闸门，不能只修独立工具页。 */
  assert.ok(/function guardCanvasSize/.test(src), '工具链缺少画布尺寸闸门');
  assert.ok(/const \[iw, ih\] = guardCanvasSize\(img, baseName\(p\)\)/.test(src), '图片压缩没有接尺寸闸门');
  assert.ok(/const \[cw, ch\] = guardCanvasSize\(img, baseName\(p\)\)/.test(src), '图片合 PDF 没有接尺寸闸门');
});

t('R148-01 音频剪辑时长写错不能被当成整段', () => {
  const src = srcText('js/tools/media/audio-cut.js');
  /* 锁的是：-5 / abc 旧写法会变 0，主进程把 0 当“不截时长”，实际输出整段。 */
  assert.ok(/const durRaw = readAudioNumber\(durEl\)/.test(src) &&
    /readAudioParams\(toIn, fadeInIn, fadeOutIn, gainIn\)/.test(src), '音频剪辑没有单独解析时长');
  assert.ok(/!Number\.isFinite\(durRaw\) \|\| durRaw < 0/.test(src), '音频剪辑没有拒绝负/非法时长');
  /* 锁的是：校验通过后返回的 dur 必须夹到非负，不能把非法值残留给请求。 */
  assert.ok(/dur: Math\.max\(0, durRaw\)/.test(src), '音频剪辑时长没有采用校验后的值');
});

t('R149-01 音频剪辑输出名对无扩展名源文件也要带 _cut', () => {
  const src = srcText('js/tools/media/audio-cut.js');
  /* 锁的是：旧正则只在有扩展名时命中，无扩展名源会输出原名/无扩展名文件。 */
  assert.ok(src.includes("const outBase = src.replace(/\\.[^.\\\\/]+$/, '');"), '音频剪辑没有先剥扩展名');
  assert.ok(src.includes("outBase + '_cut.' + fmt"), '音频剪辑输出名没有拼 _cut 后缀');
});

t('R150-01 目标大小压缩也要先挡超大原图', () => {
  const src = srcText('js/tools/target-size.js');
  /* 锁的是：第一轮 canvas 直接按原图尺寸建，超大图会在逼近循环前把内存吃光。 */
  assert.ok(/iw > 32767 \|\| ih > 32767 \|\| iw \* ih > 268435456/.test(src), '目标大小压缩没有画布尺寸闸门');
  assert.ok(/请先用「图片压缩」缩小再压缩到目标大小/.test(src), '目标大小压缩的超限文案不可操作');
});

t('R151-01 图片打乱也要挡单边超 32767 的窄长图', () => {
  const src = srcText('js/tools/media/img-scramble.js');
  /* 锁的是：50000×1 面积只有 5 万，旧面积守卫放行，但 canvas 单边超限会失败。 */
  assert.ok(/w > 32767 \|\| h0 > 32767 \|\| w \* h0 > MAX_PIXELS/.test(src), '图片打乱主流程没有单边上限');
  assert.ok(/img\.naturalWidth > 32767 \|\| img\.naturalHeight > 32767 \|\| n > MAX_PIXELS/.test(src), '图片打乱批量入口没有单边上限');
});

t('R152-01 批量图片处理开始后主按钮要变灰，结束/离页要恢复', () => {
  const src = srcText('js/tools/media/img-batch.js');
  /* 锁的是：running 只挡第二次点击，按钮仍亮着会让用户以为没点上。 */
  assert.ok(/const startBtn = btn\('开始处理'/.test(src), '批量图片没有保存开始按钮引用');
  assert.ok(/running = true;\s*startBtn\.disabled = true;/.test(src), '批量图片开始后没有禁用主按钮');
  /* 锁的是：结束复位走统一的 resetBatchUi，本轮已过期时不能动新一轮按钮。 */
  assert.ok(/function resetBatchUi\(\)[\s\S]{0,180}?startBtn\.disabled = false;/.test(src) &&
    /if \(batchToken === batchRunSeq\)\s*resetBatchUi\(\);/.test(src), '批量图片结束没有恢复主按钮');
  /* 锁的是：离页清理也要恢复主按钮，否则保活复用回来还是灰的。 */
  assert.ok(/stopBtn\.disabled = true;\s*prog\.hide\(\);\s*startBtn\.disabled = false;/.test(src), '批量图片离页没有恢复主按钮');
});

t('R153-01 相似图片扫描开始后主按钮要变灰，结束/离页要恢复', () => {
  const src = srcText('js/tools/media/img-dedup.js');
  /* 锁的是：running 只挡第二次点击，按钮仍亮着会让用户以为没点上。 */
  assert.ok(/const startBtn = btn\('查找相似'/.test(src), '相似图片没有保存开始按钮引用');
  assert.ok(/running = true;\s*startBtn\.disabled = true;/.test(src), '相似图片开始后没有禁用主按钮');
  assert.ok(/myRun === runSeq[\s\S]{0,140}startBtn\.disabled = false;/.test(src), '相似图片结束没有恢复主按钮');
  /* 锁的是：离页清理也要恢复主按钮，否则保活复用回来还是灰的。 */
  assert.ok(/stopBtn\.disabled = true;\s*prog\.hide\(\);\s*startBtn\.disabled = false;/.test(src), '相似图片离页没有恢复主按钮');
});

t('R154-01 音频剪辑开始后主按钮要立即变灰，早退要恢复', () => {
  const src = srcText('js/tools/media/audio-cut.js');
  /* 锁的是：running 只挡第二次点击，STATUS 预检期间按钮仍亮着会误导。 */
  assert.ok(/running = true;\s*goBtn\.disabled = true;/.test(src), '音频剪辑开始后没有立即禁用主按钮');
  assert.ok(/if \(!picker\.count\) \{\s+running = false;\s+goBtn\.disabled = false;/.test(src), '音频剪辑无文件早退没有恢复按钮');
  assert.ok(/const params = readAudioParams\(toIn, fadeInIn, fadeOutIn, gainIn\);[\s\S]{0,140}?if \(params\.error\) \{[\s\S]{0,120}?goBtn\.disabled = false;/.test(src), '音频剪辑非法时长早退没有恢复按钮');
});

t('R155-01 转换/压制的 CRF 0 不能被 || 23 吃掉', () => {
  const av = srcText('js/tools/media/av-convert.js');
  const vp = srcText('js/tools/media/video-press.js');
  /* 锁的是：CRF 0 是合法的无损档，必须走 Number.isFinite 而不是 || 默认值。 */
  assert.ok(/crf: Number\.isFinite\(crfNum\) \? Math\.min\(51, Math\.max\(0, crfNum\)\) : 23/.test(av), 'av-convert 仍会把 CRF 0 吞成 23');
  assert.ok(/crf: Number\.isFinite\(crfNum\) \? Math\.min\(51, Math\.max\(0, crfNum\)\) : 23/.test(vp), 'video-press 仍会把 CRF 0 吞成 23');
});

t('R156-01 批量识别的开始按钮要跟着任务状态走', () => {
  const src = srcText('js/tools/media/batch-ocr.js');
  /* 锁的是：running 只挡第二次点击，按钮本身也要灰掉并在结束/离页恢复。 */
  assert.ok(/running = true;\s*prog\.show\(\);\s*out\.value = '';\s*ocrRunBtn\.disabled = true;/.test(src), '批量识别开始后没有禁用按钮');
  assert.ok(/finally \{[\s\S]{0,260}ocrRunBtn\.disabled = false;/.test(src), '批量识别结束没有恢复按钮');
  assert.ok((src.match(/running = false;\s*ocrRunBtn\.disabled = false;/g) || []).length >= 2, '批量识别离页/兜底清理没有恢复按钮');
});

t('R157-01 视频截帧开始后主按钮要立即变灰，早退要恢复', () => {
  const src = srcText('js/tools/media/video-frames.js');
  /* 锁的是：STATUS 预检和目录选择框期间按钮不能还亮着，早退都要恢复。 */
  assert.ok(/running = true;\s+goBtn\.disabled = true;/.test(src)
    && /if \(!picker\.count\) \{\s+running = false;\s+goBtn\.disabled = false;/.test(src)
    && /if \(!st\.ffmpeg\) \{\s+running = false;\s+goBtn\.disabled = false;/.test(src)
    && /if \(!picked \|\| !picked\[0\]\) \{\s+running = false;\s+goBtn\.disabled = false;/.test(src),
  '视频截帧的开始按钮没有全程跟任务状态');
});

t('R158-01 PDF 转图片开始时主按钮要变灰并在收尾恢复', () => {
  const src = srcText('js/tools/office.js');
  /* 锁的是：rendering 只挡第二次调用，按钮亮着会让用户以为没点上；finally 必须恢复。 */
  assert.ok(/const renderBtn = btn\('开始转换'/.test(src)
    && /rendering = true;\s*renderBtn\.disabled = true;/.test(src)
    && /finally \{[\s\S]{0,120}renderBtn\.disabled = false;/.test(src),
  'PDF 转图片的开始按钮没有跟渲染状态走');
});

t('R159-01 屏幕录制开始后按钮要立即变灰，没开成要恢复', () => {
  const src = srcText('js/tools/media/screen-rec.js');
  /* 锁的是：STATUS 预检和保存框期间按钮不能还亮着；未真正开录时 finally 必须放回。 */
  assert.ok(/starting = true;\s*startBtn\.disabled = true;/.test(src)
    && /if \(!recording\)\s+startBtn\.disabled = false;/.test(src),
  '屏幕录制的开始按钮没有跟 starting/recording 状态走');
});

t('R160-01 录屏会话结束后不能留下上一条 recOut', () => {
  const src = (srcText('ipc/media-ffmpeg.js') + '\n' + srcText('ipc/media-convert-args.js') + '\n' + srcText('ipc/media-encode-tools.js') + '\n' + srcText('ipc/media-rec.js'));
  /* 锁的是：START 回滚、STOP 无分段早退、STOP 正常收尾三处都必须清 recOut，
   * 否则下一次无分段的 STOP 会把上一条录像路径当成“已保存”。 */
  const hits = (src.match(/recOpts = null;\s*recSegs = \[\];\s*recSegDir = null;(?:\s*recProc = null;)?\s*recOwner = null;\s*recDeath = null;\s*recOut = null;/g) || []).length;
  assert.ok(hits >= 3, '录屏会话状态复位处没有全部清掉 recOut，实际 ' + hits + ' 处');
});

t('R161-01 水印页建目录失败也必须在离页后闭嘴', () => {
  const src = srcText('js/tools/media/img-watermark.js');
  /* 锁的是：MKDIR 的 await 期间用户可能已经切页，迟到的失败 toast 不能弹到新页面。 */
  assert.ok(/MKDIR,\s*outDir\);\s*return true;\s*\}\s*catch \(e\) \{\s*if \(wmToken !== wmRunSeq\)\s*return(?: false)?;/.test(src),
    '水印页建目录失败的 catch 没有先判本轮是否过期');
});

t('R162-01 目标大小页建目录失败也必须在离页后闭嘴', () => {
  const src = srcText('js/tools/target-size.js');
  /* 锁的是：MKDIR 的 await 期间用户可能已经切页，迟到失败不能复位新轮或弹错。 */
  assert.ok(/MKDIR, outDirBase\);\s*\}\s*catch \(e\) \{[\s\S]{0,160}?if \(runToken !== targetRunSeq\)\s+return;/.test(src),
    '目标大小页建目录失败的 catch 没有先判本轮是否过期');
});

t('R163-01 音频剪辑的淡入淡出/增益写错不能静默变 0', () => {
  const src = srcText('js/tools/media/audio-cut.js');
  /* 锁的是：-1/abc 这类非法值必须在界面拦下，而不是被 `|| 0` 折成默认值。 */
  assert.ok(/fadeInRaw < 0\)[\s\S]{0,120}淡入时长必须是非负数字/.test(src),
    '淡入时长没有拦非法值');
  /* 锁的是：淡出与淡入同一口径，-1/abc 不能被静默折成 0。 */
  assert.ok(/fadeOutRaw < 0\)[\s\S]{0,120}淡出时长必须是非负数字/.test(src),
    '淡出时长没有拦非法值');
  /* 锁的是：增益必须在 -96~60 dB 内，非数字/越界要明说。 */
  assert.ok(/gainRaw < -96 \|\| gainRaw > 60\)[\s\S]{0,120}音量增益必须在/.test(src),
    '增益没有拦非法值');
  /* 锁的是：时长/淡入/淡出/增益输入 type=number 敲字母后 value 为空，必须靠 badInput 区分。 */
  assert.ok(/function readAudioNumber\(input\) \{\s*if \(input\.validity && input\.validity\.badInput\)\s*return NaN;/.test(src),
    '时长没有用 badInput 识别非法数字');
  assert.ok(/readAudioNumber\(durEl\)/.test(src) && /readAudioParams\(toIn, fadeInIn, fadeOutIn, gainIn\)/.test(src),
    '时长没有走统一的 badInput 读取');
  /* 锁的是：淡入/淡出/增益都必须走同一个 readAudioNumber 的 badInput 路径。 */
  assert.ok(/readAudioNumber\(fadeInEl\)/.test(src), '淡入没有用 badInput 识别非法数字');
  assert.ok(/readAudioNumber\(fadeOutEl\)/.test(src), '淡出没有用 badInput 识别非法数字');
  assert.ok(/readAudioNumber\(gainEl\)/.test(src), '增益没有用 badInput 识别非法数字');
});

t('R164-01 主进程 CPU 编码也不能把 CRF 0 吞成 23', () => {
  const src = (srcText('ipc/media-ffmpeg.js') + '\n' + srcText('ipc/media-convert-args.js') + '\n' + srcText('ipc/media-encode-tools.js') + '\n' + srcText('ipc/media-rec.js'));
  /* 锁的是：CPU 路径必须走 crfOrDefault，显式 0 要保留，空值才回退 23。 */
  assert.ok(/crfOrDefault\(o\.crf, 23\)/.test(src), 'CPU 编码路径没有保留 CRF 0');
  /* 锁的是：VP9 的 CRF 0 同样合法，webm 分支不能 `|| 34`。 */
  assert.ok(/crfOrDefault\(opts\.crf, 34\)/.test(src), 'webm 编码路径没有保留 CRF 0');
  /* 锁的是：硬件失败回退 CPU 的分支也要保留 CRF 0。 */
  assert.ok(/crfOrDefault\(opts\.crf, 23\)/.test(src), '硬件回退 CPU 的路径没有保留 CRF 0');
});

t('R165-01 录屏勾了 GIF 但转码失败，界面不能只报"已保存"', () => {
  const main = (srcText('ipc/media-ffmpeg.js') + '\n' + srcText('ipc/media-convert-args.js') + '\n' + srcText('ipc/media-encode-tools.js') + '\n' + srcText('ipc/media-rec.js'));
  const ui = srcText('js/tools/media/screen-rec.js');
  /* 锁的是：GIF 失败原因要从主进程带出来。 */
  assert.ok(/gifError = err\.message \|\| 'GIF 转码失败'/.test(main), '主进程没有把 GIF 失败原因写进返回值');
  /* 锁的是：渲染层必须把 gifError 显示出来。 */
  assert.ok(/r\.gifError \? '（GIF 生成失败：\{v0\}）'/.test(ui), '渲染层没有显示 GIF 生成失败');
});

t('R166-01 纯音频容器下「移除音频」必须被禁用并取消', () => {
  const src = srcText('js/tools/media/av-convert.js');
  /* 锁的是：MP3/WAV 等音频输出 + 移除音频 = 空文件，控件必须禁用且取消勾选。 */
  assert.ok(/\[vcodecSel, crfIn, scaleSel, fpsIn, muteChk\]/.test(src), '音频格式没有禁用移除音频');
  /* 锁的是：仅禁用不够，已勾选的「移除音频」必须一并取消。 */
  assert.ok(/if \(isAudio\) \{\s*try \{\s*muteChk\.checked = false;/.test(src), '音频格式没有取消已勾选的移除音频');
  /* 锁的是：主进程也要兜底，纯音频容器不能再被 -an 清成空文件。 */
  assert.ok(/if \(opts\.mute && !isAudioOut\)/.test((srcText('ipc/media-ffmpeg.js') + '\n' + srcText('ipc/media-convert-args.js') + '\n' + srcText('ipc/media-encode-tools.js') + '\n' + srcText('ipc/media-rec.js'))), '主进程仍可能对纯音频输出加 -an');
});

t('R167-01 无扩展名/隐藏图片的输出名不能拼出非法路径', () => {
  const src = srcText('js/tools/media/img-compress.js');
  /* 锁的是：源文件没有扩展名时，不能把整个路径当成扩展名。 */
  assert.ok(/const dot = name\.lastIndexOf\('\.'\)[\s\S]{0,160}const origExt = dot > 0/.test(src),
    '无扩展名源仍会把路径当扩展名');
  /* 锁的是：输出 stem 为空时要兜底，不能只剩一个 .jpg。 */
  assert.ok(/const outStem = name\.replace\(\/\\\.\[\^\.\]\+\$\/, ''\) \|\| name\.replace\(\/\^\\\.\/, ''\)/.test(src),
    '输出名没有对空 stem 兜底');
});

t('R168-01 二维码识别先挡超大图且按真实 MIME 装载', () => {
  const src = srcText('js/tools/qr.js');
  /* 锁的是：getImageData 之前必须先有单边/面积上限，否则大图能把标签页撑崩。 */
  assert.ok(/const MAX_QR_PIXELS = 16 \* 1000 \* 1000;/.test(src),
    '缺少二维码识别的像素上限');
  assert.ok(/if \(w > 32767 \|\| h0 > 32767 \|\| w \* h0 > MAX_QR_PIXELS\)/.test(src),
    '识别入口没有按单边和面积拦大图');
  /* 锁的是：JPG/WebP 不能被硬标成 image/png，data URL 的 MIME 要跟扩展名走。 */
  assert.ok(/const mime = ext === 'jpg' \|\| ext === 'jpeg' \? 'image\/jpeg'/.test(src)
    && /data:\$\{mime\};base64,/.test(src), '二维码 data URL 仍固定写 image/png');
  /* 锁的是：load 回调里没人接 decodeImage 的 Promise，画布失败必须自己收口。 */
  assert.ok(/catch \(e\) \{[\s\S]{0,200}?二维码识别失败：/.test(src),
    '二维码识别异常没有界面提示');
});

t('R169-01 图片拼接的 toDataURL 失败要回界面', () => {
  const src = srcText('js/tools/media/img-stitch.js');
  /* 锁的是：stitch() 外层只有 try/finally，按钮事件也没接 Promise，
   * toDataURL 抛错会变成 unhandled rejection，界面只看到按钮复位。 */
  assert.ok(/catch \(e\) \{[\s\S]{0,220}?runToken === stitchSeq[\s\S]{0,160}?拼接失败：/.test(src),
    '拼接异常没有在界面上收口');
});

t('R170-01 录屏保存框失败不能变成未捕获拒绝', () => {
  const src = srcText('js/tools/media/screen-rec.js');
  /* 锁的是：DIALOG.SAVE 在 startOnce 的 try 之外，start 必须自己接住异常并提示。 */
  assert.ok(/try \{\s+await startOnce\(\);\s*\}[\s\S]{0,120}?catch \(e\) \{[\s\S]{0,220}?toast\(window\.api\.errText\(e\), 'error'\);[\s\S]{0,120}?finally/.test(src),
    'startOnce 的保存框异常没有界面提示');
});

t('R171-01 截图窗口/贴图建窗失败要回收临时图', () => {
  const src = srcText('ipc/snip.js');
  /* 锁的是：loadFile/show 在 try 之外时，覆盖页加载失败会留下全屏临时 PNG 和隐藏窗口。 */
  assert.ok(/let win = null;\s*try \{[\s\S]{0,4000}?await win\.loadFile\('snip\.html'[\s\S]{0,1000}?await dropSnipSrc\(\);[\s\S]{0,80}?throw e;/.test(src),
    'snipStart 失败没有回收临时图');
  /* 锁的是：createPinWindow 抛错时，标注图没人引用，必须删除。 */
  assert.ok(/await createPinWindow\(file\);[\s\S]{0,300}?catch \(e\) \{[\s\S]{0,180}?fsp\.rm\(file, \{ force: true \}\)/.test(src),
    '贴图建窗失败没有删临时图');
  /* 锁的是：旧窗的 closed 晚到时不能把新窗/新截图一并清掉。 */
  assert.ok(/snipWinRef\.get\(\) === win[\s\S]{0,120}?snipSrcFileRef\.get\(\) === file/.test(src),
    'closed 回调没有按窗口/文件身份判序');
});

t('R172-01 图片打乱选目录失败不能静默', () => {
  const src = srcText('js/tools/media/img-scramble.js');
  /* 锁的是：DIALOG.OPEN 在内部 try 之外，guard 会重新抛出，必须自己 toast。 */
  assert.ok(/try \{\s*const dir = await invoke\(Channels\.CHANNELS\.DIALOG\.OPEN[\s\S]{0,260}?catch \(e\) \{[\s\S]{0,180}?打开目录选择框失败：/.test(src),
    '选目录异常没有界面提示');
});

t('R173-01 截图直达 OCR 的临时图读完要删', () => {
  /* 锁的是：__ocrPendingPath 是主进程写的临时 PNG，读完不删会每截一次图漏一张。
   * 【2026-12-10】改走 FS.OWN_DELETE —— 原来走 FS.DELETE，默认配置
   * （高危开关关闭）下每次都静默失败，%TEMP% 会一直堆全屏 PNG。
   * 【0.14.4】临时图改由 OcrGuard.createPending 统一回收，页面注入 OWN_DELETE 与 handleFile。 */
  /* 锁的是：OCR 临时图回收链路 */
  assert.ok(/deleteChannel:\s*Channels\.CHANNELS\.FS\.OWN_DELETE[\s\S]{0,260}?open:\s*\(p\) => handleFile\(p\)[\s\S]*?Promise\.resolve\(d\.invoke\(d\.deleteChannel, p\)\)\.catch/.test(srcText('js/tools/media/screenshot-ocr.js') + '\n' + srcText('lib/ocr-guard.js')),
    'OCR 临时图没有回收');
});

t('R173-02 OCR 延迟消费期间重截/清空/离页不丢图不漏删', () => {
  const src = srcText('js/tools/media/screenshot-ocr.js');
  const guard = srcText('lib/ocr-guard.js');
  const app = srcText('js/app.js');
  /* 锁的是：延迟消费定时器里只存了 timeout id，重复截屏会让旧定时器继续跑并读已删文件/漏删旧图；
   * 离页时立刻放回槽位，否则 onEnter 先跑、旧图晚到没人取。 */
  assert.ok(/function createPending\(d\)[\s\S]{0,1800}?requeue\(it\.p, it\.token\)/.test(guard)
    && /lcLeave = \(\) => \{ pendingOcr\.drop\(true\)/.test(src)
    && /if \(!items\.length\) \{\s*pendingOcr\.drop\(false\)/.test(src),
    'OCR 延迟消费定时器没有可取消/可回槽');
  /* 锁的是：当前就在 OCR 页且保活时，openTool 的激活标签 guard 不重绘也不触发 onEnter，
   * 连续截图直达的新图必须由页面消费钩子立刻取走。 */
  assert.ok(/window\.__heheOcrConsume = consumePendingOcrHook/.test(src)
    && /openTool\('screenshot-ocr'\);[\s\S]{0,300}?__heheOcrConsume\(\)/.test(app),
    '保活 OCR 页无法消费第二张直达截图');
});

t('R174-01 框选越界时坐标要夹在窗口内', () => {
  const src = srcText('js/auxwin/snip-2.js');
  /* 锁的是：鼠标拖出窗口后 clientX 可能为负，不夹紧会把负坐标带进导出裁剪。 */
  assert.ok(/const cx = Math\.max\(0, Math\.min\(window\.innerWidth, e\.clientX\)\)/.test(src),
    '框选坐标没有夹紧到窗口内');
});

t('R175-01 一次截图只能提交一次', () => {
  const src = srcText('js/auxwin/snip-2.js');
  /* 锁的是：按住回车/双击保存会在窗口关闭前重复触发 finish，必须只认第一次。 */
  assert.ok(/let finished = false;[\s\S]{0,80}?if \(finished\)\s*return;[\s\S]{0,200}?finished = true;/.test(src),
    'finish 没有防重复提交');
});

t('R176-01 截图启动要防并发重入', () => {
  const src = srcText('ipc/snip.js');
  /* 锁的是：两次并发 snipStart 都会看到「没有旧窗」，各自建窗写临时图。 */
  assert.ok(/if \(snipPending\)\s*return Promise\.resolve\(\{ ok: false, busy: true \}\);[\s\S]{0,120}?snipStartOnce\(mode\)\.finally/.test(src),
    'snipStart 没有并发闸');
});

t('R177-01 屏幕捕获返回空画面要报错而不是写空图', () => {
  const src = srcText('ipc/snip.js');
  /* 锁的是：录屏权限被拒时 thumbnail 为空，原实现会写 0 字节 PNG 并打开空白遮罩。 */
  assert.ok(/src\.thumbnail\.isEmpty\(\)/.test(src) && /屏幕捕获返回空画面/.test(src),
    '空截图没有在捕获阶段拦住');
});

t('R178-01 截图文字标注要能显示多行', () => {
  const html = srcText('snip.html');
  const src = srcText('js/auxwin/snip-2.js');
  /* 锁的是：单行 <input> 会剥掉换行，Shift+Enter 虽然写了 \n 却看不见。 */
  assert.ok(/<textarea id="textInput"/.test(html) && /textInput\.scrollHeight/.test(src),
    '文字标注仍是单行控件');
});

t('R179-01 贴图滚轮缩放要封顶且按帧合并', () => {
  const src = srcText('js/auxwin/pin-2.js');
  /* 锁的是：滚轮连发会请求超大窗口，且每个 wheel 都发一次 IPC。 */
  assert.ok(/maxW \/ window\.innerWidth[\s\S]{0,120}?maxH \/ window\.innerHeight/.test(src),
    '贴图滚轮缩放没有封顶');
  /* 锁的是：尺寸变更必须走 requestAnimationFrame，不能每个 wheel 都发 IPC。 */
  assert.ok(/function pushResize\(w, h\)[\s\S]{0,260}?requestAnimationFrame/.test(src),
    '贴图缩放没有按帧合并');
});

t('R180-01 连续截图 OCR 不能覆盖上一张临时图', () => {
  const src = srcText('js/app.js');
  /* 锁的是：__ocrPendingPath 被新路径覆盖时，上一张就再没人删。
   * 【2026-12-10】改走 FS.OWN_DELETE（同 R173-01）。 */
  assert.ok(/const prev = window\.__ocrPendingPath;[\s\S]{0,400}?FS\.OWN_DELETE, prev/.test(src),
    '连续 OCR 会漏掉上一张临时图');
});

t('R181-01 贴图页加载失败要销毁隐藏窗', () => {
  const src = srcText('main.js') + String.fromCharCode(10) + srcText('ipc/window-manager.js');
  /* 锁的是：loadFile 失败时窗口没 show，不 destroy 会一直挂在 pinWins 里。 */
  assert.ok(/await bw\.loadFile\('pin\.html'[\s\S]{0,260}?catch \(e\) \{[\s\S]{0,180}?bw\.destroy\(\)/.test(src),
    '贴图页加载失败没有回收窗口');
});

t('R182-01 托盘截图失败要给出可见提示', () => {
  const src = srcText('main.js');
  /* 锁的是：托盘截图原先 catch 里什么都不做，捕获失败时用户以为快捷键坏了；
   * 0.14.4 起主窗重建要等页面加载完再送错误，showThen 在同步 mock 下仍会立即通知。 */
  assert.ok(/snipStart\('annotate'\)\.catch\(\(e\) => \{ showThen\(\(\) => send\('tray:err', e\.message\)\); \}\);/.test(src),
    '托盘截图失败被静默吞掉');
});

t('R183-01 取色器要防重入且离页作废在飞截图', () => {
  const src = srcText('js/tools/dev-color.js');
  /* 锁的是：连点两次会并发两次 SCREEN.CAPTURE，两个遮罩叠在一起，
   * pickCleanup 只留最后一个，先建的那个再也清不掉。 */
  assert.ok(/if \(picking\)\s*return;[\s\S]{0,80}?const my = \+\+pickSeq;/.test(src),
    '取色器没有单飞与代次');
  /* 锁的是：截图 await 期间切页，onLeave 时 pickCleanup 还是 null，
   * await 回来后仍会把遮罩挂到已经换掉的页面上。 */
  assert.ok(/const dropPick = \(\) => \{[\s\S]{0,80}?pickSeq\+\+;/.test(src) &&
    /if \(my !== pickSeq\)\s*return;/.test(src),
    '取色器离页没有作废在飞请求');
});

t('R184-01 取色截图加载失败要报错，不能打开 0×0 画布', () => {
  const src = srcText('js/tools/dev-color.js');
  /* 锁的是：图片加载失败时 onload 永远不触发，800ms 后拿 0×0 画布继续建遮罩，
   * 表现为“取色器打开了但取不到色”。 */
  assert.ok(/shot\.onerror = resolve/.test(src) && /屏幕截图加载失败（图片为空或格式不受支持）/.test(src),
    '取色截图加载失败没有可见错误');
});

t('R185-01 本地服务状态查询失败不能显示成「未启动」', () => {
  const src = srcText('js/tools/dev.js');
  /* 锁的是：服务实际在跑、STATUS 查询失败时，页面若仍显示「未启动」，
   * 用户点启动会拿到「已有服务在运行」，而停止按钮是禁用的 —— 死局。 */
  assert.ok(/状态查询失败：[\s\S]{0,220}?running = true;[\s\S]{0,120}?stopBtn\.disabled = false;/.test(src),
    '服务状态未知时没有给停止退路');
});

t('R186-01 批量 OCR 的保存框异常不能变成未处理拒绝', () => {
  const src = srcText('js/tools/media/batch-ocr.js');
  /* 锁的是：DIALOG.SAVE 原来在 try 之外，保存框 IPC 失败时是未处理拒绝，
   * 界面什么都不显示。 */
  assert.ok(/let p;[\s\S]{0,120}?try \{[\s\S]{0,160}?DIALOG\.SAVE[\s\S]{0,160}?打开保存框失败：/.test(src),
    '批量 OCR 保存框异常被静默吞掉');
});

t('R187-01 重命名不能借文件名里的分隔符跨目录移动', () => {
  const src = srcText('ipc/fs-ops.js');
  /* 锁的是：批量改名页的前缀/后缀/替换框是自由文本，拼进 `/` 或 `\\` 后
   * 目标会从「同目录换名」变成「移动到别处」，配合 `..` 还能搬出当前目录。 */
  assert.ok(/path\.dirname\(rf\)\.toLowerCase\(\) !== path\.dirname\(rt\)\.toLowerCase\(\)/.test(src) &&
    /重命名只允许在同一目录内修改文件名/.test(src),
    'FS.RENAME 没有限制父目录');
  /* 锁的是：目标文件名本身仍要过 checkFileName，挡住尾点/尾空格/NTFS ADS。 */
  assert.ok(/const renameNameBad = pathGuard\.checkFileName\(path\.basename\(rt\)\)/.test(src),
    'FS.RENAME 没有校验目标文件名');
});

t('R188-01 目录搬家的体积扫描失败要传「未知」，不能当成 0 字节', () => {
  const src = srcText('ipc/dir-acl-links.js');
  /* 锁的是：collectLinks 失败时 needBytes 是 null（未知），若在传给
   * validateMove 前写成 `needBytes || 0`，就没有 needBytesUnknown 标记，
   * 界面会把「量不出来」显示成「0 字节」。 */
  assert.ok(/dstExists, needBytes, freeBytes, lockedPaths/.test(src), '预检没有把未知体积原样传下去');
  /* 锁的是：上面那条源码里不能再出现把 needBytes 压成 0 的写法。 */
  assert.ok(!/let needBytes = 0/.test(src), '预检把未知体积的初始值写成了 0');
  assert.ok(!/needBytes: needBytes \|\| 0/.test(src), '预检把未知体积压成了 0');
  assert.ok(/needBytes = ds\.truncated \? null : ds\.bytes/.test(src), '预检把截断的体积当成确定值');
  /* 锁的是：执行阶段也必须识别截断，否则拿部分字节去校验空间。 */
  assert.ok(/needBytes = walk\.truncated \? null : walk\.bytes/.test(src), '执行阶段把截断的体积当成确定值');
});

t('R189-01 音视频信息页的 FFmpeg 状态查询失败不能停在转圈', () => {
  const src = srcText('js/tools/media/av-info.js');
  /* 锁的是：FFMPEG.STATUS 的 catch 原来是空的，查询失败时页面既不报错
   * 也不探测，用户看到「启动探测」永远不结束。 */
  assert.ok(/FFMPEG\.STATUS[\s\S]{0,700}?无法检测 FFmpeg 状态：/.test(src),
    '状态查询失败被静默吞掉');
});

t('R194-01 批量重命名必须保留 UNC 路径的双反斜杠前缀', () => {
  const src = readTree('js/tools');
  /* 锁的是：`[...parts, newName].join('/')` 会把 \\server\share\a 压成
   * /server/share/new，Windows 上落到当前盘根，批量改名改错位置。 */
  assert.ok(/window\.PathText && window\.PathText\.dirname\(path\)/.test(src),
    'newName 没有用 PathText.dirname 保留 UNC/盘符根形态');
  /* 锁的是：同一处不能又回到用 / 拼路径，否则 UNC 前缀仍会丢失。 */
  assert.ok(!/\[\.\.\.parts, nb \+ ne\]\.join\('\/'\)/.test(src),
    'newName 又回到用 / 拼路径，UNC 前缀会丢失');
});

t('R194-02 空目录扫描：输入框变化后必须清掉上一棵树的扫描结果', () => {
  const src = readTree('js/tools');
  /* 锁的是：dirs 绑定旧扫描根，改了目录直接点删除会删上一棵树里的空目录。 */
  assert.ok(/dirIn\.addEventListener\('input'[\s\S]{0,120}?dirs = \[\]; box\.innerHTML = ''; S\.clear\(status\);/.test(src),
    '输入目录变化后没有清空旧扫描结果');
  /* 锁的是：选择目录也必须走同一套 input 清空逻辑，否则选完目录仍能删旧结果。 */
  assert.ok(/dirIn\.dispatchEvent\(new Event\('input'\)\)/.test(src),
    '选择目录后没有触发同一套清空逻辑');
});

t('R194-03 备份启动失败时不能把 stopPending 永久卡住', () => {
  const src = readTree('js/tools');
  /* 锁的是：用户抢在首个 job:progress 之前点停止，若 invoke 直接失败，
   * 没有 id 可补杀，stopPending 会一直为真，之后每次「立即备份」都被挡。 */
  assert.ok(/if \(stopPending && !curJobId\) \{[\s\S]{0,160}?stopPending = false;/.test(src),
    'backupOnce 结束时没有收掉无 id 的补杀标记');
  /* 锁的是：补杀等待期问如果禁用停止按钮，用户就无法再点一次；
   * 这不是行为测试能覆盖的 UI 状态。 */
  assert.ok(/runBtn\.disabled = stopPending;[\s\S]{0,80}?stopBtn\.disabled = !stopPending;/.test(src),
    '补杀等待期间没有保留可再次点击的停止按钮');
});

t('R194-04 手动垃圾清理不能删掉 24 小时内的本应用临时文件', () => {
  const src = readTree('ipc');
  /* 锁的是：扫描页默认勾选临时文件，录音分段/预览图/原子写中间文件可能正在用；
   * fireClean 保留 24 小时，手动清理通道不能绕过去。 */
  assert.ok(/Date\.now\(\) - lst\.mtimeMs <= 86400000/.test(src) && /24 小时内使用过/.test(src),
    '手动清理没有保留 24 小时内的本应用临时文件');
  /* 锁的是：旧扫描结果可能对应后来被替换的目录，必须过期作废。 */
  assert.ok(/junkScanCache\.at.*30 \* 60 \* 1000/.test(src),
    '垃圾清理没有让扫描结果过期，旧结果可能删到后来放到同一路径的东西');
});

t('R194-05 剪贴板孤儿图清扫必须按 Windows 大小写不敏感比较', () => {
  const src = readMain();
  /* 锁的是：clipHistory 里保存的路径大小写与磁盘实际路径不一致时，
   * 精确 Set 比较会把仍被引用的图片当孤儿删掉。 */
  assert.ok(/used\.add\(path\.resolve\(it\.file\)\.toLowerCase\(\)\)/.test(src)
    && /used\.has\(full\.toLowerCase\(\)\)/.test(src),
    '剪贴板图片引用比较没有统一大小写');
});

t('R194-06 换备份位置后必须刷新历史，且旧请求不能覆盖新结果', () => {
  const src = readTree('js/tools');
  /* 锁的是：选择新目的地后不刷新历史，用户会以为新位置没有备份。 */
  assert.ok(/destText\.style\.color = '';\s*loadHistory\(\);/.test(src),
    '选择新的备份位置后没有刷新「最近备份」');
  /* 锁的是：两次 FS.LIST 并发时，旧目的地的结果可能最后返回并覆盖新结果。 */
  assert.ok(/const seq = \+\+histSeq;[\s\S]{0,500}?if \(seq !== histSeq\)\s+return;/.test(src),
    '历史读取没有代次保护，旧请求可能覆盖新目的地');
});

t('R194-07 增量备份目标必须区分不同路径的同名源目录', () => {
  const src = readTree('js/tools');
  /* 锁的是：D:\a\photos 与 E:\b\photos 备份到同一目的地时会共用
   * photos.latest，两次增量把两边文件混在一起。 */
  assert.ok(/function shortHash\(s\)/.test(src), '缺少源路径短哈希函数');
  assert.ok(/const targetName = runIncremental \? srcName \+ '\.' \+ shortHash\(src\) \+ '\.latest'/.test(src),
    '增量目标没有带源路径哈希，同名源目录会混在一起');
  /* 锁的是：旧实现只用源目录名，同名源会混。 */
  assert.ok(!/const targetName = runIncremental \? srcName \+ '\.latest'/.test(src),
    '增量目标仍在只用源目录名');
});

t('R194-08 后台备份未结束时不能并发再开一轮；目标不能落在源目录内', () => {
  const src = readTree('js/tools');
  /* 锁的是：离开页面时留下的备份还在写同一个目标，回到页面若直接放开
   * 「立即备份」，第二轮会和第一轮并发复制。 */
  assert.ok(/function watchKeptJob\(\)/.test(src), '缺少后台任务结束轮询');
  /* 锁的是：轮询只认「最初那一个 id」—— 页面遗留多个 bak 任务时，
   * 第一个先结束就会放开按钮，另一个仍在写目标。
   * 现在必须按 bak 前缀查「还有没有任务」。 */
  assert.ok(/const still = Array\.isArray\(list\)[\s\S]{0,160}?\/\^bak\//.test(src),
    '后台任务轮询没有检查全部 bak 任务');
  /* 锁的是：回页时后台任务仍在跑却放开了立即备份。 */
  assert.ok(/if \(keptJobId\) \{[\s\S]{0,220}?runBtn\.disabled = true;/.test(src),
    '回到页面时后台任务仍在跑却放开了立即备份');
  /* 锁的是：备份位置选到源目录内部时，生成的备份目录会被复制过程再次扫进去。 */
  assert.ok(/function sameOrInside\(child, parent\)/.test(src), '缺少目录包含判断');
  assert.ok((src.match(/sameOrInside\(dest, src\)/g) || []).length >= 2,
    '立即备份与保存计划没有同时校验目标不能落在源目录内');
});

t('R194-09 删除空目录期间不能并发扫描，删除后的重扫要先撤闸门', () => {
  const src = readTree('js/tools');
  /* 锁的是：DELETE_EMPTY 正在按旧列表删时，用户点扫描会把 dirs 换成另一棵树。 */
  assert.ok(/if \(deleting\)\s*return toast\('正在删除空目录，请稍候', 'warn'\)/.test(src),
    '删除空目录期间扫描入口没有闸门');
  assert.ok(/deleting = false;\s*scanBtn\.click\(\);/.test(src),
    '删除完成后的自动重扫没有先撤掉 deleting 闸门');
});

t('R194-10 增量备份的临时文件不能跟着已有链接写出去', () => {
  const src = readTree('ipc');
  /* 锁的是：增量复制先写 <目标>.hehe-part。目标目录里若存在同名链接，
   * copyFile 默认会跟随并覆盖链接指向的文件；COPYFILE_EXCL 让已存在即失败。 */
  assert.ok(/copyFile\(f, part, fs\.constants\.COPYFILE_EXCL\)/.test(src),
    '增量备份临时文件没有排他创建，可能跟随已有链接覆盖别处');
});

t('R194-11 页面重建后也要认领仍在运行的备份任务', () => {
  const src = readTree('js/tools');
  /* 锁的是：页面保活失效/被重建后 keptJobId 丢失，上一页的 bak 任务仍在
   * 主进程写目标；新页面若直接开放「立即备份」，第二趟会并发复制。 */
  assert.ok(/async function adoptRunningBackup\(\)/.test(src), '缺少页面重建后的备份任务认领');
  /* 锁的是：认领必须从 job:list 找 bak 前缀，不能凭页面内存状态。 */
  assert.ok(/JOB\.LIST[\s\S]{0,260}?\/\^bak\//.test(src), '认领逻辑没有从 job:list 找 bak 任务');
  /* 锁的是：初始化/回页两条路都要调用认领，漏一条就会并发。 */
  assert.ok((src.match(/adoptRunningBackup\(\);/g) || []).length >= 2,
    '页面初始化/回页没有调用备份任务认领');
  /* 锁的是：认领查询还没返回时用户手快点了「立即备份」，第二趟会与
   * 上一页遗留的复制并发写同一个目标。 */
  assert.ok(/if \(adopting\)\s+return\b/.test(src),
    '认领查询期间没有拦住「立即备份」');
  /* 锁的是：认领成功后 keptJobId 已置位，但备份函数入口必须再挡一次，
   * 不能只靠按钮 disabled（快捷键/页面重建/脚本触发都能绕开 disabled）。 */
  assert.ok(/if \(keptJobId\)\s+return\b/.test(src),
    '已认领后台任务后备份函数入口没有互斥');
});

t('R194-12 清理缓存目录读不到时不能报成功', () => {
  const src = readTree('ipc');
  /* 锁的是：keepRoot 分支原来把 readdir 失败吞成空数组，随后 cleaned++
   * 并返回成功，用户以为清掉了实际什么都没动。 */
  assert.ok(/const entries = await fsp\.readdir\(abs\);/.test(src),
    '清理缓存目录的 readdir 失败仍被吞掉');
});

t('R194-13 增量备份不能顺着目标目录的链接写进用户目录', () => {
  const src = readTree('ipc');
  /* 锁的是：destRoot 是 junction/符号链接时，stat 会把它当普通目录，
   * 增量 copyFile 直接写进链接目标，覆盖用户同名文件。 */
  assert.ok(/lstat\(destRoot\)[\s\S]{0,160}isSymbolicLink\(\)/.test(src),
    '增量备份没有用 lstat 识别目标目录链接');
  /* 锁的是：目标目录里已有同名链接文件时，不能因为大小/mtime 相同就跳过。 */
  assert.ok(/lstat\(destPath\);\s*if \(d\.isSymbolicLink\(\)\)\s*return false;/.test(src),
    '增量备份跳过判断没有拒绝目标链接文件');
  /* 锁的是：全量的临时目录若被旧残留/链接占住，mkdir recursive 会复用
   * 或跟进链接；每个目标目录也必须先 lstat，不能顺着链接写进别处。 */
  assert.ok(/lstat\(tmpDir\)[\s\S]{0,100}?临时备份目录已存在/.test(src),
    'copyTree 没有拒绝已存在的临时备份目录');
  /* 锁的是：每个目标目录也必须先 lstat，不能顺着链接写进别处。 */
  assert.ok(/lstat\(to\)[\s\S]{0,260}?备份目标路径已被占用/.test(src),
    'copyTree 没有拦住目标目录里的链接/文件占位');
});

t('R194-19 uniqueTarget 把符号链接视为已存在', () => {
  const src = readMain();
  /* 锁的是：pathExists 用 access 会跟随链接，输出位置若是断链/指向别处的
   * 链接会被当成“不存在”，随后 copyFile 沿链接覆盖目标；必须用 lstat
   * 判断条目本身是否存在。现在 delegate 到 lib/fs-exists.lstatExists。 */
  assert.ok(/async function pathExists\(p\)[\s\S]{0,120}?fsExists\.lstatExists\(fsp, p\)/.test(src),
    'uniqueTarget 的存在性判断没有走 lstatExists');
});

done();
