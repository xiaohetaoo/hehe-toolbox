'use strict';
/* R272 夜间扩大审查的修复回归：
 *   1. 快捷启动与命令收藏初始加载补序号/存活/失败提示，旧结果不覆盖新列表。
 *   2. 便签初始读取失败不再变成未捕获拒绝，失败时提示并保留旧界面。
 *   3. WiFi 列表刷新按轮次丢弃旧结果，查看密码结果不写离页/已刷新掉的旧行。
 *   4. FFmpeg 环境页刷新按轮次隔离，移除内置 FFmpeg 在离页后不再提示。
 *   5. 录屏保存框异常纳入 startOnce 的 token 守卫，离页后不再弹旧错误。
 *   6. 打开检查的官网打开失败提示加页面存活守卫。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const TOOLS = readTree('js/tools');
const MEDIA = readTree('js/tools/media');

t('R272-01 快捷启动与命令收藏初始加载补齐序号/存活/失败提示', () => {
  /* 锁的是：快捷启动读盘失败不能变成未捕获拒绝，旧结果不能覆盖新列表。 */
  assert.ok(/let loadSeq = 0;\s+async function load\(\) \{\s+const my = \+\+loadSeq;\s+let rawQuick;\s+try \{\s+rawQuick = await invoke\(Channels\.CHANNELS\.STORE\.GET, 'quicklaunch', \[\]\);\s+\}\s+catch \(e\) \{\s+if \(my === loadSeq && alive\(\)\)\s+toast\('读取快捷启动失败：' \+ window\.api\.errText\(e\), 'error'\);\s+return;\s+\}\s+if \(my !== loadSeq\)\s+return;/.test(TOOLS),
    '快捷启动 load 缺少轮次守卫或失败提示');
  /* 锁的是：命令收藏读盘失败与并发刷新同样需要按轮次丢弃旧结果。 */
  assert.ok(/let loadSeq = 0;\s+async function load\(\) \{\s+const my = \+\+loadSeq;\s+let rawCmds;\s+try \{\s+rawCmds = await invoke\(Channels\.CHANNELS\.STORE\.GET, 'commands', \[\]\);\s+\}\s+catch \(e\) \{\s+if \(my === loadSeq && alive\(\)\)\s+toast\('读取命令收藏失败：' \+ window\.api\.errText\(e\), 'error'\);\s+return;\s+\}\s+if \(my !== loadSeq\)\s+return;/.test(TOOLS),
    '命令收藏 load 缺少轮次守卫或失败提示');
});

t('R272-02 便签初始读取失败不再产生未捕获拒绝', () => {
  /* 锁的是：STORE.GET 失败要由 load 自己收口并提示，不能让 render 末尾的 load() 变成未捕获拒绝。 */
  assert.ok(/let items;\s+try \{\s+items = asNotes\(await invoke\(Channels\.CHANNELS\.STORE\.GET, 'notes', \[\]\)\);\s+\}\s+catch \(e\) \{\s+if \(loadToken === loadSeq && alive\(\)\) \{\s+const msg = window\.api\.errText \? window\.api\.errText\(e\) : (?:e && e\.message|e\?\.message) \|\| String\(e\);\s+toast\('便签读取失败：' \+ msg, 'error', 5000\);\s+\}\s+return;\s+\}\s+if \(loadToken !== loadSeq \|\| !alive\(\)\)\s+return;/.test(TOOLS) &&
    /registerPageLifecycle\('notes', \{ onEnter\(\) \{ load\(\); \} \}\)/.test(TOOLS),
    '便签 load 读取失败未收口或回页重载缺失');
});

