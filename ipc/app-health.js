"use strict";
/* 应用级只读诊断通道：启动耗时快照 + 环境体检。 */
const path = require("path");
const fs = require("fs");
const channels_1 = require("../lib/channels");
const startupProfiler = require("../lib/startup-profiler");
module.exports = function register(deps) {
    const { handle, app, bootMarks, os, screen } = deps;
    handle(channels_1.CHANNELS.APP.GET_INFO, () => ({
        appVersion: app.getVersion(),
        electron: process.versions.electron, node: process.versions.node, chrome: process.versions.chrome,
        platform: process.platform,
        userData: app.getPath('userData'),
        workArea: (function () { const d = screen.getPrimaryDisplay(); return d.workArea; })(),
        exePath: app.getPath('exe'),
        arch: process.arch,
        hostname: os.hostname(),
        username: os.userInfo().username,
    }));
    handle(channels_1.CHANNELS.APP.STARTUP_REPORT, () => {
        const diag = startupProfiler.getStartupDiagnostics();
        return {
            version: app.getVersion(),
            uptimeMs: Math.round(process.uptime() * 1000),
            marks: (typeof bootMarks === 'function' ? bootMarks() : []).map((m) => ({ name: m.name, ms: m.ms })),
            moduleLoads: diag.moduleLoads,
            postInteractive: diag.postInteractive,
        };
    });
    handle(channels_1.CHANNELS.APP.ENV_HEALTH, () => {
        const raw = process.env.PATH || '';
        const parts = raw.split(path.delimiter).filter((p) => p && p.trim());
        return {
            path: raw,
            entries: parts.map((p) => {
                const clean = p.trim().replace(/^"+|"+$/g, '');
                let exists = false;
                try {
                    exists = fs.existsSync(clean);
                }
                catch (e) {
                    exists = false;
                }
                return { path: p, exists };
            }),
        };
    });
};
