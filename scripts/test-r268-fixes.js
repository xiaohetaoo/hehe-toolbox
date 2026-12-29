'use strict';
/* R268 夜间审查的修复回归：
 *   1. 目录搬家预检加轮次序号与在飞标记：校验期间改路径或离页，旧预检结论作废，不再给新路径亮绿卡；浏览按钮回调与确认框返回也按页面存活守卫。
 *   2. 链接体检的僵尸清理按钮加防重入，连点不会并发两批 LINK_REMOVE。
 *   3. 本地笔记导出 PDF 防重入并离页守卫、删除失败提示离页守卫；文本朗读导出 WAV 防重入并离页守卫。
 *   4. Markdown 预览页导出/打开、二维码生成保存、定时备份选目录、目标体积选输出目录、磁盘健康扫描的迟到回调加存活守卫与快照。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const TOOLS = readTree('js/tools');

t('R268-01 目录搬家预检按轮次与在飞状态作废旧结论', () => {
  /* 锁的是：预检有独立轮次序号与在飞标记，invalidate 先递增序号再判断是否需要重画。 */
  assert.ok(/let checkSeq = 0, checkBusy = false;/.test(TOOLS) &&
    /const wasBusy = checkBusy;\s+checkSeq\+\+;\s+checkBusy = false;\s+if \(!state\.precheck && !state\.moved && !wasBusy\)\s+return;/.test(TOOLS),
    '目录搬家作废预检时未处理在飞校验');
  /* 锁的是：doCheckOnce 在发 PRECHECK 前领取序号并置在飞标记。 */
  assert.ok(/const my = \+\+checkSeq;\s+checkBusy = true;\s+precheckBox\.innerHTML = '<div class="card"><div class="field-hint">' \+ '校验中…' \+ '<\/div><\/div>';/.test(TOOLS),
    '目录搬家预检未领取序号或在飞标记');
  /* 锁的是：PRECHECK 返回与失败后都按序号/离页守卫，过期结论不再写界面或放开按钮。 */
  assert.ok(/await invoke\(Channels\.CHANNELS\.DIR_MOVE\.PRECHECK, \{ src: state\.src, dst: state\.dst \}\);\s+if \(my !== checkSeq \|\| page\.isConnected === false\)\s+return;\s+state\.precheck = r;/.test(TOOLS),
    '目录搬家预检返回后缺少序号/离页守卫');
  assert.ok(/catch \(e\) \{\s+if \(my !== checkSeq \|\| page\.isConnected === false\)\s+return;\s+precheckBox\.innerHTML = '';/.test(TOOLS),
    '目录搬家预检失败分支缺少序号/离页守卫');
  /* 锁的是：预检收尾只清本轮在飞标记，已经过期的旧预检不会清掉新一轮的标记。 */
  assert.ok(/finally \{\s+if \(my === checkSeq\)\s+checkBusy = false;\s+\}/.test(TOOLS),
    '目录搬家预检收尾未按序号清在飞标记');
  /* 锁的是：浏览目录返回后页面仍在才改输入框/作废预检，失败提示同样守卫。 */
  assert.ok((TOOLS.match(/if \(r && r\[0\] && page\.isConnected !== false\)/g) || []).length >= 2 &&
    /if \(!ok \|\| page\.isConnected === false\)\s+return;\s+const myRun = \+\+runSeq;/.test(TOOLS),
    '目录搬家浏览/确认返回缺少离页守卫');
});

