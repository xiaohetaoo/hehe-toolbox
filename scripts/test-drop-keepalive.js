'use strict';
/* 保活复用路径必须消费「全局拖拽」待处理文件（真机实测抓到的缺陷）。
 *
 * ============ 锁的是哪次事故 ============
 * v0.8.3 加了全局拖拽后，文件路由到工具页有两条路径：
 *   ① 首次 render → filePicker 建立时 setTimeout(0) 消费 —— 正常；
 *   ② 标签页已开着（keepAlive 命中）→ 复用旧 DOM 直接 return，
 *      **不 render**，setTimeout 永远不再建立 → 文件在 __pendingDrop
 *      里躺 30 秒后静默蒸发。用户看到的是「拖了、提示了、打开了，
 *      但列表里什么都没有」。
 * 修复：复用路径显式调用页内 picker 的 consumePendingDrop()。
 *
 * ============ 为什么不能用行为断言 ============
 * keepAlive 是 app.js 闭包内的 Map，jsdom 里没有完整的渲染循环
 * （renderContent 依赖大量 DOM/IPC），行为测试要么拉起完整 Electron
 * （test-snip-e2e 那种 120s 的真机路径，CI 会 SKIP），要么测不了。
 * 所以锁源码结构 + 真机探针双重验证；本文件是前者。
 */
const { srcText } = require('./lib/harness');
const assert = require('assert');

const { t, done } = require('./lib/harness');

