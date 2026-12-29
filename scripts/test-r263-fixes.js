'use strict';
/* R263 夜间审查的修复回归：
 *   1. 音频剪辑预检过期分支不再复位 running/按钮，避免旧请求解开新一轮防重入锁并并发跑两个 ffmpeg。
 *   2. 网络下载首个 token 检查挪到 GET_INFO 之后、建订阅/显示进度之前：旧请求不再在离页后新建永不退订的监听器，
 *      也不会把新一轮的进度条隐藏/按钮留在连接中状态。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const TOOLS = readTree('js/tools');
const MEDIA = readTree('js/tools/media');

t('R263-01 音频剪辑预检过期不再复位新一轮状态', () => {
  /* 锁的是：STATUS 预检返回发现过期仍执行 running=false/goBtn.disabled=false，旧请求会解开新一轮的防重入锁。 */
  assert.ok(!/if \(runToken !== cutRunSeq\) \{ running = false; goBtn\.disabled = false; return; \}/.test(MEDIA),
    '音频剪辑过期轮次仍在复位新一轮状态');
  /* 锁的是：预检过期分支应直接返回且不碰按钮。 */
  assert.ok(/FFMPEG\.STATUS\)[\s\S]{0,220}if \(runToken !== cutRunSeq\)\s*return;/.test(MEDIA),
    '音频剪辑预检过期分支缺少直接返回');
});

t('R263-02 网络下载旧请求不再离页后新建订阅或复位新一轮进度', () => {
  /* 锁的是：GET_INFO 之后先建订阅/show 进度，再在最后判 token —— 离页后仍残留永不退订的监听器、按钮停在连接中，还会隐藏新一轮进度。 */
  assert.ok(/async function resolveDownloadOutput\(\)[\s\S]{0,400}if \(!out\) \{[\s\S]{0,250}APP\.GET_INFO/.test(TOOLS)
    && /const out = await resolveDownloadOutput\(\);[\s\S]{0,500}if \(runToken !== downloadRunSeq\)\s+return;\s+prog\.show\(\);/.test(TOOLS),
    '网络下载首个 token 检查未提前到订阅/显示进度之前');
  /* 锁的是：旧的「建完订阅后再判过期并 prog.hide()」分支仍在，会隐藏新一轮进度条。 */
  assert.ok(!/if \(runToken !== downloadRunSeq\) \{ prog\.hide\(\); return; \}/.test(TOOLS),
    '网络下载仍保留了建订阅后的 prog.hide 过期分支');
});

done();