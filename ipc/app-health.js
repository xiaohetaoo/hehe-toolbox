'use strict';
/* 应用级只读诊断通道：启动耗时快照 + 环境体检。
 *
 * 这两项都属于「设置页偶尔打开一次」的低频查询，但需要在主进程里读取
 * app / process.env.PATH。单独放一个模块，避免 main.js 继续膨胀。
 * 所有探测都是只读的：不写 store、不改 PATH、不启动安装。
 */
const path = require('path');
const fs = require('fs');
const CH = require('../lib/channels').CHANNELS;

module.exports = function register(deps) {
  const { handle, app, bootMarks, os, screen } = deps;

  handle(CH.APP.GET_INFO, () => ({
    appVersion: app.getVersion(),
    electron: process.versions.electron, node: process.versions.node, chrome: process.versions.chrome,
    platform: process.platform,
    userData: app.getPath('userData'),
    /* 主显示器工作区（不含任务栏）。窗口布局工具靠它算格子 ——
     * 用 workArea 而不是 bounds：后者含任务栏区域，摆过去的窗口底部会被挡住。 */
    workArea: (function () { const d = screen.getPrimaryDisplay(); return d.workArea; })(),
    exePath: app.getPath('exe'),
    arch: process.arch,
    hostname: os.hostname(),
    username: os.userInfo().username,
  }));

  handle(CH.APP.STARTUP_REPORT, () => ({
    version: app.getVersion(),
    uptimeMs: Math.round(process.uptime() * 1000),
    /* 复制一份：渲染层拿到的是快照，不会被后续 bootMark 改到一半。 */
    marks: (typeof bootMarks === 'function' ? bootMarks() : []).map((m) => ({ name: m.name, ms: m.ms })),
  }));

  handle(CH.APP.ENV_HEALTH, () => {
    /* PATH 可能很长，但设置页只在用户打开「依赖安装」时请求一次；
     * 逐条 stat 是本机同步 IO，条目通常 < 50，耗时可忽略。 */
    const raw = process.env.PATH || '';
    const parts = raw.split(path.delimiter).filter((p) => p && p.trim());
    return {
      path: raw,
      entries: parts.map((p) => {
        /* PATH 里合法条目可能带首尾引号（Windows 上含空格/特殊字符的目录
         * 常被写成 "C:\Program Files\..."）。直接 existsSync 带引号的字符串
         * 必然判否，和 lib/env-health.js 的 normPath（会剥引号）口径也不一致。 */
        const clean = p.trim().replace(/^"+|"+$/g, '');
        let exists = false;
        try { exists = fs.existsSync(clean); } catch (e) { exists = false; }
        return { path: p, exists };
      }),
    };
  });
};