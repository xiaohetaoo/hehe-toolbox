"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.create = create;
function create(opts) {
    const t0 = Number(opts && opts.t0) || Date.now();
    const file = (opts && opts.file) || null;
    const marks = [];
    function mark(name) {
        const at = Date.now();
        const label = String(name);
        marks.push({ name: label, at, ms: at - t0 });
        if (!file)
            return;
        try {
            const nodeFs = require('fs');
            nodeFs.appendFileSync(file, label + '\t' + (at - t0) + '\n');
        }
        catch (e) { /* 打点失败不能影响启动 */ }
    }
    return { mark, list: () => marks.slice() };
}
