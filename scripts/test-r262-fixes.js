'use strict';
/* R262 夜间审查的修复回归：
 *   1. 本地静态服务器：保活回页重查 SERVER.STATUS（首次查询若在离页期间被丢弃不会永久停在未启动），
 *      启动/停止返回按 pageAlive 守卫，不写隐藏页也不弹跨页提示。
 *   2. 环境管理：页面离页/回页维护 pageAlive，安装/删除/加入/移除/撤销/清理与打开终端晚到返回不再弹跨页提示或重绘旧页。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const TOOLS = readTree('js/tools', { keepT: true });

t('R262-01 静态服务器回页重查状态且启停晚到按前台守卫', () => {
  /* 锁的是：首次 STATUS 在离页期间被丢弃后，保活回页不重查，界面永远显示未启动。 */
  assert.ok(/async function syncServerStatus\(\)[\s\S]{0,900}if \(running\)\s+paintStopped\(\)/.test(TOOLS),
    '静态服务器没有统一状态同步函数');
  /* 锁的是：回页只重绑日志订阅，不重查服务状态。 */
  assert.ok(/onEnter\(\) \{ pageAlive = true; startLog\(\); syncServerStatus\(\); \}/.test(TOOLS),
    '静态服务器回页没有重查服务状态');
  /* 锁的是：启动/停止 IPC 返回时已离页，仍往隐藏页写状态或把 toast 弹到别的工具页。 */
  assert.ok(/SERVER\.START, dirIn\.value\.trim\(\), port\);\s+if \(!pageAlive\)\s+return;\s+paintRunning\(r\);/.test(TOOLS),
    '静态服务器启动返回缺少前台守卫');
  /* 锁的是：停止返回时已离页仍写隐藏页或弹跨页失败提示。 */
  assert.ok(/SERVER\.STOP\);\s+if \(!pageAlive\)\s+return;\s+paintStopped\(\);/.test(TOOLS),
    '静态服务器停止返回缺少前台守卫');
});

t('R262-02 环境管理页面生命周期记录前台态', () => {
  /* 锁的是：离页后旧 IPC 返回仍弹 toast/重绘旧页，缺少独立于 isConnected 的前台标志。 */
  assert.ok(/let pageAlive = true;/.test(TOOLS) &&
    /onLeave\(\) \{\s+pageAlive = false;[\s\S]{0,500}onEnter\(\) \{ pageAlive = true; \},/.test(TOOLS),
    '环境管理未维护 pageAlive 前台态');
  /* 锁的是：安装/删除/加入/移除/撤销/清理/打开终端返回后缺少 pageAlive 守卫。 */
  assert.ok(/ENV\.REMOVE, r\.id\);\s+if \(pageAlive\) \{\s+toast\(T\('已删除'\), 'success'\);\s+await loadCatalog\(true\);\s+\}/.test(TOOLS) &&
    /ENV\.UNAPPLY\);\s+if \(pageAlive\) \{\s+toast\(T\('已撤销'\), 'success'\);\s+await loadCatalog\(true\);\s+\}/.test(TOOLS) &&
    /const errs = Array\.isArray\(r\.errors\) \? r\.errors : \[\];\s+const removed = Number\(r\.removed\) \|\| 0;\s+if \(!pageAlive\)\s+return;/.test(TOOLS),
    '环境管理异步操作缺少前台态守卫');
});

done();