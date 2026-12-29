'use strict';
/* R261 夜间审查的修复回归：
 *   1. 视频截帧：过期轮次在预检/选目录取消或失败后不得复位新一轮的 running/按钮，也不得弹跨页提示。
 *   2. EXIF 查看：清除 EXIF 保存副本的唯一路径调用纳入 try，等待期间换图/离页后不写盘、不弹提示。
 *   3. FFmpeg 环境：手动导入文件返回时已离页则不再刷新旧页或弹跨页提示。
 *   4. 图片拼接：保存 PNG 在保存框/写盘等待期间离页后不写盘、不弹跨页提示。
 *   5. 屏幕录制：暂停/继续 IPC 返回时若录制已停止/已换轮，不再改旧界面；视频压制方案保存/删除提示按页面存活守卫。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const MEDIA = readTree('js/tools/media');

t('R261-01 视频截帧过期轮次不再复位新一轮状态', () => {
  /* 锁的是：旧轮在预检返回后发现过期仍执行 running=false/goBtn.disabled=false，会解开新一轮的按钮与重入锁。 */
  assert.ok(!/if \(runToken !== frameRunSeq\) \{ running = false; goBtn\.disabled = false; return; \}/.test(MEDIA),
    '视频截帧过期轮次仍在复位新一轮状态');
  /* 锁的是：等待选目录框期间离页/开新一轮后，旧对话框取消或失败仍写旧状态并弹跨页提示。 */
  assert.ok(/function pickFrameDir\(runToken\)[\s\S]{0,300}DIALOG\.OPEN[\s\S]{0,500}if \(runToken !== frameRunSeq\)\s*return undefined;/.test(MEDIA)
    && /const picked = await pickFrameDir\(runToken\);[\s\S]{0,180}if \(runToken !== frameRunSeq\)\s*return;[\s\S]{0,160}if \(!picked \|\| !picked\[0\]\) \{\s+running = false;\s+goBtn\.disabled = false;\s+return;\s+\}/.test(MEDIA),
    '视频截帧选目录返回/失败缺少过期轮次守卫');
});

t('R261-02 EXIF 清除保存副本的唯一路径异常与离页收口', () => {
  /* 锁的是：UNIQUE_PATH 在 try 外，reject 会变成未处理拒绝且界面无提示。 */
  assert.ok(/const cleanBtn = btn\('清除 EXIF 并保存副本', 'btn-danger-plain', async \(\) => \{[\s\S]{0,420}try \{\s+const out = await invoke\(Channels\.CHANNELS\.FS\.UNIQUE_PATH/.test(MEDIA),
    'EXIF 唯一路径调用未纳入 try');
  /* 锁的是：等唯一路径/写盘期间换图或离页，仍写副本或把提示弹到别的页面。 */
  assert.ok(/UNIQUE_PATH[\s\S]{0,220}if \(my !== analyzeSeq \|\| !result\.isConnected\)\s*return;[\s\S]{0,460}if \(my === analyzeSeq && result\.isConnected\)\s*toast\(/.test(MEDIA),
    'EXIF 保存副本缺少换图/离页守卫');
});

t('R261-03 FFmpeg 环境手动导入与图片拼接保存提示按存活收口', () => {
  /* 锁的是：选完 ffmpeg.exe 返回时已离页，仍刷新旧页或弹跨页提示。 */
  assert.ok(/FFMPEG\.PICK\);\s+if \(disposed\)\s*return;[\s\S]{0,220}if \(r\.picked && r\.picked\.length\) \{\s+toast\('已导入：' \+ r\.picked\.join\('、'\), 'success'\);\s+refresh\(\);\s+\}/.test(MEDIA) &&
    /catch \(e\) \{\s+if \(!disposed\)\s*toast\(String\(\(e\?\.message\) \|\| e\), 'error'\);\s+\}/.test(MEDIA),
    'FFmpeg 手动导入缺少离页守卫');
  /* 锁的是：图片拼接保存框/写盘返回时已离页，仍写盘或把成功/失败提示弹到别的页面。 */
  assert.ok(MEDIA.includes('function addSaveButton(canvas, loaded, isV, runToken, alive)')
    && /const alive = \(\) => runToken === stitchSeq && canvasBox\.isConnected;/.test(MEDIA)
    && /DIALOG\.SAVE[\s\S]{0,160}if \(!p \|\| !alive\(\)\)\s*return;[\s\S]{0,240}if \(alive\(\)\) \{\s+toast\('已保存：' \+ p, 'success'\);\s+if \(window\.ResultActions\)\s+window\.ResultActions\.success\(page, \{ outputs: \[p\] \}\);/.test(MEDIA),
    '图片拼接保存缺少轮次/离页守卫');
});

t('R261-04 屏幕录制暂停/继续在过期轮次不再写旧界面', () => {
  /* 锁的是：PAUSE/RESUME 返回时录制已停止或已离页，旧的 paused/按钮/状态行写回复用页面。 */
  assert.ok(/async function ctl\(doPause\) \{\s+const myToken = recordingRunToken;[\s\S]{0,520}if \(myToken !== recordingRunToken \|\| !recording\)\s+return;/.test(MEDIA) &&
    /catch \(e\) \{\s+if \(myToken === recordingRunToken && recording\)\s+toast\(window\.api\.errText\(e\), 'error'\);\s+\}/.test(MEDIA),
    '屏幕录制暂停/继续缺少轮次守卫');
});

t('R261-05 视频压制预设保存/删除提示按页面存活守卫', () => {
  /* 锁的是：预设写盘返回时已离开页面，成功/失败 toast 弹到别的工具页。 */
  assert.ok(/if \(page\.isConnected !== false\)\s*toast\('方案「' \+ nm \+ '」已保存', 'success', 1800\);/.test(MEDIA) &&
    /if \(page\.isConnected !== false\)\s*toast\('已删除方案「' \+ nm \+ '」', 'success', 1600\);/.test(MEDIA),
    '视频压制预设提示缺少页面存活守卫');
});

done();