'use strict';
/* R277/R278 收尾修复回归：
 *   1. 视频压制参数方案初始加载按轮次/修改作废旧结果，保存/删除后旧读取不回盖界面。
 *   2. 打开检查作为保活工具页，首次检查被离页丢弃后回页自动重查。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const TOOLS = readTree('js/tools');
const MEDIA = readTree('js/tools/media');

t('R277-01 视频压制参数方案加载按轮次守卫', () => {
  /* 锁的是：STORE.GET 迟到返回不能覆盖用户已保存/删除后的新方案列表。 */
  assert.ok(/let presetList = \[\];\s+let presetsSeq = 0;/.test(MEDIA) &&
    /async function loadPresets\(\) \{\s+const my = \+\+presetsSeq;[\s\S]{0,360}?if \(my !== presetsSeq\)\s*return;\s+presetList = window\.Presets/.test(MEDIA),
    '参数方案 loadPresets 缺少轮次守卫');
  /* 锁的是：保存与删除新方案都要作废在飞的旧读取。 */
  assert.ok(/presetList = r\.list;\s+presetsSeq\+\+;/.test(MEDIA) &&
    /presetList = P \? P\.remove\(presetList, nm\) : presetList\.filter\(\(p\) => p\.name !== nm\);\s+presetsSeq\+\+;/.test(MEDIA),
    '参数方案保存/删除未作废旧读取');
});

t('R277-02 打开检查保活回页重查被丢弃的首检', () => {
  /* 锁的是：首次检查期间离页结果被丢弃后，回页必须自动重查而不是停在「正在检查…」。 */
  assert.ok(/const recheckIfNeeded = \(\) => \{\s*if \(!state\.checking && !state\.report\)\s+refresh\(\);\s*\};/.test(TOOLS) &&
    /registerPageLifecycle\('open-check', \{ onEnter: recheckIfNeeded \}\)/.test(TOOLS) &&
    /if \(!lcOpenCheck && window\.App\.onEnter\)\s*window\.App\.onEnter\(recheckIfNeeded\);/.test(TOOLS),
    '打开检查回页自动重查缺失');
});

done();