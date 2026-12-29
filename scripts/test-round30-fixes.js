'use strict';
/* 第 30 轮回归：多媒体工具在多个 await 的预检阶段切页后，仍会启动 ffmpeg。
 *
 * 这些 run() 都先 await FFMPEG.STATUS，再 await 选目录/UNIQUE_PATH；
 * 只领了序号、只在任务返回后判，等于“离开页面”只能丢掉结果，
 * 挡不住任务在离开后才真正开始。这里锁住每个会改变系统状态的 await 后复查。
 */
const assert = require('assert');
const { t, srcText } = require('./lib/harness');

function bodyOf(file, startNeedle, endNeedle) {
  const src = srcText(file);
  const start = src.indexOf(startNeedle);
  const end = src.indexOf(endNeedle, start);
  return src.slice(start, end === -1 ? src.length : end);
}

t('R30-01 音频剪辑在预检与取唯一路径后各判一次序号', () => {
  const seg = bodyOf('js/tools/media/audio-cut.js', 'async function run()', 'page.appendChild');
  /* 锁的是：STATUS 与 UNIQUE_PATH 两段 await 期间切页，旧实现仍会开剪。 */
  assert.ok(/await invoke\(Channels\.CHANNELS\.FFMPEG\.STATUS\)[\s\S]{0,120}if \(runToken !== cutRunSeq\)[\s\S]{0,80}return;/
    .test(seg), 'STATUS 后没有判本轮序号');
  assert.ok(/await invoke\(Channels\.CHANNELS\.FS\.UNIQUE_PATH[\s\S]{0,140}if \(runToken !== cutRunSeq\)\s*return;/
    .test(seg), 'UNIQUE_PATH 后没有判本轮序号');
});

t('R30-02 视频截帧在预检和选目录后各判一次序号', () => {
  const vf = srcText('js/tools/media/video-frames.js');
  const runSeg = bodyOf('js/tools/media/video-frames.js', 'async function run()', 'page.appendChild');
  /* 锁的是：用户在选目录框里停留后切页，旧实现回来仍拿这个目录启动截帧。 */
  assert.ok(/FFMPEG\.STATUS[\s\S]{0,120}if \(runToken !== frameRunSeq\)[\s\S]{0,80}return;/
    .test(runSeg), 'STATUS 后没有判本轮序号');
  assert.ok(/await pickFrameDir\(runToken\);[\s\S]{0,140}if \(runToken !== frameRunSeq\)\s*return;/
    .test(runSeg) && /DIALOG\.OPEN[\s\S]{0,420}if \(runToken !== frameRunSeq\)/
    .test(vf), '选目录后没有判本轮序号');
});

t('R30-03 视频裁剪在取唯一路径后判一次序号', () => {
  const src = srcText('js/tools/media/video-trim.js');
  /* 锁的是：STATUS 后已判、但 UNIQUE_PATH 期间切页仍会启动 ffmpeg；
   * 这是“两个 await 只挡了第一个”的典型半修。 */
  assert.ok(/FS\.UNIQUE_PATH[\s\S]{0,160}if \(runToken !== trimRunSeq\)\s*return;/
    .test(src), 'UNIQUE_PATH 后没有判本轮序号');
});

t('R30-04 FFmpeg 安装页切回后恢复 disposed 且旧下载不写回', () => {
  const src = srcText('js/tools/media/ffmpeg-setup.js');
  /* 锁的是：cleanup 把 disposed 置 true，页面保活复用时没有 onEnter 复位，
   * refresh() 与下载按钮都会永久静默失效。 */
  assert.ok(/App\.onEnter\(\(\) => \{[\s\S]{0,320}disposed = false;[\s\S]{0,220}refresh\(\);/
    .test(src), 'FFmpeg 安装页没有在 onEnter 复位并重新检测');
  /* 锁的是：只复位 disposed 会让旧 FFMPEG.DOWNLOAD 的 finally 写回新页面。 */
  assert.ok(/const myRun = \+\+installRunSeq;/.test(src), '下载没有领本轮序号');
  assert.ok(/if \(myRun === installRunSeq\) \{[\s\S]{0,360}dlBtn\.disabled = false;/.test(src),
    '旧轮 finally 会无条件恢复下载按钮');
});

t('R30-05 图片压缩在 UNIQUE_PATH 后停止不再写盘', () => {
  const src = srcText('js/tools/media/img-compress.js');
  /* 锁的是：编码后已判一次，但 UNIQUE_PATH 期间切页仍会多写一张。 */
  assert.ok(/UNIQUE_PATH[\s\S]{0,120}if \(cancelFlag \|\| runToken !== imgRunSeq\)\s*break;/
    .test(src), 'UNIQUE_PATH 后没有复查停止/序号');
});

t('R30-06 批量图片处理在 UNIQUE_PATH 后停止不再写盘', () => {
  const src = srcText('js/tools/media/img-batch.js');
  /* 锁的是：循环开头/编码后各判一次，UNIQUE_PATH 这段空窗仍会多写一张。 */
  assert.ok(/UNIQUE_PATH[\s\S]{0,160}if \(cancelFlag \|\| batchToken !== batchRunSeq\)\s+return \{ stopped: true \};/
    .test(src), 'UNIQUE_PATH 后没有复查停止/序号');
  /* 锁的是：写盘完成后到记账前仍要复查停止/轮次，切页后不能多记一张成功。 */
  assert.ok(/FS\.WRITE_FILE_B64[\s\S]{0,260}if \(cancelFlag \|\| batchToken !== batchRunSeq\)\s+return \{ stopped: true \};/
    .test(src), '写盘后没有复查停止/序号');
});

t('R30-07 图片水印在 UNIQUE_PATH 后停止不再写盘', () => {
  const src = srcText('js/tools/media/img-watermark.js');
  /* 锁的是：同 img-batch，唯一名生成期间切页仍会多写一张水印图。 */
  assert.ok(/UNIQUE_PATH[\s\S]{0,160}if \(cancelFlag \|\| token !== wmRunSeq\)\s+return '';/
    .test(src), 'UNIQUE_PATH 后没有复查停止/序号');
  assert.ok(/FS\.WRITE_FILE_B64[\s\S]{0,260}if \(cancelFlag \|\| token !== wmRunSeq\)\s+return '';/.test(src), '水印写盘后没有复查轮次');
});

t('R30-08 二维码页离页后作废在飞的读图', () => {
  const src = srcText('js/tools/qr.js');
  /* 锁的是：cleanup 原来只 revoke objectURL，没有递增 loadSeq，剪贴板读图在切页后返回仍会写进复用页面；revoke 后预览区的 blob <img> 还会变成裂图。 */
  assert.ok(/App\.onCleanup\(\(\) => \{[\s\S]{0,400}?loadSeq\+\+;[\s\S]{0,400}?if \(lastObjUrl\)[\s\S]{0,100}?preview\.innerHTML = '';[\s\S]{0,100}?dropLastUrl\(\);/.test(src), '离页没有作废在飞的读图或清了裂图');
});

t('R30-09 批量 OCR 运行中不再读可变的目录', () => {
  const src = srcText('js/tools/media/batch-ocr.js');
  /* 锁的是：识别期间仍可点「选择文件夹」，旧循环继续读可变 dir，
   * 会拿旧目录的文件名去新目录取图。 */
  assert.ok(/const runDir = dir;/.test(src), 'run 没有锁定开始目录');
  assert.ok(/FS\.LIST, runDir/.test(src), 'LIST 仍读可变 dir');
  /* 锁的是：逐张拼路径若仍用 dir，换目录后旧文件名会去新目录取图。 */
  assert.ok(/runDir\.replace/.test(src), '逐张拼路径仍读可变 dir');
});

t('R30-10 相似图去重运行中不再读可变的目录', () => {
  const src = srcText('js/tools/media/img-dedup.js');
  /* 锁的是：同批量 OCR，扫描期间换目录会让旧文件名去新目录取图。 */
  assert.ok(/const runDir = dir;/.test(src), 'run 没有锁定开始目录');
  assert.ok(/FS\.LIST, runDir/.test(src), 'LIST 仍读可变 dir');
  /* 锁的是：逐张拼路径若仍用 dir，换目录后旧文件名会去新目录取图。 */
  assert.ok(/runDir\.replace/.test(src), '逐张拼路径仍读可变 dir');
});

t('R30-11 提示与错误文本在窄窗允许任意断行', () => {
  const css = srcText('css/app.css');
  /* 锁的是：长路径/错误串写在 .field-hint / .field-err 里没有断行，
   * 560px 工具窗会被单行撑出横向滚动。 */
  assert.ok(/\.field-hint \{[\s\S]{0,80}overflow-wrap: anywhere;/.test(css), 'field-hint 不会断行');
  assert.ok(/\.field-err \{[\s\S]{0,80}overflow-wrap: anywhere;/.test(css), 'field-err 不会断行');
});

t('R30-13 截图 OCR 换图或离页后作废旧识别', () => {
  const src = srcText('js/tools/media/screenshot-ocr.js');
  /* 锁的是：OCR 的 worker 返回只受 ocrBusy 保护；换图/切页后旧 worker 仍把上一张文字写进结果框，且旧 finally 可能清掉新一轮的 busy。 */
  assert.ok(/function cancelOcr\(\) \{\s*[\s\S]{0,80}ocrRunSeq\+\+;/.test(src) && /(?:App\.onCleanup\(|const lcLeave = \(\) => \{)[\s\S]{0,300}?cancelOcr\(\);[\s\S]{0,300}?clearImageState\(\);/.test(src) && /async function fromBlob[\s\S]{0,500}?cancelOcr\(\);/.test(src) && /if \(myOcr !== ocrRunSeq\)\s+return;/.test(src), '截图 OCR 没有按换图/离页作废旧识别');
  /* 锁的是：选图/剪贴板回调晚于 cleanup 返回时，仍把旧 blob 写进复用页面的预览。 */
  assert.ok(/let pageGone = false;/.test(src) && /pageGone = true;/.test(src) && /if \(pageGone\)\s+return;/.test(src), '没有页面级迟到回调闸门');
});
t('R30-12 音视频信息与 EXIF 离页后作废旧探测', () => {
  const av = srcText('js/tools/media/av-info.js');
  const exif = srcText('js/tools/media/exif-view.js');
  /* 锁的是：两页都有 probeSeq/analyzeSeq 防连选，却没有离页递增；
   * 切页后旧 PROBE/EXIF 结果会写进已经复用的页面。
   * v0.10.1 起离页改走 registerPageLifecycle 的 onLeave（旧的裸 App.onCleanup
   * 只在模块缺失时保留），所以两种形态都算过——锁的是「离页递增序号」这件事。 */
  const avOff = /onLeave\(\) \{\s*probeSeq\+\+;/.test(av) || /onCleanup\(\(\) => \{ probeSeq\+\+; \}\)/.test(av);
  const exifOff = /onLeave\(\) \{\s*analyzeSeq\+\+;/.test(exif) || /onCleanup\(\(\) => \{ analyzeSeq\+\+; \}\)/.test(exif);
  assert.ok(avOff, 'av-info 离页没有作废探测');
  assert.ok(exifOff, 'exif-view 离页没有作废分析');
});

t('R30-14 图片拼接离页后解除占用并作废旧解码', () => {
  const src = srcText('js/tools/media/img-stitch.js');
  /* 锁的是：拼接的 stitching 没有 onCleanup 复位，解码/画图期间切页后回来按钮永久点不动；旧 Promise.all 还会把画布塞回复用页面。 */
  assert.ok(/onCleanup\([\s\S]{0,400}?stitching = false;[\s\S]{0,500}?canvasBox\.innerHTML = '';/.test(src) && /if \(runToken !== stitchSeq\)\s*return;/.test(src) && /if \(runToken === stitchSeq\) \{\s*stitching = false;/.test(src), '图片拼接没有按离页/轮次复位');
});

t('R30-15 FFmpeg 下载在点击时就定下可 kill 的 job id', () => {
  const view = srcText('js/tools/media/ffmpeg-setup.js');
  const main = (srcText('ipc/media-ffmpeg.js') + '\n' + srcText('ipc/media-encode-tools.js') + '\n' + srcText('ipc/media-rec.js'));
  /* 锁的是：dlJobId 原来只在首个 job:stream 事件里赋值；点击后立刻切页时
   * cleanup 还没有 id 可杀，下载会继续在后台装完。 */
  assert.ok(/const reqId = String\(Date\.now\(\)\)[\s\S]{0,220}?dlJobId = 'dl' \+ reqId;/.test(view), '点击时没有预先生成 dl job id');
  assert.ok(/FFMPEG\.DOWNLOAD, srcSel\.value, reqId/.test(view), 'requestId 没有传给主进程');
  /* 锁的是：主进程仍按自己的序列发 id，渲染层预置的 id 对不上，cleanup 会杀空。 */
  assert.ok(/handle\(CH\.FFMPEG\.DOWNLOAD, async \(e, sourceId, requestId\)/.test(main), '主进程没有接收 requestId');
  /* 锁的是：主进程忽略 requestId，下载任务 id 与渲染层不一致。 */
  assert.ok(/'dl' \+ reqId/.test(main), '主进程没有沿用渲染层给的 id');
  /* 锁的是：安装目录同步创建后立刻登记任务，登记与真正开始下载之间没有 await 空窗。 */
  assert.ok(/const bin = assertOutDir\(binDir\(\)[\s\S]{0,100}?fs\.mkdirSync\(bin[\s\S]{0,160}?jobs\.set\(id, \{ cancel[\s\S]{0,100}?try \{/.test(main), 'jobs 登记仍隔着 await 或未先校验目录');
});

t('R30-16 二维码换图/清空/加载失败都清掉旧结果', () => {
  const src = srcText('js/tools/qr.js');
  /* 锁的是：预览已换/已清，textarea 里还留着上一张的二维码内容。 */
  assert.ok(/const my = \+\+loadSeq;\s*preview\.innerHTML = '';\s*result\.value = '';/.test(src), '换图没有清结果');
  assert.ok(/if \(lastObjUrl\) \{\s*preview\.innerHTML = '';\s*result\.value = '';\s*\}/.test(src), '离页释放 blob 时没有清结果');
  assert.ok(/if \(!items\.length\) \{\s*preview\.innerHTML = '';\s*result\.value = '';\s*dropLastUrl\(\);\s*return;\s*\}/.test(src), '清空选择器没有清结果');
  /* 锁的是：加载失败只清预览，textarea 里仍留着上一张的识别结果。 */
  assert.ok(/img\.addEventListener\('error'[\s\S]{0,120}?result\.value = '';/.test(src), '图片加载失败没有清结果');
});

t('R30-17 图片拼接进行中锁按钮/选择器并给进度文案', () => {
  const src = srcText('js/tools/media/img-stitch.js');
  /* 锁的是：连点拼接被静默吞掉、选择器还能改顺序、画布区一片空白。 */
  assert.ok(/if \(vBtn\)\s*vBtn\.disabled = true;[\s\S]{0,80}?if \(hBtn\)\s*hBtn\.disabled = true;[\s\S]{0,140}?picker\.setLocked\(true\);/.test(src), '拼接期间没有锁按钮/选择器');
  /* 解码期间只留一句静态“正在解码”，用户不知道还要等几张。
   * 【判据兼容 i18n 迁移（第十六轮）】文案已改成
   * `${T('正在解码图片 ')}0/${total}…`，前缀与数字之间多了一层 T(...)，
   * 所以不能在「正在解码图片」与「0/」之间要求紧邻，改用短距离通配。
   * 锁的是：起点 0/total 与推进 decoded/total 都必须在，语义不变。 */
  assert.ok(/canvasBox\.innerHTML = .{0,90}?0\/\$\{total\}…/.test(src) && /\$\{decoded\}\/\$\{total\}…/.test(src), '拼接期间没有逐张解码进度');
  /* 锁的是：进入同步绘制后画布区仍是空提示，看不出正在干活。
   * 同样放宽「正在绘制」与 `${cw}` 之间的距离（中间是 T(...)）。 */
  assert.ok(/canvasBox\.innerHTML = .{0,90}?正在绘制.{0,40}?\$\{cw\}×\$\{ch\}…/.test(src), '绘制阶段没有进行中文案');
  /* 锁的是：旧轮解码失败会在新页面弹"有图片无法解码"。
   * 【判据要兼容 i18n 迁移】文案现已包成 toast(T('有图片无法解码：') + …)，
   * 所以在 toast 与文案之间允许出现 T( 和引号差异。 */
  assert.ok(/catch \(e\) \{[\s\S]{0,200}?if \(runToken !== stitchSeq\)\s*return;[\s\S]{0,200}?toast\((?:T\()?'有图片无法解码/.test(src), '旧轮解码失败仍会弹错');
});

t('R30-18 批量图片处理离页后不再追加旧结果/旧状态', () => {
  const src = srcText('js/tools/media/img-batch.js');
  /* 锁的是：切页发生在 WRITE/STAT 期间时，旧轮仍把结果行追加进复用页面；
   * 收尾又写“完成/已停止”，盖掉新一轮。 */
  assert.ok(/await processBatchImage\([\s\S]{0,220}?if \(cancelFlag \|\| batchToken !== batchRunSeq\)\s+break;[\s\S]{0,260}?await appendBatchResult/.test(src), '写盘后没有复查轮次就追加结果');
  /* 锁的是：旧轮收尾的“完成/已停止”会盖掉复用页面的新一轮状态。 */
  assert.ok(/if \(result\.stale\)\s+return;[\s\S]{0,80}?announceBatchDone/.test(src) &&
    /function announceBatchDone[\s\S]{0,220}?if \(cancelFlag\)/.test(src), '旧轮收尾仍会改写状态');
  /* 锁的是：离页时状态行还停在“处理中”，回来与可操作按钮矛盾。 */
  assert.ok(/if \(running\)\s+S\.set\(status, 'left', '[^']+'\);/.test(src), '离页没有说明任务已停止');
  /* 锁的是：回来仍显示“已离开页面”，按钮却已经可用。 */
  assert.ok(/App\.onEnter[\s\S]{0,180}?S\.get\(status\) === 'left'\)\s+S\.clear\(status\)/.test(src), '回来没有清离页临时文案');
});

t('R30-19 相似图片扫描离页后旧轮不再写结果', () => {
  const src = srcText('js/tools/media/img-dedup.js');
  /* 锁的是：LIST/解码返回后旧轮继续比对并把“未发现/发现 N 组”写进复用页面；
   * 旧 finally 还会清掉新一轮的 running。 */
  assert.ok(/let runSeq = 0;/.test(src) && /const myRun = \+\+runSeq;/.test(src), '没有轮次序号');
  /* 锁的是：LIST 返回时页面已经切走，旧目录的图片仍进入后续流程。 */
  assert.ok(/FS\.LIST, runDir\)[\s\S]{0,120}?if \(myRun !== runSeq\)\s*return;/.test(src), 'LIST 返回后没有判轮次');
  /* 锁的是：切页后旧的逐张解码循环仍继续读完整个目录。 */
  assert.ok(/for \(let i = 0; i < imgs\.length; i\+\+\) \{[\s\S]{0,100}?if \(cancelFlag \|\| myRun !== runSeq\)\s*break;/.test(src), '逐张解码没有判轮次');
  /* 锁的是：旧轮开始比对时把“比对中…”写进复用页面。 */
  assert.ok(/if \(myRun !== runSeq\)\s*return;[\s\S]{0,200}?S\.set\(status, 'running', '[^']+'/.test(src), '比对前没有判轮次');
  /* 锁的是：离页后状态行仍停在“计算指纹/比对中”，与已复位的按钮矛盾。 */
  assert.ok(/runSeq\+\+;[\s\S]{0,240}?if \(running\)\s*S\.set\(status, 'left', (?:T\()?'[^']+'/.test(src), '离页没有说明扫描已停止');
  /* 锁的是：回来仍显示“已离开页面”，用户不知道该不该重新扫描。 */
  assert.ok(/App\.onEnter[\s\S]{0,180}?上一次扫描已停止/.test(src), '回来没有转成可重试状态');
});

t('R30-20 水印/混淆写盘后也按轮次收口', () => {
  const wm = srcText('js/tools/media/img-watermark.js');
  const sc = srcText('js/tools/media/img-scramble.js');
  /* 锁的是：水印写盘返回后直接追加预览/计数，切页时旧图会出现在复用页面；
   * 收尾还会把“完成/已停止”弹到别的任务上。 */
  assert.ok(/WRITE_FILE_B64[\s\S]{0,260}?if \(cancelFlag \|\| token !== wmRunSeq\)\s+return '';/.test(wm), '水印写盘后没有复查轮次');
  assert.ok(/if \(!dataUrl\)\s+break;[\s\S]{0,80}?ok\+\+/.test(wm), '水印拿到空结果后仍计为成功');
  /* 锁的是：水印旧轮收尾仍把“完成/已停止”toast 到复用页面。 */
  assert.ok(/async function runWatermark\([\s\S]{0,900}?if \(wmToken !== wmRunSeq\)\s+return;[\s\S]{0,300}?announceWatermarkDone/.test(wm) &&
    /function announceWatermarkDone[\s\S]{0,500}?if \(cancelFlag\)/.test(wm), '水印旧轮收尾仍会 toast');
  /* 锁的是：混淆 processOne 返回后直接写预览；旧 finally 会关掉新一轮的停止按钮。 */
  assert.ok(/processOne\([\s\S]{0,300}?if \(runToken !== scrambleRunSeq\)\s+return \{ stale: true, ok, errs \};[\s\S]{0,80}?ok\+\+/.test(sc), '混淆处理返回后没有复查轮次');
  /* 锁的是：离页后旧轮还卡在 loadImg 时，复用页面按钮/选择器仍是锁死的。 */
  assert.ok(/onCleanup\([\s\S]{0,450}?stopBtn\.disabled = true;[\s\S]{0,160}?picker\.setLocked\(false\);/.test(sc), '离页没有立即复位按钮/选择器');
  /* 锁的是：旧轮 finally 把新一轮的停止按钮重新禁用、进度条隐藏。 */
  assert.ok(/finally \{[\s\S]{0,400}?if \(runToken === scrambleRunSeq\) \{/.test(sc), '旧 finally 仍会动新一轮的界面');
});

t('R30-21 目标体积处理离页后状态行也停下', () => {
  const src = srcText('js/tools/target-size.js');
  /* 锁的是：离页时状态行仍显示“处理中”，与已解锁的按钮矛盾。 */
  assert.ok(/if \(running\)\s+S\.set\(status, 'left', '[^']+'\);/.test(src), '离页没有改状态行');
  /* 锁的是：回来仍显示“已离开页面”，用户不知道可以重新开始。 */
  assert.ok(/App\.onEnter[\s\S]{0,200}?上一次处理已停止，可重新开始/.test(src), '回来没有转成可重试状态');
});

t('R30-22 批量 OCR 离页后旧批结果不再追加', () => {
  const src = srcText('js/tools/media/batch-ocr.js');
  /* 锁的是：单张 OCR 可能跑几十秒，返回时页面已切走，旧批仍把文本追加到复用页面的结果框。 */
  assert.ok(/const myRun = \+\+ocrSeq;/.test(src) && /FS\.LIST, runDir\)[\s\S]{0,100}?if \(myRun !== ocrSeq\)\s+return;/.test(src), 'LIST 返回后没有判批次');
  /* 锁的是：切页后循环仍继续读下一张，进度条还画在老页面。 */
  assert.ok(/for \(const it of imgs\) \{[\s\S]{0,100}?if \(cancelFlag \|\| myRun !== ocrSeq\)\s+break;/.test(src), '逐张识别没有判批次');
  /* 锁的是：OCR 返回后直接 out.value +=，旧文本会写进复用页面。 */
  assert.ok(/withTimeout\([\s\S]{0,700}?if \(myRun !== ocrSeq\)\s+return(?: 'stale')?;[\s\S]{0,120}?out\.value \+=/.test(src), 'OCR 返回后没有复查批次');
  /* 锁的是：旧批 finally 清掉新批的 running/停止按钮。 */
  assert.ok(/if \(myRun === ocrSeq\) \{\s*running = false;\s*prog\.hide\(\);\s*ocrStopBtn\.disabled = true;(?:\s*ocrRunBtn\.disabled = false;)?\s*\}/.test(src), '旧批 finally 仍会复位新批');
  /* 锁的是：停止/离页必须真正终止 tesseract worker（不能像旧实现那样只靠时间窗挡并发）。 */
  assert.ok(/function cancelWork\(\) \{[\s\S]{0,500}?terminateWorker\(w\);/.test(src), '停止/离页没有真正 terminate worker');
  assert.ok(/onLeave\(\) \{\s*cancelWork\(\);\s*ocrSeq\+\+;/.test(src), '离页没有调用 cancelWork 作废旧批');
  assert.ok(/if \(cancelFlag \|\| \(e && e\.code === 'OCR_CANCELLED'\)\)\s+(?:break;|return 'break';)/.test(src), '单张等待没有响应取消信号');
  /* 锁的是：离页状态行还停在“识别中 x/N”，回来按钮已可用。 */
  assert.ok(/if \(running\) \{\s*S\.set\(status, 'left', '[^']+'\);/.test(src), '离页没有改状态行');
});

t('R30-23 PDF 三个处理页离页后按钮与状态一起复位', () => {
  const src = srcText('js/tools/pdf-plus.js');
  /* 锁的是：旧轮 finally 无条件解锁，会把新一轮正在跑的按钮提前放开。 */
  assert.strictEqual((src.match(/if \(runToken === (?:wm|txt|slim)RunSeq\)\s*runBtn\.disabled = false;/g) || []).length, 3, '旧 finally 仍无条件解锁');
  /* 锁的是：清理只递增序号、把按钮留在禁用态，复用回来页面像卡死。 */
  /* 锁的是：迁移到 page-lifecycle 后同一清理出现两次（onLeave+回退分支），
   * 故用 >=3。语义是「三个页面都复位了按钮」，不是「恰好 3 次」。 */
  assert.ok((src.match(/try \{\s*runBtn\.disabled = false;/g) || []).length >= 3, '离页没有复位按钮');
  /* 锁的是：回来仍写“已离开页面”，用户不知道可以重试。 */
  assert.strictEqual((src.match(/上一次(?:处理|提取)已停止，可重新开始/g) || []).length, 3, '回来没有转成可重试状态');
});

t('R30-24 PDF 转图片离页后不再假装还在渲染', () => {
  const src = srcText('js/tools/office.js');
  /* 锁的是：离页后状态行仍停在“渲染中…”，复用回来像卡死。 */
  assert.ok(/if \(rendering\)\s*S\.set\(status, 'left', '[^']+'\);/.test(src), '离页没有改渲染状态');
  /* 锁的是：渲染中再点只 return，不给任何提示。 */
  assert.ok(/if \(rendering\) \{[\s\S]{0,120}?上一次渲染仍在进行，请稍候/.test(src), '重入时没有提示');
  /* 锁的是：回来没有告诉用户上一批仍在后台，也不知道何时能再点。 */
  assert.ok(/if \(rendering\) \{\s*S\.set\(status, 'running', '[^']+'\);\s*return;\s*\}/.test(src), '回来没有说明上一批仍在跑');
});

t('R30-25 PDF 页面处理离页后状态行不再停在“生成中”', () => {
  const src = srcText('js/tools/pdf-pages.js');
  /* 锁的是：保存框/构建期间离开，旧轮因序号过期直接 return，状态行永远停住。 */
  assert.ok(/if \(S\.isRunning\(status\)\)\s+S\.set\(status, 'left', '[^']+'\);/.test(src), '离页没有收掉生成中文案');
  /* 锁的是：回来仍写“已离开页面”，没有可重试提示。 */
  assert.ok(/上一次处理已停止，可重新开始/.test(src), '回来没有转成可重试状态');
});

t('R30-26 跨窗口同毫秒下载时 job id 不会撞（撞了先到的任务杀不掉）', () => {
  const view = srcText('js/tools/media/ffmpeg-setup.js');
  const main = (srcText('ipc/media-ffmpeg.js') + '\n' + srcText('ipc/media-encode-tools.js') + '\n' + srcText('ipc/media-rec.js'));
  /* 锁的是：渲染层 id 的随机后缀范围太窄。两个窗口同一毫秒点击时
   * Date.now 相同、dlReqSeq 各自从 01 开始也相同，只剩随机数能区分；
   * 只有 100 种取值时撞的概率 1/100，而主进程 jobs.set 是覆盖语义。 */
  const m = /Math\.random\(\)\s*\*\s*(\d+)/.exec(view);
  assert.ok(m, '找不到随机后缀的生成');
  const range = Number(m[1]);
  assert.ok(range >= 10000, '随机后缀只有 ' + range + ' 种取值，跨窗口撞 id 概率过高');
  /* 锁的是：主进程没有对 id 查重 —— 同 id 的第二个任务会顶掉第一个的
   * cancel 回调，第一个就再也杀不掉，两个下载并行写同一个安装目录。 */
  assert.ok(/jobs\.has\(id\)/.test(main), '主进程没有对 job id 查重');
  assert.ok(/'dl' \+ reqId/.test(main), '兜底 id 丢了 dl 前缀');
});

require('./lib/harness').done();