t('KA1 filePicker 把消费逻辑暴露成 consumePendingDrop 方法', () => {
  const s = srcText('js/ui.js');
  /* 锁的是：消费逻辑内联回 setTimeout 里（退回修复前形态）——
   * 那样保活复用路径就拿不到它，缺陷复发。
   * 形参允许带一个显式的 toolId（第四轮：复用路径要能传自己的 id），
   * 但函数必须仍叫这个名字并挂在 picker API 上。
   * 锁的是：具名函数被删/改名 —— 复用路径找不到入口。 */
  assert.ok(/function consumePendingDrop\(/.test(s),
    'filePicker 里缺少具名的 consumePendingDrop 函数');
  /* 锁的是：API 上没挂这个方法 —— app.js 复用路径找不到入口。 */
  assert.ok(/consumePendingDrop\n?\s*\}/.test(s) || /consumePendingDrop\s*,?\s*\n/.test(s),
    'picker API 应暴露 consumePendingDrop');
  /* 锁的是：render 路径的 setTimeout 接线被删（首次打开不消费了）。 */
  assert.ok(/setTimeout\(\(\) => \{\s*try \{\s*consumePendingDrop\(\);\s*\}\s*catch/.test(s),
    'render 路径仍应通过 setTimeout 消费（首次打开的场景）');
});

t('KA2 保活复用路径显式调用统一 pending 消费入口', () => {
  const s = srcText('js/app.js');
  /* 锁的是：复用分支的补挂调用被删 —— 缺陷复发（文件静默蒸发）。
   * 用「keepAlive.has 命中分支内出现 PasteDrop.consumePending」的结构特征，
   * 而不是行号 —— 行号会随无关改动漂移。 */
  const at = s.indexOf('function finishKeepAliveView');
  assert.ok(at >= 0, '找不到保活复用分支');
  const seg = s.slice(at, at + 2600);
  /* 锁的是：复用分支的统一消费入口被删 —— 缺陷 #1 复发（文件静默蒸发）。 */
  assert.ok(/PasteDrop\.consumePending\(rec\.el, v\.toolId\)/.test(seg),
    '保活复用分支应调用 PasteDrop.consumePending（否则已打开的工具页接不到拖拽文件）');
  /* 锁的是：调用没有延迟到宏任务 —— rec.el 刚贴回 DOM，fileList 渲染
   * 未就绪时同步 add 会显示不出行（实测过同步 add 的时机问题）。 */
  assert.ok(/setTimeout\(\(\) => \{[\s\S]*?PasteDrop\.consumePending\(rec\.el, v\.toolId\)/.test(seg),
    '复用路径的调用应延迟到 setTimeout（等页面贴回 DOM）');
});

t('KA3 消费内部必须先 takePending（保证普通切页零副作用）', () => {
  const s = srcText('js/ui.js');
  const at = s.indexOf('function consumePendingDrop');
  const seg = s.slice(at, at + 1600);
  /* 锁的是：复用路径的补挂调用变成无条件 add —— 普通切页也会把
   * 上次的文件重新塞进列表（串页污染）。 */
  assert.ok(/takePending\(/.test(seg),
    'consumePendingDrop 必须先 takePending（取不到就返回），保证普通切页零副作用');
  /* 锁的是：没有按 __renderingTool 过滤 —— 任何工具都会吃走别的工具的文件。 */
  assert.ok(/window\.__renderingTool/.test(seg),
    '消费应按 __renderingTool 过滤（防止别的工具吃走路由给 A 的文件）');
});

t('KA4 takePending 取完即清空且有过期时间（不串页、不残留）', () => {
  const s = srcText('js/drop-open.js');
  /* 锁的是：takePending 退化成"只读不清"—— 下次打开同一工具会
   * 冒出上次的文件；或没有过期时间 —— 半小时前的拖拽突然生效。 */
  assert.ok(/window\.__pendingDrop = null/.test(s), 'takePending 取完必须清空');
  assert.ok(/maxAge|30000/.test(s), 'takePending 必须有过期时间（默认 30 秒）');
});

t('KA5 剪贴板面板的内容交接必须与拖拽同构（保活路径也要接）', () => {
  const s = srcText('js/app.js') + '\n' + srcText('js/app-views.js');
  /* 锁的是：consumePendingClip 被内联回 renderToolPage 的 setTimeout ——
   * 那正是缺陷 #2 的形态：保活复用路径接不到，内容静默蒸发。 */
  assert.ok(/function consumePendingClip\(page, toolId\)/.test(s),
    '剪贴板内容交接应是具名函数 consumePendingClip（供保活路径复用）');
  /* 锁的是：render 路径的接线被删。 */
  assert.ok(/setTimeout\(\(\) => \{\s*try \{\s*consumePendingClip\(page, toolId\);\s*\}\s*catch/.test(s),
    'render 路径仍应通过 setTimeout 交接（首次打开的场景）');
  /* 锁的是：保活分支的补挂调用被删 —— 缺陷 #2 复发。 */
  const at = s.indexOf('function finishKeepAliveView');
  const seg = s.slice(at, at + 3400);
  assert.ok(/consumePendingClip\(rec\.el/.test(seg),
    '保活复用分支应调用 consumePendingClip（否则已打开的工具页接不到面板内容）');
});

t('KA6 takePendingClip 同样取完即清空（与拖拽同构）', () => {
  const s = srcText('js/clip-actions.js');
  /* 锁的是：takePendingClip 退化成只读不清 —— 下次打开工具会
   * 冒出上次的剪贴板内容。 */
  assert.ok(/window\.__pendingClip = null/.test(s), 'takePendingClip 取完必须清空');
  assert.ok(/maxAge|30000/.test(s), 'takePendingClip 必须有过期时间');
});

t('KA7 面板送的图片先落盘成路径，再走 __pendingDrop 通道并立即通知消费', () => {
  const s = srcText('js/app.js') + '\n' + srcText('js/app-views.js');
  const at = s.indexOf('function routePendingClipImage');
  const seg = s.slice(at, at + 2200);
  /* 锁的是：又把 dataUrl 直接塞进 paths: []。
   * DropOpen.takePending 只返回 paths/exts，FilePicker 也只认路径，
   * 这样的「交接」会让图片内容静默丢失（图片压缩/OCR 打开后列表为空）。
   * 正确做法：先 CLIP.SAVE_IMAGE 落成 userData/clip-img 下的临时文件。 */
  /* 锁的是：图片交接又退回只放 dataUrl —— FilePicker 只认路径，内容会丢。 */
  assert.ok(/Ch\.CLIP\.SAVE_IMAGE/.test(seg),
    '图片内容应先用 clip:save-image 落盘，不能只放 dataUrl');
  /* 锁的是：落盘后的 path 没进队列 —— 工具页仍拿到空列表。 */
  assert.ok(/paths: \[r\.path\]/.test(seg),
    'SAVE_IMAGE 返回的 path 必须放进 __pendingDrop.paths');
  /* 锁的是：又写回「空 paths + dataUrl」的无效交接（历史缺陷 KA7 的原形态）。 */
  assert.ok(!/__pendingDrop = \{ paths: \[\], exts: \[\], dataUrl/.test(seg),
    '锁的是：又退回「空 paths + dataUrl」的无效交接');
  /* 锁的是：落盘后没有通知消费 —— 保活场景没有下一次 render，
   * 图片会躺到过期。第四轮起要求显式传 toolId（与复用路径同构）。 */
  assert.ok(/consumePendingDrop\(toolId\)/.test(seg),
    '放入 __pendingDrop 后应立即通知本页 picker 消费（并带上 toolId）');
});

t('KA8 全局监听的 bind 必须幂等（切语言重建外壳不重复挂）', () => {
  /* 锁的是：bind() 去掉幂等标记 —— 切语言整壳重建时 app.js 再次调用它，
   * document 级监听器翻倍：一次拖拽弹 N 个选择面板。
   * 本次审查（v0.8.3 收尾后第二轮）发现的缺陷。 */
  const drop = srcText('js/drop-open.js');
  /* 锁的是：幂等标记被删 —— 切语言重建外壳后 document 监听器翻倍。 */
  assert.ok(/__dropOpenBound/.test(drop), 'DropOpen.bind 缺少幂等标记 __dropOpenBound');
  /* 锁的是：两处 bind 的幂等策略不一致 —— 一处有标记一处没有，
   * 修好一处漏另一处正是要防的。 */
  const clip = srcText('js/clip-actions.js');
  assert.ok(/__clipActionsBound/.test(clip), 'ClipActions.bind 缺少幂等标记 __clipActionsBound');
});

t('KA9 全局拖拽的上限提示不能用硬编码 0（F4）', () => {
  const drop = srcText('js/drop-open.js');
  /* 锁的是：drop-open 把 expandNotice 的上限写成 (expanded, 0, 0) ——
   * 用户拖超大文件夹触顶时看到「已达到 0 个文件的上限」，
   * 而「去设置调大上限」的指引对着 0 无从下手。
   * 同一功能两条路径：工具页内 dropzone 传的是真实上限（正确），
   * 全局拖拽传 0（错误）。审查报告 F4 实测确认。 */
  /* 锁的是：又把上限硬编码成 0 —— 触顶提示显示「0 个文件的上限」。 */
  assert.ok(!/expandNotice\(\s*expanded\s*,\s*0\s*,\s*0\s*\)/.test(drop),
    'drop-open.js 仍把上限硬编码成 0 —— 触顶提示会显示「0 个文件的上限」');

  const ui = srcText('js/ui.js');
  /* 锁的是：expandNotice 又退回「只能用调用方给的上限」——
   * 那样两个调用点必须各自记得传值，漏传就出现 0。
   * 修复的关键是缺省自取，这条锁住那个设计。 */
  const i = ui.indexOf('function expandNotice');
  assert.ok(i >= 0, '找不到 expandNotice');
  const seg = ui.slice(i, i + 900);
  /* 锁的是：缺省自取的判据被删（0 不再被当作「未提供」）。 */
  assert.ok(/maxFiles\s*>\s*0\s*\)\s*\?\s*maxFiles\s*:\s*expandMaxFiles\(\)/.test(seg),
    'expandNotice 应对「非正数」的 maxFiles 回退到 expandMaxFiles()');
  assert.ok(/maxDepth\s*>\s*0\s*\)\s*\?\s*maxDepth\s*:\s*expandMaxDepth\(\)/.test(seg),
    'expandNotice 应对「非正数」的 maxDepth 回退到 expandMaxDepth()');
});

t('KA10 takePending / takePendingClip 必须按 toolId 过滤（F6）', () => {
  const drop = srcText('js/drop-open.js');
  const clip = srcText('js/clip-actions.js');

  /* 锁的是：取用侧不比对 toolId —— 注释承诺「只有发起方是它时才返回」，
   * 实现却从未读过这个参数。后果：拖文件给 A，A 还没消费、用户先切到 B，
   * B 的 filePicker 把本该属于 A 的文件取走了（审查报告 F6）。
   * 这一条只能用源码断言：真机验证需要控制「A 未消费时切到 B」的时序，
   * 而 picker 的消费挂在 setTimeout(0) 上，靠 E2E 打这个时间窗不稳定；
   * 已在审查轮用一次真机探针（11 项）确认过行为，这里锁结构防回归。 */
  const di = drop.indexOf('function takePending');
  assert.ok(di >= 0, '找不到 takePending');
  const dseg = drop.slice(di, di + 1400);
  /* 锁的是：拖拽取用侧不比对 toolId —— 文件会被别的工具偷走。 */
  assert.ok(/p\.toolId\s*!==\s*toolId/.test(dseg),
    'takePending 必须比对 p.toolId 与入参 toolId');

  const ci = clip.indexOf('function takePendingClip');
  assert.ok(ci >= 0, '找不到 takePendingClip');
  const cseg = clip.slice(ci, ci + 1200);
  /* 锁的是：剪贴板取用侧不比对 toolId —— 内容会被别的工具偷走。 */
  assert.ok(/p\.toolId\s*!==\s*toolId/.test(cseg),
    'takePendingClip 必须比对 p.toolId 与入参 toolId');

  /* 锁的是：入队时不写 toolId —— 那样取用侧的比对永远拿不到期望值，
   * 过滤形同虚设（所有入队都是"无 toolId"→ 放行给任何工具）。 */
  assert.ok(/window\.__pendingDrop\s*=\s*\{[\s\S]{0,200}?toolId,/.test(drop),
    'openWithTool 入队时必须写入 toolId');
  /* 锁的是：面板入队时不写 toolId —— 过滤永远拿不到期望值。 */
  assert.ok(/window\.__pendingClip\s*=\s*\{[\s\S]{0,220}?toolId:\s*act\.tool/.test(clip),
    '剪贴板面板入队时必须写入 toolId');

  /* 锁的是：不匹配时把队列清空 —— 用户切到 B 之后切回 A 就拿不到了，
   * 等于用"丢数据"换取"不串页"。正确做法是只返回 null、保留队列。 */
  assert.ok(/p\.toolId && toolId && p\.toolId !== toolId\)\s*return null;/.test(cseg),
    'takePendingClip 不匹配时应只返回 null、不清空队列');
});

t('KA11 保活复用必须显式传 v.toolId（第四轮审查：拿错 id 会静默丢文件）', () => {
  const app = srcText('js/app.js') + '\n' + srcText('js/app-views.js');
  const ui = srcText('js/ui.js');
  const at = app.indexOf('function finishKeepAliveView');
  assert.ok(at >= 0, '找不到保活复用分支');
  const seg = app.slice(at, at + 2800);
  /* 锁的是：复用分支调用时把 v.toolId 传进去。不传的话消费侧退回
   * window.__renderingTool —— 而复用路径不 render，那个值停在上一个
   * 渲染过的工具上，takePending 判"不是我"→ 返回 null、队列不清空，
   * 文件躺 30 秒后静默蒸发（剪贴板那条一直是显式传的，只有拖拽漏了）。
   * 锁的是：调用点必须显式传 v.toolId。 */
  assert.ok(/PasteDrop\.consumePending\(rec\.el, v\.toolId\)/.test(seg),
    '保活复用路径必须 PasteDrop.consumePending(rec.el, v.toolId)，不能退回全局 __renderingTool');

  /* 锁的是：消费侧支持显式 id（否则上面的传参没有意义）。 */
  const di = ui.indexOf('function consumePendingDrop');
  assert.ok(di >= 0, '找不到 consumePendingDrop');
  const useg = ui.slice(di, di + 1800);
  /* 锁的是：函数签名要接受显式 toolId —— 否则调用点传了也没处收。 */
  assert.ok(/function consumePendingDrop\(explicitToolId\)/.test(useg),
    'consumePendingDrop 必须接受显式的 toolId 参数');
  /* 锁的是：显式 id 必须优先于全局标记，否则复用路径还是在拿错 id。 */
  assert.ok(/explicitToolId \|\| window\.__renderingTool/.test(useg),
    '显式 id 必须优先；没有传时才退回 __renderingTool（首次打开的场景）');

  /* 锁的是：剪贴板面板送图片的分支也要传 toolId —— 两条路径形态不同构时，
   * 谁给 dataUrl 队列补上 toolId 谁就会静默失效。 */
  assert.ok(/consumePendingDrop\(toolId\)/.test(app),
    '剪贴板 → 图片 picker 的交接也要传 toolId');
});

done();