t('R272-03 WiFi 列表刷新与查看密码按轮次/存活丢弃旧结果', () => {
  const i = TOOLS.indexOf("id: 'wifi-password'");
  const j = TOOLS.indexOf("id: 'downloader'", i);
  const block = i >= 0 ? TOOLS.slice(i, j === -1 ? i + 5000 : j) : '';
  /* 锁的是：列表刷新领序号，PROFILES 返回与失败都按轮次和存活守卫。 */
  assert.ok(/let loadSeq = 0;\s+const refreshBtn = btn\('重新加载'/.test(block) &&
    /WIFI\.PROFILES\);\s+if \(my !== loadSeq\)\s+return;/.test(block) &&
    /catch \(e\) \{\s+if \(my !== loadSeq\)\s+return;\s+listBox\.innerHTML = '';/.test(block),
    'WiFi 列表加载缺少轮次守卫');
  /* 锁的是：查看密码结果只写回仍属于当前列表的行，刷新/换轮后旧结果不再写入。 */
  assert.ok(/const myLoad = loadSeq;\s+keyEl\.textContent = '查询中…';[\s\S]{0,220}?WIFI\.KEY, name\);\s+if \(myLoad !== loadSeq\)\s+return;/.test(block) &&
    /catch \(e\) \{\s+if \(myLoad === loadSeq\)\s+keyEl\.textContent =/.test(block),
    'WiFi 查看密码结果没有按列表轮次守卫');
});

t('R272-04 FFmpeg 环境刷新按轮次隔离且移除离页后闭嘴', () => {
  /* 锁的是：切页时递增刷新序号，旧检测结果不能在复用页面后写回。 */
  assert.ok(/let refreshSeq = 0;/.test(MEDIA) &&
    (MEDIA.match(/installRunSeq\+\+;\s+refreshSeq\+\+;/g) || []).length >= 2,
    'FFmpeg 环境页离页未作废旧刷新');
  /* 锁的是：STATUS 返回与失败都按刷新序号守卫。 */
  assert.ok(/const my = \+\+refreshSeq;[\s\S]{0,320}?FFMPEG\.STATUS\);\s+if \(disposed \|\| my !== refreshSeq\)\s+return;/.test(MEDIA) &&
    /catch \(e\) \{\s+if \(!disposed && my === refreshSeq\)/.test(MEDIA),
    'FFmpeg 环境 refresh 缺少轮次守卫');
  /* 锁的是：确认框/REMOVE 返回后页面已离开，不再 toast 或刷新。 */
  assert.ok(/okText: '移除' \}\)\)\)\s*return;\s+if \(disposed\)\s*return;[\s\S]{0,220}?FFMPEG\.REMOVE\);\s+\}\s+catch \(e\) \{[\s\S]{0,360}?if \(disposed\)\s*return;\s+toast\('已移除'/.test(MEDIA),
    'FFmpeg 移除流程缺少离页拦截');
});

t('R272-05 录屏保存框异常按 token 收口，离页后不再提示', () => {
  /* 锁的是：保存框放进 startOnce 的 try 后，异常由带 token 守卫的 catch 处理；取消/过期不启动录制。 */
  assert.ok(/try \{\s+const p = await invoke\(Channels\.CHANNELS\.DIALOG\.SAVE[\s\S]{0,220}?if \(!p\)\s+return;\s+if \(runToken !== recordingRunToken\)\s+return;/.test(MEDIA),
    '录屏保存框未纳入 startOnce 的 token 流程');
  assert.ok(/catch \(e\) \{\s+if \(runToken !== recordingRunToken\)\s+return;\s+toast\(window\.api\.errText\(e\), 'error'\);\s+if \(camSel\.value\)/.test(MEDIA),
    '录屏保存框失败没有按 token 丢弃旧请求');
  /* 锁的是：start 外层兜底提示也要判断页面是否仍在。 */
  assert.ok(/try \{\s+await startOnce\(\);\s+\}\s+catch \(e\) \{\s+if \(page\.isConnected !== false\)\s+toast\(window\.api\.errText\(e\), 'error'\);\s+\}\s+finally \{/.test(MEDIA),
    '录屏外层异常提示未判断页面存活');
});

t('R272-06 打开检查官网失败提示按页面存活守卫', () => {
  /* 锁的是：SHELL.OPEN_URL 失败在离页后不再向新页面弹 toast。 */
  assert.ok(/SHELL\.OPEN_URL, row\.officialUrl\)\s+\.catch\(\(e\) => \{\s*if \(page\.isConnected !== false\)\s+toast\(window\.api\.errText\(e\), 'error'\);\s*\}\);/.test(TOOLS),
    '打开检查官网失败提示缺少离页守卫');
});

done();