t('R268-02 链接体检的僵尸清理按钮防重入', () => {
  /* 锁的是：清理按钮走 ui.guard，确认后到 LINK_REMOVE 期间连点不会并发第二批删除。 */
  assert.ok(/btn\('清理 ' \+ deads\.length \+ ' 个僵尸链接', 'btn-sm btn-danger-plain', guard\(async \(\) => \{/.test(TOOLS),
    '链接体检清理按钮缺少防重入');
});

t('R268-03 笔记导出与朗读导出 WAV 防重入并离页守卫', () => {
  /* 锁的是：笔记导出 PDF 有忙标志，开始后连点直接返回，收尾在 finally 复位。 */
  assert.ok(/let pdfBusy = false;\s+async function exportPdf\(\) \{\s+if \(pdfBusy\)\s+return;\s+if \(!ta\.value\.trim\(\)\)\s+return toast\((?:T\()?'当前没有笔记内容'\)?, 'warn'\);\s+pdfBusy = true;/.test(TOOLS),
    '笔记导出 PDF 未防重入');
  assert.ok(/if \(page\.isConnected !== false && r\)\s+toast\((?:T\()?'已导出：'\)? \+ r\.out, 'success'\);\s+\}\s+catch \(e\) \{\s+if \(page\.isConnected !== false\)\s+toast\(window\.api\.errText\(e\), 'error'\);\s+\}\s+finally \{\s+pdfBusy = false;\s+\}/.test(TOOLS),
    '笔记导出 PDF 缺少离页提示守卫或未复位忙标志');
  /* 锁的是：删除笔记失败只在页面仍在时提示。 */
  assert.ok(/if \(page\.isConnected !== false\)\s+toast\((?:T\()?'删除失败：'\)? \+ window\.api\.errText\(e\), 'error'\);/.test(TOOLS),
    '删除笔记失败提示缺少离页守卫');
  /* 锁的是：朗读导出 WAV 有忙标志，保存框返回与写盘完成都按页面存活守卫，异常也在 finally 复位。 */
  assert.ok(/let jobId = null, unsub = null, wavBusy = false;/.test(TOOLS) &&
    /if \(wavBusy\)\s+return;[\s\S]{0,1200}?wavBusy = true;/.test(TOOLS) &&
    /finally \{\s+wavBusy = false;\s+\}/.test(TOOLS),
    '朗读导出 WAV 未防重入');
  /* 锁的是：朗读导出 WAV 保存框返回与写盘完成都按页面存活守卫，离页后不再写状态或弹跨页提示。 */
  assert.ok(/if \(!p \|\| page\.isConnected === false\)\s+return;\s+S\.set\(status, 'running', '[^']+'\);/.test(TOOLS) &&
    /await invoke\(Channels\.CHANNELS\.TTS\.WAV,[\s\S]{0,300}?if \(page\.isConnected === false\)\s+return;\s+S\.set\(status, 'done', '[^']*' \+/.test(TOOLS),
    '朗读导出 WAV 缺少离页守卫');
});

t('R268-04 其余迟到回调的离页守卫与保存快照', () => {
  /* 锁的是：Markdown 预览导出/打开在保存框、文件框、读盘返回后按页面存活守卫。 */
  assert.ok(/const alive = \(\) => page\.isConnected !== false;\s+const ta = h\('textarea', \{ class: 'pane-ta', placeholder: '在这里输入 Markdown/.test(TOOLS) &&
    /const p = await invoke\(Channels\.CHANNELS\.DIALOG\.SAVE, \{ defaultPath: 'document\.html' \}\);\s+if \(!p \|\| !alive\(\)\)\s+return;\s+await invoke\(Channels\.CHANNELS\.FS\.WRITE_TEXT, p, html\);\s+if \(alive\(\)\) \{\s+toast\('已导出：' \+ p, 'success'\);\s+if \(window\.ResultActions\)\s+window\.ResultActions\.success\(page, \{ outputs: \[p\] \}\);\s+\}/.test(TOOLS) &&
    /if \(!p \|\| !p\[0\] \|\| !alive\(\)\)\s+return;\s+const r = await invoke\(Channels\.CHANNELS\.FS\.READ_TEXT, p\[0\]\);\s+if \(!alive\(\)\)\s+return;/.test(TOOLS),
    'Markdown 预览页导出/打开缺少离页守卫');
  /* 锁的是：二维码生成保存先快照当前二维码，保存框返回后按存活决定写盘，写盘后不再跨页提示。 */
  assert.ok(/const snap = lastB64;\s+try \{\s+const p = await invoke\(Channels\.CHANNELS\.DIALOG\.SAVE, \{ defaultPath: 'qrcode\.png'/.test(TOOLS) &&
    /if \(!p \|\| !connected\(\)\)\s*return;\s+await invoke\(Channels\.CHANNELS\.FS\.WRITE_FILE_B64, p, snap\);\s+if \(connected\(\)\) \{\s+toast\('已保存：\{p\}', 'success'\);\s+if \(window\.ResultActions\)\s+window\.ResultActions\.success\(page, \{ outputs: \[p\] \}\);\s+\}/.test(TOOLS),
    '二维码生成保存缺少快照或离页守卫');
  /* 锁的是：定时备份选择源/目标目录返回时页面已离开，不再写输入区或触发历史读取。 */
  assert.ok((TOOLS.match(/const r = await invoke\(Channels\.CHANNELS\.DIALOG\.OPEN, \{ properties: \['openDirectory'\] \}\);\s+if \(disposed\)\s+return;/g) || []).length >= 2,
    '定时备份选择目录回调缺少离页守卫');
  /* 锁的是：目标体积选输出目录与磁盘健康读取返回后页面已离开，不再写控件或渲染旧结果。 */
  assert.ok(/if \(r && r\[0\] && page\.isConnected !== false\)\s+outDirIn\.value = r\[0\];/.test(TOOLS) &&
    /const r = await invoke\(Channels\.CHANNELS\.SYS\.DISK_HEALTH, true\);\s+if \(page\.isConnected === false\)\s+return;\s+render\(r\);/.test(TOOLS),
    '目标体积/磁盘健康的迟到回调缺少离页守卫');
});

t('R268-05 清空二维码输入会作废在飞请求并清掉旧图', () => {
  /* 锁的是：清空输入后旧 QR.GENERATE 返回，把旧内容二维码画回来；以及
   * lastB64 残留导致「保存 PNG」保存一份界面上已不存在的旧二维码。 */
  assert.ok(/const t = \+\+genSeq;\s+if \(!ta\.value\.trim\(\)\) \{\s+lastB64 = null;/.test(TOOLS),
    '清空二维码输入时未领序号或未清 lastB64');
});

done();
