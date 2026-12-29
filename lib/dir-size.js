"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.makeDirSize = makeDirSize;
/* 目录体积快速统计（TypeScript 源）。 */
const statBatch = require("./stat-batch");
function makeDirSize(deps) {
    const { fsp, path } = deps;
    return async function dirSizeFast(p, maxFiles = 50000) {
        let size = 0, files = 0;
        try {
            const st = await fsp.stat(p);
            if (st.isFile())
                return { size: st.size, files: 1, truncated: false };
        }
        catch (err) {
            return { size: 0, files: 0, truncated: false };
        }
        const stack = [p];
        while (stack.length) {
            const cur = stack.pop();
            let entries;
            try {
                entries = await fsp.readdir(cur, { withFileTypes: true });
            }
            catch (err) {
                continue;
            }
            const filePaths = [];
            for (const d of entries) {
                const full = path.join(cur, d.name);
                if (d.isSymbolicLink())
                    continue;
                if (d.isDirectory())
                    stack.push(full);
                else
                    filePaths.push(full);
            }
            const stats = await statBatch.statEach(fsp, filePaths);
            for (const fp of filePaths) {
                const st = stats.get(fp);
                if (st) {
                    size += st.size;
                    files++;
                }
                if (files > maxFiles)
                    return { size, files, truncated: true };
            }
        }
        return { size, files, truncated: false };
    };
}
