'use strict';
/* R275 夜间扩大审查的修复回归：
 *   1. 本地笔记页保活回页时除重启自动保存外，还要重拉笔记列表，避免离页期间被丢弃的首次刷新把列表留在空/旧状态。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const TOOLS = readTree('js/tools');

t('R275-01 本地笔记页回页重启定时器并重拉列表', () => {
  /* 锁的是：保活页面复用时 onEnter 必须同时重启自动保存与 refreshList，否则首次刷新在离页时被守卫丢弃后列表永久停住。 */
  assert.ok(/onEnter\(\) \{ startSaveTimer\(\); refreshList\(\); \},/.test(TOOLS),
    '本地笔记页回页未重拉笔记列表');
});

done();